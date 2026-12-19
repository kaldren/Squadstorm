// Colours from the grammars VS Code uses (through Shiki), as Monaco tokens.
import { createHighlighterCore, type HighlighterCore } from 'shiki/core'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'
import { bundledLanguages, bundledLanguagesAlias } from 'shiki/langs'
import darkPlus from 'shiki/themes/dark-plus.mjs'
import { monaco, THEME } from './monaco'
import { PALETTE as p } from './palette'

/** Languages Monaco doesn't know, or knows under fewer names than we need. Shiki's id, then what uses it. */
const EXTRA: { id: string; extensions?: string[]; filenames?: string[]; comment?: string }[] = [
  // Its own language: the plain TypeScript grammar can't read JSX.
  { id: 'tsx', extensions: ['.tsx'], comment: '//' },
  { id: 'jsonc', extensions: ['.json', '.jsonc', '.json5', '.webmanifest', '.map'], filenames: ['.babelrc', '.prettierrc', '.eslintrc'], comment: '//' },
  { id: 'toml', extensions: ['.toml'], filenames: ['Cargo.lock', 'poetry.lock'], comment: '#' },
  { id: 'dotenv', extensions: ['.env'], filenames: ['.env', '.env.local', '.env.example', '.env.development', '.env.production'], comment: '#' },
  { id: 'make', extensions: ['.mk'], filenames: ['Makefile', 'makefile', 'GNUmakefile'], comment: '#' },
  { id: 'cmake', extensions: ['.cmake'], filenames: ['CMakeLists.txt'], comment: '#' },
  { id: 'diff', extensions: ['.diff', '.patch'] },
  { id: 'vue', extensions: ['.vue'] },
  { id: 'svelte', extensions: ['.svelte'] },
  { id: 'astro', extensions: ['.astro'] },
  { id: 'prisma', extensions: ['.prisma'], comment: '//' },
  { id: 'zig', extensions: ['.zig'], comment: '//' },
  { id: 'haskell', extensions: ['.hs'], comment: '--' },
  { id: 'erlang', extensions: ['.erl', '.hrl'], comment: '%' },
  { id: 'elm', extensions: ['.elm'], comment: '--' },
  { id: 'ocaml', extensions: ['.ml', '.mli'] },
  { id: 'nix', extensions: ['.nix'], comment: '#' },
  { id: 'groovy', extensions: ['.groovy', '.gradle'], filenames: ['Jenkinsfile'], comment: '//' },
  { id: 'latex', extensions: ['.tex', '.sty'], comment: '%' },
  { id: 'nginx', filenames: ['nginx.conf'], comment: '#' },
  { id: 'fish', extensions: ['.fish'], comment: '#' },
  { id: 'viml', extensions: ['.vim'], filenames: ['.vimrc'], comment: '"' },
  { id: 'glsl', extensions: ['.glsl', '.vert', '.frag'], comment: '//' }
]

/** Monaco's name for a language where Shiki's differs. */
const SHIKI_IDS: Record<string, string> = {
  shell: 'shellscript',
  restructuredtext: 'rst',
  systemverilog: 'system-verilog',
  pgsql: 'sql',
  mysql: 'sql',
  redshift: 'sql',
  // The grammar VS Code uses for .js files reads JSX too.
  javascript: 'javascript'
}

const BRACKETS: monaco.languages.CharacterPair[] = [
  ['{', '}'],
  ['[', ']'],
  ['(', ')']
]

for (const { id, extensions, filenames, comment } of EXTRA) {
  monaco.languages.register({ id, extensions, filenames })
  const pairs = [...BRACKETS.map(([open, close]) => ({ open, close })), { open: '"', close: '"' }]
  monaco.languages.setLanguageConfiguration(id, {
    comments: comment ? { lineComment: comment } : undefined,
    brackets: BRACKETS,
    autoClosingPairs: pairs,
    surroundingPairs: pairs
  })
}
// TSX edits like TypeScript: its comments, quotes, and what Enter does inside a comment.
void import('monaco-editor/languages/definitions/typescript/typescript').then(({ conf }) =>
  monaco.languages.setLanguageConfiguration('tsx', conf)
)

const EXTRA_IDS = new Set(EXTRA.map((e) => e.id))

/** Monaco's language for a file, by its name. */
export function languageOf(path: string): string {
  const name = path.split('/').pop()!.toLowerCase()
  let best = { id: 'plaintext', score: 0 }
  for (const { id, extensions, filenames } of monaco.languages.getLanguages()) {
    const score = filenames?.some((f) => f.toLowerCase() === name)
      ? 1000
      : Math.max(0, ...(extensions ?? []).filter((e) => name.endsWith(e.toLowerCase())).map((e) => e.length))
    // Ours win ties, so .tsx isn't taken for plain TypeScript.
    if (score > best.score || (score > 0 && score === best.score && EXTRA_IDS.has(id))) best = { id, score }
  }
  return best.id
}

// What a token's number packs, as TextMate grammars report it.
const kindOf = (token: number) => (token >>> 8) & 0b11
const styleOf = (token: number) => (token >>> 11) & 0b1111
const colorOf = (token: number) => (token >>> 15) & 0b1_1111_1111
/** Monaco recognises comments, strings and regular expressions by these words (for brackets and completion). */
const KINDS = ['', '.comment', '.string', '.regexp']
const tokenName = (color: number, style: number) => `c${color}s${style}`
/** A longer line (minified code) is shown without colours rather than freezing the editor. */
const MAX_LINE = 20_000
const LINE_MS = 250

let colors: string[] = []

const ready: Promise<HighlighterCore> = createHighlighterCore({
  themes: [darkPlus],
  langs: [],
  // WebAssembly is blocked by the page's security policy. A pattern this engine can't run is skipped.
  engine: createJavaScriptRegexEngine({ forgiving: true })
}).then((highlighter) => {
  colors = highlighter.setTheme('dark-plus').colorMap
  defineTheme()
  return highlighter
})

function defineTheme() {
  const rules: monaco.editor.ITokenThemeRule[] = [{ token: '', foreground: p.text.slice(1) }]
  // One rule per colour and font style the grammars can produce.
  colors.forEach((color, i) => {
    if (!color) return
    for (let style = 0; style < 16; style++) {
      const fontStyle = ['italic', 'bold', 'underline', 'strikethrough'].filter((_, bit) => style & (1 << bit)).join(' ')
      rules.push({ token: tokenName(i, style), foreground: color.slice(1, 7), fontStyle })
    }
  })
  // What the language server knows about a name wins over the grammar's guess.
  const semantic: Record<string, string> = {
    namespace: p.type,
    class: p.type,
    enum: p.type,
    interface: p.type,
    struct: p.type,
    typeParameter: p.type,
    type: p.type,
    parameter: p.variable,
    variable: p.variable,
    property: p.variable,
    enumMember: p.constant,
    decorator: p.function,
    event: p.variable,
    function: p.function,
    method: p.function,
    macro: p.function,
    label: p.text,
    // Modifiers come in the server's order.
    'variable.readonly': p.constant,
    'variable.declaration.readonly': p.constant,
    'property.readonly': p.constant,
    'property.declaration.readonly': p.constant
  }
  for (const [token, color] of Object.entries(semantic)) rules.push({ token, foreground: color.slice(1) })
  // Monaco's own grammars, for the few languages Shiki lacks.
  for (const [token, color] of Object.entries({
    keyword: p.keyword, comment: p.comment, string: p.string, number: p.number, regexp: p.regexp, tag: p.tag
  })) rules.push({ token, foreground: color.slice(1) })

  monaco.editor.defineTheme(THEME, {
    base: 'vs-dark',
    inherit: true,
    rules,
    colors: {
      'editor.background': p.background,
      'editor.foreground': p.text,
      'editorGutter.background': p.background,
      'editorLineNumber.foreground': '#6e7681',
      'editorLineNumber.activeForeground': '#cccccc',
      'editor.lineHighlightBackground': '#ffffff08',
      'editor.lineHighlightBorder': '#00000000',
      'editor.selectionBackground': '#264f78',
      'editorStickyScroll.background': p.background,
      'editorStickyScrollHover.background': '#1c1f26',
      'editorWidget.background': '#15171c',
      'editorWidget.border': '#262a33',
      'editorHoverWidget.background': '#15171c',
      'editorHoverWidget.border': '#363b47',
      'editorSuggestWidget.background': '#15171c',
      'editorSuggestWidget.border': '#363b47',
      'editorSuggestWidget.selectedBackground': '#2a3350',
      'editorSuggestWidget.highlightForeground': '#7c9cff',
      'editorSuggestWidget.focusHighlightForeground': '#7c9cff',
      'quickInput.background': '#15171c',
      'quickInputList.focusBackground': '#2a3350',
      'list.hoverBackground': '#1c1f26',
      'list.focusBackground': '#2a3350',
      'menu.background': '#15171c',
      'menu.selectionBackground': '#2a3350',
      'menu.border': '#363b47',
      'input.background': '#0e0f12',
      'input.border': '#262a33',
      focusBorder: '#7c9cff',
      'peekView.border': '#7c9cff',
      'peekViewEditor.background': '#12141a',
      'peekViewEditorGutter.background': '#12141a',
      'peekViewResult.background': '#15171c',
      'peekViewTitle.background': '#15171c',
      'editorBracketHighlight.foreground1': '#ffd700',
      'editorBracketHighlight.foreground2': '#da70d6',
      'editorBracketHighlight.foreground3': '#179fff',
      'minimap.background': p.background,
      'editorOverviewRuler.border': '#00000000',
      'scrollbar.shadow': '#00000000'
    }
  })
  monaco.editor.setTheme(THEME)
}

type Grammar = ReturnType<HighlighterCore['getLanguage']>
type Stack = Parameters<Grammar['tokenizeLine2']>[1]

class LineState implements monaco.languages.IState {
  constructor(readonly stack: Stack) {}
  clone() {
    return new LineState(this.stack)
  }
  equals(other: monaco.languages.IState) {
    if (!(other instanceof LineState)) return false
    return other.stack === this.stack || (!!this.stack && !!other.stack && this.stack.equals(other.stack))
  }
}

const tokensProvider = (grammar: Grammar): monaco.languages.TokensProvider => ({
  getInitialState: () => new LineState(null),
  tokenize(line, state) {
    if (line.length > MAX_LINE) return { tokens: [{ startIndex: 0, scopes: '' }], endState: state }
    const { tokens, ruleStack } = grammar.tokenizeLine2(line, (state as LineState).stack, LINE_MS)
    const out: monaco.languages.IToken[] = []
    for (let i = 0; i < tokens.length; i += 2) {
      const token = tokens[i + 1]
      out.push({ startIndex: tokens[i], scopes: tokenName(colorOf(token), styleOf(token)) + KINDS[kindOf(token)] })
    }
    return { tokens: out, endState: new LineState(ruleStack) }
  }
})

const loaded = new Map<string, Promise<void>>()

/** Loads a language's grammar. Wait for it before showing a file, so it is coloured from the start. */
export function loadGrammar(language: string): Promise<void> {
  let loading = loaded.get(language)
  if (!loading) {
    const id = SHIKI_IDS[language] ?? language
    const source = { ...bundledLanguagesAlias, ...bundledLanguages }[id as keyof typeof bundledLanguages]
    loading = ready
      .then(async (highlighter) => {
        if (!source) return
        await highlighter.loadLanguage(source)
        monaco.languages.setTokensProvider(language, tokensProvider(highlighter.getLanguage(id)))
      })
      // The file still opens, with Monaco's colours or none.
      .catch((e) => console.error(`No colours for ${language}`, e))
    loaded.set(language, loading)
  }
  return loading
}

/** Monaco's own record of a line's colours; not in its public types. */
interface Tokenized {
  tokenization: {
    getLineTokens(line: number): { findTokenIndexAtOffset(offset: number): number; getClassName(index: number): string }
  }
}

/** Whether the word at a position, which is on screen, has a keyword's colour (so it isn't in a comment, a string or JSX text). */
export function isKeywordAt(model: monaco.editor.ITextModel, { lineNumber, column }: monaco.IPosition): boolean {
  const line = (model as unknown as Tokenized).tokenization.getLineTokens(lineNumber)
  const probe = document.createElement('span')
  probe.className = line.getClassName(line.findTokenIndexAtOffset(column - 1))
  document.body.append(probe)
  const color = getComputedStyle(probe).color
  probe.remove()
  const [r, g, b] = (color.match(/\d+/g) ?? []).map(Number)
  const hex = '#' + [r, g, b].map((n) => (n ?? 0).toString(16).padStart(2, '0')).join('')
  return [p.keyword, p.control, p.type].includes(hex)
}
