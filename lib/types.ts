import type { EditorState } from "@codemirror/state";

export type LanguageId =
  | "text"
  | "javascript"
  | "typescript"
  | "json"
  | "html"
  | "css"
  | "java"
  | "xml"
  | "sql"
  | "shell"
  | "markdown"
  | "python"
  | "jsp";
export type LineEnding = "LF" | "CRLF" | "Mixed";
export type Encoding = "UTF-8" | "UTF-8 BOM" | "Unsupported";

export interface FileSystemFileHandleLike {
  kind?: "file";
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{ write(data: Uint8Array): Promise<void>; close(): Promise<void>; abort?(): Promise<void> }>;
}

export interface FileSystemDirectoryHandleLike {
  kind?: "directory";
  name: string;
  values?: () => AsyncIterable<FileSystemFileHandleLike | FileSystemDirectoryHandleLike>;
  entries?: () => AsyncIterable<[string, FileSystemFileHandleLike | FileSystemDirectoryHandleLike]>;
  queryPermission?: (descriptor?: { mode?: "read" | "readwrite" }) => Promise<PermissionState>;
  requestPermission?: (descriptor?: { mode?: "read" | "readwrite" }) => Promise<PermissionState>;
  isSameEntry?: (other: FileSystemDirectoryHandleLike) => Promise<boolean>;
}

export interface DocumentTab {
  id: string;
  name: string;
  pathHint?: string;
  state: EditorState;
  savedText: string;
  dirty: boolean;
  recovered: boolean;
  encoding: Encoding;
  lineEnding: LineEnding;
  language: LanguageId;
  handle?: FileSystemFileHandleLike;
  workspaceId?: string;
  relativePath?: string;
  scrollTop: number;
  originalBytes?: Uint8Array;
  notice?: string;
}

export interface RecoveredDocument {
  id: string;
  name: string;
  text: string;
  savedText: string;
  dirty: boolean;
  encoding: Encoding;
  lineEnding: LineEnding;
  language: LanguageId;
  selection: { anchor: number; head: number };
  scrollTop: number;
  recovered: boolean;
}
