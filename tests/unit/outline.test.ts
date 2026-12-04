import { describe, expect, it } from "vitest";
import { buildOutline, type OutlineGroup, type OutlineSymbol } from "../../lib/outline";

function names(groups: OutlineGroup[], category: string): string[] {
  return groups.find((group) => group.category === category)?.symbols.map((item) => item.name) ?? [];
}

function findSymbol(groups: OutlineGroup[], category: string, name: string): OutlineSymbol {
  const symbol = groups.find((group) => group.category === category)?.symbols.find((item) => item.name === name);
  if (!symbol) throw new Error(`Missing ${category} / ${name}`);
  return symbol;
}

function childNames(symbol: OutlineSymbol, category: string): string[] {
  return names(symbol.groups, category);
}

function symbolCount(groups: OutlineGroup[]): number {
  const walk = (symbols: OutlineSymbol[]): number => symbols.reduce(
    (total, item) => total + 1 + walk(item.children) + item.groups.reduce((sum, group) => sum + walk(group.symbols), 0),
    0,
  );
  return groups.reduce((total, group) => total + walk(group.symbols), 0);
}

describe("source outline", () => {
  it("groups Python classes, methods, functions, and fields", () => {
    const source = [
      '"""',
      "def hidden():",
      "    pass",
      '"""',
      "",
      "MAX = 1",
      "",
      "class Box:",
      '    """doc"""',
      '    label = "box"',
      "    def __init__(self, label):",
      "        self.label = label",
      "        self.count = 0",
      "    def area(self):",
      "        return 1",
      "",
      "    class Inner:",
      "        def ping(self):",
      "            pass",
      "",
      "async def load():",
      "    pass",
      "square = lambda x: x * x",
    ].join("\n");
    const outline = buildOutline("sample.py", source);
    expect(outline.supported).toBe(true);
    expect(names(outline.groups, "Fields")).toEqual(["MAX"]);
    expect(names(outline.groups, "Functions")).toEqual(["load", "square"]);
    expect(names(outline.groups, "Classes")).toEqual(["Box"]);
    const box = findSymbol(outline.groups, "Classes", "Box");
    expect(box.line).toBe(8);
    expect(childNames(box, "Fields")).toEqual(["label", "count"]);
    expect(childNames(box, "Methods")).toEqual(["__init__", "area"]);
    expect(childNames(box, "Classes")).toEqual(["Inner"]);
    const inner = box.groups.find((group) => group.category === "Classes")?.symbols[0];
    expect(childNames(inner!, "Methods")).toEqual(["ping"]);
    expect(JSON.stringify(outline.groups)).not.toContain("hidden");
  });

  it("groups JavaScript and TypeScript symbols and ignores strings and comments", () => {
    const javascript = [
      "export const MAX = 3;",
      'const label = "function hidden() {}";',
      'const sample = "class Ghost {";',
      "// function commented() {}",
      "/*",
      "function commented() {}",
      "class Ghost {",
      "*/",
      "const pattern = /function fake\\(/;",
      "export function openFile(path) {",
      "  return path;",
      "}",
      "const format = (value) => value.trim();",
      "export default class Editor {",
      "  #id = 1;",
      '  title = "notes";',
      "  constructor(title) {",
      "    this.title = title;",
      "  }",
      "  save() {}",
      "  async load() {}",
      "  get length() { return 0; }",
      "}",
    ].join("\n");
    const script = buildOutline("app.js", javascript);
    expect(names(script.groups, "Fields")).toEqual(["MAX", "label", "sample", "pattern"]);
    expect(names(script.groups, "Functions")).toEqual(["openFile", "format"]);
    expect(names(script.groups, "Classes")).toEqual(["Editor"]);
    const editor = findSymbol(script.groups, "Classes", "Editor");
    expect(childNames(editor, "Fields")).toEqual(["#id", "title"]);
    expect(childNames(editor, "Constructors")).toEqual(["constructor"]);
    expect(childNames(editor, "Methods")).toEqual(["save", "load", "get length"]);
    expect(JSON.stringify(script.groups)).not.toContain("hidden");
    expect(JSON.stringify(script.groups)).not.toContain("commented");
    expect(JSON.stringify(script.groups)).not.toContain("fake");

    const typescript = [
      "export interface User {",
      "  id: string;",
      "  name: string;",
      "  rename(name: string): void;",
      "}",
      "export type Id = string;",
      "export type Profile = {",
      "  email: string;",
      "};",
      "export enum Role {",
      "  Admin = 1,",
      "  Guest,",
      "}",
      "export class Service {",
      "  private cache: Map<string, User>;",
      "  run(): void {}",
      "}",
      "export namespace Api {",
      "  export function ping(): void {}",
      "}",
    ].join("\n");
    const typed = buildOutline("app.ts", typescript);
    const user = findSymbol(typed.groups, "Interfaces", "User");
    expect(childNames(user, "Fields")).toEqual(["id", "name"]);
    expect(childNames(user, "Methods")).toEqual(["rename"]);
    expect(names(typed.groups, "Types")).toEqual(["Id", "Profile"]);
    const profile = findSymbol(typed.groups, "Types", "Profile");
    expect(childNames(profile, "Fields")).toEqual(["email"]);
    const role = findSymbol(typed.groups, "Enums", "Role");
    expect(childNames(role, "Members")).toEqual(["Admin", "Guest"]);
    const service = findSymbol(typed.groups, "Classes", "Service");
    expect(childNames(service, "Fields")).toEqual(["cache"]);
    expect(childNames(service, "Methods")).toEqual(["run"]);
    const api = findSymbol(typed.groups, "Namespaces", "Api");
    expect(childNames(api, "Functions")).toEqual(["ping"]);
    expect(buildOutline("view.tsx", "export const View = () => null;\n").groups[0]?.symbols[0]?.name).toBe("View");
  });

  it("groups Java classes, fields, constructors, methods, interfaces, and enums", () => {
    const source = [
      "package demo;",
      "",
      "import java.util.List;",
      "",
      'String skip = "class Fake { void no() {} ";',
      "",
      "public class Counter {",
      "    private int count;",
      "    private final String label;",
      "",
      "    public Counter(String label) {",
      "        this.label = label;",
      "    }",
      "",
      "    public int getCount() {",
      "        return count;",
      "    }",
      "",
      "    public static final int MAX = 10;",
      "}",
      "",
      "interface Reset {",
      "    void reset();",
      "}",
      "",
      "enum Mode {",
      "    ON, OFF;",
      "    public boolean enabled() { return this == ON; }",
      "}",
      "",
      "public record Point(int x, int y) {}",
    ].join("\n");
    const outline = buildOutline("Counter.java", source);
    expect(names(outline.groups, "Classes")).toEqual(["Counter", "Point"]);
    const counter = findSymbol(outline.groups, "Classes", "Counter");
    expect(childNames(counter, "Fields")).toEqual(["count", "label", "MAX"]);
    expect(childNames(counter, "Constructors")).toEqual(["constructor"]);
    expect(childNames(counter, "Methods")).toEqual(["getCount"]);
    const reset = findSymbol(outline.groups, "Interfaces", "Reset");
    expect(childNames(reset, "Methods")).toEqual(["reset"]);
    const mode = findSymbol(outline.groups, "Enums", "Mode");
    expect(childNames(mode, "Members")).toEqual(["ON", "OFF"]);
    expect(childNames(mode, "Methods")).toEqual(["enabled"]);
    const point = findSymbol(outline.groups, "Classes", "Point");
    expect(childNames(point, "Fields")).toEqual(["x", "y"]);
    expect(JSON.stringify(outline.groups)).not.toContain("Fake");
  });

  it("reads JSP declarations and HTML headings without scriptlet locals", () => {
    const source = [
      '<%@ page contentType="text/html" %>',
      "<html>",
      "<body>",
      "<h1>Welcome</h1>",
      "<%!",
      "  private int count = 0;",
      "  public String greet(String name) {",
      '    return "Hi " + name;',
      "  }",
      "%>",
      "<%",
      '  String local = "nope";',
      "%>",
      "<h2>Details</h2>",
      "</body>",
      "</html>",
    ].join("\n");
    const outline = buildOutline("page.jsp", source);
    expect(names(outline.groups, "Fields")).toEqual(["count"]);
    expect(names(outline.groups, "Methods")).toEqual(["greet"]);
    expect(findSymbol(outline.groups, "Methods", "greet").line).toBe(7);
    const title = findSymbol(outline.groups, "Headings", "Welcome");
    expect(title.children.map((child) => child.name)).toEqual(["Details"]);
    expect(JSON.stringify(outline.groups)).not.toContain("local");
    expect(JSON.stringify(outline.groups)).not.toContain("nope");
  });

  it("nests Markdown headings and skips fenced code", () => {
    const source = [
      "# Title",
      "",
      "```js",
      "# not a heading",
      "```",
      "",
      "## Section",
      "",
      "### Detail",
      "",
      "Setext Title",
      "============",
      "",
      "Paragraph",
      "---",
    ].join("\n");
    const outline = buildOutline("notes.md", source);
    expect(outline.groups.map((group) => group.category)).toEqual(["Headings"]);
    const roots = outline.groups[0].symbols;
    expect(roots.map((item) => item.name)).toEqual(["Title", "Setext Title"]);
    expect(roots[0].children.map((item) => item.name)).toEqual(["Section"]);
    expect(roots[0].children[0].children.map((item) => item.name)).toEqual(["Detail"]);
    expect(roots[1].children.map((item) => item.name)).toEqual(["Paragraph"]);
    expect(roots[0].line).toBe(1);
    expect(roots[1].line).toBe(11);
    expect(JSON.stringify(outline.groups)).not.toContain("not a heading");
  });

  it("outlines JSON keys, HTML headings and scripts, and CSS selectors", () => {
    const json = buildOutline("app.json", '{\n  "name": "app",\n  "scripts": {\n    "test": "vitest"\n  },\n  "items": [{ "id": 1 }]\n}\n');
    expect(names(json.groups, "Fields")).toEqual(["name", "scripts", "items"]);
    const scripts = findSymbol(json.groups, "Fields", "scripts");
    expect(childNames(scripts, "Fields")).toEqual(["test"]);
    const items = findSymbol(json.groups, "Fields", "items");
    expect(childNames(items, "Fields")).toEqual(["[0]"]);

    const html = buildOutline("page.html", "<h1>Hello &amp; co</h1>\n<h2>Part</h2>\n<script>\nfunction init() {}\nconst hidden = \"function no() {}\";\n</script>\n");
    const hello = findSymbol(html.groups, "Headings", "Hello & co");
    expect(hello.children.map((child) => child.name)).toEqual(["Part"]);
    expect(names(html.groups, "Functions")).toEqual(["init"]);
    expect(names(html.groups, "Fields")).toEqual(["hidden"]);
    expect(JSON.stringify(html.groups)).not.toContain("\"no\"");

    const css = buildOutline("app.css", [
      "#main { color: black; }",
      ".button, .primary { padding: 4px; }",
      "body { margin: 0; }",
      "@media (min-width: 600px) {",
      "  .wide { display: flex; }",
      "}",
      "/* .secret { color: red; } */",
    ].join("\n"));
    expect(names(css.groups, "IDs")).toEqual(["#main"]);
    expect(names(css.groups, "Class selectors")).toEqual([".button", ".primary"]);
    expect(names(css.groups, "Elements")).toEqual(["body"]);
    const media = css.groups.find((group) => group.category === "At-rules")?.symbols[0];
    expect(media?.name).toContain("@media");
    expect(childNames(media!, "Class selectors")).toEqual([".wide"]);
    expect(JSON.stringify(css.groups)).not.toContain("secret");
  });

  it("returns an empty outline for plain text and marks a truncated scan", () => {
    expect(buildOutline("new 1", "hello\n")).toEqual({ groups: [], supported: false, truncated: false });
    expect(buildOutline("notes.txt", "def helper():\n    pass\n").groups).toEqual([]);
    const huge = `def early():\n    pass\n${"x = 1\n".repeat(120_000)}def late():\n    pass\n`;
    const outline = buildOutline("big.py", huge);
    expect(outline.truncated).toBe(true);
    expect(names(outline.groups, "Functions")).toContain("early");
    expect(names(outline.groups, "Functions")).not.toContain("late");
  });

  it("keeps line numbers when a string escape is a physical newline", () => {
    const javascript = 'const text = "line\\' + '\nline";\nfunction after() {}\n';
    expect(findSymbol(buildOutline("app.js", javascript).groups, "Functions", "after").line).toBe(3);
    const template = "const text = `line\\" + "\nline`;\nfunction after() {}\n";
    expect(findSymbol(buildOutline("app.ts", template).groups, "Functions", "after").line).toBe(3);
    const python = 'text = "line\\' + '\nline"\ndef after():\n    pass\n';
    expect(findSymbol(buildOutline("app.py", python).groups, "Functions", "after").line).toBe(3);
  });

  it("does not treat a JSX closing tag as a regular expression", () => {
    const source = "export const View = () => <div><span>Hello</span></div>;\nexport function after() {}\n";
    expect(findSymbol(buildOutline("view.tsx", source).groups, "Functions", "after").line).toBe(2);
  });

  it("caps heading outlines and does not recurse through deep JSON", () => {
    const markdown = buildOutline("big.md", "# h\n".repeat(20_000));
    expect(markdown.truncated).toBe(true);
    expect(symbolCount(markdown.groups)).toBe(400);
    const html = buildOutline("big.html", "<h1>h</h1>\n".repeat(20_000));
    expect(html.truncated).toBe(true);
    expect(symbolCount(html.groups)).toBe(400);

    const nestedArray = `${"[".repeat(5_000)}0${"]".repeat(5_000)}`;
    expect(() => buildOutline("nested.json", nestedArray)).not.toThrow();
    let nestedObject = "1";
    for (let depth = 0; depth < 2_000; depth += 1) nestedObject = `{"k":${nestedObject}}`;
    const deep = buildOutline("deep.json", nestedObject);
    expect(names(deep.groups, "Fields")).toEqual(["k"]);
  });
});
