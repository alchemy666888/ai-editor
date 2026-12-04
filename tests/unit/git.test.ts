import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { classifyGitRemote, redactGitText, remoteHostname } from "../../lib/git-remote";
import { parsePorcelainV2 } from "../../lib/git-status";
import {
  abortOperation,
  commitChanges,
  continueOperation,
  pullRemote,
  pushRemote,
  readGitStatus,
  resolveConflict,
  suggestWorkspaceRoot,
} from "../../lib/git";

const exec = promisify(execFile);
const created: string[] = [];

afterEach(async () => {
  await Promise.all(created.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir() {
  const dir = await mkdtemp(path.join(tmpdir(), "notepad-git-"));
  created.push(dir);
  return dir;
}

async function git(cwd: string, args: string[]) {
  await exec("git", args, { cwd });
}

async function initRepo() {
  const dir = await tempDir();
  await git(dir, ["init", "-b", "main"]);
  await git(dir, ["config", "user.name", "Notepad Test"]);
  await git(dir, ["config", "user.email", "notepad@example.com"]);
  await git(dir, ["config", "core.autocrlf", "false"]);
  await git(dir, ["config", "commit.gpgsign", "false"]);
  await git(dir, ["config", "pull.rebase", "false"]);
  return dir;
}

async function mergeOther(dir: string) {
  try {
    await git(dir, ["merge", "other"]);
  } catch (error) {
    const status = (error as { code?: number }).code;
    if (status !== 1) throw error;
  }
}

describe("git remotes", () => {
  it("classifies GitHub and GitLab HTTPS and SSH URLs", () => {
    expect(classifyGitRemote("https://github.com/owner/repo.git")).toMatchObject({ host: "github", label: "GitHub" });
    expect(classifyGitRemote("https://user:ghp_secret@github.com/owner/repo")).toMatchObject({ host: "github", hostname: "github.com" });
    expect(classifyGitRemote("git@github.com:owner/repo.git")).toMatchObject({ host: "github" });
    expect(classifyGitRemote("ssh://git@github.com/owner/repo.git")).toMatchObject({ host: "github" });
    expect(classifyGitRemote("ssh://git@github.example.com/owner/repo.git")).toMatchObject({ host: "github", label: "GitHub" });
    expect(classifyGitRemote("https://gitlab.com/group/sub/repo.git")).toMatchObject({ host: "gitlab", label: "GitLab" });
    expect(classifyGitRemote("git@gitlab.com:group/repo.git")).toMatchObject({ host: "gitlab" });
    expect(classifyGitRemote("https://gitlab.example.com/group/repo.git")).toMatchObject({ host: "gitlab", label: "GitLab" });
    expect(classifyGitRemote("file:///tmp/repo.git").host).toBe("other");
    expect(classifyGitRemote("https://example.com/owner/repo.git")).toMatchObject({ host: "other", label: "example.com" });
    expect(remoteHostname("C:/not/a/remote")).toBeNull();
  });

  it("redacts credentials in git output", () => {
    expect(redactGitText("fatal: https://git:ghp_supersecret@github.com/a/b")).toBe("fatal: https://git:***@github.com/a/b");
    expect(redactGitText("token glpat-abcDEF123")).toBe("token glpat-***");
  });
});

describe("git status parser", () => {
  it("reads branch tracking, renames, untracked files, and conflicts", () => {
    const text = [
      "# branch.oid abc",
      "# branch.head main",
      "# branch.upstream origin/main",
      "# branch.ab +2 -1",
      "1 .M N... 100644 100644 100644 aaa bbb notes.txt",
      "2 RM N... 100644 100644 100644 aaa bbb R100 new name.txt",
      "old name.txt",
      "? extra file.txt",
      "u UU N... 100644 100644 100644 100644 h1 h2 h3 README.md",
    ].join("\0");
    const parsed = parsePorcelainV2(text);
    expect(parsed).toMatchObject({ branch: "main", detached: false, upstream: "origin/main", ahead: 2, behind: 1 });
    expect(parsed.changes).toEqual([
      expect.objectContaining({ path: "notes.txt", staged: " ", unstaged: "M", untracked: false, conflict: false }),
      expect.objectContaining({ path: "new name.txt", originalPath: "old name.txt", staged: "R", unstaged: "M" }),
      expect.objectContaining({ path: "extra file.txt", untracked: true }),
      expect.objectContaining({ path: "README.md", conflict: true, conflictCode: "UU" }),
    ]);
  });
});

describe("local git", () => {
  it("commits through the git binary and refuses paths outside the repository", async () => {
    const dir = await initRepo();
    await writeFile(path.join(dir, "notes.txt"), "hello\n");
    const first = await commitChanges(dir, "initial", ["notes.txt"]);
    expect(first.status).toMatchObject({ branch: "main", changes: [], ahead: 0, behind: 0 });
    expect(first.output).toMatch(/initial/);

    await writeFile(path.join(dir, "notes.txt"), "hello\nworld\n");
    await writeFile(path.join(dir, "extra.txt"), "extra\n");
    const dirty = await readGitStatus(dir);
    expect(dirty.changes).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "notes.txt", unstaged: "M" }),
      expect.objectContaining({ path: "extra.txt", untracked: true }),
    ]));
    const second = await commitChanges(dir, "update notes", ["notes.txt"]);
    expect(second.status.changes).toEqual([expect.objectContaining({ path: "extra.txt", untracked: true })]);

    await expect(commitChanges(dir, "nope", ["../outside.txt"])).rejects.toThrow(/inside the repository/);
    await expect(readGitStatus("relative/path")).rejects.toThrow(/absolute path/);
    const plain = await tempDir();
    await expect(readGitStatus(plain)).rejects.toThrow(/not a Git repository/);
    await expect(commitChanges(dir, "   ", ["extra.txt"])).rejects.toThrow(/commit message/);
  });

  it("reports GitHub and GitLab remotes without calling a host API", async () => {
    const dir = await initRepo();
    await git(dir, ["remote", "add", "origin", "https://github.com/example/repo.git"]);
    expect(await readGitStatus(dir)).toMatchObject({ remote: { name: "origin", host: "github", label: "GitHub" } });
    await git(dir, ["remote", "set-url", "origin", "git@gitlab.com:example/repo.git"]);
    expect(await readGitStatus(dir)).toMatchObject({ remote: { name: "origin", host: "gitlab", label: "GitLab", url: "git@gitlab.com:example/repo.git" } });
    await git(dir, ["remote", "set-url", "origin", "https://git:ghp_supersecret@github.com/example/repo.git"]);
    const redacted = await readGitStatus(dir);
    expect(redacted.remote?.host).toBe("github");
    expect(redacted.remote?.url).not.toContain("ghp_supersecret");
    expect(redacted.remote?.url).toContain("***");
  });

  it("pushes and pulls through a standard git remote", async () => {
    const bare = await tempDir();
    await git(bare, ["init", "--bare", "-b", "main"]);
    const origin = `file://${bare}`;
    const source = await initRepo();
    await writeFile(path.join(source, "notes.txt"), "one\n");
    await git(source, ["add", "notes.txt"]);
    await git(source, ["commit", "-m", "one"]);
    await git(source, ["remote", "add", "origin", origin]);
    const pushed = await pushRemote(source);
    expect(pushed.status.upstream).toBe("origin/main");
    expect(pushed.status.ahead).toBe(0);

    const parent = await tempDir();
    await exec("git", ["clone", origin, "clone"], { cwd: parent });
    const clone = path.join(parent, "clone");
    await git(clone, ["config", "user.name", "Notepad Test"]);
    await git(clone, ["config", "user.email", "notepad@example.com"]);
    await git(clone, ["config", "commit.gpgsign", "false"]);
    await git(clone, ["config", "pull.rebase", "false"]);
    await writeFile(path.join(clone, "notes.txt"), "two\n");
    await commitChanges(clone, "two", ["notes.txt"]);
    await pushRemote(clone);
    const pulled = await pullRemote(source);
    expect(pulled.output).toMatch(/Fast-forward|Updating|notes\.txt/i);
    expect(await readFile(path.join(source, "notes.txt"), "utf8")).toBe("two\n");
    expect((await readGitStatus(source)).remote?.host).toBe("other");
  });

  it("resolves a content conflict with ours, theirs, or edited text", async () => {
    const dir = await initRepo();
    await writeFile(path.join(dir, "notes.txt"), "base\n");
    await git(dir, ["add", "notes.txt"]);
    await git(dir, ["commit", "-m", "base"]);
    await git(dir, ["checkout", "-b", "other"]);
    await writeFile(path.join(dir, "notes.txt"), "theirs\n");
    await git(dir, ["commit", "-am", "theirs"]);
    await git(dir, ["checkout", "main"]);
    await writeFile(path.join(dir, "notes.txt"), "ours\n");
    await git(dir, ["commit", "-am", "ours"]);
    await mergeOther(dir);

    const conflicted = await readGitStatus(dir);
    expect(conflicted.operation).toBe("merge");
    expect(conflicted.changes).toEqual([expect.objectContaining({ path: "notes.txt", conflict: true, conflictCode: "UU" })]);
    await resolveConflict(dir, "notes.txt", "ours");
    expect(await readFile(path.join(dir, "notes.txt"), "utf8")).toBe("ours\n");
    await abortOperation(dir);
    expect(await readFile(path.join(dir, "notes.txt"), "utf8")).toBe("ours\n");
    expect((await readGitStatus(dir)).operation).toBeUndefined();

    await mergeOther(dir);
    await resolveConflict(dir, "notes.txt", "theirs");
    expect(await readFile(path.join(dir, "notes.txt"), "utf8")).toBe("theirs\n");
    await abortOperation(dir);

    await mergeOther(dir);
    const outside = path.join(await tempDir(), "secret.txt");
    await writeFile(outside, "secret");
    await rm(path.join(dir, "notes.txt"));
    await symlink(outside, path.join(dir, "notes.txt"));
    await expect(resolveConflict(dir, "notes.txt", "manual", "hacked\n")).rejects.toThrow(/symlink/);
    expect(await readFile(outside, "utf8")).toBe("secret");
    await rm(path.join(dir, "notes.txt"));
    await resolveConflict(dir, "notes.txt", "manual", "resolved\n");
    expect(await readFile(path.join(dir, "notes.txt"), "utf8")).toBe("resolved\n");
    const continued = await continueOperation(dir);
    expect(continued.status.operation).toBeUndefined();
    expect(continued.status.changes).toEqual([]);
  });

  it("resolves a modify/delete conflict by taking the deleted side", async () => {
    const dir = await initRepo();
    await mkdir(path.join(dir, "src"));
    await writeFile(path.join(dir, "src", "notes.txt"), "base\n");
    await git(dir, ["add", "src/notes.txt"]);
    await git(dir, ["commit", "-m", "base"]);
    await git(dir, ["checkout", "-b", "other"]);
    await git(dir, ["rm", "src/notes.txt"]);
    await git(dir, ["commit", "-m", "delete"]);
    await git(dir, ["checkout", "main"]);
    await writeFile(path.join(dir, "src", "notes.txt"), "edited\n");
    await git(dir, ["commit", "-am", "edit"]);
    await mergeOther(dir);
    expect((await readGitStatus(dir)).changes).toEqual([
      expect.objectContaining({ path: "src/notes.txt", conflict: true, conflictCode: "UD" }),
    ]);
    await resolveConflict(dir, "src/notes.txt", "theirs");
    await expect(readFile(path.join(dir, "src", "notes.txt"))).rejects.toMatchObject({ code: "ENOENT" });
    await continueOperation(dir);
    expect((await readGitStatus(dir)).changes).toEqual([]);
  });

  it("suggests the served repository when the workspace name matches it", async () => {
    const name = path.basename(process.cwd());
    const suggested = await suggestWorkspaceRoot(name);
    expect(suggested && path.basename(suggested)).toBe(name);
    expect(await suggestWorkspaceRoot("not-the-served-folder")).toBeNull();
  });
});
