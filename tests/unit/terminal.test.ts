import { afterEach, describe, expect, it } from "vitest";
import { encodeTerminalEvent } from "../../lib/terminal/protocol";
import {
  attachTerminalStream,
  closeAllTerminalSessions,
  closeTerminalSession,
  createTerminalSession,
  listTerminalSessions,
  terminalOutput,
  TerminalRequestError,
  writeTerminal,
} from "../../lib/terminal/sessions";

afterEach(() => {
  closeAllTerminalSessions();
});

async function waitForOutput(id: string, text: string) {
  const started = Date.now();
  while (Date.now() - started < 5000) {
    const output = terminalOutput(id) ?? "";
    if (output.includes(text)) return output;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Timed out waiting for ${text}. Output was: ${terminalOutput(id)}`);
}

describe("terminal sessions", () => {
  it("encodes stream events as SSE frames", () => {
    expect(encodeTerminalEvent({ type: "output", seq: 2, data: "a\nb" })).toBe('event: output\ndata: {"type":"output","seq":2,"data":"a\\nb"}\n\n');
  });

  it("runs a real shell and keeps session output separate", async () => {
    const first = createTerminalSession({ cols: 80, rows: 24 });
    const second = createTerminalSession({ cols: 80, rows: 24 });
    expect(first.shell.length).toBeGreaterThan(0);
    expect(first.cwd).toBe(process.cwd());
    expect(listTerminalSessions().map((session) => session.id).sort()).toEqual([first.id, second.id].sort());

    const frames: string[] = [];
    const detach = attachTerminalStream(first.id, (frame) => frames.push(frame));
    expect(detach).not.toBeNull();
    expect(writeTerminal(first.id, "printf 'ran-%s\\n' alpha\n")).toBe(true);
    expect(writeTerminal(second.id, "printf 'ran-%s\\n' beta\n")).toBe(true);
    expect(writeTerminal(first.id, "printf 'bad-%s\\n' err >&2\n")).toBe(true);

    const firstOutput = await waitForOutput(first.id, "bad-err");
    const secondOutput = await waitForOutput(second.id, "ran-beta");
    expect(firstOutput).toContain("ran-alpha");
    expect(firstOutput).not.toContain("ran-beta");
    expect(secondOutput).toContain("ran-beta");
    expect(secondOutput).not.toContain("ran-alpha");
    expect(secondOutput).not.toContain("bad-err");
    expect(frames.join("")).toContain("ran-alpha");
    detach?.();
  });

  it("rejects oversized input and a ninth session", () => {
    const session = createTerminalSession();
    expect(() => writeTerminal(session.id, "x".repeat(256 * 1024 + 1))).toThrow(TerminalRequestError);
    for (let count = listTerminalSessions().length; count < 8; count += 1) createTerminalSession();
    expect(() => createTerminalSession()).toThrow(/Too many terminal sessions/);
    expect(closeTerminalSession(session.id)).toBe(true);
    expect(writeTerminal(session.id, "printf 'nope\\n'\n")).toBe(false);
  });
});
