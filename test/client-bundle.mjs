/**
 * The served client.js must match a fresh bundle of client/main.js.
 * Part of npm test when esbuild is installed.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const esbuildPkg = join(ROOT, 'node_modules', 'esbuild')
if (!existsSync(esbuildPkg)) {
  console.log('client-bundle: esbuild not installed; skip')
  process.exit(0)
}

/** Compare bundle text with LF, even when the checkout used CRLF. */
function bundleDigest(buffer) {
  const text = buffer.toString('utf8').replace(/\r\n/g, '\n')
  return createHash('sha256').update(text).digest('hex')
}

const beforeHash = bundleDigest(readFileSync(join(ROOT, 'client.js')))
const run = spawnSync(process.execPath, [join(ROOT, 'scripts', 'build-client.mjs')], {
  cwd: ROOT,
  encoding: 'utf8',
})
if (run.status !== 0) {
  console.error(run.stdout)
  console.error(run.stderr)
  process.exit(run.status ?? 1)
}
const afterHash = bundleDigest(readFileSync(join(ROOT, 'client.js')))
assert.equal(afterHash, beforeHash, 'client.js is stale; run node scripts/build-client.mjs and commit it')
console.log('client-bundle: client.js matches client/ sources')
