import { describe, expect, it } from 'vitest'
import { applyTextEdits, smallestChange } from '@shared/textEdit'

describe('smallestChange', () => {
  const apply = (before: string, after: string) => {
    const change = smallestChange(before, after)
    return change ? before.slice(0, change.from) + change.insert + before.slice(change.to) : before
  }

  it('touches only what differs', () => {
    expect(smallestChange('one two three', 'one 2 three')).toEqual({ from: 4, to: 7, insert: '2' })
    expect(smallestChange('same', 'same')).toBeNull()
  })

  it('handles repeated text, insertions, deletions and empty files', () => {
    for (const [a, b] of [['aaa', 'aa'], ['aa', 'aaa'], ['abab', 'ab'], ['', 'x'], ['x', ''], ['a\nb\n', 'a\nc\nb\n']]) {
      expect(apply(a, b)).toBe(b)
    }
  })

  it('never cuts a line break or an emoji in half', () => {
    expect(smallestChange('a\r\nb', 'a\rb')).toEqual({ from: 1, to: 3, insert: '\r' })
    // 😀 and 😁 share their first half.
    expect(smallestChange('x😀y', 'x😁y')).toEqual({ from: 1, to: 3, insert: '😁' })
    expect(apply('x\r\n', 'x\n')).toBe('x\n')
  })
})

describe('applyTextEdits', () => {
  const at = (line: number, from: number, to: number) => ({ start: { line, character: from }, end: { line, character: to } })

  it('applies edits that all refer to the original text, in any order', () => {
    const edits = [
      { range: at(1, 0, 3), newText: 'second' },
      { range: at(0, 0, 3), newText: '1st' }
    ]
    expect(applyTextEdits('one\ntwo\n', edits)).toBe('1st\nsecond\n')
  })

  it('keeps every kind of line ending', () => {
    expect(applyTextEdits('a\r\nb\nc', [{ range: at(1, 0, 1), newText: 'B' }, { range: at(2, 1, 1), newText: '!' }])).toBe('a\r\nB\nc!')
  })

  it('refuses overlapping edits', () => {
    expect(() => applyTextEdits('abcd', [{ range: at(0, 0, 3), newText: '' }, { range: at(0, 2, 4), newText: '' }])).toThrow(/overlap/)
  })
})
