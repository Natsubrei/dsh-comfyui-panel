#!/usr/bin/env node
/**
 * Syntax-check every JavaScript module in the repository, without keeping a
 * hand-written `node --check file && ...` list in `package.json` that a new
 * script or test file could silently be left out of.
 *
 * Run directly or via `npm run check`. Exports `syntaxTargets()` so tests can
 * verify coverage against the same discovery rule.
 */
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..')

/** @param {string} dir - absolute directory. @param {string[]} out - accumulator. */
function walkJs(dir, out) {
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walkJs(full, out)
    else if (entry.isFile() && (entry.name.endsWith('.js') || entry.name.endsWith('.mjs'))) out.push(full)
  }
  return out
}

/**
 * Repo-relative `.js` / `.mjs` paths that must pass `node --check`, including
 * the built `client.js` bundle, `client/`, `server/`, `test/`, and `scripts/`.
 * Hidden directories (like `.worktrees/`) and `node_modules` are skipped.
 * @returns {string[]}
 */
export function syntaxTargets() {
  const out = []
  for (const name of readdirSync(ROOT, { withFileTypes: true })) {
    if (name.isFile() && name.name.endsWith('.js')) out.push(join(ROOT, name.name))
  }
  for (const dir of ['client', 'scripts', 'server', 'test']) walkJs(join(ROOT, dir), out)
  // Report paths the way the repository writes them, so the coverage check in
  // test/invariants.mjs and the `node --check` arguments agree on Windows too.
  return [...new Set(out.map(file => relative(ROOT, file).replaceAll('\\', '/')))].sort()
}

function main() {
  const targets = syntaxTargets()
  const failures = []
  for (const file of targets) {
    const result = spawnSync(process.execPath, ['--check', file], { cwd: ROOT, encoding: 'utf8' })
    if (result.status !== 0) failures.push(`${file}:\n${result.stderr || result.stdout}`)
  }
  if (failures.length > 0) {
    console.error(failures.join('\n'))
    process.exitCode = 1
    return
  }
  console.log(`syntax check passed (${String(targets.length)} files)`)
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) main()
