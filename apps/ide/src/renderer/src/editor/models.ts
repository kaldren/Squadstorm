// The text of every file the editor knows, as Monaco models shared by path: files open in a tab (which the
// language server is kept up to date with) and files only loaded to be peeked at.
import { fileUri, lspLanguage, type LspRange } from '@shared/lsp'
import { languageOf, loadGrammar } from './grammars'
import { monaco } from './monaco'
import { setDisplayPath } from './services'

interface Owner {
  isDirty(): boolean
  save(): void
}

interface Entry {
  model: monaco.editor.ITextModel
  /** The folder whose language server knows the file. */
  root: string
  path: string
  /** The tabs showing it; empty for a file only peeked at. */
  owners: Set<Owner>
  version: number
  off: monaco.IDisposable | null
}

const entries = new Map<string, Entry>()
/** Files loaded for peeking are kept up to this many. */
const MAX_PEEKED = 300

export const toLspRange = (r: monaco.IRange): LspRange => ({
  start: { line: r.startLineNumber - 1, character: r.startColumn - 1 },
  end: { line: r.endLineNumber - 1, character: r.endColumn - 1 }
})

export const toRange = ({ start, end }: LspRange): monaco.IRange => ({
  startLineNumber: start.line + 1,
  startColumn: start.character + 1,
  endLineNumber: end.line + 1,
  endColumn: end.character + 1
})

export const entryOf = (model: monaco.editor.ITextModel): Entry | undefined => entries.get(model.uri.path)
export const isOpen = (path: string) => (entries.get(path)?.owners.size ?? 0) > 0
export const openOwners = (path: string) => [...(entries.get(path)?.owners ?? [])]
/** Which version each open file is at. */
export const openVersions = () => new Map([...entries.values()].filter((e) => e.owners.size > 0).map((e) => [e.path, e.model.getVersionId()]))
export const openModel = (path: string) => (isOpen(path) ? entries.get(path)!.model : null)

/** A path as people know it: relative to the folder it is in, when one is open. */
setDisplayPath((path) => {
  const roots = [...entries.values()].map((e) => e.root).filter((root) => path === root || path.startsWith(root + '/'))
  const root = roots.sort((a, b) => b.length - a.length)[0]
  return root === undefined ? path : path.slice(root.length + 1)
})

/** Reads a file by absolute path, inside the folder or a library the server pointed at. */
export const readFile = (root: string, path: string) =>
  path.startsWith(root + '/') ? window.api.files.read(root, path.slice(root.length + 1)) : window.api.lang.read(path)

function create(root: string, path: string, content: string): Entry {
  const model = monaco.editor.createModel(content, languageOf(path), monaco.Uri.file(path))
  const entry: Entry = { model, root, path, owners: new Set(), version: 1, off: null }
  entries.set(path, entry)
  return entry
}

function sendWhole({ model, root, path, version }: Entry) {
  window.api.lang.notify(root, 'textDocument/didOpen', {
    textDocument: { uri: fileUri(path), languageId: lspLanguage(path), version, text: model.getValue() }
  })
}

/** Keeps the language server on the text in the editor, saved or not. */
function sync(entry: Entry) {
  if (lspLanguage(entry.path) === null) return
  sendWhole(entry)
  entry.off = entry.model.onDidChangeContent((e) => {
    const contentChanges =
      e.isFlush || e.isEolChange
        ? [{ text: entry.model.getValue() }]
        : e.changes.map((c) => ({ range: toLspRange(c.range), text: c.text }))
    window.api.lang.notify(entry.root, 'textDocument/didChange', {
      textDocument: { uri: fileUri(entry.path), version: ++entry.version },
      contentChanges
    })
  })
}

window.api.lang.onRestart((root) => {
  for (const entry of entries.values()) if (entry.root === root && entry.off) sendWhole(entry)
})

/** The model of a file opened in a tab, created from its content on disk. */
export function openFile(root: string, path: string, content: string, owner: Owner): monaco.editor.ITextModel {
  let entry = entries.get(path)
  // Only peeked at so far: start afresh, without its place in an undo history nobody saw.
  if (entry && entry.owners.size === 0) entry.model.setValue(content)
  entry ??= create(root, path, content)
  entry.owners.add(owner)
  if (entry.owners.size === 1) {
    entry.root = root
    sync(entry)
  }
  return entry.model
}

export function closeFile(path: string, owner: Owner) {
  const entry = entries.get(path)
  if (!entry?.owners.delete(owner) || entry.owners.size > 0) return
  if (entry.off) {
    entry.off.dispose()
    window.api.lang.notify(entry.root, 'textDocument/didClose', { textDocument: { uri: fileUri(path) } })
  }
  entry.model.dispose()
  entries.delete(path)
}

/** Loads files so that Monaco can show them in a peek view; ones open in a tab are left as they are. */
export async function loadForPeek(root: string, paths: Iterable<string>) {
  const wanted = [...new Set(paths)].slice(0, MAX_PEEKED)
  await Promise.all(
    wanted.map(async (path) => {
      if (isOpen(path)) return
      const [file] = await Promise.all([readFile(root, path).catch(() => null), loadGrammar(languageOf(path))])
      if (!file || 'error' in file || isOpen(path)) return
      const entry = entries.get(path) ?? create(root, path, file.content)
      if (entry.model.getValue() !== file.content) entry.model.setValue(file.content)
      // Most recently wanted last.
      entries.delete(path)
      entries.set(path, entry)
    })
  )
  const peeked = [...entries.values()].filter((e) => e.owners.size === 0)
  for (const entry of peeked.slice(0, Math.max(0, peeked.length - MAX_PEEKED))) {
    entry.model.dispose()
    entries.delete(entry.path)
  }
}
