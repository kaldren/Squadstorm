# Spec: Make Code mode feel like VS Code

Status: draft (approval gate waived by the owner, see intent.md).
Intent: [intent.md](intent.md)

## Requirements
| # | Requirement | Acceptance criterion |
| --- | --- | --- |
| R1 | Every file opens coloured | Opening three `.ts` files in a row shows at least four colours in each |
| R2 | Hover explains names | Hovering a function shows its signature and JSDoc |
| R3 | Hover explains keywords | Hovering `const` shows what it does; not inside comments or strings |
| R4 | Go to definition | ⌘-click (and F12) on an imported function opens its file at the definition |
| R5 | Going back | ⌃- returns to where the jump started, ⌃⇧- goes forward again |
| R6 | Library definitions | Jumping to `Array.includes` opens TypeScript's own file, read-only |
| R7 | Completion | Typing part of another file's export offers it, and accepting adds the import; parameter hints show in a call |
| R8 | Find all references | ⇧F12 lists uses across files, including files that aren't open |
| R9 | Rename | F2 renames in every file: open ones in the editor, closed ones on disk |
| R10 | Format | ⇧⌥F formats the document |
| R11 | Unsaved text counts | Hover and completion use what is in the editor, not on disk; agent edits on disk are followed |
| R12 | Same palette everywhere | Editor, diffs, review and preview code blocks share one set of colours |
| R13 | Nothing lost | All existing e2e behaviour holds: conflicts, undo after reload, dirty dots, scroll position, reveal, ⌘L, wrapping, preview |
| R14 | Works when installed | The packaged app contains the language server outside the asar archive and can run it |

## Design
**Editor: Monaco**, the editor inside VS Code, replaces CodeMirror for editing. Hover cards, peek,
parameter hints, rename box, find, multi-cursor, minimap, sticky scroll, the command palette (⇧⌘P) and the
shortcuts come from it rather than from imitations. CodeMirror stays for the read-only diffs.

**Language features: TypeScript 7's own server** (`tsc --lsp --stdio`), a native program. On this repo it
answered a first hover in 71 ms from cold and everything after that in under 40 ms. The main process runs
one per folder, started by the first TS/JS file opened, stopped when none is open, restarted if it dies.
The renderer talks to it through `window.api.lang`, and Monaco's providers translate. Edits are sent as
changes, so the server always sees unsaved text. Changes on disk are forwarded from the file watcher.

**Colours: Shiki**, which runs the TextMate grammars VS Code uses, with its JavaScript engine (the page's
security policy forbids WebAssembly). The grammar is loaded before the file is shown, which removes the
race behind the bug. The server's semantic tokens refine names (a parameter, a class, a constant).

**Rename** edits open files through the editor, so it can be undone there, and writes closed files with
`writeIfUnchanged`. Open files without unsaved edits are saved; ones with unsaved edits stay unsaved.

**Files outside the folder** are read-only tabs, readable only when the server itself pointed at them.

**Dirty state** compares version numbers instead of the whole text on every key.

**No downloads.** The server's automatic type download is off: it would run `npm install` unasked.

## Risk
- Replacing the editor touches conflicts and saving, where a mistake loses work. The existing e2e tests for
  those flows are the safety net: only their selectors change, never what they assert.
- Monaco is large (several MB). It loads in its own chunk after startup, so launch doesn't wait for it.

## Flagged concerns
- An agent's worktree without `node_modules` has no types for packages: names from them hover as `any`.
  Project code still works. VS Code does the same.
- The installed app grows by tens of MB for the server and editor.

## Open questions
Are both flagged concerns acceptable? To be confirmed by the owner in the PR.
