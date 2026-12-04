"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { FitAddon } from "@xterm/addon-fit";
import type { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import type { TerminalSessionInfo, TerminalStreamEvent } from "@/lib/terminal/protocol";
import styles from "./terminal-panel.module.css";

const INPUT_LIMIT = 32 * 1024;
const MIN_HEIGHT = 140;

type ClientSession = TerminalSessionInfo & { label: string };

async function readError(response: Response, fallback: string) {
  const payload = await response.json().catch(() => null) as { error?: unknown } | null;
  return typeof payload?.error === "string" ? payload.error : fallback;
}

async function createSession(cols: number, rows: number) {
  const response = await fetch("/api/terminal", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ cols, rows }),
  });
  if (!response.ok) throw new Error(await readError(response, "Could not start a terminal."));
  return await response.json() as TerminalSessionInfo;
}

async function postSession(id: string, body: unknown) {
  const response = await fetch(`/api/terminal/${id}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok && response.status !== 409) {
    throw new Error(await readError(response, "Terminal request failed."));
  }
}

export default function TerminalPanel({ open, onHide }: { open: boolean; onHide: () => void }) {
  const [sessions, setSessions] = useState<ClientSession[]>([]);
  const [activeId, setActiveId] = useState("");
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [height, setHeight] = useState(260);
  const sessionsRef = useRef<ClientSession[]>([]);
  const labelRef = useRef(1);
  const didAutoStart = useRef(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const dragging = useRef<{ y: number; height: number } | null>(null);
  sessionsRef.current = sessions;

  const addSession = useCallback(async () => {
    setError(null);
    setStarting(true);
    const bounds = stageRef.current?.getBoundingClientRect();
    const cols = bounds && bounds.width > 40 ? Math.max(2, Math.floor(bounds.width / 8)) : 80;
    const rows = bounds && bounds.height > 40 ? Math.max(2, Math.floor(bounds.height / 17)) : 24;
    try {
      const info = await createSession(cols, rows);
      const session: ClientSession = { ...info, label: `Terminal ${labelRef.current++}` };
      setSessions((current) => [...current, session]);
      setActiveId(session.id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not start a terminal.");
    } finally {
      setStarting(false);
    }
  }, []);

  useEffect(() => {
    if (!open || didAutoStart.current || sessionsRef.current.length > 0) return;
    didAutoStart.current = true;
    void addSession();
  }, [open, addSession]);

  useEffect(() => {
    const closeAll = () => {
      for (const session of sessionsRef.current) {
        void fetch(`/api/terminal/${session.id}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type: "close" }),
          keepalive: true,
        });
      }
    };
    window.addEventListener("pagehide", closeAll);
    return () => window.removeEventListener("pagehide", closeAll);
  }, []);

  const closeSession = useCallback((id: string) => {
    const remaining = sessionsRef.current.filter((session) => session.id !== id);
    setSessions(remaining);
    setActiveId((current) => current === id ? (remaining[remaining.length - 1]?.id ?? "") : current);
    void fetch(`/api/terminal/${id}`, { method: "DELETE" });
  }, []);

  const markExited = useCallback((id: string, code: number | null) => {
    setSessions((current) => current.map((session) => (
      session.id === id ? { ...session, exited: true, exitCode: code } : session
    )));
  }, []);

  const onResizePointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    dragging.current = { y: event.clientY, height };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onResizePointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = dragging.current;
    if (!drag) return;
    const next = drag.height + (drag.y - event.clientY);
    const max = Math.max(MIN_HEIGHT, Math.floor(window.innerHeight * 0.7));
    setHeight(Math.min(max, Math.max(MIN_HEIGHT, next)));
  };

  const stopResize = () => {
    dragging.current = null;
  };

  const nudgeHeight = (delta: number) => {
    const max = Math.max(MIN_HEIGHT, Math.floor(window.innerHeight * 0.7));
    setHeight((current) => Math.min(max, Math.max(MIN_HEIGHT, current + delta)));
  };

  if (!open && sessions.length === 0) return null;
  const active = sessions.find((session) => session.id === activeId) ?? sessions[0];

  return (
    <section
      className={styles.panel}
      hidden={!open}
      style={{ height }}
      aria-label="Terminal"
    >
      <button
        type="button"
        className={styles.resize}
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize terminal"
        aria-valuemin={MIN_HEIGHT}
        aria-valuenow={Math.round(height)}
        onPointerDown={onResizePointerDown}
        onPointerMove={onResizePointerMove}
        onPointerUp={stopResize}
        onPointerCancel={stopResize}
        onKeyDown={(event) => {
          if (event.key === "ArrowUp") { event.preventDefault(); nudgeHeight(24); }
          if (event.key === "ArrowDown") { event.preventDefault(); nudgeHeight(-24); }
        }}
      />
      <div className={styles.bar}>
        <div className={styles.tabs} role="tablist" aria-label="Terminal sessions">
          {sessions.map((session) => (
            <div className={styles.tab} data-active={session.id === active?.id} key={session.id}>
              <button
                type="button"
                className={styles.tabButton}
                role="tab"
                aria-selected={session.id === active?.id}
                onClick={() => setActiveId(session.id)}
              >
                {session.label}
              </button>
              <button type="button" className={styles.closeTab} aria-label={`Close ${session.label}`} onClick={() => closeSession(session.id)}>×</button>
            </div>
          ))}
        </div>
        <button type="button" className={styles.add} aria-label="New terminal" onClick={() => void addSession()} disabled={starting}>+</button>
        {active && <span className={styles.meta} title={`${active.shell} — ${active.cwd}`}>{active.cwd}</span>}
        <button type="button" className={styles.hide} aria-label="Hide terminal" onClick={onHide}>×</button>
      </div>
      <div className={styles.stage} ref={stageRef}>
        {sessions.length === 0 && (
          <p className={error ? styles.error : styles.empty} role={error ? "alert" : "status"}>
            {error ?? (starting ? "Starting shell…" : "No terminal session.")}
            {error && <button type="button" className={styles.retry} onClick={() => void addSession()}>Try again</button>}
          </p>
        )}
        {sessions.map((session) => (
          <TerminalView
            key={session.id}
            session={session}
            visible={open && session.id === active?.id}
            onExit={(code) => markExited(session.id, code)}
          />
        ))}
      </div>
    </section>
  );
}

function TerminalView({
  session,
  visible,
  onExit,
}: {
  session: ClientSession;
  visible: boolean;
  onExit: (code: number | null) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const onExitRef = useRef(onExit);
  const visibleRef = useRef(visible);
  onExitRef.current = onExit;
  visibleRef.current = visible;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let disposed = false;
    let term: Terminal | null = null;
    let source: EventSource | null = null;
    let inputTimer = 0;
    let resizeTimer = 0;
    let pending = "";
    let chain = Promise.resolve();
    const cleanups: Array<() => void> = [];

    const flushInput = () => {
      inputTimer = 0;
      const data = pending;
      pending = "";
      for (let index = 0; index < data.length; index += INPUT_LIMIT) {
        const slice = data.slice(index, index + INPUT_LIMIT);
        chain = chain.then(() => postSession(session.id, { type: "input", data: slice })).catch(() => undefined);
      }
    };

    void (async () => {
      const [{ Terminal: XTerm }, { FitAddon }] = await Promise.all([
        import("@xterm/xterm"),
        import("@xterm/addon-fit"),
      ]);
      if (disposed || !hostRef.current) return;
      term = new XTerm({
        cursorBlink: true,
        fontFamily: '"Cascadia Code", "SFMono-Regular", Consolas, monospace',
        fontSize: 13,
        scrollback: 2000,
        theme: {
          background: "#1b2330",
          foreground: "#e8eef6",
          cursor: "#f2c14e",
          selectionBackground: "#2f5278",
        },
      });
      const fit = new FitAddon();
      term.loadAddon(fit);
      term.open(hostRef.current);
      termRef.current = term;
      fitRef.current = fit;
      try { fit.fit(); } catch { /* The panel is still measuring. */ }
      const dataSub = term.onData((data) => {
        pending += data;
        if (!inputTimer) inputTimer = window.setTimeout(flushInput, 10);
      });
      const resizeSub = term.onResize(({ cols, rows }) => {
        window.clearTimeout(resizeTimer);
        resizeTimer = window.setTimeout(() => {
          void postSession(session.id, { type: "resize", cols, rows }).catch(() => undefined);
        }, 40);
      });
      cleanups.push(() => dataSub.dispose(), () => resizeSub.dispose());
      source = new EventSource(`/api/terminal/${session.id}/stream`);
      const apply = (event: Event) => {
        if (!term) return;
        let payload: TerminalStreamEvent;
        try {
          payload = JSON.parse((event as MessageEvent<string>).data) as TerminalStreamEvent;
        } catch {
          return;
        }
        if (payload.type === "snapshot") {
          term.reset();
          term.write(payload.data);
          if (payload.exited) onExitRef.current(payload.code);
          return;
        }
        if (payload.type === "output") {
          term.write(payload.data);
          return;
        }
        onExitRef.current(payload.code);
      };
      source.addEventListener("snapshot", apply);
      source.addEventListener("output", apply);
      source.addEventListener("exit", apply);
      if (visibleRef.current) term.focus();
    })();

    return () => {
      disposed = true;
      window.clearTimeout(inputTimer);
      window.clearTimeout(resizeTimer);
      if (pending) flushInput();
      source?.close();
      for (const dispose of cleanups) dispose();
      term?.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [session.id]);

  useEffect(() => {
    if (!visible) return;
    const host = hostRef.current;
    if (!host) return;
    const fit = () => {
      try { fitRef.current?.fit(); } catch { /* Zero-size while hidden. */ }
    };
    const frame = requestAnimationFrame(() => {
      fit();
      termRef.current?.focus();
    });
    const observer = new ResizeObserver(() => fit());
    observer.observe(host);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [visible]);

  return (
    <div className={styles.viewport} data-active={visible} inert={!visible} aria-hidden={!visible}>
      <div ref={hostRef} className={`terminal-screen ${styles.screen}`} />
      {visible && session.exited && (
        <p className={styles.exited} role="status">
          {session.exitCode === null || session.exitCode === 0 ? "Shell exited." : `Shell exited with code ${session.exitCode}.`}
        </p>
      )}
    </div>
  );
}
