# Plan: Colors missing in agent terminals

From: intent.md + spec.md in intent/2026-12-13-terminal-colors/. Status: accepted (on the owner's behalf, as they asked, 2026-12-13).
Written in plan mode; no files changed while writing this.

## Files that change
- `apps/ide/src/shared/terminal-env.ts` (new): `agentEnv()`, the environment for a tile's process.
- `apps/ide/src/main/pty.ts` (modified): `launch()` uses `agentEnv()`.
- `apps/ide/tests/terminal-env.test.ts` (new): covers AC1, AC2, AC3.
- `apps/ide/e2e/smoke.spec.ts` (modified): launch with `NO_COLOR=1 FORCE_COLOR=0`; the fake agent prints both and the test expects them empty (AC1, AC2 end to end).

## Order of work
1. Write the unit test and a stub `agentEnv()` that keeps today's behaviour (passes everything through). Add the e2e assertion. Run both and confirm they fail because `NO_COLOR=1` reaches the tile. Commit.
2. Implement `agentEnv()` and use it from `pty.ts`. Run the unit and e2e tests. Commit.
3. `pnpm typecheck && pnpm test && pnpm test:e2e` green; open the PR.

## What this could break
Every agent and shell tile's environment. The existing smoke test checks that provider variables (`CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN`) still arrive.

## Riskiest step
Step 2: replacing the spawn environment. Checked by the unit test for R3 and the existing e2e suite, which starts real ptys.

## Alternatives rejected
- Set `NO_COLOR=''`: the convention says only a non-empty value turns color off, but some tools only check whether the variable is present. Deleting it is safer.
- Strip `NO_COLOR` from `process.env` at app start: it would also change the login-shell PATH lookup and git calls, which is wider than needed.

## Proof
- AC1, AC2, AC3 → `pnpm --filter squadstorm-ide test -- terminal-env` green; `smoke.spec.ts` green.
- All → `pnpm typecheck && pnpm test && pnpm test:e2e` output pasted in the PR.

## Deviations
