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
  try {
    const formatted = JSON.stringify(JSON.parse(text), null, JSON_INDENT);
    const next = text.endsWith("\n") ? `${formatted}\n` : formatted;
    return { ok: true, text: next, changed: next !== text };
  } catch (error) {
    return jsonFailure(text, error);
  }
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

function jsonFailure(text: string, error: unknown): JsonFailure {
  const raw = error instanceof Error ? error.message : String(error);
  const location = locateJsonError(text, raw);
  const message = raw.replace(/\s+at position \d+(?:\s*\(line \d+ column \d+\))?/i, "").trim() || raw;
  return location ? { ok: false, message, location } : { ok: false, message };
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(value, max));
}
