import {
  closeTerminalSession,
  getTerminalSession,
  isTerminalId,
  resizeTerminal,
  TerminalRequestError,
  writeTerminal,
} from "@/lib/terminal/sessions";

export const dynamic = "force-dynamic";

type TerminalAction = { type?: unknown; data?: unknown; cols?: unknown; rows?: unknown };

function errorResponse(error: unknown) {
  if (error instanceof TerminalRequestError) {
    return Response.json({ error: error.message }, { status: error.status });
  }
  return Response.json({ error: "Terminal request failed." }, { status: 500 });
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!isTerminalId(id) || !getTerminalSession(id)) {
    return Response.json({ error: "No terminal session." }, { status: 404 });
  }
  let body: TerminalAction;
  try {
    body = await request.json() as TerminalAction;
  } catch {
    return Response.json({ error: "Invalid JSON." }, { status: 400 });
  }
  try {
    if (body.type === "close") {
      closeTerminalSession(id);
      return Response.json({ ok: true });
    }
    if (body.type === "input") {
      if (typeof body.data !== "string") return Response.json({ error: "Input must be text." }, { status: 400 });
      const wrote = writeTerminal(id, body.data);
      return Response.json({ ok: wrote }, { status: wrote ? 200 : 409 });
    }
    if (body.type === "resize") {
      const resized = resizeTerminal(id, Number(body.cols), Number(body.rows));
      return Response.json({ ok: resized }, { status: resized ? 200 : 409 });
    }
    return Response.json({ error: "Unknown terminal action." }, { status: 400 });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!isTerminalId(id)) return Response.json({ error: "No terminal session." }, { status: 404 });
  const closed = closeTerminalSession(id);
  return Response.json({ ok: closed }, { status: closed ? 200 : 404 });
}
