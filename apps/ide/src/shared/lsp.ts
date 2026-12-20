// The language server (hover, definitions, completion…) as the main process and the editor both see it.

/** What the editor may ask the server; anything else is refused by the main process. */
export const LSP_REQUESTS = [
  'textDocument/hover',
  'textDocument/definition',
  'textDocument/typeDefinition',
  'textDocument/implementation',
  'textDocument/references',
  'textDocument/documentHighlight',
  'textDocument/completion',
  'completionItem/resolve',
  'textDocument/signatureHelp',
  'textDocument/prepareRename',
  'textDocument/rename',
  'textDocument/formatting',
  'textDocument/rangeFormatting',
  'textDocument/documentSymbol',
  'textDocument/semanticTokens/full'
] as const
export type LspRequest = (typeof LSP_REQUESTS)[number]

export const LSP_NOTIFICATIONS = ['textDocument/didOpen', 'textDocument/didChange', 'textDocument/didClose'] as const
export type LspNotification = (typeof LSP_NOTIFICATIONS)[number]

/** 0-based; characters are UTF-16 units, like JavaScript's. */
export interface LspPosition {
  line: number
  character: number
}
export interface LspRange {
  start: LspPosition
  end: LspPosition
}
export interface LspTextEdit {
  range: LspRange
  newText: string
}

export const fileUri = (path: string) => 'file://' + path.split('/').map(encodeURIComponent).join('/')

/** The absolute path of a `file:` URI, or null for any other kind. */
export function uriPath(uri: string): string | null {
  if (!uri.startsWith('file:///')) return null
  try {
    return decodeURIComponent(uri.slice('file://'.length))
  } catch {
    return null
  }
}

const LANGUAGE_IDS: Record<string, string> = {
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'typescriptreact',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'javascriptreact'
}

/** The server's name for a file's language, or null when the server has nothing to say about it. */
export const lspLanguage = (path: string): string | null =>
  LANGUAGE_IDS[/\.([^./]+)$/.exec(path)?.[1].toLowerCase() ?? ''] ?? null

/** The order the server sends semantic token types and modifiers in. */
export const TOKEN_TYPES = [
  'namespace', 'class', 'enum', 'interface', 'struct', 'typeParameter', 'type', 'parameter', 'variable', 'property',
  'enumMember', 'decorator', 'event', 'function', 'method', 'macro', 'label', 'comment', 'string', 'keyword', 'number',
  'regexp', 'operator'
]
export const TOKEN_MODIFIERS = [
  'declaration', 'definition', 'readonly', 'static', 'deprecated', 'abstract', 'async', 'modification', 'documentation',
  'defaultLibrary', 'local'
]
