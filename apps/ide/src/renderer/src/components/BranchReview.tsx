import { useEffect, useState } from 'react'
import type { BranchReview as Snapshot } from '@shared/api'
import type { AgentWorktree } from '@shared/types'
import { KIND_STYLE } from './ChangesPanel'
import { DiffView } from './DiffView'

/** One immutable, read-only snapshot of all commits since the branches split. */
export function BranchReview({ root, worktree, onClose }: { root: string; worktree: AgentWorktree; onClose(): void }) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [index, setIndex] = useState(0)
  const [version, setVersion] = useState(0)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    setError('')
    setSnapshot(null)
    setIndex(0)
    window.api.worktrees.review(root, worktree).then(
      (result) => { if (live) setSnapshot(result) },
      (e: Error) => { if (live) setError(e.message) }
    )
    return () => { live = false }
  }, [root, worktree, version])

  const change = snapshot?.files[index]
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="branch-review">
      <div className="flex items-center gap-3 border-b border-line bg-panel px-4 py-2 text-xs">
        <button className="shrink-0 text-accent" onClick={onClose}>← Back to agents</button>
        <span className="truncate font-mono">{worktree.branch} → {worktree.base}</span>
        <button className="ml-auto rounded border border-line px-2 py-1 hover:bg-raised" onClick={() => setVersion(version + 1)}>Refresh</button>
      </div>
      {error && <p role="alert" className="p-4 text-xs text-danger select-text">{error}</p>}
      {!snapshot && !error && <p className="p-4 text-xs text-muted">Comparing branches…</p>}
      {snapshot && (
        <div className="flex min-h-0 flex-1">
          <aside className="w-[30%] max-w-80 min-w-44 overflow-y-auto border-r border-line bg-panel text-xs">
            <div className="px-3 py-3 leading-5">
              <p>{snapshot.commits} commit{snapshot.commits === 1 ? '' : 's'} · {snapshot.files.length} file{snapshot.files.length === 1 ? '' : 's'}</p>
              <p className="text-muted">Committed changes only</p>
            </div>
            {snapshot.files.map((file, i) => (
              <button key={file.path} className="flex w-full items-center gap-2 px-3 py-1.5 hover:bg-raised/60 aria-current:bg-raised"
                title={file.path} aria-current={index === i} onClick={() => setIndex(i)}>
                <span className={KIND_STYLE[file.kind].className}>{file.kind}</span>
                <span className="truncate">{file.path}</span>
              </button>
            ))}
          </aside>
          {change ? (
            <DiffView key={change.path} root={root} change={change}
              commit={{ hash: snapshot.tip, shortHash: snapshot.tip.slice(0, 7), subject: worktree.branch, base: snapshot.base }}
            />
          ) : (
            <p className="m-auto text-sm text-muted">No committed file changes against {worktree.base}.</p>
          )}
        </div>
      )}
    </div>
  )
}
