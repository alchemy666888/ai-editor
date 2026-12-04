export type TerminalSessionInfo = {
  id: string;
  shell: string;
  cwd: string;
  cols: number;
  rows: number;
  exited: boolean;
  exitCode: number | null;
};

export type TerminalOutputEvent = {
  type: "output";
  seq: number;
  data: string;
};

export type TerminalExitEvent = {
  type: "exit";
  seq: number;
  code: number | null;
};

export type TerminalSnapshotEvent = {
  type: "snapshot";
  seq: number;
  data: string;
  exited: boolean;
  code: number | null;
};

export type TerminalStreamEvent = TerminalOutputEvent | TerminalExitEvent | TerminalSnapshotEvent;

export function encodeTerminalEvent(event: TerminalStreamEvent): string {
  return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}
