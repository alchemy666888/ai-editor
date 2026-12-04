import { allMatches } from "./search";

export interface TextRange {
  from: number;
  to: number;
}

const WORD = /[\p{L}\p{N}_]/u;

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
