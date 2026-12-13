# Intent: Colors missing in agent terminals

Author: Kaloyan (owner). Status: accepted (the owner asked Claude to accept every artifact for this change on their behalf, 2026-12-13).
Origin: bug (2026-12-13). Issue: none.

## Problem
"For some reason the text is all white in terminals and colors are missing." Every agent and shell tile in the Squadstorm IDE prints plain white text: Claude, Codex, `ls`, git and the rest show no color.

Evidence: the running app (`/Applications/Squadstorm.app`) was started with `NO_COLOR=1` and `TERM=dumb` in its environment (`ps eww` on the main process), most likely because it was launched from an agent's shell, not from the Dock. `src/main/pty.ts` overrides `TERM` for every tile but passes `NO_COLOR` through, and programs that follow the NO_COLOR convention then turn color off.

## Proposed outcome
Tiles show color no matter how the app was launched.

## Affected users and systems
Anyone using the IDE. Squadstorm IDE: the pty layer that starts agents and shells.

## Constraints
- Everything else in the app's environment still reaches the agents (PATH, credentials, provider variables).
- No change to how agents are launched or resumed.

## Out of scope
- Colors in programs that ignore the environment and check for a TTY themselves (a pty already is one).
- Changing the terminal theme or palette.

## Success criteria
- An app started with `NO_COLOR=1` starts tiles without `NO_COLOR`.
- A regression test covers it.

## Open questions
- `FORCE_COLOR=0` also turns color off in Node-based CLIs. Drop that too?
