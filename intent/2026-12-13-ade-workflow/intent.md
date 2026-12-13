# Intent: Run a project with a squad from assignment through review

Author: Kaloyan (owner), audit by Codex. Status: draft.
Origin: idea and review findings, 2026-12-13. The owner waived the three approval gates for this change only.

## Problem
I want to build projects with several agents while keeping the ADE simple. I can start and name agents, isolate them and inspect individual commits. I still have to remember what each owns, reconstruct context and check branches by hand.

## Audit and priorities
| Priority | What needs fixing | Evidence before changes |
| --- | --- | --- |
| 1 | Unrelated Git work can be lost during integration | In main/worktrees.ts a merge failure aborts any MERGE_HEAD. Closing a published agent uses branch -d, which deleted a branch one commit ahead of main in a temporary repo tracking its own remote. |
| 1 | A commit can pick up unrelated files | ChangesPanel omits paths when all boxes are checked. Replaying git add -A with a late file committed it too. |
| 1 | Unsaved edits are easy to lose | CodeView guards tab close. Workspace removal, worktree removal and app close do not consult those dirty tabs. |
| 1 | Isolation and resume can break during setup | The store publishes agents before marking them pending, so a save can contain a shared-folder agent and multiple isolated Codex agents can be permanently marked shared. |
| 2 | References can go to the wrong agent or disappear | SendToAgent uses a relative path across different worktrees, looks up the first workspace by path and includes stopped agents. Hidden workspaces keep CodeView shortcuts active. |
| 2 | There is no durable assignment or handoff | Workspace state stores agents, with no brief, task owner, outcome or review state. Terminal activity alone cannot tell whether work passed review. |
| 2 | Testing and reviewing a finished branch takes manual steps | New terminals start in the workspace. Changes shows uncommitted edits and History shows one commit at a time. |
| Later | Recovery and scaling | No one-click recovery of a previously detached worktree, automatic port or dependency management, or provider-independent session IDs. Codex resume by folder can still pick an external conversation. |

## Proposed outcome
I can give agents distinct responsibilities, keep track of unfinished work after reopening, hand a task to a reviewer, run the project's own checks in the right folder, and see the combined result before integrating it.

## Affected users and systems
Developers using Squadstorm IDE on macOS, its local workspace state, terminals, editor and Git integration.

## Constraints
Keep the grid, current CLIs, local folders, optional isolation and existing keyboard workflow. Keep control of execution, publication, merges and destructive decisions with the developer.

## Out of scope
Cloud orchestration, issue tracker sync, automatic execution of repository scripts, new model providers and the later items above.

## Success criteria
- Local assignments survive a restart and can change hands without retyping the goal.
- A task reaches only the chosen live agent. File references identify the source across worktrees.
- Two isolated agents of one provider keep distinct folders and eligible sessions.
- Checks run beside an agent and its combined committed changes can be reviewed independently of dirty files.
- Removing agents, committing and merging preserve unrelated work. Cancelling close retains edits.

## Open questions
How much should the ADE infer from terminal activity? How should a project define its checks?
