import type { Task } from './types'

/** One editable paste. Keep line boundaries legible without sending Enter to a CLI. */
export function taskPrompt(brief: string | undefined, task: Task): string {
  const clean = (s: string) => s.trim().replace(/\s*[\r\n]+\s*/g, ' · ')
  return [
    brief?.trim() && `Project: ${clean(brief)}`,
    `Task: ${clean(task.title)}`,
    task.instructions.trim() && `Details: ${clean(task.instructions)}`
  ].filter(Boolean).join(' | ')
}
