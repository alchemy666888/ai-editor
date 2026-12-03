import { describe, expect, it } from "vitest";
import { allMatches, findMatch, replaceAllText } from "../../lib/search";

const base = { query: "alpha", caseSensitive: true, wholeWord: false, regex: false, wrap: false };

describe("search behavior", () => {
  it("matches the pinned forward Find Next ranges and leaves failure to the caller", () => {
    const text = "alpha ALPHA alpha";
    const first = findMatch(text, base, 0, "next");
    const second = findMatch(text, base, first!.to, "next");
    const third = findMatch(text, base, second!.to, "next");
    expect([first, second, third]).toEqual([{ from: 0, to: 5 }, { from: 12, to: 17 }, null]);
    expect(findMatch(text, { ...base, wrap: true }, second!.to, "next")).toEqual({ from: 0, to: 5 });
  });

  it("supports whole words and rejects invalid regex", () => {
    expect(allMatches("cat scatter cat", { ...base, query: "cat", wholeWord: true })).toEqual([{ from: 0, to: 3 }, { from: 12, to: 15 }]);
    expect(() => allMatches("text", { ...base, query: "(", regex: true })).toThrow();
  });

  it("progresses through zero-length matches and replaces them without hanging", () => {
    const options = { ...base, query: "(?=a)", regex: true };
    expect(allMatches("aa", options)).toEqual([{ from: 0, to: 0 }, { from: 1, to: 1 }]);
    expect(replaceAllText("aa", options, "_")).toEqual({ value: "_a_a", count: 2 });
  });
});
