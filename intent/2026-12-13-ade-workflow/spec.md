# Spec: Coordinate, verify and integrate agent work

From: intent/2026-12-13-ade-workflow/intent.md. Status: draft. Approval waived for this task.
Standards applied: AGENTS.md, apps/ide/CLAUDE.md, sdlc-loop.

## Requirements
1. R1 Protect Git operations from other work.
2. R2 Protect unsaved buffers when their owner disappears.
3. R3 Keep isolation and routing correct across workspaces, restart and provisioning.
4. R4 Give the developer a durable task list and an explicit handoff to a single coding agent.
5. R5 Let the developer test and review an isolated branch together.

## Acceptance criteria
- AC1 (R1) A pushed branch ahead of its base survives removal. Dirty, mismatched and already merging checkouts are refused for integration. A file arriving after selection stays out of the commit.
- AC2 (R2) Cancel quit, workspace close or isolated agent removal with dirty buffers and continue editing. Clean exits keep existing behavior.
- AC3 (R3) Multiple isolated Codex tiles resume independently. A reference sent across branches includes its origin. Stopped tiles cannot silently consume prompts.
- AC4 (R4) Save a brief, create, assign, edit, reassign and complete a task. Reopen, see the saved work and paste into the selected live tile without submitting. Removing an owner leaves the task available.
- AC5 (R5) Start a shell in the isolated checkout. Inspect a net diff spanning multiple commits, excluding changes made only on the base or still uncommitted.

## Design
Add optional local workspace fields for the brief and tasks. A Tasks view shares the existing workspace switcher and keeps terminals mounted. Store an agent ID for ownership. Include context and handoff notes in a bracketed paste. Check live sessions in main and report failure. Use the existing Code view and diff renderer for a branch comparison pinned to two commit IDs. A linked shell belongs to the existing agent's folder and must never own its branch. Treat pending agents as pending in the first store update. Report unsaved counts for all mounted code views to the close guard and check affected views before removal.

## Flagged concerns
- Saved instructions are local plain text. Explain storage in the UI and avoid saving terminal output.
- Terminals sharing an isolated checkout must stop if it goes away. Warn before removing the owner.
- Git may be modified by external processes. Refuse ambiguous operations, preserve existing merges and check ancestry against the recorded base.

## Risk
Destructive Git commands and closing files carry the greatest risk. Exercise them with disposable repos and profiles. Keep old saved workspaces usable.

## Open questions
Task state is manual. Activity remains a hint. Each project can use its own test commands in a worktree shell and record expectations in the brief.

## Changelog
None.
