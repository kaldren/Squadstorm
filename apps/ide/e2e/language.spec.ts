import { _electron as electron, expect, type Page, test } from '@playwright/test'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cursorRow, editorRows, editorText, word } from './editor'

const GREET = `/** Says hello to someone. */
export function greet(name: string, loud = false): string {
  return loud ? name.toUpperCase() : name
}
`
const MAIN = `import { greet } from './greet'

// const in a comment
const message = greet('const')
const list = [message].includes('x')
`
const OTHER = `import { greet } from './greet'

export const other = greet('other')
`

/** A TypeScript project open in the Code view, with src expanded. */
async function launch(files: Record<string, string> = {}) {
  const project = realpathSync(mkdtempSync(join(tmpdir(), 'squadstorm-e2e-project-')))
  mkdirSync(join(project, 'src'))
  const all: Record<string, string> = {
    'tsconfig.json': JSON.stringify({ compilerOptions: { strict: true, target: 'es2022', module: 'esnext', moduleResolution: 'bundler' }, include: ['src'] }),
    'src/greet.ts': GREET,
    'src/main.ts': MAIN,
    'src/other.ts': OTHER,
    ...files
  }
  for (const [path, content] of Object.entries(all)) writeFileSync(join(project, path), content)
  const app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      SQUADSTORM_E2E: '1',
      SQUADSTORM_USER_DATA: mkdtempSync(join(tmpdir(), 'squadstorm-e2e-data-')),
      SQUADSTORM_AGENT_CMD: 'exec cat'
    }
  })
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
  }, project)
  const page = await app.firstWindow()
  await page.getByTestId('pick-folder').click()
  await page.getByTestId('start').click()
  await expect(page.getByTestId('agent-tile')).toHaveCount(1)
  await page.getByRole('tab', { name: 'Code' }).click()
  await page.locator('[data-testid="file-entry"][title="src"]').click()
  const disk = (path: string) => readFileSync(join(project, path), 'utf8')
  return { app, page, project, disk }
}

async function openFile(page: Page, path: string) {
  await page.locator(`[data-testid="file-entry"][title="${path}"]`).click()
  await expect(activeTab(page)).toHaveAttribute('title', path)
  await expect(page.getByTestId('code-editor').locator('.monaco-editor').first()).toHaveClass(/focused/)
}

const activeTab = (page: Page) => page.getByTestId('editor-tab').and(page.locator('[aria-selected="true"]'))
const tabs = (page: Page) => page.getByTestId('editor-tab')
const hover = (page: Page) => page.locator('.monaco-hover:visible').first()

async function pointAt(page: Page, text: string, nth = 0) {
  // From somewhere else, so the card for the last word goes away first.
  await page.mouse.move(5, 5)
  await expect(page.locator('.monaco-hover:visible')).toHaveCount(0)
  const { x, y } = await word(page, text, nth)
  await page.mouse.move(x - 2, y)
  await page.mouse.move(x, y)
}

async function clickWord(page: Page, text: string, nth = 0) {
  const { x, y } = await word(page, text, nth)
  await page.mouse.click(x, y)
}

test('hovering explains names and keywords', async () => {
  const { app, page } = await launch()
  await openFile(page, 'src/main.ts')

  await pointAt(page, 'greet(')
  await expect(hover(page)).toContainText('function greet(name: string, loud?: boolean): string')
  await expect(hover(page)).toContainText('Says hello to someone.')
  await page.screenshot({ path: 'test-results/hover.png' })

  // Rows: the comment, then "const message", then the string 'const'.
  await pointAt(page, 'const', 1)
  await expect(hover(page)).toContainText("can't be reassigned")
  for (const nth of [0, 2]) {
    await pointAt(page, 'const', nth)
    await page.waitForTimeout(1000)
    await expect(page.locator('.monaco-hover:visible')).toHaveCount(0)
  }
  await app.close()
})

test('⌘-click and F12 go to the definition, ⌃- comes back', async () => {
  const { app, page } = await launch()
  await openFile(page, 'src/main.ts')

  const { x, y } = await word(page, 'greet(')
  await page.mouse.move(x, y)
  await page.keyboard.down('Meta')
  await page.mouse.move(x + 1, y)
  await expect(page.locator('.goto-definition-link')).toHaveCount(1)
  await page.mouse.click(x + 1, y)
  await page.keyboard.up('Meta')
  await expect(activeTab(page)).toHaveAttribute('title', 'src/greet.ts')
  await expect.poll(() => cursorRow(page)).toContain('export function greet')
  await expect(page.getByTestId('editor-status')).toContainText('Ln 2, Col 17')

  await page.keyboard.press('Control+Minus')
  await expect(activeTab(page)).toHaveAttribute('title', 'src/main.ts')
  await expect.poll(() => cursorRow(page)).toContain('const message')
  await page.keyboard.press('Control+Shift+Minus')
  await expect(activeTab(page)).toHaveAttribute('title', 'src/greet.ts')
  await page.keyboard.press('Control+Minus')
  await expect(activeTab(page)).toHaveAttribute('title', 'src/main.ts')

  // A library's definition is outside the folder: it opens, read-only.
  await clickWord(page, 'includes')
  await page.keyboard.press('F12')
  await expect(activeTab(page)).toContainText('lib.es2016.array.include.d.ts')
  await expect.poll(() => cursorRow(page)).toContain('includes(searchElement: T')
  await expect(page.getByTestId('editor-status')).toContainText('Read-only')
  const before = await editorRows(page)
  await page.keyboard.type('x')
  expect((await editorRows(page)).map((r) => r.text)).toEqual(before.map((r) => r.text))
  await expect(page.getByTestId('dirty-dot')).toHaveCount(0)
  await app.close()
})

test('completion knows the project, adds imports and shows parameters', async () => {
  const { app, page } = await launch({ 'src/fresh.ts': 'const unsaved = { colour: 1 }\n' })
  await openFile(page, 'src/fresh.ts')
  await page.keyboard.press('Meta+ArrowDown')
  await page.keyboard.type('gree')
  const suggest = page.locator('.suggest-widget.visible')
  const option = suggest.locator('.monaco-list-row').filter({ hasText: 'greet' }).first()
  await expect(option).toBeVisible()
  await expect(option).toHaveClass(/focused/)
  await expect(option).toContainText('./greet')
  await page.keyboard.press('Tab')
  await expect(editorText(page)).toContainText('import { greet } from "./greet"')

  await page.keyboard.type('(')
  const parameters = page.locator('.parameter-hints-widget.visible')
  await expect(parameters).toContainText('greet(name: string, loud?: boolean): string')
  await expect(parameters.locator('.parameter.active')).toHaveText('name: string')
  await page.screenshot({ path: 'test-results/parameters.png' })
  await page.keyboard.type('unsaved.')
  await expect(suggest.locator('.monaco-list-row').first()).toContainText('colour')
  await page.screenshot({ path: 'test-results/completion.png' })
  await app.close()
})

test('⇧F12 finds every use, in files that are not open too', async () => {
  const { app, page, project } = await launch()
  await openFile(page, 'src/main.ts')
  await clickWord(page, 'greet(')
  await page.keyboard.press('Shift+F12')
  const peek = page.locator('.peekview-widget')
  await expect(peek).toContainText('References (5)')
  const files = peek.locator('.ref-tree .reference-file')
  await expect(files).toHaveCount(3)
  // Named by their place in the project, not by absolute paths.
  await expect(peek.locator('.ref-tree')).not.toContainText(project)
  await page.screenshot({ path: 'test-results/references.png' })

  await files.filter({ hasText: 'other.ts' }).click()
  const use = peek.locator('.ref-tree .monaco-list-row').filter({ hasText: "other = greet('other')" })
  await use.dblclick()
  await expect(activeTab(page)).toHaveAttribute('title', 'src/other.ts')
  await expect.poll(() => cursorRow(page)).toContain('export const other')
  await app.close()
})

test('F2 renames everywhere: in the editor for open files, on disk for the others', async () => {
  const { app, page, disk } = await launch()
  // greet.ts is open with an unsaved edit, main.ts is open and clean, other.ts isn't open.
  await openFile(page, 'src/greet.ts')
  await page.keyboard.press('Meta+ArrowDown')
  await page.keyboard.type('// mine')
  await openFile(page, 'src/main.ts')
  await clickWord(page, 'greet(')
  await page.keyboard.press('F2')
  const box = page.locator('.rename-box input')
  await expect(box).toHaveValue('greet')
  await box.fill('welcome')
  await page.keyboard.press('Enter')

  await expect(editorText(page)).toContainText("const message = welcome('const')")
  await expect.poll(() => disk('src/other.ts')).toBe(OTHER.replaceAll('greet }', 'welcome }').replace('greet(', 'welcome('))
  await expect.poll(() => disk('src/main.ts')).toContain("import { welcome } from './greet'")
  // The file with other unsaved edits is renamed in its tab, and stays unsaved.
  await expect(page.getByTestId('dirty-dot')).toHaveCount(1)
  expect(disk('src/greet.ts')).toBe(GREET)
  await tabs(page).filter({ hasText: 'greet.ts' }).click()
  await expect(editorText(page)).toContainText('export function welcome(')
  await expect(editorText(page)).toContainText('// mine')
  await app.close()
})

test('a rename keeps a byte order mark and everything after it intact', async () => {
  const { app, page, disk } = await launch({ 'src/marked.ts': '\u{feff}' + OTHER.replace('other =', 'marked =') })
  await openFile(page, 'src/main.ts')
  await clickWord(page, 'greet(')
  await page.keyboard.press('F2')
  await page.locator('.rename-box input').fill('welcome')
  await page.keyboard.press('Enter')
  await expect
    .poll(() => disk('src/marked.ts'))
    .toBe("\u{feff}import { welcome } from './greet'\n\nexport const marked = welcome('other')\n")
  await app.close()
})

test('a rename right after leaving a blank indented line reaches every file', async () => {
  const { app, page, disk } = await launch({
    'src/block.ts': "import { greet } from './greet'\n\nexport function run() {\n  const a = 1\n  return greet('x') + a\n}\n"
  })
  await openFile(page, 'src/block.ts')
  await clickWord(page, 'const a')
  await page.keyboard.press('End')
  // The editor removes this line's indentation along with the next edit, whatever that is.
  await page.keyboard.press('Enter')
  await page.keyboard.press('Meta+s')
  await expect(page.getByTestId('dirty-dot')).toHaveCount(0)
  await clickWord(page, 'greet(')
  await page.keyboard.press('F2')
  await page.locator('.rename-box input').fill('welcome')
  await page.keyboard.press('Enter')
  await expect(editorText(page)).toContainText('return welcome(')
  await expect.poll(() => disk('src/other.ts')).toContain("welcome('other')")
  await expect.poll(() => disk('src/block.ts')).toContain('return welcome(')
  await app.close()
})

test('a rename interrupted halfway changes every file or none', async () => {
  const { app, page, disk } = await launch()
  await openFile(page, 'src/main.ts')
  for (const name of ['first', 'second', 'third']) {
    await clickWord(page, '(', 0)
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('F2')
    await page.locator('.rename-box input').fill(name)
    await page.keyboard.press('Enter')
    // Moving the cursor makes the editor drop a rename that isn't ready yet.
    await page.keyboard.press('ArrowDown')
    await page.waitForTimeout(800)
    const uses = ['src/main.ts', 'src/other.ts', 'src/greet.ts'].map((path) => disk(path).includes(name))
    expect(new Set(uses).size, `${name}: ${uses}`).toBe(1)
    await expect(page.getByTestId('dirty-dot')).toHaveCount(0)
  }
  await app.close()
})

test('⇧⌥F formats the document', async () => {
  const { app, page, disk } = await launch({ 'src/messy.ts': 'const  a={b:1}\nif(a.b){\nconsole.log( a )\n}\n' })
  await openFile(page, 'src/messy.ts')
  await page.keyboard.press('Alt+Shift+F')
  await expect.poll(async () => (await editorRows(page))[0].text).toBe('const a = { b: 1 }')
  await page.keyboard.press('Meta+s')
  await expect.poll(() => disk('src/messy.ts')).toMatch(/^const a = \{ b: 1 \}\nif \(a\.b\) \{\n +console\.log\(a\)\n\}\n$/)
  await app.close()
})

test("hover follows an agent's edit to another file", async () => {
  const { app, page, project } = await launch()
  await openFile(page, 'src/main.ts')
  await pointAt(page, 'greet(')
  await expect(hover(page)).toContainText('loud?: boolean')
  writeFileSync(join(project, 'src', 'greet.ts'), 'export function greet(name: string, times: number): string {\n  return name.repeat(times)\n}\n')
  await expect(async () => {
    await pointAt(page, 'greet(')
    await expect(hover(page)).toContainText('times: number', { timeout: 1500 })
  }).toPass({ timeout: 10_000 })
  await app.close()
})

test('line endings and a byte order mark survive an edit', async () => {
  const { app, page, disk } = await launch({ 'src/dos.ts': '\u{feff}const a = 1\r\nconst b = 2\r\n' })
  await openFile(page, 'src/dos.ts')
  await expect(page.getByTestId('dirty-dot')).toHaveCount(0)
  await page.keyboard.press('Meta+ArrowDown')
  await page.keyboard.type('const c = 3')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Meta+s')
  await expect.poll(() => disk('src/dos.ts')).toBe('\u{feff}const a = 1\r\nconst b = 2\r\nconst c = 3\r\n')
  await expect(page.getByTestId('dirty-dot')).toHaveCount(0)
  await app.close()
})
