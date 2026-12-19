# Intent: Make Code mode feel like VS Code

Author: Kaloyan (owner), written down by Claude. Status: draft.
Origin: idea, and a bug found while measuring, 2026-12-19. The owner waived the three approval gates for this change only; none of the three documents has been accepted.
Issue: none.

## Problem
"I want to make my Code section much better. Right now it feels more like text and it's sluggish. There's
no hovering that tells you what each keyword does, like in VS Code. I want to use it to write code if I
want, hover over methods and see what they do. Make it feel like VS Code for code editing, referencing,
going to reference when clicking." And: "colors, I wanna stuff be colored and nice looking."

Evidence, measured on 2026-12-19 (invisible e2e window, 806-line and 9,672-line TSX files):
- Only the first file of each language gets colours. Every later one opens as plain text and stays that
  way. Repro: open `a.ts`, then `b.ts`. The failing test is "every file opens with its colours" in
  `apps/ide/e2e/code.spec.ts`.
- Nothing in the app knows what the code means: no hover, definitions, references or typed completion.
- Each key keeps the main thread busy for about 7 ms in the big file. Scrolling holds 120 fps. The raw
  speed is fine; what feels slow is probably the missing colour and feedback.

## Proposed outcome
- Pointing at a name shows its type and documentation; pointing at a keyword says what it does.
- ⌘-click goes to the definition, in any file, and there is a way back.
- Completion, parameter hints, find all references, rename across files and format document work.
- Every file is coloured from its first paint, with rich, VS Code-like colours.
- The editor looks and behaves like VS Code's: the same shortcuts, menus, find box and command palette.

## Affected users and systems
Squadstorm IDE's Code mode, its diff colours and markdown preview colours, and the packaged app.

## Constraints
- TypeScript and JavaScript (TS, TSX, JS, JSX) get the language features, with nothing to set up.
- Saving never overwrites an agent's change; conflicts, previews, ⌘L, ⌘P, ⇧⌘F and ⌘E keep working.
- Long lines keep wrapping.

## Out of scope
- Language features for other languages (they get colours, editing and word completion).
- Underlining errors as you type (offered, not chosen).
- Extensions, debugging, settings and other themes.

## Success criteria
- e2e tests show each outcome above in the real app.
- Measured again with the same script, no file opens uncoloured, and typing and scrolling are no slower.
- `pnpm typecheck && pnpm test && pnpm test:e2e` green.

## Open questions
None.
