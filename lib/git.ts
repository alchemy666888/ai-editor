import { execFile } from "node:child_process";
import { access, lstat, readFile, realpath, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { classifyGitRemote, clipGitText } from "./git-remote";
import { parsePorcelainV2 } from "./git-status";
import type { GitActionResult, GitConflictFile, GitOperation, GitRemoteInfo, GitStatus } from "./git-types";

export class GitCommandError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GitCommandError";
  }
}

interface GitOutput {
  stdout: string;
  stderr: string;
  code: number;
}

const STATUS_TIMEOUT = 20_000;
const LOCAL_TIMEOUT = 30_000;
const NETWORK_TIMEOUT = 120_000;
const CONFLICT_TEXT_LIMIT = 512 * 1024;

function gitEnvironment(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    GIT_TERMINAL_PROMPT: "0",
    GCM_INTERACTIVE: "never",
    GIT_EDITOR: "true",
    GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? "ssh -o BatchMode=yes",
  };
}

function runGit(args: string[], cwd: string, timeout: number): Promise<GitOutput> {
  return new Promise((resolve, reject) => {
    execFile("git", args, { cwd, timeout, maxBuffer: 8 * 1024 * 1024, env: gitEnvironment(), windowsHide: true }, (error, stdout, stderr) => {
      if (error && (error as NodeJS.ErrnoException).code === "ENOENT") {
        reject(new GitCommandError("Git is not installed on the machine serving this app."));
        return;
      }
      const failure = error as (NodeJS.ErrnoException & { killed?: boolean; signal?: string }) | null;
      if (failure?.killed || failure?.signal === "SIGTERM") {
        reject(new GitCommandError("Git took too long and was stopped."));
        return;
      }
      if (failure?.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
        reject(new GitCommandError("Git returned more output than this panel can show."));
        return;
      }
      resolve({
        stdout: stdout ?? "",
        stderr: stderr ?? "",
        code: failure ? (typeof failure.code === "number" ? failure.code : 1) : 0,
      });
    });
  });
}

function isInside(root: string, target: string) {
  const relative = path.relative(root, target);
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function failure(message: string, result: GitOutput) {
  const detail = clipGitText(`${result.stderr}\n${result.stdout}`);
  return detail ? `${message}: ${detail}` : message;
}

function outputOf(result: GitOutput, fallback: string) {
  return clipGitText(`${result.stdout}\n${result.stderr}`) || fallback;
}

export async function resolveWorkspaceRoot(input: string) {
  if (typeof input !== "string" || !input.trim()) {
    throw new GitCommandError("Enter the directory of this workspace on the machine serving the app.");
  }
  if (input.length > 4096 || input.includes("\0")) throw new GitCommandError("That directory path is not valid.");
  if (!path.isAbsolute(input)) throw new GitCommandError("The directory must be an absolute path.");
  let root: string;
  try {
    root = await realpath(input);
  } catch {
    throw new GitCommandError("That directory does not exist on the machine serving the app.");
  }
  const info = await stat(root);
  if (!info.isDirectory()) throw new GitCommandError("That path is not a directory.");
  const top = await runGit(["rev-parse", "--show-toplevel"], root, STATUS_TIMEOUT);
  if (top.code !== 0) throw new GitCommandError("That directory is not a Git repository.");
  let toplevel: string;
  try {
    toplevel = await realpath(top.stdout.trim());
  } catch {
    throw new GitCommandError("That directory is not a Git repository.");
  }
  if (!isInside(toplevel, root)) throw new GitCommandError("That directory is not inside its Git repository.");
  return root;
}

export function assertRepoPath(root: string, relativePath: string) {
  if (typeof relativePath !== "string" || !relativePath || relativePath.length > 4096) {
    throw new GitCommandError("Invalid file path.");
  }
  if (relativePath.includes("\0") || relativePath.includes("\n") || relativePath.includes("\r")) {
    throw new GitCommandError("Invalid file path.");
  }
  if (path.isAbsolute(relativePath)) throw new GitCommandError("File path must stay inside the repository.");
  const resolved = path.resolve(root, relativePath);
  if (!isInside(root, resolved)) throw new GitCommandError("File path must stay inside the repository.");
  const relative = path.relative(root, resolved);
  const parts = relative.split(path.sep);
  if (!relative || relative === ".git" || parts.includes(".git") || parts.includes("..")) {
    throw new GitCommandError("File path must stay inside the repository.");
  }
  return relative.split(path.sep).join("/");
}

async function assertWritable(root: string, relative: string) {
  const target = path.resolve(root, relative);
  let parentReal: string;
  try {
    parentReal = await realpath(path.dirname(target));
  } catch {
    throw new GitCommandError("That file's folder is not in the repository.");
  }
  if (!isInside(root, parentReal)) throw new GitCommandError("Refusing to write outside the repository.");
  try {
    const info = await lstat(target);
    if (info.isSymbolicLink()) {
      const linked = await realpath(target).catch(() => "");
      if (!linked || !isInside(root, linked)) throw new GitCommandError("Refusing to write through a symlink outside the repository.");
    }
  } catch (error) {
    if (error instanceof GitCommandError) throw error;
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new GitCommandError("Could not inspect that file.");
  }
  return target;
}

async function unmergedStages(root: string, relative: string) {
  const listed = await runGit(["ls-files", "-u", "-z", "--", relative], root, STATUS_TIMEOUT);
  if (listed.code !== 0) throw new GitCommandError(failure("Could not read conflict stages", listed));
  const stages = new Set<number>();
  for (const record of listed.stdout.split("\0")) {
    if (!record) continue;
    const stage = Number((record.split("\t")[0] ?? "").split(" ")[2]);
    if (stage) stages.add(stage);
  }
  return stages;
}

async function detectOperation(root: string): Promise<GitOperation | undefined> {
  const checks: { operation: GitOperation; name: string }[] = [
    { operation: "rebase", name: "rebase-merge" },
    { operation: "rebase", name: "rebase-apply" },
    { operation: "merge", name: "MERGE_HEAD" },
    { operation: "cherry-pick", name: "CHERRY_PICK_HEAD" },
    { operation: "revert", name: "REVERT_HEAD" },
  ];
  const found = new Set<GitOperation>();
  await Promise.all(checks.map(async (check) => {
    const printed = await runGit(["rev-parse", "--git-path", check.name], root, STATUS_TIMEOUT);
    if (printed.code !== 0) return;
    const location = printed.stdout.trim();
    if (!location) return;
    const absolute = path.isAbsolute(location) ? location : path.resolve(root, location);
    try {
      await access(absolute);
      found.add(check.operation);
    } catch {
      /* This operation is not in progress. */
    }
  }));
  return (["rebase", "merge", "cherry-pick", "revert"] as const).find((operation) => found.has(operation));
}

async function readRemote(root: string, upstream: string | undefined): Promise<GitRemoteInfo | undefined> {
  const listed = await runGit(["remote"], root, STATUS_TIMEOUT);
  if (listed.code !== 0) return undefined;
  const names = listed.stdout.split("\n").map((name) => name.trim()).filter((name) => /^[A-Za-z0-9._/-]+$/.test(name) && !name.startsWith("-"));
  if (!names.length) return undefined;
  const tracked = upstream ? names.find((name) => upstream === name || upstream.startsWith(`${name}/`)) : undefined;
  const name = tracked ?? (names.includes("origin") ? "origin" : names[0]);
  const urlResult = await runGit(["remote", "get-url", name], root, STATUS_TIMEOUT);
  if (urlResult.code !== 0) return undefined;
  const url = urlResult.stdout.trim();
  const classified = classifyGitRemote(url);
  return { name, url: clipGitText(url, 2000), host: classified.host, label: classified.label };
}

export async function readGitStatus(rootInput: string): Promise<GitStatus> {
  const root = await resolveWorkspaceRoot(rootInput);
  const porcelain = await runGit(["status", "--porcelain=v2", "--branch", "-z"], root, STATUS_TIMEOUT);
  if (porcelain.code !== 0) throw new GitCommandError(failure("Could not read Git status", porcelain));
  const parsed = parsePorcelainV2(porcelain.stdout);
  const [operation, remote] = await Promise.all([detectOperation(root), readRemote(root, parsed.upstream)]);
  return {
    root,
    branch: parsed.branch || "HEAD",
    detached: parsed.detached,
    upstream: parsed.upstream,
    ahead: parsed.ahead,
    behind: parsed.behind,
    remote,
    changes: parsed.changes,
    operation,
  };
}

export async function suggestWorkspaceRoot(name: string) {
  const trimmed = name.trim();
  if (!trimmed || trimmed !== path.basename(process.cwd())) return null;
  try {
    return await resolveWorkspaceRoot(process.cwd());
  } catch {
    return null;
  }
}

async function requireIdentity(root: string) {
  const [name, email] = await Promise.all([
    runGit(["config", "--get", "user.name"], root, STATUS_TIMEOUT),
    runGit(["config", "--get", "user.email"], root, STATUS_TIMEOUT),
  ]);
  if (name.code !== 0 || !name.stdout.trim() || email.code !== 0 || !email.stdout.trim()) {
    throw new GitCommandError("Git on this machine needs user.name and user.email before it can commit. Set them with git config, then try again.");
  }
}

async function requireRemote(status: GitStatus) {
  if (!status.remote) {
    throw new GitCommandError("This repository has no Git remote. Add a GitHub or GitLab remote with git remote add, then try again.");
  }
  return status.remote;
}

export async function commitChanges(rootInput: string, message: string, paths: string[]): Promise<GitActionResult> {
  const root = await resolveWorkspaceRoot(rootInput);
  const trimmed = message.trim();
  if (!trimmed) throw new GitCommandError("Enter a commit message.");
  if (trimmed.length > 100_000) throw new GitCommandError("That commit message is too long.");
  if (!Array.isArray(paths) || paths.length === 0) throw new GitCommandError("Select at least one change to commit.");
  if (paths.length > 5000) throw new GitCommandError("Too many files were selected.");
  const status = await readGitStatus(root);
  if (status.operation || status.changes.some((change) => change.conflict)) {
    throw new GitCommandError("Resolve conflicts and continue the current Git operation before making a new commit.");
  }
  const selected = new Set(paths.map((file) => assertRepoPath(root, file)));
  const known = new Map(status.changes.filter((change) => !change.conflict).map((change) => [change.path, change]));
  for (const file of selected) {
    if (!known.has(file)) throw new GitCommandError(`Nothing to commit for ${file}.`);
  }
  await requireIdentity(root);
  const toUnstage = [...known.values()].filter((change) => change.staged.trim() && !selected.has(change.path)).map((change) => change.path);
  if (toUnstage.length) {
    const restored = await runGit(["restore", "--staged", "--", ...toUnstage], root, LOCAL_TIMEOUT);
    if (restored.code !== 0) throw new GitCommandError(failure("Could not unstage files", restored));
  }
  const added = await runGit(["add", "--", ...selected], root, LOCAL_TIMEOUT);
  if (added.code !== 0) throw new GitCommandError(failure("Could not stage files", added));
  const cached = await runGit(["diff", "--cached", "--quiet"], root, STATUS_TIMEOUT);
  if (cached.code === 0) throw new GitCommandError("Nothing is staged to commit.");
  if (cached.code > 1) throw new GitCommandError(failure("Could not check staged changes", cached));
  const commit = await runGit(["commit", "-m", trimmed, "--"], root, LOCAL_TIMEOUT);
  if (commit.code !== 0) throw new GitCommandError(failure("Commit failed", commit));
  return { status: await readGitStatus(root), output: outputOf(commit, "Commit created.") };
}

export async function pullRemote(rootInput: string): Promise<GitActionResult> {
  const root = await resolveWorkspaceRoot(rootInput);
  const before = await readGitStatus(root);
  await requireRemote(before);
  if (before.operation) throw new GitCommandError("Finish or abort the current Git operation before pulling.");
  const result = await runGit(["-c", "core.editor=true", "pull"], root, NETWORK_TIMEOUT);
  const status = await readGitStatus(root);
  const output = outputOf(result, result.code === 0 ? "Pull completed." : "Pull failed.");
  if (result.code !== 0) {
    if (status.operation || status.changes.some((change) => change.conflict)) {
      return { status, output: output || "Pull stopped with conflicts. Resolve them, then continue." };
    }
    throw new GitCommandError(output || "Pull failed.");
  }
  return { status, output };
}

export async function pushRemote(rootInput: string): Promise<GitActionResult> {
  const root = await resolveWorkspaceRoot(rootInput);
  const before = await readGitStatus(root);
  const remote = await requireRemote(before);
  if (before.operation) throw new GitCommandError("Finish or abort the current Git operation before pushing.");
  const args = before.upstream ? ["push"] : ["push", "-u", remote.name, "HEAD"];
  const result = await runGit(args, root, NETWORK_TIMEOUT);
  const output = outputOf(result, result.code === 0 ? "Push completed." : "Push failed.");
  if (result.code !== 0) throw new GitCommandError(output || "Push failed.");
  return { status: await readGitStatus(root), output };
}

export async function readConflict(rootInput: string, filePath: string): Promise<GitConflictFile> {
  const root = await resolveWorkspaceRoot(rootInput);
  const relative = assertRepoPath(root, filePath);
  const stages = await unmergedStages(root, relative);
  if (!stages.size) throw new GitCommandError("That file is not conflicted.");
  const target = path.resolve(root, relative);
  let data: Buffer | null = null;
  try {
    data = await readFile(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new GitCommandError("Could not read the conflicted file.");
  }
  if (!data) return { path: relative, binary: false, truncated: false, text: "" };
  if (data.includes(0)) return { path: relative, binary: true, truncated: false };
  if (data.length > CONFLICT_TEXT_LIMIT) return { path: relative, binary: false, truncated: true };
  return { path: relative, binary: false, truncated: false, text: data.toString("utf8") };
}

export async function resolveConflict(rootInput: string, filePath: string, mode: "ours" | "theirs" | "manual", text?: string): Promise<GitActionResult> {
  const root = await resolveWorkspaceRoot(rootInput);
  const relative = assertRepoPath(root, filePath);
  const stages = await unmergedStages(root, relative);
  if (!stages.size) throw new GitCommandError("That file is not conflicted.");
  if (mode === "manual") {
    if (typeof text !== "string") throw new GitCommandError("Enter the resolved file text.");
    if (text.length > CONFLICT_TEXT_LIMIT) throw new GitCommandError("The resolved text is too long to write from this panel.");
    const target = await assertWritable(root, relative);
    let existing: Buffer | null = null;
    try {
      existing = await readFile(target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new GitCommandError("Could not read the conflicted file.");
    }
    if (existing?.includes(0)) throw new GitCommandError("This conflict is in a binary file. Choose ours or theirs.");
    await writeFile(target, text, "utf8");
    const added = await runGit(["add", "--", relative], root, LOCAL_TIMEOUT);
    if (added.code !== 0) throw new GitCommandError(failure("Could not mark the file resolved", added));
  } else {
    const stage = mode === "ours" ? 2 : 3;
    if (!stages.has(stage)) {
      const removed = await runGit(["rm", "-f", "--", relative], root, LOCAL_TIMEOUT);
      if (removed.code !== 0) throw new GitCommandError(failure("Could not resolve the deleted side", removed));
    } else {
      const flag = mode === "ours" ? "--ours" : "--theirs";
      const checkout = await runGit(["checkout", flag, "--", relative], root, LOCAL_TIMEOUT);
      if (checkout.code !== 0) throw new GitCommandError(failure(`Could not take the ${mode} side`, checkout));
      const added = await runGit(["add", "--", relative], root, LOCAL_TIMEOUT);
      if (added.code !== 0) throw new GitCommandError(failure("Could not mark the file resolved", added));
    }
  }
  return { status: await readGitStatus(root), output: mode === "manual" ? "Saved the resolution and marked the file resolved." : `Resolved ${relative} with ${mode}.` };
}

export async function abortOperation(rootInput: string): Promise<GitActionResult> {
  const root = await resolveWorkspaceRoot(rootInput);
  const status = await readGitStatus(root);
  if (!status.operation) throw new GitCommandError("No merge, rebase, cherry-pick, or revert is in progress.");
  const command = { merge: ["merge", "--abort"], rebase: ["rebase", "--abort"], "cherry-pick": ["cherry-pick", "--abort"], revert: ["revert", "--abort"] }[status.operation];
  const result = await runGit(command, root, LOCAL_TIMEOUT);
  if (result.code !== 0) throw new GitCommandError(failure("Could not abort the Git operation", result));
  return { status: await readGitStatus(root), output: outputOf(result, `Aborted the ${status.operation}.`) };
}

export async function continueOperation(rootInput: string): Promise<GitActionResult> {
  const root = await resolveWorkspaceRoot(rootInput);
  const status = await readGitStatus(root);
  if (!status.operation) throw new GitCommandError("No merge, rebase, cherry-pick, or revert is in progress.");
  if (status.changes.some((change) => change.conflict)) throw new GitCommandError("Resolve every conflicted file before continuing.");
  await requireIdentity(root);
  const command = {
    merge: ["-c", "core.editor=true", "commit", "--no-edit"],
    rebase: ["-c", "core.editor=true", "rebase", "--continue"],
    "cherry-pick": ["-c", "core.editor=true", "cherry-pick", "--continue"],
    revert: ["-c", "core.editor=true", "revert", "--continue"],
  }[status.operation];
  const result = await runGit(command, root, LOCAL_TIMEOUT);
  if (result.code !== 0) throw new GitCommandError(failure("Could not continue the Git operation", result));
  return { status: await readGitStatus(root), output: outputOf(result, `Continued the ${status.operation}.`) };
}
