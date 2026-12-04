export const JSON_INDENT = 2;

export interface JsonLocation {
  index: number;
  line: number;
  column: number;
}

export interface JsonFailure {
  ok: false;
  message: string;
  location?: JsonLocation;
}

export type JsonScope = "document" | "selection";

export interface JsonSlice {
  text: string;
  from: number;
  to: number;
  scope: JsonScope;
}

const POSITION = /at position (\d+)(?:\s*\(line (\d+) column (\d+)\))?/i;

export function jsonSlice(text: string, selection: { from: number; to: number }): JsonSlice {
  const from = clamp(selection.from, 0, text.length);
  const to = clamp(selection.to, from, text.length);
  if (from !== to) return { text: text.slice(from, to), from, to, scope: "selection" };
  return { text, from: 0, to: text.length, scope: "document" };
}

export function validateJson(text: string): { ok: true } | JsonFailure {
  try {
    JSON.parse(text);
    return { ok: true };
  } catch (error) {
    return jsonFailure(text, error);
  }
}

export function formatJson(text: string): { ok: true; text: string; changed: boolean } | JsonFailure {
  const valid = validateJson(text);
  if (!valid.ok) return valid;
  const printed = printPreservingTokens(text);
  if (!printed.ok) return printed;
  const next = text.endsWith("\n") ? `${printed.text}\n` : printed.text;
  return { ok: true, text: next, changed: next !== text };
}

export function jsonFailureSummary(failure: JsonFailure, scope: JsonScope, location: JsonLocation | undefined = failure.location): string {
  const place = scope === "selection" ? " in the selection" : "";
  const where = location ? ` at line ${location.line}, column ${location.column}` : "";
  return `Invalid JSON${place}${where}: ${failure.message}`;
}

export function locateJsonError(text: string, detail: string): JsonLocation | undefined {
  const match = detail.match(POSITION);
  if (!match?.[1]) return undefined;
  const index = Number(match[1]);
  if (!Number.isInteger(index) || index < 0) return undefined;
  const line = match[2] ? Number(match[2]) : undefined;
  const column = match[3] ? Number(match[3]) : undefined;
  if (line !== undefined && column !== undefined && Number.isInteger(line) && Number.isInteger(column) && line >= 1 && column >= 1) {
    return { index, line, column };
  }
  return { index, ...offsetToLineColumn(text, index) };
}

export function offsetToLineColumn(text: string, index: number): { line: number; column: number } {
  const clamped = clamp(index, 0, text.length);
  let line = 1;
  let lineStart = 0;
  for (let cursor = 0; cursor < clamped; cursor += 1) {
    if (text[cursor] === "\n") {
      line += 1;
      lineStart = cursor + 1;
    }
  }
  return { line, column: clamped - lineStart + 1 };
}

export function documentLocation(text: string, sliceFrom: number, location: JsonLocation): JsonLocation {
  const index = clamp(sliceFrom + location.index, 0, text.length);
  return { index, ...offsetToLineColumn(text, index) };
}

const MAX_JSON_DEPTH = 512;

interface JsonCursor {
  text: string;
  at: number;
}

class JsonScanError extends Error {
  index: number;

  constructor(index: number, message: string) {
    super(message);
    this.index = index;
  }
}

function printPreservingTokens(text: string): { ok: true; text: string } | JsonFailure {
  try {
    const cursor: JsonCursor = { text, at: 0 };
    const printed = printValue(cursor, 0);
    skipWhitespace(cursor);
    if (cursor.at < text.length) fail(cursor, "Unexpected trailing content");
    return { ok: true, text: printed };
  } catch (error) {
    if (!(error instanceof JsonScanError)) throw error;
    const index = clamp(error.index, 0, text.length);
    return { ok: false, message: error.message, location: { index, ...offsetToLineColumn(text, index) } };
  }
}

function printValue(cursor: JsonCursor, depth: number): string {
  if (depth > MAX_JSON_DEPTH) fail(cursor, "JSON nesting is too deep to format");
  skipWhitespace(cursor);
  const ch = cursor.text[cursor.at];
  if (ch === undefined) fail(cursor, "Unexpected end of JSON input");
  if (ch === "{") return printObject(cursor, depth);
  if (ch === "[") return printArray(cursor, depth);
  if (ch === "\"") return scanString(cursor);
  if (ch === "t" || ch === "f" || ch === "n") return scanLiteral(cursor);
  if (ch === "-" || isDigit(ch)) return scanNumber(cursor);
  fail(cursor, `Unexpected token '${ch}'`);
}

function printObject(cursor: JsonCursor, depth: number): string {
  cursor.at += 1;
  skipWhitespace(cursor);
  if (cursor.text[cursor.at] === "}") {
    cursor.at += 1;
    return "{}";
  }
  const members: string[] = [];
  const pad = " ".repeat(JSON_INDENT * (depth + 1));
  const close = " ".repeat(JSON_INDENT * depth);
  while (cursor.at < cursor.text.length) {
    skipWhitespace(cursor);
    if (cursor.text[cursor.at] !== "\"") fail(cursor, "Expected double-quoted property name");
    const key = scanString(cursor);
    skipWhitespace(cursor);
    if (cursor.text[cursor.at] !== ":") fail(cursor, "Expected ':' after property name");
    cursor.at += 1;
    members.push(`${pad}${key}: ${printValue(cursor, depth + 1)}`);
    skipWhitespace(cursor);
    const separator = cursor.text[cursor.at];
    if (separator === ",") {
      cursor.at += 1;
      continue;
    }
    if (separator === "}") {
      cursor.at += 1;
      return `{\n${members.join(",\n")}\n${close}}`;
    }
    fail(cursor, "Expected ',' or '}' after property value");
  }
  fail(cursor, "Unexpected end of JSON input");
}

function printArray(cursor: JsonCursor, depth: number): string {
  cursor.at += 1;
  skipWhitespace(cursor);
  if (cursor.text[cursor.at] === "]") {
    cursor.at += 1;
    return "[]";
  }
  const items: string[] = [];
  const pad = " ".repeat(JSON_INDENT * (depth + 1));
  const close = " ".repeat(JSON_INDENT * depth);
  while (cursor.at < cursor.text.length) {
    items.push(`${pad}${printValue(cursor, depth + 1)}`);
    skipWhitespace(cursor);
    const separator = cursor.text[cursor.at];
    if (separator === ",") {
      cursor.at += 1;
      continue;
    }
    if (separator === "]") {
      cursor.at += 1;
      return `[\n${items.join(",\n")}\n${close}]`;
    }
    fail(cursor, "Expected ',' or ']' after array element");
  }
  fail(cursor, "Unexpected end of JSON input");
}

function scanString(cursor: JsonCursor): string {
  const start = cursor.at;
  const text = cursor.text;
  let at = start + 1;
  while (at < text.length) {
    const ch = text[at] ?? "";
    if (ch === "\"") {
      cursor.at = at + 1;
      return text.slice(start, at + 1);
    }
    if (ch === "\\") {
      const next = text[at + 1];
      if (next === "u") {
        if (!/^[0-9a-fA-F]{4}$/.test(text.slice(at + 2, at + 6))) {
          cursor.at = at;
          fail(cursor, "Invalid Unicode escape in string");
        }
        at += 6;
        continue;
      }
      if (next === "\"" || next === "\\" || next === "/" || next === "b" || next === "f" || next === "n" || next === "r" || next === "t") {
        at += 2;
        continue;
      }
      cursor.at = at;
      fail(cursor, "Invalid escape in string");
    }
    if (ch.charCodeAt(0) < 0x20) {
      cursor.at = at;
      fail(cursor, "Unescaped control character in string");
    }
    at += 1;
  }
  cursor.at = start;
  fail(cursor, "Unterminated string");
}

function scanLiteral(cursor: JsonCursor): string {
  const rest = cursor.text.slice(cursor.at, cursor.at + 5);
  const word = rest.startsWith("false") ? "false" : rest.startsWith("true") ? "true" : rest.startsWith("null") ? "null" : "";
  if (!word) fail(cursor, "Unexpected token");
  const after = cursor.text[cursor.at + word.length];
  if (after !== undefined && /[0-9A-Za-z_]/.test(after)) fail(cursor, "Unexpected token");
  cursor.at += word.length;
  return word;
}

function scanNumber(cursor: JsonCursor): string {
  const text = cursor.text;
  const start = cursor.at;
  let at = start;
  if (text[at] === "-") at += 1;
  if (text[at] === "0") at += 1;
  else if (isDigit(text[at])) while (isDigit(text[at])) at += 1;
  else {
    cursor.at = start;
    fail(cursor, "Invalid number");
  }
  if (text[at] === ".") {
    at += 1;
    if (!isDigit(text[at])) {
      cursor.at = start;
      fail(cursor, "Invalid number");
    }
    while (isDigit(text[at])) at += 1;
  }
  if (text[at] === "e" || text[at] === "E") {
    at += 1;
    if (text[at] === "+" || text[at] === "-") at += 1;
    if (!isDigit(text[at])) {
      cursor.at = start;
      fail(cursor, "Invalid number");
    }
    while (isDigit(text[at])) at += 1;
  }
  cursor.at = at;
  return text.slice(start, at);
}

function skipWhitespace(cursor: JsonCursor) {
  const text = cursor.text;
  let at = cursor.at;
  while (at < text.length) {
    const ch = text[at];
    if (ch !== " " && ch !== "\n" && ch !== "\r" && ch !== "\t") break;
    at += 1;
  }
  cursor.at = at;
}

function fail(cursor: JsonCursor, message: string): never {
  throw new JsonScanError(cursor.at, message);
}

function isDigit(ch: string | undefined): ch is string {
  return ch !== undefined && ch >= "0" && ch <= "9";
}

function jsonFailure(text: string, error: unknown): JsonFailure {
  const raw = error instanceof Error ? error.message : String(error);
  const location = locateJsonError(text, raw);
  const message = raw.replace(/\s+at position \d+(?:\s*\(line \d+ column \d+\))?/i, "").trim() || raw;
  return location ? { ok: false, message, location } : { ok: false, message };
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(value, max));
}
