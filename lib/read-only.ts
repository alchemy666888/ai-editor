import { EditorState, Prec, type Extension, type Transaction } from "@codemirror/state";

/** sessionStorage key. The mode lasts for this tab, including reloads, and starts off in a new tab. */
export const READ_ONLY_STORAGE_KEY = "notepad-web-read-only";

export const READ_ONLY_STATUS = "Read-only mode is on. Open files cannot be changed.";

/**
 * Shortcut commands that modify the open document. The editor extension
 * rejects the change either way; this list is how the UI explains the refusal.
 */
export const READ_ONLY_EDIT_COMMANDS: ReadonlySet<string> = new Set([
  "toggleComment",
  "moveLineUp",
  "moveLineDown",
  "copyLineUp",
  "copyLineDown",
  "deleteLine",
  "insertLineBelow",
  "insertLineAbove",
  "undo",
  "redo",
  "formatJson",
]);

export function readOnlyFromStorage(value: string | null): boolean {
  return value === "on";
}

export function readOnlyStorageValue(enabled: boolean): "on" | "off" {
  return enabled ? "on" : "off";
}

/**
 * Block every change to a CodeMirror document.
 *
 * `EditorState.readOnly` makes input handlers and editing commands refuse
 * to run. Undo and redo need that flag: they dispatch with `filter: false`,
 * which skips transaction filters. The change filter drops every other
 * document update, including format, replace, and column edits.
 */
export function readOnlyExtensions(enabled: boolean): Extension {
  if (!enabled) return [];
  return [
    EditorState.readOnly.of(true),
    EditorState.changeFilter.of(() => false),
    Prec.highest(EditorState.transactionFilter.of((transaction: Transaction) => (transaction.docChanged ? [] : transaction))),
  ];
}
