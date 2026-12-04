"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Compartment, EditorSelection, EditorState, type Extension } from "@codemirror/state";
import { EditorView, highlightActiveLine, keymap, lineNumbers } from "@codemirror/view";
import { defaultHighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { copyLineDown, copyLineUp, defaultKeymap, deleteLine, history, historyKeymap, indentLess, indentMore, indentWithTab, insertBlankLine, moveLineDown, moveLineUp, redo, selectAll, selectLine, toggleComment, undo, undoSelection } from "@codemirror/commands";
import { columnEditing, selectedCharacterCount } from "@/lib/column";
import { wordClickSelection } from "@/lib/word-click";
import { allOccurrences, nextOccurrences } from "@/lib/editing";
import { READ_ONLY_EDIT_COMMANDS, READ_ONLY_STATUS, READ_ONLY_STORAGE_KEY, readOnlyExtensions, readOnlyFromStorage, readOnlyStorageValue } from "@/lib/read-only";
import { decodeFile, detectLanguage, encodeDocument, stableFidelity } from "@/lib/files";
import { documentLocation, formatJson, jsonFailureSummary, jsonSlice, validateJson } from "@/lib/json";
import { languageExtension, languageLabel } from "@/lib/languages";
import { findMatch, replaceAllText, replacementFor, type SearchOptions } from "@/lib/search";
import { loadRecovery, saveRecovery } from "@/lib/recovery";
import { textFromBytes, type ContentFileRef, type ContentHit, type ContentRead } from "@/lib/content-search";
import type { QuickOpenEntry } from "@/lib/quick-open";
import { addShortcutBinding, applyShortcutOverrides, assignBindingCombo, assignBindingCommand, assignmentNotice, captureShortcut, chordFollowUp, chordPrompt, defaultBindings, diffShortcutOverrides, isRepeatableShortcut, keyContext, loadShortcutOverrides, parseGoto, primaryShortcut, resetBinding, SHORTCUT_STORAGE_KEY, shortcutFromKey, type ShortcutBinding, type ShortcutDecision, type ShortcutId, type ShortcutOverride } from "@/lib/shortcuts";
import ShortcutManager from "@/components/ShortcutManager";
import { directoryPermission, filesFromLocalFolder, indexDirectory, loadWorkspaceRecords, requestDirectoryAccess, saveWorkspaceRecords, type WorkspaceFile } from "@/lib/workspaces";
import type { DocumentTab, Encoding, FileSystemDirectoryHandleLike, FileSystemFileHandleLike, LanguageId, LineEnding, RecoveredDocument } from "@/lib/types";
import OutlinePanel from "@/components/OutlinePanel";
import TerminalPanel from "@/components/TerminalPanel";
import outlineStyles from "@/components/outline-panel.module.css";
import ContentSearch from "@/components/ContentSearch";
import GitPanel from "@/components/GitPanel";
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
  persisted: boolean;
}

const initialSearch: SearchOptions = { query: "", caseSensitive: false, wholeWord: false, regex: false, wrap: true };
const AUTO_SAVE_DELAY_MS = 1000;
const AUTO_SAVE_STORAGE_KEY = "notepad-web-auto-save";
const EDITOR_FONT_MIN = 11;
const EDITOR_FONT_MAX = 28;
const EDITOR_FONT_DEFAULT = 15;

type SaveMode = "manual" | "auto" | "direct";

interface ClosedDocument {
  name: string;
  text: string;
  savedText: string;
  dirty: boolean;
  encoding: Encoding;
  lineEnding: LineEnding;
  language: LanguageId;
  handle?: FileSystemFileHandleLike;
}

function id() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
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
  const findInputRef = useRef<HTMLInputElement>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);
  const gotoInputRef = useRef<HTMLInputElement>(null);
  const directoryInputRef = useRef<HTMLInputElement>(null);
  const workspacesRef = useRef<Workspace[]>([]);
  const persistWarningRef = useRef(false);
  const wrapCompartmentsRef = useRef(new Map<string, Compartment>());
  const languageCompartmentsRef = useRef(new Map<string, Compartment>());
  const readOnlyCompartmentsRef = useRef(new Map<string, Compartment>());
  const readOnlyRef = useRef(false);
  const autoSaveEnabledRef = useRef(true);
  const autoTimersRef = useRef(new Map<string, number>());
  const saveTailsRef = useRef(new Map<string, Promise<void>>());
  const saveDocumentRef = useRef<(document: DocumentTab, forceSaveAs: boolean, mode: SaveMode) => Promise<boolean>>(async () => false);
  const scheduleAutoSaveRef = useRef<(documentId: string) => void>(() => undefined);
  const flushAutoSaveRef = useRef<() => void>(() => undefined);
  const runShortcutRef = useRef<(event: KeyboardEvent) => void>(() => undefined);
  const closedRef = useRef<ClosedDocument[]>([]);
  const editorFontRef = useRef(EDITOR_FONT_DEFAULT);
  const chordRef = useRef(false);
  const chordLeaderRef = useRef("k");
  const chordTimerRef = useRef<number | null>(null);
  const [version, setVersion] = useState(0);
  const [activeId, setActiveId] = useState("");
  const [ready, setReady] = useState(false);
  const [menu, setMenu] = useState<string | null>(null);
  const [wordWrap, setWordWrap] = useState(false);
  const [outlineOpen, setOutlineOpen] = useState(true);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const terminalOpenRef = useRef(false);
  terminalOpenRef.current = terminalOpen;
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState<SearchOptions>(initialSearch);
  const [replacement, setReplacement] = useState("");
  const [message, setMessage] = useState("Ready");
  const [closeTarget, setCloseTarget] = useState<string | null>(null);
  const [autoSave, setAutoSave] = useState(true);
  const [readOnly, setReadOnly] = useState(false);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickOpenWorkspace, setQuickOpenWorkspace] = useState("all");
  const [contentSearch, setContentSearch] = useState(false);
  const [contentSearchWorkspace, setContentSearchWorkspace] = useState("all");
  const [gitOpen, setGitOpen] = useState(false);
  const [gitWorkspaceId, setGitWorkspaceId] = useState("");
  const [gotoOpen, setGotoOpen] = useState(false);
  const [gotoValue, setGotoValue] = useState("");
  const [editorFont, setEditorFont] = useState(EDITOR_FONT_DEFAULT);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [recordingId, setRecordingId] = useState<string | null>(null);
  const [shortcutNotice, setShortcutNotice] = useState("");
  const [shortcutOverrides, setShortcutOverrides] = useState<ShortcutOverride[]>([]);
  const shortcutBindings = useMemo(() => applyShortcutOverrides(shortcutOverrides), [shortcutOverrides]);

  const active = documentsRef.current.find((document) => document.id === activeId);

  const requestRender = useCallback(() => setVersion((value) => value + 1), []);

  const editingBlocked = useCallback(() => {
    if (!readOnlyRef.current) return false;
    setMessage(READ_ONLY_STATUS);
    setMenu(null);
    return true;
  }, []);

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
    const languageCompartment = languageCompartmentsRef.current.get(documentId) ?? new Compartment();
    languageCompartmentsRef.current.set(documentId, languageCompartment);
    const readOnlyCompartment = readOnlyCompartmentsRef.current.get(documentId) ?? new Compartment();
    readOnlyCompartmentsRef.current.set(documentId, readOnlyCompartment);
    const extensions: Extension[] = [
      lineNumbers(),
      highlightActiveLine(),
      history(),
      syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
      languageCompartment.of(languageExtension(language)),
      columnEditing(),
      wordClickSelection(),
      EditorState.allowMultipleSelections.of(true),
      readOnlyCompartment.of(readOnlyExtensions(readOnlyRef.current)),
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
          if (update.docChanged) scheduleAutoSaveRef.current(documentId);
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
    try {
      const stored = readOnlyFromStorage(sessionStorage.getItem(READ_ONLY_STORAGE_KEY));
      readOnlyRef.current = stored;
      if (stored) setReadOnly(true);
    } catch { /* storage unavailable */ }
    let cancelled = false;
    void loadRecovery().then((recovered) => {
      if (cancelled) return;
      if (recovered.length) {
        for (const item of recovered) {
          const language = detectLanguage(item.name);
          const document = addDocument({ ...item, text: item.text, language, recovered: item.dirty || item.recovered });
          document.state = makeState(document.id, item.text, language, item.selection);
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
      commitWorkspaces(workspacesRef.current.map((item) => item.id === workspaceId ? { ...item, files: indexed.files, status: "ready" } : item));
      const summary = `Indexed ${indexed.files.length} file${indexed.files.length === 1 ? "" : "s"} in ${workspace.name}.`;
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
    const workspace: Workspace = { id: id(), name: handle.name || "Folder", handle, files: [], status: "indexing", persisted };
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
    setContentSearch(false);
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

  const openQuickFile = useCallback(async (entry: QuickOpenEntry, range?: { from: number; to: number }) => {
    const workspace = workspacesRef.current.find((item) => item.id === entry.workspaceId);
    const file = workspace?.files.find((item) => item.relativePath === entry.relativePath);
    setQuickOpen(false);
    setContentSearch(false);
    try {
      if (!workspace || !file) {
        setMessage("That file is no longer in the workspace index.");
        return false;
      }
      const blob = file.file ?? await file.handle?.getFile();
      if (!blob) {
        setMessage(`Could not read ${entry.relativePath}.`);
        return false;
      }
      await loadFile(blob, file.handle, { workspaceId: workspace.id, relativePath: file.relativePath, pathHint: `${workspace.name}/${file.relativePath}` });
      if (range) {
        requestAnimationFrame(() => {
          const view = viewRef.current;
          if (!view) return;
          const length = view.state.doc.length;
          const from = Math.max(0, Math.min(range.from, length));
          const to = Math.max(from, Math.min(range.to, length));
          view.dispatch({ selection: { anchor: from, head: to }, scrollIntoView: true });
          view.focus();
        });
      }
      return true;
    } catch (error) {
      setMessage(`Open failed: ${errorMessage(error)}`);
      return false;
    } finally {
      requestAnimationFrame(() => viewRef.current?.focus());
    }
  }, [loadFile]);

  const contentFiles = useMemo(() => workspaces.flatMap((workspace) => workspace.files.map((file) => ({
    workspaceId: workspace.id,
    workspaceName: workspace.name,
    relativePath: file.relativePath,
  }))), [workspaces]);

  const readContentFile = useCallback(async (file: ContentFileRef): Promise<ContentRead> => {
    const open = documentsRef.current.find((document) => document.workspaceId === file.workspaceId && document.relativePath === file.relativePath);
    if (open) {
      const state = open.id === activeIdRef.current && viewRef.current ? viewRef.current.state : open.state;
      return { text: state.doc.toString() };
    }
    const workspace = workspacesRef.current.find((item) => item.id === file.workspaceId);
    const indexed = workspace?.files.find((item) => item.relativePath === file.relativePath);
    try {
      const blob = indexed?.file ?? (indexed?.handle ? await indexed.handle.getFile() : undefined);
      if (!blob) return { skip: true };
      return textFromBytes(new Uint8Array(await blob.arrayBuffer()));
    } catch {
      return { skip: true };
    }
  }, []);

  const openContentHit = useCallback((hit: ContentHit) => {
    const name = hit.relativePath.split("/").pop() || hit.relativePath;
    void openQuickFile(
      { workspaceId: hit.workspaceId, workspaceName: hit.workspaceName, relativePath: hit.relativePath, name },
      { from: hit.from, to: hit.to },
    ).then((opened) => {
      if (opened) setMessage(`Line ${hit.line} in ${hit.workspaceName}/${hit.relativePath}.`);
    });
  }, [openQuickFile]);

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

  const markSaved = useCallback((document: DocumentTab, fidelity: { encoding: Exclude<Encoding, "Unsupported">; lineEnding: Exclude<LineEnding, "Mixed"> }, destination: string, writtenText: string) => {
    const latest = document.id === activeIdRef.current && viewRef.current ? viewRef.current.state.doc.toString() : document.state.doc.toString();
    document.savedText = writtenText;
    document.dirty = latest !== writtenText;
    document.recovered = document.dirty;
    document.encoding = fidelity.encoding;
    document.lineEnding = fidelity.lineEnding;
    document.notice = destination;
    setMessage(destination);
    requestRender();
    scheduleRecovery();
    if (document.dirty) scheduleAutoSaveRef.current(document.id);
  }, [requestRender, scheduleRecovery]);

  const downloadDocument = useCallback((document: DocumentTab, bytes: Uint8Array, fidelity: { encoding: Exclude<Encoding, "Unsupported">; lineEnding: Exclude<LineEnding, "Mixed"> }, writtenText: string) => {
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
    markSaved(document, fidelity, `Exported a new copy of ${document.name}; the browser did not grant direct file access.`, writtenText);
    return true;
  }, [markSaved]);

  const performSave = useCallback(async (document: DocumentTab, forceSaveAs = false, mode: SaveMode = "manual"): Promise<boolean> => {
    const unattended = mode === "auto" || mode === "direct";
    const stillOpen = () => documentsRef.current.some((item) => item.id === document.id);
    const automaticSaveReady = () => stillOpen() && document.dirty && Boolean(document.handle) && (mode !== "auto" || autoSaveEnabledRef.current);
    if (document.id === activeIdRef.current && viewRef.current && stillOpen()) document.state = viewRef.current.state;
    if (mode === "manual") {
      const pending = autoTimersRef.current.get(document.id);
      if (pending) clearTimeout(pending);
      autoTimersRef.current.delete(document.id);
    }
    if (unattended && !automaticSaveReady()) return false;
    const fidelity = mode === "manual" ? chooseFidelity(document) : stableFidelity(document.encoding, document.lineEnding);
    if (!fidelity) {
      if (mode === "manual") setMessage("Save canceled; the document remains modified.");
      return false;
    }
    const writtenText = document.state.doc.toString();
    const bytes = encodeDocument(writtenText, fidelity.encoding, fidelity.lineEnding);
    const previousHandle = document.handle;
    let handle = forceSaveAs ? undefined : document.handle;
    if (unattended && !handle) return false;
    try {
      if (!handle && window.showSaveFilePicker) {
        handle = await window.showSaveFilePicker({ suggestedName: document.name });
      }
      if (unattended && !automaticSaveReady()) return false;
      if (handle) {
        const writable = await handle.createWritable();
        try {
          if (unattended && !automaticSaveReady()) {
            await writable.abort?.().catch(() => undefined);
            return false;
          }
          await writable.write(bytes);
          await writable.close();
        } catch (error) {
          await writable.abort?.().catch(() => undefined);
          throw error;
        }
        if (!stillOpen()) return true;
        const savedToNewFile = forceSaveAs || handle !== previousHandle;
        document.handle = handle;
        document.name = handle.name;
        const nextLanguage = detectLanguage(handle.name);
        if (nextLanguage !== document.language) {
          document.language = nextLanguage;
          const compartment = languageCompartmentsRef.current.get(document.id);
          if (compartment) {
            const effect = compartment.reconfigure(languageExtension(nextLanguage));
            if (document.id === activeIdRef.current && viewRef.current) viewRef.current.dispatch({ effects: effect });
            else document.state = document.state.update({ effects: effect }).state;
          }
        }
        if (savedToNewFile) {
          document.workspaceId = undefined;
          document.relativePath = undefined;
          document.pathHint = undefined;
        }
        markSaved(document, fidelity, mode === "auto" ? `Auto-saved ${handle.name}.` : `Saved directly to ${handle.name}.`, writtenText);
        return true;
      }
      return downloadDocument(document, bytes, fidelity, writtenText);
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

  saveDocumentRef.current = (document, forceSaveAs, mode) => {
    const previous = saveTailsRef.current.get(document.id) ?? Promise.resolve();
    const result = previous.then(() => performSave(document, forceSaveAs, mode), () => performSave(document, forceSaveAs, mode));
    saveTailsRef.current.set(document.id, result.then(() => undefined, () => undefined));
    return result;
  };

  const saveDocument = useCallback((document: DocumentTab, forceSaveAs = false) => saveDocumentRef.current(document, forceSaveAs, "manual"), []);

  scheduleAutoSaveRef.current = (documentId: string) => {
    const pending = autoTimersRef.current.get(documentId);
    if (pending) clearTimeout(pending);
    if (!autoSaveEnabledRef.current) return;
    const document = documentsRef.current.find((item) => item.id === documentId);
    if (!document?.dirty || !document.handle || !stableFidelity(document.encoding, document.lineEnding)) return;
    autoTimersRef.current.set(documentId, window.setTimeout(() => {
      autoTimersRef.current.delete(documentId);
      if (!autoSaveEnabledRef.current) return;
      const current = documentsRef.current.find((item) => item.id === documentId);
      if (!current?.dirty || !current.handle) return;
      void saveDocumentRef.current(current, false, "auto");
    }, AUTO_SAVE_DELAY_MS));
  };

  flushAutoSaveRef.current = () => {
    if (!autoSaveEnabledRef.current) return;
    for (const document of documentsRef.current) {
      if (!document.dirty || !document.handle || !stableFidelity(document.encoding, document.lineEnding)) continue;
      const pending = autoTimersRef.current.get(document.id);
      if (pending) clearTimeout(pending);
      autoTimersRef.current.delete(document.id);
      void saveDocumentRef.current(document, false, "auto");
    }
  };

  const removeDocument = useCallback((documentId: string) => {
    const index = documentsRef.current.findIndex((item) => item.id === documentId);
    if (index < 0) return;
    const document = documentsRef.current[index];
    if (!document) return;
    const pending = autoTimersRef.current.get(documentId);
    if (pending) clearTimeout(pending);
    autoTimersRef.current.delete(documentId);
    const text = document.id === activeIdRef.current && viewRef.current ? viewRef.current.state.doc.toString() : document.state.doc.toString();
    if (text || document.dirty || document.handle) {
      closedRef.current.unshift({
        name: document.name,
        text,
        savedText: document.savedText,
        dirty: text !== document.savedText,
        encoding: document.encoding,
        lineEnding: document.lineEnding,
        language: document.language,
        handle: document.handle,
      });
      closedRef.current.splice(15);
    }
    documentsRef.current.splice(index, 1);
    wrapCompartmentsRef.current.delete(documentId);
    languageCompartmentsRef.current.delete(documentId);
    readOnlyCompartmentsRef.current.delete(documentId);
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

  const runEditorCommand = useCallback((command: (view: EditorView) => boolean, edits = false) => {
    if (edits && editingBlocked()) return;
    if (viewRef.current) command(viewRef.current);
    viewRef.current?.focus();
    setMenu(null);
  }, [editingBlocked]);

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
    if (!view || editingBlocked()) return;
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
  }, [editingBlocked, replacement, runFind, search]);

  const replaceAll = useCallback(() => {
    const view = viewRef.current;
    if (!view || editingBlocked()) return;
    try {
      const result = replaceAllText(view.state.doc.toString(), search, replacement);
      if (result.count) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: result.value } });
      setMessage(`Replaced ${result.count} match${result.count === 1 ? "" : "es"}. Undo restores the document in one step.`);
      view.focus();
    } catch (error) {
      setMessage(`Replace All failed: ${errorMessage(error)}`);
    }
  }, [editingBlocked, replacement, search]);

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

  const setReadOnlyMode = useCallback((next: boolean) => {
    readOnlyRef.current = next;
    setReadOnly(next);
    try { sessionStorage.setItem(READ_ONLY_STORAGE_KEY, readOnlyStorageValue(next)); } catch { /* storage unavailable */ }
    const extension = readOnlyExtensions(next);
    for (const document of documentsRef.current) {
      const compartment = readOnlyCompartmentsRef.current.get(document.id);
      if (!compartment) continue;
      const effect = compartment.reconfigure(extension);
      if (document.id === activeIdRef.current && viewRef.current) viewRef.current.dispatch({ effects: effect });
      else document.state = document.state.update({ effects: effect }).state;
    }
    setMenu(null);
    setMessage(next ? READ_ONLY_STATUS : "Read-only mode off. Editing is enabled.");
  }, []);

  const setAutoSaveEnabled = useCallback((next: boolean) => {
    autoSaveEnabledRef.current = next;
    setAutoSave(next);
    try { localStorage.setItem(AUTO_SAVE_STORAGE_KEY, next ? "on" : "off"); } catch { /* storage unavailable */ }
    if (!next) {
      for (const timer of autoTimersRef.current.values()) clearTimeout(timer);
      autoTimersRef.current.clear();
      setMessage("Auto Save off. Use Ctrl+S to write the current file.");
      return;
    }
    setMessage("Auto Save on. A saved file is written about a second after you stop typing.");
    flushAutoSaveRef.current();
  }, []);

  const focusFindInput = useCallback((replace: boolean) => {
    requestAnimationFrame(() => {
      const input = replace ? replaceInputRef.current : findInputRef.current;
      input?.focus();
      input?.select();
    });
  }, []);

  const openFind = useCallback((replace = false) => {
    const view = viewRef.current;
    if (view) {
      const selection = view.state.selection.main;
      const selected = view.state.sliceDoc(selection.from, selection.to);
      if (selected && !selected.includes("\n")) setSearch((current) => ({ ...current, query: selected }));
    }
    setMenu(null);
    setGotoOpen(false);
    setContentSearch(false);
    setSearchOpen(true);
    focusFindInput(replace);
  }, [focusFindInput]);

  const openGoToFile = useCallback(() => {
    setMenu(null);
    setSearchOpen(false);
    setGotoOpen(false);
    setContentSearch(false);
    setQuickOpenWorkspace("all");
    setQuickOpen(true);
  }, []);

  const openContentSearch = useCallback((workspaceId = "all") => {
    setMenu(null);
    setQuickOpen(false);
    setGotoOpen(false);
    setSearchOpen(false);
    setContentSearchWorkspace(workspaceId);
    setContentSearch(true);
  }, []);

  const openGit = useCallback((workspaceId?: string) => {
    setMenu(null);
    setQuickOpen(false);
    setContentSearch(false);
    setGotoOpen(false);
    const current = documentsRef.current.find((document) => document.id === activeIdRef.current);
    const preferred = workspaceId
      || (current?.workspaceId && workspacesRef.current.some((workspace) => workspace.id === current.workspaceId) ? current.workspaceId : "")
      || workspacesRef.current[0]?.id
      || "";
    setGitWorkspaceId(preferred);
    setGitOpen(true);
  }, []);

  const openGoto = useCallback(() => {
    const view = viewRef.current;
    const line = view ? view.state.doc.lineAt(view.state.selection.main.head).number : 1;
    setMenu(null);
    setQuickOpen(false);
    setContentSearch(false);
    setGotoValue(String(line));
    setGotoOpen(true);
    requestAnimationFrame(() => {
      gotoInputRef.current?.focus();
      gotoInputRef.current?.select();
    });
  }, []);

  const jumpTo = useCallback((value: string) => {
    const view = viewRef.current;
    const parsed = parseGoto(value);
    if (!view || !parsed) {
      setMessage("Enter a line number, or line:column.");
      return;
    }
    const line = view.state.doc.line(Math.min(parsed.line, view.state.doc.lines));
    const column = Math.min(parsed.column - 1, line.length);
    view.dispatch({ selection: { anchor: line.from + column }, scrollIntoView: true });
    view.focus();
    setGotoOpen(false);
    setMessage(`Line ${line.number}, column ${column + 1}.`);
  }, []);

  const jumpToOutline = useCallback((lineNumber: number) => {
    const view = viewRef.current;
    if (!view) return;
    const docLine = view.state.doc.line(Math.min(Math.max(lineNumber, 1), view.state.doc.lines));
    view.dispatch({ selection: { anchor: docLine.from }, scrollIntoView: true });
    view.focus();
    setMessage(`Line ${docLine.number}.`);
  }, []);

  const cycleTabs = useCallback((direction: 1 | -1) => {
    const documents = documentsRef.current;
    if (documents.length < 2) return;
    const index = documents.findIndex((document) => document.id === activeIdRef.current);
    const next = documents[(index + direction + documents.length) % documents.length];
    if (next) switchDocument(next.id);
  }, [switchDocument]);

  const saveAll = useCallback(async () => {
    const documents = documentsRef.current.filter((document) => document.dirty);
    if (!documents.length) {
      setMessage("All open files are already saved.");
      return;
    }
    let saved = 0;
    for (const document of documents) {
      const mode: SaveMode = document.handle && stableFidelity(document.encoding, document.lineEnding) ? "direct" : "manual";
      if (await saveDocumentRef.current(document, false, mode)) saved += 1;
      else if (mode === "manual") break;
    }
    setMessage(saved ? `Saved ${saved} file${saved === 1 ? "" : "s"}.` : "Nothing was saved.");
  }, []);

  const reopenClosed = useCallback(() => {
    const snapshot = closedRef.current.shift();
    if (!snapshot) {
      setMessage("Nothing to reopen.");
      return;
    }
    addDocument({ ...snapshot, text: snapshot.text, recovered: snapshot.dirty });
    setMessage(`Reopened ${snapshot.name}.`);
  }, [addDocument]);

  const selectRanges = useCallback((view: EditorView, ranges: { from: number; to: number }[]) => {
    const ordered = [...ranges].sort((left, right) => left.from - right.from || left.to - right.to);
    const added = ranges[ranges.length - 1];
    const main = Math.max(0, ordered.findIndex((range) => range.from === added?.from && range.to === added?.to));
    view.dispatch({
      selection: EditorSelection.create(ordered.map((range) => EditorSelection.range(range.from, range.to)), main),
      scrollIntoView: true,
    });
    view.focus();
  }, []);

  const insertLineAbove = useCallback((view: EditorView) => {
    if (editingBlocked()) return;
    const line = view.state.doc.lineAt(view.state.selection.main.from);
    view.dispatch({ changes: { from: line.from, insert: "\n" }, selection: { anchor: line.from }, scrollIntoView: true });
    view.focus();
  }, [editingBlocked]);

  const changeFont = useCallback((next: number) => {
    const size = Math.min(EDITOR_FONT_MAX, Math.max(EDITOR_FONT_MIN, next));
    editorFontRef.current = size;
    setEditorFont(size);
    setMessage(size === EDITOR_FONT_DEFAULT ? "Editor font reset." : `Editor font ${size}px.`);
  }, []);

  const applyJson = useCallback((action: "validate" | "format") => {
    const view = viewRef.current;
    if (!view) return;
    setMenu(null);
    if (action === "format" && editingBlocked()) return;
    const full = view.state.doc.toString();
    const main = view.state.selection.main;
    const slice = jsonSlice(full, { from: main.from, to: main.to });
    if (action === "validate") {
      const result = validateJson(slice.text);
      if (!result.ok) {
        const location = result.location ? documentLocation(full, slice.from, result.location) : undefined;
        if (location) view.dispatch({ selection: { anchor: location.index }, scrollIntoView: true });
        setMessage(jsonFailureSummary(result, slice.scope, location));
      } else {
        setMessage(slice.scope === "selection" ? "Selection is valid JSON." : "Valid JSON.");
      }
      view.focus();
      return;
    }
    const result = formatJson(slice.text);
    if (!result.ok) {
      const location = result.location ? documentLocation(full, slice.from, result.location) : undefined;
      if (location) view.dispatch({ selection: { anchor: location.index }, scrollIntoView: true });
      setMessage(jsonFailureSummary(result, slice.scope, location));
      view.focus();
      return;
    }
    if (!result.changed) {
      setMessage(slice.scope === "selection" ? "Selection is already formatted." : "JSON is already formatted.");
      view.focus();
      return;
    }
    view.dispatch({
      changes: { from: slice.from, to: slice.to, insert: result.text },
      selection: { anchor: slice.from },
      scrollIntoView: true,
    });
    setMessage(slice.scope === "selection" ? "Formatted the JSON selection." : "Formatted JSON.");
    view.focus();
  }, [editingBlocked]);

  const clearChord = useCallback(() => {
    chordRef.current = false;
    if (chordTimerRef.current) clearTimeout(chordTimerRef.current);
    chordTimerRef.current = null;
  }, []);

  const commitShortcutBindings = (next: readonly ShortcutBinding[]) => {
    const overrides = diffShortcutOverrides(next);
    setShortcutOverrides(overrides);
    try {
      if (overrides.length) localStorage.setItem(SHORTCUT_STORAGE_KEY, JSON.stringify(overrides));
      else localStorage.removeItem(SHORTCUT_STORAGE_KEY);
    } catch {
      setMessage("Shortcut changes could not be saved in this browser.");
    }
  };

  const toggleTerminalPanel = () => {
    const next = !terminalOpenRef.current;
    terminalOpenRef.current = next;
    setTerminalOpen(next);
    if (!next) viewRef.current?.focus();
  };

  runShortcutRef.current = (event: KeyboardEvent) => {
    if (event.isComposing) return;
    const context = keyContext(event.target);
    const mod = event.ctrlKey || event.metaKey;
    const press = {
      key: event.key,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      altKey: event.altKey,
      shiftKey: event.shiftKey,
      ...context,
    };

    if (recordingId) {
      event.preventDefault();
      event.stopPropagation();
      const captured = captureShortcut(press);
      if (captured.type === "ignore") {
        if (!["Control", "Shift", "Alt", "Meta"].includes(event.key)) setShortcutNotice("Add Ctrl or Alt, or use a function key.");
        return;
      }
      if (captured.type === "cancel") {
        setRecordingId(null);
        return;
      }
      if (captured.type === "reserved") {
        setShortcutNotice(captured.message);
        setRecordingId(null);
        return;
      }
      const combo = captured.type === "clear" ? null : captured.combo;
      const result = assignBindingCombo(shortcutBindings, recordingId, combo);
      commitShortcutBindings(result.bindings);
      const binding = result.bindings.find((item) => item.id === recordingId);
      if (binding) setShortcutNotice(assignmentNotice(binding, result.cleared));
      setRecordingId(null);
      return;
    }

    if (shortcutsOpen) {
      if (event.key === "Escape" && !mod && !event.altKey) {
        event.preventDefault();
        event.stopPropagation();
        setRecordingId(null);
        setShortcutsOpen(false);
        viewRef.current?.focus();
        return;
      }
      const openDecision = shortcutFromKey(press, shortcutBindings);
      if (openDecision?.prevent) {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }

    if (gitOpen) {
      if (event.key === "Escape" && !mod && !event.altKey) {
        event.preventDefault();
        event.stopPropagation();
        setGitOpen(false);
        viewRef.current?.focus();
        return;
      }
      const decision = shortcutFromKey(press, shortcutBindings);
      if (decision?.prevent) {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }

    if (event.key === "Escape" && !mod && !event.altKey) {
      if (chordRef.current) {
        clearChord();
        event.preventDefault();
        setMessage("Ready");
        return;
      }
      if (gotoOpen) { event.preventDefault(); event.stopPropagation(); setGotoOpen(false); viewRef.current?.focus(); return; }
      if (closeTarget) { event.preventDefault(); event.stopPropagation(); setCloseTarget(null); return; }
      if (contentSearch) { event.preventDefault(); event.stopPropagation(); setContentSearch(false); viewRef.current?.focus(); return; }
      if (searchOpen) { event.preventDefault(); event.stopPropagation(); setSearchOpen(false); viewRef.current?.focus(); return; }
      if (menu) { event.preventDefault(); setMenu(null); return; }
      return;
    }

    if (gotoOpen && !mod && event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      jumpTo(gotoValue);
      return;
    }

    let decision: ShortcutDecision | null = null;
    if (chordRef.current) {
      const leader = chordLeaderRef.current;
      clearChord();
      const follow = chordFollowUp(press, leader, shortcutBindings);
      if (follow) decision = follow;
      else if (event.key === "Escape") {
        event.preventDefault();
        return;
      }
    }

    if (!decision) decision = shortcutFromKey(press, shortcutBindings);
    if (!decision) return;
    if (decision.id === "terminalPassthrough") {
      if (decision.prevent) event.preventDefault();
      return;
    }
    if (event.repeat && !isRepeatableShortcut(decision.id)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (decision.prevent) event.preventDefault();
    if (decision.stop) event.stopPropagation();

    if (closeTarget && decision.id !== "save" && decision.id !== "saveAs") return;
    if (READ_ONLY_EDIT_COMMANDS.has(decision.id) && editingBlocked()) return;
    const current = documentsRef.current.find((document) => document.id === activeIdRef.current) ?? null;
    const view = viewRef.current;
    const run = (command: (editor: EditorView) => boolean | void) => {
      if (view) command(view);
      view?.focus();
    };
    const commands: Partial<Record<ShortcutId, () => void>> = {
      save: () => {
        const target = closeTarget ? documentsRef.current.find((document) => document.id === closeTarget) ?? current : current;
        if (!target) return;
        void saveDocumentRef.current(target, false, "manual").then((saved) => {
          if (saved && closeTarget === target.id) removeDocument(target.id);
        });
      },
      saveAs: () => { if (current) void saveDocument(current, true); },
      saveAll: () => { void saveAll(); },
      find: () => openFind(false),
      findInFiles: () => { if (contentSearch) { setContentSearch(false); view?.focus(); } else openContentSearch(); },
      replace: () => openFind(true),
      findNext: () => runFind("next"),
      findPrevious: () => runFind("previous"),
      goto: () => openGoto(),
      new: () => addDocument(),
      open: () => { void openFiles(); },
      openFolder: () => { void openFolder(); },
      quickOpen: () => { if (quickOpen) { setQuickOpen(false); view?.focus(); } else openGoToFile(); },
      close: () => { if (current) requestClose(current.id); },
      reopenClosed: () => reopenClosed(),
      nextTab: () => cycleTabs(1),
      previousTab: () => cycleTabs(-1),
      selectNext: () => run((editor) => {
        const next = nextOccurrences(editor.state.doc.toString(), editor.state.selection.ranges.map((range) => ({ from: range.from, to: range.to })));
        if (next) selectRanges(editor, next);
        else setMessage("No other occurrence.");
      }),
      selectAllOccurrences: () => run((editor) => {
        const main = editor.state.selection.main;
        const matches = allOccurrences(editor.state.doc.toString(), { from: main.from, to: main.to });
        if (matches) selectRanges(editor, matches);
      }),
      selectLine: () => run(selectLine),
      selectAll: () => run(selectAll),
      toggleComment: () => run(toggleComment),
      moveLineUp: () => run(moveLineUp),
      moveLineDown: () => run(moveLineDown),
      copyLineUp: () => run(copyLineUp),
      copyLineDown: () => run(copyLineDown),
      deleteLine: () => run(deleteLine),
      insertLineBelow: () => run(insertBlankLine),
      insertLineAbove: () => run(insertLineAbove),
      undo: () => run(undo),
      redo: () => run(redo),
      undoSelection: () => run(undoSelection),
      zoomIn: () => changeFont(editorFontRef.current + 1),
      zoomOut: () => changeFont(editorFontRef.current - 1),
      zoomReset: () => changeFont(EDITOR_FONT_DEFAULT),
      validateJson: () => applyJson("validate"),
      formatJson: () => applyJson("format"),
      chord: () => {
        chordRef.current = true;
        chordLeaderRef.current = event.key.toLowerCase();
        if (chordTimerRef.current) clearTimeout(chordTimerRef.current);
        chordTimerRef.current = window.setTimeout(() => { chordRef.current = false; }, 1600);
        setMessage(chordPrompt(shortcutBindings, event.key));
      },
      build: () => setMessage("Build command ran."),
      toggleTerminal: () => toggleTerminalPanel(),
      suppress: () => {
        const reload = event.key === "F5" || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "r");
        const newTab = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "t" && !event.shiftKey;
        if (reload) setMessage("Reload is turned off in this tab. Auto Save keeps writable files up to date.");
        else if (newTab) setMessage("New browser tab is turned off here. Ctrl+N opens a document.");
      },
    };
    commands[decision.id]?.();
    if (decision.id !== "find" && decision.id !== "replace" && decision.id !== "goto" && decision.id !== "quickOpen" && decision.id !== "chord") setMenu(null);
  };

  useEffect(() => {
    try {
      const stored = loadShortcutOverrides(localStorage.getItem(SHORTCUT_STORAGE_KEY));
      if (stored.length) setShortcutOverrides(stored);
    } catch { /* storage unavailable */ }
  }, []);

  useEffect(() => {
    try {
      if (localStorage.getItem(AUTO_SAVE_STORAGE_KEY) === "off") {
        autoSaveEnabledRef.current = false;
        setAutoSave(false);
      }
    } catch { /* storage unavailable */ }
  }, []);

  useEffect(() => {
    const flush = () => flushAutoSaveRef.current();
    const onHide = () => { if (document.visibilityState === "hidden") flush(); };
    window.addEventListener("blur", flush);
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("blur", flush);
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flush);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => runShortcutRef.current(event);
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  const selection = active?.state.selection.main;
  const line = active && selection ? active.state.doc.lineAt(selection.head) : null;
  const column = line && selection ? selection.head - line.from + 1 : 1;
  const selectedCount = active ? selectedCharacterCount(active.state) : 0;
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
        <div className="titlebar"><img className="app-mark" src="/header-mark.png" alt="" /><strong>{readOnly ? "Read-only — " : ""}{active?.dirty ? "• " : ""}{active?.name ?? "Notepad Web"}</strong><span className="local-badge">Local-first</span></div>
        <nav className="menubar" aria-label="Application menu">
          {menuButton("File", <>
            {item("New", () => addDocument(), primaryShortcut(shortcutBindings, "new"))}
            {item("Open…", () => void openFiles(), primaryShortcut(shortcutBindings, "open"))}
            {item("Open Folder…", () => void openFolder(), primaryShortcut(shortcutBindings, "openFolder"))}
            {item("Go to File…", () => { setQuickOpenWorkspace("all"); setQuickOpen(true); setMenu(null); }, primaryShortcut(shortcutBindings, "quickOpen"))}
            {item("Save", () => active && void saveDocument(active), primaryShortcut(shortcutBindings, "save"))}
            {item("Save As…", () => active && void saveDocument(active, true), primaryShortcut(shortcutBindings, "saveAs"))}
            {item("Save All", () => void saveAll(), primaryShortcut(shortcutBindings, "saveAll"))}
            {item("Reopen Closed", reopenClosed, primaryShortcut(shortcutBindings, "reopenClosed"))}
            {item("Close", () => active && requestClose(active.id), primaryShortcut(shortcutBindings, "close"))}
          </>)}
          {menuButton("Edit", <>
            {item("Undo", () => runEditorCommand(undo, true), primaryShortcut(shortcutBindings, "undo"))}
            {item("Redo", () => runEditorCommand(redo, true), primaryShortcut(shortcutBindings, "redo"))}
            {item("Select All", () => runEditorCommand(selectAll), primaryShortcut(shortcutBindings, "selectAll"))}
            {item("Select Line", () => runEditorCommand(selectLine), primaryShortcut(shortcutBindings, "selectLine"))}
            {item("Toggle Line Comment", () => runEditorCommand(toggleComment, true), primaryShortcut(shortcutBindings, "toggleComment"))}
            {item("Indent", () => runEditorCommand(indentMore, true), "Tab")}
            {item("Outdent", () => runEditorCommand(indentLess, true), "Shift+Tab")}
          </>)}
          {menuButton("JSON", <>
            {item("Validate JSON", () => applyJson("validate"), primaryShortcut(shortcutBindings, "validateJson"))}
            {item("Format JSON", () => applyJson("format"), primaryShortcut(shortcutBindings, "formatJson"))}
          </>)}
          {menuButton("Search", <>
            {item("Find…", () => openFind(false), primaryShortcut(shortcutBindings, "find"))}
            {item("Replace…", () => openFind(true), primaryShortcut(shortcutBindings, "replace"))}
            {item("Find in Files…", () => openContentSearch(), primaryShortcut(shortcutBindings, "findInFiles"))}
            {item("Find Next", () => runFind("next"), primaryShortcut(shortcutBindings, "findNext"))}
            {item("Find Previous", () => runFind("previous"), primaryShortcut(shortcutBindings, "findPrevious"))}
            {item("Go to Line…", openGoto, primaryShortcut(shortcutBindings, "goto"))}
          </>)}
          {menuButton("Git", <>
            {item("Open Git panel", () => openGit(), "")}
          </>)}
          {menuButton("View", <>
            {item("Read-only", () => setReadOnlyMode(!readOnly), "", readOnly)}
            {item("Word wrap", toggleWrap, "", wordWrap)}
            {item("Document outline", () => { setOutlineOpen((open) => !open); setMenu(null); }, "", outlineOpen)}
            {item("Terminal", () => { toggleTerminalPanel(); setMenu(null); }, primaryShortcut(shortcutBindings, "toggleTerminal"), terminalOpen)}
            {item("Auto Save", () => setAutoSaveEnabled(!autoSave), "", autoSave)}
          </>)}
          {menuButton("Settings", <>
            {item("Keyboard Shortcuts…", () => { setShortcutNotice(""); setShortcutsOpen(true); setMenu(null); })}
          </>)}
        </nav>
        <div className="toolbar" role="toolbar" aria-label="Toolbar">
          <button aria-label="New document" title="New" onClick={() => addDocument()}>＋</button>
          <button aria-label="Open files" title="Open" onClick={() => void openFiles()}>▱</button>
          <button aria-label="Open folder" title="Open folder" onClick={() => void openFolder()}>▦</button>
          <button aria-label="Save document" title="Save" onClick={() => active && void saveDocument(active)}>▣</button>
          <span className="separator" />
          <button aria-label="Undo" title={readOnly ? READ_ONLY_STATUS : "Undo"} disabled={readOnly} onClick={() => runEditorCommand(undo, true)}>↶</button>
          <button aria-label="Redo" title={readOnly ? READ_ONLY_STATUS : "Redo"} disabled={readOnly} onClick={() => runEditorCommand(redo, true)}>↷</button>
          <span className="separator" />
          <button aria-label="Go to file" title={`Go to file (${primaryShortcut(shortcutBindings, "quickOpen") || "unbound"})`} onClick={() => { setQuickOpenWorkspace("all"); setQuickOpen(true); }}>⇥</button>
          <button aria-label="Find and replace" title="Find / Replace" onClick={() => setSearchOpen(true)}>⌕</button>
          <button aria-label="Find in files" title={`Find in files (${primaryShortcut(shortcutBindings, "findInFiles") || "unbound"})`} onClick={() => openContentSearch()}>≡</button>
          <button className="text-tool" aria-label="Git" title="Git for the open workspace" onClick={() => openGit()}>Git</button>
          <button aria-label="Toggle word wrap" className={wordWrap ? "active" : ""} title="Word wrap" onClick={toggleWrap}>↩</button>
          <button aria-label="Toggle terminal" className={terminalOpen ? "active" : ""} title={`Terminal (${primaryShortcut(shortcutBindings, "toggleTerminal") || "unbound"})`} onClick={toggleTerminalPanel}>&gt;_</button>
          <button
            type="button"
            className={`read-only-toggle${readOnly ? " active" : ""}`}
            aria-pressed={readOnly}
            title={readOnly ? "Read-only mode is on. Open files cannot be changed. Click to turn it off." : "Turn on read-only mode so open files cannot be changed."}
            onClick={() => setReadOnlyMode(!readOnly)}
          >{readOnly ? "Read-only on" : "Read-only off"}</button>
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
        const workspace: Workspace = { id: id(), name: picked.name, files: picked.files, status: "ready", persisted: false };
        commitWorkspaces([...workspacesRef.current, workspace]);
        setMessage(`Opened ${picked.name} for this session (${picked.files.length} files). This browser cannot keep folder access after reload.`);
        }} />
      </header>

      <div className="workspace-body">
      <aside className="workspace-sidebar" aria-label="Workspaces">
        <div className="workspace-heading">
          <strong>Workspaces</strong>
          <button type="button" onClick={() => void openFolder()}>Add folder</button>
        </div>
        <div className="workspace-list">
          {workspaces.length === 0 && <p className="workspace-empty">Add a local folder, then press {primaryShortcut(shortcutBindings, "quickOpen") || "Go to File"} to open a file or {primaryShortcut(shortcutBindings, "findInFiles") || "Find in Files"} to search its text.</p>}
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
                {workspace.status === "ready" && `${workspace.files.length} file${workspace.files.length === 1 ? "" : "s"}`}
              </p>
              {workspace.status === "needs-access" && workspace.handle && <button type="button" onClick={() => { void requestDirectoryAccess(workspace.handle!).then((granted) => { if (granted) void indexWorkspace(workspace.id); else setMessage(`Access to ${workspace.name} was not granted.`); }); }}>Grant access</button>}
              <div className="workspace-actions">
                {workspace.status === "ready" && workspace.handle && <button type="button" onClick={() => void indexWorkspace(workspace.id)}>Refresh</button>}
                {workspace.status === "ready" && <button type="button" onClick={() => { setQuickOpenWorkspace(workspace.id); setQuickOpen(true); setContentSearch(false); }}>Search files</button>}
                {workspace.status === "ready" && <button type="button" onClick={() => openContentSearch(workspace.id)}>Find in files</button>}
                <button type="button" onClick={() => openGit(workspace.id)} aria-label={`Git for ${workspace.name}`}>Git</button>
              </div>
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
          <label>Find <input ref={findInputRef} value={search.query} onChange={(event) => setSearch({ ...search, query: event.target.value })} onKeyDown={(event) => { if (event.key === "Enter") runFind(event.shiftKey ? "previous" : "next"); }} /></label>
          <label>Replace <input ref={replaceInputRef} value={replacement} onChange={(event) => setReplacement(event.target.value)} /></label>
        </div>
        <div className="search-actions">
          <button onClick={() => runFind("next")}>Find Next</button>
          <button onClick={() => runFind("previous")}>Find Previous</button>
          <button onClick={replaceOne} disabled={readOnly} title={readOnly ? READ_ONLY_STATUS : "Replace the selected match"}>Replace</button>
          <button onClick={replaceAll} disabled={readOnly} title={readOnly ? READ_ONLY_STATUS : "Replace every match"}>Replace All</button>
        </div>
        <div className="search-options">
          <label><input type="checkbox" checked={search.caseSensitive} onChange={(event) => setSearch({ ...search, caseSensitive: event.target.checked })} /> Match case</label>
          <label><input type="checkbox" checked={search.wholeWord} onChange={(event) => setSearch({ ...search, wholeWord: event.target.checked })} /> Whole word</label>
          <label><input type="checkbox" checked={search.regex} onChange={(event) => setSearch({ ...search, regex: event.target.checked })} /> Regular expression</label>
          <label><input type="checkbox" checked={search.wrap} onChange={(event) => setSearch({ ...search, wrap: event.target.checked })} /> Wrap around</label>
        </div>
        <button className="panel-close" aria-label="Close search panel" onClick={() => { setSearchOpen(false); viewRef.current?.focus(); }}>×</button>
      </section>}

      {gotoOpen && <form className="goto-bar" onSubmit={(event) => { event.preventDefault(); jumpTo(gotoValue); }}>
        <label>Go to line <input ref={gotoInputRef} aria-label="Go to line" value={gotoValue} onChange={(event) => setGotoValue(event.target.value)} /></label>
      </form>}

      {readOnly && <div className="read-only-banner" role="status">
        <strong>Read-only</strong>
        <span>Open files cannot be changed. Typing, paste, delete, and format are off.</span>
        <button type="button" onClick={() => setReadOnlyMode(false)}>Turn off</button>
      </div>}

      <div className={outlineStyles.editorRow}>
        <div ref={hostRef} className={`editor-host ${outlineStyles.editor}${readOnly ? " is-read-only" : ""}`} style={{ fontSize: editorFont }} aria-label={readOnly ? "Document editor, read-only" : "Document editor"} aria-readonly={readOnly || undefined} />
        {outlineOpen && (
          <OutlinePanel
            key={active?.id ?? "none"}
            fileName={active?.name ?? ""}
            source={active?.state.doc.toString() ?? ""}
            activeLine={line?.number}
            onJump={jumpToOutline}
            onHide={() => setOutlineOpen(false)}
          />
        )}
      </div>
      <TerminalPanel open={terminalOpen} onHide={toggleTerminalPanel} />
      </div>
      </div>

      <footer className="statusbar">
        <span className="message">{message}</span>
        <button type="button" className="autosave" aria-pressed={autoSave} title={autoSave ? "Auto Save writes a file about a second after you stop typing, once that file has been saved." : "Auto Save is off"} onClick={() => setAutoSaveEnabled(!autoSave)}>{autoSave ? "Auto Save" : "Manual"}</button>
        <button type="button" className={`autosave read-only-status${readOnly ? " on" : ""}`} aria-pressed={readOnly} title={readOnly ? "Read-only mode is on. Click to allow editing." : "Editing is on. Click to make open files read-only."} onClick={() => setReadOnlyMode(!readOnly)}>{readOnly ? "Read-only" : "Can edit"}</button>
        <span>Ln {line?.number ?? 1}, Col {column}</span>
        <span>Sel {selectedCount}</span>
        <span>{languageLabel(active?.language ?? "text")}</span>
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

      {gitOpen && <GitPanel
        workspaces={workspaces.map((workspace) => ({ id: workspace.id, name: workspace.name }))}
        initialWorkspaceId={gitWorkspaceId}
        onClose={() => { setGitOpen(false); viewRef.current?.focus(); }}
        onOpenFolder={() => void openFolder()}
      />}

      {contentSearch && <ContentSearch
        files={contentFiles}
        workspaces={workspaces.map((workspace) => ({ id: workspace.id, name: workspace.name }))}
        initialWorkspaceId={contentSearchWorkspace}
        readFile={readContentFile}
        onOpen={openContentHit}
        onClose={() => { setContentSearch(false); viewRef.current?.focus(); }}
        onOpenFolder={() => void openFolder()}
      />}

      {shortcutsOpen && <ShortcutManager
        bindings={shortcutBindings}
        recordingId={recordingId}
        notice={shortcutNotice}
        onCommand={(id, command) => {
          const next = assignBindingCommand(shortcutBindings, id, command);
          commitShortcutBindings(next);
          const binding = next.find((item) => item.id === id);
          if (binding) setShortcutNotice(assignmentNotice(binding, []));
        }}
        onUnbind={(id) => {
          const result = assignBindingCombo(shortcutBindings, id, null);
          commitShortcutBindings(result.bindings);
          const binding = result.bindings.find((item) => item.id === id);
          if (binding) setShortcutNotice(assignmentNotice(binding, result.cleared));
          if (recordingId === id) setRecordingId(null);
        }}
        onAdd={() => {
          const next = addShortcutBinding(shortcutBindings);
          commitShortcutBindings(next);
          const added = next[next.length - 1];
          setShortcutNotice("Press a shortcut for Build.");
          setRecordingId(added.id);
        }}
        onReset={(id) => {
          const next = resetBinding(shortcutBindings, id);
          commitShortcutBindings(next);
          setShortcutNotice("Shortcut reset.");
          if (recordingId === id) setRecordingId(null);
        }}
        onResetAll={() => {
          commitShortcutBindings(defaultBindings);
          setRecordingId(null);
          setShortcutNotice("Shortcuts reset to defaults.");
        }}
        onStartRecording={(id) => { setShortcutNotice("Press a shortcut. Esc cancels, Backspace clears the key."); setRecordingId(id); }}
        onCancelRecording={() => setRecordingId(null)}
        onClose={() => { setRecordingId(null); setShortcutsOpen(false); viewRef.current?.focus(); }}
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
