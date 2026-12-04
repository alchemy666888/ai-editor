"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { GitChange, GitConflictFile, GitStatus } from "@/lib/git-types";

const STORAGE_KEY = "notepad-web-git-roots";

interface WorkspaceChoice {
  id: string;
  name: string;
}

interface GitRootBinding {
  id: string;
  name: string;
  root: string;
}

interface GitPayload {
  status?: GitStatus;
  output?: string;
  file?: GitConflictFile;
  error?: string;
  suggestedRoot?: string | null;
}

function readBindings(): GitRootBinding[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]") as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is GitRootBinding => {
      if (!item || typeof item !== "object") return false;
      const binding = item as Partial<GitRootBinding>;
      return typeof binding.id === "string" && typeof binding.name === "string" && typeof binding.root === "string";
    });
  } catch {
    return [];
  }
}

function recallRoot(id: string, name: string, workspaces: WorkspaceChoice[]) {
  const bindings = readBindings();
  const byId = bindings.find((binding) => binding.id === id);
  if (byId) return byId.root;
  if (workspaces.filter((workspace) => workspace.name === name).length !== 1) return "";
  return bindings.find((binding) => binding.name === name)?.root ?? "";
}

function rememberRoot(id: string, name: string, root: string) {
  const next = readBindings().filter((binding) => binding.id !== id && !(binding.name === name && binding.root === root));
  next.unshift({ id, name, root });
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next.slice(0, 40)));
}

function changeLabel(change: GitChange) {
  if (change.conflict) return conflictLabel(change.conflictCode);
  if (change.untracked) return "untracked";
  const parts: string[] = [];
  if (change.staged.trim()) parts.push(`staged ${change.staged}`);
  if (change.unstaged.trim() && change.unstaged !== "?") parts.push(`unstaged ${change.unstaged}`);
  if (change.originalPath) parts.push(`from ${change.originalPath}`);
  return parts.join(", ") || "changed";
}

function conflictLabel(code: string | undefined) {
  switch (code) {
    case "UU": return "both modified";
    case "AA": return "both added";
    case "DD": return "both deleted";
    case "AU": return "added by us";
    case "UA": return "added by them";
    case "DU": return "deleted by us";
    case "UD": return "deleted by them";
    default: return "conflict";
  }
}

async function postGit(body: unknown): Promise<{ ok: boolean; payload: GitPayload }> {
  const response = await fetch("/api/git", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => null) as GitPayload | null;
  if (!payload) return { ok: false, payload: { error: "The Git service did not respond." } };
  if (!response.ok) return { ok: false, payload: { error: payload.error || "Git request failed.", status: payload.status } };
  return { ok: true, payload };
}

export default function GitPanel({
  workspaces,
  initialWorkspaceId,
  onClose,
  onOpenFolder,
}: {
  workspaces: WorkspaceChoice[];
  initialWorkspaceId: string;
  onClose: () => void;
  onOpenFolder: () => void;
}) {
  const titleId = useId();
  const request = useRef(0);
  const [workspaceId, setWorkspaceId] = useState(initialWorkspaceId);
  const workspace = workspaces.find((item) => item.id === workspaceId) ?? workspaces[0] ?? null;
  const onlyWorkspaceId = workspaces.length === 1 ? workspaces[0].id : "";
  const [root, setRoot] = useState("");
  const [editing, setEditing] = useState(true);
  const [suggested, setSuggested] = useState("");
  const [status, setStatus] = useState<GitStatus | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [output, setOutput] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState<GitConflictFile | null>(null);
  const [draft, setDraft] = useState("");

  useEffect(() => {
    if (!workspaceId && onlyWorkspaceId) setWorkspaceId(onlyWorkspaceId);
  }, [workspaceId, onlyWorkspaceId]);

  useEffect(() => {
    if (!workspace) return;
    const saved = recallRoot(workspace.id, workspace.name, workspaces);
    const token = ++request.current;
    setRoot(saved);
    setEditing(!saved);
    setStatus(null);
    setSelected([]);
    setOutput("");
    setError("");
    setConflict(null);
    setDraft("");
    setSuggested("");
    if (saved) void load(saved, token);
    else {
      void fetch(`/api/git?name=${encodeURIComponent(workspace.name)}`)
        .then((response) => response.json())
        .then((payload: GitPayload) => {
          if (token === request.current && payload.suggestedRoot) setSuggested(payload.suggestedRoot);
        })
        .catch(() => undefined);
    }
    return () => { request.current += 1; };
  }, [workspace?.id, workspace?.name]);

  async function load(nextRoot: string, token = ++request.current) {
    setBusy(true);
    setError("");
    try {
      const result = await postGit({ action: "status", root: nextRoot });
      if (token !== request.current) return;
      if (!result.ok || !result.payload.status) {
        setError(result.payload.error || "Could not read Git status.");
        setStatus(null);
        return;
      }
      applyStatus(result.payload.status);
      setEditing(false);
    } catch {
      if (token === request.current) setError("The Git service did not respond.");
    } finally {
      if (token === request.current) setBusy(false);
    }
  }

  function applyStatus(next: GitStatus) {
    setStatus(next);
    setRoot(next.root);
    setSelected(next.changes.filter((change) => !change.conflict).map((change) => change.path));
    if (workspace) {
      try { rememberRoot(workspace.id, workspace.name, next.root); } catch { /* storage unavailable */ }
    }
    if (conflict && !next.changes.some((change) => change.conflict && change.path === conflict.path)) {
      setConflict(null);
      setDraft("");
    }
  }

  async function run(body: unknown, fallback: string) {
    const token = ++request.current;
    setBusy(true);
    setError("");
    try {
      const result = await postGit(body);
      if (token !== request.current) return result;
      if (result.payload.status) applyStatus(result.payload.status);
      if (result.payload.output) setOutput(result.payload.output);
      if (!result.ok) setError(result.payload.error || fallback);
      else if (!result.payload.output) setOutput(fallback);
      return result;
    } catch {
      if (token === request.current) setError("The Git service did not respond.");
      return null;
    } finally {
      if (token === request.current) setBusy(false);
    }
  }

  async function openConflict(filePath: string) {
    if (!status) return;
    const token = ++request.current;
    setBusy(true);
    setError("");
    try {
      const result = await postGit({ action: "read", root: status.root, path: filePath });
      if (token !== request.current) return;
      if (!result.ok || !result.payload.file) {
        setError(result.payload.error || "Could not read the conflict.");
        return;
      }
      setConflict(result.payload.file);
      setDraft(result.payload.file.text ?? "");
    } catch {
      if (token === request.current) setError("The Git service did not respond.");
    } finally {
      if (token === request.current) setBusy(false);
    }
  }

  const conflicts = status?.changes.filter((change) => change.conflict) ?? [];
  const changes = status?.changes.filter((change) => !change.conflict) ?? [];
  const oursLabel = status?.operation === "rebase" ? "Keep ours (upstream)" : "Keep ours";
  const theirsLabel = status?.operation === "rebase" ? "Take theirs (replayed)" : "Take theirs";

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <div className="modal git-panel" role="dialog" aria-modal="true" aria-labelledby={titleId} aria-busy={busy}>
        <div className="git-title">
          <h2 id={titleId}>Git{workspace ? ` — ${workspace.name}` : ""}</h2>
          <button type="button" className="panel-close" aria-label="Close Git panel" onClick={onClose}>×</button>
        </div>
        {!workspace && <>
          <p>Open a local folder first. Git runs against that workspace on the machine serving this app.</p>
          <div className="modal-actions"><button type="button" className="primary" onClick={onOpenFolder}>Open folder</button></div>
        </>}
        {workspace && <>
          {workspaces.length > 1 && <label className="git-field">Workspace
            <select aria-label="Git workspace" value={workspace.id} onChange={(event) => setWorkspaceId(event.target.value)}>
              {workspaces.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>}
          {editing || !status ? (
            <form className="git-connect" onSubmit={(event) => { event.preventDefault(); void load(root); }}>
              <label className="git-field">Directory on this machine
                <input aria-label="Directory on this machine" value={root} spellCheck={false} onChange={(event) => setRoot(event.target.value)} placeholder="/absolute/path/to/workspace" />
              </label>
              <p className="git-hint">The folder picker does not reveal the real path. Enter this workspace’s directory on the computer running Notepad Web. Status, commit, pull, and push use that computer’s git, including a GitHub or GitLab remote already configured in the repository.</p>
              {suggested && suggested !== root && <button type="button" onClick={() => setRoot(suggested)}>Use {suggested}</button>}
              <div className="git-actions">
                <button type="submit" className="primary" disabled={busy}>Show status</button>
              </div>
            </form>
          ) : (
            <p className="git-root"><span>{status.root}</span> <button type="button" onClick={() => setEditing(true)}>Change</button></p>
          )}

          {status && <section className="git-summary" aria-label="Git status">
            <p className="git-branch">Branch <strong>{status.branch}</strong>
              {status.remote && <span className={`git-badge ${status.remote.host}`}>{status.remote.label}</span>}
              {status.operation && <span className="git-badge conflict">{status.operation} in progress</span>}
            </p>
            {status.upstream && <p className="git-hint">Tracking {status.upstream}{status.ahead || status.behind ? ` · ${status.ahead} ahead, ${status.behind} behind` : ""}. Ahead and behind reflect the last fetch.</p>}
            {status.remote && <p className="git-url">{status.remote.name}: {status.remote.url}</p>}
            {!status.remote && <p className="git-hint">No remote yet. Add a GitHub or GitLab remote with git remote add on this machine, then pull or push.</p>}
            <div className="git-actions">
              <button type="button" onClick={() => void load(status.root)} disabled={busy}>Refresh</button>
              <button type="button" onClick={() => void run({ action: "pull", root: status.root }, "Pull completed.")} disabled={busy || !status.remote || Boolean(status.operation)}>Pull</button>
              <button type="button" onClick={() => void run({ action: "push", root: status.root }, "Push completed.")} disabled={busy || !status.remote || Boolean(status.operation)}>Push</button>
            </div>
            <p className="git-hint">Pull and push use the repository’s git remote. GitHub and GitLab authenticate with the SSH key or credential helper on this computer.</p>
          </section>}

          {status?.operation && <section className="git-operation" aria-label="Git operation">
            <p>{status.operation === "rebase" ? "A rebase is in progress. During a rebase, ours is the branch you are rebasing onto and theirs is the commit being replayed." : `A ${status.operation} is in progress.`}</p>
            <div className="git-actions">
              <button type="button" onClick={() => void run({ action: "abort", root: status.root }, "Aborted.")} disabled={busy}>Abort</button>
              <button type="button" className="primary" onClick={() => void run({ action: "continue", root: status.root }, "Continued.")} disabled={busy || conflicts.length > 0}>Continue</button>
            </div>
          </section>}

          {conflicts.length > 0 && <section aria-label="Conflicts">
            <h3>Conflicts</h3>
            <ul className="git-changes">
              {conflicts.map((change) => (
                <li key={change.path}>
                  <button type="button" aria-pressed={conflict?.path === change.path} onClick={() => void openConflict(change.path)}>{change.path}</button>
                  <span>{changeLabel(change)}</span>
                </li>
              ))}
            </ul>
            {conflict && <div className="git-conflict">
              <h3>{conflict.path}</h3>
              {conflict.binary && <p>This file is binary. Choose one side.</p>}
              {conflict.truncated && <p>This file is too large to edit here. Choose one side.</p>}
              {!conflict.binary && !conflict.truncated && <textarea aria-label={`Resolved text for ${conflict.path}`} className="git-editor" value={draft} spellCheck={false} onChange={(event) => setDraft(event.target.value)} />}
              <div className="git-actions">
                <button type="button" onClick={() => void run({ action: "resolve", root: status?.root, path: conflict.path, mode: "ours" }, "Resolved.")} disabled={busy}>{oursLabel}</button>
                <button type="button" onClick={() => void run({ action: "resolve", root: status?.root, path: conflict.path, mode: "theirs" }, "Resolved.")} disabled={busy}>{theirsLabel}</button>
                {!conflict.binary && !conflict.truncated && <button type="button" className="primary" onClick={() => void run({ action: "resolve", root: status?.root, path: conflict.path, mode: "manual", text: draft }, "Marked resolved.")} disabled={busy}>Save and mark resolved</button>}
              </div>
            </div>}
          </section>}

          {status && !status.operation && <form onSubmit={(event) => { event.preventDefault(); void run({ action: "commit", root: status.root, message, paths: selected }, "Commit created.").then((result) => { if (result?.ok) setMessage(""); }); }}>
            <h3>Changes</h3>
            {changes.length === 0 && <p className="git-hint">Clean working tree.</p>}
            {changes.length > 0 && <>
              <label className="git-check"><input type="checkbox" checked={selected.length === changes.length} onChange={(event) => setSelected(event.target.checked ? changes.map((change) => change.path) : [])} /> Select all</label>
              <ul className="git-changes">
                {changes.map((change) => (
                  <li key={change.path}>
                    <label className="git-check">
                      <input type="checkbox" checked={selected.includes(change.path)} onChange={(event) => setSelected((current) => event.target.checked ? [...current, change.path] : current.filter((item) => item !== change.path))} />
                      <span>{change.path}</span>
                    </label>
                    <span>{changeLabel(change)}</span>
                  </li>
                ))}
              </ul>
            </>}
            <label className="git-field">Commit message
              <textarea aria-label="Commit message" value={message} onChange={(event) => setMessage(event.target.value)} rows={3} />
            </label>
            <div className="git-actions">
              <button type="submit" className="primary" disabled={busy || !message.trim() || selected.length === 0 || conflicts.length > 0}>Commit</button>
            </div>
          </form>}

          {error && <p className="git-error" role="alert">{error}</p>}
          {output && <pre className="git-output" aria-live="polite">{output}</pre>}
        </>}
      </div>
    </div>
  );
}
