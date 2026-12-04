/**
 * Local source outline. Scans the open file in-process and groups symbols
 * by category. It is a lightweight heuristic, not a full language parser.
 */

export type OutlineKind =
  | "class"
  | "interface"
  | "enum"
  | "type"
  | "namespace"
  | "function"
  | "method"
  | "constructor"
  | "field"
  | "member"
  | "heading"
  | "at-rule"
  | "id"
  | "class-selector"
  | "element";

export interface OutlineSymbol {
  name: string;
  kind: OutlineKind;
  /** 1-based line in the editor document. */
  line: number;
  groups: OutlineGroup[];
  children: OutlineSymbol[];
}

export interface OutlineGroup {
  category: string;
  symbols: OutlineSymbol[];
}

export interface OutlineModel {
  groups: OutlineGroup[];
  /** The file extension is one this outline knows how to read. */
  supported: boolean;
  /** The file or symbol list was cut so the scan stays small. */
  truncated: boolean;
}

const MAX_CHARS = 500_000;
const MAX_SYMBOLS = 400;

const CATEGORY: Record<OutlineKind, string> = {
  class: "Classes",
  interface: "Interfaces",
  enum: "Enums",
  type: "Types",
  namespace: "Namespaces",
  function: "Functions",
  method: "Methods",
  constructor: "Constructors",
  field: "Fields",
  member: "Members",
  heading: "Headings",
  "at-rule": "At-rules",
  id: "IDs",
  "class-selector": "Class selectors",
  element: "Elements",
};

const CATEGORY_ORDER = [
  "Classes",
  "Interfaces",
  "Enums",
  "Types",
  "Namespaces",
  "Fields",
  "Constructors",
  "Methods",
  "Functions",
  "Members",
  "Headings",
  "At-rules",
  "IDs",
  "Class selectors",
  "Elements",
];

const PY_IDENT = "[A-Za-z_]\\w*";

export function fileExtension(fileName: string): string {
  const base = fileName.split(/[/\\]/).pop() ?? fileName;
  const dot = base.lastIndexOf(".");
  if (dot <= 0) return "";
  return base.slice(dot + 1).toLowerCase();
}

export function buildOutline(fileName: string, source: string): OutlineModel {
  const extension = fileExtension(fileName);
  const parser = PARSERS[extension];
  if (!parser) return { groups: [], supported: false, truncated: false };
  const normalized = source.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const truncatedInput = normalized.length > MAX_CHARS;
  const text = truncatedInput ? normalized.slice(0, MAX_CHARS) : normalized;
  const result = parser(text);
  return {
    groups: result.groups,
    supported: true,
    truncated: truncatedInput || result.truncated,
  };
}

interface ParseResult {
  groups: OutlineGroup[];
  truncated: boolean;
}

interface ParseOptions {
  budget?: Budget;
  lineOffset?: number;
  topLevelMembers?: boolean;
}

class Budget {
  used = 0;
  truncated = false;

  take(): boolean {
    if (this.used >= MAX_SYMBOLS) {
      this.truncated = true;
      return false;
    }
    this.used += 1;
    return true;
  }
}

function symbol(name: string, kind: OutlineKind, line: number): OutlineSymbol {
  return { name, kind, line, groups: [], children: [] };
}

function groupSymbols(symbols: OutlineSymbol[]): OutlineGroup[] {
  const buckets = new Map<string, OutlineSymbol[]>();
  for (const item of symbols) {
    const category = CATEGORY[item.kind];
    const list = buckets.get(category);
    if (list) list.push(item);
    else buckets.set(category, [item]);
  }
  return CATEGORY_ORDER.filter((category) => buckets.has(category)).map((category) => ({
    category,
    symbols: buckets.get(category) ?? [],
  }));
}

function dedupeFields(symbols: OutlineSymbol[]): OutlineSymbol[] {
  const seen = new Set<string>();
  const result: OutlineSymbol[] = [];
  for (const item of symbols) {
    if (item.kind === "field") {
      const key = item.name;
      if (seen.has(key)) continue;
      seen.add(key);
    }
    result.push(item);
  }
  return result;
}

function remember(list: OutlineSymbol[], item: OutlineSymbol, budget: Budget): boolean {
  if (!budget.take()) return false;
  list.push(item);
  return true;
}

function lineNumberAt(source: string, index: number): number {
  let line = 1;
  const end = Math.min(index, source.length);
  for (let i = 0; i < end; i += 1) if (source[i] === "\n") line += 1;
  return line;
}

function clip(text: string, max = 80): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function splitTopComma(input: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let angle = 0;
  let paren = 0;
  let brace = 0;
  let bracket = 0;
  for (let i = 0; i < input.length; i += 1) {
    const char = input[i];
    if (char === "<") angle += 1;
    else if (char === ">") angle = Math.max(0, angle - 1);
    else if (char === "(") paren += 1;
    else if (char === ")") paren = Math.max(0, paren - 1);
    else if (char === "{") brace += 1;
    else if (char === "}") brace = Math.max(0, brace - 1);
    else if (char === "[") bracket += 1;
    else if (char === "]") bracket = Math.max(0, bracket - 1);
    else if (char === "," && angle === 0 && paren === 0 && brace === 0 && bracket === 0) {
      parts.push(input.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(input.slice(start));
  return parts;
}

function isFunctionValue(rhs: string): boolean {
  const trimmed = rhs.trim();
  if (/^(?:async\s+)?function\b/.test(trimmed)) return true;
  const head = trimmed.split("{")[0] ?? trimmed;
  return head.includes("=>");
}

interface SourceLine {
  text: string;
  raw: string;
  line: number;
  depth: number;
}

function sourceLines(masked: string, offset: number): SourceLine[] {
  const parts = masked.split("\n");
  let depth = 0;
  return parts.map((rawLine, index) => {
    const raw = rawLine.replace(/\r$/, "");
    const info: SourceLine = { text: raw.trim(), raw, line: index + 1 + offset, depth };
    for (const char of raw) {
      if (char === "{") depth += 1;
      else if (char === "}") depth = Math.max(0, depth - 1);
    }
    return info;
  });
}

const REGEX_KEYWORDS = new Set(["return", "throw", "case", "typeof", "void", "delete", "await", "yield", "in", "of", "else", "do", "void"]);
const REGEX_CHARS = new Set(["(", ",", "=", ":", "[", "!", "&", "|", "?", "{", ";", "<", "+", "-", "*", "%", "^", "~"]);

function maskCode(source: string, java: boolean): string {
  const out: string[] = [];
  type Mode = "code" | "line" | "block" | "sq" | "dq" | "tpl" | "triple";
  let mode: Mode = "code";
  const stack: { mode: Mode; braces: number }[] = [];
  let braces = 0;
  let i = 0;

  const pushSpaces = (count: number) => {
    for (let n = 0; n < count; n += 1) out.push(" ");
  };
  const maskEscape = (): void => {
    const escaped = source[i + 1];
    out.push(" ");
    if (escaped === "\n") out.push("\n");
    else if (escaped !== undefined) out.push(" ");
    i += escaped === undefined ? 1 : 2;
  };

  while (i < source.length) {
    const char = source[i];
    const next = source[i + 1] ?? "";

    if (mode === "line") {
      if (char === "\n") {
        mode = "code";
        out.push("\n");
      } else out.push(" ");
      i += 1;
      continue;
    }
    if (mode === "block") {
      if (char === "*" && next === "/") {
        mode = "code";
        pushSpaces(2);
        i += 2;
        continue;
      }
      out.push(char === "\n" ? "\n" : " ");
      i += 1;
      continue;
    }
    if (mode === "sq" || mode === "dq" || mode === "triple") {
      const end = mode === "triple" ? '"""' : mode === "sq" ? "'" : '"';
      if (source.startsWith(end, i)) {
        pushSpaces(end.length);
        i += end.length;
        mode = "code";
        continue;
      }
      if (char === "\\" && mode !== "triple") {
        maskEscape();
        continue;
      }
      out.push(char === "\n" ? "\n" : " ");
      i += 1;
      continue;
    }
    if (mode === "tpl") {
      if (char === "\\") {
        maskEscape();
        continue;
      }
      if (char === "`") {
        mode = stack.pop()?.mode === "tpl" ? "tpl" : "code";
        out.push(" ");
        i += 1;
        continue;
      }
      if (char === "$" && next === "{") {
        stack.push({ mode: "tpl", braces });
        mode = "code";
        out.push(" ");
        out.push("{");
        braces += 1;
        i += 2;
        continue;
      }
      out.push(char === "\n" ? "\n" : " ");
      i += 1;
      continue;
    }

    if (char === "/" && next === "/") {
      mode = "line";
      pushSpaces(2);
      i += 2;
      continue;
    }
    if (char === "/" && next === "*") {
      mode = "block";
      pushSpaces(2);
      i += 2;
      continue;
    }
    if (java && source.startsWith('"""', i)) {
      mode = "triple";
      pushSpaces(3);
      i += 3;
      continue;
    }
    if (char === "'" || char === '"') {
      mode = char === "'" ? "sq" : "dq";
      out.push(" ");
      i += 1;
      continue;
    }
    if (!java && char === "`") {
      stack.push({ mode: "code", braces });
      mode = "tpl";
      out.push(" ");
      i += 1;
      continue;
    }
    const jsxClose = char === "/" && out[out.length - 1] === "<" && /[A-Za-z>/]/.test(next);
    if (!java && char === "/" && !jsxClose && regexLikely(out)) {
      out.push(" ");
      i += 1;
      let inClass = false;
      while (i < source.length) {
        const current = source[i];
        if (current === "\\") {
          const escaped = source[i + 1];
          out.push(" ");
          if (escaped === "\n") {
            out.push("\n");
            i += 2;
            break;
          }
          if (escaped !== undefined) out.push(" ");
          i += escaped === undefined ? 1 : 2;
          continue;
        }
        if (current === "[" && !inClass) inClass = true;
        else if (current === "]" && inClass) inClass = false;
        else if (current === "/" && !inClass) {
          out.push(" ");
          i += 1;
          break;
        } else if (current === "\n") {
          out.push("\n");
          i += 1;
          break;
        }
        out.push(" ");
        i += 1;
      }
      while (i < source.length && /[a-z]/i.test(source[i])) {
        out.push(" ");
        i += 1;
      }
      continue;
    }
    if (char === "{") braces += 1;
    else if (char === "}") {
      braces = Math.max(0, braces - 1);
      const top = stack[stack.length - 1];
      if (top?.mode === "tpl" && braces === top.braces) {
        stack.pop();
        mode = "tpl";
      }
    }
    out.push(char);
    i += 1;
  }
  return out.join("");
}

function regexLikely(out: string[]): boolean {
  let index = out.length - 1;
  while (index >= 0 && /\s/.test(out[index])) index -= 1;
  if (index < 0) return true;
  const char = out[index];
  if (REGEX_CHARS.has(char)) return true;
  if (!/[A-Za-z0-9_$]/.test(char)) return false;
  let start = index;
  while (start >= 0 && /[A-Za-z0-9_$]/.test(out[start])) start -= 1;
  const word = out.slice(start + 1, index + 1).join("");
  return REGEX_KEYWORDS.has(word);
}

interface BraceHit {
  bodyDepth: number;
  closed: boolean;
  interior: string;
}

function braceOnLine(raw: string, depth: number): BraceHit | null {
  let cursor = depth;
  let start = -1;
  for (let i = 0; i < raw.length; i += 1) {
    if (raw[i] === "{") {
      cursor += 1;
      if (start < 0) start = i + 1;
    } else if (raw[i] === "}") {
      cursor -= 1;
      if (start >= 0 && cursor === depth) return { bodyDepth: depth + 1, closed: true, interior: raw.slice(start, i) };
    }
  }
  if (start >= 0) return { bodyDepth: depth + 1, closed: false, interior: "" };
  return null;
}

interface Container {
  kind: "file" | "class" | "interface" | "enum" | "type" | "namespace";
  name: string;
  bodyDepth: number;
  symbol: OutlineSymbol | null;
  members: OutlineSymbol[];
  enumDone: boolean;
}

interface PendingOpen {
  kind: Container["kind"];
  name: string;
  baseDepth: number;
  symbol: OutlineSymbol;
  members: OutlineSymbol[];
}

function finishContainer(container: Container) {
  if (!container.symbol) return;
  container.symbol.groups = groupSymbols(dedupeFields(container.members));
}

function closeFinished(stack: Container[], depth: number) {
  while (stack.length > 1 && stack[stack.length - 1].bodyDepth > depth) finishContainer(stack.pop()!);
}

const JS_SKIP = new Set(["if", "for", "while", "switch", "catch", "return", "throw", "else", "do", "try", "new", "typeof", "await", "yield", "break", "continue", "case", "delete", "import", "from", "super", "this", "class", "function", "const", "let", "var"]);

function stripJsExport(text: string): { text: string; isDefault: boolean } {
  let next = text.trim();
  let isDefault = false;
  if (next.startsWith("export ")) {
    next = next.slice(7).trimStart();
    if (next.startsWith("default ")) {
      isDefault = true;
      next = next.slice(8).trimStart();
    }
  }
  if (next.startsWith("declare ")) next = next.slice(8).trimStart();
  return { text: next, isDefault };
}

function parseJavaScript(source: string, options: ParseOptions = {}): ParseResult {
  const budget = options.budget ?? new Budget();
  const offset = options.lineOffset ?? 0;
  const lines = sourceLines(maskCode(source, false), offset);
  const file: Container = { kind: "file", name: "", bodyDepth: 0, symbol: null, members: [], enumDone: false };
  const stack: Container[] = [file];
  const held: { pending: PendingOpen | null } = { pending: null };

  const pushOpen = (open: PendingOpen, bodyDepth: number) => {
    stack.push({
      kind: open.kind,
      name: open.name,
      bodyDepth,
      symbol: open.symbol,
      members: open.members,
      enumDone: false,
    });
  };

  for (const line of lines) {
    if (budget.truncated) break;
    closeFinished(stack, line.depth);
    const pending = held.pending;
    if (pending && line.depth <= pending.baseDepth) {
      const brace = braceOnLine(line.raw, line.depth);
      if (brace && line.depth === pending.baseDepth) {
        if (brace.closed) harvestJs(brace.interior, line.line, pending, budget);
        else pushOpen(pending, brace.bodyDepth);
        held.pending = null;
        continue;
      }
      if (/^(?:extends|implements|where)\b/.test(line.text)) continue;
      if (line.text && !line.text.includes("{")) held.pending = null;
    }
    const container = stack[stack.length - 1];
    if (line.depth !== container.bodyDepth || !line.text || line.text === "{" || line.text.startsWith("}")) continue;
    readJsLine(line, container, stack, budget, (open) => { held.pending = open; });
  }
  while (stack.length > 1) finishContainer(stack.pop()!);
  return { groups: groupSymbols(dedupeFields(file.members)), truncated: budget.truncated };
}

function readJsLine(
  line: SourceLine,
  container: Container,
  stack: Container[],
  budget: Budget,
  setPending: (open: PendingOpen) => void,
) {
  const exported = stripJsExport(line.text);
  const text = exported.text;
  if (!text || /^import\b/.test(text) || /^export\s*\{/.test(line.text) || /^export\s+\*/.test(line.text) || /^export\s+type\s*\{/.test(line.text)) return;

  const fileLike = container.kind === "file" || container.kind === "namespace";
  if (fileLike || container.kind === "class") {
    const opened = matchJsContainer(text, exported.isDefault, line, container, budget, setPending, stack);
    if (opened) return;
  }
  if (fileLike) {
    readJsBinding(text, line.line, container.members, budget);
    return;
  }
  if (container.kind === "class") {
    const member = jsMember(text, line.line, container.name);
    if (member) remember(container.members, member, budget);
    return;
  }
  if (container.kind === "interface" || container.kind === "type") {
    const member = jsSignature(text, line.line);
    if (member) remember(container.members, member, budget);
    return;
  }
  if (container.kind === "enum") {
    const name = /^([A-Za-z_$][\w$]*)\s*(?:=|,|;|$)/.exec(text);
    if (name && !JS_SKIP.has(name[1])) {
      remember(container.members, symbol(name[1], "member", line.line), budget);
      return;
    }
    const member = jsMember(text, line.line, container.name);
    if (member && member.kind !== "field") remember(container.members, member, budget);
  }
}

function matchJsContainer(
  text: string,
  isDefault: boolean,
  line: SourceLine,
  container: Container,
  budget: Budget,
  setPending: (open: PendingOpen) => void,
  stack: Container[],
): boolean {
  const nestedOk = container.kind === "class" || container.kind === "namespace" || container.kind === "file";
  let kind: Container["kind"] | null = null;
  let name = "";
  const classMatch = /^(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)?/.exec(text);
  const interfaceMatch = /^interface\s+([A-Za-z_$][\w$]*)/.exec(text);
  const enumMatch = /^(?:const\s+)?enum\s+([A-Za-z_$][\w$]*)/.exec(text);
  const typeMatch = /^type\s+([A-Za-z_$][\w$]*)\s*(?:<[^=>{}]*>\s*)?=/.exec(text);
  const namespaceMatch = /^(?:namespace|module)\s+([A-Za-z_$][\w$]*)/.exec(text);
  const functionMatch = /^(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)?/.exec(text);

  if (classMatch && nestedOk) {
    kind = "class";
    name = classMatch[1] || (isDefault ? "default" : "(anonymous)");
  } else if (interfaceMatch && container.kind !== "class") {
    kind = "interface";
    name = interfaceMatch[1];
  } else if (enumMatch && container.kind !== "class") {
    kind = "enum";
    name = enumMatch[1];
  } else if (typeMatch && container.kind !== "class") {
    kind = "type";
    name = typeMatch[1];
  } else if (namespaceMatch && container.kind !== "class") {
    kind = "namespace";
    name = namespaceMatch[1];
  } else if (functionMatch && (container.kind === "file" || container.kind === "namespace") && (functionMatch[1] || isDefault)) {
    remember(container.members, symbol(functionMatch[1] || "default", "function", line.line), budget);
    return true;
  } else return false;

  const item = symbol(name, kind === "namespace" ? "namespace" : kind, line.line);
  if (!remember(container.members, item, budget)) return true;
  const extras: OutlineSymbol[] = [];
  const brace = braceOnLine(line.raw, line.depth);
  const open: PendingOpen = { kind, name, baseDepth: line.depth, symbol: item, members: extras };
  if (!brace) {
    if (kind === "type") return true;
    setPending(open);
    return true;
  }
  if (brace.closed) {
    if (kind === "type" || kind === "interface") harvestSignatures(brace.interior, line.line, extras, budget);
    else if (kind === "enum") harvestEnum(brace.interior, line.line, extras, budget);
    else harvestJs(brace.interior, line.line, open, budget);
    item.groups = groupSymbols(dedupeFields(extras));
    return true;
  }
  stack.push({ kind, name, bodyDepth: brace.bodyDepth, symbol: item, members: extras, enumDone: false });
  return true;
}

function readJsBinding(text: string, line: number, into: OutlineSymbol[], budget: Budget) {
  const head = /^(?:const|let|var)\s+([\s\S]+)$/.exec(text);
  if (!head) return;
  for (const part of splitTopComma(head[1])) {
    const piece = part.trim();
    const name = /^([A-Za-z_$][\w$]*)/.exec(piece)?.[1];
    if (!name) continue;
    const eq = assignmentIndex(piece);
    if (eq >= 0) {
      const rhs = piece.slice(eq + 1);
      remember(into, symbol(name, isFunctionValue(rhs) ? "function" : "field", line), budget);
      continue;
    }
    if (piece.slice(name.length).trimStart().startsWith(":")) remember(into, symbol(name, "field", line), budget);
  }
}

function assignmentIndex(input: string): number {
  let angle = 0;
  let paren = 0;
  let brace = 0;
  let bracket = 0;
  for (let i = 0; i < input.length; i += 1) {
    const char = input[i];
    if (char === "<") angle += 1;
    else if (char === ">") angle = Math.max(0, angle - 1);
    else if (char === "(") paren += 1;
    else if (char === ")") paren = Math.max(0, paren - 1);
    else if (char === "{") brace += 1;
    else if (char === "}") brace = Math.max(0, brace - 1);
    else if (char === "[") bracket += 1;
    else if (char === "]") bracket = Math.max(0, bracket - 1);
    else if (
      char === "="
      && angle === 0 && paren === 0 && brace === 0 && bracket === 0
      && input[i + 1] !== "=" && input[i + 1] !== ">"
      && input[i - 1] !== "=" && input[i - 1] !== "!" && input[i - 1] !== "<" && input[i - 1] !== ">"
    ) return i;
  }
  return -1;
}

function jsMember(text: string, line: number, className: string): OutlineSymbol | null {
  let rest = text.replace(/^(?:declare|public|private|protected|static|readonly|abstract|override|async|get|set)\s+/, "");
  let accessor = "";
  const accessorMatch = /^(get|set)\s+/.exec(text);
  if (accessorMatch) accessor = accessorMatch[1];
  while (/^(?:declare|public|private|protected|static|readonly|abstract|override|async)\s+/.test(rest)) {
    rest = rest.replace(/^(?:declare|public|private|protected|static|readonly|abstract|override|async)\s+/, "");
  }
  if (/^(?:get|set)\s+/.test(rest)) {
    accessor = rest.startsWith("get") ? "get" : "set";
    rest = rest.replace(/^(?:get|set)\s+/, "");
  }
  rest = rest.replace(/^\*\s*/, "");
  if (!rest || JS_SKIP.has(rest.split(/\s|\(|:|=/)[0] ?? "")) return null;
  if (/^constructor\s*\(/.test(rest) || (className && new RegExp(`^${className}\\s*\\(`).test(rest))) {
    return symbol("constructor", "constructor", line);
  }
  const paren = rest.indexOf("(");
  const eq = assignmentIndex(rest);
  const colon = rest.indexOf(":");
  const nameMatch = /^([#A-Za-z_$][\w$]*)/.exec(rest);
  if (!nameMatch) return null;
  const name = accessor ? `${accessor} ${nameMatch[1]}` : nameMatch[1];
  if (paren >= 0 && (eq < 0 || paren < eq) && (colon < 0 || paren < colon)) return symbol(name, "method", line);
  if (eq >= 0 || colon >= 0) {
    const rhs = eq >= 0 ? rest.slice(eq + 1) : "";
    return symbol(nameMatch[1], rhs && isFunctionValue(rhs) ? "method" : "field", line);
  }
  if (/^[#A-Za-z_$][\w$]*\s*;?\s*$/.test(rest)) return symbol(nameMatch[1], "field", line);
  return null;
}

function jsSignature(text: string, line: number): OutlineSymbol | null {
  const rest = text.replace(/^(?:readonly|public|private|protected|static|abstract)\s+/, "");
  const paren = rest.indexOf("(");
  const colon = rest.indexOf(":");
  const name = /^([A-Za-z_$][\w$]*)\s*\??/.exec(rest);
  if (!name || JS_SKIP.has(name[1])) return null;
  if (paren >= 0 && (colon < 0 || paren < colon)) return symbol(name[1], "method", line);
  if (colon >= 0) return symbol(name[1], "field", line);
  return null;
}

function harvestJs(interior: string, line: number, open: PendingOpen, budget: Budget) {
  const flat = interior.replace(/\{[^{}]*\}/g, " ");
  for (const part of flat.split(";")) {
    const piece = part.trim();
    if (!piece) continue;
    const member = open.kind === "enum"
      ? null
      : jsMember(piece, line, open.name);
    if (member) remember(open.members, member, budget);
  }
  if (open.kind === "enum") harvestEnum(interior, line, open.members, budget);
}

function harvestSignatures(interior: string, line: number, into: OutlineSymbol[], budget: Budget) {
  for (const part of interior.split(/[;\n]/)) {
    const member = jsSignature(part.trim(), line);
    if (member) remember(into, member, budget);
  }
}

function harvestEnum(interior: string, line: number, into: OutlineSymbol[], budget: Budget) {
  for (const part of splitTopComma(interior)) {
    const name = /^([A-Za-z_$][\w$]*)/.exec(part.trim());
    if (name && !JS_SKIP.has(name[1])) remember(into, symbol(name[1], "member", line), budget);
  }
}

const PY_SKIP = new Set(["if", "elif", "else", "for", "while", "with", "try", "except", "finally", "return", "yield", "assert", "raise", "pass", "del", "global", "nonlocal", "lambda", "import", "from", "as", "class", "def", "async", "await", "break", "continue", "and", "or", "not", "in", "is", "True", "False", "None"]);

function maskPython(source: string): string {
  const out: string[] = [];
  let mode: "code" | "line" | "s" | "d" | "ts" | "td" = "code";
  let i = 0;
  while (i < source.length) {
    const char = source[i];
    if (mode === "line") {
      if (char === "\n") {
        mode = "code";
        out.push("\n");
      } else out.push(" ");
      i += 1;
      continue;
    }
    if (mode !== "code") {
      const end = mode === "ts" ? '"""' : mode === "td" ? "'''" : mode === "s" ? '"' : "'";
      if (source.startsWith(end, i)) {
        for (let n = 0; n < end.length; n += 1) out.push(" ");
        i += end.length;
        mode = "code";
        continue;
      }
      if (char === "\\") {
        const escaped = source[i + 1];
        out.push(" ");
        if (escaped === "\n") out.push("\n");
        else if (escaped !== undefined) out.push(" ");
        i += escaped === undefined ? 1 : 2;
        continue;
      }
      out.push(char === "\n" ? "\n" : " ");
      i += 1;
      continue;
    }
    if (char === "#") {
      mode = "line";
      out.push(" ");
      i += 1;
      continue;
    }
    if (source.startsWith('"""', i)) {
      mode = "ts";
      out.push(" ", " ", " ");
      i += 3;
      continue;
    }
    if (source.startsWith("'''", i)) {
      mode = "td";
      out.push(" ", " ", " ");
      i += 3;
      continue;
    }
    if (char === '"' || char === "'") {
      mode = char === '"' ? "s" : "d";
      out.push(" ");
      i += 1;
      continue;
    }
    out.push(char);
    i += 1;
  }
  return out.join("");
}

function indentWidth(line: string): number {
  let width = 0;
  for (const char of line) {
    if (char === " ") width += 1;
    else if (char === "\t") width += 4;
    else break;
  }
  return width;
}

interface PyFrame {
  indent: number;
  symbol: OutlineSymbol;
  members: OutlineSymbol[];
}

function parsePython(source: string): ParseResult {
  const budget = new Budget();
  const rawLines = source.split("\n");
  const masked = maskPython(source).split("\n");
  const roots: OutlineSymbol[] = [];
  const stack: PyFrame[] = [];

  const closeTo = (indent: number) => {
    while (stack.length && indent <= stack[stack.length - 1].indent) {
      const frame = stack.pop()!;
      frame.symbol.groups = groupSymbols(dedupeFields(frame.members));
    }
  };

  const classFrame = () => [...stack].reverse().find((frame) => frame.symbol.kind === "class");

  for (let index = 0; index < masked.length; index += 1) {
    if (budget.truncated) break;
    const text = (masked[index] ?? "").trim();
    if (!text) continue;
    const indent = indentWidth(rawLines[index] ?? "");
    closeTo(indent);
    const classMatch = new RegExp(`^class\\s+(${PY_IDENT})`).exec(text);
    const defMatch = new RegExp(`^(?:async\\s+)?def\\s+(${PY_IDENT})`).exec(text);
    if (classMatch || defMatch) {
      const parent = [...stack].reverse().find((frame) => frame.indent < indent);
      const kind: OutlineKind = classMatch ? "class" : parent?.symbol.kind === "class" ? "method" : "function";
      const item = symbol((classMatch ?? defMatch)![1], kind, index + 1);
      const target = parent ? parent.members : roots;
      if (!remember(target, item, budget)) break;
      stack.push({ indent, symbol: item, members: [] });
      continue;
    }
    const selfMatch = new RegExp(`^self\\.(${PY_IDENT})\\s*(?::[^=]+)?=(?!=)`).exec(text);
    if (selfMatch) {
      const owner = classFrame();
      if (owner && !owner.members.some((member) => member.kind === "field" && member.name === selfMatch[1])) {
        remember(owner.members, symbol(selfMatch[1], "field", index + 1), budget);
      }
      continue;
    }
    const innermost = stack[stack.length - 1];
    if (innermost && (innermost.symbol.kind === "method" || innermost.symbol.kind === "function")) continue;
    const assigned = new RegExp(`^(${PY_IDENT})\\s*(?::\\s*[^=]+)?=(?!=)\\s*([\\s\\S]*)$`).exec(text);
    const annotated = new RegExp(`^(${PY_IDENT})\\s*:\\s*[^=]+$`).exec(text);
    const name = assigned?.[1] ?? annotated?.[1];
    if (!name || PY_SKIP.has(name)) continue;
    const inClass = innermost?.symbol.kind === "class" && indent > innermost.indent;
    if (!inClass && indent !== 0) continue;
    const rhs = assigned?.[2]?.trim() ?? "";
    const kind: OutlineKind = /^lambda\b/.test(rhs) ? (inClass ? "method" : "function") : "field";
    const target = inClass && innermost ? innermost.members : roots;
    remember(target, symbol(name, kind, index + 1), budget);
  }
  while (stack.length) {
    const frame = stack.pop()!;
    frame.symbol.groups = groupSymbols(dedupeFields(frame.members));
  }
  return { groups: groupSymbols(dedupeFields(roots)), truncated: budget.truncated };
}

const JAVA_MODIFIER = /^(?:public|private|protected|static|final|abstract|synchronized|native|strictfp|default|transient|volatile|sealed|non-sealed)\s+/;
const JAVA_SKIP = new Set(["if", "for", "while", "switch", "catch", "return", "throw", "else", "do", "try", "new", "assert", "break", "continue", "case", "super", "this", "package", "import", "class", "interface", "enum", "record"]);

function stripJavaPrefix(text: string): string {
  let next = text.trim();
  if (/^@interface\b/.test(next)) return next;
  while (next.startsWith("@")) {
    const annotation = /^@[\w.]+\s*(?:\([^)]*\))?\s*/.exec(next);
    if (!annotation) break;
    next = next.slice(annotation[0].length);
  }
  while (JAVA_MODIFIER.test(next)) next = next.replace(JAVA_MODIFIER, "");
  const generic = /^<(?:[^<>]|<[^<>]*>)*>\s*/.exec(next);
  if (generic) next = next.slice(generic[0].length);
  return next.trim();
}

function parseJava(source: string, options: ParseOptions = {}): ParseResult {
  const budget = options.budget ?? new Budget();
  const offset = options.lineOffset ?? 0;
  const lines = sourceLines(maskCode(source, true), offset);
  const file: Container = { kind: "file", name: "", bodyDepth: 0, symbol: null, members: [], enumDone: true };
  const stack: Container[] = [file];
  const held: { pending: PendingOpen | null } = { pending: null };

  for (const line of lines) {
    if (budget.truncated) break;
    closeFinished(stack, line.depth);
    const pending = held.pending;
    if (pending && line.depth <= pending.baseDepth) {
      const brace = braceOnLine(line.raw, line.depth);
      if (brace && line.depth === pending.baseDepth) {
        if (!brace.closed) {
          stack.push({
            kind: pending.kind,
            name: pending.name,
            bodyDepth: brace.bodyDepth,
            symbol: pending.symbol,
            members: pending.members,
            enumDone: pending.kind !== "enum",
          });
        }
        held.pending = null;
        continue;
      }
      if (/^(?:extends|implements|permits)\b/.test(stripJavaPrefix(line.text))) continue;
      if (line.text && !line.text.includes("{")) held.pending = null;
    }
    const container = stack[stack.length - 1];
    if (line.depth !== container.bodyDepth || !line.text || line.text === "{" || line.text.startsWith("}")) continue;
    readJavaLine(line, container, stack, budget, options.topLevelMembers === true, (open) => { held.pending = open; });
  }
  while (stack.length > 1) finishContainer(stack.pop()!);
  return { groups: groupSymbols(dedupeFields(file.members)), truncated: budget.truncated };
}

function readJavaLine(
  line: SourceLine,
  container: Container,
  stack: Container[],
  budget: Budget,
  topLevelMembers: boolean,
  setPending: (open: PendingOpen) => void,
) {
  const stripped = stripJavaPrefix(line.text);
  if (!stripped || /^(?:package|import)\b/.test(stripped)) return;
  const declaration = /^(?:@interface|class|interface|enum|record)\s+([A-Za-z_]\w*)/.exec(stripped);
  if (declaration && (container.kind === "file" || container.kind === "class" || container.kind === "interface")) {
    const keyword = declaration[0].startsWith("@interface") ? "interface" : declaration[0].split(/\s+/)[0];
    const kind: Container["kind"] = keyword === "class" || keyword === "record" ? "class" : keyword === "enum" ? "enum" : "interface";
    const outlineKind: OutlineKind = kind === "class" ? "class" : kind === "enum" ? "enum" : "interface";
    const item = symbol(declaration[1], outlineKind, line.line);
    if (!remember(container.members, item, budget)) return;
    const extras: OutlineSymbol[] = [];
    if (keyword === "record") {
      const params = /\(([^)]*)\)/.exec(stripped);
      for (const name of javaParamNames(params?.[1] ?? "")) {
        remember(extras, symbol(name, "field", line.line), budget);
      }
    }
    const brace = braceOnLine(line.raw, line.depth);
    if (!brace) {
      setPending({ kind, name: declaration[1], baseDepth: line.depth, symbol: item, members: extras });
      return;
    }
    if (brace.closed) {
      item.groups = groupSymbols(dedupeFields(extras));
      return;
    }
    stack.push({
      kind,
      name: declaration[1],
      bodyDepth: brace.bodyDepth,
      symbol: item,
      members: extras,
      enumDone: kind !== "enum",
    });
    return;
  }

  const memberOwner = container.kind === "class" || container.kind === "interface" || container.kind === "enum"
    || (container.kind === "file" && topLevelMembers);
  if (!memberOwner) return;
  if (container.kind === "enum" && !container.enumDone) {
    if (javaEnumConstantLine(line.text, stripped)) {
      for (const name of enumConstantNames(stripped)) remember(container.members, symbol(name, "member", line.line), budget);
      if (line.text.includes(";")) container.enumDone = true;
      return;
    }
    container.enumDone = true;
  }
  for (const member of javaMembers(stripped, line.line, container.name, container.kind === "interface")) {
    remember(container.members, member, budget);
  }
}

function javaEnumConstantLine(original: string, stripped: string): boolean {
  if (/^(?:public|private|protected|static|final|abstract|synchronized|native|strictfp|default|transient|volatile)\b/.test(original.trim())) return false;
  if (/^(?:void|int|long|short|byte|char|boolean|float|double|class|interface|record)\b/.test(stripped)) return false;
  if (/^[A-Z][\w.<>\[\]]*\s+[A-Za-z_]\w*\s*[=(;]/.test(stripped) && !/^[A-Z_][A-Z0-9_]*\s*\(/.test(stripped)) return false;
  return /^[A-Za-z_]\w*/.test(stripped);
}

function enumConstantNames(text: string): string[] {
  const names: string[] = [];
  for (const part of splitTopComma(text.replace(/;+\s*$/, ""))) {
    const name = /^([A-Za-z_]\w*)\s*(?:\(|$)/.exec(part.trim());
    if (name) names.push(name[1]);
  }
  return names;
}

function javaParamNames(params: string): string[] {
  const names: string[] = [];
  for (const part of splitTopComma(params)) {
    const tokens = part.trim().split(/\s+/);
    const last = tokens[tokens.length - 1]?.replace(/[\[\].]+$/g, "") ?? "";
    if (/^[A-Za-z_]\w*$/.test(last) && !JAVA_SKIP.has(last)) names.push(last);
  }
  return names;
}

function javaMembers(stripped: string, line: number, ownerName: string, preferMethod: boolean): OutlineSymbol[] {
  if (!stripped || JAVA_SKIP.has(stripped.split(/[\s.(]/)[0] ?? "")) return [];
  const callable = /([A-Za-z_]\w*)\s*\(/.exec(stripped);
  if (callable && !JAVA_SKIP.has(callable[1])) {
    const name = callable[1];
    if (ownerName && name === ownerName) return [symbol("constructor", "constructor", line)];
    if (preferMethod || /^(?:void|int|long|short|byte|char|boolean|float|double|[\w.<>,\[\]]+)\s+[A-Za-z_]\w*\s*\(/.test(stripped) || preferMethod) {
      return [symbol(name, "method", line)];
    }
  }
  if (stripped.includes("(")) return [];
  const typed = /^[\w.<>,\[\]?]+\s+(.+)$/.exec(stripped);
  if (!typed) return [];
  const names: OutlineSymbol[] = [];
  for (const part of splitTopComma(typed[1].replace(/;+\s*$/, ""))) {
    const name = /^([A-Za-z_]\w*)/.exec(part.trim());
    if (name && !JAVA_SKIP.has(name[1])) names.push(symbol(name[1], "field", line));
  }
  return names;
}

function parseJsp(source: string): ParseResult {
  const budget = new Budget();
  const symbols: OutlineSymbol[] = [];
  const declaration = /<%!([\s\S]*?)%>/g;
  let match: RegExpExecArray | null;
  while ((match = declaration.exec(source))) {
    const contentIndex = match.index + match[0].indexOf(match[1]);
    const offset = lineNumberAt(source, contentIndex) - 1;
    const result = parseJava(match[1], { budget, lineOffset: offset, topLevelMembers: true });
    for (const group of result.groups) symbols.push(...group.symbols);
  }
  const markup = source
    .replace(/<%[\s\S]*?%>/g, (block) => block.replace(/[^\n]/g, " "))
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, (block) => block.replace(/[^\n]/g, " "));
  symbols.push(...htmlHeadings(markup, budget));
  symbols.push(...scriptSymbols(source, budget));
  return { groups: groupSymbols(symbols), truncated: budget.truncated };
}

function parseHtml(source: string): ParseResult {
  const budget = new Budget();
  const markup = source.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, (block) => block.replace(/[^\n]/g, " "));
  const symbols = [...scriptSymbols(source, budget), ...htmlHeadings(markup, budget)];
  return { groups: groupSymbols(symbols), truncated: budget.truncated };
}

function scriptSymbols(source: string, budget: Budget): OutlineSymbol[] {
  const symbols: OutlineSymbol[] = [];
  const scripts = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = scripts.exec(source))) {
    const attrs = match[1] ?? "";
    const type = /type\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1]?.toLowerCase();
    if (type && type !== "text/javascript" && type !== "application/javascript" && type !== "module") continue;
    const contentIndex = match.index + match[0].indexOf(">") + 1;
    const offset = lineNumberAt(source, contentIndex) - 1;
    const result = parseJavaScript(match[2], { budget, lineOffset: offset });
    for (const group of result.groups) symbols.push(...group.symbols);
  }
  return symbols;
}

function htmlHeadings(source: string, budget: Budget): OutlineSymbol[] {
  const items: { name: string; line: number; level: number }[] = [];
  const headings = /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi;
  let match: RegExpExecArray | null;
  while ((match = headings.exec(source))) {
    const name = decodeEntities(match[2].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
    if (!name) continue;
    if (!budget.take()) break;
    items.push({ name: clip(name), line: lineNumberAt(source, match.index), level: Number(match[1]) });
  }
  return nestHeadings(items);
}

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, "\"")
    .replace(/&#39;|&apos;/gi, "'");
}

function nestHeadings(items: { name: string; line: number; level: number }[]): OutlineSymbol[] {
  const roots: OutlineSymbol[] = [];
  const stack: { level: number; symbol: OutlineSymbol }[] = [];
  for (const item of items) {
    const node = symbol(item.name, "heading", item.line);
    while (stack.length && stack[stack.length - 1].level >= item.level) stack.pop();
    if (stack.length) stack[stack.length - 1].symbol.children.push(node);
    else roots.push(node);
    stack.push({ level: item.level, symbol: node });
  }
  return roots;
}

function parseMarkdown(source: string): ParseResult {
  const budget = new Budget();
  const lines = source.split("\n");
  const items: { name: string; line: number; level: number }[] = [];
  let fenceChar = "";
  let fenceLength = 0;
  for (let index = 0; index < lines.length; index += 1) {
    if (budget.truncated) break;
    const line = lines[index];
    const fence = /^(\s{0,3})(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence && !/^\s{4,}/.test(line)) {
      const marker = fence[2][0];
      if (!fenceChar) {
        fenceChar = marker;
        fenceLength = fence[2].length;
      } else if (marker === fenceChar && fence[2].length >= fenceLength && fence[3].trim() === "") {
        fenceChar = "";
        fenceLength = 0;
      }
      continue;
    }
    if (fenceChar) continue;
    const atx = /^(\s{0,3})(#{1,6})\s+(\S.*?)\s*$/.exec(line);
    if (atx) {
      if (!budget.take()) break;
      items.push({ level: atx[2].length, name: atx[3].replace(/\s+#+\s*$/, "").trim(), line: index + 1 });
      continue;
    }
    const underline = lines[index + 1];
    if (underline && line.trim() && /^(\s{0,3})(?:=+|-+)\s*$/.test(underline)) {
      const marks = underline.trim();
      if (marks.length >= 3 && /^(?:=+|-+)$/.test(marks)) {
        if (!budget.take()) break;
        items.push({ level: marks.startsWith("=") ? 1 : 2, name: line.trim(), line: index + 1 });
        index += 1;
      }
    }
  }
  const roots = nestHeadings(items);
  return { groups: roots.length ? [{ category: "Headings", symbols: roots }] : [], truncated: budget.truncated };
}

const NESTING_AT_RULE = /^@(?:media|supports|container|layer|document|scope|keyframes)\b/i;

function parseCss(source: string): ParseResult {
  const budget = new Budget();
  const masked = maskCode(source, true);
  const symbols: OutlineSymbol[] = [];
  interface Frame { closeDepth: number; symbol: OutlineSymbol; selectors: OutlineSymbol[] }
  const frames: Frame[] = [];
  let depth = 0;
  let capture = true;
  let prelude = "";
  let preludeLine = 1;
  let line = 1;

  const emit = (text: string, atLine: number) => {
    const cleaned = clip(text);
    if (!cleaned) return;
    if (NESTING_AT_RULE.test(cleaned)) {
      const item = symbol(cleaned, "at-rule", atLine);
      const bucket = frames.length ? frames[frames.length - 1].selectors : symbols;
      if (!remember(bucket, item, budget)) return;
      frames.push({ closeDepth: depth, symbol: item, selectors: [] });
      return;
    }
    const bucket = frames.length ? frames[frames.length - 1].selectors : symbols;
    for (const part of splitTopComma(cleaned)) {
      const selector = clip(part);
      if (!selector || selector.startsWith("@")) continue;
      remember(bucket, symbol(selector, classifySelector(selector), atLine), budget);
    }
  };

  for (let index = 0; index < masked.length; index += 1) {
    const char = masked[index];
    if (char === "\n") {
      line += 1;
      if (capture) prelude += "\n";
      continue;
    }
    if (char === "{") {
      if (capture) {
        const text = prelude;
        const atLine = preludeLine;
        prelude = "";
        emit(text, atLine);
      }
      depth += 1;
      const frame = frames[frames.length - 1];
      capture = frame ? depth === frame.closeDepth + 1 : false;
      if (capture) preludeLine = line;
      continue;
    }
    if (char === "}") {
      depth = Math.max(0, depth - 1);
      const frame = frames[frames.length - 1];
      if (frame && depth === frame.closeDepth) {
        frames.pop();
        frame.symbol.groups = groupSymbols(frame.selectors);
      }
      const current = frames[frames.length - 1];
      capture = current ? depth === current.closeDepth + 1 : depth === 0;
      prelude = "";
      preludeLine = line;
      continue;
    }
    if (capture) {
      if (!prelude.trim()) preludeLine = line;
      prelude += char;
    }
  }
  const tail = prelude.trim();
  if (tail.startsWith("@")) emit(tail, preludeLine);
  return { groups: groupSymbols(symbols), truncated: budget.truncated };
}

function classifySelector(selector: string): OutlineKind {
  if (/(^|[^\w-])#[\w-]/.test(selector)) return "id";
  if (/(^|[^\w-])\.[\w-]/.test(selector)) return "class-selector";
  return "element";
}

function parseJson(source: string): ParseResult {
  try {
    JSON.parse(source);
  } catch {
    return { groups: [], truncated: false };
  }
  const budget = new Budget();
  let index = 0;
  let line = 1;

  const skip = () => {
    while (index < source.length) {
      const char = source[index];
      if (char === "\n") {
        line += 1;
        index += 1;
        continue;
      }
      if (char === " " || char === "\t" || char === "\r") {
        index += 1;
        continue;
      }
      break;
    }
  };
  const readString = () => {
    index += 1;
    let value = "";
    while (index < source.length) {
      const char = source[index];
      index += 1;
      if (char === "\\") {
        value += source[index] ?? "";
        index += 1;
        continue;
      }
      if (char === '"') break;
      if (char === "\n") line += 1;
      value += char;
    }
    return value;
  };
  const skipContainer = (open: "{" | "[") => {
    const closers = [open === "{" ? "}" : "]"];
    while (closers.length && index < source.length) {
      const char = source[index];
      if (char === '"') {
        readString();
        continue;
      }
      if (char === "{") {
        closers.push("}");
        index += 1;
        continue;
      }
      if (char === "[") {
        closers.push("]");
        index += 1;
        continue;
      }
      if (char === closers[closers.length - 1]) {
        closers.pop();
        index += 1;
        continue;
      }
      if (char === "\n") line += 1;
      index += 1;
    }
  };
  const skipValue = () => {
    skip();
    const char = source[index];
    if (char === '"') {
      readString();
      return;
    }
    if (char === "{" || char === "[") {
      index += 1;
      skipContainer(char);
      return;
    }
    while (index < source.length && !/[\s,\]}]/.test(source[index])) index += 1;
  };
  const parseObject = (record: boolean, depth = 0): OutlineSymbol[] => {
    const fields: OutlineSymbol[] = [];
    while (index < source.length) {
      skip();
      if (source[index] === "}") {
        index += 1;
        break;
      }
      if (source[index] !== '"') break;
      const keyLine = line;
      const key = readString();
      skip();
      if (source[index] === ":") index += 1;
      skip();
      if (record && depth <= 6) {
        const node = symbol(key || "(empty)", "field", keyLine);
        if (remember(fields, node, budget)) {
          if (source[index] === "{") {
            index += 1;
            node.groups = groupSymbols(parseObject(true, depth + 1));
          } else if (source[index] === "[") {
            index += 1;
            const items = parseArray(true, depth + 1);
            if (items.length) node.groups = groupSymbols(items);
          } else skipValue();
        } else skipValue();
      } else skipValue();
      skip();
      if (source[index] === ",") index += 1;
    }
    return fields;
  };
  const parseArray = (record: boolean, depth = 0): OutlineSymbol[] => {
    const items: OutlineSymbol[] = [];
    let itemIndex = 0;
    while (index < source.length) {
      skip();
      if (source[index] === "]") {
        index += 1;
        break;
      }
      if (record && source[index] === "{" && depth <= 6 && itemIndex < 30) {
        const itemLine = line;
        index += 1;
        const node = symbol(`[${itemIndex}]`, "field", itemLine);
        if (remember(items, node, budget)) node.groups = groupSymbols(parseObject(true, depth + 1));
        else skipContainer("{");
      } else skipValue();
      itemIndex += 1;
      skip();
      if (source[index] === ",") index += 1;
    }
    return items;
  };

  skip();
  if (source[index] === "{") {
    index += 1;
    return { groups: groupSymbols(parseObject(true)), truncated: budget.truncated };
  }
  if (source[index] === "[") {
    index += 1;
    return { groups: groupSymbols(parseArray(true)), truncated: budget.truncated };
  }
  return { groups: [], truncated: false };
}

const PARSERS: Record<string, (source: string) => ParseResult> = {
  py: parsePython,
  js: parseJavaScript,
  jsx: parseJavaScript,
  mjs: parseJavaScript,
  cjs: parseJavaScript,
  ts: parseJavaScript,
  tsx: parseJavaScript,
  mts: parseJavaScript,
  cts: parseJavaScript,
  java: parseJava,
  jsp: parseJsp,
  md: parseMarkdown,
  markdown: parseMarkdown,
  json: parseJson,
  html: parseHtml,
  htm: parseHtml,
  css: parseCss,
};
