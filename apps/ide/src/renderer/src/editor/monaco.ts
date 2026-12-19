// Monaco, the editor inside VS Code: all of its editing features, its language definitions (brackets,
// comments, indentation) and none of its own language services.
import * as monaco from 'monaco-editor/editor'
import 'monaco-editor/features/register.all'
// After the features, which bring services of their own, and before anything uses one.
import './services'
import 'monaco-editor/languages/definitions/register.all'
import EditorWorker from 'monaco-editor/editor/editor.worker?worker'

self.MonacoEnvironment = { getWorker: () => new EditorWorker() }

export { monaco }

export const THEME = 'squadstorm'

export const EDITOR_OPTIONS: monaco.editor.IStandaloneEditorConstructionOptions = {
  theme: THEME,
  automaticLayout: true,
  fontFamily: "'JetBrains Mono', 'SF Mono', Menlo, ui-monospace, monospace",
  fontSize: 13,
  lineHeight: 20,
  // Long lines wrap to the editor width instead of scrolling sideways.
  wordWrap: 'on',
  'semanticHighlighting.enabled': true,
  bracketPairColorization: { enabled: true },
  guides: { indentation: true, bracketPairs: 'active', bracketPairsHorizontal: false },
  stickyScroll: { enabled: true },
  minimap: { enabled: true, renderCharacters: false },
  // Hover cards and menus may reach past the editor's edges.
  fixedOverflowWidgets: true,
  smoothScrolling: true,
  cursorBlinking: 'smooth',
  inlineSuggest: { enabled: false },
  padding: { top: 6 }
}
