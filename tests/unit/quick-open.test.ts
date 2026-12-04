import { describe, expect, it } from "vitest";
import { QUICK_OPEN_DEFAULT_WIDTH, QUICK_OPEN_MIN_WIDTH, layoutQuickOpenWidth, matchQuickOpen, type QuickOpenEntry } from "../../lib/quick-open";
import { filesFromLocalFolder, indexDirectory } from "../../lib/workspaces";
import type { FileSystemDirectoryHandleLike, FileSystemFileHandleLike } from "../../lib/types";

const entries: QuickOpenEntry[] = [
  { workspaceId: "a", workspaceName: "Alpha", relativePath: "app.ts", name: "app.ts" },
  { workspaceId: "a", workspaceName: "Alpha", relativePath: "src/app.ts", name: "app.ts" },
  { workspaceId: "a", workspaceName: "Alpha", relativePath: "src/util.ts", name: "util.ts" },
  { workspaceId: "b", workspaceName: "Beta", relativePath: "notes/beta.txt", name: "beta.txt" },
];

describe("quick open matching", () => {
  it("ranks an exact file name ahead of the same name nested in a path", () => {
    const result = matchQuickOpen(entries, { query: "app.ts", regex: false, caseSensitive: false });
    expect(result.matches.map((match) => match.relativePath)).toEqual(["app.ts", "src/app.ts"]);
    expect(result.total).toBe(2);
  });

  it("matches a plain path with either slash style and can ignore case", () => {
    expect(matchQuickOpen(entries, { query: "src\\util.ts", regex: false, caseSensitive: false }).matches.map((match) => match.relativePath)).toEqual(["src/util.ts"]);
    expect(matchQuickOpen(entries, { query: "BETA.TXT", regex: false, caseSensitive: false }).matches.map((match) => match.name)).toEqual(["beta.txt"]);
    expect(matchQuickOpen(entries, { query: "BETA.TXT", regex: false, caseSensitive: true }).matches).toEqual([]);
  });

  it("matches a regular expression against the file name or the relative path", () => {
    const byName = matchQuickOpen(entries, { query: "^util\\.ts$", regex: true, caseSensitive: false });
    expect(byName.matches.map((match) => match.relativePath)).toEqual(["src/util.ts"]);
    const byPath = matchQuickOpen(entries, { query: "^notes/beta\\.txt$", regex: true, caseSensitive: true });
    expect(byPath.matches.map((match) => match.workspaceName)).toEqual(["Beta"]);
    expect(matchQuickOpen(entries, { query: "(", regex: true, caseSensitive: false }).error).toMatch(/unterminated/i);
  });

  it("limits results and can stay inside one workspace", () => {
    const limited = matchQuickOpen(entries, { query: "", regex: false, caseSensitive: false }, 2);
    expect(limited.matches).toHaveLength(2);
    expect(limited.total).toBe(entries.length);
    const scoped = matchQuickOpen(entries, { query: "app.ts", regex: false, caseSensitive: false, workspaceId: "b" });
    expect(scoped.matches).toEqual([]);
  });
});

function file(name: string): FileSystemFileHandleLike {
  return { kind: "file", name, getFile: async () => new File([name], name), createWritable: async () => ({ write: async () => undefined, close: async () => undefined }) };
}

function directory(name: string, children: Array<FileSystemFileHandleLike | FileSystemDirectoryHandleLike>): FileSystemDirectoryHandleLike {
  return {
    kind: "directory",
    name,
    values: async function* values() {
      yield* children;
    },
  };
}

describe("quick open width", () => {
  it("keeps the wider default on a roomy screen and slides left only to stay in view", () => {
    expect(layoutQuickOpenWidth(240, QUICK_OPEN_DEFAULT_WIDTH, 1440)).toEqual({ left: 240, width: 960 });
    expect(layoutQuickOpenWidth(240, 1300, 1440)).toEqual({ left: 120, width: 1300 });
    expect(layoutQuickOpenWidth(240, 5000, 1440)).toEqual({ left: 20, width: 1400 });
  });

  it("clamps to the minimum, or to the screen when that is smaller", () => {
    expect(layoutQuickOpenWidth(240, 100, 1440)).toEqual({ left: 240, width: QUICK_OPEN_MIN_WIDTH });
    expect(layoutQuickOpenWidth(20, QUICK_OPEN_DEFAULT_WIDTH, 390)).toEqual({ left: 20, width: 350 });
    expect(layoutQuickOpenWidth(0, Number.NaN, 1440).width).toBe(QUICK_OPEN_MIN_WIDTH);
  });

  it("can show a saved width again after a narrower viewport", () => {
    const preferred = { left: 240, width: 1100 };
    const tight = layoutQuickOpenWidth(preferred.left, preferred.width, 800);
    expect(tight).toEqual({ left: 20, width: 760 });
    expect(layoutQuickOpenWidth(preferred.left, preferred.width, 1440)).toEqual(preferred);
  });
});

describe("workspace indexing", () => {
  it("walks nested folders, skips dependency directories, and indexes every remaining file", async () => {
    const root = directory("Alpha", [
      file("readme.txt"),
      directory("src", [file("app.ts"), file("util.ts")]),
      directory("node_modules", [file("index.js")]),
      directory(".git", [file("HEAD")]),
    ]);
    const indexed = await indexDirectory(root);
    expect(indexed.files.map((item) => item.relativePath)).toEqual(["readme.txt", "src/app.ts", "src/util.ts"]);
  });

  it("indexes an empty folder as no files", async () => {
    const indexed = await indexDirectory(directory("Empty", []));
    expect(indexed.files).toEqual([]);
  });

  it("indexes every file past the former 5000-file cap and still skips dependency directories", async () => {
    const children: Array<FileSystemFileHandleLike | FileSystemDirectoryHandleLike> = Array.from({ length: 5001 }, (_, index) => file(`f${index}.txt`));
    children.push(directory("node_modules", [file("skip.js")]));
    const indexed = await indexDirectory(directory("Big", children));
    expect(indexed.files).toHaveLength(5001);
    expect(indexed.files.some((item) => item.relativePath.includes("node_modules") || item.name === "skip.js")).toBe(false);
  });

  it("groups a directory input by its top folder and drops skipped directories", () => {
    const readme = new File(["hi"], "readme.txt");
    Object.defineProperty(readme, "webkitRelativePath", { value: "Demo/readme.txt" });
    const skipped = new File(["x"], "index.js");
    Object.defineProperty(skipped, "webkitRelativePath", { value: "Demo/node_modules/pkg/index.js" });
    const nested = new File(["ts"], "app.ts");
    Object.defineProperty(nested, "webkitRelativePath", { value: "Demo\\src\\app.ts" });
    const picked = filesFromLocalFolder([readme, skipped, nested]);
    expect(picked).toMatchObject({
      name: "Demo",
      files: [
        { relativePath: "readme.txt", name: "readme.txt" },
        { relativePath: "src/app.ts", name: "app.ts" },
      ],
    });
  });

  it("returns null for an empty local folder selection", () => {
    expect(filesFromLocalFolder([])).toBeNull();
  });

  it("keeps every file from a large local folder and drops skipped directories", () => {
    const files = Array.from({ length: 5001 }, (_, index) => {
      const entry = new File(["x"], `f${index}.txt`);
      Object.defineProperty(entry, "webkitRelativePath", { value: `Big/f${index}.txt` });
      return entry;
    });
    const skipped = new File(["x"], "index.js");
    Object.defineProperty(skipped, "webkitRelativePath", { value: "Big/dist/index.js" });
    files.push(skipped);
    const picked = filesFromLocalFolder(files);
    expect(picked?.name).toBe("Big");
    expect(picked?.files).toHaveLength(5001);
    expect(picked?.files.some((item) => item.relativePath.includes("dist"))).toBe(false);
  });
});
