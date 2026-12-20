# Intent: App version, shown and bumped

Author: Kaloyan (owner). Status: accepted. (A short intent alone, agreed 2026-12-20.)
Origin: idea. Issue: none.

## Problem
"I want to see the app's version below. I want to have a simple major minor patch versioning
mechanism." The installed app updates itself after every merge into `main`, but nothing in it says
which version is running, and the number in `apps/ide/package.json` has never moved from 0.1.0.

## Proposed outcome
- The version shows in small muted text at the bottom of the sidebar, under Deep Work.
- One command, `pnpm bump patch|minor|major`, raises the version.
- Every PR that changes the app bumps it: a fix is a patch, a feature is a minor, and a major only
  when the owner says so.

## Affected users and systems
Squadstorm IDE: the sidebar and `package.json`. The root `package.json`, AGENTS.md and the README.

## Constraints
- `apps/ide/package.json` is the only place the version is written; electron-builder already uses it.
- The command only edits that file: no commit and no tag.

## Out of scope
- Bumping in CI, git tags, GitHub releases and a changelog.
- The version on the setup screen.

## Success criteria
- An e2e test finds the app's own version at the bottom of the sidebar, under Deep Work.
- `pnpm bump patch`, `minor` and `major` each change only the version in `apps/ide/package.json`.
- `pnpm typecheck && pnpm test && pnpm test:e2e` green.

## Open questions
None.
