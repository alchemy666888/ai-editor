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
  | "build"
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

type Flag = boolean | "any";

export interface KeyCombo {
  key: string;
  mod: Flag;
  alt: Flag;
  shift: Flag;
  aliases?: readonly string[];
  /** Second step of a chord: Ctrl+`chord`, then `key`. Not matched as a single press. */
  chord?: string;
}

/** Where a binding is allowed to take the key away from the field or the editor. */
export type ShortcutWhen = "always" | "not-field" | "field" | "plain";

export interface ShortcutBinding {
  id: string;
  command: ShortcutId;
  combo: KeyCombo | null;
  when: ShortcutWhen;
}

export interface ShortcutOverride {
  id: string;
  command: ShortcutId;
  combo: KeyCombo | null;
}

export const SHORTCUT_STORAGE_KEY = "notepad-web-shortcuts";

export const shortcutCommandLabels: Record<ShortcutId, string> = {
  save: "Save",
  saveAs: "Save As",
  saveAll: "Save All",
  find: "Find",
  findInFiles: "Find in Files",
  replace: "Replace",
  findNext: "Find Next",
  findPrevious: "Find Previous",
  goto: "Go to Line",
  new: "New",
  open: "Open",
  openFolder: "Open Folder",
  quickOpen: "Go to File",
  close: "Close",
  reopenClosed: "Reopen Closed",
  nextTab: "Next Tab",
  previousTab: "Previous Tab",
  selectNext: "Select Next Occurrence",
  selectAllOccurrences: "Select All Occurrences",
  selectLine: "Select Line",
  selectAll: "Select All",
  toggleComment: "Toggle Comment",
  moveLineUp: "Move Line Up",
  moveLineDown: "Move Line Down",
  copyLineUp: "Copy Line Up",
  copyLineDown: "Copy Line Down",
  deleteLine: "Delete Line",
  insertLineBelow: "Insert Line Below",
  insertLineAbove: "Insert Line Above",
  undo: "Undo",
  redo: "Redo",
  undoSelection: "Undo Selection",
  zoomIn: "Zoom In",
  zoomOut: "Zoom Out",
  zoomReset: "Reset Zoom",
  chord: "Chord Prefix",
  suppress: "Block Browser Shortcut",
  build: "Build",
  validateJson: "Validate JSON",
  formatJson: "Format JSON",
  toggleTerminal: "Toggle Terminal",
  terminalPassthrough: "Let Terminal Handle Shortcut",
};

const either = "any" as const;

function defineShortcut(id: string, command: ShortcutId, key: string, mod: Flag, shift: Flag, alt: Flag, when: ShortcutWhen, extra?: { aliases?: readonly string[]; chord?: string }): ShortcutBinding {
  return {
    id,
    command,
    when,
    combo: {
      key,
      mod,
      shift,
      alt,
      ...(extra?.aliases ? { aliases: extra.aliases } : {}),
      ...(extra?.chord ? { chord: extra.chord } : {}),
    },
  };
}

/**
Default shortcut map. `shortcutFromKey` walks this list in order.
Alt+Shift+Arrow inside the editor is left unmatched so column selection keeps those keys.
*/
export const defaultBindings: readonly ShortcutBinding[] = [
  defineShortcut("suppress-f5", "suppress", "f5", either, either, either, "always"),
  defineShortcut("find-next-f3", "findNext", "f3", either, false, either, "always"),
  defineShortcut("find-previous-f3", "findPrevious", "f3", either, true, either, "always"),
  defineShortcut("move-line-up", "moveLineUp", "arrowup", false, false, true, "plain"),
  defineShortcut("copy-line-up", "copyLineUp", "arrowup", false, true, true, "plain"),
  defineShortcut("move-line-down", "moveLineDown", "arrowdown", false, false, true, "plain"),
  defineShortcut("copy-line-down", "copyLineDown", "arrowdown", false, true, true, "plain"),
  defineShortcut("validate-json", "validateJson", "j", false, true, true, "not-field"),
  defineShortcut("format-json", "formatJson", "f", false, true, true, "not-field"),
  defineShortcut("toggle-terminal", "toggleTerminal", "`", true, false, false, "always"),
  defineShortcut("save", "save", "s", true, false, false, "always"),
  defineShortcut("save-as", "saveAs", "s", true, true, false, "always"),
  defineShortcut("find-in-files", "findInFiles", "f", true, true, false, "always"),
  defineShortcut("find", "find", "f", true, false, false, "always"),
  defineShortcut("replace", "replace", "h", true, either, false, "always"),
  defineShortcut("quick-open", "quickOpen", "p", true, false, false, "always"),
  defineShortcut("goto", "goto", "g", true, false, false, "always"),
  defineShortcut("find-previous-g", "findPrevious", "g", true, true, false, "always"),
  defineShortcut("open-folder", "openFolder", "o", true, true, false, "always"),
  defineShortcut("open", "open", "o", true, false, false, "always"),
  defineShortcut("new-file", "new", "n", true, false, false, "always"),
  defineShortcut("suppress-shift-n", "suppress", "n", true, true, false, "always"),
  defineShortcut("close", "close", "w", true, false, false, "always"),
  defineShortcut("suppress-shift-w", "suppress", "w", true, true, false, "always"),
  defineShortcut("reopen-closed", "reopenClosed", "t", true, true, false, "always"),
  defineShortcut("suppress-t", "suppress", "t", true, false, false, "always"),
  defineShortcut("next-tab", "nextTab", "tab", true, false, either, "always"),
  defineShortcut("previous-tab", "previousTab", "tab", true, true, either, "always"),
  defineShortcut("next-tab-page", "nextTab", "pagedown", true, false, either, "always"),
  defineShortcut("previous-tab-page", "previousTab", "pageup", true, false, either, "always"),
  defineShortcut("close-f4", "close", "f4", true, either, either, "always"),
  defineShortcut("select-next", "selectNext", "d", true, false, false, "not-field"),
  defineShortcut("suppress-d-field", "suppress", "d", true, false, false, "field"),
  defineShortcut("suppress-shift-d", "suppress", "d", true, true, false, "always"),
  defineShortcut("select-line", "selectLine", "l", true, false, false, "not-field"),
  defineShortcut("suppress-l-field", "suppress", "l", true, false, false, "field"),
  defineShortcut("select-all-occurrences", "selectAllOccurrences", "l", true, true, false, "not-field"),
  defineShortcut("suppress-shift-l-field", "suppress", "l", true, true, false, "field"),
  defineShortcut("delete-line", "deleteLine", "k", true, true, false, "plain"),
  defineShortcut("chord", "chord", "k", true, false, false, "always"),
  defineShortcut("toggle-comment", "toggleComment", "/", true, either, false, "plain"),
  defineShortcut("toggle-comment-question", "toggleComment", "?", true, true, false, "plain"),
  defineShortcut("insert-line-above", "insertLineAbove", "enter", true, true, either, "not-field"),
  defineShortcut("insert-line-below", "insertLineBelow", "enter", true, false, either, "plain"),
  defineShortcut("zoom-in", "zoomIn", "=", true, either, false, "always", { aliases: ["+"] }),
  defineShortcut("zoom-out", "zoomOut", "-", true, either, false, "always", { aliases: ["_"] }),
  defineShortcut("zoom-reset", "zoomReset", "0", true, either, false, "always"),
  defineShortcut("select-all", "selectAll", "a", true, false, false, "plain"),
  defineShortcut("undo", "undo", "z", true, false, false, "plain"),
  defineShortcut("redo-y", "redo", "y", true, false, false, "plain"),
  defineShortcut("redo-z", "redo", "z", true, true, false, "plain"),
  defineShortcut("undo-selection", "undoSelection", "u", true, false, false, "plain"),
  defineShortcut("suppress-shift-u", "suppress", "u", true, true, false, "always"),
  defineShortcut("suppress-e", "suppress", "e", true, false, false, "always"),
  defineShortcut("suppress-shift-e", "suppress", "e", true, true, false, "always"),
  defineShortcut("suppress-b", "suppress", "b", true, false, false, "always"),
  defineShortcut("suppress-shift-b", "suppress", "b", true, true, false, "always"),
  defineShortcut("suppress-r", "suppress", "r", true, false, false, "always"),
  defineShortcut("suppress-shift-r", "suppress", "r", true, true, false, "always"),
  defineShortcut("suppress-j", "suppress", "j", true, false, false, "always"),
  defineShortcut("save-all", "saveAll", "s", false, false, false, "always", { chord: "k" }),
];

const KEY_NAMES: Record<string, string> = {
  arrowup: "Up",
  arrowdown: "Down",
  arrowleft: "Left",
  arrowright: "Right",
  pageup: "PageUp",
  pagedown: "PageDown",
  escape: "Esc",
  enter: "Enter",
  tab: "Tab",
  " ": "Space",
};

export function formatKey(key: string): string {
  const lower = key.toLowerCase();
  if (KEY_NAMES[lower]) return KEY_NAMES[lower];
  if (/^f\d+$/.test(lower)) return lower.toUpperCase();
  if (lower.length === 1) return lower.toUpperCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

export function formatCombo(combo: KeyCombo | null): string {
  if (!combo) return "Unbound";
  if (combo.chord) return `Ctrl+${formatKey(combo.chord)} ${formatKey(combo.key)}`;
  const parts: string[] = [];
  if (combo.mod === true) parts.push("Ctrl");
  if (combo.alt === true) parts.push("Alt");
  if (combo.shift === true) parts.push("Shift");
  parts.push(formatKey(combo.key));
  return parts.join("+");
}

export function primaryShortcut(bindings: readonly ShortcutBinding[], command: ShortcutId): string {
  const binding = bindings.find((item) => item.command === command && item.combo);
  return binding?.combo ? formatCombo(binding.combo) : "";
}

export function chordPrompt(bindings: readonly ShortcutBinding[], leader: string): string {
  const prefix = formatCombo({ key: leader.toLowerCase(), mod: true, alt: false, shift: false });
  const follow = bindings.find((binding) => binding.combo?.chord === leader.toLowerCase());
  if (!follow?.combo) return `${prefix} — press the next key, or Esc to cancel.`;
  if (follow.command === "saveAll") return `${prefix} — press ${formatKey(follow.combo.key)} to save all open files.`;
  return `${prefix} — press ${formatKey(follow.combo.key)} to run ${shortcutCommandLabels[follow.command]}.`;
}

function isShortcutId(value: unknown): value is ShortcutId {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(shortcutCommandLabels, value);
}

function isFlag(value: unknown): value is Flag {
  return value === true || value === false || value === "any";
}

export function parseKeyCombo(value: unknown): KeyCombo | null {
  if (!value || typeof value !== "object") return null;
  const combo = value as { key?: unknown; mod?: unknown; alt?: unknown; shift?: unknown; aliases?: unknown; chord?: unknown };
  if (typeof combo.key !== "string" || !combo.key.trim() || !isFlag(combo.mod) || !isFlag(combo.alt) || !isFlag(combo.shift)) return null;
  const aliases = Array.isArray(combo.aliases)
    ? combo.aliases.filter((alias): alias is string => typeof alias === "string" && alias.trim().length > 0).map((alias) => alias.toLowerCase())
    : [];
  const chord = typeof combo.chord === "string" && combo.chord.trim() ? combo.chord.toLowerCase() : undefined;
  return {
    key: combo.key.toLowerCase(),
    mod: combo.mod,
    alt: combo.alt,
    shift: combo.shift,
    ...(aliases.length ? { aliases } : {}),
    ...(chord ? { chord } : {}),
  };
}

function flagMatches(expected: Flag, actual: boolean): boolean {
  return expected === "any" || expected === actual;
}

function whenMatches(when: ShortcutWhen, press: KeyPress): boolean {
  const inField = Boolean(press.inField);
  const inEditor = Boolean(press.inEditor);
  if (when === "always") return true;
  if (when === "field") return inField;
  if (when === "not-field") return !inField;
  return !inField && !inEditor;
}

function comboMatchesPress(combo: KeyCombo, press: KeyPress): boolean {
  if (combo.chord) return false;
  const key = press.key.toLowerCase();
  if (combo.key !== key && !combo.aliases?.includes(key)) return false;
  const mod = Boolean(press.ctrlKey || press.metaKey);
  const alt = Boolean(press.altKey);
  const shift = Boolean(press.shiftKey);
  return flagMatches(combo.mod, mod) && flagMatches(combo.alt, alt) && flagMatches(combo.shift, shift);
}

function flagOverlaps(left: Flag, right: Flag): boolean {
  return left === "any" || right === "any" || left === right;
}

function whenOverlaps(left: ShortcutWhen, right: ShortcutWhen): boolean {
  if (left === "always" || right === "always") return true;
  if (left === right) return true;
  const broad = (value: ShortcutWhen) => value === "plain" || value === "not-field";
  return broad(left) && broad(right);
}

function combosOverlap(left: KeyCombo, right: KeyCombo): boolean {
  if (Boolean(left.chord) !== Boolean(right.chord)) return false;
  if ((left.chord ?? "") !== (right.chord ?? "")) return false;
  const leftKeys = new Set([left.key, ...(left.aliases ?? [])]);
  const rightKeys = [right.key, ...(right.aliases ?? [])];
  if (!rightKeys.some((key) => leftKeys.has(key))) return false;
  return flagOverlaps(left.mod, right.mod) && flagOverlaps(left.alt, right.alt) && flagOverlaps(left.shift, right.shift);
}

function combosEqual(left: KeyCombo | null, right: KeyCombo | null): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  if (left.key !== right.key || left.mod !== right.mod || left.alt !== right.alt || left.shift !== right.shift || left.chord !== right.chord) return false;
  const leftAliases = left.aliases ?? [];
  const rightAliases = right.aliases ?? [];
  return leftAliases.length === rightAliases.length && leftAliases.every((alias, index) => alias === rightAliases[index]);
}

function terminalToggle(press: KeyPress, bindings: readonly ShortcutBinding[]): ShortcutDecision | null {
  for (const binding of bindings) {
    if (binding.command !== "toggleTerminal" || !binding.combo || !comboMatchesPress(binding.combo, press)) continue;
    if (!whenMatches(binding.when, press)) continue;
    return handled(binding.command);
  }
  return null;
}

export function shortcutFromKey(press: KeyPress, bindings: readonly ShortcutBinding[] = defaultBindings): ShortcutDecision | null {
  const mod = Boolean(press.ctrlKey || press.metaKey);
  const alt = Boolean(press.altKey);
  const shift = Boolean(press.shiftKey);
  const lower = press.key.toLowerCase();
  // AltGr types characters through Ctrl+Alt. Leave those to the field or editor.
  if (alt && mod && press.key.length === 1) return null;
  if (press.inTerminal) {
    if (press.key === "F12" || (mod && shift && (lower === "i" || lower === "j"))) return null;
    if (mod && !alt && (lower === "c" || lower === "v" || lower === "x")) return null;
    const toggle = terminalToggle(press, bindings);
    if (toggle) return toggle;
    if (mod || alt || press.key === "F5") return { id: "terminalPassthrough", prevent: true, stop: false };
    return null;
  }
  // Leave the browser devtools chords alone.
  if (mod && ((shift && (lower === "i" || lower === "j" || lower === "c")) || press.key === "F12")) return null;
  for (const binding of bindings) {
    if (!binding.combo || !comboMatchesPress(binding.combo, press)) continue;
    if (!whenMatches(binding.when, press)) continue;
    return handled(binding.command);
  }
  return null;
}

export function chordFollowUp(press: KeyPress, leader: string, bindings: readonly ShortcutBinding[] = defaultBindings): ShortcutDecision | null {
  const key = press.key.toLowerCase();
  const leaderKey = leader.toLowerCase();
  for (const binding of bindings) {
    const combo = binding.combo;
    if (!combo?.chord || combo.chord !== leaderKey) continue;
    const keys = [combo.key, ...(combo.aliases ?? [])];
    if (!keys.includes(key)) continue;
    if (!whenMatches(binding.when, press)) continue;
    return handled(binding.command);
  }
  return null;
}

export function reservedShortcutMessage(press: KeyPress): string | null {
  const mod = Boolean(press.ctrlKey || press.metaKey);
  const alt = Boolean(press.altKey);
  const shift = Boolean(press.shiftKey);
  if (alt && mod && press.key.length === 1) return "Ctrl+Alt is reserved for typing characters.";
  if (mod && ((shift && ["i", "j", "c"].includes(press.key.toLowerCase())) || press.key === "F12")) return "That shortcut is reserved for browser tools.";
  return null;
}

const MODIFIER_KEYS = new Set(["Control", "Shift", "Alt", "Meta"]);

export function captureShortcut(press: KeyPress):
  | { type: "ignore" }
  | { type: "cancel" }
  | { type: "clear" }
  | { type: "reserved"; message: string }
  | { type: "combo"; combo: KeyCombo } {
  if (press.key === "Escape") return { type: "cancel" };
  if (press.key === "Backspace" || press.key === "Delete") return { type: "clear" };
  if (MODIFIER_KEYS.has(press.key)) return { type: "ignore" };
  const reserved = reservedShortcutMessage(press);
  if (reserved) return { type: "reserved", message: reserved };
  const mod = Boolean(press.ctrlKey || press.metaKey);
  const alt = Boolean(press.altKey);
  const shift = Boolean(press.shiftKey);
  const key = press.key.toLowerCase();
  const functionKey = /^f\d+$/.test(key);
  if (!mod && !alt && !functionKey) return { type: "ignore" };
  return { type: "combo", combo: { key, mod, alt, shift } };
}

export function isDefaultBinding(binding: ShortcutBinding): boolean {
  const original = defaultBindings.find((item) => item.id === binding.id);
  if (!original) return false;
  return original.command === binding.command && combosEqual(original.combo, binding.combo);
}

export function diffShortcutOverrides(current: readonly ShortcutBinding[]): ShortcutOverride[] {
  const known = new Set(defaultBindings.map((binding) => binding.id));
  const overrides: ShortcutOverride[] = [];
  for (const binding of current) {
    if (!known.has(binding.id)) {
      if (/^custom-[a-z0-9]+$/.test(binding.id)) overrides.push({ id: binding.id, command: binding.command, combo: binding.combo });
      continue;
    }
    if (!isDefaultBinding(binding)) overrides.push({ id: binding.id, command: binding.command, combo: binding.combo });
  }
  return overrides;
}

export function loadShortcutOverrides(raw: string | null): ShortcutOverride[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const overrides: ShortcutOverride[] = [];
    for (const entry of parsed) {
      if (!entry || typeof entry !== "object") continue;
      const record = entry as { id?: unknown; command?: unknown; combo?: unknown };
      if (typeof record.id !== "string" || !isShortcutId(record.command)) continue;
      const known = defaultBindings.some((binding) => binding.id === record.id);
      const custom = /^custom-[a-z0-9]+$/.test(record.id);
      if (!known && !custom) continue;
      if (record.combo === null) {
        overrides.push({ id: record.id, command: record.command, combo: null });
        continue;
      }
      const combo = parseKeyCombo(record.combo);
      if (!combo) continue;
      overrides.push({ id: record.id, command: record.command, combo });
    }
    return overrides;
  } catch {
    return [];
  }
}

export function applyShortcutOverrides(overrides: readonly ShortcutOverride[]): ShortcutBinding[] {
  const byId = new Map(overrides.map((override) => [override.id, override]));
  const next = defaultBindings.map((binding) => {
    const override = byId.get(binding.id);
    if (!override) return binding;
    return { ...binding, command: override.command, combo: override.combo };
  });
  for (const override of overrides) {
    if (defaultBindings.some((binding) => binding.id === override.id)) continue;
    if (!/^custom-[a-z0-9]+$/.test(override.id)) continue;
    next.push({ id: override.id, command: override.command, combo: override.combo, when: "always" });
  }
  return next;
}

export function assignBindingCommand(bindings: readonly ShortcutBinding[], id: string, command: ShortcutId): ShortcutBinding[] {
  return bindings.map((binding) => binding.id === id ? { ...binding, command } : binding);
}

export function assignBindingCombo(bindings: readonly ShortcutBinding[], id: string, combo: KeyCombo | null): { bindings: ShortcutBinding[]; cleared: { command: ShortcutId; combo: KeyCombo }[] } {
  const current = bindings.find((binding) => binding.id === id);
  if (!current) return { bindings: [...bindings], cleared: [] };
  let next = bindings.map((binding) => binding.id === id ? { ...binding, combo } : binding);
  if (current.command === "chord" && current.combo && combo && !current.combo.chord && current.combo.key !== combo.key) {
    const previous = current.combo.key;
    next = next.map((binding) => binding.combo?.chord === previous ? { ...binding, combo: { ...binding.combo, chord: combo.key } } : binding);
  }
  if (!combo) return { bindings: next, cleared: [] };
  const target = next.find((binding) => binding.id === id);
  if (!target?.combo) return { bindings: next, cleared: [] };
  const cleared: { command: ShortcutId; combo: KeyCombo }[] = [];
  next = next.map((binding) => {
    if (binding.id === id || !binding.combo || !target.combo) return binding;
    if (!combosOverlap(binding.combo, target.combo) || !whenOverlaps(binding.when, target.when)) return binding;
    cleared.push({ command: binding.command, combo: binding.combo });
    return { ...binding, combo: null };
  });
  return { bindings: next, cleared };
}

export function assignmentNotice(binding: ShortcutBinding, cleared: { command: ShortcutId }[]): string {
  const command = shortcutCommandLabels[binding.command];
  if (!binding.combo) return `${command} is unbound.`;
  const shortcut = formatCombo(binding.combo);
  if (!cleared.length) return `${shortcut} runs ${command}.`;
  const removed = cleared.map((item) => shortcutCommandLabels[item.command]).join(", ");
  return `${shortcut} runs ${command}. ${removed} no longer uses that key.`;
}

export function addShortcutBinding(bindings: readonly ShortcutBinding[], command: ShortcutId = "build"): ShortcutBinding[] {
  const id = `custom-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  return [...bindings, { id, command, combo: null, when: "always" }];
}

export function resetBinding(bindings: readonly ShortcutBinding[], id: string): ShortcutBinding[] {
  const original = defaultBindings.find((binding) => binding.id === id);
  if (!original) return bindings.filter((binding) => binding.id !== id);
  return bindings.map((binding) => binding.id === id ? original : binding);
}

export function keyContext(target: EventTarget | null): { inField: boolean; inEditor: boolean; inTerminal: boolean } {
  if (typeof Element === "undefined" || !(target instanceof Element)) return { inField: false, inEditor: false, inTerminal: false };
  if (target.closest(".xterm")) return { inField: false, inEditor: false, inTerminal: true };
  if (target.closest(".cm-editor")) return { inField: false, inEditor: true, inTerminal: false };
  if (target.closest("input, textarea, select, [contenteditable='true']")) return { inField: true, inEditor: false, inTerminal: false };
  return { inField: false, inEditor: false, inTerminal: false };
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
