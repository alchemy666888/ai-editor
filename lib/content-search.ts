import { compileSearch } from "./search";
import { pathContainsSkippedDirectory } from "./workspaces";

export const CONTENT_SEARCH_HIT_LIMIT = 400;
export const CONTENT_SEARCH_BATCH_SIZE = 16;
export const CONTENT_SEARCH_MAX_BYTES = 1_048_576;

export interface ContentFileRef {
  workspaceId: string;
  workspaceName: string;
  relativePath: string;
}

export interface ContentSearchScope {
  workspaceId?: string;
  folder?: string;
}

export interface ContentHit {
  workspaceId: string;
  workspaceName: string;
  relativePath: string;
  line: number;
  column: number;
  preview: string;
  from: number;
  to: number;
}

export interface ContentRead {
  text?: string;
  skip?: boolean;
}

export interface ContentSearchSnapshot {
  hits: ContentHit[];
  scanned: number;
  total: number;
  skipped: number;
  truncated: boolean;
  done: boolean;
}

export type CompiledContentQuery =
  | { expression: RegExp }
  | { empty: true }
  | { error: string };

const PREVIEW_LIMIT = 200;

export function normalizeFolder(folder: string) {
  return folder.trim().replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
}

export function fileInFolder(relativePath: string, folder: string) {
  const prefix = normalizeFolder(folder);
  if (!prefix) return true;
  return relativePath.replaceAll("\\", "/").startsWith(`${prefix}/`);
}

export function filesInScope<T extends ContentFileRef>(files: T[], scope: ContentSearchScope): T[] {
  const workspaceId = scope.workspaceId && scope.workspaceId !== "all" ? scope.workspaceId : "";
  return files.filter((file) => {
    if (pathContainsSkippedDirectory(file.relativePath)) return false;
    if (workspaceId && file.workspaceId !== workspaceId) return false;
    return fileInFolder(file.relativePath, scope.folder ?? "");
  });
}

export function compileContentQuery(options: { query: string; regex: boolean; caseSensitive: boolean }): CompiledContentQuery {
  if (!options.query.trim()) return { empty: true };
  try {
    return { expression: compileSearch({ ...options, wholeWord: false, wrap: false }) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

function previewOf(line: string, matchIndex: number) {
  if (line.length <= PREVIEW_LIMIT) return line;
  const start = Math.max(0, Math.min(matchIndex - 60, line.length - PREVIEW_LIMIT));
  const end = start + PREVIEW_LIMIT;
  return `${start > 0 ? "…" : ""}${line.slice(start, end)}${end < line.length ? "…" : ""}`;
}

export function hitsInText(text: string, expression: RegExp, file: ContentFileRef, limit: number): { hits: ContentHit[]; limited: boolean } {
  if (limit <= 0) return { hits: [], limited: false };
  const hits: ContentHit[] = [];
  const lines = text.split("\n");
  let offset = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    expression.lastIndex = 0;
    const match = expression.exec(line);
    if (match && match[0].length >= 0) {
      hits.push({
        workspaceId: file.workspaceId,
        workspaceName: file.workspaceName,
        relativePath: file.relativePath,
        line: index + 1,
        column: match.index + 1,
        preview: previewOf(line, match.index),
        from: offset + match.index,
        to: offset + match.index + match[0].length,
      });
      if (hits.length >= limit) return { hits, limited: index < lines.length - 1 };
    }
    offset += line.length + 1;
  }
  return { hits, limited: false };
}

export function textFromBytes(bytes: Uint8Array): ContentRead {
  if (bytes.byteLength > CONTENT_SEARCH_MAX_BYTES) return { skip: true };
  for (let index = 0; index < bytes.length; index += 1) {
    if (bytes[index] === 0) return { skip: true };
  }
  try {
    let decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (decoded.charCodeAt(0) === 0xfeff) decoded = decoded.slice(1);
    return { text: decoded.replace(/\r\n/g, "\n").replace(/\r/g, "\n") };
  } catch {
    return { skip: true };
  }
}

function defaultYield() {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

export async function searchContents(
  files: ContentFileRef[],
  expression: RegExp,
  read: (file: ContentFileRef) => Promise<ContentRead>,
  hooks: {
    signal?: AbortSignal;
    hitLimit?: number;
    batchSize?: number;
    onUpdate?: (snapshot: ContentSearchSnapshot) => void;
    yieldNow?: () => Promise<void>;
  } = {},
): Promise<ContentSearchSnapshot> {
  const hitLimit = hooks.hitLimit ?? CONTENT_SEARCH_HIT_LIMIT;
  const batchSize = Math.max(1, hooks.batchSize ?? CONTENT_SEARCH_BATCH_SIZE);
  const yieldNow = hooks.yieldNow ?? defaultYield;
  const signal = hooks.signal;
  const matcher = new RegExp(expression.source, expression.flags.includes("g") ? expression.flags : `${expression.flags}g`);
  const hits: ContentHit[] = [];
  let scanned = 0;
  let skipped = 0;
  let truncated = false;
  let announced = false;

  const snapshot = (done: boolean): ContentSearchSnapshot => ({
    hits: hits.slice(),
    scanned,
    total: files.length,
    skipped,
    truncated,
    done,
  });

  const publish = async (done: boolean) => {
    if (signal?.aborted) return;
    hooks.onUpdate?.(snapshot(done));
    if (!done) await yieldNow();
  };

  for (const file of files) {
    if (signal?.aborted) return snapshot(false);
    let loaded: ContentRead;
    try {
      loaded = await read(file);
    } catch {
      loaded = { skip: true };
    }
    if (signal?.aborted) return snapshot(false);
    scanned += 1;
    let limited = false;
    if (loaded.skip || loaded.text == null) {
      skipped += 1;
    } else {
      try {
        const found = hitsInText(loaded.text, matcher, file, hitLimit - hits.length);
        hits.push(...found.hits);
        limited = found.limited;
      } catch {
        skipped += 1;
      }
    }
    if (hits.length >= hitLimit) {
      truncated = limited || scanned < files.length;
      await publish(true);
      return snapshot(true);
    }
    const shouldPause = scanned % batchSize === 0 || (!announced && hits.length > 0);
    if (hits.length > 0) announced = true;
    if (shouldPause) {
      await publish(false);
      if (signal?.aborted) return snapshot(false);
    }
  }

  await publish(true);
  return snapshot(true);
}
