"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import {
  compileContentQuery,
  filesInScope,
  searchContents,
  type ContentFileRef,
  type ContentHit,
  type ContentRead,
  type ContentSearchSnapshot,
} from "@/lib/content-search";

const idleSnapshot: ContentSearchSnapshot = { hits: [], scanned: 0, total: 0, skipped: 0, truncated: false, done: true };

function useDebounced(value: string, delay: number) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

export default function ContentSearch({
  files,
  workspaces,
  initialWorkspaceId = "all",
  readFile,
  onOpen,
  onClose,
  onOpenFolder,
}: {
  files: ContentFileRef[];
  workspaces: { id: string; name: string }[];
  initialWorkspaceId?: string;
  readFile: (file: ContentFileRef) => Promise<ContentRead>;
  onOpen: (hit: ContentHit) => void;
  onClose: () => void;
  onOpenFolder: () => void;
}) {
  const titleId = useId();
  const listId = useId();
  const [query, setQuery] = useState("");
  const [folder, setFolder] = useState("");
  const [regex, setRegex] = useState(false);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [workspaceId, setWorkspaceId] = useState(initialWorkspaceId);
  const [selected, setSelected] = useState(0);
  const [error, setError] = useState("");
  const [snapshot, setSnapshot] = useState<ContentSearchSnapshot>(idleSnapshot);
  const selectedRef = useRef<HTMLButtonElement>(null);
  const debouncedQuery = useDebounced(query, 160);
  const debouncedFolder = useDebounced(folder, 160);
  const activeWorkspace = workspaces.some((workspace) => workspace.id === workspaceId) ? workspaceId : "all";
  const scoped = filesInScope(files, { workspaceId: activeWorkspace, folder: debouncedFolder });
  const hits = snapshot.hits;
  const selectedIndex = hits.length ? Math.min(selected, hits.length - 1) : 0;
  const searching = Boolean(debouncedQuery.trim()) && !error && (!snapshot.done || snapshot.total !== scoped.length);

  useEffect(() => {
    setWorkspaceId(initialWorkspaceId);
  }, [initialWorkspaceId]);

  useEffect(() => {
    selectedRef.current?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex, debouncedQuery, regex, caseSensitive, activeWorkspace, debouncedFolder]);

  useEffect(() => {
    const compiled = compileContentQuery({ query: debouncedQuery, regex, caseSensitive });
    if ("empty" in compiled) {
      setError("");
      setSnapshot(idleSnapshot);
      return;
    }
    if ("error" in compiled) {
      setError(compiled.error);
      setSnapshot(idleSnapshot);
      return;
    }
    const controller = new AbortController();
    const batch = filesInScope(files, { workspaceId: activeWorkspace, folder: debouncedFolder });
    setError("");
    setSnapshot({ hits: [], scanned: 0, total: batch.length, skipped: 0, truncated: false, done: batch.length === 0 });
    void searchContents(batch, compiled.expression, readFile, {
      signal: controller.signal,
      onUpdate: (next) => {
        if (!controller.signal.aborted) setSnapshot(next);
      },
    });
    return () => controller.abort();
  }, [debouncedQuery, debouncedFolder, regex, caseSensitive, activeWorkspace, files, readFile]);

  const openSelected = (hit: ContentHit | undefined) => {
    if (hit) onOpen(hit);
  };

  const onQueryKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSelected((index) => Math.min(index + 1, Math.max(hits.length - 1, 0)));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setSelected((index) => Math.max(index - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      openSelected(hits[selectedIndex]);
    } else if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
  };

  const showEmpty = Boolean(files.length && !error && debouncedQuery.trim() && snapshot.done && snapshot.total === scoped.length && !hits.length && !searching);

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="modal content-search" role="dialog" aria-modal="true" aria-labelledby={titleId} aria-busy={searching}>
        <h2 id={titleId}>Find in files</h2>
        <p>Search text inside indexed files across every workspace, one workspace, or a folder such as src.</p>
        <input
          autoFocus
          aria-label="Text to find"
          aria-controls={listId}
          aria-activedescendant={hits.length ? `${listId}-${selectedIndex}` : undefined}
          placeholder="Text to find"
          value={query}
          autoComplete="off"
          onChange={(event) => { setQuery(event.target.value); setSelected(0); }}
          onKeyDown={onQueryKeyDown}
        />
        <div className="content-search-options">
          <label><input type="checkbox" checked={regex} onChange={(event) => { setRegex(event.target.checked); setSelected(0); }} /> Regular expression</label>
          <label><input type="checkbox" checked={caseSensitive} onChange={(event) => { setCaseSensitive(event.target.checked); setSelected(0); }} /> Match case</label>
          <label>
            Workspace
            <select aria-label="Workspace filter" value={activeWorkspace} onChange={(event) => { setWorkspaceId(event.target.value); setSelected(0); }}>
              <option value="all">All workspaces</option>
              {workspaces.map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.name}</option>)}
            </select>
          </label>
          <label>
            Folder
            <input aria-label="Folder" placeholder="src/components" value={folder} autoComplete="off" onChange={(event) => { setFolder(event.target.value); setSelected(0); }} onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); onClose(); } else if (event.key === "Enter") { event.preventDefault(); openSelected(hits[selectedIndex]); } }} />
          </label>
        </div>
        {error && <p className="content-search-error" role="alert">{error}</p>}
        {!files.length && <p className="content-search-empty">Open a local folder to search inside its files. <button type="button" onClick={onOpenFolder}>Open folder</button></p>}
        {showEmpty && <p className="content-search-empty">{scoped.length ? "No matching lines." : "No indexed files in that folder."}</p>}
        <div id={listId} className="content-results" role="listbox" aria-label="Matching lines">
          {hits.map((hit, index) => (
            <button
              id={`${listId}-${index}`}
              key={`${hit.workspaceId}:${hit.relativePath}:${hit.line}:${hit.column}`}
              ref={index === selectedIndex ? selectedRef : undefined}
              role="option"
              aria-selected={index === selectedIndex}
              type="button"
              onMouseEnter={() => setSelected(index)}
              onClick={() => onOpen(hit)}
            >
              <span className="cs-path">{hit.workspaceName}/{hit.relativePath}:{hit.line}</span>
              <span className="cs-line">{hit.preview}</span>
            </button>
          ))}
        </div>
        <p className="content-search-count">{statusText({ query: debouncedQuery, error, hasFiles: files.length > 0, scopedCount: scoped.length, snapshot, searching })}</p>
      </div>
    </div>
  );
}

function statusText({
  query,
  error,
  hasFiles,
  scopedCount,
  snapshot,
  searching,
}: {
  query: string;
  error: string;
  hasFiles: boolean;
  scopedCount: number;
  snapshot: ContentSearchSnapshot;
  searching: boolean;
}) {
  if (!hasFiles || !query.trim()) return "Enter text to search inside indexed files.";
  if (error) return "";
  if (searching) return `Searching… ${snapshot.total === scopedCount ? snapshot.scanned : 0} of ${scopedCount} files`;
  if (!scopedCount) return "No indexed files in that folder.";
  if (!snapshot.hits.length) {
    const skippedNote = snapshot.skipped ? ` Skipped ${snapshot.skipped} binary, large, or unreadable file${snapshot.skipped === 1 ? "" : "s"}.` : "";
    return `0 matching lines.${skippedNote}`;
  }
  const lines = `${snapshot.hits.length} matching line${snapshot.hits.length === 1 ? "" : "s"}`;
  const cap = snapshot.truncated ? " Showing the first matches." : "";
  const skipped = snapshot.skipped ? ` Skipped ${snapshot.skipped} binary, large, or unreadable file${snapshot.skipped === 1 ? "" : "s"}.` : "";
  return `${lines}.${cap}${skipped}`;
}
