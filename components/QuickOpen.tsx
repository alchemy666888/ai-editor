"use client";

import { useEffect, useId, useRef, useState } from "react";
import { matchQuickOpen, type QuickOpenEntry } from "@/lib/quick-open";

export default function QuickOpen({
  entries,
  workspaces,
  initialWorkspaceId = "all",
  onOpen,
  onClose,
  onOpenFolder,
}: {
  entries: QuickOpenEntry[];
  workspaces: { id: string; name: string }[];
  initialWorkspaceId?: string;
  onOpen: (entry: QuickOpenEntry) => void;
  onClose: () => void;
  onOpenFolder: () => void;
}) {
  const titleId = useId();
  const listId = useId();
  const [query, setQuery] = useState("");
  const [regex, setRegex] = useState(false);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [workspaceId, setWorkspaceId] = useState(initialWorkspaceId);
  const [selected, setSelected] = useState(0);
  const selectedRef = useRef<HTMLButtonElement>(null);
  const result = matchQuickOpen(entries, { query, regex, caseSensitive, workspaceId });
  const selectedIndex = result.matches.length ? Math.min(selected, result.matches.length - 1) : 0;

  useEffect(() => {
    selectedRef.current?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex, query, regex, caseSensitive, workspaceId]);

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="modal quick-open" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId}>Go to file</h2>
        <p>Type a file name or path. Plain text matches that text; a regular expression matches the name or the path.</p>
        <input
          autoFocus
          aria-label="File name or path"
          aria-controls={listId}
          aria-activedescendant={result.matches.length ? `${listId}-${selectedIndex}` : undefined}
          placeholder="Filename or path"
          value={query}
          onChange={(event) => { setQuery(event.target.value); setSelected(0); }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setSelected((index) => Math.min(index + 1, Math.max(result.matches.length - 1, 0)));
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setSelected((index) => Math.max(index - 1, 0));
            } else if (event.key === "Enter") {
              event.preventDefault();
              const match = result.matches[selectedIndex];
              if (match) onOpen(match);
            } else if (event.key === "Escape") {
              event.preventDefault();
              onClose();
            }
          }}
        />
        <div className="quick-open-options">
          <label><input type="checkbox" checked={regex} onChange={(event) => { setRegex(event.target.checked); setSelected(0); }} /> Regular expression</label>
          <label><input type="checkbox" checked={caseSensitive} onChange={(event) => { setCaseSensitive(event.target.checked); setSelected(0); }} /> Match case</label>
          <label>
            Workspace
            <select aria-label="Workspace filter" value={workspaceId} onChange={(event) => { setWorkspaceId(event.target.value); setSelected(0); }}>
              <option value="all">All workspaces</option>
              {workspaces.map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.name}</option>)}
            </select>
          </label>
        </div>
        {result.error && <p className="quick-open-error" role="alert">{result.error}</p>}
        {!entries.length && <p className="quick-open-empty">Open a local folder to search its files. <button type="button" onClick={onOpenFolder}>Open folder</button></p>}
        {!!entries.length && !result.error && !result.matches.length && <p className="quick-open-empty">No files match.</p>}
        <div id={listId} className="quick-results" role="listbox" aria-label="Matching files">
          {result.matches.map((entry, index) => (
            <button
              id={`${listId}-${index}`}
              key={`${entry.workspaceId}:${entry.relativePath}`}
              ref={index === selectedIndex ? selectedRef : undefined}
              role="option"
              aria-selected={index === selectedIndex}
              type="button"
              onMouseEnter={() => setSelected(index)}
              onClick={() => onOpen(entry)}
            >
              <span className="qo-name">{entry.name}</span>
              <span className="qo-path">{entry.workspaceName}/{entry.relativePath}</span>
            </button>
          ))}
        </div>
        <p className="quick-open-count">{query.trim() ? `${result.total} match${result.total === 1 ? "" : "es"}` : `${result.total} file${result.total === 1 ? "" : "s"}`}{result.total > result.matches.length ? `, showing ${result.matches.length}` : ""}</p>
      </div>
    </div>
  );
}
