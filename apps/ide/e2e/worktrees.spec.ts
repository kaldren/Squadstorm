import { _electron as electron, expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { editorText } from './editor'

// Stand-in for the agent CLIs: says where it runs and on which branch, then runs whatever the test
// types, so the test can make an agent write and commit files in its own folder.
// Report the checkout as one startup message. Git can take longer than the first PTY read.
const FAKE_AGENT = 'printf "pwd=%s\\nbranch=%s\\n" "$(pwd)" "$(git branch --show-current)"; exec sh'

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' })

/** The ✕ of a workspace in the sidebar only shows on hover. */
async function closeWorkspace(page: Page, name: string) {
  await page.locator('nav [role="button"]').filter({ hasText: name }).hover()
  await page.getByRole('button', { name: `Close ${name}`, exact: true }).click()
}

function repo(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'squadstorm-e2e-repo-')))
  git(dir, 'init', '-q', '-b', 'main')
  git(dir, 'config', 'user.email', 'e2e@example.com')
  git(dir, 'config', 'user.name', 'E2E')
  writeFileSync(join(dir, 'README.md'), '# app\n')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'init')
  return dir
}

interface Session {
  app: ElectronApplication
  page: Page
  /** Messages of confirm/alert dialogs so far. */
  dialogs: string[]
  /** Answers for upcoming confirm dialogs, in order; when empty, confirms are accepted. */
  answers: boolean[]
}

async function launch(project: string, command = FAKE_AGENT): Promise<Session> {
  const app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      SQUADSTORM_E2E: '1',
      SQUADSTORM_USER_DATA: mkdtempSync(join(tmpdir(), 'squadstorm-e2e-data-')),
      SQUADSTORM_WORKTREES_DIR: realpathSync(mkdtempSync(join(tmpdir(), 'squadstorm-e2e-worktrees-'))),
      SQUADSTORM_AGENT_CMD: command
    }
  })
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
  }, project)
  const page = await app.firstWindow()
  const session: Session = { app, page, dialogs: [], answers: [] }
  page.on('dialog', (d) => {
    session.dialogs.push(d.message())
    void (d.type() === 'confirm' && session.answers.shift() === false ? d.dismiss() : d.accept())
  })
  return session
}

async function output(app: ElectronApplication, tile: Locator): Promise<string> {
  const id = await tile.getAttribute('data-agent-id')
  return app.evaluate((_electron, agentId) => (globalThis as any).__squadstormPtys.backlogs()[agentId!] ?? '', id)
}

/** The folder an agent reports it runs in. */
async function cwdOf(app: ElectronApplication, tile: Locator): Promise<string> {
  await expect.poll(() => output(app, tile)).toMatch(/pwd=\S+/)
  return (await output(app, tile)).match(/pwd=(\S+)/)![1]
}

async function run(page: Page, tile: Locator, command: string) {
  await tile.click()
  await page.keyboard.type(command)
  await page.keyboard.press('Enter')
}

async function start(s: Session, { codex = 0, isolate = true } = {}) {
  for (let i = 0; i < codex; i++) await s.page.getByTestId('count-codex').getByLabel('More').click()
  await s.page.getByTestId('pick-folder').click()
  const box = s.page.getByTestId('isolate')
  await expect(box).toBeVisible()
  if (isolate) await box.check()
  await s.page.getByTestId('start').click()
}

test('isolated agents work in their own worktrees', async () => {
  const project = repo()
  const s = await launch(project)
  await start(s, { codex: 1 })

  const tiles = s.page.getByTestId('agent-tile')
  await expect(tiles).toHaveCount(2)
  await expect(tiles.nth(0).getByTestId('agent-branch')).toHaveText(/^squadstorm\/claude-1-[0-9a-f]{4}$/)
  await expect(tiles.nth(1).getByTestId('agent-branch')).toHaveText(/^squadstorm\/codex-1-[0-9a-f]{4}$/)

  // Each agent runs in its own folder, on its own branch.
  const [claude, codex] = [await cwdOf(s.app, tiles.nth(0)), await cwdOf(s.app, tiles.nth(1))]
  expect(claude).not.toBe(project)
  expect(codex).not.toBe(project)
  expect(claude).not.toBe(codex)
  expect(await output(s.app, tiles.nth(0))).toContain('branch=squadstorm/claude-1-')
  expect(await output(s.app, tiles.nth(1))).toContain('branch=squadstorm/codex-1-')

  // What one agent writes stays in its worktree.
  await run(s.page, tiles.nth(0), 'echo hi > wt-only.txt')
  await expect.poll(() => existsSync(join(claude, 'wt-only.txt'))).toBe(true)
  expect(existsSync(join(codex, 'wt-only.txt'))).toBe(false)
  expect(existsSync(join(project, 'wt-only.txt'))).toBe(false)

  // The workspace's own code view never sees worktrees: not in Quick Open, not in Changes.
  await s.page.getByRole('tab', { name: 'Code' }).click()
  await s.page.getByTestId('quick-open').click()
  await s.page.getByTestId('quick-open-input').fill('wt-only')
  await expect(s.page.getByRole('dialog', { name: 'Go to file' })).toContainText('No matching files')
  await s.page.keyboard.press('Escape')
  await s.page.getByRole('tab', { name: 'changes' }).click()
  await expect(s.page.getByText('No changes.')).toBeVisible()

  // Scoped to Claude 1's worktree, the code view shows its change and diff.
  const scope = s.page.getByTestId('code-scope')
  await scope.selectOption({ label: await scope.locator('option', { hasText: 'Claude 1' }).innerText() })
  await s.page.getByRole('tab', { name: 'changes' }).filter({ visible: true }).click()
  const change = s.page.getByTestId('change-entry').filter({ hasText: 'wt-only.txt', visible: true })
  await expect(change).toHaveCount(1)
  await change.click()
  await expect(s.page.getByTestId('diff-view').filter({ visible: true })).toContainText('wt-only.txt')

  // Its review holds only that agent's change.
  await s.page.getByTestId('review-all').filter({ visible: true }).click()
  const reviewed = s.page.getByTestId('review-file').filter({ visible: true })
  await expect(reviewed).toHaveCount(1)
  await expect(reviewed).toHaveAttribute('data-path', 'wt-only.txt')

  await s.app.close()
})

test("merge brings an agent's commits back", async () => {
  const project = repo()
  const s = await launch(project)
  await start(s)
  const tile = s.page.getByTestId('agent-tile')
  const worktree = await cwdOf(s.app, tile)

  await run(s.page, tile, 'echo feature > feature.txt && git add -A && git commit -qm "Agent work"')
  await expect.poll(() => git(worktree, 'log', '-1', '--format=%s').trim()).toBe('Agent work')

  await tile.getByTestId('agent-menu').click()
  await s.page.getByTestId('agent-merge').click()
  await expect(tile.getByTestId('agent-message')).toContainText('Merged 1 commit from Claude 1 into main')
  expect(git(project, 'log', '--format=%s', 'main')).toContain('Agent work')
  expect(existsSync(join(project, 'feature.txt'))).toBe(true)

  // Merging again has nothing to bring.
  await tile.getByTestId('agent-menu').click()
  await s.page.getByTestId('agent-merge').click()
  await expect(tile.getByTestId('agent-message')).toContainText('Nothing to merge')

  await s.app.close()
})

/** Adds an agent from the header with Own worktree on, typing `name` as its branch name. */
async function addNamed(page: Page, provider: string, name: string) {
  await page.getByRole('button', { name: `+ ${provider}` }).click()
  await page.getByTestId('branch-name').fill(name)
  await page.getByTestId('branch-name').press('Enter')
}

test('a named agent works on its own branch', async () => {
  const project = repo()
  const s = await launch(project)
  await start(s)
  const tiles = s.page.getByTestId('agent-tile')
  await expect(tiles).toHaveCount(1)

  await s.page.getByRole('button', { name: '+ Claude' }).click()
  await expect(s.page.getByTestId('branch-name-preview')).toHaveText('squadstorm/claude-2-… (automatic)')
  await s.page.getByTestId('branch-name').fill('Login fix')
  await expect(s.page.getByTestId('branch-name-preview')).toHaveText('squadstorm/login-fix')
  await s.page.getByTestId('branch-name').press('Enter')
  await expect(s.page.getByTestId('branch-name')).toHaveCount(0)

  await expect(tiles).toHaveCount(2)
  const named = tiles.nth(1)
  await expect(named.getByTestId('agent-branch')).toHaveText('squadstorm/login-fix')
  const worktree = await cwdOf(s.app, named)
  expect(basename(worktree)).toBe('login-fix')
  expect(await output(s.app, named)).toContain('branch=squadstorm/login-fix')

  // The Code view's scope picker lists it under its name.
  await s.page.getByRole('tab', { name: 'Code' }).click()
  await expect(s.page.getByTestId('code-scope').locator('option', { hasText: 'squadstorm/login-fix' })).toHaveCount(1)
  await s.page.getByRole('tab', { name: 'Agents' }).click()

  // Its work merges back like any other agent's.
  await run(s.page, named, 'echo login > login.txt && git add -A && git commit -qm "Login fix"')
  await expect.poll(() => git(worktree, 'log', '-1', '--format=%s').trim()).toBe('Login fix')
  await named.getByTestId('agent-menu').click()
  await s.page.getByTestId('agent-merge').click()
  await expect(named.getByTestId('agent-message')).toContainText('Merged 1 commit from Claude 2 into main')
  expect(git(project, 'log', '--format=%s', 'main')).toContain('Login fix')
  expect(existsSync(join(project, 'login.txt'))).toBe(true)

  await s.app.close()
})

test('an empty name gets an automatic branch', async () => {
  const project = repo()
  const s = await launch(project)
  await start(s)
  const tiles = s.page.getByTestId('agent-tile')
  await expect(tiles).toHaveCount(1)

  await s.page.getByRole('button', { name: '+ Claude' }).click()
  await s.page.getByTestId('branch-name').press('Enter')
  await expect(tiles).toHaveCount(2)
  await expect(tiles.nth(1).getByTestId('agent-branch')).toHaveText(/^squadstorm\/claude-2-[0-9a-f]{4}$/)

  await s.app.close()
})

test('a taken name is refused', async () => {
  const project = repo()
  git(project, 'branch', 'squadstorm/taken')
  const s = await launch(project)
  await start(s)
  const tiles = s.page.getByTestId('agent-tile')
  await expect(tiles).toHaveCount(1)

  await addNamed(s.page, 'Claude', 'taken')
  await expect(s.page.getByTestId('branch-name-error')).toContainText('already exists')
  await expect(s.page.getByTestId('branch-name')).toHaveValue('taken')
  await expect(tiles).toHaveCount(1)

  // A branch that only exists on a remote (pushed for a PR, then deleted locally) is taken too, and
  // so is a name with branches nested under it.
  git(project, 'update-ref', 'refs/remotes/origin/squadstorm/shipped', 'HEAD')
  git(project, 'branch', 'squadstorm/nested/inside')
  for (const name of ['shipped', 'nested']) {
    await s.page.getByTestId('branch-name').fill(name)
    await s.page.getByTestId('branch-name').press('Enter')
    await expect(s.page.getByTestId('branch-name-error')).toContainText('already exists')
  }
  await expect(tiles).toHaveCount(1)

  // The main process refuses it on its own too, whatever the renderer checked.
  const refused = await s.page.evaluate(
    (root) => (window as any).api.worktrees.add(root, 'Claude 9', 'taken').then(() => 'created', (e: Error) => e.message),
    project
  )
  expect(refused).toContain('A branch named squadstorm/taken already exists')

  // A name with nothing usable is refused before asking git.
  await s.page.getByTestId('branch-name').fill('!!!')
  await s.page.getByTestId('branch-name').press('Enter')
  await expect(s.page.getByTestId('branch-name-error')).toHaveText('Use letters or digits.')

  // Escape closes it and adds nothing.
  await s.page.getByTestId('branch-name').press('Escape')
  await expect(s.page.getByTestId('branch-name')).toHaveCount(0)
  await expect(tiles).toHaveCount(1)
  expect(git(project, 'branch', '--list', 'squadstorm/*', '--format=%(refname:short)').trim().split('\n')).toEqual([
    expect.stringMatching(/^squadstorm\/claude-1-[0-9a-f]{4}$/),
    'squadstorm/nested/inside',
    'squadstorm/taken'
  ])

  await s.app.close()
})

test('removing an agent', async () => {
  const project = repo()
  const s = await launch(project)
  await start(s)
  const tiles = s.page.getByTestId('agent-tile')
  const branches = () => git(project, 'branch', '--list', 'squadstorm/*', '--format=%(refname:short)').trim()
  const remove = (label: string) => s.page.getByRole('button', { name: `Remove ${label}` }).click()

  // Clean, with nothing of its own: worktree and branch go without a question.
  const clean = await cwdOf(s.app, tiles.first())
  await remove('Claude 1')
  await expect(tiles).toHaveCount(0)
  await expect.poll(() => existsSync(clean)).toBe(false)
  expect(branches()).toBe('')
  expect(s.dialogs).toEqual([])

  // Uncommitted changes: asks first; cancelling keeps everything. (With no agents left, the next one is
  // Claude 1 again.)
  await s.page.getByRole('button', { name: '+ Claude' }).click()
  await s.page.getByTestId('branch-name').press('Enter')
  await expect(tiles).toHaveCount(1)
  const dirty = await cwdOf(s.app, tiles.first())
  await run(s.page, tiles.first(), 'echo wip > wip.txt')
  await expect.poll(() => existsSync(join(dirty, 'wip.txt'))).toBe(true)
  s.answers.push(false)
  await remove('Claude 1')
  await expect.poll(() => s.dialogs.length).toBe(1)
  expect(s.dialogs[0]).toContain('Discard uncommitted changes in the worktree of Claude 1 (1 change)')
  await expect(tiles).toHaveCount(1)
  expect(existsSync(join(dirty, 'wip.txt'))).toBe(true)
  await remove('Claude 1')
  await expect(tiles).toHaveCount(0)
  await expect.poll(() => existsSync(dirty)).toBe(false)
  expect(branches()).toBe('')

  // Commits that aren't merged: the worktree goes, the branch stays, and it says so.
  await s.page.getByRole('button', { name: '+ Claude' }).click()
  await s.page.getByTestId('branch-name').press('Enter')
  const committed = await cwdOf(s.app, tiles.first())
  await run(s.page, tiles.first(), 'echo done > done.txt && git add -A && git commit -qm "Unmerged work"')
  await expect.poll(() => git(committed, 'log', '-1', '--format=%s').trim()).toBe('Unmerged work')
  await remove('Claude 1')
  await expect(tiles).toHaveCount(0)
  await expect.poll(() => existsSync(committed)).toBe(false)
  expect(branches()).toMatch(/^squadstorm\/claude-1-[0-9a-f]{4}$/)
  expect(s.dialogs.at(-1)).toMatch(/^Kept squadstorm\/claude-1-[0-9a-f]{4}: it has commits that aren't merged yet\.$/)

  await s.app.close()
})

test('a merge that would conflict is undone and explained', async () => {
  const project = repo()
  const s = await launch(project)
  await start(s)
  const tile = s.page.getByTestId('agent-tile')
  const worktree = await cwdOf(s.app, tile)

  await run(s.page, tile, 'echo agent > README.md && git commit -qam "Agent edit"')
  await expect.poll(() => git(worktree, 'log', '-1', '--format=%s').trim()).toBe('Agent edit')
  writeFileSync(join(project, 'README.md'), 'mine\n')
  git(project, 'commit', '-qam', 'My edit')

  await tile.getByTestId('agent-menu').click()
  await s.page.getByTestId('agent-merge').click()
  await expect(tile.getByTestId('agent-message')).toContainText('Merging would conflict with main')
  // The workspace is left exactly as it was: no merge in progress, no conflict markers.
  expect(() => git(project, 'rev-parse', '-q', '--verify', 'MERGE_HEAD')).toThrow()
  expect(git(project, 'status', '--porcelain').trim()).toBe('')

  await s.app.close()
})

test('closing a workspace releases every worktree after one question', async () => {
  const project = repo()
  const s = await launch(project)
  await start(s, { codex: 1 })
  const tiles = s.page.getByTestId('agent-tile')
  await expect(tiles).toHaveCount(2)
  const [claude, codex] = [await cwdOf(s.app, tiles.nth(0)), await cwdOf(s.app, tiles.nth(1))]
  await run(s.page, tiles.nth(1), 'echo wip > wip.txt')
  await expect.poll(() => existsSync(join(codex, 'wip.txt'))).toBe(true)

  // Turning isolation off: the next agent shares the workspace folder.
  await s.page.getByTestId('isolate-toggle').uncheck()
  await s.page.getByRole('button', { name: '+ Claude' }).click()
  await expect(tiles).toHaveCount(3)
  expect(await cwdOf(s.app, tiles.nth(2))).toBe(project)
  await expect(tiles.nth(2).getByTestId('agent-branch')).toHaveCount(0)

  const close = () => closeWorkspace(s.page, basename(project))
  // Declining to discard keeps the workspace and every agent.
  s.answers.push(true, false)
  await close()
  await expect.poll(() => s.dialogs.length).toBe(2)
  expect(s.dialogs[1]).toContain('Codex 1 (1 change)')
  await expect(tiles).toHaveCount(3)
  expect(existsSync(join(codex, 'wip.txt'))).toBe(true)

  // Agreeing removes both worktrees and the workspace.
  s.answers.push(true, true)
  await close()
  await expect(s.page.getByTestId('pick-folder')).toBeVisible()
  await expect.poll(() => [existsSync(claude), existsSync(codex)]).toEqual([false, false])
  expect(git(project, 'branch', '--list', 'squadstorm/*').trim()).toBe('')

  await s.app.close()
})

test('a workspace whose folder is gone can still be closed', async () => {
  const project = repo()
  const s = await launch(project)
  await start(s)
  await cwdOf(s.app, s.page.getByTestId('agent-tile'))
  rmSync(project, { recursive: true, force: true })

  s.answers.push(true, true)
  await closeWorkspace(s.page, basename(project))
  await expect.poll(() => s.dialogs.at(-1) ?? '').toContain('Remove it from Squadstorm anyway')
  await expect(s.page.getByTestId('pick-folder')).toBeVisible()

  await s.app.close()
})

test('repos without commits offer no worktrees', async () => {
  const project = realpathSync(mkdtempSync(join(tmpdir(), 'squadstorm-e2e-empty-')))
  git(project, 'init', '-q', '-b', 'main')
  const s = await launch(project)
  await s.page.getByTestId('pick-folder').click()
  await expect(s.page.getByTestId('start')).toBeEnabled()
  await s.page.waitForTimeout(500)
  await expect(s.page.getByTestId('isolate')).toHaveCount(0)
  await s.page.getByTestId('start').click()
  await expect(s.page.getByTestId('isolate-toggle')).toBeDisabled()
  await expect(s.page.getByTestId('agent-tile')).toHaveCount(1)

  await s.app.close()
})

test('a renamed agent keeps its branch', async () => {
  const project = repo()
  const s = await launch(project)
  await start(s)
  const tile = s.page.getByTestId('agent-tile')
  const branch = tile.getByTestId('agent-branch')
  await expect(branch).toHaveText(/^squadstorm\/claude-1-[0-9a-f]{4}$/)
  const before = await branch.innerText()
  const cwd = await cwdOf(s.app, tile)

  await tile.getByTestId('agent-name').dblclick()
  await tile.getByTestId('agent-name-input').fill('Google OAuth')
  await tile.getByTestId('agent-name-input').press('Enter')
  await expect(tile.getByTestId('agent-name')).toHaveText('Google OAuth')

  // Branch and folder stay; the Code view's scope picker lists it under its new name.
  await expect(branch).toHaveText(before)
  expect(git(cwd, 'branch', '--show-current').trim()).toBe(before)
  await s.page.getByRole('tab', { name: 'Code' }).click()
  await expect(s.page.getByTestId('code-scope').locator('option', { hasText: `Google OAuth · ${before}` })).toHaveCount(1)

  // Removing it with uncommitted work asks about it by its new name.
  await s.page.getByRole('tab', { name: 'Agents' }).click()
  await run(s.page, tile, 'echo wip > wip.txt')
  await expect.poll(() => existsSync(join(cwd, 'wip.txt'))).toBe(true)
  s.answers.push(false)
  await s.page.getByRole('button', { name: 'Remove Google OAuth' }).click()
  await expect.poll(() => s.dialogs.length).toBe(1)
  expect(s.dialogs[0]).toContain('Discard uncommitted changes in the worktree of Google OAuth (1 change)')
  await expect(tile).toHaveCount(1)

  await s.app.close()
})

test('squad safety: a published branch is kept until its base includes the work', async () => {
  const project = repo()
  const remote = mkdtempSync(join(tmpdir(), 'squadstorm-remote-'))
  git(remote, 'init', '--bare', '-q')
  git(project, 'remote', 'add', 'origin', remote)
  const s = await launch(project)
  try {
    await start(s)
    const folder = await cwdOf(s.app, s.page.getByTestId('agent-tile'))
    const branch = git(folder, 'branch', '--show-current').trim()
    git(folder, 'commit', '--allow-empty', '-qm', 'Unmerged')
    git(folder, 'push', '-qu', 'origin', branch)
    await s.page.getByRole('button', { name: 'Remove Claude 1' }).click()
    await expect(s.page.getByTestId('agent-tile')).toHaveCount(0)
    expect(git(project, 'branch', '--list', branch)).toContain(branch)
  } finally {
    await s.app.close()
  }
})

test('squad safety: a merge started elsewhere survives an agent merge attempt', async () => {
  const project = repo()
  const s = await launch(project)
  try {
    await start(s)
    const tile = s.page.getByTestId('agent-tile')
    git(await cwdOf(s.app, tile), 'commit', '--allow-empty', '-qm', 'Agent')
    git(project, 'switch', '-qc', 'unrelated')
    writeFileSync(join(project, 'README.md'), 'other\n')
    git(project, 'commit', '-qam', 'other')
    git(project, 'switch', '-q', 'main')
    writeFileSync(join(project, 'README.md'), 'mine\n')
    git(project, 'commit', '-qam', 'mine')
    expect(() => git(project, 'merge', 'unrelated')).toThrow()
    const before = git(project, 'ls-files', '-u')
    expect(before).toBeTruthy()
    await tile.getByTestId('agent-menu').click()
    await s.page.getByTestId('agent-merge').click()
    await expect(tile.getByTestId('agent-message')).toBeVisible()
    expect(git(project, 'ls-files', '-u')).toBe(before)
    expect(git(project, 'rev-parse', 'MERGE_HEAD')).toBe(git(project, 'rev-parse', 'unrelated'))
  } finally {
    await s.app.close()
  }
})

test('squad safety: isolated Codex agents never share a folder while provisioning', async () => {
  const s = await launch(repo(), 'echo "pwd=$(pwd)"; echo "args=$*"; exec cat')
  try {
    await start(s, { codex: 2 })
    await expect(s.page.getByTestId('agent-branch')).toHaveCount(3)
    const agents = await s.page.evaluate(async () => (await (window as any).api.state.load()).workspaces[0].agents)
    expect(agents).toHaveLength(3)
    expect(agents.every((a: any) => a.worktree && !a.sharedFolder)).toBe(true)
    const tiles = s.page.getByTestId('agent-tile')
    const folders = [await cwdOf(s.app, tiles.nth(1)), await cwdOf(s.app, tiles.nth(2))]
    expect(folders[0]).not.toBe(folders[1])
    for (const i of [1, 2]) {
      const tile = tiles.nth(i)
      await tile.click()
      await s.page.keyboard.press('Control+d')
      await tile.getByRole('button', { name: 'Restart' }).click()
      await expect.poll(() => output(s.app, tile)).toContain('args=resume --last')
      expect(await cwdOf(s.app, tile)).toBe(folders[i - 1])
    }
  } finally {
    await s.app.close()
  }
})

test('squad safety: an unsaved worktree tab guards agent removal, workspace removal and quit', async () => {
  const project = repo()
  const s = await launch(project)
  try {
    await start(s)
    const tile = s.page.getByTestId('agent-tile')
    const folder = await cwdOf(s.app, tile)
    await tile.getByTestId('agent-menu').click()
    await tile.getByTestId('agent-show-code').click()
    await s.page.getByTestId('file-entry').filter({ hasText: 'README.md' }).click()
    await editorText(s.page).click()
    await s.page.keyboard.type('Unsaved')
    await expect(s.page.getByTestId('dirty-dot')).toBeVisible()
    await s.page.getByRole('tab', { name: 'Agents' }).click()
    s.answers.push(false, true, false)
    await s.page.getByRole('button', { name: 'Remove Claude 1' }).click()
    await expect.poll(() => s.dialogs[0]).toMatch(/unsaved/i)
    await closeWorkspace(s.page, basename(project))
    await expect.poll(() => s.dialogs[2]).toMatch(/unsaved/i)
    expect(existsSync(folder)).toBe(true)
    await s.app.evaluate(({ app }) => {
      Object.assign(globalThis, { __squadstormQuitAnswer: 1 })
      app.quit()
      Object.assign(globalThis, { __squadstormQuitAnswer: 0 })
    })
    await s.page.getByRole('tab', { name: 'Code' }).click()
    await expect(editorText(s.page)).toContainText('Unsaved')
  } finally {
    await s.app.close()
  }
})

test('squad safety: a cross-worktree reference identifies the source checkout', async () => {
  // cat echoes the raw paste. Interactive sh inserts terminal-width hard wraps in long paths.
  const s = await launch(repo(), 'echo "pwd=$(pwd)"; exec cat')
  try {
    await start(s, { codex: 1 })
    const tiles = s.page.getByTestId('agent-tile')
    const folder = await cwdOf(s.app, tiles.first())
    await tiles.first().getByTestId('agent-menu').click()
    await tiles.first().getByTestId('agent-show-code').click()
    await s.page.getByTestId('file-entry').filter({ hasText: 'README.md' }).click()
    await editorText(s.page).click()
    await s.page.keyboard.press('Meta+l')
    await s.page.getByTestId('send-target').filter({ hasText: 'Codex 1' }).click()
    await s.page.getByTestId('send-note').press('Enter')
    await expect.poll(() => output(s.app, tiles.last())).toContain(join(folder, 'README.md'))
  } finally {
    await s.app.close()
  }
})

test('squad workflow: test in a linked shell and review a snapshot across commits', async () => {
  const project = repo()
  const s = await launch(project)
  try {
    await start(s)
    const tiles = s.page.getByTestId('agent-tile')
    const tile = tiles.first()
    const folder = await cwdOf(s.app, tile)
    await tile.getByTestId('agent-menu').click()
    await tile.getByTestId('agent-terminal-here').click()
    await expect(tiles).toHaveCount(2)
    expect(await cwdOf(s.app, tiles.last())).toBe(folder)
    await run(s.page, tiles.last(), 'echo tested > check.txt')
    await expect.poll(() => existsSync(join(folder, 'check.txt'))).toBe(true)
    expect(existsSync(join(project, 'check.txt'))).toBe(false)
    git(folder, 'add', 'check.txt')
    git(folder, 'commit', '-qm', 'First')
    writeFileSync(join(folder, 'README.md'), 'Updated documentation\n')
    git(folder, 'commit', '-qam', 'Second')
    writeFileSync(join(folder, 'README.md'), 'draft only\n')
    writeFileSync(join(project, 'base.txt'), 'base only\n')
    git(project, 'add', 'base.txt')
    git(project, 'commit', '-qm', 'Unrelated base change')

    await tile.getByTestId('agent-menu').click()
    await tile.getByTestId('agent-review').click()
    const review = s.page.getByTestId('branch-review')
    await expect(review).toContainText('2 commits · 2 files')
    await expect(review).not.toContainText('base.txt')
    await expect(review.locator('.cm-content').first()).toContainText('Updated documentation')
    await expect(review).not.toContainText('draft only')
    await s.page.screenshot({ path: 'test-results/branch-review.png' })
    writeFileSync(join(folder, 'check.txt'), 'changed later\n')
    git(folder, 'commit', '-qam', 'Third')
    await review.getByRole('button', { name: /check.txt/ }).click()
    await expect(review).toContainText('tested')
    await review.getByRole('button', { name: 'Refresh' }).click()
    await expect(review).toContainText('3 commits · 2 files')
    await review.getByRole('button', { name: /check.txt/ }).click()
    await expect(review).toContainText('changed later')
    await review.getByText('← Back to agents').click()
    s.answers.push(false)
    await s.page.getByRole('button', { name: 'Remove Claude 1' }).click()
    await expect.poll(() => s.dialogs[0]).toContain('Terminal 1')
    await expect(tiles).toHaveCount(2)
    await s.page.getByRole('button', { name: 'Remove Claude 1' }).click()
    await expect(tiles).toHaveCount(0)
    expect(existsSync(folder)).toBe(false)
  } finally {
    await s.app.close()
  }
})

test('squad workflow: assign, hand off and paste only into the selected coding agent', async () => {
  const s = await launch(repo(), 'echo "pwd=$(pwd)"; exec cat')
  try {
    await start(s, { codex: 1 })
    const page = s.page
    const tiles = page.getByTestId('agent-tile')
    await expect(tiles).toHaveCount(2)
    const branch = await tiles.first().getByTestId('agent-branch').innerText()
    await page.getByRole('button', { name: '+ Terminal' }).click()
    await page.getByRole('tab', { name: 'Tasks' }).click()
    await page.getByLabel('Project brief').fill('Build a booking calendar. Run pnpm test before handoff.')
    await page.getByText('Create first task').click()
    await page.getByLabel('Task title').fill('Prevent overlapping reservations')
    await page.getByLabel('Instructions and handoff').fill('Check concurrent requests.\nCover the boundary case.')
    const owner = page.getByRole('combobox', { name: 'Owner' })
    await expect(owner.locator('option')).toHaveCount(3)
    await owner.selectOption({ index: 1 })
    await page.getByText(/branch to handoff/).click()
    await owner.selectOption({ index: 2 })
    await page.getByRole('combobox', { name: 'Status' }).selectOption('Review')
    await page.screenshot({ path: 'test-results/tasks.png' })
    await page.getByRole('button', { name: 'Paste into Codex 1' }).click()
    await expect(tiles.nth(1)).toHaveAttribute('data-focused', 'true')
    await expect.poll(() => output(s.app, tiles.nth(1))).toContain(branch)
    const text = await output(s.app, tiles.nth(1))
    expect(text).toContain('Build a booking calendar')
    expect(text).toContain('Check concurrent requests. · Cover the boundary case.')
    expect(text.match(/Prevent overlapping/g)).toHaveLength(1)
    expect(await output(s.app, tiles.first())).not.toContain('Prevent overlapping')
    expect(await output(s.app, tiles.last())).not.toContain('Prevent overlapping')
    await tiles.nth(1).getByRole('button', { name: 'Prevent overlapping reservations' }).click()
    await expect(page.getByLabel('Task title')).toHaveValue('Prevent overlapping reservations')
    await page.getByRole('tab', { name: 'Agents' }).click()
    await page.getByRole('button', { name: 'Remove Codex 1' }).click()
    await expect(tiles).toHaveCount(2)
    await page.getByRole('tab', { name: 'Tasks' }).click()
    await expect(owner).toHaveValue('')
    await expect(page.getByLabel('Task title')).toHaveValue('Prevent overlapping reservations')
    await page.getByRole('combobox', { name: 'Status' }).selectOption('Done')
    await expect(page.getByText('1 of 1 done')).toBeVisible()
    await page.getByText('Delete task').click()
    await expect(page.getByText('Create first task')).toBeVisible()
  } finally {
    await s.app.close()
  }
})

test('squad safety: unfinished agent merge with a clean index blocks integration and publication', async () => {
  const project = repo()
  const s = await launch(project)
  try {
    await start(s)
    const tile = s.page.getByTestId('agent-tile')
    const folder = await cwdOf(s.app, tile)
    git(folder, 'commit', '--allow-empty', '-qm', 'Agent')
    git(project, 'commit', '--allow-empty', '-qm', 'Base')
    const before = git(project, 'rev-parse', 'HEAD')
    git(folder, 'merge', '--no-ff', '--no-commit', '-s', 'ours', 'main')
    expect(git(folder, 'status', '--porcelain')).toBe('')
    await tile.getByTestId('agent-menu').click()
    await tile.getByTestId('agent-merge').click()
    await expect(tile.getByTestId('agent-message')).toContainText('Finish the existing merge')
    expect(git(project, 'rev-parse', 'HEAD')).toBe(before)
    expect(git(folder, 'rev-parse', 'MERGE_HEAD')).toBe(before)
    await tile.getByTestId('agent-menu').click()
    await tile.getByTestId('agent-pr').click()
    await expect(tile.getByTestId('agent-message')).toContainText('Finish the existing merge')
  } finally {
    await s.app.close()
  }
})

test('squad safety: declined cleanup of a locked worktree leaves restartable tiles', async () => {
  const project = repo()
  const s = await launch(project)
  try {
    await start(s)
    const tiles = s.page.getByTestId('agent-tile')
    const folder = await cwdOf(s.app, tiles.first())
    git(project, 'worktree', 'lock', folder)
    await tiles.first().getByTestId('agent-menu').click()
    await tiles.first().getByTestId('agent-terminal-here').click()
    await expect(tiles).toHaveCount(2)
    expect(await cwdOf(s.app, tiles.last())).toBe(folder)
    s.answers.push(true, false)
    await s.page.getByRole('button', { name: 'Remove Claude 1' }).click()
    await expect.poll(() => s.dialogs[1]).toContain('Could not remove')
    await expect(s.page.getByRole('button', { name: 'Restart' })).toHaveCount(2)
    await tiles.last().getByRole('button', { name: 'Restart' }).click()
    expect(await cwdOf(s.app, tiles.last())).toBe(folder)
  } finally {
    await s.app.close()
  }
})
