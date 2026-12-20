import type { LspPosition, LspRange, LspTextEdit } from './lsp'

/** Replaces `from`–`to` (offsets) with `insert`. */
export interface TextChange {
  from: number
  to: number
  insert: string
}

/** A cut here would separate a line break or an emoji into halves. */
const splits = (text: string, at: number) => {
  const [before, after] = [text.charCodeAt(at - 1), text.charCodeAt(at)]
  return (before === 13 && after === 10) || (before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff)
}

/**
 * The one change that turns `before` into `after`, leaving out what they share at the start and end, so
 * cursors and scroll positions outside it stay put. Null when they are equal.
 */
export function smallestChange(before: string, after: string): TextChange | null {
  if (before === after) return null
  const shorter = Math.min(before.length, after.length)
  let start = 0
  while (start < shorter && before[start] === after[start]) start++
  while (start > 0 && (splits(before, start) || splits(after, start))) start--
  let end = 0
  while (end < shorter - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++
  while (end > 0 && (splits(before, before.length - end) || splits(after, after.length - end))) end--
  return { from: start, to: before.length - end, insert: after.slice(start, after.length - end) }
}

/** Turns a server's positions into offsets. */
function offsetsIn(text: string) {
  const starts = [0]
  for (const match of text.matchAll(/\r\n|\r|\n/g)) starts.push(match.index + match[0].length)
  return ({ line, character }: LspPosition) =>
    line >= starts.length ? text.length : Math.min(starts[line] + character, starts[line + 1] ?? text.length)
}

/** What a text holds at each range. */
export function textsAt(text: string, ranges: LspRange[]): string[] {
  const offset = offsetsIn(text)
  return ranges.map(({ start, end }) => text.slice(offset(start), offset(end)))
}

/** Applies a server's edits, whose positions all refer to the text before any of them. */
export function applyTextEdits(text: string, edits: LspTextEdit[]): string {
  const offset = offsetsIn(text)
  let out = ''
  let at = 0
  for (const edit of edits
    .map((e) => ({ from: offset(e.range.start), to: offset(e.range.end), insert: e.newText }))
    .sort((a, b) => a.from - b.from || a.to - b.to)) {
    if (edit.from < at) throw new Error('The edits overlap.')
    out += text.slice(at, edit.from) + edit.insert
    at = edit.to
  }
  return out + text.slice(at)
}
