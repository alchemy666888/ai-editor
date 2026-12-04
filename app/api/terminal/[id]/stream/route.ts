import { attachTerminalStream, getTerminalSession, isTerminalId } from "@/lib/terminal/sessions";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!isTerminalId(id) || !getTerminalSession(id)) {
    return Response.json({ error: "No terminal session." }, { status: 404 });
  }

  const encoder = new TextEncoder();
  let unsubscribe = () => {};
  let ping: ReturnType<typeof setInterval> | undefined;
  let closed = false;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (frame: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(frame));
        } catch {
          closed = true;
        }
      };
      const detach = attachTerminalStream(id, send);
      if (!detach) {
        try { controller.close(); } catch { /* already closed */ }
        return;
      }
      unsubscribe = detach;
      ping = setInterval(() => send(": ping\n\n"), 15_000);
      ping.unref?.();
      const stop = () => {
        if (closed) return;
        closed = true;
        unsubscribe();
        if (ping) clearInterval(ping);
        try { controller.close(); } catch { /* already closed */ }
      };
      if (request.signal.aborted) stop();
      else request.signal.addEventListener("abort", stop, { once: true });
    },
    cancel() {
      closed = true;
      unsubscribe();
      if (ping) clearInterval(ping);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
