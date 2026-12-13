import { useMemo, useState, type KeyboardEvent } from 'react'
import { displayName } from '@shared/layout'
import { formatReference } from '@shared/links'
import { PROVIDERS } from '@shared/providers'
import { useAttention } from '../stores/attention'
import { agentFolder } from '@shared/sessions'
import { useWorkspaces, type SendRequest } from '../stores/workspaces'

/**
 * Picks the agent that receives a reference to some code, with an optional note. The reference is
 * pasted into the agent's prompt without submitting it, unless you send with ⌘↵.
 */
export function SendToAgent({ request, onClose }: { request: SendRequest; onClose(): void }) {
  const workspaces = useWorkspaces((s) => s.workspaces)
  const active = useWorkspaces((s) => s.activeWorkspaceId)
  const workspace = workspaces.find((w) => w.id === active)
  // Agents first, then plain terminals.
  const targets = useMemo(
    () => [...(workspace?.agents ?? [])].sort((a, b) => Number(!!PROVIDERS[a.provider].shell) - Number(!!PROVIDERS[b.provider].shell)),
    [workspace]
  )
  const lastFocused = useAttention.getState().lastFocused
  const [targetId, select] = useState(() => {
    const i = targets.findIndex((t) => t.id === lastFocused && !PROVIDERS[t.provider].shell)
    return targets[Math.max(0, i)]?.id
  })
  const selected = targets.findIndex((t) => t.id === targetId)
  const setSelected = (index: number) => select(targets[index]?.id)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const reference = formatReference(request.path, request.from, request.to)

  const send = async (submit: boolean) => {
    const target = targets[selected]
    if (!workspace || !target) return
    const path = agentFolder(target, workspace) === request.root ? request.path : `${request.root}/${request.path}`
    const text = formatReference(path, request.from, request.to, note)
    if (!(await window.api.pty.paste(target.id, text, submit).catch(() => false))) {
      setError(`${displayName(target)} is unavailable. Restart it or choose another tile.`)
      return
    }
    const { setView } = useWorkspaces.getState()
    setView(workspace.id, 'agents')
    useAttention.getState().requestFocus(target.id)
    onClose()
  }

  const onKeyDown = (e: KeyboardEvent) => {
    const move = (by: number) => {
      e.preventDefault()
      if (targets.length > 0) setSelected((selected + by + targets.length) % targets.length)
    }
    if (e.key === 'ArrowDown') move(1)
    else if (e.key === 'ArrowUp') move(-1)
    else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault()
      send(e.metaKey || e.ctrlKey)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
    }
  }

  return (
    <div className="absolute inset-0 z-30 flex justify-center bg-black/30 pt-16" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-label="Send to agent"
        data-testid="send-picker"
        className="flex h-fit w-[460px] max-w-[calc(100%-32px)] flex-col overflow-hidden rounded-lg border border-line bg-panel shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="border-b border-line px-3 py-2 text-xs text-muted">
          Send <span className="font-mono text-fg">{reference}</span> to
        </div>
        <div role="listbox" className="py-1">
          {targets.length === 0 ? (
            <p className="px-3 py-1 text-xs text-muted">No agents in this workspace.</p>
          ) : (
            targets.map((t, i) => (
              <div
                key={t.id}
                role="option"
                aria-selected={i === selected}
                data-testid="send-target"
                className={`flex h-7 cursor-pointer items-center gap-2 px-3 text-[13px] ${i === selected ? 'bg-raised' : 'hover:bg-raised/60'}`}
                onMouseDown={(e) => {
                  e.preventDefault()
                  setSelected(i)
                }}
                onDoubleClick={() => send(false)}
              >
                <span className="h-2 w-2 rounded-full" style={{ background: PROVIDERS[t.provider].color }} />
                {displayName(t)}
                {t.worktree && <span className="truncate font-mono text-[11px] text-muted">{t.worktree.branch}</span>}
              </div>
            ))
          )}
        </div>
        {error && <p role="alert" className="px-3 py-1 text-xs text-danger">{error}</p>}
        <input
          autoFocus
          data-testid="send-note"
          placeholder="Add a note (optional)"
          spellCheck={false}
          className="h-9 border-t border-line bg-transparent px-3 text-[13px] outline-none placeholder:text-muted"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={onKeyDown}
        />
        <div className="border-t border-line px-3 py-1.5 text-[11px] text-muted">
          ↵ insert into the prompt · ⌘↵ insert and submit · esc cancel
        </div>
      </div>
    </div>
  )
}
