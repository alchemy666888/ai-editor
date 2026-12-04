import type { FileSystemDirectoryHandleLike, FileSystemFileHandleLike } from "./types";

export const WORKSPACE_FILE_LIMIT = 5000;

const SKIPPED_DIRECTORIES = new Set(["node_modules", ".git", ".next", "dist", "coverage", ".turbo", ".cache", "out"]);

export interface WorkspaceFile {
  relativePath: string;
  name: string;
  handle?: FileSystemFileHandleLike;
  file?: File;
}

export interface IndexResult {
  files: WorkspaceFile[];
  truncated: boolean;
}

type DirectoryEntry = FileSystemFileHandleLike | FileSystemDirectoryHandleLike;

function isDirectory(entry: DirectoryEntry): entry is FileSystemDirectoryHandleLike {
  if (entry.kind === "directory") return true;
  if (entry.kind === "file") return false;
  const candidate = entry as FileSystemDirectoryHandleLike;
  return (typeof candidate.values === "function" || typeof candidate.entries === "function") && typeof (entry as FileSystemFileHandleLike).getFile !== "function";
}

async function* childrenOf(directory: FileSystemDirectoryHandleLike): AsyncGenerator<DirectoryEntry> {
  if (typeof directory.values === "function") {
    yield* directory.values();
    return;
  }
  if (typeof directory.entries === "function") {
    for await (const [, entry] of directory.entries()) yield entry;
  }
}

export async function indexDirectory(root: FileSystemDirectoryHandleLike, maxFiles = WORKSPACE_FILE_LIMIT): Promise<IndexResult> {
  const files: WorkspaceFile[] = [];
  let truncated = false;

  async function walk(directory: FileSystemDirectoryHandleLike, prefix: string) {
    if (truncated) return;
    for await (const entry of childrenOf(directory)) {
      if (files.length >= maxFiles) {
        truncated = true;
        return;
      }
      const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (isDirectory(entry)) {
        if (SKIPPED_DIRECTORIES.has(entry.name)) continue;
        await walk(entry, relativePath);
        continue;
      }
      if (typeof entry.getFile === "function") {
        files.push({ relativePath, name: entry.name, handle: entry });
      }
    }
  }

  await walk(root, "");
  files.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  return { files, truncated };
}

export function filesFromLocalFolder(files: File[]): { name: string; files: WorkspaceFile[]; truncated: boolean } | null {
  if (!files.length) return null;
  const firstPath = files[0].webkitRelativePath || files[0].name;
  const rootName = firstPath.split(/[/\\]/)[0] || "Folder";
  const mapped = files.flatMap((file) => {
    const full = (file.webkitRelativePath || file.name).replaceAll("\\", "/");
    const parts = full.split("/").filter(Boolean);
    const relativeParts = parts.length > 1 && parts[0] === rootName ? parts.slice(1) : parts;
    if (relativeParts.some((part) => SKIPPED_DIRECTORIES.has(part))) return [];
    const name = relativeParts[relativeParts.length - 1] || file.name;
    return [{ relativePath: relativeParts.join("/") || name, name, file }];
  });
  mapped.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  return { name: rootName, files: mapped.slice(0, WORKSPACE_FILE_LIMIT), truncated: mapped.length > WORKSPACE_FILE_LIMIT };
}

export async function directoryPermission(handle: FileSystemDirectoryHandleLike): Promise<"granted" | "prompt" | "denied" | "unknown"> {
  const readable = typeof handle.values === "function" || typeof handle.entries === "function";
  if (!readable) return "unknown";
  if (typeof handle.queryPermission !== "function") return "granted";
  try {
    const write = await handle.queryPermission({ mode: "readwrite" });
    if (write === "granted") return "granted";
    return await handle.queryPermission({ mode: "read" });
  } catch {
    return "unknown";
  }
}

export async function requestDirectoryAccess(handle: FileSystemDirectoryHandleLike) {
  if (typeof handle.requestPermission !== "function") return typeof handle.values === "function" || typeof handle.entries === "function";
  try {
    if (await handle.requestPermission({ mode: "readwrite" }) === "granted") return true;
    return await handle.requestPermission({ mode: "read" }) === "granted";
  } catch {
    return false;
  }
}

export interface PersistedWorkspace {
  id: string;
  name: string;
  handle: FileSystemDirectoryHandleLike;
}

const DB_NAME = "notepad-web-workspaces";
const STORE = "folders";
const KEY = "handles";

function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function saveWorkspaceRecords(records: PersistedWorkspace[]) {
  const db = await database();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(records, KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function loadWorkspaceRecords(): Promise<PersistedWorkspace[]> {
  const db = await database();
  const result = await new Promise<PersistedWorkspace[]>((resolve, reject) => {
    const request = db.transaction(STORE).objectStore(STORE).get(KEY);
    request.onsuccess = () => resolve(request.result ?? []);
    request.onerror = () => reject(request.error);
  });
  db.close();
  return result;
}
