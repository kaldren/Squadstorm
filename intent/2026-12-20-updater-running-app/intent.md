# Intent: The updater must never replace a running app, or miss a restart

Author: Kaloyan (owner). Status: accepted. (A short intent alone, agreed 2026-12-20.)
Origin: bug (2026-12-20). Issue: none.

## Problem
Merging into `main` should update the installed app, and it doesn't do so reliably.

Evidence, all from installing 0.2.0 on 2026-12-20:
- Started from a tile inside Squadstorm, `scripts/update-app.sh` doesn't see that the app is open, so
  it would replace it while agents run: `pgrep` leaves out its own ancestors, and the app is one.
- Started from a tile, it is also a child of the app it waits for, so quitting can end it.
- It looks every 5 seconds whether the app has closed. Squadstorm was quit and reopened at 09:03:48,
  between two looks, and came back as 0.1.0.
- The `post-merge` hook the script and the README speak of isn't in the repo or set up.

## Proposed outcome
- An update never replaces the app while it is open, wherever the update was started from.
- It keeps waiting after the app quits, and swaps the new version in almost at once, so reopening
  right away gets it.
- A merge or pull into `main` starts the update; merges into other branches don't.
- A newer merge takes the place of an update that is still waiting.

## Affected users and systems
`apps/ide/scripts/`, the README, and the owner's local `.git/hooks`. The app itself doesn't change, so
there is no version bump.

## Constraints
- It still never quits the app itself.
- Nothing is left to start at login: the background job is gone after a logout.

## Out of scope
- Updating from inside the app, signed builds and GitHub releases.

## Success criteria
- e2e tests, with a stand-in app and build, cover each line of the proposed outcome.
- `pnpm typecheck && pnpm test && pnpm test:e2e` green.

## Open questions
None.
