import type { NextRequest } from "next/server";
import {
  abortOperation,
  commitChanges,
  continueOperation,
  GitCommandError,
  pullRemote,
  pushRemote,
  readConflict,
  readGitStatus,
  resolveConflict,
  suggestWorkspaceRoot,
} from "@/lib/git";

export const runtime = "nodejs";

function gitError(error: unknown) {
  if (error instanceof GitCommandError) return Response.json({ error: error.message }, { status: 400 });
  console.error(error);
  return Response.json({ error: "Git could not complete that request." }, { status: 500 });
}

function asRecord(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new GitCommandError("Missing Git request.");
  }
  return value as Record<string, unknown>;
}

function stringList(value: unknown) {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new GitCommandError("Choose the files to commit.");
  }
  return value;
}

function resolveMode(value: unknown): "ours" | "theirs" | "manual" {
  if (value === "ours" || value === "theirs" || value === "manual") return value;
  throw new GitCommandError("Choose how to resolve the conflict.");
}

export async function GET(request: NextRequest) {
  try {
    const suggestedRoot = await suggestWorkspaceRoot(request.nextUrl.searchParams.get("name") ?? "");
    return Response.json({ suggestedRoot });
  } catch (error) {
    return gitError(error);
  }
}

export async function POST(request: Request) {
  try {
    const input = asRecord(await request.json());
    const root = typeof input.root === "string" ? input.root : "";
    switch (input.action) {
      case "status":
        return Response.json({ status: await readGitStatus(root) });
      case "commit":
        return Response.json(await commitChanges(root, typeof input.message === "string" ? input.message : "", stringList(input.paths)));
      case "pull":
        return Response.json(await pullRemote(root));
      case "push":
        return Response.json(await pushRemote(root));
      case "read":
        return Response.json({ file: await readConflict(root, typeof input.path === "string" ? input.path : "") });
      case "resolve":
        return Response.json(await resolveConflict(root, typeof input.path === "string" ? input.path : "", resolveMode(input.mode), typeof input.text === "string" ? input.text : undefined));
      case "abort":
        return Response.json(await abortOperation(root));
      case "continue":
        return Response.json(await continueOperation(root));
      default:
        return Response.json({ error: "Unknown Git action." }, { status: 400 });
    }
  } catch (error) {
    if (error instanceof SyntaxError) return Response.json({ error: "The request was not valid JSON." }, { status: 400 });
    return gitError(error);
  }
}
