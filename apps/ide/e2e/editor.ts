import type { Locator, Page } from '@playwright/test'

// What the tests need to know about the code editor's markup, in one place.

/** The text on screen in the code editor. */
export const editorText = (page: Page): Locator => page.getByTestId('code-editor').locator('.view-lines').first()

/** The rows on screen, top to bottom, as their text and position (the editor keeps them in any order). */
export const editorRows = (page: Page) =>
  editorText(page).evaluate((lines) => {
    const rows = [...lines.querySelectorAll('.view-line')].map((row) => ({
      text: (row.textContent ?? '').replace(/\u{a0}/gu, ' '),
      top: row.getBoundingClientRect().top,
      right: row.querySelector('span')?.getBoundingClientRect().right ?? 0
    }))
    return rows.sort((a, b) => a.top - b.top)
  })

/** The text of the row the cursor is on. */
export const cursorRow = async (page: Page) => {
  const cursor = await page
    .getByTestId('code-editor')
    .locator('.cursors-layer .cursor')
    .first()
    .evaluate((el) => el.getBoundingClientRect().top)
  return (await editorRows(page)).find((row) => Math.abs(row.top - cursor) < 2)?.text
}

/** A word on screen, to point at or click. */
export const word = (page: Page, text: string, nth = 0): Promise<{ x: number; y: number }> =>
  editorText(page).evaluate(
    (lines, { text, nth }) => {
      const found: { x: number; y: number }[] = []
      for (const row of [...lines.querySelectorAll('.view-line')].sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)) {
        const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT)
        const nodes: Text[] = []
        while (walker.nextNode()) nodes.push(walker.currentNode as Text)
        const all = nodes.map((n) => n.data).join('').replace(/\u{a0}/gu, ' ')
        for (let at = all.indexOf(text); at !== -1; at = all.indexOf(text, at + 1)) {
          const middle = at + Math.floor(text.length / 2)
          let start = 0
          const node = nodes.find((n) => middle < (start += n.length))!
          const range = document.createRange()
          range.setStart(node, middle - (start - node.length))
          range.setEnd(node, middle - (start - node.length) + 1)
          const box = range.getBoundingClientRect()
          found.push({ x: box.x + box.width / 2, y: box.y + box.height / 2 })
        }
      }
      if (!found[nth]) throw new Error(`"${text}" (${nth}) is not on screen`)
      return found[nth]
    },
    { text, nth }
  )
