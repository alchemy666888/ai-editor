import { createTerminalSession, listTerminalSessions, TerminalRequestError } from "@/lib/terminal/sessions";

export const dynamic = "force-dynamic";

function errorResponse(error: unknown) {
  if (error instanceof TerminalRequestError) {
    return Response.json({ error: error.message }, { status: error.status });
  }
  return Response.json({ error: "Could not start a terminal." }, { status: 500 });
}

export function GET() {
  return Response.json({ sessions: listTerminalSessions() });
}

export async function POST(request: Request) {
  let cols: number | undefined;
  let rows: number | undefined;
  const text = await request.text();
  if (text.trim()) {
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return Response.json({ error: "Invalid JSON." }, { status: 400 });
    }
    if (!body || typeof body !== "object") return Response.json({ error: "Invalid body." }, { status: 400 });
    const record = body as { cols?: unknown; rows?: unknown };
    if (record.cols !== undefined) cols = Number(record.cols);
    if (record.rows !== undefined) rows = Number(record.rows);
  }
  try {
    return Response.json(createTerminalSession({ cols, rows }), { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
