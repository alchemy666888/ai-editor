import { describe, expect, it } from "vitest";
import { documentLocation, formatJson, jsonFailureSummary, jsonSlice, locateJsonError, validateJson } from "../../lib/json";

describe("JSON validate and format", () => {
  it("pretty-prints objects and keeps a trailing newline and key order", () => {
    expect(formatJson('{"b":1,"a":2}')).toEqual({
      ok: true,
      text: '{\n  "b": 1,\n  "a": 2\n}',
      changed: true,
    });
    const pretty = '{\n  "b": 1,\n  "a": 2\n}\n';
    expect(formatJson(pretty)).toEqual({ ok: true, text: pretty, changed: false });
    expect(formatJson('{"a":1}\n')).toEqual({
      ok: true,
      text: '{\n  "a": 1\n}\n',
      changed: true,
    });
    expect(validateJson(pretty)).toEqual({ ok: true });
  });

  it("uses the selection when one exists and the whole buffer otherwise", () => {
    expect(jsonSlice('note {"a":1} end', { from: 5, to: 12 })).toEqual({
      text: '{"a":1}',
      from: 5,
      to: 12,
      scope: "selection",
    });
    expect(jsonSlice("abcdef", { from: 3, to: 3 })).toEqual({
      text: "abcdef",
      from: 0,
      to: 6,
      scope: "document",
    });
  });

  it("reports the parser position as a line and column", () => {
    const failure = validateJson("{\n  \"a\": 1,\n}");
    expect(failure.ok).toBe(false);
    if (failure.ok) return;
    expect(failure.message).toBe("Expected double-quoted property name in JSON");
    expect(failure.location).toEqual({ index: 12, line: 3, column: 1 });
    expect(jsonFailureSummary(failure, "document")).toBe(
      "Invalid JSON at line 3, column 1: Expected double-quoted property name in JSON",
    );
    expect(formatJson("{\n  \"a\": 1,\n}")).toEqual(failure);
  });

  it("keeps a clear parser message when no position is provided", () => {
    const failure = validateJson("[1,2,]");
    expect(failure.ok).toBe(false);
    if (failure.ok) return;
    expect(failure.location).toBeUndefined();
    expect(failure.message).toContain("Unexpected token");
    expect(jsonFailureSummary(failure, "selection")).toBe(`Invalid JSON in the selection: ${failure.message}`);
    expect(formatJson("")).toMatchObject({ ok: false, message: "Unexpected end of JSON input" });
  });

  it("pretty-prints without rewriting number literals", () => {
    const raw = '{"id":9007199254740993,"amount":1e400,"n":-0,"d":1.0,"e":1E+2}';
    const formatted = formatJson(raw);
    expect(formatted).toEqual({
      ok: true,
      text: '{\n  "id": 9007199254740993,\n  "amount": 1e400,\n  "n": -0,\n  "d": 1.0,\n  "e": 1E+2\n}',
      changed: true,
    });
    expect(formatJson('{"a":1,"a":2}')).toMatchObject({
      ok: true,
      text: '{\n  "a": 1,\n  "a": 2\n}',
    });
    expect(formatJson('"a\\/b \\u0041"')).toEqual({ ok: true, text: '"a\\/b \\u0041"', changed: false });
    const nested = '[1,{"a":true,"":[]}]';
    const printed = formatJson(nested);
    expect(printed.ok).toBe(true);
    if (!printed.ok) return;
    expect(printed.text).toBe(JSON.stringify(JSON.parse(nested), null, 2));
    expect(JSON.parse(printed.text)).toEqual(JSON.parse(nested));
  });

  it("derives a line and column from a position-only parser message", () => {
    expect(locateJsonError("{\n}", "Bad token at position 2")).toEqual({ index: 2, line: 2, column: 1 });
    expect(documentLocation("xx{\n}", 2, { index: 2, line: 2, column: 1 })).toEqual({ index: 4, line: 2, column: 1 });
  });
});
