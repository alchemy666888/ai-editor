import { countColumn, EditorSelection, EditorState, findColumn, Prec, SelectionRange, StateEffect, StateField, Transaction, type Extension, type TransactionSpec } from "@codemirror/state";
import { crosshairCursor, drawSelection, EditorView, keymap, rectangularSelection } from "@codemirror/view";

export interface ColumnPoint {
  line: number;
  col: number;
}

interface ColumnGesture {
  anchorLine: number;
  anchorCol: number;
  headLine: number;
  headCol: number;
}

const setColumnGesture = StateEffect.define<ColumnGesture>();

const columnGesture = StateField.define<ColumnGesture | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setColumnGesture)) return effect.value;
    }
    if (tr.docChanged || tr.selection) return null;
    return value;
  },
});

/**
Build one selection range per line for the rectangle between two
column points. A line that ends before the rectangle's left edge
gets a cursor at the end of the line.
*/
export function rectangleRanges(state: EditorState, anchor: ColumnPoint, head: ColumnPoint): SelectionRange[] {
  const startLine = Math.min(anchor.line, head.line);
  const endLine = Math.max(anchor.line, head.line);
  const startCol = Math.min(anchor.col, head.col);
  const endCol = Math.max(anchor.col, head.col);
  const ranges: SelectionRange[] = [];
  for (let lineNumber = startLine; lineNumber <= endLine; lineNumber++) {
    const line = state.doc.line(lineNumber);
    const start = findColumn(line.text, startCol, state.tabSize, true);
    if (start < 0) {
      ranges.push(EditorSelection.cursor(line.to));
      continue;
    }
    const end = findColumn(line.text, endCol, state.tabSize);
    ranges.push(EditorSelection.range(line.from + start, line.from + end));
  }
  return ranges;
}

interface LineRange {
  line: number;
  fromCol: number;
  toCol: number;
  virtual: boolean;
  clamped: boolean;
}

function blockColumns(state: EditorState): { startCol: number; endCol: number } | null {
  const gesture = state.field(columnGesture, false);
  if (gesture) {
    return {
      startCol: Math.min(gesture.anchorCol, gesture.headCol),
      endCol: Math.max(gesture.anchorCol, gesture.headCol),
    };
  }
  const ranges = state.selection.ranges;
  if (ranges.length < 2) return null;
  const tab = state.tabSize;
  const infos: LineRange[] = [];
  for (const range of ranges) {
    const line = state.doc.lineAt(range.from);
    if (range.to > line.to) return null;
    const fromCol = countColumn(line.text, tab, range.from - line.from);
    const toCol = countColumn(line.text, tab, range.to - line.from);
    infos.push({
      line: line.number,
      fromCol,
      toCol,
      virtual: range.empty && range.from === line.to,
      clamped: range.to === line.to,
    });
  }
  const lines = infos.map((info) => info.line).sort((left, right) => left - right);
  for (let index = 1; index < lines.length; index++) {
    if (lines[index] !== lines[index - 1] + 1) return null;
  }
  const concrete = infos.filter((info) => !info.virtual);
  if (!concrete.length) return null;
  const startCol = concrete[0].fromCol;
  if (concrete.some((info) => info.fromCol !== startCol)) return null;
  const endCol = Math.max(...concrete.map((info) => info.toCol));
  if (concrete.some((info) => info.toCol !== endCol && !(info.clamped && info.toCol < endCol))) return null;
  if (infos.some((info) => info.virtual && info.fromCol > startCol)) return null;
  return { startCol, endCol };
}

function columnTransaction(tr: Transaction): Transaction | TransactionSpec {
  if (!tr.docChanged) return tr;
  const block = blockColumns(tr.startState);
  if (!block) return tr;
  if (tr.isUserEvent("input")) return padColumnInsert(tr, block.startCol);
  if (tr.isUserEvent("delete")) return deleteOnlySelectedBlock(tr);
  return tr;
}

function padColumnInsert(tr: Transaction, startCol: number): Transaction | TransactionSpec {
  const pieces: string[] = [];
  let count = 0;
  let uniform = true;
  tr.changes.iterChanges((_from, _to, _fromB, _toB, inserted) => {
    count += 1;
    const text = inserted.toString();
    if (text.includes("\n")) uniform = false;
    pieces.push(text);
  });
  if (!uniform || count !== tr.startState.selection.ranges.length || new Set(pieces).size !== 1) return tr;
  const tab = tr.startState.tabSize;
  let padded = false;
  const specs: { from: number; to: number; insert: string }[] = [];
  tr.changes.iterChanges((from, to, _fromB, _toB, inserted) => {
    const line = tr.startState.doc.lineAt(from);
    const fromCol = countColumn(line.text, tab, from - line.from);
    let text = inserted.toString();
    if (from === to && from === line.to && fromCol < startCol) {
      text = `${" ".repeat(startCol - fromCol)}${text}`;
      padded = true;
    }
    specs.push({ from, to, insert: text });
  });
  if (!padded) return tr;
  const changes = tr.startState.changes(specs);
  const ranges = tr.startState.selection.ranges.map((range) => EditorSelection.cursor(changes.mapPos(range.to, 1)));
  return {
    changes,
    selection: EditorSelection.create(ranges, tr.startState.selection.mainIndex),
    userEvent: tr.annotation(Transaction.userEvent),
    scrollIntoView: tr.scrollIntoView,
    filter: false,
  };
}

function deleteOnlySelectedBlock(tr: Transaction): Transaction | TransactionSpec {
  const ranges = tr.startState.selection.ranges;
  const hasText = ranges.some((range) => !range.empty);
  const hasVirtual = ranges.some((range) => range.empty);
  if (!hasText || !hasVirtual) return tr;
  const changes = tr.startState.changes(ranges.filter((range) => !range.empty).map((range) => ({ from: range.from, to: range.to })));
  const selection = EditorSelection.create(
    ranges.map((range) => EditorSelection.cursor(changes.mapPos(range.from, -1))),
    tr.startState.selection.mainIndex,
  );
  return {
    changes,
    selection,
    userEvent: tr.annotation(Transaction.userEvent),
    scrollIntoView: tr.scrollIntoView,
    filter: false,
  };
}

function pointAt(state: EditorState, pos: number): ColumnPoint {
  const line = state.doc.lineAt(pos);
  return { line: line.number, col: countColumn(line.text, state.tabSize, pos - line.from) };
}

export type ColumnDirection = "left" | "right" | "up" | "down";

export function extendColumnSelection(direction: ColumnDirection) {
  return (view: EditorView) => {
    const state = view.state;
    const current = state.field(columnGesture, false);
    const originPoint = pointAt(state, state.selection.main.head);
    const anchorLine = current?.anchorLine ?? originPoint.line;
    const anchorCol = current?.anchorCol ?? originPoint.col;
    let headLine = current?.headLine ?? anchorLine;
    let headCol = current?.headCol ?? anchorCol;
    if (direction === "left") headCol = Math.max(0, headCol - 1);
    if (direction === "right") headCol += 1;
    if (direction === "up") headLine = Math.max(1, headLine - 1);
    if (direction === "down") headLine = Math.min(state.doc.lines, headLine + 1);
    if (current && headLine === current.headLine && headCol === current.headCol) return true;
    const gesture = { anchorLine, anchorCol, headLine, headCol };
    const ranges = rectangleRanges(state, { line: gesture.anchorLine, col: gesture.anchorCol }, { line: headLine, col: headCol });
    if (!ranges.length) return true;
    const main = Math.max(0, ranges.findIndex((range) => state.doc.lineAt(range.head).number === headLine));
    view.dispatch({
      selection: EditorSelection.create(ranges, main),
      effects: setColumnGesture.of(gesture),
      userEvent: "select",
      scrollIntoView: true,
    });
    return true;
  };
}

/**
Rectangular selection for the current CodeMirror document.
Alt/Option drag uses CodeMirror's column gesture. Shift+Alt+arrows
extend the same block from the keyboard. Typing replaces every line
in the block, and Backspace/Delete remove the selected rectangle.
*/
export function columnEditing(): Extension {
  return [
    EditorState.allowMultipleSelections.of(true),
    columnGesture,
    EditorState.transactionFilter.of(columnTransaction),
    rectangularSelection(),
    crosshairCursor(),
    drawSelection(),
    Prec.high(keymap.of([
      { key: "Shift-Alt-ArrowLeft", run: extendColumnSelection("left"), preventDefault: true },
      { key: "Shift-Alt-ArrowRight", run: extendColumnSelection("right"), preventDefault: true },
      { key: "Shift-Alt-ArrowUp", run: extendColumnSelection("up"), preventDefault: true },
      { key: "Shift-Alt-ArrowDown", run: extendColumnSelection("down"), preventDefault: true },
    ])),
  ];
}

export function selectedCharacterCount(state: EditorState) {
  return state.selection.ranges.reduce((sum, range) => sum + range.to - range.from, 0);
}
