# Plan: Coordinate, verify and integrate agent work

From: intent.md + spec.md in intent/2026-12-13-ade-workflow/. Status: draft. Approval waived for this task.

## Files that change
Under apps/ide:
- src/main/{worktrees,git,index,pty}.ts, src/shared/{api,types,sessions,git}.ts and src/preload/index.ts for Git checks, comparison snapshots, linked terminals, close guard and acknowledged pastes.
- src/renderer/src/stores/workspaces.ts and components/{WorkspaceView,AgentGrid,AgentTerminal,SendToAgent,CodeView,ChangesPanel,DiffView}.tsx for lifecycle, routing and controls.
- New Tasks and branch review components plus shared task helpers, tests and README.

## Order of work
1. Add regression cases to e2e/{worktrees,review,resume,links}.spec.ts as applicable. Run against the baseline. Keep failing cases with the completed fixes per the owner's green-only commit rule.
2. [P] Check recorded base ancestry during removal, refuse unsafe merges and pin the commit selection.
3. [P] Track dirty buffers and guard quit and removal. Publish pending agents atomically and exclude them from session sharing.
4. Route code by active workspace and source folder, acknowledge paste delivery, add local task tracking with an owner and manual status.
5. Offer a linked terminal and a read-only comparison from the agent menu. Reuse Git parsing and the diff editor.
6. Verify with temporary project folders, inspect the UI, update README and run all checks. Get a fresh review.

## What this could break
Existing workspaces, partial commits and renames, worktree cleanup, CLI resume, quit prompts, focus and keyboard shortcuts.

## Riskiest step
Git cleanup and merge. Recreate an unmerged pushed branch and an unrelated unresolved merge in temporary repositories. Check actual refs, index and files after the operation.

## Alternatives rejected
Avoid running guessed build commands or interpreting silence as success. A local list and a shell cover different project stacks without a new service or runner.

## Proof
- AC1 → worktree integration and commit selection regressions.
- AC2 → cancel with an unsaved worktree tab and quit with a hidden dirty tab.
- AC3 → isolated Codex restart and cross-worktree prompt tests.
- AC4 → task ownership, handoff, restart and delivery tests with fake agents.
- AC5 → shell cwd and multi-commit comparison tests.
- All → pnpm typecheck && pnpm test && pnpm test:e2e.

## Deviations
- 2026-12-13 — Review branch opens beside the Agents tab and reuses the Code view's DiffView, leaving unfinished editor work mounted. Open tasks are also reachable from their owners' tile headers.
- 2026-12-13 — Fresh review exposed unfinished agent merges, nested workspace paths, lost task edits during quit and unresponsive tiles after failed cleanup. Added regression tests and fixed them, including changes to main/store.ts and WorkspaceSidebar.tsx for pending and failed saves.
- 2026-12-13 — The cross-worktree test uses cat as its fake CLI to capture unwrapped input. Interactive sh inserted visual wraps into the echoed path. The assertion still requires the full source path.
- 2026-12-13 — The fake worktree CLI now prints its folder and branch together. A repeated run reproduced an existing race where the first read returned only the folder while Git was still finding the branch. All existing assertions are unchanged.
- 2026-12-13 — A persistence regression test verifies that a failed pending write still allows reopening the last good state file.
