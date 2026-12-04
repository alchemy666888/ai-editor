export type ShortcutId =
  | "save"
  | "saveAs"
  | "saveAll"
  | "find"
  | "findInFiles"
  | "replace"
  | "findNext"
  | "findPrevious"
  | "goto"
  | "new"
  | "open"
  | "openFolder"
  | "quickOpen"
  | "close"
  | "reopenClosed"
  | "nextTab"
  | "previousTab"
  | "selectNext"
  | "selectAllOccurrences"
  | "selectLine"
  | "selectAll"
  | "toggleComment"
  | "moveLineUp"
  | "moveLineDown"
  | "copyLineUp"
  | "copyLineDown"
  | "deleteLine"
  | "insertLineBelow"
  | "insertLineAbove"
  | "undo"
  | "redo"
  | "undoSelection"
  | "zoomIn"
  | "zoomOut"
  | "zoomReset"
  | "validateJson"
  | "formatJson"
  | "chord"
  | "suppress"
  | "toggleTerminal"
  | "terminalPassthrough";

export interface KeyPress {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  inField?: boolean;
  inEditor?: boolean;
  inTerminal?: boolean;
}

export interface ShortcutDecision {
  id: ShortcutId;
  prevent: boolean;
  stop: boolean;
}

const handled = (id: ShortcutId): ShortcutDecision => ({ id, prevent: true, stop: true });

export function keyContext(target: EventTarget | null): { inField: boolean; inEditor: boolean; inTerminal: boolean } {
  if (typeof Element === "undefined" || !(target instanceof Element)) return { inField: false, inEditor: false, inTerminal: false };
  if (target.closest(".xterm")) return { inField: false, inEditor: false, inTerminal: true };
  if (target.closest(".cm-editor")) return { inField: false, inEditor: true, inTerminal: false };
  if (target.closest("input, textarea, select, [contenteditable='true']")) return { inField: true, inEditor: false, inTerminal: false };
  return { inField: false, inEditor: false, inTerminal: false };
}

export function shortcutFromKey(press: KeyPress): ShortcutDecision | null {
  const key = press.key;
  const lower = key.toLowerCase();
  const mod = Boolean(press.ctrlKey || press.metaKey);
  const shift = Boolean(press.shiftKey);
  const alt = Boolean(press.altKey);
  const inField = Boolean(press.inField);
  const inEditor = Boolean(press.inEditor);

  // AltGr types characters through Ctrl+Alt. Leave those to the field or editor.
  if (alt && mod && key.length === 1) return null;

  if (mod && !shift && !alt && key === "`") return handled("toggleTerminal");

  if (press.inTerminal) {
    if (key === "F12" || (mod && shift && (lower === "i" || lower === "j"))) return null;
    if (mod && !alt && (lower === "c" || lower === "v" || lower === "x")) return null;
    if (mod || alt || key === "F5") return { id: "terminalPassthrough", prevent: true, stop: false };
    return null;
  }

  if (key === "F5") return handled("suppress");
  if (key === "F3") return handled(shift ? "findPrevious" : "findNext");

  if (!mod && alt && (key === "ArrowUp" || key === "ArrowDown")) {
    if (inField) return null;
    if (inEditor) return null;
    if (key === "ArrowUp") return handled(shift ? "copyLineUp" : "moveLineUp");
    return handled(shift ? "copyLineDown" : "moveLineDown");
  }

  if (!mod && alt && shift && (lower === "j" || lower === "f")) {
    if (inField) return null;
    return handled(lower === "j" ? "validateJson" : "formatJson");
  }

  if (!mod) return null;

  // Leave the browser devtools chords alone.
  if (shift && (lower === "i" || lower === "j" || lower === "c") || key === "F12") return null;

  if (lower === "s" && !alt) return handled(shift ? "saveAs" : "save");
  if (lower === "f" && shift) return handled("findInFiles");
  if (lower === "f") return handled("find");
  if (lower === "h") return handled("replace");
  if (lower === "p" && !shift) return handled("quickOpen");
  if (lower === "g" && !shift) return handled("goto");
  if (lower === "g" && shift) return handled("findPrevious");
  if (lower === "o" && shift) return handled("openFolder");
  if (lower === "o") return handled("open");
  if (lower === "n" && !shift) return handled("new");
  if (lower === "n" && shift) return handled("suppress");
  if (lower === "w" && !shift) return handled("close");
  if (lower === "w" && shift) return handled("suppress");
  if (lower === "t" && shift) return handled("reopenClosed");
  if (lower === "t") return handled("suppress");
  if (lower === "tab") return handled(shift ? "previousTab" : "nextTab");
  if (key === "PageDown" && !shift) return handled("nextTab");
  if (key === "PageUp" && !shift) return handled("previousTab");
  if (key === "F4") return handled("close");
  if (lower === "d" && !shift) return inField ? handled("suppress") : handled("selectNext");
  if (lower === "d" && shift) return handled("suppress");
  if (lower === "l" && !shift) return inField ? handled("suppress") : handled("selectLine");
  if (lower === "l" && shift) return inField ? handled("suppress") : handled("selectAllOccurrences");
  if (lower === "k" && shift) {
    if (inField) return null;
    if (inEditor) return null;
    return handled("deleteLine");
  }
  if (lower === "k") return handled("chord");
  if (key === "/" || (shift && lower === "?")) {
    if (inField) return null;
    if (inEditor) return null;
    return handled("toggleComment");
  }
  if (key === "Enter") {
    if (inField) return null;
    if (!shift && inEditor) return null;
    return handled(shift ? "insertLineAbove" : "insertLineBelow");
  }
  if (lower === "=" || key === "+") return handled("zoomIn");
  if (lower === "-" || key === "_") return handled("zoomOut");
  if (lower === "0") return handled("zoomReset");
  if (lower === "a" && !shift) {
    if (inField || inEditor) return null;
    return handled("selectAll");
  }
  if ((lower === "z" && !shift) || (lower === "y" && !shift) || (lower === "z" && shift) || (lower === "u" && !shift)) {
    if (inField || inEditor) return null;
    if (lower === "u") return handled("undoSelection");
    if (lower === "y" || shift) return handled("redo");
    return handled("undo");
  }
  if (lower === "u" || lower === "e" || lower === "b" || lower === "r" || (lower === "j" && !shift)) return handled("suppress");
  return null;
}

const repeatable = new Set<ShortcutId>([
  "findNext",
  "findPrevious",
  "moveLineUp",
  "moveLineDown",
  "copyLineUp",
  "copyLineDown",
  "zoomIn",
  "zoomOut",
  "nextTab",
  "previousTab",
  "selectNext",
]);

export function isRepeatableShortcut(id: ShortcutId) {
  return repeatable.has(id);
}

export function matchNames<T extends { name: string }>(items: T[], query: string): T[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return items;
  return items.filter((item) => item.name.toLowerCase().includes(needle));
}

export function parseGoto(value: string): { line: number; column: number } | null {
  const match = value.trim().match(/^(\d+)\s*(?:[:.,]\s*(\d+))?$/);
  if (!match) return null;
  const line = Number(match[1]);
  const column = match[2] ? Number(match[2]) : 1;
  if (!Number.isInteger(line) || !Number.isInteger(column) || line < 1 || column < 1) return null;
  return { line, column };
}
