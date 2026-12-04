import { describe, expect, it } from "vitest";
import { isRepeatableShortcut, matchNames, parseGoto, shortcutFromKey } from "../../lib/shortcuts";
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
    expect(shortcut({ key: "s", ctrlKey: true, shiftKey: true }).id).toBe("saveAs");
    expect(shortcut({ key: "f", metaKey: true }).id).toBe("find");
    expect(shortcut({ key: "F", ctrlKey: true, shiftKey: true }).id).toBe("findInFiles");
    expect(shortcut({ key: "h", ctrlKey: true }).id).toBe("replace");
    expect(shortcut({ key: "p", ctrlKey: true }).id).toBe("quickOpen");
    expect(shortcut({ key: "o", ctrlKey: true, shiftKey: true }).id).toBe("openFolder");
    expect(shortcut({ key: "g", ctrlKey: true }).id).toBe("goto");
    expect(shortcut({ key: "F3" }).id).toBe("findNext");
    expect(shortcut({ key: "F3", shiftKey: true }).id).toBe("findPrevious");
    expect(shortcut({ key: "l", ctrlKey: true }).id).toBe("selectLine");
    expect(shortcut({ key: "d", ctrlKey: true }).id).toBe("selectNext");
    expect(shortcut({ key: "F5" }).id).toBe("suppress");
    expect(shortcut({ key: "r", ctrlKey: true }).id).toBe("suppress");
    expect(shortcut({ key: "t", ctrlKey: true }).id).toBe("suppress");
    expect(shortcut({ key: "t", ctrlKey: true, shiftKey: true }).id).toBe("reopenClosed");
    expect(shortcut({ key: "Tab", ctrlKey: true }).id).toBe("nextTab");
    expect(shortcut({ key: "Tab", ctrlKey: true, shiftKey: true }).id).toBe("previousTab");
    expect(shortcut({ key: "PageDown", ctrlKey: true }).id).toBe("nextTab");
    expect(shortcut({ key: "PageUp", ctrlKey: true }).id).toBe("previousTab");
    expect(shortcut({ key: "j", ctrlKey: true }).id).toBe("toggleTerminal");
    expect(shortcut({ key: "J", ctrlKey: true }).id).toBe("toggleTerminal");
    expect(shortcut({ key: "j", metaKey: true }).id).toBe("toggleTerminal");
    expect(shortcut({ key: "j", ctrlKey: true, inEditor: true }).id).toBe("toggleTerminal");
    expect(shortcut({ key: "j", ctrlKey: true, inField: true }).id).toBe("toggleTerminal");
    expect(shortcutFromKey({ key: "`", ctrlKey: true })).toBeNull();
    expect(shortcutFromKey({ key: "`", metaKey: true })).toBeNull();
    expect(shortcutFromKey({ key: "j", ctrlKey: true, shiftKey: true })).toBeNull();
    expect(shortcut({ key: "j", altKey: true, shiftKey: true, inEditor: true }).id).toBe("validateJson");
    expect(shortcut({ key: "F", altKey: true, shiftKey: true }).id).toBe("formatJson");
    expect(shortcutFromKey({ key: "f", altKey: true, shiftKey: true, inField: true })).toBeNull();
  });

  it("leaves native editing keys to the focused field or the editor", () => {
    expect(shortcutFromKey({ key: "a", ctrlKey: true, inField: true })).toBeNull();
    expect(shortcutFromKey({ key: "z", ctrlKey: true, inEditor: true })).toBeNull();
    expect(shortcut({ key: "z", ctrlKey: true })).toMatchObject({ id: "undo" });
    expect(shortcut({ key: "s", ctrlKey: true, inField: true }).id).toBe("save");
    expect(shortcut({ key: "f", ctrlKey: true, inField: true }).id).toBe("find");
    expect(shortcutFromKey({ key: "/", ctrlKey: true, inEditor: true })).toBeNull();
    expect(shortcutFromKey({ key: "ArrowUp", altKey: true, inEditor: true })).toBeNull();
    expect(shortcutFromKey({ key: "ArrowDown", altKey: true, shiftKey: true, inEditor: true })).toBeNull();
    expect(shortcutFromKey({ key: "ArrowRight", altKey: true, shiftKey: true, inEditor: true })).toBeNull();
    expect(shortcut({ key: "ArrowUp", altKey: true }).id).toBe("moveLineUp");
    expect(shortcutFromKey({ key: "i", ctrlKey: true, shiftKey: true })).toBeNull();
    expect(shortcutFromKey({ key: "s", ctrlKey: true, altKey: true })).toBeNull();
    expect(shortcutFromKey({ key: "a", inTerminal: true })).toBeNull();
    expect(shortcutFromKey({ key: "v", ctrlKey: true, inTerminal: true })).toBeNull();
    expect(shortcutFromKey({ key: "s", ctrlKey: true, inTerminal: true })).toMatchObject({ id: "terminalPassthrough", prevent: true, stop: false });
    expect(shortcut({ key: "j", ctrlKey: true, inTerminal: true }).id).toBe("toggleTerminal");
    expect(shortcut({ key: "j", metaKey: true, inTerminal: true }).id).toBe("toggleTerminal");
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
