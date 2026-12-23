/**
 * Bundle client/main.js into the self-contained client.js DSH serves.
 *
 * React and other DSH injects stay as require() calls inside the ModuleLoader
 * factory — they are not resolved or bundled here.
 */
import * as esbuild from 'esbuild'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const entry = join(ROOT, 'client', 'main.js')
const outfile = join(ROOT, 'client.js')

const result = await esbuild.build({
  entryPoints: [entry],
  bundle: true,
  outfile,
  format: 'iife',
  platform: 'browser',
  target: ['es2022'],
  logLevel: 'info',
  // Keep the ModuleLoader registration as the side effect; no export needed.
  write: true,
  legalComments: 'inline',
})

if (result.errors.length > 0) {
  console.error(result.errors)
  process.exit(1)
}

let bundled = readFileSync(outfile, 'utf8')
// Git may check text files out with CRLF on Windows. The served bundle is
// always LF, so a rebuild stays comparable with the committed client.js.
bundled = bundled.replace(/\r\n/g, '\n')
// JSDoc desk types are authored relative to each client module (../server/desk.js
// from client/main.js, ../../server/desk.js from client/assistant/*); the served
// file lives at the package root, so rewrite those paths to the one packaging
// validates.
bundled = bundled.replaceAll(/import\((['"])(?:\.\.\/)+server\/desk\.js\1\)/g, "import('./server/desk.js')")
writeFileSync(outfile, '// @ts-nocheck\n' + bundled)
const built = readFileSync(outfile)
const digest = createHash('sha256').update(built).digest('hex').slice(0, 16)
writeFileSync(join(ROOT, 'client', '.bundle-id'), digest + '\n')
console.log('bundled client.js', built.length, 'bytes', 'id', digest)
