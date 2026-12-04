import { defaultHighlightStyle, syntaxHighlighting, syntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { highlightTree } from "@lezer/highlight";
import { describe, expect, it } from "vitest";
import { detectLanguage } from "../../lib/files";
import { languageExtension, languageLabel } from "../../lib/languages";
import type { LanguageId } from "../../lib/types";

const EXTENSIONS: Record<string, LanguageId> = {
  "app.js": "javascript",
  "App.JSX": "javascript",
  "mod.mjs": "javascript",
  "mod.cjs": "javascript",
  "app.ts": "typescript",
  "view.tsx": "typescript",
  "mod.mts": "typescript",
  "mod.cts": "typescript",
  "data.json": "json",
  "index.html": "html",
  "index.htm": "html",
  "page.xhtml": "html",
  "style.css": "css",
  "Main.java": "java",
  "note.xml": "xml",
  "icon.svg": "xml",
  "query.sql": "sql",
  "run.sh": "shell",
  "run.bash": "shell",
  ".bashrc": "shell",
  "src/.zshrc": "shell",
  "notes.md": "markdown",
  "README.markdown": "markdown",
  "app.py": "python",
  "APP.PY": "python",
  "types.pyi": "python",
  "dir/app.py": "python",
  "page.jsp": "jsp",
  "frag.jspf": "jsp",
  "view.jspx": "jsp",
  "notes.txt": "text",
  "Makefile": "text",
  ".gitignore": "text",
    "archive.tar.gz": "text",
    "foo.min.js": "javascript",
    "file.constructor": "text",
    "file.__proto__": "text",
    "file.toString": "text",
    "file.valueOf": "text",
  };

function hasToken(language: LanguageId, doc: string, nodeName: string, token: string) {
  const state = EditorState.create({ doc, extensions: [languageExtension(language)] });
  const cursor = syntaxTree(state).cursor();
  do {
    if (cursor.name === nodeName && state.sliceDoc(cursor.from, cursor.to) === token) return true;
  } while (cursor.next());
  return false;
}

function highlighted(language: LanguageId, doc: string, token: string) {
  const state = EditorState.create({
    doc,
    extensions: [languageExtension(language), syntaxHighlighting(defaultHighlightStyle, { fallback: true })],
  });
  const classes: string[] = [];
  highlightTree(syntaxTree(state), defaultHighlightStyle, (from, to, value) => {
    if (state.sliceDoc(from, to) === token) classes.push(value);
  });
  return classes;
}

describe("extension language mapping", () => {
  it("maps every supported extension and leaves unknown files as text", () => {
    for (const [name, language] of Object.entries(EXTENSIONS)) {
      expect(detectLanguage(name), name).toBe(language);
    }
    expect(detectLanguage("")).toBe("text");
    expect(languageLabel("text")).toBe("Normal text");
    expect(languageLabel("python")).toBe("Python");
    expect(languageLabel("jsp")).toBe("JSP");
    expect(languageLabel("markdown")).toBe("Markdown");
  });

  it("highlights each language, including JSP as HTML plus Java", () => {
    expect(hasToken("python", "def greet():\n    return 1\n", "def", "def")).toBe(true);
    expect(hasToken("markdown", "# Title\n", "HeaderMark", "#")).toBe(true);
    expect(hasToken("java", "public class Hi {}\n", "class", "class")).toBe(true);
    expect(hasToken("xml", "<note>x</note>\n", "TagName", "note")).toBe(true);
    expect(hasToken("sql", "SELECT id FROM t;\n", "Keyword", "SELECT")).toBe(true);
    expect(hasToken("shell", "if true; then\n  echo hi\nfi\n", "keyword", "if")).toBe(true);
    expect(hasToken("javascript", "const x = 1;\n", "const", "const")).toBe(true);
    expect(hasToken("typescript", "const x: number = 1;\n", "TypeName", "number")).toBe(true);
    expect(hasToken("json", "{\"a\": 1}\n", "Number", "1")).toBe(true);
    expect(hasToken("html", "<p class=\"a\">Hi</p>\n", "TagName", "p")).toBe(true);
    expect(hasToken("css", "body { color: #fff; }\n", "PropertyName", "color")).toBe(true);
    const jsp = "<p>Hi</p>\n<% if (true) { %>\n<br>\n<% } %>\n";
    expect(highlighted("jsp", jsp, "p").length).toBeGreaterThan(0);
    expect(highlighted("jsp", jsp, "if").length).toBeGreaterThan(0);
    expect(highlighted("text", "if def class\n", "if")).toEqual([]);
  });
});
