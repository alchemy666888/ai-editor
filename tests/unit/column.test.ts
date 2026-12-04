import { deleteCharBackward, deleteCharForward, history, undo } from "@codemirror/commands";
import { javascript } from "@codemirror/lang-javascript";
import { syntaxTree } from "@codemirror/language";
import { EditorSelection, EditorState, Transaction, type Extension, type TransactionSpec } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { describe, expect, it } from "vitest";
import { columnEditing, extendColumnSelection, rectangleRanges, selectedCharacterCount, type ColumnDirection } from "../../lib/column";

function editor(doc: string, extra: Extension[] = []) {
  return EditorState.create({ doc, extensions: [history(), columnEditing(), ...extra] });
}

function dispatch(state: EditorState, input: Transaction | TransactionSpec) {
  return input instanceof Transaction ? input.state : state.update(input).state;
}

function command(state: EditorState, run: (view: EditorView) => boolean) {
  let current = state;
  const view = {
    get state() { return current; },
    dispatch(input: Transaction | TransactionSpec) { current = dispatch(current, input); },
  };
  expect(run(view as EditorView)).toBe(true);
  return current;
}

function type(state: EditorState, text: string) {
  return state.update({ ...state.replaceSelection(text), userEvent: "input.type" }).state;
}

function press(state: EditorState, direction: ColumnDirection) {
  return command(state, extendColumnSelection(direction));
}

function selectRectangle(state: EditorState, anchor: { line: number; col: number }, head: { line: number; col: number }) {
  return state.update({ selection: EditorSelection.create(rectangleRanges(state, anchor, head)) }).state;
}

function backspace(state: EditorState) {
  return command(state, deleteCharBackward);
}

describe("column selection", () => {
  it("maps a rectangle onto one range per line", () => {
    const state = editor("abcd\nabcd\nabcd");
    const ranges = rectangleRanges(state, { line: 1, col: 1 }, { line: 3, col: 3 });
    expect(ranges.map((range) => state.sliceDoc(range.from, range.to))).toEqual(["bc", "bc", "bc"]);
    expect(selectedCharacterCount(state.update({ selection: EditorSelection.create(ranges) }).state)).toBe(6);
  });

  it("replaces every line in the block when typing, including a short line", () => {
    const state = selectRectangle(editor("abcd\na\nabcd"), { line: 1, col: 2 }, { line: 3, col: 4 });
    expect(type(state, "X").doc.toString()).toBe("abX\na X\nabX");
  });

  it("deletes the selected block and leaves a short line's unselected text", () => {
    const state = selectRectangle(editor("abcd\na\nabcd"), { line: 1, col: 2 }, { line: 3, col: 4 });
    expect(backspace(state).doc.toString()).toBe("ab\na\nab");
  });

  it("deletes forward through the block", () => {
    const state = selectRectangle(editor("aaa\nbbb\nccc"), { line: 1, col: 1 }, { line: 3, col: 2 });
    const next = command(state, deleteCharForward);
    expect(next.doc.toString()).toBe("aa\nbb\ncc");
  });

  it("does not pad ordinary end-of-line cursors or a single caret", () => {
    const lines = editor("hello\nhi");
    const ends = lines.update({
      selection: EditorSelection.create([
        EditorSelection.cursor(lines.doc.line(1).to),
        EditorSelection.cursor(lines.doc.line(2).to),
      ]),
    }).state;
    expect(type(ends, "!").doc.toString()).toBe("hello!\nhi!");
    const single = editor("hello");
    const atEnd = single.update({ selection: EditorSelection.cursor(single.doc.length) }).state;
    expect(type(atEnd, "!").doc.toString()).toBe("hello!");
  });

  it("extends a column from the keyboard and undoes the replacement in one step", () => {
    let state = editor("aaa\nbbb\nccc");
    state = press(state, "right");
    state = press(state, "down");
    state = press(state, "down");
    expect(state.selection.ranges.map((range) => state.sliceDoc(range.from, range.to))).toEqual(["a", "b", "c"]);
    state = type(state, "Z");
    expect(state.doc.toString()).toBe("Zaa\nZbb\nZcc");
    state = command(state, undo);
    expect(state.doc.toString()).toBe("aaa\nbbb\nccc");
  });

  it("keeps JavaScript highlighting after a column replacement", () => {
    let state = editor("const a = 1\nconst b = 2", [javascript()]);
    expect(keywordText(state)).toEqual(["const", "const"]);
    state = selectRectangle(state, { line: 1, col: 0 }, { line: 2, col: 5 });
    state = type(state, "let");
    expect(state.doc.toString()).toBe("let a = 1\nlet b = 2");
    expect(keywordText(state)).toEqual(["let", "let"]);
  });
});

function keywordText(state: EditorState) {
  const found: string[] = [];
  const cursor = syntaxTree(state).cursor();
  do {
    if (cursor.name === "const" || cursor.name === "let") found.push(state.sliceDoc(cursor.from, cursor.to));
  } while (cursor.next());
  return found;
}
