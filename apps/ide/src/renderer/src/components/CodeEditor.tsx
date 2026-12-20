import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { LanguageDescription } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { Compartment, EditorState } from '@codemirror/state'
import { EditorView, lineNumbers } from '@codemirror/view'
import { unifiedMergeView } from '@codemirror/merge'
import { diskChange } from '@shared/conflict'
import { smallestChange } from '@shared/textEdit'
import { editorTheme } from '../editor/cmTheme'
import { languageOf, loadGrammar } from '../editor/grammars'
import { registerHost } from '../editor/language'
import { closeFile, openFile, readFile } from '../editor/models'
import { EDITOR_OPTIONS, monaco } from '../editor/monaco'
import { EditorStatus } from './EditorStatus'
import { MarkdownPreview } from './MarkdownPreview'

/** A place in a file, 1-based. The path is relative to the root, or absolute for a file outside it. */
export interface Spot {
  path: string
  line: number
  column: number
}

interface Props {
  root: string
  tabs: string[]
  active: string | null
  /** A spot to select and scroll to, e.g. a search match. A new object reveals it again. */
  reveal: Reveal | null
  onDirty(path: string, dirty: boolean): void
  /** The file changed on disk while it had unsaved edits, or that was resolved. */
  onConflict(path: string, conflicted: boolean): void
  /** ⌘L: send these lines (or the whole file) to an agent. */
  onSend(path: string, from?: number, to?: number): void
  /** Show the active file rendered as markdown instead of its source. */
  preview: boolean
  /** A link followed in the preview. */
  onOpenFile(path: string, opts: { preview: boolean }): void
  /** A definition or reference was followed. */
  onJump(to: Spot): void
  /** The cursor moved, by typing, clicking or following something. */
  onCursor(at: Spot): void
}

export interface Reveal {
  path: string
  /** 1-based. */
  line: number
  column: number
  length: number
}

/** Disk content that differs from what the editor was loaded from; null when the file was deleted. */
interface Conflict {
  disk: string | null
}

/**
 * An open file: its text (undo history included), the disk content it was loaded from or last
 * acknowledged (null once a deletion was acknowledged), and where the cursor and scroll were when it was
 * last on screen.
 */
interface OpenFile {
  model: monaco.editor.ITextModel
  readOnly: boolean
  saved: string | null
  /** The model's version that holds `saved`; -1 when none does. Undoing back to it makes the file clean again. */
  savedVersion: number
  view: monaco.editor.ICodeEditorViewState | null
  conflict?: Conflict
  close(): void
}
type Buffer = OpenFile | { error: string }

const ipcMessage = (e: unknown) => (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

const isDirty = (file: OpenFile) => file.savedVersion !== file.model.getAlternativeVersionId()
/** The text as it would be saved, byte order mark included. */
const textOf = (file: OpenFile) => file.model.getValue(undefined, true)
/** Disk content the way the model holds it: one kind of line ending, no byte order mark. */
const asInModel = (model: monaco.editor.ITextModel, disk: string) =>
  disk.replace(/^\u{feff}/u, '').replace(/\r\n|\r|\n/g, model.getEOL())

/** Replaces a file's text with what is on disk, as one step that can be undone. */
function replaceText(model: monaco.editor.ITextModel, disk: string) {
  const eol = disk.includes('\r\n') ? '\r\n' : '\n'
  if (disk.includes('\n') && eol !== model.getEOL()) {
    model.pushEOL(eol === '\n' ? monaco.editor.EndOfLineSequence.LF : monaco.editor.EndOfLineSequence.CRLF)
  }
  const change = smallestChange(model.getValue(), asInModel(model, disk))
  if (!change) return
  const range = monaco.Range.fromPositions(model.getPositionAt(change.from), model.getPositionAt(change.to))
  model.pushStackElement()
  model.pushEditOperations([], [{ range, text: change.insert }], () => null)
  model.pushStackElement()
}

export function CodeEditor(props: Props) {
  const { root, tabs, active, reveal, preview, onOpenFile } = props
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null)
  const [editor, setEditor] = useState<monaco.editor.IStandaloneCodeEditor | null>(null)
  const buffers = useRef(new Map<string, Buffer>())
  /** The path on screen. */
  const shownRef = useRef<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  /** The conflict of the file on screen, mirrored from its buffer so the banner re-renders. */
  const [conflict, setShownConflict] = useState<Conflict | null>(null)
  const [comparing, setComparing] = useState(false)
  /** Give the editor focus back once the conflict UI is gone (after Reload or Keep mine). */
  const refocus = useRef(false)
  /** A reveal waiting for its file to load or come on screen. */
  const pendingReveal = useRef<Reveal | null>(null)
  // Listeners are set up once, so they reach the latest props through a ref.
  const propsRef = useRef(props)
  propsRef.current = props
  /** shownRef mirrored, so the preview re-renders when another file comes on screen. */
  const [shown, setShown] = useState<string | null>(null)
  /** Bumped when the shown file's text changes while previewed (an agent's edit reloaded from disk). */
  const [, setDocVersion] = useState(0)

  const fileAt = (path: string | null): OpenFile | null => {
    const buffer = path !== null ? buffers.current.get(path) : undefined
    return buffer && 'model' in buffer ? buffer : null
  }

  /** Bumped by every save of a path, so reads started before it can be told apart. */
  const writes = useRef(new Map<string, number>())

  /**
   * The file as it is on disk now: null when it is gone, undefined when it can't be read as text or
   * the read was overtaken by a save (its answer would be older than what was just written).
   */
  const readDisk = async (path: string): Promise<string | null | undefined> => {
    const generation = writes.current.get(path) ?? 0
    let disk: string | null | undefined
    try {
      const result = await window.api.files.read(propsRef.current.root, path)
      disk = 'error' in result ? undefined : result.content
    } catch (e) {
      disk = ipcMessage(e).startsWith('ENOENT') ? null : undefined
    }
    return (writes.current.get(path) ?? 0) === generation ? disk : undefined
  }

  const setConflict = (path: string, next: Conflict | undefined) => {
    const file = fileAt(path)
    if (!file) return
    const had = file.conflict !== undefined
    file.conflict = next
    if (had !== (next !== undefined)) propsRef.current.onConflict(path, next !== undefined)
    if (shownRef.current === path) {
      setShownConflict(next ?? null)
      // A deletion has nothing to compare against.
      if (!next || next.disk === null) setComparing(false)
    }
  }

  /** Records what is on disk, and which version of the text holds it (-1 when none does). */
  const setSaved = (path: string, file: OpenFile, saved: string | null, version = file.model.getAlternativeVersionId()) => {
    file.saved = saved
    file.savedVersion = version
    setConflict(path, undefined)
    propsRef.current.onDirty(path, isDirty(file))
  }

  /** Replaces the file's content with what is on disk, keeping undo history. */
  const reload = (path: string, disk: string) => {
    const file = fileAt(path)
    if (!file) return
    replaceText(file.model, disk)
    setSaved(path, file, disk)
  }

  /**
   * Applies what is on disk to an open file: clean files follow it, files with unsaved edits get a
   * conflict instead of losing either side.
   */
  const followDisk = (path: string, disk: string | null): 'written' | 'blocked' | 'free' => {
    const file = fileAt(path)
    if (!file) return 'blocked'
    // A clean file counts as what was loaded: the editor shows mixed line endings as one kind.
    const buffer = isDirty(file) || file.saved === null ? textOf(file) : file.saved
    switch (diskChange({ saved: file.saved, buffer, disk })) {
      case 'none':
        // The disk is back to what was loaded (e.g. the agent undid its change): nothing to resolve.
        if (file.conflict) setConflict(path, undefined)
        return 'free'
      case 'in-sync':
        setSaved(path, file, disk)
        return 'written'
      case 'reload':
        reload(path, disk!)
        return 'blocked'
      case 'conflict':
        setConflict(path, { disk })
        return 'blocked'
    }
  }

  const save = async (path: string) => {
    const file = fileAt(path)
    if (!file || file.readOnly) return
    // Never write over disk content nobody has seen: check it first.
    const disk = await readDisk(path)
    if (disk !== undefined && followDisk(path, disk) !== 'free') return
    if (file.model.isDisposed()) return
    const content = textOf(file)
    const version = file.model.getAlternativeVersionId()
    // Undo stops at what was saved instead of jumping past it.
    file.model.pushStackElement()
    try {
      writes.current.set(path, (writes.current.get(path) ?? 0) + 1)
      await window.api.files.write(propsRef.current.root, path, content)
      if (!file.model.isDisposed()) setSaved(path, file, content, version)
    } catch (e) {
      alert(`Could not save ${path}: ${ipcMessage(e)}`)
    }
  }

  const resolve = (choice: 'reload' | 'keep') => {
    const path = shownRef.current
    const file = fileAt(path)
    if (path === null || !file?.conflict) return
    const { disk } = file.conflict
    if (choice === 'reload' && disk !== null) reload(path, disk)
    // The disk version is now seen; the next save writes mine on purpose.
    else setSaved(path, file, disk, textOf(file) === disk ? undefined : -1)
    // After the banner and comparison are gone: the editor can't take focus while still hidden.
    refocus.current = true
  }

  /** Reads a file; what it returns turns the content into an open file, or is the reason it can't be. */
  const load = async (path: string): Promise<(() => OpenFile) | { error: string }> => {
    const outside = path.startsWith('/')
    const full = outside ? path : `${root}/${path}`
    // With its grammar, so the file has its colours from the first moment.
    const [result] = await Promise.all([readFile(root, full), loadGrammar(languageOf(full))])
    if ('error' in result) return result
    const { content } = result
    return () => {
      const owner = { isDirty: () => isDirty(file), save: () => void save(path) }
      const model = openFile(root, full, content, owner)
      // Another view of the folder may have it open with unsaved edits.
      const same = model.getValue() === asInModel(model, content)
      const changed = model.onDidChangeContent(() => {
        propsRef.current.onDirty(path, isDirty(file))
        if (shownRef.current === path && propsRef.current.preview) setDocVersion((v) => v + 1)
      })
      const file: OpenFile = {
        model,
        readOnly: outside,
        saved: content,
        savedVersion: same ? model.getAlternativeVersionId() : -1,
        view: null,
        close() {
          changed.dispose()
          closeFile(full, owner)
        }
      }
      if (!same) propsRef.current.onDirty(path, true)
      return file
    }
  }

  const applyReveal = (view: monaco.editor.IStandaloneCodeEditor, r: Reveal) => {
    // The file may have changed since it was searched; stay inside it.
    const range = view.getModel()!.validateRange(new monaco.Range(r.line, r.column + 1, r.line, r.column + 1 + r.length))
    // It may have just come on screen, with its size not measured yet.
    view.layout()
    view.setSelection(range)
    view.revealRangeInCenterIfOutsideViewport(range, monaco.editor.ScrollType.Immediate)
    view.focus()
  }

  const show = (path: string | null) => {
    const view = viewRef.current!
    const previous = fileAt(shownRef.current)
    if (previous) previous.view = view.saveViewState()
    shownRef.current = null
    setShown(null)
    setComparing(false)
    setShownConflict(null)
    const buffer = path !== null ? buffers.current.get(path) : undefined
    const file = fileAt(path)
    if (!file) view.setModel(null)
    if (path === null) return setMessage('Select a file to edit')
    if (!buffer) return setMessage('')
    if ('error' in buffer) return setMessage(buffer.error)
    shownRef.current = path
    view.setModel(buffer.model)
    view.updateOptions({ readOnly: buffer.readOnly })
    setShown(path)
    setMessage(null)
    setShownConflict(buffer.conflict ?? null)
    if (buffer.view) view.restoreViewState(buffer.view)
    const r = pendingReveal.current
    if (r?.path === path) {
      pendingReveal.current = null
      applyReveal(view, r)
      return
    }
    // A previewed file keeps focus in the preview, so no key edits the hidden source.
    if (!propsRef.current.preview) view.focus()
  }

  // Before the effects below, which show the first file in it.
  useLayoutEffect(() => {
    const view = monaco.editor.create(hostRef.current!, { ...EDITOR_OPTIONS, model: null })
    viewRef.current = view
    setEditor(view)
    const { CtrlCmd, Shift } = monaco.KeyMod
    view.addAction({
      id: 'squadstorm.save',
      label: 'Save File',
      keybindings: [CtrlCmd | monaco.KeyCode.KeyS],
      run: () => {
        if (shownRef.current !== null) void save(shownRef.current)
      }
    })
    view.addAction({
      // Takes over Monaco's "expand line selection" (a triple-click still does that).
      id: 'squadstorm.send',
      label: 'Send to an Agent',
      keybindings: [CtrlCmd | monaco.KeyCode.KeyL],
      contextMenuGroupId: '9_squadstorm',
      run: () => {
        const path = shownRef.current
        const selection = view.getSelection()
        if (path === null || !selection) return
        if (selection.isEmpty()) return propsRef.current.onSend(path)
        const { startLineNumber: from, endLineNumber: to, endColumn } = selection
        // A selection that ends at the start of a line doesn't include that line.
        propsRef.current.onSend(path, from, endColumn === 1 && to > from ? to - 1 : to)
      }
    })
    view.addAction({
      id: 'squadstorm.commands',
      label: 'Show All Commands',
      keybindings: [CtrlCmd | Shift | monaco.KeyCode.KeyP],
      run: () => view.trigger('keyboard', 'editor.action.quickCommand', null)
    })
    view.onDidChangeCursorPosition(({ position }) => {
      const path = shownRef.current
      if (path !== null) propsRef.current.onCursor({ path, line: position.lineNumber, column: position.column })
    })
    const unregister = registerHost(view, {
      open: (full, { lineNumber: line, column }) => {
        const { root, onJump } = propsRef.current
        onJump({ path: full.startsWith(root + '/') ? full.slice(root.length + 1) : full, line, column })
      }
    })
    return () => {
      unregister()
      view.dispose()
      for (const buffer of buffers.current.values()) if ('close' in buffer) buffer.close()
      buffers.current.clear()
    }
  }, [])

  // A file's first showing focuses it in show(), but the host is still invisible then and
  // refuses focus; try again once it is visible.
  useEffect(() => {
    if (message === null && !propsRef.current.preview) viewRef.current?.focus()
  }, [message])

  // Entering the preview takes focus away from the (now hidden) source; leaving it gives it back.
  const previewedOnce = useRef(false)
  useLayoutEffect(() => {
    if (!previewedOnce.current && !preview) return
    previewedOnce.current = true
    if (preview) {
      if (hostRef.current?.contains(document.activeElement)) (document.activeElement as HTMLElement).blur()
    } else if (shownRef.current !== null) viewRef.current?.focus()
  }, [preview])

  // Declared before the file switch below so a reveal into another file is pending by the time it shows.
  useEffect(() => {
    if (!reveal) return
    if (shownRef.current === reveal.path && viewRef.current) applyReveal(viewRef.current, reveal)
    else pendingReveal.current = reveal
  }, [reveal])

  // Switch files, loading from disk the first time a file is opened.
  useEffect(() => {
    show(active)
    if (active === null || buffers.current.has(active)) return
    let cancelled = false
    load(active)
      .catch((e: unknown) => ({ error: ipcMessage(e) }))
      .then((result) => {
        if (cancelled) return
        buffers.current.set(active, typeof result === 'function' ? result() : result)
        show(active)
      })
    return () => {
      cancelled = true
    }
  }, [active, root])

  // Forget closed files.
  useEffect(() => {
    for (const [path, buffer] of buffers.current) {
      if (tabs.includes(path)) continue
      buffers.current.delete(path)
      if ('close' in buffer) buffer.close()
    }
  }, [tabs])

  // Files changed on disk (usually by an agent) reload when clean, and raise a conflict when they
  // have unsaved edits.
  useEffect(
    () =>
      window.api.files.onChanged(async (changedRoot, paths) => {
        if (changedRoot !== root) return
        for (const path of paths) {
          if (!fileAt(path)) continue
          const disk = await readDisk(path)
          // Decided after the read, against the live document: the user may have typed meanwhile.
          if (disk !== undefined) followDisk(path, disk)
        }
      }),
    [root]
  )

  // Right after React removed the banner, before the next keystroke can land elsewhere; not on the next
  // animation frame, which a window in the background may get late.
  useLayoutEffect(() => {
    if (!refocus.current || conflict !== null || comparing) return
    refocus.current = false
    // Never the hidden source under a preview.
    if (!propsRef.current.preview) viewRef.current?.focus()
  }, [conflict, comparing])

  const showConflict = conflict !== null && message === null
  const previewing = preview && message === null
  const previewed = previewing && shown !== null && shown === active && !(showConflict && comparing) ? shown : null
  const shownFile = fileAt(shown)

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {showConflict && (
        <ConflictBanner
          deleted={conflict.disk === null}
          comparing={comparing}
          onCompare={() => setComparing((c) => !c)}
          onReload={() => resolve('reload')}
          onKeep={() => resolve('keep')}
        />
      )}
      <div className="relative min-h-0 flex-1">
        {/* Hidden while comparing, so its tooltips (autocomplete) don't float over the comparison. */}
        <div
          ref={hostRef}
          className={`h-full ${message !== null || previewing || (showConflict && comparing) ? 'invisible' : ''}`}
          data-testid="code-editor"
        />
        {previewed !== null && shownFile && (
          <MarkdownPreview
            key={previewed}
            root={root}
            path={previewed}
            source={shownFile.model.getValue()}
            onOpenFile={onOpenFile}
          />
        )}
        {message && (
          <div className="absolute inset-0 flex items-center justify-center text-sm text-muted">{message}</div>
        )}
        {showConflict && comparing && conflict.disk !== null && shownFile && shown !== null && (
          <ConflictDiff path={shown} disk={conflict.disk} mine={textOf(shownFile)} />
        )}
      </div>
      {editor && shownFile && !previewing && <EditorStatus editor={editor} readOnly={shownFile.readOnly} />}
    </div>
  )
}

function ConflictBanner(props: {
  deleted: boolean
  comparing: boolean
  onCompare(): void
  onReload(): void
  onKeep(): void
}) {
  const button = 'rounded px-2 py-0.5 text-fg hover:bg-raised'
  return (
    <div
      className="flex shrink-0 items-center gap-2 border-b border-line bg-amber-400/10 px-3 py-1.5 text-xs"
      role="alert"
      data-testid="disk-conflict"
    >
      <span className="text-amber-400">●</span>
      <span className="mr-auto">
        {props.deleted
          ? 'This file was deleted on disk. Your unsaved edits are still here.'
          : 'This file changed on disk while you had unsaved edits.'}
      </span>
      {!props.deleted && (
        <button className={button} aria-pressed={props.comparing} onClick={props.onCompare}>
          {props.comparing ? 'Hide comparison' : 'Compare'}
        </button>
      )}
      {!props.deleted && (
        <button className={button} title="Take the version on disk; ⌘Z brings your edits back" onClick={props.onReload}>
          Reload
        </button>
      )}
      <button className={button} title="Keep your edits; the next save writes them" onClick={props.onKeep}>
        Keep mine
      </button>
    </div>
  )
}

/** Read-only diff from the disk version to the editor's version, over the editor. */
function ConflictDiff({ path, disk, mine }: { path: string; disk: string; mine: string }) {
  const hostRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const lang = new Compartment()
    let live = true
    const view = new EditorView({
      parent: hostRef.current!,
      state: EditorState.create({
        doc: mine,
        extensions: [
          lineNumbers(),
          EditorState.readOnly.of(true),
          EditorView.editable.of(false),
          unifiedMergeView({ original: disk, mergeControls: false, gutter: true }),
          ...editorTheme,
          EditorView.lineWrapping,
          lang.of([])
        ]
      })
    })
    LanguageDescription.matchFilename(languages, path.split('/').pop() ?? path)
      ?.load()
      .then((support) => live && view.dispatch({ effects: lang.reconfigure(support) }))
      .catch(() => {})
    return () => {
      live = false
      view.destroy()
    }
  }, [path, disk, mine])
  return (
    <div className="absolute inset-0 z-10 flex flex-col bg-bg" data-testid="conflict-diff">
      <div className="shrink-0 border-b border-line px-3 py-1 text-[11px] text-muted">
        Changes from the version on disk to yours
      </div>
      <div ref={hostRef} className="min-h-0 flex-1 [&>.cm-editor]:h-full" />
    </div>
  )
}