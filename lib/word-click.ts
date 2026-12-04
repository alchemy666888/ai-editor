import { EditorSelection, EditorState, type Extension } from "@codemirror/state";
import { EditorView, type MouseSelectionStyle } from "@codemirror/view";
import { clickKind, doubleClickRange, nextClickCount, type TextRange } from "./editing";

const CLICK_MS = 500;
const CLICK_SLOP = 4;

interface ClickTrack {
  time: number;
  x: number;
  y: number;
  count: number;
}

let lastClick: ClickTrack | null = null;

function noteClick(event: MouseEvent): number {
  const now = Date.now();
  const repeated = Boolean(lastClick
    && now - lastClick.time <= CLICK_MS
    && Math.abs(event.clientX - lastClick.x) <= CLICK_SLOP
    && Math.abs(event.clientY - lastClick.y) <= CLICK_SLOP);
  const count = nextClickCount(lastClick?.count ?? null, repeated);
  lastClick = { time: now, x: event.clientX, y: event.clientY, count };
  return count;
}

function extraWordChars(state: EditorState, pos: number): string {
  return state.languageDataAt<string>("wordChars", pos).filter((value) => typeof value === "string").join("");
}

function wordSpan(state: EditorState, pos: number, bias: -1 | 1): TextRange {
  const line = state.doc.lineAt(Math.max(0, Math.min(pos, state.doc.length)));
  const local = doubleClickRange(line.text, pos - line.from, extraWordChars(state, pos), bias);
  return { from: line.from + local.from, to: line.from + local.to };
}

function lineSpan(state: EditorState, pos: number): TextRange {
  const line = state.doc.lineAt(Math.max(0, Math.min(pos, state.doc.length)));
  return { from: line.from, to: line.to < state.doc.length ? line.to + 1 : line.to };
}

function covered(start: TextRange, end: TextRange): ReturnType<typeof EditorSelection.range> {
  if (start.from === end.from && start.to === end.to) {
    return start.from === start.to ? EditorSelection.cursor(start.from) : EditorSelection.undirectionalRange(start.from, start.to);
  }
  const from = Math.min(start.from, end.from);
  const to = Math.max(start.to, end.to);
  return end.from < start.from ? EditorSelection.range(to, from) : EditorSelection.range(from, to);
}

function gesture(
  view: EditorView,
  event: MouseEvent,
  span: (state: EditorState, pos: number, bias: -1 | 1) => TextRange,
): MouseSelectionStyle {
  let origin = view.posAndSideAtCoords({ x: event.clientX, y: event.clientY }, false);
  let startSel = view.state.selection;
  return {
    update(update) {
      if (update.docChanged) {
        origin = { pos: update.changes.mapPos(origin.pos, origin.assoc), assoc: origin.assoc };
        startSel = startSel.map(update.changes);
      }
    },
    get(current, extend, multiple) {
      const head = view.posAndSideAtCoords({ x: current.clientX, y: current.clientY }, false);
      const range = covered(span(view.state, origin.pos, origin.assoc), span(view.state, head.pos, head.assoc));
      if (extend) return startSel.replaceRange(startSel.main.extend(range.from, range.to));
      if (multiple) return startSel.addRange(range);
      return EditorSelection.create([range]);
    },
  };
}

/**
Double-click selects the identifier under the pointer (a word or variable,
including `$` and `_`). Triple-click keeps CodeMirror's line selection.
A mousedown whose `detail` is missing would otherwise select the whole line,
because CodeMirror treats every click count other than 1 or 2 as a triple-click.
*/
export function wordClickSelection(): Extension {
  return EditorView.mouseSelectionStyle.of((view, event) => {
    if (event.button !== 0) return null;
    const count = noteClick(event);
    if (event.altKey) return null;
    const detail = event.detail > 0 ? event.detail : 0;
    const kind = clickKind(detail, count);
    if (kind === "word") return gesture(view, event, wordSpan);
    if (detail > 0) return null;
    if (kind === "line") return gesture(view, event, (state, pos) => lineSpan(state, pos));
    return gesture(view, event, (_state, pos) => ({ from: pos, to: pos }));
  });
}
