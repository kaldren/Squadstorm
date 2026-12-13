import { lstat, readFile, rm } from 'node:fs/promises'
import { shell } from 'electron'
import { LOG_FORMAT, NOT_A_REPO, parseLog, parseNameStatus, parseNumstat, parseStatus, type Commit, type FileChange, type DiffSides, type DiscardAllResult, type DiscardRequest, type GitStatus, type LineStats } from '@shared/git'
import { readText, resolveInside } from './files'
import { gitEnv, run } from './github'
import { resolveCommand } from './shell-env'

export async function git(root: string, args: string[]): Promise<string> {
  const env = await gitEnv()
  const file = resolveCommand('git', env.PATH ?? '') ?? 'git'
  return run(file, args, env, root)
}

export async function gitStatus(root: string, wholeRepo = false): Promise<GitStatus> {
  try {
    // Porcelain always reports repo-relative paths, even when the workspace is a subdirectory.
    const [out, remotes, prefix] = await Promise.all([
      git(root, ['status', '--porcelain=v1', '-b', '-z', '--untracked-files=all', ...(wholeRepo ? [] : ['--', '.'])]),
      git(root, ['remote']),
      wholeRepo ? '' : git(root, ['rev-parse', '--show-prefix']).then((s) => s.replace(/\n$/, ''))
    ])
    const status = parseStatus(out)
    if (prefix) {
      for (const change of status.changes) {
        change.path = change.path.slice(prefix.length)
        if (change.from) change.from = change.from.slice(prefix.length)
      }
    }
    return { ...status, remote: remotes.trim().length > 0 }
  } catch {
    return NOT_A_REPO
  }
}

/** Tracked and untracked files, minus anything .gitignore excludes. Throws outside a repo. */
export async function gitFiles(root: string): Promise<string[]> {
  const out = await git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard'])
  // Tracked files deleted from disk would open as an error, so leave them out.
  const deleted = new Set((await git(root, ['ls-files', '-z', '--deleted'])).split('\0'))
  return [...new Set(out.split('\0'))].filter((p) => p && !deleted.has(p))
}

/** Most recent commits on HEAD, newest first. Empty for repos without commits yet. */
export async function gitLog(root: string, limit = 200): Promise<Commit[]> {
  const out = await git(root, ['log', '-z', `--max-count=${limit}`, `--format=${LOG_FORMAT}`]).catch(() => '')
  return parseLog(out)
}

// What a root commit is compared against.
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'

/** The commit a commit's changes are shown against: its first parent, or nothing for a root commit. */
async function parentOf(root: string, hash: string): Promise<string> {
  const [, parent] = (await git(root, ['rev-list', '--parents', '-n', '1', hash])).trim().split(' ')
  return parent ?? EMPTY_TREE
}

/** Files a commit changed, compared with its first parent. */
export async function gitCommitFiles(root: string, hash: string): Promise<FileChange[]> {
  const base = await parentOf(root, hash)
  return parseNameStatus(await git(root, ['diff', '--name-status', '-z', '-M', base, hash]))
}

/** A file before and after a commit. `from` is its old path if the commit renamed it. */
export async function gitCommitDiff(root: string, hash: string, path: string, from?: string, against?: string): Promise<DiffSides> {
  const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
  if (!oid.test(hash) || (against !== undefined && !oid.test(against))) throw new Error('Invalid commit ID.')
  const base = against ?? await parentOf(root, hash)
  const [original, modified] = await Promise.all([
    git(root, ['show', `${base}:${from ?? path}`]).catch(() => ''),
    git(root, ['show', `${hash}:${path}`]).catch(() => '')
  ])
  return { original, modified }
}

export async function gitDiff(root: string, path: string, from?: string): Promise<DiffSides> {
  const [original, modified] = await Promise.all([
    git(root, ['show', `HEAD:./${from ?? path}`]).catch(() => ''),
    readFile(resolveInside(root, path), 'utf8').catch(() => '')
  ])
  return { original, modified }
}

/** Commit only listed paths, preserving any unrelated changes already staged. */
export async function gitCommit(root: string, message: string, paths: string[]): Promise<void> {
  if (!message.trim()) throw new Error('Write a commit message first.')
  if (!paths.length) throw new Error('Pick at least one file to commit.')
  paths.forEach((p) => resolveInside(root, p))
  // commit --only reads tracked paths from disk, even staged deletions and both sides of renames.
  // Only new files need adding. Never let a file replaced by a directory expand to other paths.
  const listed = await git(root, ['--literal-pathspecs', 'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...paths])
  const selected = new Set(paths)
  if (listed.split('\0').some((path) => path && !selected.has(path))) {
    throw new Error('The selected files changed. Review the list again.')
  }
  const others = await git(root, ['--literal-pathspecs', 'ls-files', '-z', '--others', '--exclude-standard', '--', ...paths])
  const added = others.split('\0').filter((path) => path && selected.has(path))
  if (added.length) await git(root, ['--literal-pathspecs', 'add', '--intent-to-add', '--', ...added])
  await git(root, ['--literal-pathspecs', 'commit', '--only', '-m', message, '--', ...paths])
}

/** Lines added and removed per changed file, untracked files included; null counts for binary files. */
export async function gitNumstat(root: string): Promise<Record<string, LineStats>> {
  const hasHead = await git(root, ['rev-parse', '--verify', '--quiet', 'HEAD']).then(
    () => true,
    () => false
  )
  const stats = parseNumstat(await git(root, ['diff', '--relative', '--numstat', '-z', hasHead ? 'HEAD' : EMPTY_TREE]))
  // Untracked files aren't in the diff: every line is added.
  for (const change of (await gitStatus(root)).changes) {
    if (change.path in stats || change.kind !== 'A') continue
    const read = await readText(root, change.path).catch(() => ({ error: 'unreadable' }))
    stats[change.path] =
      'error' in read
        ? { added: null, removed: null }
        : { added: read.content === '' ? 0 : read.content.split('\n').length - (read.content.endsWith('\n') ? 1 : 0), removed: 0 }
  }
  return stats
}

/** Moves a file to the Trash (e2e tests record it and delete it instead). */
async function trash(root: string, path: string): Promise<void> {
  const full = resolveInside(root, path)
  // Already gone (a staged new file deleted since, say): nothing to keep.
  if (!(await lstat(full).then(() => true, () => false))) return
  if (process.env.SQUADSTORM_E2E) {
    ;((globalThis as any).__squadstormTrashed ??= []).push(full)
    await rm(full)
  } else {
    await shell.trashItem(full)
  }
}

/**
 * Throws away a file's uncommitted change: tracked files go back to HEAD, new files go to the Trash,
 * a rename is undone.
 */
export async function gitDiscard(root: string, requested: FileChange): Promise<void> {
  // Act on what git says now, not on the renderer's record: it may be seconds old, and only an exact
  // current change entry may be discarded.
  const change = (await gitStatus(root)).changes.find((c) => c.path === requested?.path)
  if (!change) throw new Error(`${requested?.path} has no uncommitted changes any more.`)
  if (change.kind === 'C') throw new Error(`${change.path} has a merge conflict. Resolve it first.`)
  await discardChange(root, change)
}

/**
 * Discards each confirmed change, one by one as `gitDiscard` would, and carries on past any that can't
 * be. A change is touched only if git still has it with the kind the user confirmed; anything that
 * appeared or changed kind since stays. Conflicts are skipped.
 */
export async function gitDiscardAll(root: string, confirmed: DiscardRequest[]): Promise<DiscardAllResult> {
  const kinds = new Map(confirmed.map((c) => [c.path, c.kind]))
  const result: DiscardAllResult = { discarded: 0, skipped: [] }
  for (const change of (await gitStatus(root)).changes) {
    if (!kinds.has(change.path)) continue
    const skip = (reason: string) => result.skipped.push({ path: change.path, reason })
    if (change.kind === 'C') skip('merge conflict')
    else if (kinds.get(change.path) !== change.kind) skip('changed since you confirmed')
    else {
      try {
        await discardChange(root, change)
        result.discarded++
      } catch (e) {
        skip((e as Error).message.trim())
      }
    }
  }
  return result
}

/** Throws away one change, given as git's current entry for it (never a conflict). */
async function discardChange(root: string, change: FileChange): Promise<void> {
  resolveInside(root, change.path)
  const restore = (path: string) =>
    git(root, ['--literal-pathspecs', 'restore', '--source=HEAD', '--staged', '--worktree', '--', path])
  const unstage = (path: string) => git(root, ['--literal-pathspecs', 'rm', '--cached', '--quiet', '--ignore-unmatch', '--', path])
  // A rename (also one deleted since, which git reports as D) puts the old path back, and the new path
  // is then a new file.
  if (change.from) {
    resolveInside(root, change.from)
    await restore(change.from)
  } else if (change.kind === 'M' || change.kind === 'D') {
    return void (await restore(change.path))
  }
  await unstage(change.path)
  await trash(root, change.path)
}

export async function gitPush(root: string): Promise<void> {
  const { upstream } = await gitStatus(root)
  // First push of a new branch: publish it and track it.
  await git(root, upstream ? ['push'] : ['push', '-u', 'origin', 'HEAD'])
}
