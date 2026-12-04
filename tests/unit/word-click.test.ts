import { describe, expect, it } from "vitest";
import { clickKind, doubleClickRange, nextClickCount } from "../../lib/editing";

const LINE = "const user_name = $value;";

describe("double-click identifier ranges", () => {
  it("selects the variable under the cursor instead of the line", () => {
    const index = LINE.indexOf("user_name") + 3;
    const range = doubleClickRange(LINE, index);
    expect(LINE.slice(range.from, range.to)).toBe("user_name");
    expect(range.to - range.from).toBeLessThan(LINE.length);
  });

  it("includes $ and _ in code identifiers and keeps punctuation separate", () => {
    expect(LINE.slice(...Object.values(doubleClickRange(LINE, LINE.indexOf("$"))))).toBe("$value");
    expect(LINE.slice(...Object.values(doubleClickRange(LINE, LINE.indexOf("value") + 1)))).toBe("$value");
    const dotted = "foo.bar";
    expect(dotted.slice(...Object.values(doubleClickRange(dotted, 1)))).toBe("foo");
    expect(dotted.slice(...Object.values(doubleClickRange(dotted, dotted.indexOf("."))))).toBe(".");
    expect(doubleClickRange("===", 1)).toEqual({ from: 0, to: 3 });
  });

  it("keeps non-BMP letters and combining marks inside the word", () => {
    const desert = "a\u{10400}b";
    expect(doubleClickRange(desert, 0)).toEqual({ from: 0, to: desert.length });
    expect(doubleClickRange(desert, 2)).toEqual({ from: 0, to: desert.length });
    const surrounded = `x ${desert} y`;
    const atLetter = surrounded.indexOf("a");
    expect(surrounded.slice(...Object.values(doubleClickRange(surrounded, atLetter)))).toBe(desert);
    expect(surrounded.slice(...Object.values(doubleClickRange(surrounded, atLetter + 2)))).toBe(desert);
    const accented = "cafe\u0301";
    expect(doubleClickRange(accented, accented.length - 1)).toEqual({ from: 0, to: accented.length });
    const line = `const ${accented} = 1`;
    const range = doubleClickRange(line, line.indexOf(accented) + accented.length - 1);
    expect(line.slice(range.from, range.to)).toBe(accented);
  });

  it("uses the character under a right-half click and language word characters", () => {
    expect(doubleClickRange("snake_case", "snake_case".length, "", -1)).toEqual({ from: 0, to: 10 });
    expect("foo-bar".slice(...Object.values(doubleClickRange("foo-bar", 0)))).toBe("foo");
    expect(doubleClickRange("foo-bar", 0, "-")).toEqual({ from: 0, to: 7 });
    expect(doubleClickRange("変数_1", 1)).toEqual({ from: 0, to: 4 });
    expect(doubleClickRange("", 0)).toEqual({ from: 0, to: 0 });
  });

  it("treats a missing click count as single, word, then line", () => {
    expect(clickKind(0, 1)).toBe("single");
    expect(clickKind(0, 2)).toBe("word");
    expect(clickKind(0, 3)).toBe("line");
    expect(clickKind(1, 2)).toBe("single");
    expect(clickKind(2, 1)).toBe("word");
    expect(clickKind(3, 1)).toBe("line");
    expect(nextClickCount(null, false)).toBe(1);
    expect(nextClickCount(1, true)).toBe(2);
    expect(nextClickCount(2, true)).toBe(3);
    expect(nextClickCount(3, true)).toBe(1);
  });
});
