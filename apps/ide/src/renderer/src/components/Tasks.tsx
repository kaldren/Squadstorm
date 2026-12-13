import { useState } from 'react'
import { displayName } from '@shared/layout'
import { PROVIDERS } from '@shared/providers'
import { taskPrompt } from '@shared/tasks'
import { TASK_STATES, type Task, type Workspace } from '@shared/types'
import { useAttention } from '../stores/attention'
import { useWorkspaces } from '../stores/workspaces'

const field = 'w-full rounded-md border border-line bg-bg px-3 py-2 text-[13px] text-fg outline-none placeholder:text-muted focus:border-accent'
const label = 'flex min-w-0 flex-col gap-1.5 text-xs text-muted'
const primary = 'rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-bg hover:brightness-110 disabled:opacity-40'

export function Tasks({ workspace }: { workspace: Workspace }) {
  const update = useWorkspaces((s) => s.updateTasks)
  const pending = useWorkspaces((s) => s.pendingWorktrees)
  const selected = useWorkspaces((s) => s.selectedTask[workspace.id])
  const select = (id: string) => useWorkspaces.getState().selectTask(workspace.id, id)
  const tasks = workspace.tasks ?? []
  const agents = workspace.agents.filter((a) => !PROVIDERS[a.provider].shell && !pending.has(a.id))
  const task = tasks.find((t) => t.id === selected) ?? tasks[0]
  const owner = agents.find((a) => a.id === task?.ownerId)
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const save = (items: Task[]) => update(workspace.id, { tasks: items })
  const patch = (change: Partial<Task>) => save(tasks.map((t) => t.id === task.id ? { ...t, ...change } : t))
  const create = () => {
    const item: Task = { id: crypto.randomUUID(), title: '', instructions: '', status: 'To do' }
    save([item, ...tasks])
    select(item.id)
    setError('')
  }

  const paste = async () => {
    if (!owner || !task.title.trim() || sending) return
    setSending(true)
    const ok = await window.api.pty.paste(owner.id, taskPrompt(workspace.brief, task), false).catch(() => false)
    setSending(false)
    if (!ok) {
      setError(`${displayName(owner)} is unavailable. Restart the agent or choose another owner.`)
      return
    }
    useWorkspaces.getState().setView(workspace.id, 'agents')
    useAttention.getState().requestFocus(owner.id)
  }

  return (
    <div className="flex min-h-0 flex-1 overflow-auto">
      <aside className="flex w-[30%] min-w-44 max-w-80 flex-col border-r border-line bg-panel">
        <div className="flex items-center justify-between gap-1 p-3">
          <span className="text-xs text-muted">{tasks.filter((t) => t.status === 'Done').length} of {tasks.length} done</span>
          <button className={primary} onClick={create}>+ Task</button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2">
          {tasks.map((t) => {
            const agent = agents.find((a) => a.id === t.ownerId)
            return (
              <button
                key={t.id}
                aria-current={t === task}
                className="mb-1 flex w-full flex-col gap-1 rounded-md p-2 text-left hover:bg-raised/60 aria-current:bg-raised"
                onClick={() => { select(t.id); setError('') }}
              >
                <span className="w-full truncate text-[13px] font-medium">{t.title.trim() || 'Untitled task'}</span>
                <span className="flex w-full items-center gap-2 text-[11px] text-muted">
                  <span className={t.status === 'Done' ? 'text-emerald-400' : t.status === 'Blocked' ? 'text-amber-400' : 'text-accent'}>
                    {t.status}
                  </span>
                  <span className="truncate">{agent ? displayName(agent) : 'Unassigned'}</span>
                </span>
              </button>
            )
          })}
        </div>
      </aside>
      <div className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-3xl flex-col gap-5 p-6">
          <label className={label}>
            Project brief
            <textarea className={field} rows={3} placeholder="Shared goals, conventions and how to run checks" value={workspace.brief ?? ''}
              onChange={(e) => update(workspace.id, { brief: e.target.value })} />
          </label>
          <p className="-mt-3 text-[11px] text-muted">Included with every task you paste. Saved locally in plain text. Leave out secrets.</p>
          {!task ? (
            <div className="rounded-lg border border-dashed border-line px-5 py-12 text-center">
              <h2 className="mb-2 text-sm font-medium">Divide the project into tasks</h2>
              <p className="mb-5 text-xs text-muted">Give each agent a goal, then pass the work to another agent for review.</p>
              <button className={primary} onClick={create}>Create first task</button>
            </div>
          ) : (
            <div key={task.id} className="flex flex-col gap-4 border-t border-line pt-5">
              <label className={label}>
                Task title
                <input autoFocus={!task.title} className={field} placeholder="What should change?" value={task.title}
                  onChange={(e) => patch({ title: e.target.value })} />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className={label}>
                  Owner
                  <select className={field} value={owner?.id ?? ''} onChange={(e) => {
                    patch({ ownerId: e.target.value || undefined })
                    setError('')
                  }}>
                    <option value="">Unassigned</option>
                    {agents.map((a) => (
                      <option key={a.id} value={a.id}>{displayName(a)} · {a.worktree?.branch ?? 'Workspace'}</option>
                    ))}
                  </select>
                </label>
                <label className={label}>
                  Status
                  <select className={field} value={task.status} onChange={(e) => patch({ status: e.target.value as Task['status'] })}>
                    {TASK_STATES.map((state) => <option key={state}>{state}</option>)}
                  </select>
                </label>
              </div>
              <label className={label}>
                Instructions and handoff
                <textarea className={field} rows={6} placeholder="Scope, acceptance checks, decisions and remaining work" value={task.instructions}
                  onChange={(e) => patch({ instructions: e.target.value })} />
              </label>
              {owner?.worktree && (
                <button className="self-start text-xs text-accent hover:underline" onClick={() =>
                  patch({ instructions: [task.instructions, `Source branch: ${owner.worktree!.branch} (base ${owner.worktree!.base})`].filter(Boolean).join('\n') })
                }>Add {displayName(owner)}’s branch to handoff</button>
              )}
              {error && <p role="alert" className="text-xs text-danger">{error}</p>}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button className="text-xs text-muted hover:text-danger" onClick={() => {
                  if (!confirm('Delete this task and its handoff notes?')) return
                  save(tasks.filter((t) => t.id !== task.id))
                  setError('')
                }}>Delete task</button>
                <button disabled={!owner || !task.title.trim() || sending} className={primary} onClick={paste}>
                  {owner ? `Paste into ${displayName(owner)}` : 'Paste into agent'}
                </button>
              </div>
              <p className="text-right text-[11px] text-muted">
                {agents.length ? 'Review the prompt in the tile and press Enter to submit.' : 'Add a Claude or Codex tile in Agents to assign work.'}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
