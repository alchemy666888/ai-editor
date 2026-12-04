"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import { EditorView, highlightActiveLine, keymap, lineNumbers } from "@codemirror/view";
import { defaultHighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { defaultKeymap, history, historyKeymap, indentLess, indentMore, indentWithTab, redo, selectAll, undo } from "@codemirror/commands";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { html } from "@codemirror/lang-html";
import { css } from "@codemirror/lang-css";
import { decodeFile, detectLanguage, encodeDocument } from "@/lib/files";
import { findMatch, replaceAllText, replacementFor, type SearchOptions } from "@/lib/search";
import { loadRecovery, saveRecovery } from "@/lib/recovery";
import type { QuickOpenEntry } from "@/lib/quick-open";
import { directoryPermission, filesFromLocalFolder, indexDirectory, loadWorkspaceRecords, requestDirectoryAccess, saveWorkspaceRecords, type WorkspaceFile } from "@/lib/workspaces";
import type { DocumentTab, Encoding, FileSystemDirectoryHandleLike, FileSystemFileHandleLike, LanguageId, LineEnding, RecoveredDocument } from "@/lib/types";
import QuickOpen from "@/components/QuickOpen";

declare global {
  interface Window {
    showOpenFilePicker?: (options?: unknown) => Promise<FileSystemFileHandleLike[]>;
    showSaveFilePicker?: (options?: unknown) => Promise<FileSystemFileHandleLike>;
    showDirectoryPicker?: (options?: { mode?: "read" | "readwrite" }) => Promise<FileSystemDirectoryHandleLike>;
  }
}

interface Workspace {
  id: string;
  name: string;
  handle?: FileSystemDirectoryHandleLike;
  files: WorkspaceFile[];
  status: "indexing" | "ready" | "needs-access" | "unavailable";
  truncated: boolean;
  persisted: boolean;
}

const initialSearch: SearchOptions = { query: "", caseSensitive: false, wholeWord: false, regex: false, wrap: true };

function id() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
}

function languageExtension(language: LanguageId): Extension {
  if (language === "javascript") return javascript({ jsx: true });
  if (language === "typescript") return javascript({ typescript: true, jsx: true });
  if (language === "json") return json();
  if (language === "html") return html();
  if (language === "css") return css();
  return [];
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export default function NotepadApp() {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const documentsRef = useRef<DocumentTab[]>([]);
  const activeIdRef = useRef<string>("");
  const untitledRef = useRef(1);
  const recoveryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const directoryInputRef = useRef<HTMLInputElement>(null);
  const workspacesRef = useRef<Workspace[]>([]);
  const persistWarningRef = useRef(false);
  const wrapCompartmentsRef = useRef(new Map<string, Compartment>());
  const [version, setVersion] = useState(0);
  const [activeId, setActiveId] = useState("");
  const [ready, setReady] = useState(false);
  const [menu, setMenu] = useState<string | null>(null);
  const [wordWrap, setWordWrap] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState<SearchOptions>(initialSearch);
  const [replacement, setReplacement] = useState("");
  const [message, setMessage] = useState("Ready");
  const [closeTarget, setCloseTarget] = useState<string | null>(null);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickOpenWorkspace, setQuickOpenWorkspace] = useState("all");

  const active = documentsRef.current.find((document) => document.id === activeId);

  const requestRender = useCallback(() => setVersion((value) => value + 1), []);

  const recoverySnapshot = useCallback((): RecoveredDocument[] => documentsRef.current.map((document) => ({
    id: document.id,
    name: document.name,
    text: document.state.doc.toString(),
    savedText: document.savedText,
    dirty: document.dirty,
    encoding: document.encoding,
    lineEnding: document.lineEnding,
    language: document.language,
    selection: {
      anchor: document.state.selection.main.anchor,
      head: document.state.selection.main.head,
    },
    scrollTop: document.scrollTop,
    recovered: document.dirty || document.recovered,
  })), []);

  const scheduleRecovery = useCallback(() => {
    if (recoveryTimer.current) clearTimeout(recoveryTimer.current);
    recoveryTimer.current = setTimeout(() => {
      void saveRecovery(recoverySnapshot()).catch(() => setMessage("Recovery storage is unavailable."));
    }, 150);
  }, [recoverySnapshot]);

  const makeState = useCallback((documentId: string, text: string, language: LanguageId, selection?: { anchor: number; head: number }, wrap = wordWrap) => {
    const wrapCompartment = wrapCompartmentsRef.current.get(documentId) ?? new Compartment();
    wrapCompartmentsRef.current.set(documentId, wrapCompartment);
    const extensions: Extension[] = [
      lineNumbers(),
      highlightActiveLine(),
      history(),
      syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
      languageExtension(language),
      wrapCompartment.of(wrap ? EditorView.lineWrapping : []),
      keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
      EditorView.updateListener.of((update) => {
        const document = documentsRef.current.find((item) => item.id === documentId);
        if (!document) return;
        document.state = update.state;
        if (update.docChanged) document.dirty = update.state.doc.toString() !== document.savedText;
        if (update.docChanged || update.selectionSet) {
          requestRender();
          scheduleRecovery();
        }
      }),
    ];
    return EditorState.create({ doc: text, selection, extensions });
  }, [requestRender, scheduleRecovery, wordWrap]);

  const addDocument = useCallback((input?: Partial<DocumentTab> & { text?: string }) => {
    const previous = documentsRef.current.find((item) => item.id === activeIdRef.current);
    if (previous && viewRef.current) {
      previous.state = viewRef.current.state;
      previous.scrollTop = viewRef.current.scrollDOM.scrollTop;
    }
    const documentId = input?.id ?? id();
    const text = input?.text ?? "";
    const language = input?.language ?? "text";
    const state = makeState(documentId, text, language, input?.state?.selection.main);
    const document: DocumentTab = {
      id: documentId,
      name: input?.name ?? `new ${untitledRef.current++}`,
      state,
      savedText: input?.savedText ?? text,
      dirty: input?.dirty ?? false,
      recovered: input?.recovered ?? false,
      encoding: input?.encoding ?? "UTF-8",
      lineEnding: input?.lineEnding ?? "LF",
      language,
      handle: input?.handle,
      pathHint: input?.pathHint,
      workspaceId: input?.workspaceId,
      relativePath: input?.relativePath,
      scrollTop: input?.scrollTop ?? 0,
      originalBytes: input?.originalBytes,
      notice: input?.notice,
    };
    documentsRef.current.push(document);
    setActiveId(documentId);
    activeIdRef.current = documentId;
    if (viewRef.current) {
      viewRef.current.setState(document.state);
      requestAnimationFrame(() => {
        if (viewRef.current) {
          viewRef.current.scrollDOM.scrollTop = document.scrollTop;
          viewRef.current.focus();
        }
      });
    }
    requestRender();
    scheduleRecovery();
    return document;
  }, [makeState, requestRender, scheduleRecovery]);

  useEffect(() => {
    let cancelled = false;
    void loadRecovery().then((recovered) => {
      if (cancelled) return;
      if (recovered.length) {
        for (const item of recovered) {
          const document = addDocument({ ...item, text: item.text, recovered: item.dirty || item.recovered });
          document.state = makeState(document.id, item.text, item.language, item.selection);
        }
        setMessage(`Recovered ${recovered.length} document${recovered.length === 1 ? "" : "s"}. Saved file access must be granted again.`);
      } else {
        addDocument();
      }
      setReady(true);
    }).catch(() => {
      if (!cancelled) {
        addDocument();
        setReady(true);
        setMessage("Recovery storage is unavailable; edits still remain in this tab until it closes.");
      }
    });
    return () => { cancelled = true; };
  // Initialization is intentionally one-shot.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!ready || !hostRef.current || viewRef.current) return;
    const document = documentsRef.current.find((item) => item.id === activeIdRef.current);
    if (!document) return;
    viewRef.current = new EditorView({ state: document.state, parent: hostRef.current });
    requestAnimationFrame(() => { if (viewRef.current) viewRef.current.scrollDOM.scrollTop = document.scrollTop; });
    return () => {
      viewRef.current?.destroy();
      viewRef.current = null;
    };
  }, [ready, requestRender]);

  const switchDocument = useCallback((documentId: string) => {
    if (documentId === activeIdRef.current) {
      requestAnimationFrame(() => viewRef.current?.focus());
      return;
    }
    const current = documentsRef.current.find((item) => item.id === activeIdRef.current);
    if (current && viewRef.current) {
      current.state = viewRef.current.state;
      current.scrollTop = viewRef.current.scrollDOM.scrollTop;
    }
    const next = documentsRef.current.find((item) => item.id === documentId);
    if (!next) return;
    activeIdRef.current = documentId;
    setActiveId(documentId);
    viewRef.current?.setState(next.state);
    requestAnimationFrame(() => {
      if (viewRef.current) {
        viewRef.current.scrollDOM.scrollTop = next.scrollTop;
        viewRef.current.focus();
      }
    });
    requestRender();
  }, [requestRender]);

  const loadFile = useCallback(async (file: File, handle?: FileSystemFileHandleLike, origin?: { workspaceId: string; relativePath: string; pathHint: string }) => {
    if (origin) {
      const existing = documentsRef.current.find((item) => item.workspaceId === origin.workspaceId && item.relativePath === origin.relativePath);
      if (existing) {
        switchDocument(existing.id);
        setMessage(`Switched to ${origin.pathHint}.`);
        return existing;
      }
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const decoded = decodeFile(bytes);
    const document = addDocument({
      name: file.name,
      text: decoded.text,
      savedText: decoded.text,
      dirty: false,
      recovered: false,
      encoding: decoded.encoding,
      lineEnding: decoded.lineEnding,
      language: detectLanguage(file.name),
      handle,
      pathHint: origin?.pathHint,
      workspaceId: origin?.workspaceId,
      relativePath: origin?.relativePath,
      originalBytes: bytes,
      notice: decoded.notice,
    });
    setMessage(decoded.notice ?? (origin ? `Opened ${origin.pathHint}.` : `${file.name} opened from this device.`));
    return document;
  }, [addDocument, switchDocument]);

  const openFiles = useCallback(async () => {
    setMenu(null);
    if (window.showOpenFilePicker) {
      try {
        const handles = await window.showOpenFilePicker({ multiple: true });
        for (const handle of handles) await loadFile(await handle.getFile(), handle);
      } catch (error) {
        if ((error as DOMException)?.name !== "AbortError") setMessage(`Open failed: ${errorMessage(error)}`);
      }
      return;
    }
    fileInputRef.current?.click();
  }, [loadFile]);

  const commitWorkspaces = useCallback((next: Workspace[]) => {
    workspacesRef.current = next;
    setWorkspaces(next);
  }, []);

  const persistWorkspaces = useCallback(async (list: Workspace[]) => {
    const records = [];
    for (const workspace of list) {
      if (!workspace.handle || !workspace.persisted) continue;
      try {
        structuredClone(workspace.handle);
      } catch {
        return false;
      }
      records.push({ id: workspace.id, name: workspace.name, handle: workspace.handle });
    }
    try {
      await saveWorkspaceRecords(records);
      return true;
    } catch {
      return false;
    }
  }, []);

  const indexWorkspace = useCallback(async (workspaceId: string) => {
    const workspace = workspacesRef.current.find((item) => item.id === workspaceId);
    if (!workspace?.handle) return null;
    commitWorkspaces(workspacesRef.current.map((item) => item.id === workspaceId ? { ...item, status: "indexing" } : item));
    try {
      const indexed = await indexDirectory(workspace.handle);
      if (!workspacesRef.current.some((item) => item.id === workspaceId)) return null;
      commitWorkspaces(workspacesRef.current.map((item) => item.id === workspaceId ? { ...item, files: indexed.files, truncated: indexed.truncated, status: "ready" } : item));
      const summary = indexed.truncated
        ? `Indexed the first ${indexed.files.length} files in ${workspace.name}.`
        : `Indexed ${indexed.files.length} file${indexed.files.length === 1 ? "" : "s"} in ${workspace.name}.`;
      setMessage(summary);
      return summary;
    } catch (error) {
      if (!workspacesRef.current.some((item) => item.id === workspaceId)) return null;
      commitWorkspaces(workspacesRef.current.map((item) => item.id === workspaceId ? { ...item, status: "unavailable", files: [] } : item));
      setMessage(`Could not read ${workspace.name}: ${errorMessage(error)}`);
      return null;
    }
  }, [commitWorkspaces]);

  const addDirectoryWorkspace = useCallback(async (handle: FileSystemDirectoryHandleLike, persisted: boolean) => {
    for (const existing of workspacesRef.current) {
      if (!existing.handle?.isSameEntry) continue;
      if (await existing.handle.isSameEntry(handle)) {
        setMessage(`${existing.name} is already an open workspace.`);
        if (existing.status === "needs-access") {
          const granted = await requestDirectoryAccess(existing.handle);
          if (granted) await indexWorkspace(existing.id);
        }
        return;
      }
    }
    const workspace: Workspace = { id: id(), name: handle.name || "Folder", handle, files: [], status: "indexing", truncated: false, persisted };
    const next = [...workspacesRef.current, workspace];
    commitWorkspaces(next);
    const stored = await persistWorkspaces(next);
    const summary = await indexWorkspace(workspace.id);
    if (!stored && summary && !persistWarningRef.current) {
      persistWarningRef.current = true;
      setMessage(`${summary} Folder access stays in this session only.`);
    }
  }, [commitWorkspaces, indexWorkspace, persistWorkspaces]);

  const openFolder = useCallback(async () => {
    setMenu(null);
    setQuickOpen(false);
    if (window.showDirectoryPicker) {
      try {
        let handle: FileSystemDirectoryHandleLike;
        try {
          handle = await window.showDirectoryPicker({ mode: "readwrite" });
        } catch (error) {
          if ((error as DOMException)?.name === "AbortError") return;
          handle = await window.showDirectoryPicker({ mode: "read" });
        }
        await addDirectoryWorkspace(handle, true);
      } catch (error) {
        if ((error as DOMException)?.name !== "AbortError") setMessage(`Open folder failed: ${errorMessage(error)}`);
      }
      return;
    }
    directoryInputRef.current?.click();
  }, [addDirectoryWorkspace]);

  const openQuickFile = useCallback(async (entry: QuickOpenEntry) => {
    const workspace = workspacesRef.current.find((item) => item.id === entry.workspaceId);
    const file = workspace?.files.find((item) => item.relativePath === entry.relativePath);
    setQuickOpen(false);
    try {
      if (!workspace || !file) {
        setMessage("That file is no longer in the workspace index.");
        return;
      }
      const blob = file.file ?? await file.handle?.getFile();
      if (!blob) {
        setMessage(`Could not read ${entry.relativePath}.`);
        return;
      }
      await loadFile(blob, file.handle, { workspaceId: workspace.id, relativePath: file.relativePath, pathHint: `${workspace.name}/${file.relativePath}` });
    } catch (error) {
      setMessage(`Open failed: ${errorMessage(error)}`);
    } finally {
      requestAnimationFrame(() => viewRef.current?.focus());
    }
  }, [loadFile]);

  useEffect(() => {
    let cancelled = false;
    void loadWorkspaceRecords().then(async (records) => {
      if (cancelled || !records.length) return;
      const restored: Workspace[] = [];
      for (const record of records) {
        const permission = await directoryPermission(record.handle);
        restored.push({
          id: record.id,
          name: record.name,
          handle: record.handle,
          files: [],
          status: permission === "granted" ? "indexing" : permission === "unknown" ? "unavailable" : "needs-access",
          truncated: false,
          persisted: true,
        });
      }
      if (cancelled) return;
      commitWorkspaces(restored);
      for (const workspace of restored) {
        if (workspace.status === "indexing") await indexWorkspace(workspace.id);
      }
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [commitWorkspaces, indexWorkspace]);

  const chooseFidelity = useCallback((document: DocumentTab): { encoding: Exclude<Encoding, "Unsupported">; lineEnding: Exclude<LineEnding, "Mixed"> } | null => {
    let encoding: Exclude<Encoding, "Unsupported"> = document.encoding === "UTF-8 BOM" ? "UTF-8 BOM" : "UTF-8";
    let lineEnding: Exclude<LineEnding, "Mixed"> = document.lineEnding === "CRLF" ? "CRLF" : "LF";
    if (document.encoding === "Unsupported") {
      if (!window.confirm("This file is not valid UTF-8. Convert it to UTF-8 and continue saving? Cancel leaves the file unchanged and dirty.")) return null;
      encoding = "UTF-8";
    }
    if (document.lineEnding === "Mixed") {
      const useCrlf = window.confirm("This file has mixed line endings. OK converts all endings to CRLF; Cancel stops the save so you can use Save As or review the file.");
      if (!useCrlf) return null;
      lineEnding = "CRLF";
    }
    return { encoding, lineEnding };
  }, []);

  const markSaved = useCallback((document: DocumentTab, fidelity: { encoding: Exclude<Encoding, "Unsupported">; lineEnding: Exclude<LineEnding, "Mixed"> }, destination: string) => {
    document.savedText = document.state.doc.toString();
    document.dirty = false;
    document.recovered = false;
    document.encoding = fidelity.encoding;
    document.lineEnding = fidelity.lineEnding;
    document.notice = destination;
    setMessage(destination);
    requestRender();
    scheduleRecovery();
  }, [requestRender, scheduleRecovery]);

  const downloadDocument = useCallback((document: DocumentTab, bytes: Uint8Array, fidelity: { encoding: Exclude<Encoding, "Unsupported">; lineEnding: Exclude<LineEnding, "Mixed"> }) => {
    const copy = new Uint8Array(bytes);
    const url = URL.createObjectURL(new Blob([copy.buffer], { type: "text/plain;charset=utf-8" }));
    const anchor = window.document.createElement("a");
    anchor.href = url;
    anchor.download = document.name;
    anchor.click();
    URL.revokeObjectURL(url);
    document.workspaceId = undefined;
    document.relativePath = undefined;
    document.pathHint = undefined;
    markSaved(document, fidelity, `Exported a new copy of ${document.name}; the browser did not grant direct file access.`);
    return true;
  }, [markSaved]);

  const saveDocument = useCallback(async (document: DocumentTab, forceSaveAs = false): Promise<boolean> => {
    document.state = document.id === activeIdRef.current && viewRef.current ? viewRef.current.state : document.state;
    const fidelity = chooseFidelity(document);
    if (!fidelity) {
      setMessage("Save canceled; the document remains modified.");
      return false;
    }
    const bytes = encodeDocument(document.state.doc.toString(), fidelity.encoding, fidelity.lineEnding);
    const previousHandle = document.handle;
    let handle = forceSaveAs ? undefined : document.handle;
    try {
      if (!handle && window.showSaveFilePicker) {
        handle = await window.showSaveFilePicker({ suggestedName: document.name });
      }
      if (handle) {
        const writable = await handle.createWritable();
        try {
          await writable.write(bytes);
          await writable.close();
        } catch (error) {
          await writable.abort?.().catch(() => undefined);
          throw error;
        }
        const savedToNewFile = forceSaveAs || handle !== previousHandle;
        document.handle = handle;
        document.name = handle.name;
        document.language = detectLanguage(handle.name);
        if (savedToNewFile) {
          document.workspaceId = undefined;
          document.relativePath = undefined;
          document.pathHint = undefined;
        }
        markSaved(document, fidelity, `Saved directly to ${handle.name}.`);
        return true;
      }
      return downloadDocument(document, bytes, fidelity);
    } catch (error) {
      if ((error as DOMException)?.name === "AbortError") setMessage("Save As canceled; the document remains modified and recoverable.");
      else setMessage(`Save failed; edits are still safe in this tab: ${errorMessage(error)}`);
      document.dirty = true;
      document.recovered = true;
      requestRender();
      scheduleRecovery();
      return false;
    }
  }, [chooseFidelity, downloadDocument, markSaved, requestRender, scheduleRecovery]);

  const removeDocument = useCallback((documentId: string) => {
    const index = documentsRef.current.findIndex((item) => item.id === documentId);
    if (index < 0) return;
    documentsRef.current.splice(index, 1);
    wrapCompartmentsRef.current.delete(documentId);
    setCloseTarget(null);
    if (!documentsRef.current.length) {
      addDocument();
      return;
    }
    if (activeIdRef.current === documentId) {
      const next = documentsRef.current[Math.min(index, documentsRef.current.length - 1)];
      activeIdRef.current = next.id;
      setActiveId(next.id);
      viewRef.current?.setState(next.state);
    }
    requestRender();
    scheduleRecovery();
  }, [addDocument, requestRender, scheduleRecovery]);

  const requestClose = useCallback((documentId: string) => {
    const document = documentsRef.current.find((item) => item.id === documentId);
    if (!document) return;
    if (document.dirty) setCloseTarget(documentId);
    else removeDocument(documentId);
  }, [removeDocument]);

  const runEditorCommand = useCallback((command: (view: EditorView) => boolean) => {
    if (viewRef.current) command(viewRef.current);
    viewRef.current?.focus();
    setMenu(null);
  }, []);

  const runFind = useCallback((direction: "next" | "previous") => {
    const view = viewRef.current;
    if (!view) return;
    try {
      const selection = view.state.selection.main;
      const position = direction === "next" ? selection.to : selection.from;
      const match = findMatch(view.state.doc.toString(), search, position, direction);
      if (!match) {
        setMessage(`No further match for “${search.query}”. The prior selection is unchanged.`);
        return;
      }
      view.dispatch({ selection: { anchor: match.from, head: match.to }, scrollIntoView: true });
      view.focus();
      setMessage(`Selected [${match.from}, ${match.to}).`);
    } catch (error) {
      setMessage(`Invalid search expression: ${errorMessage(error)}`);
    }
  }, [search]);

  const replaceOne = useCallback(() => {
    const view = viewRef.current;
    if (!view) return;
    try {
      const selection = view.state.selection.main;
      const selected = view.state.sliceDoc(selection.from, selection.to);
      const exact = selected.length || search.regex ? findMatch(selected, { ...search, wrap: false }, 0, "next") : null;
      if (exact && exact.from === 0 && exact.to === selected.length) {
        const value = replacementFor(selected, search, replacement);
        view.dispatch({ changes: { from: selection.from, to: selection.to, insert: value }, selection: { anchor: selection.from + value.length } });
      }
      runFind("next");
    } catch (error) {
      setMessage(`Replace failed: ${errorMessage(error)}`);
    }
  }, [replacement, runFind, search]);

  const replaceAll = useCallback(() => {
    const view = viewRef.current;
    if (!view) return;
    try {
      const result = replaceAllText(view.state.doc.toString(), search, replacement);
      if (result.count) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: result.value } });
      setMessage(`Replaced ${result.count} match${result.count === 1 ? "" : "es"}. Undo restores the document in one step.`);
      view.focus();
    } catch (error) {
      setMessage(`Replace All failed: ${errorMessage(error)}`);
    }
  }, [replacement, search]);

  const toggleWrap = useCallback(() => {
    const next = !wordWrap;
    setWordWrap(next);
    for (const document of documentsRef.current) {
      const compartment = wrapCompartmentsRef.current.get(document.id);
      if (!compartment) continue;
      const effect = compartment.reconfigure(next ? EditorView.lineWrapping : []);
      if (document.id === activeIdRef.current && viewRef.current) viewRef.current.dispatch({ effects: effect });
      else document.state = document.state.update({ effects: effect }).state;
    }
    setMessage(`Word wrap ${next ? "enabled" : "disabled"}.`);
  }, [wordWrap]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const modifier = event.ctrlKey || event.metaKey;
      if (!modifier) return;
      const key = event.key.toLowerCase();
      if (key === "n") { event.preventDefault(); addDocument(); }
      else if (key === "o" && event.shiftKey) { event.preventDefault(); void openFolder(); }
      else if (key === "o") { event.preventDefault(); void openFiles(); }
      else if (key === "p") { event.preventDefault(); setQuickOpenWorkspace("all"); setQuickOpen((open) => !open); }
      else if (key === "s") { event.preventDefault(); if (active) void saveDocument(active, event.shiftKey); }
      else if (key === "f") { event.preventDefault(); setSearchOpen(true); }
      else if (key === "h") { event.preventDefault(); setSearchOpen(true); }
      else if (key === "g") { event.preventDefault(); runFind(event.shiftKey ? "previous" : "next"); }
      else if (key === "w") { event.preventDefault(); if (active) requestClose(active.id); }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, addDocument, openFiles, openFolder, requestClose, runFind, saveDocument]);

  const selection = active?.state.selection.main;
  const line = active && selection ? active.state.doc.lineAt(selection.head) : null;
  const column = line && selection ? selection.head - line.from + 1 : 1;
  void version;

  const menuButton = (label: string, children: React.ReactNode) => (
    <div className="menu-wrap">
      <button className="menu-button" aria-expanded={menu === label} onClick={() => setMenu(menu === label ? null : label)}>{label}</button>
      {menu === label && <div className="dropdown" role="menu">{children}</div>}
    </div>
  );
  const item = (label: string, onClick: () => void, shortcut?: string, checked?: boolean) => (
    <button role="menuitem" onClick={onClick}><span>{checked === undefined ? "" : checked ? "✓" : ""} {label}</span><kbd>{shortcut}</kbd></button>
  );

  return (
    <main className="app-shell" onClick={(event) => { if ((event.target as HTMLElement).closest(".menu-wrap") === null) setMenu(null); }}>
      <header>
        <div className="titlebar"><span className="app-mark">N++</span><strong>{active?.dirty ? "• " : ""}{active?.name ?? "Notepad Web"}</strong><span className="local-badge">Local-first</span></div>
        <nav className="menubar" aria-label="Application menu">
          {menuButton("File", <>
            {item("New", () => addDocument(), "Ctrl+N")}
            {item("Open…", () => void openFiles(), "Ctrl+O")}
            {item("Open Folder…", () => void openFolder(), "Ctrl+Shift+O")}
            {item("Go to File…", () => { setQuickOpenWorkspace("all"); setQuickOpen(true); setMenu(null); }, "Ctrl+P")}
            {item("Save", () => active && void saveDocument(active), "Ctrl+S")}
            {item("Save As…", () => active && void saveDocument(active, true), "Ctrl+Shift+S")}
            {item("Close", () => active && requestClose(active.id), "Ctrl+W")}
          </>)}
          {menuButton("Edit", <>
            {item("Undo", () => runEditorCommand(undo), "Ctrl+Z")}
            {item("Redo", () => runEditorCommand(redo), "Ctrl+Y")}
            {item("Select All", () => runEditorCommand(selectAll), "Ctrl+A")}
            {item("Indent", () => runEditorCommand(indentMore), "Tab")}
            {item("Outdent", () => runEditorCommand(indentLess), "Shift+Tab")}
          </>)}
          {menuButton("Search", <>
            {item("Find / Replace…", () => { setSearchOpen(true); setMenu(null); }, "Ctrl+F")}
            {item("Find Next", () => runFind("next"), "Ctrl+G")}
            {item("Find Previous", () => runFind("previous"), "Ctrl+Shift+G")}
          </>)}
          {menuButton("View", <>{item("Word wrap", toggleWrap, "", wordWrap)}</>)}
        </nav>
        <div className="toolbar" aria-label="Toolbar">
          <button aria-label="New document" title="New" onClick={() => addDocument()}>＋</button>
          <button aria-label="Open files" title="Open" onClick={() => void openFiles()}>▱</button>
          <button aria-label="Open folder" title="Open folder" onClick={() => void openFolder()}>▦</button>
          <button aria-label="Save document" title="Save" onClick={() => active && void saveDocument(active)}>▣</button>
          <span className="separator" />
          <button aria-label="Undo" title="Undo" onClick={() => runEditorCommand(undo)}>↶</button>
          <button aria-label="Redo" title="Redo" onClick={() => runEditorCommand(redo)}>↷</button>
          <span className="separator" />
          <button aria-label="Go to file" title="Go to file (Ctrl+P)" onClick={() => { setQuickOpenWorkspace("all"); setQuickOpen(true); }}>⇥</button>
          <button aria-label="Find and replace" title="Find / Replace" onClick={() => setSearchOpen(true)}>⌕</button>
          <button aria-label="Toggle word wrap" className={wordWrap ? "active" : ""} title="Word wrap" onClick={toggleWrap}>↩</button>
        </div>
        <input ref={fileInputRef} className="sr-only" aria-hidden="true" tabIndex={-1} type="file" multiple onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          void Promise.all(files.map((file) => loadFile(file)));
          event.target.value = "";
        }} />
        <input ref={directoryInputRef} className="sr-only" aria-hidden="true" tabIndex={-1} type="file" multiple webkitdirectory="" onChange={(event) => {
        const picked = filesFromLocalFolder(Array.from(event.target.files ?? []));
        event.target.value = "";
        if (!picked) return;
        const workspace: Workspace = { id: id(), name: picked.name, files: picked.files, status: "ready", truncated: picked.truncated, persisted: false };
        commitWorkspaces([...workspacesRef.current, workspace]);
        setMessage(picked.truncated
          ? `Opened ${picked.name} for this session and indexed the first ${picked.files.length} files. This browser cannot keep folder access after reload.`
          : `Opened ${picked.name} for this session (${picked.files.length} files). This browser cannot keep folder access after reload.`);
        }} />
      </header>

      <div className="workspace-body">
      <aside className="workspace-sidebar" aria-label="Workspaces">
        <div className="workspace-heading">
          <strong>Workspaces</strong>
          <button type="button" onClick={() => void openFolder()}>Add folder</button>
        </div>
        <div className="workspace-list">
          {workspaces.length === 0 && <p className="workspace-empty">Add a local folder, then press Ctrl+P to open a file by name or path.</p>}
          {workspaces.map((workspace) => (
            <section className="workspace-card" key={workspace.id}>
              <div className="workspace-card-title">
                <strong title={workspace.name}>{workspace.name}</strong>
                <button type="button" aria-label={`Remove ${workspace.name}`} onClick={() => { const next = workspacesRef.current.filter((item) => item.id !== workspace.id); commitWorkspaces(next); void persistWorkspaces(next); }}>×</button>
              </div>
              <p>
                {workspace.status === "indexing" && "Indexing…"}
                {workspace.status === "needs-access" && "Access needed"}
                {workspace.status === "unavailable" && "Folder access cannot be restored"}
                {workspace.status === "ready" && `${workspace.files.length} file${workspace.files.length === 1 ? "" : "s"}${workspace.truncated ? " (limit reached)" : ""}`}
              </p>
              {workspace.status === "needs-access" && workspace.handle && <button type="button" onClick={() => { void requestDirectoryAccess(workspace.handle!).then((granted) => { if (granted) void indexWorkspace(workspace.id); else setMessage(`Access to ${workspace.name} was not granted.`); }); }}>Grant access</button>}
              {workspace.status === "ready" && workspace.handle && <button type="button" onClick={() => void indexWorkspace(workspace.id)}>Refresh</button>}
              {workspace.status === "ready" && <button type="button" onClick={() => { setQuickOpenWorkspace(workspace.id); setQuickOpen(true); }}>Search files</button>}
            </section>
          ))}
        </div>
      </aside>
      <div className="document-column">
      <div className="tabs" role="tablist" aria-label="Open documents">
        {documentsRef.current.map((document) => (
          <div className={`tab ${document.id === activeId ? "selected" : ""}`} role="tab" tabIndex={document.id === activeId ? 0 : -1} aria-selected={document.id === activeId} key={document.id} onClick={() => switchDocument(document.id)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); switchDocument(document.id); } }}>
            <span className="dirty-dot" aria-label={document.dirty ? "Modified" : "Saved"}>{document.dirty ? "●" : ""}</span>
            <span className="tab-name" title={document.pathHint ?? document.name}>{document.name}</span>
            {document.recovered && <span className="recovered" title="Recovered draft">R</span>}
            <button aria-label={`Close ${document.name}`} onClick={(event) => { event.stopPropagation(); requestClose(document.id); }}>×</button>
          </div>
        ))}
      </div>

      {active?.notice && <div className="notice" role="status">{active.notice}<button onClick={() => { active.notice = undefined; requestRender(); }}>Dismiss</button></div>}

      {searchOpen && <section className="search-panel" aria-label="Find and replace">
        <div className="search-fields">
          <label>Find <input autoFocus value={search.query} onChange={(event) => setSearch({ ...search, query: event.target.value })} onKeyDown={(event) => { if (event.key === "Enter") runFind(event.shiftKey ? "previous" : "next"); }} /></label>
          <label>Replace <input value={replacement} onChange={(event) => setReplacement(event.target.value)} /></label>
        </div>
        <div className="search-actions">
          <button onClick={() => runFind("next")}>Find Next</button>
          <button onClick={() => runFind("previous")}>Find Previous</button>
          <button onClick={replaceOne}>Replace</button>
          <button onClick={replaceAll}>Replace All</button>
        </div>
        <div className="search-options">
          <label><input type="checkbox" checked={search.caseSensitive} onChange={(event) => setSearch({ ...search, caseSensitive: event.target.checked })} /> Match case</label>
          <label><input type="checkbox" checked={search.wholeWord} onChange={(event) => setSearch({ ...search, wholeWord: event.target.checked })} /> Whole word</label>
          <label><input type="checkbox" checked={search.regex} onChange={(event) => setSearch({ ...search, regex: event.target.checked })} /> Regular expression</label>
          <label><input type="checkbox" checked={search.wrap} onChange={(event) => setSearch({ ...search, wrap: event.target.checked })} /> Wrap around</label>
        </div>
        <button className="panel-close" aria-label="Close search panel" onClick={() => { setSearchOpen(false); viewRef.current?.focus(); }}>×</button>
      </section>}

      <div ref={hostRef} className="editor-host" aria-label="Document editor" />
      </div>
      </div>

      <footer className="statusbar">
        <span className="message">{message}</span>
        <span>Ln {line?.number ?? 1}, Col {column}</span>
        <span>Sel {selection ? selection.to - selection.from : 0}</span>
        <span>{active?.language === "text" ? "Normal text" : active?.language ?? "Text"}</span>
        <span>{active?.encoding ?? "UTF-8"}</span>
        <span>{active?.lineEnding ?? "LF"}</span>
      </footer>

      {quickOpen && <QuickOpen
        entries={workspaces.flatMap((workspace) => workspace.files.map((file) => ({ workspaceId: workspace.id, workspaceName: workspace.name, relativePath: file.relativePath, name: file.name })))}
        workspaces={workspaces.map((workspace) => ({ id: workspace.id, name: workspace.name }))}
        initialWorkspaceId={quickOpenWorkspace}
        onOpen={(entry) => void openQuickFile(entry)}
        onClose={() => { setQuickOpen(false); viewRef.current?.focus(); }}
        onOpenFolder={() => void openFolder()}
      />}

      {closeTarget && (() => {
        const target = documentsRef.current.find((document) => document.id === closeTarget);
        if (!target) return null;
        return <div className="modal-backdrop" role="presentation"><div className="modal" role="dialog" aria-modal="true" aria-labelledby="close-title">
          <h2 id="close-title">Save changes to {target.name}?</h2>
          <p>Your changes are stored in recovery, but they have not been saved to a file.</p>
          <div className="modal-actions">
            <button className="primary" autoFocus onClick={() => { void saveDocument(target).then((saved) => { if (saved) removeDocument(target.id); }); }}>Save</button>
            <button onClick={() => removeDocument(target.id)}>Discard</button>
            <button onClick={() => setCloseTarget(null)}>Cancel</button>
          </div>
        </div></div>;
      })()}
    </main>
  );
}
