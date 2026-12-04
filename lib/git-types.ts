export type GitHost = "github" | "gitlab" | "other";

export type GitOperation = "merge" | "rebase" | "cherry-pick" | "revert";

export interface GitRemoteInfo {
  name: string;
  url: string;
  host: GitHost;
  label: string;
}

export interface GitChange {
  path: string;
  originalPath?: string;
  /** Index status. A space means the staged side is unchanged. */
  staged: string;
  /** Work tree status. A space means the unstaged side is unchanged. */
  unstaged: string;
  untracked: boolean;
  conflict: boolean;
  conflictCode?: string;
}

export interface GitStatus {
  root: string;
  branch: string;
  detached: boolean;
  upstream?: string;
  ahead: number;
  behind: number;
  remote?: GitRemoteInfo;
  changes: GitChange[];
  operation?: GitOperation;
}

export interface GitActionResult {
  status: GitStatus;
  output: string;
}

export interface GitConflictFile {
  path: string;
  binary: boolean;
  truncated: boolean;
  text?: string;
}
