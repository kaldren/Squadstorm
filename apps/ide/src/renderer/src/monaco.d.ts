declare module 'monaco-editor/editor/standalone/browser/standaloneServices' {
  /** Replaces services by name; only the first call counts. */
  export const StandaloneServices: { initialize(overrides: Record<string, unknown>): void }
}

// Monaco ships no types for the language definitions themselves.
declare module 'monaco-editor/languages/definitions/typescript/typescript' {
  export const conf: import('monaco-editor').languages.LanguageConfiguration
}
