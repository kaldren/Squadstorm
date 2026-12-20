import { useEffect, useState } from 'react'
import { monaco } from '../editor/monaco'

const languageName = (id: string) =>
  ({ tsx: 'TypeScript JSX', jsonc: 'JSON', plaintext: 'Plain Text' })[id] ??
  monaco.languages.getLanguages().find((l) => l.id === id && l.aliases?.length)?.aliases![0] ??
  id[0].toUpperCase() + id.slice(1)

/** The line under the editor: where the cursor is, how the file is indented and what it is written in. */
export function EditorStatus({ editor, readOnly }: { editor: monaco.editor.IStandaloneCodeEditor; readOnly: boolean }) {
  const [, refresh] = useState(0)
  useEffect(() => {
    const update = () => refresh((n) => n + 1)
    const listeners = [editor.onDidChangeCursorSelection(update), editor.onDidChangeModel(update)]
    update()
    return () => listeners.forEach((l) => l.dispose())
  }, [editor])

  const model = editor.getModel()
  const selection = editor.getSelection()
  if (!model || !selection) return null
  const { tabSize, insertSpaces } = model.getOptions()
  const selected = selection.isEmpty() ? 0 : model.getValueLengthInRange(selection)
  return (
    <div
      className="flex h-6 shrink-0 items-center justify-end gap-2 border-t border-line bg-panel px-2 text-[11px] text-muted"
      data-testid="editor-status"
    >
      {readOnly && <span className="mr-auto px-1.5">Read-only: this file is outside the folder</span>}
      <button
        className="rounded px-1.5 hover:bg-raised hover:text-fg"
        title="Go to line (⌃G)"
        onClick={() => {
          editor.focus()
          editor.trigger('status', 'editor.action.gotoLine', null)
        }}
      >
        Ln {selection.positionLineNumber}, Col {selection.positionColumn}
        {selected > 0 && ` (${selected} selected)`}
      </button>
      <span className="px-1.5">{insertSpaces ? `Spaces: ${tabSize}` : 'Tabs'}</span>
      <span className="px-1.5">{languageName(model.getLanguageId())}</span>
    </div>
  )
}
