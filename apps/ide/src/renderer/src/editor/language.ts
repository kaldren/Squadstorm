// Hover, definitions, completion, references, rename and formatting for TypeScript and JavaScript: Monaco's
// questions, answered by the folder's language server.
import { keywordHelp } from '@shared/keywords'
import {
  fileUri,
  lspLanguage,
  TOKEN_MODIFIERS,
  TOKEN_TYPES,
  uriPath,
  type LspRange,
  type LspRequest,
  type LspTextEdit
} from '@shared/lsp'
import { applyTextEdits, textsAt } from '@shared/textEdit'
import { isKeywordAt } from './grammars'
import { entryOf, loadForPeek, openModel, openOwners, openVersions, readFile, toLspRange, toRange } from './models'
import { monaco } from './monaco'

type Model = monaco.editor.ITextModel

const LANGUAGES = ['typescript', 'tsx', 'javascript']

/** Asks the server about a model; null when it has no answer, isn't running, or the model isn't a project file. */
async function ask<T>(model: Model, method: LspRequest, params: object = {}): Promise<T | null> {
  const entry = entryOf(model)
  if (!entry || lspLanguage(entry.path) === null) return null
  try {
    return (await window.api.lang.request(entry.root, method, {
      textDocument: { uri: fileUri(entry.path) },
      ...params
    })) as T | null
  } catch (e) {
    console.warn(method, e)
    return null
  }
}

const at = (position: monaco.IPosition) => ({
  position: { line: position.lineNumber - 1, character: position.column - 1 }
})

type Markup = string | { kind?: string; value: string } | null | undefined
const markdown = (content: Markup): monaco.IMarkdownString | undefined => {
  if (!content) return undefined
  if (typeof content === 'string') return { value: content }
  const { kind, value } = content
  return { value: kind === 'plaintext' ? value.replace(/[\\`*_{}[\]()#+\-.!<>|]/g, '\\$&') : value }
}

const edits = (list: LspTextEdit[] | null | undefined): monaco.languages.TextEdit[] =>
  (list ?? []).map((e) => ({ range: toRange(e.range), text: e.newText }))

interface Link {
  originSelectionRange?: LspRange
  targetUri: string
  targetRange: LspRange
  targetSelectionRange: LspRange
}
interface Location {
  uri: string
  range: LspRange
}

async function links(model: Model, position: monaco.IPosition, method: LspRequest): Promise<monaco.languages.LocationLink[]> {
  const found = await ask<(Link | Location)[] | Location>(model, method, at(position))
  const targets = (Array.isArray(found) ? found : found ? [found] : []).flatMap((l) => {
    const path = uriPath('targetUri' in l ? l.targetUri : l.uri)
    if (!path) return []
    return 'targetUri' in l
      ? [{ path, range: l.targetRange, selection: l.targetSelectionRange, origin: l.originSelectionRange }]
      : [{ path, range: l.range, selection: l.range, origin: undefined }]
  })
  const root = entryOf(model)?.root
  // ⌘-hover previews the target and several targets open a peek view; both need the files loaded.
  if (root) await loadForPeek(root, targets.map((t) => t.path))
  return targets.map((t) => ({
    uri: monaco.Uri.file(t.path),
    range: toRange(t.range),
    targetSelectionRange: toRange(t.selection),
    originSelectionRange: t.origin && toRange(t.origin)
  }))
}

const K = monaco.languages.CompletionItemKind
/** Indexed by the protocol's kinds, which start at 1. */
const COMPLETION_KINDS = [
  K.Text, K.Text, K.Method, K.Function, K.Constructor, K.Field, K.Variable, K.Class, K.Interface, K.Module, K.Property,
  K.Unit, K.Value, K.Enum, K.Keyword, K.Snippet, K.Color, K.File, K.Reference, K.Folder, K.EnumMember, K.Constant,
  K.Struct, K.Event, K.Operator, K.TypeParameter
]

interface LspCompletion {
  label: string
  labelDetails?: { detail?: string; description?: string }
  kind?: number
  tags?: number[]
  detail?: string
  documentation?: Markup
  preselect?: boolean
  sortText?: string
  filterText?: string
  insertText?: string
  insertTextFormat?: number
  textEdit?: { newText: string; range?: LspRange; insert?: LspRange; replace?: LspRange }
  additionalTextEdits?: LspTextEdit[]
  commitCharacters?: string[]
}
type Suggestion = monaco.languages.CompletionItem & { source?: { model: Model; item: LspCompletion } }

interface LspSymbol {
  name: string
  detail?: string
  kind: number
  range?: LspRange
  selectionRange?: LspRange
  children?: LspSymbol[]
}
const symbols = (list: LspSymbol[] | null): monaco.languages.DocumentSymbol[] =>
  (list ?? []).flatMap((s) =>
    s.range
      ? [{
          name: s.name,
          detail: s.detail ?? '',
          kind: s.kind - 1,
          tags: [],
          range: toRange(s.range),
          selectionRange: toRange(s.selectionRange ?? s.range),
          children: symbols(s.children ?? [])
        }]
      : []
  )

const ipcMessage = (e: unknown) => (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

interface DiskRename {
  path: string
  before: string
  after: string
}

/** The editor and the server don't count a byte order mark; the file on disk keeps it. */
const BOM = '\u{feff}'

/**
 * Works out a rename in a file no tab has open. Refuses when the file isn't what the server saw (an agent
 * may have just changed it): the edits would land on other text.
 */
async function renameInFile(root: string, path: string, list: LspTextEdit[], oldName: string): Promise<DiskRename> {
  if (!path.startsWith(root + '/')) throw new Error(`${path} is outside the workspace.`)
  const name = path.slice(root.length + 1)
  const file = await readFile(root, path)
  if ('error' in file) throw new Error(`${name}: ${file.error}`)
  const mark = file.content.startsWith(BOM) ? BOM : ''
  const text = file.content.slice(mark.length)
  if (textsAt(text, list.map((e) => e.range)).some((found) => found !== oldName)) {
    throw new Error(`${name} has just changed, so nothing was renamed. Try again.`)
  }
  return { path: name, before: file.content, after: mark + applyTextEdits(text, list) }
}

/** Writes renamed files, never over something an agent wrote in between. */
async function writeRenamed(root: string, files: DiskRename[]) {
  const failed: string[] = []
  for (const { path, before, after } of files) {
    await window.api.files.writeIfUnchanged(root, path, before, after).catch((e) => failed.push(ipcMessage(e)))
  }
  if (failed.length > 0) alert(`Some files still have the old name:\n\n${failed.join('\n')}`)
}

const { languages } = monaco

languages.registerHoverProvider(LANGUAGES, {
  async provideHover(model, position) {
    const hover = await ask<{ contents: Markup; range?: LspRange }>(model, 'textDocument/hover', at(position))
    const contents = markdown(hover?.contents)
    if (contents) return { contents: [contents], range: hover?.range && toRange(hover.range) }
    if (model.isDisposed()) return null
    const word = model.getWordAtPosition(position)
    const help = word && keywordHelp(word.word)
    if (!help || !isKeywordAt(model, { lineNumber: position.lineNumber, column: word.startColumn })) return null
    return {
      contents: [{ value: '```typescript\n' + word.word + '\n```' }, { value: help }],
      range: new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn)
    }
  }
})

languages.registerDefinitionProvider(LANGUAGES, {
  provideDefinition: (model, position) => links(model, position, 'textDocument/definition')
})
languages.registerTypeDefinitionProvider(LANGUAGES, {
  provideTypeDefinition: (model, position) => links(model, position, 'textDocument/typeDefinition')
})
languages.registerImplementationProvider(LANGUAGES, {
  provideImplementation: (model, position) => links(model, position, 'textDocument/implementation')
})
languages.registerReferenceProvider(LANGUAGES, {
  async provideReferences(model, position, context) {
    const found = (await ask<Location[]>(model, 'textDocument/references', { ...at(position), context })) ?? []
    const uses = found.flatMap(({ uri, range }) => {
      const path = uriPath(uri)
      return path ? [{ path, uri: monaco.Uri.file(path), range: toRange(range) }] : []
    })
    const root = entryOf(model)?.root
    if (root) await loadForPeek(root, uses.map((u) => u.path))
    return uses
  }
})

languages.registerDocumentHighlightProvider(LANGUAGES, {
  async provideDocumentHighlights(model, position) {
    const found = await ask<{ range: LspRange; kind?: number }[]>(model, 'textDocument/documentHighlight', at(position))
    return found?.map((h) => ({ range: toRange(h.range), kind: (h.kind ?? 1) - 1 }))
  }
})

languages.registerCompletionItemProvider(LANGUAGES, {
  triggerCharacters: ['.', '"', "'", '`', '/', '@', '<', '#', ' ', '*'],
  async provideCompletionItems(model, position, context) {
    const result = await ask<LspCompletion[] | { isIncomplete?: boolean; items: LspCompletion[] }>(model, 'textDocument/completion', {
      ...at(position),
      context: { triggerKind: context.triggerKind + 1, triggerCharacter: context.triggerCharacter }
    })
    if (!result || model.isDisposed()) return null
    const word = model.getWordUntilPosition(position)
    const typed = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, position.column)
    const items = Array.isArray(result) ? result : result.items
    return {
      incomplete: !Array.isArray(result) && result.isIncomplete,
      suggestions: items.map((item): Suggestion => {
        const edit = item.textEdit
        return {
          label: item.labelDetails ? { label: item.label, ...item.labelDetails } : item.label,
          kind: COMPLETION_KINDS[item.kind ?? 1] ?? K.Text,
          tags: item.tags as monaco.languages.CompletionItemTag[] | undefined,
          detail: item.detail,
          documentation: markdown(item.documentation),
          preselect: item.preselect,
          sortText: item.sortText,
          filterText: item.filterText,
          insertText: edit?.newText ?? item.insertText ?? item.label,
          insertTextRules: item.insertTextFormat === 2 ? languages.CompletionItemInsertTextRule.InsertAsSnippet : undefined,
          range:
            edit?.insert && edit.replace
              ? { insert: toRange(edit.insert), replace: toRange(edit.replace) }
              : edit?.range
                ? toRange(edit.range)
                : typed,
          additionalTextEdits: edits(item.additionalTextEdits),
          commitCharacters: item.commitCharacters,
          source: { model, item }
        }
      })
    }
  },
  // Documentation and the import to add are only worked out for the suggestion being looked at.
  async resolveCompletionItem(suggestion: Suggestion) {
    const root = suggestion.source && entryOf(suggestion.source.model)?.root
    if (!root) return suggestion
    const full = (await window.api.lang.request(root, 'completionItem/resolve', suggestion.source!.item)) as LspCompletion | null
    if (!full) return suggestion
    return {
      ...suggestion,
      detail: full.detail ?? suggestion.detail,
      documentation: markdown(full.documentation) ?? suggestion.documentation,
      additionalTextEdits: edits(full.additionalTextEdits)
    }
  }
})

languages.registerSignatureHelpProvider(LANGUAGES, {
  signatureHelpTriggerCharacters: ['(', ',', '<'],
  signatureHelpRetriggerCharacters: [')'],
  async provideSignatureHelp(model, position, _token, context) {
    const help = await ask<{
      signatures: { label: string; documentation?: Markup; parameters?: { label: string | [number, number]; documentation?: Markup }[] }[]
      activeSignature?: number
      activeParameter?: number
    }>(model, 'textDocument/signatureHelp', {
      ...at(position),
      context: { triggerKind: context.triggerKind, triggerCharacter: context.triggerCharacter, isRetrigger: context.isRetrigger }
    })
    if (!help?.signatures.length) return null
    return {
      value: {
        signatures: help.signatures.map((s) => ({
          label: s.label,
          documentation: markdown(s.documentation),
          parameters: (s.parameters ?? []).map((p) => ({ label: p.label, documentation: markdown(p.documentation) }))
        })),
        activeSignature: help.activeSignature ?? 0,
        activeParameter: help.activeParameter ?? 0
      },
      dispose() {}
    }
  }
})

/** Waits for the editor to apply the last rename asked for. */
let pendingRename: monaco.IDisposable | null = null

languages.registerRenameProvider(LANGUAGES, {
  async resolveRenameLocation(model, position) {
    const place = await ask<{ range: LspRange; placeholder?: string }>(model, 'textDocument/prepareRename', at(position))
    if (place?.range) return { range: toRange(place.range), text: place.placeholder ?? model.getValueInRange(toRange(place.range)) }
    return { range: new monaco.Range(1, 1, 1, 1), text: '', rejectReason: "This can't be renamed." }
  },
  async provideRenameEdits(model, position, newName, token) {
    const none = (rejectReason: string) => ({ edits: [], rejectReason })
    const versions = openVersions()
    const result = await ask<{
      changes?: Record<string, LspTextEdit[]>
      documentChanges?: { textDocument: { uri: string }; edits: LspTextEdit[] }[]
    }>(model, 'textDocument/rename', { ...at(position), newName })
    const entry = entryOf(model)
    const changes = [
      ...Object.entries(result?.changes ?? {}).map(([uri, edits]) => ({ path: uriPath(uri), edits })),
      ...(result?.documentChanges ?? []).map((c) => ({ path: uriPath(c.textDocument.uri), edits: c.edits }))
    ].filter((c): c is { path: string; edits: LspTextEdit[] } => c.path !== null)
    const ownEdits = changes.find((c) => c.path === entry?.path)?.edits ?? []
    const target = edits(ownEdits).find((e) => monaco.Range.containsPosition(e.range, position))
    if (!entry || !target) return none("This can't be renamed.")
    const oldName = model.getValueInRange(target.range)
    const open = changes.filter((c) => openModel(c.path))
    let files: DiskRename[]
    try {
      files = await Promise.all(
        changes.filter((c) => !openModel(c.path)).map((c) => renameInFile(entry.root, c.path, c.edits, oldName))
      )
    } catch (e) {
      return none((e as Error).message)
    }
    if (token.isCancellationRequested) return none('')

    // Open files change in the editor, where it can be undone. Only once that has happened are the others
    // written, because Monaco drops a rename when the cursor moves or the text changes before it is ready.
    // Open files without other unsaved edits are saved too, so the disk isn't left half renamed.
    const clean = open.flatMap((c) => openOwners(c.path).find((o) => !o.isDirty()) ?? [])
    // Monaco may remove a blank line's indentation in the same step, so spaces at line ends don't count.
    const trimmed = (text: string) => text.replace(/[ \t]+$/gm, '')
    const expected = trimmed(applyTextEdits(model.getValue(), ownEdits))
    pendingRename?.dispose()
    const applied = model.onDidChangeContent(() => {
      applied.dispose()
      if (trimmed(model.getValue()) !== expected) return
      setTimeout(() => {
        for (const owner of clean) owner.save()
        void writeRenamed(entry.root, files)
      })
    })
    pendingRename = applied
    setTimeout(() => applied.dispose(), 5000)
    return {
      edits: open.flatMap((c) =>
        edits(c.edits).map((textEdit) => ({
          resource: monaco.Uri.file(c.path),
          textEdit,
          // Monaco refuses the rename if an open file has changed since it was asked for.
          versionId: versions.get(c.path)
        }))
      )
    }
  }
})

const formatting = ({ tabSize, insertSpaces }: monaco.languages.FormattingOptions) => ({ options: { tabSize, insertSpaces } })
languages.registerDocumentFormattingEditProvider(LANGUAGES, {
  displayName: 'TypeScript',
  provideDocumentFormattingEdits: async (model, options) =>
    edits(await ask<LspTextEdit[]>(model, 'textDocument/formatting', formatting(options)))
})
languages.registerDocumentRangeFormattingEditProvider(LANGUAGES, {
  displayName: 'TypeScript',
  provideDocumentRangeFormattingEdits: async (model, range, options) =>
    edits(await ask<LspTextEdit[]>(model, 'textDocument/rangeFormatting', { range: toLspRange(range), ...formatting(options) }))
})

languages.registerDocumentSymbolProvider(LANGUAGES, {
  displayName: 'TypeScript',
  provideDocumentSymbols: async (model) => symbols(await ask<LspSymbol[]>(model, 'textDocument/documentSymbol'))
})

languages.registerDocumentSemanticTokensProvider(LANGUAGES, {
  getLegend: () => ({ tokenTypes: TOKEN_TYPES, tokenModifiers: TOKEN_MODIFIERS }),
  async provideDocumentSemanticTokens(model) {
    const tokens = await ask<{ data: number[] }>(model, 'textDocument/semanticTokens/full')
    return tokens && { data: new Uint32Array(tokens.data) }
  },
  releaseDocumentSemanticTokens() {}
})

// ---- Opening files that a definition or reference leads to ----

export interface EditorHost {
  /** Shows a file (absolute path) at a 1-based position. */
  open(path: string, position: monaco.IPosition): void
}
const hosts = new Map<monaco.editor.ICodeEditor, EditorHost>()

/** Lets an editor's definitions and references open files through its tabs. */
export function registerHost(editor: monaco.editor.ICodeEditor, host: EditorHost): () => void {
  hosts.set(editor, host)
  return () => hosts.delete(editor)
}

monaco.editor.registerEditorOpener({
  openCodeEditor(source, resource, target) {
    if (resource.scheme !== 'file') return false
    // A peek view has an editor of its own, inside the one it was opened from.
    const node = source.getDomNode()
    const host = hosts.get(source) ?? [...hosts].find(([editor]) => node && editor.getContainerDomNode().contains(node))?.[1]
    if (!host) return false
    const position = !target
      ? { lineNumber: 1, column: 1 }
      : 'lineNumber' in target
        ? target
        : { lineNumber: target.startLineNumber, column: target.startColumn }
    host.open(resource.path, position)
    return true
  }
})
