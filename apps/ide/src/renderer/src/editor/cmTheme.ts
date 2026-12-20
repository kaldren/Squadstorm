// CodeMirror draws the read-only diffs; this makes it match the editor.
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { EditorView } from '@codemirror/view'
import { tags as t } from '@lezer/highlight'
import { PALETTE as p } from './palette'

export const highlightStyle = HighlightStyle.define([
  { tag: [t.comment, t.meta], color: p.comment },
  { tag: [t.keyword, t.modifier, t.definitionKeyword, t.bool, t.null, t.self, t.atom], color: p.keyword },
  { tag: [t.controlKeyword, t.moduleKeyword, t.operatorKeyword], color: p.control },
  { tag: [t.string, t.special(t.string), t.attributeValue], color: p.string },
  { tag: t.escape, color: p.escape },
  { tag: t.regexp, color: p.regexp },
  { tag: t.number, color: p.number },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.function(t.definition(t.variableName))], color: p.function },
  { tag: [t.typeName, t.className, t.namespace], color: p.type },
  { tag: [t.variableName, t.propertyName, t.attributeName, t.definition(t.variableName)], color: p.variable },
  { tag: [t.constant(t.variableName), t.standard(t.variableName)], color: p.constant },
  { tag: t.tagName, color: p.tag },
  { tag: t.angleBracket, color: p.punctuation },
  { tag: t.heading, color: p.keyword, fontWeight: 'bold' },
  { tag: t.strong, fontWeight: 'bold' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through' },
  { tag: [t.link, t.url], color: p.string, textDecoration: 'underline' },
  { tag: t.invalid, color: p.invalid }
])

/** Puts the colours' CSS on the page, for code that is coloured without an editor around it. */
let mounted = false
export function mountHighlightStyle() {
  if (mounted) return
  mounted = true
  const style = document.createElement('style')
  style.textContent = highlightStyle.module?.getRules() ?? ''
  document.head.append(style)
}

export const editorTheme = [
  EditorView.theme(
    {
      '&': { height: '100%', color: p.text, backgroundColor: 'var(--color-bg)', fontSize: '13px' },
      '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '20px' },
      '.cm-gutters': { color: '#6e7681', backgroundColor: 'var(--color-bg)', border: 'none' },
      '.cm-content': { caretColor: '#aeafad' },
      '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: '#ffffff08' },
      '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection':
        { backgroundColor: '#264f78' },
      '&.cm-focused': { outline: 'none' }
    },
    { dark: true }
  ),
  syntaxHighlighting(highlightStyle)
]
