# Squadstorm

Squadstorm is an AI software development company that builds software products.
It organizes its work in a pnpm monorepo, with apps in the `apps/` directory and libraries in the `packages/` directory.

## Before writing any code
Load the `sdlc-loop` skill and follow it. It covers every change, in every app or package.

## Commands (run from the repo root, across all workspaces)
- `pnpm typecheck`, `pnpm test`, `pnpm test:e2e`
- Every change ends with `pnpm typecheck && pnpm test && pnpm test:e2e`, all green. The e2e suite runs invisibly, so it never takes over the screen.
- `pnpm bump patch|minor|major` raises the IDE's version, shown at the bottom of its sidebar. Run it once in every PR that changes the app, starting from `main`'s version: a fix is `patch`, a feature is `minor`, and `major` only when the user says so. If `main`'s version changed after you bumped, merge `main`, take its version and bump again: two PRs with the same number merge without a conflict. PRs that don't change the app (docs, tests, CI) don't bump.

## Things Codex or Claude gets wrong
<!-- If Codex or Claude makes the same mistake twice, add the correction here, or in the app's AGENTS.md if only that app is affected. -->
