export interface SearchOptions {
  query: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  regex: boolean;
  wrap: boolean;
}

export interface MatchRange { from: number; to: number }

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function compileSearch(options: SearchOptions): RegExp {
  if (!options.query && !options.regex) throw new Error("Enter text to find.");
  let source = options.regex ? options.query : escapeRegex(options.query);
  if (options.wholeWord) source = `\\b(?:${source})\\b`;
  return new RegExp(source, `gu${options.caseSensitive ? "" : "i"}`);
}

export function allMatches(text: string, options: SearchOptions): MatchRange[] {
  const expression = compileSearch(options);
  const matches: MatchRange[] = [];
  let match: RegExpExecArray | null;
  while ((match = expression.exec(text))) {
    matches.push({ from: match.index, to: match.index + match[0].length });
    if (match[0].length === 0) expression.lastIndex = advanceCodePoint(text, expression.lastIndex);
  }
  return matches;
}

function advanceCodePoint(text: string, index: number) {
  if (index >= text.length) return index + 1;
  const point = text.codePointAt(index);
  return index + (point && point > 0xffff ? 2 : 1);
}

export function findMatch(text: string, options: SearchOptions, position: number, direction: "next" | "previous"): MatchRange | null {
  const matches = allMatches(text, options);
  if (!matches.length) return null;
  if (direction === "next") {
    return matches.find((match) => match.from >= position) ?? (options.wrap ? matches[0] : null);
  }
  return [...matches].reverse().find((match) => match.to <= position) ?? (options.wrap ? matches[matches.length - 1] : null);
}

export function replacementFor(matchText: string, options: SearchOptions, replacement: string): string {
  if (!options.regex) return replacement;
  const exact = compileSearch({ ...options, wholeWord: false });
  return matchText.replace(exact, replacement);
}

export function replaceAllText(text: string, options: SearchOptions, replacement: string) {
  const expression = compileSearch(options);
  const count = allMatches(text, options).length;
  const value = options.regex
    ? text.replace(expression, replacement)
    : text.replace(expression, () => replacement);
  return { value, count };
}
