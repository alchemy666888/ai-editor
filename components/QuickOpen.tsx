"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { QUICK_OPEN_DEFAULT_WIDTH, QUICK_OPEN_GUTTER, QUICK_OPEN_MIN_WIDTH, layoutQuickOpenWidth, matchQuickOpen, type QuickOpenEntry } from "@/lib/quick-open";

type ResizeOrigin = { startX: number; startWidth: number; left: number; top: number };
type PreferredSize = { left: number; top: number; width: number };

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
  const [preferred, setPreferred] = useState<PreferredSize | null>(null);
  const [viewportWidth, setViewportWidth] = useState<number | null>(null);
  const selectedRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const resizeOrigin = useRef<ResizeOrigin | null>(null);
  const focusBeforeResize = useRef<HTMLElement | null>(null);
  const result = matchQuickOpen(entries, { query, regex, caseSensitive, workspaceId });
  const selectedIndex = result.matches.length ? Math.min(selected, result.matches.length - 1) : 0;
  const placed = preferred && viewportWidth != null
    ? { ...layoutQuickOpenWidth(preferred.left, preferred.width, viewportWidth), top: preferred.top }
    : null;
  const maxWidth = Math.max(0, (viewportWidth ?? 0) - QUICK_OPEN_GUTTER * 2);

  useEffect(() => {
    selectedRef.current?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex, query, regex, caseSensitive, workspaceId]);

  useEffect(() => {
    const update = () => setViewportWidth(window.innerWidth);
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  function applyWidth(left: number, width: number, top: number) {
    const next = layoutQuickOpenWidth(left, width, window.innerWidth);
    setPreferred({ left: next.left, top: Math.round(top), width: next.width });
    setViewportWidth(window.innerWidth);
  }

  function finishResize() {
    resizeOrigin.current = null;
    const restore = focusBeforeResize.current;
    focusBeforeResize.current = null;
    restore?.focus();
  }

  function onResizePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    event.preventDefault();
    event.stopPropagation();
    focusBeforeResize.current = document.activeElement instanceof HTMLElement && document.activeElement !== event.currentTarget ? document.activeElement : null;
    const rect = dialog.getBoundingClientRect();
    resizeOrigin.current = { startX: event.clientX, startWidth: rect.width, left: rect.left, top: rect.top };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function onResizePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const origin = resizeOrigin.current;
    if (!origin || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    applyWidth(origin.left, origin.startWidth + event.clientX - origin.startX, origin.top);
  }

  function onResizePointerEnd(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    finishResize();
  }

  function onResizeKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const dialog = dialogRef.current;
    if (!dialog) return;
    const rect = dialog.getBoundingClientRect();
    const delta = event.key === "ArrowRight" ? 32 : -32;
    applyWidth(rect.left, rect.width + delta, rect.top);
  }

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div
        ref={dialogRef}
        className="modal quick-open"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        style={placed
          ? { position: "fixed", margin: 0, width: placed.width, left: placed.left, top: placed.top }
          : { width: `min(${QUICK_OPEN_DEFAULT_WIDTH}px, 100%)` }}
      >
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
        <div
          className="quick-open-resize"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize width"
          aria-valuemin={viewportWidth == null ? QUICK_OPEN_MIN_WIDTH : Math.min(QUICK_OPEN_MIN_WIDTH, maxWidth)}
          aria-valuemax={viewportWidth == null ? undefined : maxWidth}
          aria-valuenow={placed?.width}
          tabIndex={0}
          title="Drag to resize width"
          onPointerDown={onResizePointerDown}
          onPointerMove={onResizePointerMove}
          onPointerUp={onResizePointerEnd}
          onPointerCancel={onResizePointerEnd}
          onLostPointerCapture={finishResize}
          onKeyDown={onResizeKeyDown}
        />
      </div>
    </div>
  );
}
