# Reference and parity report

## Pinned reference

- Release: Notepad++ `v8.9.9.1` (2026-11-12)
- Commit: [`066c93ac06e2f8d59c5e5f442e60d8306b603163`](https://github.com/notepad-plus-plus/notepad-plus-plus/tree/066c93ac06e2f8d59c5e5f442e60d8306b603163)
- Official portable archive SHA-256: `83202b830253c9011b3e89a9bafd0675eba19dd569165ef98b9ac1d699b06c83`
- Extracted `notepad++.exe` SHA-256: `2565e422748177dc53a47b780c5c66c4cb6d4a7bbf893f28c17b171f23874af1`

Relevant native layers:

- **PowerEditor** owns menus, tabs, buffers, save/recovery policy, and the Find/Replace dialog. `processFindNext` starts a downward search at the selection end, searches to document end, and only retries from zero when wrap is enabled ([source](https://github.com/notepad-plus-plus/notepad-plus-plus/blob/066c93ac06e2f8d59c5e5f442e60d8306b603163/PowerEditor/src/ScintillaComponent/FindReplaceDlg.cpp#L3072-L3165)). A failed search returns before changing selection ([source](https://github.com/notepad-plus-plus/notepad-plus-plus/blob/066c93ac06e2f8d59c5e5f442e60d8306b603163/PowerEditor/src/ScintillaComponent/FindReplaceDlg.cpp#L3168-L3195)); a successful search moves the caret to the match end and anchors at its start ([source](https://github.com/notepad-plus-plus/notepad-plus-plus/blob/066c93ac06e2f8d59c5e5f442e60d8306b603163/PowerEditor/src/ScintillaComponent/FindReplaceDlg.cpp#L257-L295)).
- **Scintilla** owns document buffers, selection, scrolling, editing, save points, and undo. Notepad++ switches Scintilla document pointers per buffer ([source](https://github.com/notepad-plus-plus/notepad-plus-plus/blob/066c93ac06e2f8d59c5e5f442e60d8306b603163/PowerEditor/src/ScintillaComponent/ScintillaEditView.cpp#L2368-L2376)); this is the reference for one authoritative editor state and history per web tab.
- **Lexilla** supplies language lexers through `CreateLexer`/`SCI_SETILEXER` ([source](https://github.com/notepad-plus-plus/notepad-plus-plus/blob/066c93ac06e2f8d59c5e5f442e60d8306b603163/PowerEditor/src/ScintillaComponent/ScintillaEditView.cpp#L2337-L2344)). The web rewrite maps the first-release language set to CodeMirror language packages.
- **boostregex** replaces Scintilla's built-in regex implementation in the Notepad++ build (`SCI_OWNREGEX`, `BOOST_REGEX_STANDALONE`) ([source](https://github.com/notepad-plus-plus/notepad-plus-plus/blob/066c93ac06e2f8d59c5e5f442e60d8306b603163/boostregex/nppSpecifics.mak#L13-L24)). Search flags combine whole-word, case, regex, and POSIX modes ([source](https://github.com/notepad-plus-plus/notepad-plus-plus/blob/066c93ac06e2f8d59c5e5f442e60d8306b603163/PowerEditor/src/ScintillaComponent/FindReplaceDlg.h#L119-L128)). The rewrite uses ECMAScript `RegExp`; Boost-only syntax and some replacement/backtracking semantics differ.
- The Visual Studio build links `libscintilla.lib` and `liblexilla.lib` into PowerEditor ([source](https://github.com/notepad-plus-plus/notepad-plus-plus/blob/066c93ac06e2f8d59c5e5f442e60d8306b603163/PowerEditor/visual.net/notepadPlus.Cpp.props#L42-L48)).
- Dirty state is buffer-owned in the native app ([source](https://github.com/notepad-plus-plus/notepad-plus-plus/blob/066c93ac06e2f8d59c5e5f442e60d8306b603163/PowerEditor/src/ScintillaComponent/Buffer.h#L230-L281)). The rewrite derives each tab's dirty flag from its CodeMirror text versus its last successful save snapshot.
- Native backup keeps UTF-8-without-BOM bytes direct and configures an encoding-aware writer for other modes ([source](https://github.com/notepad-plus-plus/notepad-plus-plus/blob/066c93ac06e2f8d59c5e5f442e60d8306b603163/PowerEditor/src/ScintillaComponent/Buffer.cpp#L1304-L1371)). The rewrite intentionally narrows fidelity to UTF-8/BOM plus LF/CRLF.

## Consequential search case

Input: `alpha ALPHA alpha`, no trailing newline, initial caret offset `0`, forward case-sensitive literal search for `alpha`.

| Action | Wrap off | Wrap on |
|---|---|---|
| Find Next 1 | `[0,5)` | `[0,5)` |
| Find Next 2 | `[12,17)` | `[12,17)` |
| Find Next 3 | failure; selection remains `[12,17)` | `[0,5)` |

These expectations are derived from the pinned control flow above. The original executable was not observed at runtime: this host is macOS/arm64 with no Windows runtime, and REA had no configured deep native provider. That is a source-backed expectation plus a rewrite browser test, not a runtime parity claim. See [REA evidence](evidence/rea.md).

## Compact parity table

| Feature | Reference evidence | Rewrite test | Known difference |
|---|---|---|---|
| Forward Find Next and wrap | [`processFindNext`](https://github.com/notepad-plus-plus/notepad-plus-plus/blob/066c93ac06e2f8d59c5e5f442e60d8306b603163/PowerEditor/src/ScintillaComponent/FindReplaceDlg.cpp#L3072-L3195) and selection update ([lines 257–295](https://github.com/notepad-plus-plus/notepad-plus-plus/blob/066c93ac06e2f8d59c5e5f442e60d8306b603163/PowerEditor/src/ScintillaComponent/FindReplaceDlg.cpp#L257-L295)) | Playwright records `[0,5)`, `[12,17)`, unchanged selection on failure, and wrapped `[0,5)` | No Windows runtime observation; source-derived only |
| Tab isolation and undo | Per-buffer Scintilla document pointer ([source](https://github.com/notepad-plus-plus/notepad-plus-plus/blob/066c93ac06e2f8d59c5e5f442e60d8306b603163/PowerEditor/src/ScintillaComponent/ScintillaEditView.cpp#L2368-L2376)) | Two equal basenames edited; undo in one leaves the other dirty text/history intact | Web tab paths are only hints; browsers do not expose full paths |
| Dirty and close cancellation | Buffer-owned dirty state ([source](https://github.com/notepad-plus-plus/notepad-plus-plus/blob/066c93ac06e2f8d59c5e5f442e60d8306b603163/PowerEditor/src/ScintillaComponent/Buffer.h#L230-L281)) | Recovery reload, Save As cancellation, rejected write, successful write | Recovery cannot restore file-handle permission after reload |
| UTF-8 BOM and line endings | Encoding-aware native writer ([source](https://github.com/notepad-plus-plus/notepad-plus-plus/blob/066c93ac06e2f8d59c5e5f442e60d8306b603163/PowerEditor/src/ScintillaComponent/Buffer.cpp#L1304-L1394)) | Unit byte comparison plus mocked direct-write browser test for BOM/CRLF; LF/no-BOM unit fixture; download path tested separately | Other code pages and UTF-16 are conversion-gated, not preserved |
| Regex/whole word/zero length | Boost flags ([source](https://github.com/notepad-plus-plus/notepad-plus-plus/blob/066c93ac06e2f8d59c5e5f442e60d8306b603163/PowerEditor/src/ScintillaComponent/FindReplaceDlg.h#L119-L128)) and empty-match flags ([source](https://github.com/notepad-plus-plus/notepad-plus-plus/blob/066c93ac06e2f8d59c5e5f442e60d8306b603163/PowerEditor/src/ScintillaComponent/FindReplaceDlg.cpp#L3115-L3139)) | Whole word, invalid syntax, zero-length Replace All responsiveness, and one-step Undo | ECMAScript Unicode regex, not Boost.Regex/POSIX |
| Syntax highlighting | Lexilla `SCI_SETILEXER` ([source](https://github.com/notepad-plus-plus/notepad-plus-plus/blob/066c93ac06e2f8d59c5e5f442e60d8306b603163/PowerEditor/src/ScintillaComponent/ScintillaEditView.cpp#L2337-L2344)) | Language selected by extension and surfaced in status bar | CodeMirror lexers, not Lexilla. JSP is HTML with Java scriptlets |

## Verification record

Run on 2026-12-04 (Asia/Hong_Kong):

- `npm run typecheck` — passed.
- `npm test` — 3 files, 12 tests passed.
- `npm run test:e2e` — 9 Playwright Chromium tests passed through the actual CodeMirror UI, including multi-folder quick open by plain text and regular expression, focus when the file is already open, and Save As leaving the original path.
- `npm run build` — passed; Next.js 16.5.0 compiled and prerendered `/` as static output.

The direct File System Access API success, rejection, and Save As cancellation cases use browser API mocks because automated Chromium cannot grant a real OS file handle. File-input opening, download fallback, IndexedDB reload, keyboard editing, search, replacement, tabs, and undo run through the real browser implementations. Byte serialization itself is also covered without mocks by unit tests.

## Future desktop-only work

Native DLL plugins and Plugin Admin, Windows shell integration, external file-change watching, multi-view/split editing, column mode, macros, printing, function lists, remote files, full Notepad++ session format, and non-UTF-8 code pages are intentionally future work. Local folder workspaces and Go to File (plain text or regular expression on the file name or relative path) are implemented in the browser.
