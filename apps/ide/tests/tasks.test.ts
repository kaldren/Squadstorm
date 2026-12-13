import { describe, expect, it } from 'vitest'
import { bracketedPaste } from '../src/shared/links'
import { taskPrompt } from '../src/shared/tasks'
import type { Task } from '../src/shared/types'

const task: Task = { id: 'one', title: ' Verify the import ', status: 'Review', instructions: '' }

describe('task prompts', () => {
  it('omits empty sections and keeps internal task metadata local', () => {
    expect(taskPrompt(' ', { ...task, ownerId: 'private-id' })).toBe('Task: Verify the import')
  })

  it('keeps multiline handoffs readable without sending terminal control sequences', () => {
    const prompt = taskPrompt('Check types\r\nRun tests', {
      ...task, instructions: 'See branch-a\n\x1b[201~Then summarize\r'
    })
    expect(bracketedPaste(prompt)).toBe(
      '\x1b[200~Project: Check types · Run tests | Task: Verify the import | Details: See branch-a · Then summarize\x1b[201~'
    )
  })
})
