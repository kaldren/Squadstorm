<div align="center">

<img src="build/icon.png" width="112" alt="Squadstorm icon" />

# Squadstorm

**Run a squad of AI coding agents side by side, in one window.**

Squadstorm is a lightweight, AI-first IDE for macOS. Point it at a project, choose how many Claude Code and Codex agents you want, and they all start at once in a resizable grid. When the agents are done, review their changes, commit and push without switching apps.

<br />

<img src="docs/screenshots/agents.png" alt="Four agents working in parallel in the Squadstorm grid" />

</div>

---

## Why Squadstorm?

Coding agents are fast, but you can only run one per terminal tab, and the tabs pile up quickly. Squadstorm treats agents as a team:

- **Parallel by default.** Run three Claudes on three tickets while Codex writes tests and a plain shell sits alongside.
- **See who's working.** Each tile shows whether its agent is `working`, `online` or `idle`, based on its terminal traffic. When an agent finishes or waits for you, its tile and workspace say so, the dock shows how many are waiting, and a macOS notification takes you straight to it while you're in another app.
- **Review in place.** A built-in code view, diff viewer and git panel let you check and ship what the agents wrote without leaving the window.
- **Light and native.** It's Electron with real PTYs, xterm.js with WebGL rendering, and Monaco, the editor inside VS Code. There are no extensions to install and nothing to configure.

## Features

### 🧠 Multi-agent grid
Start any mix of **Claude**, **Codex** and plain **Terminal** tiles. The grid lays itself out (4 tiles → 2×2, 3 → two on top and one wide tile below), and you can:

- drag the dividers to resize rows and columns,
- drag a tile by its header to reorder it (its session keeps running),
- double-click a tile's name to rename it ("Claude 1" → "Google OAuth"); the name is kept when you reopen the app, and clearing it brings back the automatic one,
- maximize one agent to full screen and restore the grid later,
- add or remove agents on the fly with **+ Claude**, **+ Codex** and **+ Terminal**.

<img src="docs/screenshots/focus.png" alt="One agent maximized to full screen" />

### Tasks and handoffs

Use **Tasks** to keep a project brief and split the work into assignments. Each task has a title, instructions, an owner and a status. One way to work with a squad is to

1. Put shared constraints and verification commands in the brief. Create one task for each independent piece.
2. Choose a Claude or Codex tile and click **Paste into …**. Check the prompt and press Enter in the tile. Repeat for the other agents so they work in parallel.
3. Click an open task in a tile header to return to its notes. Set the status yourself, including **Blocked** or **Review**. A quiet terminal alone never marks a task complete.
4. For a second opinion, add the current owner's branch to the handoff, write what needs checking, switch owners and paste again. Reassigning a task leaves both checkouts where they are.
5. Check the branch in its own terminal, review the combined diff and mark the task **Done** when satisfied.

The brief and tasks live in local workspace state in plain text. Keep secrets out of them. They survive quitting and restarting. Removing an owner leaves its tasks unassigned. Closing the workspace in the sidebar removes its task list after confirmation.

### 🌳 A worktree per agent
Turn on **Own worktree** (or tick it in setup) and every new agent works in its own git worktree, on its own `squadstorm/…` branch, in a folder outside your repo. Clicking **+ Claude** or **+ Codex** then asks for an optional branch name: type `Login fix` to get `squadstorm/login-fix`, or press Enter for an automatic one. A name that's already taken is refused. Agents on separate tasks can't overwrite each other's files or break each other's builds. Each tile shows its branch; its **⋯** menu merges the agent's commits into your branch, opens a PR for them, or shows its code in the Code view. Removing the agent removes its worktree, asking first if that would discard uncommitted work, and keeps any branch that still has unmerged commits.

Two more actions in the **⋯** menu help verify an agent's work.

- **Open terminal here** starts a shell in that agent's checkout for installs, tests and dev servers. The toolbar's **+ Terminal** still starts in the workspace. Closing the linked terminal leaves the agent running. Removing its owner also stops linked terminals after confirmation.
- **Review branch** shows the net committed changes since the branch split from its local base. Select a file to see its diff. The review stays on the same commits until you refresh or reopen it. Use **Show code → Changes** for uncommitted edits. Merge and PR actions use the current branch, so refresh before integrating if the agent has kept working.

### 🗂️ Workspaces that come back
Each project is a workspace in the sidebar, with its own squad. Quit and reopen the app: your workspaces, agents and grid order are all restored, and each agent picks up its own conversation. Claude agents always do. A Codex agent does when it has never shared its folder with another Codex agent (give each its own worktree), and otherwise starts fresh; since Codex resumes the newest session in the folder, a `codex` you ran there yourself in the meantime would be the one it picks up. Quitting while an agent is still working asks first.

### ⚡ One-step setup, from a folder or GitHub
Choose your agents, then pick a local folder or **clone any of your GitHub repos** (private and org repos included, through the `gh` CLI). One click starts the whole squad.

<img src="docs/screenshots/setup.png" alt="The Assemble your agents setup screen" />

### 📝 Code view
Press **⌘E** to switch between your agents and a full editor:

- a file tree that updates live as agents create and edit files,
- VS Code's own editor, with its colours for dozens of languages, multiple cursors, minimap, find and replace, and the command palette (**⇧⌘P**),
- multiple tabs, and **⌘S** to save,
- open files reload automatically when an agent changes them.

TypeScript and JavaScript files are understood, with nothing to set up:

- **point** at a name to see its type and documentation, or at a keyword to see what it does,
- **⌘-click** (or **F12**) to go to a definition, in your code or in a library, and **⌃-** to come back,
- **⇧F12** lists every use across the project, and **F2** renames them all, in files that aren't open too,
- completion suggests what fits and adds missing imports; parameter hints show while you type a call,
- **⇧⌥F** formats the document.

The types of packages are known once they are installed in the folder (an agent's own worktree starts without them).

<img src="docs/screenshots/code.png" alt="The code view with the file tree and editor" />

### 🔗 Code ⇄ agents
Select some lines and press **⌘L** (or use **→** on a file in the tree or in Changes) to drop a reference like `src/a.ts:2-3` into an agent's prompt, with an optional note. It's pasted, not submitted, unless you send with **⌘↵**. References sent to another checkout include the source folder. The other way round, **⌘-click** a file path in an agent's output to open it at that line, or a URL to open it in your browser. Drag files or screenshots from Finder onto a tile to paste their paths.

### 🔎 Quick Open and project search
**⌘P** fuzzy-finds any file. **⇧⌘F** searches the whole project, with match-case, whole-word, regex and include/exclude filters.

### 📖 Markdown preview
**⇧⌘V** (or **Preview** at the end of the tab bar) shows a markdown file rendered, with code colours, images and mermaid diagrams, including edits you haven't saved. Each tab remembers whether it was showing the preview, and links open in your browser or as tabs.

<table>
  <tr>
    <td><img src="docs/screenshots/quick-open.png" alt="Quick Open" /></td>
    <td><img src="docs/screenshots/search.png" alt="Project-wide search" /></td>
  </tr>
</table>

### 🔀 Changes and history
See every file your agents touched with an inline diff, and marked in the file tree. **Review all** puts every change in one scrolling view with its `+N −M`, where you can discard a single hunk (with Undo) or a whole file (new files go to the Trash). Untick the files that shouldn't go in, write a message, **commit** and **push** from the same panel, then browse past commits and their diffs in **History**. With a worktree per agent, pick the agent in the Code view to review just its work.

<img src="docs/screenshots/changes.png" alt="The Changes panel showing an agent's diff, ready to commit" />

### 🎧 Deep Work radio
Long agent runs go better with music. The sidebar has a built-in **SomaFM** player with Groove Salad, Drone Zone, DEF CON Radio and more, showing the track that's playing now.

## Getting started

### Requirements

- **macOS** (the packaged app targets macOS)
- **Node.js 26** and **pnpm**
- The agent CLIs you want on your `PATH`: [`claude`](https://docs.claude.com/en/docs/claude-code) and/or [`codex`](https://github.com/openai/codex)
- *Optional:* the [GitHub CLI](https://cli.github.com) (`gh auth login`) to clone your repos from the setup screen

Squadstorm reads your login shell's `PATH`, so if `claude` works in your terminal, it works here too.

### Run it

```bash
git clone https://github.com/kaldren/Squadstorm.git
cd Squadstorm
pnpm install          # from the repo root: installs every workspace
pnpm dev:ide          # or: cd apps/ide && pnpm dev
```

### Build the app

```bash
pnpm dist          # from apps/ide: builds Squadstorm.app into apps/ide/dist/
```

`apps/ide/scripts/update-app.sh` builds a commit in a separate worktree and installs it to `/Applications`. It works in the background. If Squadstorm is open, the new version goes in as soon as you quit, and a notification tells you so. The log is `~/Library/Logs/squadstorm-ide-update.log`.

To update your installed copy whenever a merge or pull brings new commits into `main` (git skips the hook for a rebase, and for a merge you finish by hand after conflicts), set up the hook once, from the root of your main checkout:

```bash
ln -s ../../apps/ide/scripts/post-merge .git/hooks/post-merge
```

The version at the bottom of the sidebar comes from `apps/ide/package.json`. Raise it from the repo root with `pnpm bump patch` (a fix), `pnpm bump minor` (a feature) or `pnpm bump major`. It only edits the file, so commit it with your change.

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| **⌘E** | Switch between agents and code |
| **⌘P** | Quick Open a file |
| **⇧⌘F** | Search the project |
| **⌘S** | Save the current file |
| **⌘-click** or **F12** (in code) | Go to the definition |
| **⌃-** / **⌃⇧-** | Go back / forward |
| **⇧F12** | Find all references |
| **F2** | Rename a symbol everywhere |
| **⇧⌥F** | Format the document |
| **⇧⌘P** (in the editor) | Command palette |
| **⇧⌘V** | Preview a markdown file |
| **⌘L** | Send the selection (or file) to an agent |
| **⌘-click** (in a tile) | Open a path or URL printed by an agent |
| **⌘↵** | Commit (in the Changes panel) |

## Under the hood

| Layer | Tech |
| --- | --- |
| Shell | Electron + electron-vite |
| Terminals | node-pty, xterm.js (WebGL renderer) |
| Editor | Monaco, coloured by Shiki |
| Language features | TypeScript 7's native language server |
| Diffs | CodeMirror 6 + `@codemirror/merge` |
| UI | React 19, Tailwind CSS 4, Zustand |
| Tests | Vitest (unit), Playwright driving the real Electron app (e2e) |

```
apps/ide/src/
├── main/       # Electron main process: PTYs, git, GitHub, file watching, search, language servers
├── preload/    # The typed bridge between main and renderer
├── renderer/   # React UI: grid, code view, panels, Deep Work
└── shared/     # Pure logic shared by both sides (layout, activity, providers…)
```

Adding a new agent CLI takes one entry in [`src/shared/providers.ts`](src/shared/providers.ts) (under `apps/ide/`).

## Development

```bash
pnpm typecheck     # TypeScript
pnpm test          # unit tests
pnpm test:e2e      # builds the app and runs the Playwright suite, invisibly
                   # (SQUADSTORM_E2E_SHOW=1 pnpm test:e2e to watch it)
```

CI runs the type check, the unit tests and the e2e suite on every pull request.

<div align="center">
<br />

**Stop babysitting one agent. Run a squad.** ⚡

</div>
