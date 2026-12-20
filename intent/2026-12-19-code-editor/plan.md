# Plan: Make Code mode feel like VS Code

Status: draft (approval gate waived by the owner, see intent.md).
Spec: [spec.md](spec.md)

## Files
| File (under `apps/ide/`) | Change |
| --- | --- |
| `src/shared/lsp.ts` | New. The messages allowed through, URI ↔ path, language ids, shared by both sides |
| `src/shared/textEdit.ts` | New. Smallest edit between two texts; applying server edits to text |
| `src/shared/keywords.ts` | New. What each TS/JS keyword does |
| `src/main/lsp.ts` | New. Runs the language servers: start, queue, restart, stop, framing |
| `src/main/index.ts`, `src/preload/index.ts`, `src/shared/api.ts` | The `lang` bridge; watcher changes forwarded |
| `src/renderer/src/editor/monaco.ts` | New. Monaco, its worker, theme and editor options |
| `src/renderer/src/editor/palette.ts`, `cmTheme.ts` | New. The palette, and CodeMirror's version of it |
| `src/renderer/src/editor/grammars.ts` | New. Shiki grammars as Monaco token providers |
| `src/renderer/src/editor/models.ts` | New. Open files as Monaco models, synced to the server |
| `src/renderer/src/editor/language.ts` | New. Monaco providers backed by the server |
| `src/renderer/src/components/CodeEditor.tsx` | Rewritten on Monaco with the same props and behaviour |
| `src/renderer/src/components/CodeView.tsx` | Read-only outside tabs, back/forward, ⇧⌘P, lazy editor |
| `DiffView`, `ReviewView`, `markdown/render.ts`, `main.css` | Shared palette |
| `package.json` | `monaco-editor`, `shiki` (dev: bundled); `typescript` becomes a runtime dependency, unpacked from the asar (see Deviations) |
| `e2e/editor.ts`, `e2e/language.spec.ts`, existing specs | Editor selectors in one helper; new tests |
| `README.md` | Code view, shortcuts and tech table |

## Order
1. Failing colour test (committed before the fix).
2. Shared modules with unit tests, then the main-process server with a test against the real one.
3. Monaco, grammars, models, `CodeEditor`; existing e2e green again.
4. Providers, navigation, outside files; new e2e tests.
5. Palette for diffs and preview. README. Package the app and run its server. Measure again.

## Riskiest step
3: unsaved edits and conflicts. Kept as the same state machine (`diskChange`) over a different editor.

## Alternatives rejected
- CodeMirror plus `@codemirror/lsp-client`: less change, but peek, the palette, minimap, sticky scroll and
  VS Code's shortcuts would all be imitations, and the request is for the VS Code feel.
- Monaco's built-in TypeScript worker: an older compiler in the page that can't see the project's files.
- The project's own TypeScript: older versions have no such server, and many folders have none installed.

## Proof
| Criterion | Proof |
| --- | --- |
| R1 | e2e "every file opens with its colours" |
| R2–R11 | e2e `language.spec.ts`, one test per group |
| R12 | Screenshots of editor and diff |
| R13 | The existing suites, assertions unchanged |
| R14 | `electron-builder --dir`, then the unpacked server started from the bundle |
| Speed | The measuring script from intent.md, before and after |

## Deviations
- `typescript` stays a dev dependency. electron-builder drops every `.d.ts` from packaged dependencies and
  the server doesn't start without them, so `scripts/pack-language-server.mjs` copies the server into
  `Resources/typescript` and runs it once: a broken copy fails the build. Found by running the packaged app.
- Added `src/renderer/src/editor/services.ts` (peek views name files by their place in the project) and
  `components/EditorStatus.tsx` (line, column, indentation, language).
- A server is restarted when packages finish installing, since `node_modules` isn't watched.
- e2e "the preview shows unsaved edits": the test presses ⌘Z until the file is clean instead of at most three
  times. Monaco, like VS Code, undoes word by word. What it asserts is unchanged.
- e2e "searches file contents": the selected match is checked by its position (Ln 3, Col 24, 6 selected)
  instead of CodeMirror's highlight of the other matches.
- e2e "long lines wrap" and "reopens where it was scrolled to" are rewritten, not only re-pointed, because
  Monaco draws each wrapped row as its own element and scrolls without a native scrollbar. They check the same
  things: text ends before the minimap, a wrapped line keeps one number, the same row is back at the same height.
- TypeScript's automatic type download is off. Left on, opening a JavaScript file runs `npm install`.

## Review
A separate reviewer read the diff. Its Important findings, all fixed with a test where one can show it:
- Rename damaged closed files with a byte order mark, and could apply outdated positions to a file an agent had
  just changed. Every place must now hold the old name, or nothing is renamed.
- A rename Monaco dropped halfway had already written the closed files. They are now written only once the
  editor has made its own changes.
- The first fix for that missed a rename made right after leaving a blank indented line: the editor changed and
  the closed files didn't. Found on the second reading, reproduced as a test, then fixed.
- A library file open in two checkouts could not be followed further from the second one.
- The automatic type download (see Deviations).

## Results
Same script and Mac as the numbers in intent.md; times in ms.
| | Before | After |
| --- | --- | --- |
| First file coloured | 45 | 82 |
| Second file of the same language coloured | never | 36 |
| 9,672-line file coloured | never | 54 to 71 |
| Main thread busy per key in that file, median | 7.3 | 7.2 |
| Scrolling that file, median frame | 8.3 | 8.3 |
| App start to the setup screen | 1,116 | 1,080 |

R12: checked by eye in screenshots of the editor and of a diff of the same kind of code.

Known limit: a library file open in two checkouts lists references from the checkout that opened it first.

R14: the app built with `electron-builder --mac --dir` answered a hover from its own copy of the server.
It is 43 MB larger than the installed version (510 MB, was 467 MB).
