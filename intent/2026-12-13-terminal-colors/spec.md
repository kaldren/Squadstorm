# Spec: Colors missing in agent terminals

From: intent/2026-12-13-terminal-colors/intent.md. Status: accepted (on the owner's behalf, as they asked, 2026-12-13).
Standards applied: AGENTS.md, apps/ide/CLAUDE.md, sdlc-loop.

## Requirements
1. R1 (Problem, Success criteria 1): a tile's process never inherits `NO_COLOR` from the app's environment.
2. R2 (Open question): a tile never inherits a `FORCE_COLOR` that turns color off (`0` or `false`). A `FORCE_COLOR` that turns color on is kept.
3. R3 (Constraints): every other variable from the app's environment, plus the provider's own variables, still reaches the tile. `PATH`, `TERM=xterm-256color` and `COLORTERM=truecolor` are set as before.

## Acceptance criteria
- AC1 (R1): unit test `tests/terminal-env.test.ts` "drops NO_COLOR" passes. e2e `smoke.spec.ts` launches the app with `NO_COLOR=1` and the fake agent prints an empty `NO_COLOR`.
- AC2 (R2): unit test "drops a FORCE_COLOR that disables color, keeps one that enables it" passes. The e2e launch also sets `FORCE_COLOR=0` and the agent prints it empty.
- AC3 (R3): unit test "keeps the rest of the environment and sets the terminal variables" passes. The existing smoke assertions (cwd, args, provider env) still pass.

## Design
New pure function `agentEnv(base, providerEnv, path)` in `src/shared/terminal-env.ts`. It copies `base`, deletes `NO_COLOR` and a color-disabling `FORCE_COLOR`, then applies the provider env, `PATH`, `TERM` and `COLORTERM`, in the same order as today. `PtyManager.launch` in `src/main/pty.ts` calls it in place of its inline object. It lives in `shared/` because it uses no Node APIs and the Vitest suite already tests `shared/`.

## Flagged concerns
- [x] A user who deliberately sets `NO_COLOR` for their whole session would now get color in tiles. Resolved: a tile is an xterm.js color terminal, and the variable usually leaks in by accident (launching the app from an agent shell). Colors are what the user asked for.

## Risk
Small: one environment object in one spawn path. Nothing irreversible.

## Open questions
- FORCE_COLOR=0: answered by R2 (dropped).

## Changelog
