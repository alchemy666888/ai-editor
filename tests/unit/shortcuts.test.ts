import { describe, expect, it } from "vitest";
import { addShortcutBinding, applyShortcutOverrides, assignBindingCombo, assignBindingCommand, captureShortcut, chordFollowUp, diffShortcutOverrides, formatCombo, isRepeatableShortcut, loadShortcutOverrides, matchNames, parseGoto, primaryShortcut, shortcutFromKey, type KeyPress, type ShortcutDecision, type ShortcutId } from "../../lib/shortcuts";
import { allOccurrences, nextOccurrences, wordAt } from "../../lib/editing";
import { stableFidelity } from "../../lib/files";

function shortcut(press: Parameters<typeof shortcutFromKey>[0]) {
  const decision = shortcutFromKey(press);
  if (!decision) throw new Error(`expected a shortcut for ${press.key}`);
  return decision;
}

describe("browser shortcut capture", () => {
  it("maps the editor file and find chords and blocks the browser keys", () => {
    expect(shortcut({ key: "s", ctrlKey: true })).toMatchObject({ id: "save", prevent: true, stop: true });
    expect(shortcut({ key: "s", ctrlKey: true, shiftKey: true })?.id).toBe("saveAs");
    expect(shortcut({ key: "f", metaKey: true })?.id).toBe("find");
    expect(shortcut({ key: "F", ctrlKey: true, shiftKey: true })?.id).toBe("findInFiles");
    expect(shortcut({ key: "h", ctrlKey: true })?.id).toBe("replace");
    expect(shortcut({ key: "p", ctrlKey: true })?.id).toBe("quickOpen");
    expect(shortcut({ key: "o", ctrlKey: true, shiftKey: true })?.id).toBe("openFolder");
    expect(shortcut({ key: "g", ctrlKey: true })?.id).toBe("goto");
    expect(shortcut({ key: "F3" })?.id).toBe("findNext");
    expect(shortcut({ key: "F3", shiftKey: true })?.id).toBe("findPrevious");
    expect(shortcut({ key: "l", ctrlKey: true })?.id).toBe("selectLine");
    expect(shortcut({ key: "d", ctrlKey: true })?.id).toBe("selectNext");
    expect(shortcut({ key: "F5" })?.id).toBe("suppress");
    expect(shortcut({ key: "r", ctrlKey: true })?.id).toBe("suppress");
    expect(shortcut({ key: "t", ctrlKey: true })?.id).toBe("suppress");
    expect(shortcut({ key: "t", ctrlKey: true, shiftKey: true })?.id).toBe("reopenClosed");
    expect(shortcut({ key: "Tab", ctrlKey: true })?.id).toBe("nextTab");
    expect(shortcut({ key: "Tab", ctrlKey: true, shiftKey: true })?.id).toBe("previousTab");
    expect(shortcut({ key: "PageDown", ctrlKey: true })?.id).toBe("nextTab");
    expect(shortcut({ key: "PageUp", ctrlKey: true })?.id).toBe("previousTab");
    expect(shortcut({ key: "j", ctrlKey: true })?.id).toBe("toggleTerminal");
    expect(shortcut({ key: "J", ctrlKey: true })?.id).toBe("toggleTerminal");
    expect(shortcut({ key: "j", metaKey: true })?.id).toBe("toggleTerminal");
    expect(shortcut({ key: "j", ctrlKey: true, inEditor: true })?.id).toBe("toggleTerminal");
    expect(shortcut({ key: "j", ctrlKey: true, inField: true })?.id).toBe("toggleTerminal");
    expect(shortcutFromKey({ key: "`", ctrlKey: true })).toBeNull();
    expect(shortcutFromKey({ key: "`", metaKey: true })).toBeNull();
    expect(shortcutFromKey({ key: "j", ctrlKey: true, shiftKey: true })).toBeNull();
    expect(shortcut({ key: "j", altKey: true, shiftKey: true, inEditor: true })?.id).toBe("validateJson");
    expect(shortcut({ key: "F", altKey: true, shiftKey: true })?.id).toBe("formatJson");
    expect(shortcutFromKey({ key: "f", altKey: true, shiftKey: true, inField: true })).toBeNull();
  });

  it("leaves native editing keys to the focused field or the editor", () => {
    expect(shortcutFromKey({ key: "a", ctrlKey: true, inField: true })).toBeNull();
    expect(shortcutFromKey({ key: "z", ctrlKey: true, inEditor: true })).toBeNull();
    expect(shortcut({ key: "z", ctrlKey: true })).toMatchObject({ id: "undo" });
    expect(shortcut({ key: "s", ctrlKey: true, inField: true })?.id).toBe("save");
    expect(shortcut({ key: "f", ctrlKey: true, inField: true })?.id).toBe("find");
    expect(shortcutFromKey({ key: "/", ctrlKey: true, inEditor: true })).toBeNull();
    expect(shortcutFromKey({ key: "ArrowUp", altKey: true, inEditor: true })).toBeNull();
    expect(shortcutFromKey({ key: "ArrowDown", altKey: true, shiftKey: true, inEditor: true })).toBeNull();
    expect(shortcutFromKey({ key: "ArrowRight", altKey: true, shiftKey: true, inEditor: true })).toBeNull();
    expect(shortcut({ key: "ArrowUp", altKey: true })?.id).toBe("moveLineUp");
    expect(shortcutFromKey({ key: "i", ctrlKey: true, shiftKey: true })).toBeNull();
    expect(shortcutFromKey({ key: "s", ctrlKey: true, altKey: true })).toBeNull();
    expect(shortcutFromKey({ key: "a", inTerminal: true })).toBeNull();
    expect(shortcutFromKey({ key: "v", ctrlKey: true, inTerminal: true })).toBeNull();
    expect(shortcutFromKey({ key: "s", ctrlKey: true, inTerminal: true })).toMatchObject({ id: "terminalPassthrough", prevent: true, stop: false });
    expect(shortcut({ key: "j", ctrlKey: true, inTerminal: true })?.id).toBe("toggleTerminal");
    expect(shortcut({ key: "j", metaKey: true, inTerminal: true })?.id).toBe("toggleTerminal");
    expect(shortcutFromKey({ key: "`", ctrlKey: true, inTerminal: true })).toMatchObject({ id: "terminalPassthrough", prevent: true, stop: false });
    expect(shortcutFromKey({ key: "j", ctrlKey: true, shiftKey: true, inTerminal: true })).toBeNull();
  });

  it("parses go-to-line text and filters open names", () => {
    expect(parseGoto("12")).toEqual({ line: 12, column: 1 });
    expect(parseGoto("4:8")).toEqual({ line: 4, column: 8 });
    expect(parseGoto("0")).toBeNull();
    expect(matchNames([{ name: "Alpha.ts" }, { name: "beta.ts" }], "alp").map((item) => item.name)).toEqual(["Alpha.ts"]);
    expect(isRepeatableShortcut("findNext")).toBe(true);
    expect(isRepeatableShortcut("save")).toBe(false);
  });
});

function legacyShortcut(press: KeyPress): ShortcutDecision | null {
  const key = press.key;
  const lower = key.toLowerCase();
  const mod = Boolean(press.ctrlKey || press.metaKey);
  const shift = Boolean(press.shiftKey);
  const alt = Boolean(press.altKey);
  const inField = Boolean(press.inField);
  const inEditor = Boolean(press.inEditor);
  const handled = (id: ShortcutId): ShortcutDecision => ({ id, prevent: true, stop: true });
  if (alt && mod && key.length === 1) return null;
  if (mod && !shift && !alt && lower === "j") return handled("toggleTerminal");
  if (press.inTerminal) {
    if (key === "F12" || (mod && shift && (lower === "i" || lower === "j"))) return null;
    if (mod && !alt && (lower === "c" || lower === "v" || lower === "x")) return null;
    if (mod || alt || key === "F5") return { id: "terminalPassthrough", prevent: true, stop: false };
    return null;
  }
  if (key === "F5") return handled("suppress");
  if (key === "F3") return handled(shift ? "findPrevious" : "findNext");
  if (!mod && alt && (key === "ArrowUp" || key === "ArrowDown")) {
    if (inField || inEditor) return null;
    if (key === "ArrowUp") return handled(shift ? "copyLineUp" : "moveLineUp");
    return handled(shift ? "copyLineDown" : "moveLineDown");
  }
  if (!mod && alt && shift && (lower === "j" || lower === "f")) {
    if (inField) return null;
    return handled(lower === "j" ? "validateJson" : "formatJson");
  }
  if (!mod) return null;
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
    if (inField || inEditor) return null;
    return handled("deleteLine");
  }
  if (lower === "k") return handled("chord");
  if (key === "/" || (shift && lower === "?")) {
    if (inField || inEditor) return null;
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
  if (lower === "u" || lower === "e" || lower === "b" || lower === "r") return handled("suppress");
  return null;
}

describe("shortcut map parity", () => {
  it("matches the original editor shortcut decisions", () => {
    const keys = [
      ..."abcdefghijklmnopqrstuvwxyz",
      ..."=+-_/?0`",
      "Tab", "Enter", "Escape", "Backspace", " ",
      "F1", "F2", "F3", "F4", "F5", "F12",
      "PageUp", "PageDown", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight",
      "Home", "End", "Delete",
    ];
    const mismatches: string[] = [];
    for (const key of keys) {
      for (const ctrlKey of [false, true]) {
        for (const shiftKey of [false, true]) {
          for (const altKey of [false, true]) {
            for (const metaKey of [false, true]) {
              for (const context of [{}, { inField: true }, { inEditor: true }, { inField: true, inEditor: true }, { inTerminal: true }]) {
                const press = { key, ctrlKey, shiftKey, altKey, metaKey, ...context };
                const legacy = legacyShortcut(press);
                const current = shortcutFromKey(press);
                if (legacy?.id !== current?.id || legacy?.prevent !== current?.prevent || legacy?.stop !== current?.stop) {
                  mismatches.push(`${JSON.stringify(press)} legacy=${legacy?.id ?? "null"} current=${current?.id ?? "null"}`);
                }
              }
            }
          }
        }
      }
    }
    expect(mismatches.slice(0, 12)).toEqual([]);
  });
});

describe("shortcut overrides", () => {
  it("lets Ctrl+B run Build without taking Save or editor keys", () => {
    const changed = assignBindingCommand(applyShortcutOverrides([]), "suppress-b", "build");
    const bindings = changed;
    expect(shortcutFromKey({ key: "b", ctrlKey: true }, bindings)?.id).toBe("build");
    expect(shortcutFromKey({ key: "b", ctrlKey: true, shiftKey: true }, bindings)?.id).toBe("suppress");
    expect(shortcutFromKey({ key: "s", ctrlKey: true }, bindings)?.id).toBe("save");
    expect(shortcutFromKey({ key: "z", ctrlKey: true, inEditor: true }, bindings)).toBeNull();
    expect(shortcutFromKey({ key: "ArrowUp", altKey: true, shiftKey: true, inEditor: true }, bindings)).toBeNull();
    expect(chordFollowUp({ key: "s" }, "k", bindings)?.id).toBe("saveAll");
  });

  it("moves a key onto a command and remembers only the override", () => {
    const defaults = applyShortcutOverrides([]);
    const assigned = assignBindingCombo(defaults, "suppress-b", { key: "b", mod: true, alt: false, shift: false });
    const changed = assignBindingCommand(assigned.bindings, "suppress-b", "build");
    const overrides = diffShortcutOverrides(changed);
    expect(overrides).toEqual([{ id: "suppress-b", command: "build", combo: { key: "b", mod: true, alt: false, shift: false } }]);
    const restored = applyShortcutOverrides(loadShortcutOverrides(JSON.stringify(overrides)));
    expect(shortcutFromKey({ key: "b", ctrlKey: true }, restored)?.id).toBe("build");
    expect(primaryShortcut(restored, "save")).toBe("Ctrl+S");
    expect(formatCombo(restored.find((binding) => binding.id === "save-all")?.combo ?? null)).toBe("Ctrl+K S");
  });

  it("gives a new binding the key and unbinds the command that had it", () => {
    const added = addShortcutBinding(applyShortcutOverrides([]), "build");
    const custom = added[added.length - 1];
    const assigned = assignBindingCombo(added, custom.id, { key: "b", mod: true, alt: false, shift: false });
    expect(assigned.cleared.map((item) => item.command)).toEqual(["suppress"]);
    expect(shortcutFromKey({ key: "b", ctrlKey: true }, assigned.bindings)?.id).toBe("build");
    expect(shortcutFromKey({ key: "s", ctrlKey: true }, assigned.bindings)?.id).toBe("save");
    expect(loadShortcutOverrides("not json")).toEqual([]);
    expect(loadShortcutOverrides(JSON.stringify([{ id: "suppress-b", command: "nope", combo: null }]))).toEqual([]);
    expect(captureShortcut({ key: "b", ctrlKey: true })).toEqual({ type: "combo", combo: { key: "b", mod: true, alt: false, shift: false } });
    expect(captureShortcut({ key: "i", ctrlKey: true, shiftKey: true }).type).toBe("reserved");
    expect(captureShortcut({ key: "Escape" }).type).toBe("cancel");
  });

  it("labels the menu shortcuts from the default map", () => {
    const bindings = applyShortcutOverrides([]);
    expect(primaryShortcut(bindings, "save")).toBe("Ctrl+S");
    expect(primaryShortcut(bindings, "saveAs")).toBe("Ctrl+Shift+S");
    expect(primaryShortcut(bindings, "find")).toBe("Ctrl+F");
    expect(primaryShortcut(bindings, "findInFiles")).toBe("Ctrl+Shift+F");
    expect(primaryShortcut(bindings, "replace")).toBe("Ctrl+H");
    expect(primaryShortcut(bindings, "quickOpen")).toBe("Ctrl+P");
    expect(primaryShortcut(bindings, "goto")).toBe("Ctrl+G");
    expect(primaryShortcut(bindings, "new")).toBe("Ctrl+N");
    expect(primaryShortcut(bindings, "open")).toBe("Ctrl+O");
    expect(primaryShortcut(bindings, "openFolder")).toBe("Ctrl+Shift+O");
    expect(primaryShortcut(bindings, "saveAll")).toBe("Ctrl+K S");
    expect(primaryShortcut(bindings, "reopenClosed")).toBe("Ctrl+Shift+T");
    expect(primaryShortcut(bindings, "close")).toBe("Ctrl+W");
    expect(primaryShortcut(bindings, "undo")).toBe("Ctrl+Z");
    expect(primaryShortcut(bindings, "redo")).toBe("Ctrl+Y");
    expect(primaryShortcut(bindings, "selectAll")).toBe("Ctrl+A");
    expect(primaryShortcut(bindings, "selectLine")).toBe("Ctrl+L");
    expect(primaryShortcut(bindings, "toggleComment")).toBe("Ctrl+/");
    expect(primaryShortcut(bindings, "findNext")).toBe("F3");
    expect(primaryShortcut(bindings, "findPrevious")).toBe("Shift+F3");
    expect(primaryShortcut(bindings, "toggleTerminal")).toBe("Ctrl+J");
    expect(primaryShortcut(bindings, "validateJson")).toBe("Alt+Shift+J");
    expect(primaryShortcut(bindings, "formatJson")).toBe("Alt+Shift+F");
  });
});

describe("occurrences and auto-save fidelity", () => {
  it("selects the word under the caret and then the later copy", () => {
    expect(wordAt("cat cat", 1)).toEqual({ from: 0, to: 3 });
    expect(nextOccurrences("cat cat", [{ from: 1, to: 1 }])).toEqual([{ from: 0, to: 3 }]);
    expect(nextOccurrences("cat cat", [{ from: 0, to: 3 }])).toEqual([{ from: 0, to: 3 }, { from: 4, to: 7 }]);
    expect(allOccurrences("cat cat", { from: 0, to: 0 })).toEqual([{ from: 0, to: 3 }, { from: 4, to: 7 }]);
  });

  it("refuses to auto-save mixed or unsupported files without a decision", () => {
    expect(stableFidelity("UTF-8 BOM", "CRLF")).toEqual({ encoding: "UTF-8 BOM", lineEnding: "CRLF" });
    expect(stableFidelity("UTF-8", "LF")).toEqual({ encoding: "UTF-8", lineEnding: "LF" });
    expect(stableFidelity("Unsupported", "LF")).toBeNull();
    expect(stableFidelity("UTF-8", "Mixed")).toBeNull();
  });
});
