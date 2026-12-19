// Monaco creates its services when one is first used, and takes replacements only then. monaco.ts imports
// this at the right moment.
import { StandaloneServices } from 'monaco-editor/editor/standalone/browser/standaloneServices'

interface Uri {
  path: string
}

let displayPath = (path: string) => path

/** Sets how files are named in peek views, which would otherwise show absolute paths. */
export const setDisplayPath = (name: (path: string) => string) => void (displayPath = name)

StandaloneServices.initialize({
  labelService: {
    getUriLabel: (uri: Uri) => displayPath(uri.path),
    getUriBasenameLabel: (uri: Uri) => uri.path.split('/').pop() ?? uri.path
  }
})
