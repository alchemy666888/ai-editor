import { spawn, type IDisposable, type IPty } from "node-pty";
import {
  encodeTerminalEvent,
  type TerminalSessionInfo,
  type TerminalStreamEvent,
} from "./protocol";

const MAX_SESSIONS = 8;
const MAX_INPUT_CHARS = 256 * 1024;
const SCROLLBACK_CHARS = 200_000;
const ORPHAN_MS = 45_000;

export class TerminalRequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "TerminalRequestError";
  }
}

type LiveEvent = Exclude<TerminalStreamEvent, { type: "snapshot" }>;

type Session = {
  id: string;
  shell: string;
  cwd: string;
  cols: number;
  rows: number;
  exited: boolean;
  exitCode: number | null;
  seq: number;
  buffer: string;
  pty: IPty;
  listeners: Set<(event: LiveEvent) => void>;
  subscribers: number;
  detachedAt: number | null;
  dataSub: IDisposable;
  exitSub: IDisposable;
};

type TerminalStore = {
  sessions: Map<string, Session>;
  timer: ReturnType<typeof setInterval>;
};

const globalStore = globalThis as typeof globalThis & { __notepadTerminals?: TerminalStore };

function store(): TerminalStore {
  if (!globalStore.__notepadTerminals) {
    const sessions = new Map<string, Session>();
    const timer = setInterval(() => reap(sessions), 15_000);
    timer.unref?.();
    globalStore.__notepadTerminals = { sessions, timer };
  }
  return globalStore.__notepadTerminals;
}

function shellPath(): string {
  const configured = process.env.SHELL || process.env.COMSPEC;
  if (configured && configured.trim()) return configured.trim();
  return process.platform === "win32" ? "powershell.exe" : "/bin/bash";
}

function shellEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === "string") env[key] = value;
  }
  env.TERM = "xterm-256color";
  env.COLORTERM = "truecolor";
  return env;
}

function clampDimension(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(2, Math.min(500, Math.floor(value)));
}

function describe(session: Session): TerminalSessionInfo {
  return {
    id: session.id,
    shell: session.shell,
    cwd: session.cwd,
    cols: session.cols,
    rows: session.rows,
    exited: session.exited,
    exitCode: session.exitCode,
  };
}

function emit(session: Session, event: LiveEvent) {
  for (const listener of [...session.listeners]) listener(event);
}

function appendOutput(session: Session, data: string) {
  session.seq += 1;
  session.buffer += data;
  if (session.buffer.length > SCROLLBACK_CHARS) {
    const cut = session.buffer.length - SCROLLBACK_CHARS;
    const newline = session.buffer.indexOf("\n", cut);
    session.buffer = session.buffer.slice(newline === -1 ? cut : newline + 1);
  }
  emit(session, { type: "output", seq: session.seq, data });
}

function reap(sessions: Map<string, Session>) {
  const now = Date.now();
  for (const session of [...sessions.values()]) {
    if (session.detachedAt !== null && now - session.detachedAt > ORPHAN_MS) {
      closeTerminalSession(session.id);
    }
  }
}

export function isTerminalId(id: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}

export function listTerminalSessions(): TerminalSessionInfo[] {
  return [...store().sessions.values()].map(describe);
}

export function getTerminalSession(id: string): TerminalSessionInfo | null {
  const session = store().sessions.get(id);
  return session ? describe(session) : null;
}

export function createTerminalSession(size: { cols?: number; rows?: number } = {}): TerminalSessionInfo {
  const sessions = store().sessions;
  reap(sessions);
  if (sessions.size >= MAX_SESSIONS) {
    throw new TerminalRequestError("Too many terminal sessions. Close one and try again.", 429);
  }
  const shell = shellPath();
  const cwd = process.cwd();
  const cols = clampDimension(size.cols ?? 80, 80);
  const rows = clampDimension(size.rows ?? 24, 24);
  let pty: IPty;
  try {
    pty = spawn(shell, [], {
      name: "xterm-256color",
      cols,
      rows,
      cwd,
      env: shellEnv(),
      encoding: "utf8",
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not start a shell.";
    throw new TerminalRequestError(message, 500);
  }
  const session: Session = {
    id: crypto.randomUUID(),
    shell,
    cwd,
    cols,
    rows,
    exited: false,
    exitCode: null,
    seq: 0,
    buffer: "",
    pty,
    listeners: new Set(),
    subscribers: 0,
    detachedAt: Date.now(),
    dataSub: { dispose() {} },
    exitSub: { dispose() {} },
  };
  session.dataSub = pty.onData((data) => appendOutput(session, data));
  session.exitSub = pty.onExit(({ exitCode }) => {
    session.exited = true;
    session.exitCode = Number.isInteger(exitCode) ? exitCode : null;
    session.seq += 1;
    emit(session, { type: "exit", seq: session.seq, code: session.exitCode });
  });
  sessions.set(session.id, session);
  return describe(session);
}

export function writeTerminal(id: string, data: string): boolean {
  if (data.length > MAX_INPUT_CHARS) {
    throw new TerminalRequestError("Input is too large.", 413);
  }
  const session = store().sessions.get(id);
  if (!session || session.exited) return false;
  try {
    session.pty.write(data);
  } catch {
    return false;
  }
  return true;
}

export function resizeTerminal(id: string, cols: number, rows: number): boolean {
  const session = store().sessions.get(id);
  if (!session || session.exited) return false;
  const nextCols = clampDimension(cols, session.cols);
  const nextRows = clampDimension(rows, session.rows);
  try {
    session.pty.resize(nextCols, nextRows);
  } catch {
    return false;
  }
  session.cols = nextCols;
  session.rows = nextRows;
  return true;
}

export function closeTerminalSession(id: string): boolean {
  const session = store().sessions.get(id);
  if (!session) return false;
  store().sessions.delete(id);
  session.listeners.clear();
  session.exited = true;
  session.dataSub.dispose();
  session.exitSub.dispose();
  try {
    session.pty.kill();
  } catch {
    /* The shell already exited. */
  }
  return true;
}

export function closeAllTerminalSessions() {
  for (const id of [...store().sessions.keys()]) closeTerminalSession(id);
}

export function terminalOutput(id: string): string | null {
  const session = store().sessions.get(id);
  return session ? session.buffer : null;
}

export function attachTerminalStream(id: string, send: (frame: string) => void): (() => void) | null {
  const session = store().sessions.get(id);
  if (!session) return null;
  let captured = 0;
  const listener = (event: LiveEvent) => {
    if (event.seq <= captured) return;
    send(encodeTerminalEvent(event));
  };
  session.listeners.add(listener);
  session.subscribers += 1;
  session.detachedAt = null;
  captured = session.seq;
  send(encodeTerminalEvent({
    type: "snapshot",
    seq: captured,
    data: session.buffer,
    exited: session.exited,
    code: session.exitCode,
  }));
  return () => {
    session.listeners.delete(listener);
    session.subscribers = Math.max(0, session.subscribers - 1);
    if (session.subscribers === 0) session.detachedAt = Date.now();
  };
}
