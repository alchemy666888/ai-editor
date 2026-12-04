import type { GitChange } from "./git-types";

export interface ParsedPorcelain {
  branch: string;
  detached: boolean;
  upstream?: string;
  ahead: number;
  behind: number;
  changes: GitChange[];
}

function splitFields(record: string, count: number) {
  const parts = record.split(" ");
  if (parts.length <= count) return parts;
  return [...parts.slice(0, count - 1), parts.slice(count - 1).join(" ")];
}

function side(code: string | undefined) {
  if (!code || code === "." || code === " ") return " ";
  return code;
}

export function parsePorcelainV2(text: string): ParsedPorcelain {
  const records = text.split("\0");
  const changes: GitChange[] = [];
  let branch = "";
  let detached = false;
  let upstream: string | undefined;
  let ahead = 0;
  let behind = 0;

  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    if (!record) continue;
    if (record.startsWith("# ")) {
      const body = record.slice(2);
      if (body.startsWith("branch.head ")) {
        const head = body.slice("branch.head ".length);
        if (head === "(detached)") {
          detached = true;
          branch = "HEAD";
        } else {
          branch = head;
        }
      } else if (body.startsWith("branch.upstream ")) {
        upstream = body.slice("branch.upstream ".length);
      } else if (body.startsWith("branch.ab ")) {
        const match = /^\+(\d+) -(\d+)$/.exec(body.slice("branch.ab ".length));
        if (match) {
          ahead = Number(match[1]);
          behind = Number(match[2]);
        }
      }
      continue;
    }
    if (record.startsWith("? ")) {
      changes.push({ path: record.slice(2), staged: " ", unstaged: "?", untracked: true, conflict: false });
      continue;
    }
    if (record.startsWith("! ")) continue;
    if (record.startsWith("1 ")) {
      const fields = splitFields(record, 9);
      const xy = fields[1] ?? "..";
      changes.push({
        path: fields[8] ?? "",
        staged: side(xy[0]),
        unstaged: side(xy[1]),
        untracked: false,
        conflict: false,
      });
      continue;
    }
    if (record.startsWith("2 ")) {
      const fields = splitFields(record, 10);
      const xy = fields[1] ?? "..";
      const originalPath = records[index + 1] ?? "";
      index += 1;
      changes.push({
        path: fields[9] ?? "",
        originalPath,
        staged: side(xy[0]),
        unstaged: side(xy[1]),
        untracked: false,
        conflict: false,
      });
      continue;
    }
    if (record.startsWith("u ")) {
      const fields = splitFields(record, 11);
      const xy = fields[1] ?? "UU";
      changes.push({
        path: fields[10] ?? "",
        staged: xy[0] ?? "U",
        unstaged: xy[1] ?? "U",
        untracked: false,
        conflict: true,
        conflictCode: xy,
      });
    }
  }

  return { branch, detached, upstream, ahead, behind, changes: changes.filter((change) => change.path) };
}
