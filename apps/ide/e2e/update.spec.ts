import { expect, test } from '@playwright/test'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { chmodSync, copyFileSync, constants, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

// scripts/update-app.sh, run for real against a stand-in repo, build and installed app.
const scripts = join(__dirname, '../scripts')

let root: string
let repo: string
let dest: string
let env: NodeJS.ProcessEnv
let label: string
let running: ChildProcess[]

const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { env, encoding: 'utf8' }).trim()
const commit = (message: string) => {
  git('commit', '-q', '--allow-empty', '-m', message)
  return git('rev-parse', 'HEAD')
}
const executable = (path: string, content: string) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
  chmodSync(path, 0o755)
}
const installed = () => (existsSync(join(dest, 'Contents/version')) ? readFileSync(join(dest, 'Contents/version'), 'utf8').trim() : null)
const log = () => {
  const path = join(root, 'Library/Logs/squadstorm-ide-update.log')
  return existsSync(path) ? readFileSync(path, 'utf8') : ''
}
const notified = () => (existsSync(join(root, 'notified')) ? readFileSync(join(root, 'notified'), 'utf8') : '')

/** Opens the stand-in app, which runs `code` and stays open. */
function openApp(code = ''): ChildProcess {
  const app = spawn(join(dest, 'Contents/MacOS/Squadstorm'), ['-e', `${code}; setInterval(() => {}, 1000)`], { env, stdio: 'ignore' })
  running.push(app)
  return app
}
const quit = (app: ChildProcess) =>
  new Promise<void>((done) => {
    app.once('exit', () => done())
    app.kill()
  })
const update = () => running.push(spawn('/bin/bash', [join(repo, 'apps/ide/scripts/update-app.sh'), 'main'], { env, stdio: 'ignore' }))
const updateFromInside = () =>
  openApp(`require('child_process').spawn('/bin/bash', [${JSON.stringify(join(repo, 'apps/ide/scripts/update-app.sh'))}, 'main'], { stdio: 'ignore' })`)
const waiting = (times = 1) => expect.poll(() => notified().split('Update ready').length - 1, { timeout: 20_000 }).toBe(times)

test.beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'squadstorm-e2e-update-')))
  repo = join(root, 'repo')
  dest = join(root, 'Applications/Squadstorm.app')
  label = `dev.squadstorm-ide.update-test.${process.pid}.${Date.now()}`
  running = []
  const bin = join(root, 'bin')
  env = { ...process.env, HOME: root, APP_DEST: dest, UPDATE_LABEL: label, PATH: `${bin}:${process.env.PATH}` }

  // The build: an app that only knows which commit it came from.
  executable(
    join(bin, 'pnpm'),
    `#!/bin/bash
case "$*" in *electron-builder*) ;; *) exit 0 ;; esac
mkdir -p dist/mac-arm64/Squadstorm.app/Contents/MacOS
cp -c "${process.execPath}" dist/mac-arm64/Squadstorm.app/Contents/MacOS/Squadstorm || cp "${process.execPath}" dist/mac-arm64/Squadstorm.app/Contents/MacOS/Squadstorm
git rev-parse HEAD > dist/mac-arm64/Squadstorm.app/Contents/version
`
  )
  executable(join(bin, 'osascript'), `#!/bin/bash\necho "$2" >> "${join(root, 'notified')}"\n`)

  mkdirSync(join(dest, 'Contents/MacOS'), { recursive: true })
  copyFileSync(process.execPath, join(dest, 'Contents/MacOS/Squadstorm'), constants.COPYFILE_FICLONE)
  writeFileSync(join(dest, 'Contents/version'), 'old')

  mkdirSync(join(repo, 'apps/ide/scripts'), { recursive: true })
  for (const name of ['update-app.sh', 'post-merge']) {
    if (existsSync(join(scripts, name))) copyFileSync(join(scripts, name), join(repo, 'apps/ide/scripts', name))
  }
  git('init', '-q', '-b', 'main')
  git('config', 'user.name', 'Test')
  git('config', 'user.email', 'test@example.com')
  git('config', 'core.hooksPath', join(repo, '.git/hooks'))
  git('add', '.')
  commit('first')
})

test.afterEach(() => {
  try {
    execFileSync('launchctl', ['bootout', `gui/${process.getuid!()}/${label}`], { stdio: 'ignore' })
  } catch {
    // The update already ended.
  }
  for (const child of running) child.kill('SIGKILL')
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

test('an update installs when the app is closed', async () => {
  update()
  await expect.poll(installed, { timeout: 20_000 }).toBe(git('rev-parse', 'main'))
})

test('an update started inside the app waits for it, outlives it, and is there on a quick reopen', async () => {
  const app = updateFromInside()
  await waiting()
  expect(installed()).toBe('old')

  await quit(app)
  await expect.poll(installed, { timeout: 2_000, intervals: [50] }).toBe(git('rev-parse', 'main'))
})

test('a newer update replaces one that is still waiting', async () => {
  const app = openApp()
  update()
  await waiting()
  const newer = commit('second')
  update()
  await waiting(2)
  expect(installed()).toBe('old')

  await quit(app)
  await expect.poll(installed, { timeout: 2_000, intervals: [50] }).toBe(newer)
})

test('an update that fails or was cut off never leaves the app missing', async () => {
  const app = openApp()
  update()
  await waiting()
  rmSync(`${dest}.new`, { recursive: true })
  await quit(app)
  await expect.poll(notified, { timeout: 20_000 }).toContain('Update failed')
  expect(installed()).toBe('old')

  // Cut off between the two renames: the next update first puts the app back, even if it fails too.
  renameSync(dest, `${dest}.old`)
  executable(join(root, 'bin/pnpm'), '#!/bin/bash\nexit 1\n')
  update()
  await expect.poll(installed, { timeout: 20_000 }).toBe('old')
})

test('a merge into main updates the app, a merge into another branch does not', async () => {
  execFileSync('ln', ['-s', '../../apps/ide/scripts/post-merge', join(repo, '.git/hooks/post-merge')])
  git('checkout', '-q', '-b', 'feature')
  const feature = commit('feature')
  git('checkout', '-q', '-b', 'other', 'main')
  git('merge', '-q', 'feature')
  await new Promise((r) => setTimeout(r, 1500))
  expect(log()).toBe('')
  expect(installed()).toBe('old')

  git('checkout', '-q', 'main')
  git('merge', '-q', 'feature')
  await expect.poll(installed, { timeout: 20_000 }).toBe(feature)
})
