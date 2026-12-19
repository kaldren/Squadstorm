import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LanguageServers, serverPath } from '../src/main/lsp'
import { keywordHelp } from '@shared/keywords'
import { fileUri, lspLanguage, uriPath } from '@shared/lsp'

describe('paths and languages', () => {
  it('turns paths into URIs and back', () => {
    const path = '/a b/@scope/ünï#1?.ts'
    expect(uriPath(fileUri(path))).toBe(path)
    expect(uriPath('file:///x/%40typescript%2Bfoo/lib.d.ts')).toBe('/x/@typescript+foo/lib.d.ts')
    expect(uriPath('https://example.com')).toBeNull()
    expect(uriPath('file:///%')).toBeNull()
  })

  it('knows which files the server handles', () => {
    expect(['a.ts', 'a.tsx', 'x/b.mjs', 'c.JSX', 'd.d.ts'].map(lspLanguage)).toEqual([
      'typescript',
      'typescriptreact',
      'javascript',
      'javascriptreact',
      'typescript'
    ])
    expect(['a.json', 'Makefile', 'ts', 'a.ts/readme'].map(lspLanguage)).toEqual([null, null, null, null])
  })

  it('explains keywords, and only keywords', () => {
    expect(keywordHelp('const')).toMatch(/reassigned/)
    expect(keywordHelp('toString')).toBeNull()
  })
})

describe('LanguageServers, with the real server', () => {
  let root: string
  let servers: LanguageServers
  const restarted = vi.fn()

  const open = (name: string, text = readFileSync(join(root, name), 'utf8')) =>
    servers.notify(root, 'textDocument/didOpen', {
      textDocument: { uri: fileUri(join(root, name)), languageId: 'typescript', version: 1, text }
    })
  const at = (name: string, line: number, character: number) => ({
    textDocument: { uri: fileUri(join(root, name)) },
    position: { line, character }
  })
  const hover = async (name: string, line: number, character: number) =>
    ((await servers.request(root, 'textDocument/hover', at(name, line, character))) as any)?.contents?.value as string | undefined

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'squadstorm-lsp-')))
    writeFileSync(join(root, 'tsconfig.json'), '{"compilerOptions":{"strict":true,"module":"esnext","moduleResolution":"bundler"}}')
    writeFileSync(join(root, 'a.ts'), '/** Says hi. */\nexport function greet(name: string) { return name }\n')
    writeFileSync(join(root, 'b.ts'), 'import { greet } from "./a"\ngreet("x")\n')
    restarted.mockReset()
    servers = new LanguageServers(restarted)
  })
  afterEach(() => {
    servers.stopAll()
    rmSync(root, { recursive: true, force: true })
  })

  it('hovers with the text in the editor, not on disk', async () => {
    open('b.ts')
    expect(await hover('b.ts', 1, 1)).toMatch(/greet\(name: string\)[^]*Says hi\./)
    servers.notify(root, 'textDocument/didChange', {
      textDocument: { uri: fileUri(join(root, 'b.ts')), version: 2 },
      contentChanges: [{ range: { start: { line: 2, character: 0 }, end: { line: 2, character: 0 } }, text: 'const fresh = 1\n' }]
    })
    expect(await hover('b.ts', 2, 7)).toContain('const fresh: 1')
  })

  it('renames without aliases, in files that are not open too', async () => {
    open('b.ts')
    const edit = (await servers.request(root, 'textDocument/rename', { ...at('b.ts', 1, 1), newName: 'hello' })) as any
    const edits = edit.changes as Record<string, { newText: string }[]>
    expect(Object.keys(edits).map((uri) => uriPath(uri)!.split('/').pop()).sort()).toEqual(['a.ts', 'b.ts'])
    expect(Object.values(edits).flat().every((e) => e.newText === 'hello')).toBe(true)
  })

  it('follows files that appear, change and go away on disk', async () => {
    writeFileSync(join(root, 'c.ts'), 'import { later } from "./later"\nlater\n')
    open('c.ts')
    expect((await hover('c.ts', 1, 1)) ?? '').not.toContain('later: 5')
    writeFileSync(join(root, 'later.ts'), 'export const later = 5\n')
    servers.filesChanged(root, ['later.ts'])
    await vi.waitFor(async () => expect(await hover('c.ts', 1, 1)).toContain('later: 5'))
    writeFileSync(join(root, 'later.ts'), 'export const later = "text"\n')
    servers.filesChanged(root, ['later.ts'])
    await vi.waitFor(async () => expect(await hover('c.ts', 1, 1)).toContain('"text"'))
    rmSync(join(root, 'later.ts'))
    servers.filesChanged(root, ['later.ts'])
    await vi.waitFor(async () => expect((await hover('c.ts', 1, 1)) ?? '').not.toContain('"text"'))
  })

  it('follows changes to a file that was there from the start', async () => {
    open('b.ts')
    expect(await hover('b.ts', 1, 1)).toContain('name: string')
    for (const parameter of ['first: string', 'second: string']) {
      writeFileSync(join(root, 'a.ts'), `export function greet(${parameter}) {}\n`)
      servers.filesChanged(root, ['a.ts'])
      await vi.waitFor(async () => expect(await hover('b.ts', 1, 1)).toContain(parameter))
    }
  })

  it('reads a file outside the folder only after the server pointed at it', async () => {
    writeFileSync(join(root, 'd.ts'), '[1].includes(1)\n')
    open('d.ts')
    await expect(servers.read(root, '/etc/hosts')).rejects.toThrow(/outside/)
    const [link] = (await servers.request(root, 'textDocument/definition', at('d.ts', 0, 6))) as any[]
    const path = uriPath(link.targetUri)!
    expect(path.startsWith(root)).toBe(false)
    expect(await servers.read(root, path)).toEqual({ content: expect.stringContaining('includes(') })
    await expect(servers.read(root, '/etc/hosts')).rejects.toThrow(/outside/)
  })

  it('answers null without a server, and stops one nobody uses', async () => {
    servers.stopAll()
    servers = new LanguageServers(restarted, serverPath, 20)
    expect(await hover('b.ts', 1, 1)).toBeUndefined()
    open('b.ts')
    expect(await hover('b.ts', 1, 1)).toBeDefined()
    servers.notify(root, 'textDocument/didClose', { textDocument: { uri: fileUri(join(root, 'b.ts')) } })
    await vi.waitFor(async () => expect(await hover('b.ts', 1, 1)).toBeUndefined())
    expect(restarted).not.toHaveBeenCalled()
  })

  it('reports a server that died, and gives up on one that keeps dying', async () => {
    servers = new LanguageServers(restarted, () => '/usr/bin/false')
    for (let i = 1; i <= 3; i++) {
      open('b.ts')
      await vi.waitFor(() => expect(restarted).toHaveBeenCalledTimes(i))
    }
    open('b.ts')
    await new Promise((r) => setTimeout(r, 100))
    expect(restarted).toHaveBeenCalledTimes(3)
    expect(await hover('b.ts', 1, 1)).toBeUndefined()
  })
})
