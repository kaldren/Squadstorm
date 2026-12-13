import { randomBytes } from 'node:crypto'
import { mkdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { shell } from 'electron'
import { parseNameStatus } from '@shared/git'
import type { BranchReview, WorktreeState } from '@shared/api'
import type { AgentWorktree } from '@shared/types'
import { branchName, nameError, namedBranch, prCommands, worktreeDir } from '@shared/worktrees'
import { git, gitStatus } from './git'
import { gitEnv, run } from './github'
import { resolveCommand } from './shell-env'

// SQUADSTORM_WORKTREES_DIR moves agent worktrees (e2e tests point it at a temp folder).
const baseDir = () => process.env.SQUADSTORM_WORKTREES_DIR ?? join(homedir(), 'SquadstormIDE', 'worktrees')

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false
  )

/**
 * Worktree records come from the renderer: only act on Squadstorm's own branches inside its worktrees
 * folder, so a bad record can never remove or merge something else.
 */
function checked(wt: AgentWorktree): AgentWorktree {
  const rel = relative(resolve(baseDir()), resolve(String(wt?.path)))
  const inside = rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
  if (!inside || !/^squadstorm\/[a-z0-9-]+$/.test(String(wt?.branch)) || !/^[^-\s][^\s]*$/.test(String(wt?.base))) {
    throw new Error('Not a Squadstorm worktree.')
  }
  return wt
}

/** Commits on the agent's branch that its base doesn't have; null when that can't be told (base gone). */
async function aheadOfBase(root: string, wt: AgentWorktree): Promise<number | null> {
  try {
    return Number((await git(root, ['rev-list', '--count', `refs/heads/${wt.base}..refs/heads/${wt.branch}`])).trim())
  } catch {
    return null
  }
}

const hasCommits = (root: string) =>
  git(root, ['rev-parse', '--verify', '--quiet', 'HEAD']).then(
    () => true,
    () => false
  )

/**
 * Why `branch` can't be a new agent's branch in this workspace, or null when it's free. Taken means a
 * local branch of that name or nested under it (git can't have both), or the same branch on a remote:
 * reusing a name pushed for a PR would push new work into that old PR.
 */
async function nameTaken(root: string, branch: string): Promise<string | null> {
  const refs = await git(root, ['for-each-ref', '--format=%(refname)', `refs/heads/${branch}`, `refs/remotes/*/${branch}`]).catch(
    () => ''
  )
  if (refs.trim()) return `A branch named ${branch} already exists. Pick another name.`
  const path = worktreeDir(baseDir(), root, branch)
  if (await exists(path)) return `A folder for ${branch} already exists at ${path}.`
  return null
}

/** Why the typed branch name can't be used, or null when it can; a blank name is always fine (automatic). */
export async function checkName(root: string, name: string): Promise<string | null> {
  const text = String(name ?? '')
  if (!text.trim()) return null
  return nameError(text) ?? (await nameTaken(root, namedBranch(text)))
}

/**
 * A new worktree on a new branch, from the workspace's current branch and commit. The branch is
 * `squadstorm/<name>` when a name is given, otherwise named after the agent's label.
 */
export async function addWorktree(root: string, label: string, name?: string): Promise<AgentWorktree> {
  const { repo, branch: base } = await gitStatus(root)
  if (!repo) throw new Error('This folder is not a git repository.')
  if (!base) throw new Error('The workspace is on a detached HEAD. Check out a branch first.')
  if (!(await hasCommits(root))) throw new Error('The repository has no commits yet. Commit something first.')
  const typed = typeof name === 'string' && name.trim() !== ''
  if (typed) {
    const problem = await checkName(root, name)
    if (problem) throw new Error(problem)
  }
  const branch = typed ? namedBranch(name) : branchName(label, randomBytes(2).toString('hex'))
  const path = worktreeDir(baseDir(), root, branch)
  await mkdir(dirname(path), { recursive: true })
  await git(root, ['worktree', 'add', '-b', branch, path, 'HEAD'])
  return { path, branch, base }
}

// Pin both ends so a later agent commit cannot change an open review.
export async function reviewWorktree(root: string, wt: AgentWorktree): Promise<BranchReview> {
  checked(wt)
  const tip = (await git(root, ['rev-parse', '--verify', `refs/heads/${wt.branch}`])).trim()
  const target = (await git(root, ['rev-parse', '--verify', `refs/heads/${wt.base}`])).trim()
  const base = (await git(root, ['merge-base', target, tip])).trim()
  const [count, changes] = await Promise.all([
    git(root, ['rev-list', '--count', `${target}..${tip}`]),
    git(root, ['diff', '--name-status', '-z', '-M', base, tip])
  ])
  return { base, tip, commits: Number(count.trim()), files: parseNameStatus(changes) }
}

/** What removing the worktree would lose. */
export async function inspectWorktree(root: string, wt: AgentWorktree): Promise<WorktreeState> {
  checked(wt)
  const present = await exists(wt.path)
  const changes = present ? (await gitStatus(wt.path)).changes.length : 0
  return { exists: present, changes, ahead: await aheadOfBase(root, wt) }
}

/**
 * Removes the worktree (`force` discards its uncommitted changes, so only after the user agreed) and
 * deletes its branch when git considers it merged. A branch with work of its own is kept.
 */
export async function removeWorktree(root: string, wt: AgentWorktree, force: boolean): Promise<{ branchKept: boolean }> {
  checked(wt)
  if (await exists(wt.path)) await git(root, ['worktree', 'remove', ...(force ? ['--force'] : []), wt.path])
  await git(root, ['worktree', 'prune']).catch(() => {})
  try {
    // -d alone checks the upstream after a push, even if the base lacks the work.
    if ((await aheadOfBase(root, wt)) !== 0) return { branchKept: true }
    await git(root, ['branch', '-d', wt.branch])
    return { branchKept: false }
  } catch {
    const kept = await git(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${wt.branch}`]).then(
      () => true,
      () => false
    )
    return { branchKept: kept }
  }
}

async function requireAgent(wt: AgentWorktree): Promise<void> {
  const agent = await gitStatus(wt.path)
  if (!agent.repo || agent.branch !== wt.branch) {
    throw new Error(`Check out ${wt.branch} in the agent worktree first.`)
  }
  if (await mergeHead(wt.path)) throw new Error('Finish the existing merge in the agent worktree first.')
  if (agent.changes.length > 0) {
    throw new Error(`The agent has ${agent.changes.length} uncommitted change(s). Commit them in its worktree first.`)
  }
}

async function mergeHead(root: string): Promise<string | null> {
  return git(root, ['rev-parse', '--verify', '--quiet', 'MERGE_HEAD']).then((s) => s.trim(), () => null)
}

/** Merges the agent's committed work into its base branch, in the workspace folder. */
export async function mergeWorktree(root: string, wt: AgentWorktree): Promise<{ commits: number }> {
  checked(wt)
  const workspace = await gitStatus(root, true)
  if (workspace.branch !== wt.base) {
    throw new Error(`The workspace is on ${workspace.branch ?? 'a detached HEAD'}. Check out ${wt.base} to merge into it.`)
  }
  if (await mergeHead(root)) throw new Error('Finish the existing merge in the workspace first.')
  if (workspace.changes.length) throw new Error('Commit or stash workspace changes before merging.')
  await requireAgent(wt)
  const tip = (await git(root, ['rev-parse', '--verify', `refs/heads/${wt.branch}`])).trim()
  const commits = await aheadOfBase(root, wt)
  if (commits === null) throw new Error('Could not compare the agent and base branches.')
  if (commits === 0) throw new Error(`Nothing to merge: ${wt.branch} has no commits that ${wt.base} lacks.`)
  try {
    await git(root, ['merge', '--no-ff', '--no-edit', tip])
  } catch (e) {
    // git reports conflicts on stdout (and in the user's language), so look for the merge it left
    // half done rather than at the message.
    if ((await mergeHead(root)) !== tip) throw e
    await git(root, ['merge', '--abort'])
    throw new Error(`Merging would conflict with ${wt.base}. Ask the agent to merge ${wt.base} into its branch first.`)
  }
  return { commits }
}

/** Pushes the agent's branch and opens a PR for it with gh; returns the PR URL. */
export async function openWorktreePr(root: string, wt: AgentWorktree): Promise<string> {
  checked(wt)
  await requireAgent(wt)
  if (!(await aheadOfBase(root, wt))) throw new Error('No agent commits to publish against this base.')
  const env = await gitEnv()
  const gh = resolveCommand('gh', env.PATH ?? '')
  if (!gh) throw new Error('Install the GitHub CLI (gh) and run `gh auth login` to open PRs.')
  const { push, pr } = prCommands(wt)
  await git(root, push)
  const url = (await run(gh, pr, env, wt.path)).trim().split('\n').pop() ?? ''
  if (/^https:\/\//.test(url)) void shell.openExternal(url)
  return url
}
