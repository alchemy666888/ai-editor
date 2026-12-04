import { css } from "@codemirror/lang-css";
import { html } from "@codemirror/lang-html";
import { java, javaLanguage } from "@codemirror/lang-java";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { python } from "@codemirror/lang-python";
import { sql } from "@codemirror/lang-sql";
import { xml } from "@codemirror/lang-xml";
import { LanguageSupport, LRLanguage, StreamLanguage, type Language } from "@codemirror/language";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import type { Extension } from "@codemirror/state";
import { parseMixed, type Input } from "@lezer/common";
import type { LRParser } from "@lezer/lr";
import type { LanguageId } from "./types";

const EXTENSIONS: Record<string, LanguageId> = {
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  ts: "typescript",
  tsx: "typescript",
  mts: "typescript",
  cts: "typescript",
  json: "json",
  html: "html",
  htm: "html",
  xhtml: "html",
  css: "css",
  java: "java",
  xml: "xml",
  svg: "xml",
  xsl: "xml",
  xslt: "xml",
  xsd: "xml",
  sql: "sql",
  sh: "shell",
  bash: "shell",
  zsh: "shell",
  ksh: "shell",
  md: "markdown",
  markdown: "markdown",
  mdown: "markdown",
  py: "python",
  pyw: "python",
  pyi: "python",
  jsp: "jsp",
  jspf: "jsp",
  jspx: "jsp",
};

const SHELL_NAMES = new Set([".bashrc", ".bash_profile", ".bash_login", ".zshrc", ".zprofile", ".profile", ".kshrc"]);

const LABELS: Record<LanguageId, string> = {
  text: "Normal text",
  javascript: "JavaScript",
  typescript: "TypeScript",
  json: "JSON",
  html: "HTML",
  css: "CSS",
  java: "Java",
  xml: "XML",
  sql: "SQL",
  shell: "Shell",
  markdown: "Markdown",
  python: "Python",
  jsp: "JSP",
};

export function detectLanguage(name: string): LanguageId {
  const base = name.split(/[/\\]/).pop() ?? name;
  const lower = base.toLowerCase();
  if (SHELL_NAMES.has(lower)) return "shell";
  const dot = lower.lastIndexOf(".");
  if (dot <= 0) return "text";
  const extension = lower.slice(dot + 1);
  return Object.hasOwn(EXTENSIONS, extension) ? EXTENSIONS[extension] : "text";
}

export function languageLabel(language: LanguageId) {
  return LABELS[language];
}

function readInput(input: Input, from: number, to: number) {
  let text = "";
  let pos = from;
  while (pos < to) {
    const chunk = input.chunk(pos);
    if (!chunk) break;
    const take = Math.min(chunk.length, to - pos);
    text += chunk.slice(0, take);
    pos += take;
  }
  return text;
}

/** Java source inside `<% %>`, `<%= %>`, `<%@ %>`, and `<%! %>`, skipping JSP comments. */
function scriptletRanges(text: string, base: number) {
  const ranges: { from: number; to: number }[] = [];
  for (let index = 0; index < text.length - 1; index++) {
    if (text[index] !== "<" || text[index + 1] !== "%") continue;
    if (text.startsWith("<%--", index)) {
      const end = text.indexOf("--%>", index + 4);
      if (end < 0) break;
      index = end + 3;
      continue;
    }
    let contentFrom = index + 2;
    const marker = text[contentFrom];
    if (marker === "=" || marker === "@" || marker === "!") contentFrom += 1;
    let cursor = contentFrom;
    let end = -1;
    while (cursor < text.length - 1) {
      const char = text[cursor];
      if (char === "%" && text[cursor + 1] === ">") {
        end = cursor;
        break;
      }
      if (char === "\"" || char === "'") {
        const quote = char;
        cursor += 1;
        while (cursor < text.length) {
          if (text[cursor] === "\\") {
            cursor += 2;
            continue;
          }
          if (text[cursor] === quote) break;
          cursor += 1;
        }
      } else if (char === "/" && text[cursor + 1] === "/") {
        cursor += 2;
        while (cursor < text.length && text[cursor] !== "\n") cursor += 1;
        continue;
      } else if (char === "/" && text[cursor + 1] === "*") {
        cursor += 2;
        while (cursor < text.length - 1 && !(text[cursor] === "*" && text[cursor + 1] === "/")) cursor += 1;
        cursor += 2;
        continue;
      }
      cursor += 1;
    }
    if (end < 0) break;
    if (end > contentFrom) ranges.push({ from: base + contentFrom, to: base + end });
    index = end + 1;
  }
  return ranges;
}

function jspSupport() {
  const htmlSupport = html({ matchClosingTags: false, selfClosingTags: true });
  const parser = (htmlSupport.language.parser as LRParser).configure({
    wrap: parseMixed((node, input) => {
      if (!node.type.isTop) return null;
      const overlay = scriptletRanges(readInput(input, node.from, node.to), node.from);
      if (!overlay.length) return null;
      return { parser: javaLanguage.parser, overlay };
    }),
  });
  const language = LRLanguage.define({
    name: "jsp",
    parser,
    languageData: { commentTokens: { block: { open: "<!--", close: "-->" } } },
  });
  return new LanguageSupport(language, [htmlSupport.support]);
}

const javascriptSupport = javascript({ jsx: true });
const typescriptSupport = javascript({ typescript: true, jsx: true });
const jsonSupport = json();
const htmlSupport = html();
const cssSupport = css();
const javaSupport = java();
const xmlSupport = xml();
const sqlSupport = sql();
const pythonSupport = python();
const shellSupport = new LanguageSupport(StreamLanguage.define(shell));
const jspLanguageSupport = jspSupport();

function fenceLanguage(info: string): Language | null {
  const name = info.trim().split(/[\s,{]/)[0]?.toLowerCase() ?? "";
  const languages: Record<string, Language> = {
    js: javascriptSupport.language,
    javascript: javascriptSupport.language,
    jsx: javascriptSupport.language,
    ts: typescriptSupport.language,
    typescript: typescriptSupport.language,
    tsx: typescriptSupport.language,
    json: jsonSupport.language,
    html: htmlSupport.language,
    css: cssSupport.language,
    java: javaSupport.language,
    xml: xmlSupport.language,
    sql: sqlSupport.language,
    py: pythonSupport.language,
    python: pythonSupport.language,
    sh: shellSupport.language,
    bash: shellSupport.language,
    shell: shellSupport.language,
    md: markdownLanguage,
    markdown: markdownLanguage,
  };
  return languages[name] ?? null;
}

const markdownSupport = markdown({ codeLanguages: fenceLanguage });

const SUPPORTS: Record<Exclude<LanguageId, "text">, Extension> = {
  javascript: javascriptSupport,
  typescript: typescriptSupport,
  json: jsonSupport,
  html: htmlSupport,
  css: cssSupport,
  java: javaSupport,
  xml: xmlSupport,
  sql: sqlSupport,
  shell: shellSupport,
  markdown: markdownSupport,
  python: pythonSupport,
  jsp: jspLanguageSupport,
};

export function languageExtension(language: LanguageId): Extension {
  if (language === "text") return [];
  return SUPPORTS[language];
}
