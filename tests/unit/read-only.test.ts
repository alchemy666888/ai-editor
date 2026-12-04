import { deleteCharBackward, history, redo, undo } from "@codemirror/commands";
import { Compartment, EditorSelection, EditorState, Transaction, type Extension, type TransactionSpec } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { describe, expect, it } from "vitest";
import { columnEditing, rectangleRanges } from "../../lib/column";
import { readOnlyExtensions, readOnlyFromStorage, readOnlyStorageValue } from "../../lib/read-only";

function dispatch(state: EditorState, input: Transaction | TransactionSpec) {
  return input instanceof Transaction ? input.state : state.update(input).state;
}

function tryCommand(state: EditorState, run: (view: EditorView) => boolean) {
  let current = state;
  const view = {
    get state() { return current; },
    dispatch(input: Transaction | TransactionSpec) { current = dispatch(current, input); },
  };
  return { applied: run(view as EditorView), state: current };
}

function type(state: EditorState, text: string) {
  return state.update({ ...state.replaceSelection(text), userEvent: "input.type" }).state;
}

function editor(doc: string, readOnly: boolean, extra: Extension[] = []) {
  return EditorState.create({
    doc,
    extensions: [history(), columnEditing(), readOnlyExtensions(readOnly), ...extra],
  });
}

describe("read-only storage", () => {
  it("treats only the on value as enabled", () => {
    expect(readOnlyFromStorage("on")).toBe(true);
    expect(readOnlyFromStorage("off")).toBe(false);
    expect(readOnlyFromStorage(null)).toBe(false);
    expect(readOnlyStorageValue(true)).toBe("on");
    expect(readOnlyStorageValue(false)).toBe("off");
  });
});

describe("read-only documents", () => {
  it("blocks typing, paste, delete, raw edits, and column edits", () => {
    const plain = editor("alpha", true);
    expect(plain.readOnly).toBe(true);
    expect(type(plain, "!").doc.toString()).toBe("alpha");
    expect(plain.update({ changes: { from: 0, to: 0, insert: "paste" }, userEvent: "input.paste" }).state.doc.toString()).toBe("alpha");
    expect(plain.update({ changes: { from: 0, to: 5 }, userEvent: "delete.selection" }).state.doc.toString()).toBe("alpha");
    expect(plain.update({ changes: { from: 0, to: 5, insert: "{\n  \"a\": 1\n}" } }).state.doc.toString()).toBe("alpha");

    const block = editor("abcd\na\nabcd", true).update({
      selection: EditorSelection.create(rectangleRanges(editor("abcd\na\nabcd", true), { line: 1, col: 2 }, { line: 3, col: 4 })),
    }).state;
    expect(type(block, "X").doc.toString()).toBe("abcd\na\nabcd");
    const deleted = tryCommand(block, deleteCharBackward);
    expect(deleted.applied).toBe(false);
    expect(deleted.state.doc.toString()).toBe("abcd\na\nabcd");
  });

  it("still allows selection changes", () => {
    const state = editor("alpha", true);
    const next = state.update({ selection: { anchor: 1, head: 4 } }).state;
    expect(next.doc.toString()).toBe("alpha");
    expect(next.selection.main.from).toBe(1);
    expect(next.selection.main.to).toBe(4);
  });

  it("blocks undo and redo, which dispatch with filters disabled", () => {
    const compartment = new Compartment();
    let state = EditorState.create({
      doc: "alpha",
      extensions: [history(), columnEditing(), compartment.of(readOnlyExtensions(false))],
    });
    state = type(state, "!");
    expect(state.doc.toString()).toBe("!alpha");
    state = state.update({ effects: compartment.reconfigure(readOnlyExtensions(true)) }).state;
    expect(state.readOnly).toBe(true);
    const undone = tryCommand(state, undo);
    expect(undone.applied).toBe(false);
    expect(undone.state.doc.toString()).toBe("!alpha");
    const redone = tryCommand(state, redo);
    expect(redone.applied).toBe(false);
    expect(redone.state.doc.toString()).toBe("!alpha");
  });

  it("edits again after the mode is turned off", () => {
    const compartment = new Compartment();
    let state = EditorState.create({
      doc: "alpha",
      extensions: [history(), compartment.of(readOnlyExtensions(true))],
    });
    expect(type(state, "!").doc.toString()).toBe("alpha");
    state = state.update({ effects: compartment.reconfigure(readOnlyExtensions(false)) }).state;
    expect(state.readOnly).toBe(false);
    expect(type(state, "!").doc.toString()).toBe("!alpha");
  });
});
