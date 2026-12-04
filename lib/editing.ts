import { allMatches } from "./search";

export interface TextRange {
  from: number;
  to: number;
}

const WORD = /[\p{L}\p{N}_]/u;
const IDENTIFIER = /[\p{L}\p{N}_$]/u;

export function wordAt(text: string, index: number): TextRange | null {
  if (!text.length) return null;
  let cursor = Math.max(0, Math.min(index, text.length));
  const isWord = (position: number) => position >= 0 && position < text.length && WORD.test(text[position] ?? "");
  if (!isWord(cursor) && isWord(cursor - 1)) cursor -= 1;
  if (!isWord(cursor)) return null;
  let from = cursor;
  let to = cursor + 1;
  while (isWord(from - 1)) from -= 1;
  while (isWord(to)) to += 1;
  return { from, to };
}

function isIdentifierChar(char: string, extraChars = ""): boolean {
  return extraChars.includes(char) || IDENTIFIER.test(char);
}

const graphemes = typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
  ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
  : null;
const COMBINING_MARK = /\p{M}/u;

interface Grapheme {
  start: number;
  end: number;
  kind: "id" | "space" | "other" | "break";
}

/**
Range a double-click should cover inside one line. Identifier characters
are letters, numbers, `_`, `$`, and any extra characters the language
treats as part of a word. Expansion walks grapheme clusters, so a
non-BMP letter and the combining marks attached to a letter stay inside
the word. A click on the right half of a character uses `bias` -1 so the
character under the pointer is included. The range never crosses onto
another line.
*/
export function doubleClickRange(text: string, index: number, extraChars = "", bias: -1 | 1 = 1): TextRange {
  if (!text.length) return { from: 0, to: 0 };
  const parts = graphemeUnits(text, extraChars);
  if (!parts.length) return { from: 0, to: 0 };
  let cursor = Math.max(0, Math.min(index, text.length));
  if (cursor === text.length) bias = -1;
  else if (cursor === 0) bias = 1;
  let unit = parts.findIndex((part) => cursor >= part.start && cursor < part.end);
  if (unit < 0) unit = parts.length - 1;
  const atBoundary = parts[unit]?.start === cursor;
  if (bias < 0 && atBoundary && unit > 0) unit -= 1;
  const current = parts[unit];
  if (!current || current.kind === "break") return { from: current?.start ?? 0, to: current?.start ?? 0 };
  let from = unit;
  let to = unit + 1;
  while (from > 0 && parts[from - 1]?.kind === current.kind) from -= 1;
  while (to < parts.length && parts[to]?.kind === current.kind) to += 1;
  const start = parts[from];
  const end = parts[to - 1];
  if (!start || !end) return { from: current.start, to: current.end };
  return { from: start.start, to: end.end };
}

function graphemeUnits(text: string, extraChars: string): Grapheme[] {
  if (graphemes) {
    const units: Grapheme[] = [];
    for (const part of graphemes.segment(text)) {
      const base = part.segment.codePointAt(0);
      units.push({
        start: part.index,
        end: part.index + part.segment.length,
        kind: tokenKind(base == null ? "" : String.fromCodePoint(base), extraChars),
      });
    }
    return units;
  }
  const units: Grapheme[] = [];
  for (let index = 0; index < text.length;) {
    const base = text.codePointAt(index) ?? 0;
    let end = index + codePointWidth(base);
    while (end < text.length) {
      const next = text.codePointAt(end) ?? 0;
      if (!isMarkOrSelector(next)) break;
      end += codePointWidth(next);
    }
    units.push({ start: index, end, kind: tokenKind(String.fromCodePoint(base), extraChars) });
    index = end;
  }
  return units;
}

function codePointWidth(code: number) {
  return code > 0xffff ? 2 : 1;
}

function isMarkOrSelector(code: number) {
  return COMBINING_MARK.test(String.fromCodePoint(code)) || (code >= 0xfe00 && code <= 0xfe0f) || (code >= 0xe0100 && code <= 0xe01ef);
}

function tokenKind(char: string, extraChars: string): "id" | "space" | "other" | "break" {
  if (!char || char === "\n" || char === "\r") return "break";
  if (isIdentifierChar(char, extraChars)) return "id";
  if (/\s/u.test(char)) return "space";
  return "other";
}

/**
Classify a mousedown. `detail` is the browser click count. Zero means the
browser did not report one: CodeMirror treats every count other than 1 or 2
as a triple-click and selects the line, so a zero detail must not do that.
*/
export function clickKind(detail: number, count: number): "single" | "word" | "line" {
  if (detail === 2 || (detail < 1 && count === 2)) return "word";
  if (detail >= 3 || (detail < 1 && count >= 3)) return "line";
  return "single";
}

export function nextClickCount(previous: number | null, repeated: boolean): number {
  if (!repeated || previous == null) return 1;
  return previous >= 3 ? 1 : previous + 1;
}

export function nextOccurrences(text: string, ranges: TextRange[]): TextRange[] | null {
  if (!ranges.length) return null;
  const primary = ranges[ranges.length - 1];
  if (!primary) return null;
  if (primary.from === primary.to) {
    const word = wordAt(text, primary.from);
    return word ? ranges.slice(0, -1).concat(word) : null;
  }
  const needle = text.slice(primary.from, primary.to);
  if (!needle) return null;
  const matches = allMatches(text, { query: needle, caseSensitive: true, wholeWord: false, regex: false, wrap: true });
  const used = new Set(ranges.map((range) => `${range.from}:${range.to}`));
  const origin = Math.max(...ranges.map((range) => range.to));
  const next = matches.find((match) => match.from >= origin && !used.has(`${match.from}:${match.to}`))
    ?? matches.find((match) => !used.has(`${match.from}:${match.to}`));
  return next ? [...ranges, next] : null;
}

export function allOccurrences(text: string, range: TextRange): TextRange[] | null {
  const seed = range.from === range.to ? wordAt(text, range.from) : range;
  if (!seed || seed.from === seed.to) return null;
  const needle = text.slice(seed.from, seed.to);
  if (!needle) return null;
  const matches = allMatches(text, { query: needle, caseSensitive: true, wholeWord: false, regex: false, wrap: false });
  return matches.length ? matches : null;
}
