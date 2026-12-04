import { describe, expect, it } from "vitest";
import {
  compileContentQuery,
  filesInScope,
  hitsInText,
  searchContents,
  textFromBytes,
  type ContentFileRef,
} from "../../lib/content-search";
import { SKIPPED_DIRECTORIES } from "../../lib/workspaces";

const alpha = (relativePath: string): ContentFileRef => ({ workspaceId: "a", workspaceName: "Alpha", relativePath });
const beta = (relativePath: string): ContentFileRef => ({ workspaceId: "b", workspaceName: "Beta", relativePath });

describe("content search scope", () => {
  const files = [
    alpha("readme.txt"),
    alpha("src/app.ts"),
    alpha("src/util.ts"),
    alpha("src2/app.ts"),
    alpha("lib/src/app.ts"),
    beta("notes/beta.txt"),
    beta("src/app.ts"),
    ...[...SKIPPED_DIRECTORIES].map((name) => alpha(`${name}/skip.txt`)),
  ];

  it("keeps every indexed file when the workspace and folder are open", () => {
    const scoped = filesInScope(files, { workspaceId: "all", folder: "" });
    expect(scoped.map((file) => file.relativePath)).toEqual(["readme.txt", "src/app.ts", "src/util.ts", "src2/app.ts", "lib/src/app.ts", "notes/beta.txt", "src/app.ts"]);
  });

  it("can stay inside one workspace or one folder", () => {
    expect(filesInScope(files, { workspaceId: "b", folder: "" }).map((file) => `${file.workspaceName}/${file.relativePath}`)).toEqual([
      "Beta/notes/beta.txt",
      "Beta/src/app.ts",
    ]);
    expect(filesInScope(files, { workspaceId: "all", folder: "src" }).map((file) => `${file.workspaceName}/${file.relativePath}`)).toEqual([
      "Alpha/src/app.ts",
      "Alpha/src/util.ts",
      "Beta/src/app.ts",
    ]);
    expect(filesInScope(files, { workspaceId: "a", folder: "src\\util" })).toEqual([]);
    expect(filesInScope(files, { folder: "src/util" }).map((file) => file.relativePath)).toEqual([]);
    expect(filesInScope(files, { folder: "notes\\" }).map((file) => file.relativePath)).toEqual(["notes/beta.txt"]);
  });

  it("drops the same directories the indexer skips", () => {
    for (const name of SKIPPED_DIRECTORIES) {
      expect(filesInScope([alpha(`${name}/pkg/index.js`)], {})).toEqual([]);
      expect(filesInScope([alpha(`src/${name}/index.js`)], { folder: "src" })).toEqual([]);
    }
  });
});

describe("content search matches", () => {
  const file = alpha("src/app.ts");

  it("returns one hit per matching line with its path, line, and offsets", () => {
    const compiled = compileContentQuery({ query: "alpha", regex: false, caseSensitive: true });
    if (!("expression" in compiled)) throw new Error("expected a pattern");
    const text = "alpha\nbeta alpha alpha\nALPHA";
    expect(hitsInText(text, compiled.expression, file, 10)).toEqual({
      limited: false,
      hits: [
        { ...file, line: 1, column: 1, preview: "alpha", from: 0, to: 5 },
        { ...file, line: 2, column: 6, preview: "beta alpha alpha", from: 11, to: 16 },
      ],
    });
  });

  it("matches a regular expression per line and reports an invalid pattern", () => {
    const compiled = compileContentQuery({ query: "^beta", regex: true, caseSensitive: false });
    if (!("expression" in compiled)) throw new Error("expected a pattern");
    const found = hitsInText("Alpha\nbeta note", compiled.expression, file, 10);
    expect(found.hits.map((hit) => hit.line)).toEqual([2]);
    const invalid = compileContentQuery({ query: "(", regex: true, caseSensitive: false });
    if (!("error" in invalid)) throw new Error("expected an invalid pattern");
    expect(invalid.error).toMatch(/invalid regular expression/i);
    expect(compileContentQuery({ query: "   ", regex: false, caseSensitive: false })).toEqual({ empty: true });
  });

  it("keeps a zero-length match to one hit and shortens a long line around the match", () => {
    const compiled = compileContentQuery({ query: "(?=a)", regex: true, caseSensitive: true });
    if (!("expression" in compiled)) throw new Error("expected a pattern");
    const found = hitsInText("aa", compiled.expression, file, 10);
    expect(found.hits).toHaveLength(1);
    expect(found.hits[0]).toMatchObject({ line: 1, column: 1, from: 0, to: 0 });
    const literal = compileContentQuery({ query: "NEEDLE", regex: false, caseSensitive: true });
    if (!("expression" in literal)) throw new Error("expected a pattern");
    const line = `${"x".repeat(180)}NEEDLE${"y".repeat(80)}`;
    const preview = hitsInText(line, literal.expression, file, 1).hits[0].preview;
    expect(preview.startsWith("…")).toBe(true);
    expect(preview).toContain("NEEDLE");
    expect(preview.length).toBeLessThan(line.length);
  });

  it("skips binary and very large bytes", () => {
    expect(textFromBytes(new TextEncoder().encode("alpha\r\nbeta"))).toEqual({ text: "alpha\nbeta" });
    const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode("alpha")]);
    expect(textFromBytes(bom)).toEqual({ text: "alpha" });
    expect(textFromBytes(new Uint8Array([97, 0, 98]))).toEqual({ skip: true });
    expect(textFromBytes(new Uint8Array(1_048_577))).toEqual({ skip: true });
  });
});

describe("content search scheduling", () => {
  const files = Array.from({ length: 12 }, (_, index) => alpha(`f${index}.txt`));

  it("returns to the event loop between batches and reports progress first", async () => {
    let yields = 0;
    let progressBeforeDone = 0;
    const result = await searchContents(files, /needle/i, async () => ({ text: "needle" }), {
      batchSize: 4,
      hitLimit: 100,
      yieldNow: async () => { yields += 1; },
      onUpdate: (snapshot) => { if (!snapshot.done) progressBeforeDone += 1; },
    });
    expect(yields).toBeGreaterThan(0);
    expect(progressBeforeDone).toBeGreaterThan(0);
    expect(result.done).toBe(true);
    expect(result.hits).toHaveLength(12);
    expect(result.truncated).toBe(false);
  });

  it("stops reading once the hit limit is reached and honors abort", async () => {
    let reads = 0;
    const limited = await searchContents(files, /needle/i, async () => {
      reads += 1;
      return { text: "needle" };
    }, { hitLimit: 3, batchSize: 10, yieldNow: async () => undefined });
    expect(reads).toBe(3);
    expect(limited.truncated).toBe(true);
    expect(limited.hits).toHaveLength(3);

    const controller = new AbortController();
    let abortedReads = 0;
    const aborted = await searchContents(files, /needle/i, async () => {
      abortedReads += 1;
      if (abortedReads === 2) controller.abort();
      return { text: "needle" };
    }, { signal: controller.signal, batchSize: 1, hitLimit: 100, yieldNow: async () => undefined });
    expect(abortedReads).toBeLessThan(files.length);
    expect(aborted.done).toBe(false);
  });

  it("yields through a macrotask by default so a large folder can paint", async () => {
    let painted = false;
    const timer = setTimeout(() => { painted = true; }, 0);
    await searchContents(files.slice(0, 8), /nope/, async () => ({ text: "x" }), { batchSize: 2 });
    expect(painted).toBe(true);
    clearTimeout(timer);
  });
});
