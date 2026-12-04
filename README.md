# Notepad Web

A local-first, browser-based rewrite of the core Notepad++ document workflow, built with Next.js App Router, React, TypeScript, and CodeMirror 6.

## Run

```bash
npm install
npm run dev
```

Open the printed local URL. Production mode:

```bash
npm run build
npm start
```

Verification:

```bash
npm run typecheck
npm test
npm run test:e2e
```

## Implemented workflows

- New, multi-file Open, Save, Save As, close confirmation, and duplicate basenames.
- Per-tab CodeMirror state: contents, selection, scroll, syntax, and undo/redo history survive tab switches.
- Line numbers/current line, status bar, indentation/outdentation, select all, word wrap, and syntax highlighting chosen from the file extension: JavaScript, TypeScript, JSON, HTML, CSS, Java, XML, SQL, shell, Markdown, Python, and JSP.
- Alt or Option drag selects a rectangular column. Typing replaces that block on every line, and Backspace or Delete removes it. Shift+Alt+arrow extends the same block from the keyboard.
- Find Next/Previous, Replace, and one-undo-step Replace All with case, whole-word, ECMAScript regex, and wrap controls.
- Validate JSON (Alt+Shift+J) and format JSON (Alt+Shift+F) from the JSON menu. A selection is checked on its own; otherwise the whole buffer is used, including files that are not `.json`. Formatting changes whitespace only, so number literals such as large integers and `1e400` stay exactly as written. Invalid JSON is left unchanged, and the status bar reports the parser error with a line and column when the parser gives a position.
- Direct local writes through the File System Access API, with file-input open and download export fallbacks. Status text distinguishes a direct write from an export.
- UTF-8 with/without BOM and uniform LF/CRLF preservation. Mixed endings and invalid UTF-8 require an explicit conversion decision before overwrite.
- IndexedDB recovery of open tabs and dirty drafts after reload. A recovered badge is distinct from a successful disk save.
- Several local folders can be open as workspaces at once. Chromium keeps folder access for the next visit; other browsers open a folder for the current session.
- Ctrl+P (Go to File) opens a file by typing its name or relative path as plain text, or as a JavaScript regular expression matched against the name or the path.
- Ctrl+Shift+F (Find in Files) searches the text inside indexed files across every open workspace, one workspace, or a folder path. Each result shows the matching line and its file path. Plain text and JavaScript regular expressions are both supported. Files are read in small batches so a large folder stays usable.
- Git for an open workspace: status, commit, pull, push, and conflict resolution. Commands run with the git binary on the machine serving the app. GitHub and GitLab are ordinary git remotes (HTTPS or SSH), using the credentials already configured on that machine.
- View → Terminal, the toolbar `>_` button, or Ctrl+J (Cmd+J on macOS) opens a terminal panel. It runs the machine's shell in a real PTY inside the Next.js process, streams stdout and stderr, and can keep more than one session. Hiding the panel leaves the shell running. Closing a session tab stops that shell.

Document text stays on the device. The app does not keep documents or Git data of its own, and it does not send telemetry. Git actions shell out to the local git binary for the workspace directory you enter.

## Quick parity check

Open a file containing exactly `alpha ALPHA alpha`, open Find/Replace, enter `alpha`, enable **Match case**, and disable **Wrap around**. Three Find Next actions select `[0,5)`, `[12,17)`, then fail while preserving `[12,17)`. From offset zero with wrapping enabled, the third action selects `[0,5)` again.

See [the reference and parity report](docs/reference-and-parity.md) and [retained REA evidence](docs/evidence/rea.md).

## Browser boundaries

Chromium browsers support direct file handles. Other browsers use `<input type=file>` to open and a download to export. A downloaded copy cannot be proven written by the page, so the UI labels it as an export. Browser handles are intentionally not serialized into recovery; after reload, re-grant access or use Save As.

The regex engine is JavaScript ECMAScript `RegExp` with Unicode and global flags, not Notepad++'s Boost.Regex engine. The first release excludes macros, split views, file watching, printing, sessions beyond local recovery, remote files, native DLL plugins, Plugin Admin, Windows shell integration, and Notepad++'s broader encoding/code-page set. Workspace indexing and Find in Files skip `node_modules`, `.git`, `.next`, `dist`, `coverage`, `.turbo`, `.cache`, and `out`. The terminal runs as the operating-system user that started the app, on that machine only.

The Git panel needs the workspace directory on the computer running the server, because the browser folder picker does not expose that path. Open it from the Git button on a workspace, the Git toolbar button, or Git → Open Git panel. Pull and push then use that repository’s remote as-is.
