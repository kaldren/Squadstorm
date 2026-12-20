// Runs after electron-builder has laid out the app, before it is signed: puts TypeScript's language server
// in Resources/typescript. It can't ship as an ordinary dependency, because electron-builder leaves out every
// .d.ts file, and the server doesn't start without the ones that describe JavaScript and the DOM.
import { execFileSync } from 'node:child_process'
import { cpSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { Arch } from 'electron-builder'

export default async function packLanguageServer({ arch, electronPlatformName, packager, appOutDir }) {
  const target = `${electronPlatformName}-${Arch[arch]}`
  const fromTypescript = createRequire(createRequire(import.meta.url).resolve('typescript/package.json'))
  const source = dirname(fromTypescript.resolve(`@typescript/typescript-${target}/package.json`))
  const to = join(packager.getResourcesDir(appOutDir), 'typescript')
  cpSync(source, to, { recursive: true, dereference: true })
  // Better no app than one whose editor silently knows nothing.
  if (target === `${process.platform}-${process.arch}`) {
    console.log(`  • language server  ${execFileSync(join(to, 'lib', 'tsc'), ['--version'], { encoding: 'utf8' }).trim()}`)
  }
}
