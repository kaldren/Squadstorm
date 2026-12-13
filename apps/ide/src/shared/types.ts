import type { Provider } from './providers'

/** An agent's own git worktree, on its own branch. */
export interface AgentWorktree {
  /** Absolute path of the worktree folder. */
  path: string
  branch: string
  /** The workspace branch it was created from, and merges back into. */
  base: string
}

export interface AgentConfig {
  id: string
  provider: Provider
  /** The automatic name ("Claude 1"); it keeps numbering and automatic branch names stable. */
  label: string
  /** The name the user gave it; shown instead of `label`. */
  name?: string
  /** Set when the agent works in its own worktree instead of the workspace folder. */
  worktree?: AgentWorktree
  /** A shell sharing an isolated agent's checkout. Only the owner manages the branch. */
  terminalFor?: string
  /** It has run before, so the next launch resumes its conversation. */
  started?: boolean
  /** The CLI session it resumes, when not its own id (after its first session couldn't be resumed). */
  sessionId?: string
  /** Another agent of the same CLI worked in its folder at some point, so "the newest session there" may not be its own. */
  sharedFolder?: boolean
}

export const TASK_STATES = ['To do', 'In progress', 'Blocked', 'Review', 'Done'] as const

export interface Task {
  id: string
  title: string
  instructions: string
  ownerId?: string
  status: (typeof TASK_STATES)[number]
}

export interface Workspace {
  brief?: string
  tasks?: Task[]
  id: string
  name: string
  path: string
  /** `owner/name` when the workspace is a clone of a GitHub repo. */
  repo?: string
  /** New agents get their own worktree. */
  isolate?: boolean
  agents: AgentConfig[]
}

export interface AppState {
  workspaces: Workspace[]
  activeWorkspaceId: string | null
}
