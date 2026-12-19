import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, sep } from 'node:path'
import type { ReadResult } from '@shared/files'
import { fileUri, lspLanguage, TOKEN_MODIFIERS, TOKEN_TYPES, uriPath, type LspNotification, type LspRequest } from '@shared/lsp'

/** TypeScript's DOM library alone is over 2 MB. */
const MAX_LIBRARY_BYTES = 10 * 1024 * 1024
/** A server nobody has a file open in is stopped after this long. */
const IDLE_MS = 30_000
/** A server that dies this often within a minute is left alone. */
const MAX_CRASHES = 3

/** TypeScript's own server, a native program that ships with the app. */
export function serverPath(): string {
  const program = process.platform === 'win32' ? 'tsc.exe' : 'tsc'
  // scripts/pack-language-server.mjs puts it there.
  if (__dirname.includes(`app.asar${sep}`)) return join(process.resourcesPath, 'typescript', 'lib', program)
  const fromApp = createRequire(join(__dirname, 'index.js'))
  const fromTypescript = createRequire(fromApp.resolve('typescript/package.json'))
  const platform = dirname(fromTypescript.resolve(`@typescript/typescript-${process.platform}-${process.arch}/package.json`))
  return join(platform, 'lib', program)
}

interface Message {
  id?: number | string
  method?: string
  params?: any
  result?: unknown
  error?: { message: string }
}

const CAPABILITIES = {
  general: { positionEncodings: ['utf-16'] },
  workspace: { configuration: true, didChangeWatchedFiles: { dynamicRegistration: true } },
  textDocument: {
    hover: { contentFormat: ['markdown', 'plaintext'] },
    definition: { linkSupport: true },
    typeDefinition: { linkSupport: true },
    implementation: { linkSupport: true },
    references: {},
    documentHighlight: {},
    documentSymbol: { hierarchicalDocumentSymbolSupport: true },
    completion: {
      contextSupport: true,
      completionItem: {
        snippetSupport: true,
        insertReplaceSupport: true,
        labelDetailsSupport: true,
        commitCharactersSupport: true,
        documentationFormat: ['markdown', 'plaintext'],
        tagSupport: { valueSet: [1] },
        resolveSupport: { properties: ['documentation', 'detail', 'additionalTextEdits'] }
      }
    },
    signatureHelp: {
      contextSupport: true,
      signatureInformation: { documentationFormat: ['markdown', 'plaintext'], parameterInformation: { labelOffsetSupport: true } }
    },
    rename: { prepareSupport: true },
    formatting: {},
    rangeFormatting: {},
    semanticTokens: {
      requests: { full: true },
      formats: ['relative'],
      tokenTypes: TOKEN_TYPES,
      tokenModifiers: TOKEN_MODIFIERS
    }
  }
}

const SETTINGS = {
  // Renaming changes the name everywhere instead of adding `old as new` to imports.
  preferences: { useAliasesForRenames: false },
  // Otherwise opening a JavaScript file runs `npm install` for the types of its packages.
  disableAutomaticTypeAcquisition: true
}

/** One running server: JSON-RPC over stdio, with messages held back until it has initialized. */
class Server {
  /** Files open in the editor. */
  readonly open = new Set<string>()
  idle: NodeJS.Timeout | null = null
  stopped = false
  private child: ChildProcessWithoutNullStreams
  private buffer: Buffer = Buffer.alloc(0)
  private nextId = 1
  private waiting = new Map<number, (message: Message) => void>()
  private held: Message[] | null = []

  constructor(
    root: string,
    command: string,
    /** A definition or reference was found in this file. */
    private onPointedAt: (path: string) => void,
    onExit: () => void
  ) {
    this.child = spawn(command, ['--lsp', '--stdio'], { cwd: root })
    this.child.stdout.on('data', (data: Buffer) => this.receive(data))
    this.child.stderr.resume()
    // Writing to a server that just died; its exit is handled below.
    this.child.stdin.on('error', () => {})
    let gone = false
    const exit = () => {
      if (gone) return
      gone = true
      for (const settle of [...this.waiting.values()]) settle({ result: null })
      this.waiting.clear()
      onExit()
    }
    this.child.on('error', exit)
    this.child.on('exit', exit)

    const uri = fileUri(root)
    const id = this.nextId++
    this.waiting.set(id, () => {
      this.write({ method: 'initialized', params: {} })
      const held = this.held ?? []
      this.held = null
      for (const message of held) this.write(message)
    })
    this.write({
      id,
      method: 'initialize',
      params: { processId: process.pid, rootUri: uri, workspaceFolders: [{ uri, name: root }], capabilities: CAPABILITIES }
    })
  }

  notify(method: string, params: unknown): void {
    this.send({ method, params })
  }

  request(method: LspRequest, params: unknown): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const id = this.nextId++
      this.waiting.set(id, ({ result, error }) => {
        if (error) return reject(new Error(error.message))
        if (/definition|implementation|references/i.test(method)) this.notePaths(result)
        resolve(result ?? null)
      })
      this.send({ id, method, params })
    })
  }

  stop(): void {
    this.stopped = true
    if (this.idle) clearTimeout(this.idle)
    this.child.kill()
  }

  private notePaths(result: unknown): void {
    for (const location of Array.isArray(result) ? result : result ? [result] : []) {
      const path = uriPath(String(location?.targetUri ?? location?.uri ?? ''))
      if (path) this.onPointedAt(path)
    }
  }

  private send(message: Message): void {
    if (this.held) this.held.push(message)
    else this.write(message)
  }

  private write(message: Message): void {
    const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...message }))
    this.child.stdin.write(`Content-Length: ${body.length}\r\n\r\n`)
    this.child.stdin.write(body)
  }

  private receive(data: Buffer): void {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, data]) : data
    for (;;) {
      const header = this.buffer.indexOf('\r\n\r\n')
      if (header === -1) return
      const length = Number(/content-length: *(\d+)/i.exec(this.buffer.toString('latin1', 0, header))?.[1] ?? 0)
      const end = header + 4 + length
      if (this.buffer.length < end) return
      const message = JSON.parse(this.buffer.toString('utf8', header + 4, end)) as Message
      this.buffer = this.buffer.subarray(end)
      this.handle(message)
    }
  }

  private handle(message: Message): void {
    if (message.method === undefined) {
      const settle = this.waiting.get(message.id as number)
      this.waiting.delete(message.id as number)
      settle?.(message)
    } else if (message.id !== undefined) {
      // The server asks for settings and announces what it watches; nothing else needs an answer.
      const result =
        message.method === 'workspace/configuration'
          ? (message.params?.items ?? []).map((item: { section?: string }) => (item.section === 'editor' ? null : SETTINGS))
          : null
      this.write({ id: message.id, result })
    }
  }
}

/**
 * A language server per folder, started by the first file opened there. They only ever read; every change
 * they propose is made by the editor.
 */
export class LanguageServers {
  private servers = new Map<string, Server>()
  private crashes = new Map<string, number[]>()
  /** Folders whose server crashed too often, with files open that a later one must be told about. */
  private givenUp = new Set<string>()
  /** Files a server pointed at, which the editor may therefore read even outside its folder. */
  private readable = new Set<string>()

  constructor(
    /** A folder's server was replaced: the editor must send its open files again. */
    private onRestart: (root: string) => void,
    private command: () => string = serverPath,
    private idleMs = IDLE_MS
  ) {}

  notify(root: string, method: LspNotification, params: any): void {
    const uri = String(params?.textDocument?.uri)
    if (method === 'textDocument/didOpen') {
      const server = this.start(root)
      if (!server) return
      if (server.idle) clearTimeout(server.idle)
      server.idle = null
      // Sent again after a restart the server already knows about.
      if (server.open.has(uri)) server.notify('textDocument/didClose', { textDocument: { uri } })
      server.open.add(uri)
      return server.notify(method, params)
    }
    const server = this.servers.get(root)
    // Not known to this server (it has just been replaced): the editor sends the whole file next.
    if (!server?.open.has(uri)) return
    server.notify(method, params)
    if (method !== 'textDocument/didClose') return
    server.open.delete(uri)
    if (server.open.size === 0) server.idle = setTimeout(() => this.stop(root), this.idleMs)
  }

  /** Resolves to null when the server isn't running. */
  async request(root: string, method: LspRequest, params: unknown): Promise<unknown> {
    return (await this.servers.get(root)?.request(method, params)) ?? null
  }

  /** Files changed on disk, as paths relative to the root. */
  filesChanged(root: string, paths: string[]): void {
    const server = this.servers.get(root)
    if (!server) return
    const changes = paths
      .filter((path) => lspLanguage(path) !== null || path.endsWith('.json') || !/\.[^/]*$/.test(path))
      .flatMap((path) => {
        const full = join(root, path)
        const uri = fileUri(full)
        // The watcher doesn't say whether a file that exists is new or changed. "Replaced" (deleted, then
        // created) is right for both; told only "created", the server keeps the old text of a file it knows.
        return existsSync(full) ? [{ uri, type: 3 }, { uri, type: 1 }] : [{ uri, type: 3 }]
      })
    if (changes.length > 0) server.notify('workspace/didChangeWatchedFiles', { changes })
  }

  /** Starts over, e.g. once packages were installed. */
  restart(root: string): void {
    if (!this.servers.has(root)) return
    this.stop(root)
    this.onRestart(root)
  }

  /** Reads a file outside the open folder, but only one a server pointed at (a library's declarations). */
  async read(path: string): Promise<ReadResult> {
    if (!this.readable.has(path)) throw new Error(`Path is outside the workspace: ${path}`)
    if ((await stat(path)).size > MAX_LIBRARY_BYTES) return { error: 'File is too large to show here.' }
    return { content: await readFile(path, 'utf8') }
  }

  stopAll(): void {
    for (const root of [...this.servers.keys()]) this.stop(root)
  }

  private stop(root: string): void {
    this.servers.get(root)?.stop()
    this.servers.delete(root)
  }

  private start(root: string): Server | null {
    const running = this.servers.get(root)
    if (running) return running
    const recent = (this.crashes.get(root) ?? []).filter((at) => at > Date.now() - 60_000)
    if (recent.length >= MAX_CRASHES) {
      this.givenUp.add(root)
      return null
    }
    try {
      const server: Server = new Server(
        root,
        this.command(),
        (path) => this.readable.add(path),
        () => {
          if (server.stopped || this.servers.get(root) !== server) return
          this.servers.delete(root)
          this.crashes.set(root, [...recent, Date.now()])
          this.onRestart(root)
        }
      )
      this.servers.set(root, server)
      if (this.givenUp.delete(root)) this.onRestart(root)
      return server
    } catch {
      // No server for this platform: the editor still works, without language features.
      return null
    }
  }
}
