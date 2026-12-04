import type { Encoding, LanguageId, LineEnding } from "./types";

const BOM = new Uint8Array([0xef, 0xbb, 0xbf]);

export function detectLanguage(name: string): LanguageId {
  const ext = name.toLowerCase().split(".").pop();
  if (ext === "js" || ext === "jsx" || ext === "mjs" || ext === "cjs") return "javascript";
  if (ext === "ts" || ext === "tsx" || ext === "mts" || ext === "cts") return "typescript";
  if (ext === "json") return "json";
  if (ext === "html" || ext === "htm") return "html";
  if (ext === "css") return "css";
  return "text";
}

export function detectLineEnding(text: string): LineEnding {
  const crlf = (text.match(/\r\n/g) ?? []).length;
  const lf = (text.match(/(?<!\r)\n/g) ?? []).length;
  if (crlf && lf) return "Mixed";
  return crlf ? "CRLF" : "LF";
}

export function decodeFile(bytes: Uint8Array): {
  text: string;
  encoding: Encoding;
  lineEnding: LineEnding;
  notice?: string;
} {
  const hasBom = bytes.length >= 3 && BOM.every((byte, index) => bytes[index] === byte);
  const body = hasBom ? bytes.slice(3) : bytes;
  try {
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(body);
    const lineEnding = detectLineEnding(decoded);
    const text = decoded.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    return {
      text,
      encoding: hasBom ? "UTF-8 BOM" : "UTF-8",
      lineEnding,
      notice: lineEnding === "Mixed" ? "Mixed line endings detected. Choose a uniform format before overwriting." : undefined,
    };
  } catch {
    const decoded = new TextDecoder("utf-8").decode(body);
    return {
      text: decoded.replace(/\r\n/g, "\n").replace(/\r/g, "\n"),
      encoding: "Unsupported",
      lineEnding: detectLineEnding(decoded),
      notice: "This file is not valid UTF-8. It is open as a draft; saving requires explicit UTF-8 conversion.",
    };
  }
}

export function stableFidelity(encoding: Encoding, lineEnding: LineEnding): { encoding: Exclude<Encoding, "Unsupported">; lineEnding: Exclude<LineEnding, "Mixed"> } | null {
  if (encoding === "Unsupported" || lineEnding === "Mixed") return null;
  return {
    encoding: encoding === "UTF-8 BOM" ? "UTF-8 BOM" : "UTF-8",
    lineEnding: lineEnding === "CRLF" ? "CRLF" : "LF",
  };
}

export function encodeDocument(text: string, encoding: Exclude<Encoding, "Unsupported">, lineEnding: Exclude<LineEnding, "Mixed">): Uint8Array {
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const output = lineEnding === "CRLF" ? normalized.replace(/\n/g, "\r\n") : normalized;
  const bytes = new TextEncoder().encode(output);
  if (encoding === "UTF-8") return bytes;
  const withBom = new Uint8Array(BOM.length + bytes.length);
  withBom.set(BOM);
  withBom.set(bytes, BOM.length);
  return withBom;
}
