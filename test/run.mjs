/**
 * Run the suite one layer at a time. A layer stops the run when one of its
 * files fails, so a unit failure is not buried under a system log.
 *
 * Unit: one function, values in, values out.
 * Module: one module's interface. Neighbours are fakes, or the one module it
 * is defined to call.
 * System: the plugin composed — fake Host, then the real runtime when present.
 * Release: the package, the docs, and the market index. Not a product layer.
 */
import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'

/** @type {readonly [string, readonly string[]][]} */
const LAYERS = [
  ['unit', [
    'test/assistant-tools.mjs',
    'test/desk.mjs',
    'test/file-delete.mjs',
    'test/service-plan.mjs',
    'test/projection.mjs',
    'test/submission-unknown.mjs',
    'test/overrides.mjs',
  ]],
  ['module', [
    'test/commands.mjs',
    'test/connection.mjs',
    'test/session-store.mjs',
    'test/storage.mjs',
    'test/run-tracker.mjs',
    'test/service-controller.mjs',
    'test/client-ops.mjs',
    'test/dock-hooks.mjs',
    'test/css.mjs',
    'test/client-bundle.mjs',
    'test/dependencies.mjs',
    'test/civitai.mjs',
    'test/outputs.mjs',
  ]],
  ['system', [
    'test/host-smoke.mjs',
    'scripts/contract-if-present.mjs',
  ]],
  ['release', [
    'test/packaging.mjs',
    'test/invariants.mjs',
    'test/readme-tools.mjs',
    'test/readme-images.mjs',
    'test/changelog-release.mjs',
    'test/commit-message.mjs',
    'test/repo-hygiene.mjs',
    'test/market-index.mjs',
  ]],
]

// Check the actual schedule before running it, including the invariant test itself.
const helpers = new Set(['run.mjs', 'dsh-contract.mjs', 'mock-comfyui.mjs', 'userdata.mjs'])
const scheduled = new Set(LAYERS.flatMap(([, files]) => files))
for (const name of readdirSync(new URL('.', import.meta.url))) {
  if (name.endsWith('.mjs') && !helpers.has(name) && !scheduled.has(`test/${name}`)) {
    throw new Error(`Add test/${name} to LAYERS in test/run.mjs`)
  }
}

// Keep new feature tests on the schedule. Shared helpers can load indirectly.
for (const [dir, entry] of [
  ['client', 'client-ops.mjs'],
  ['host', 'host-smoke.mjs'],
]) {
  const source = readFileSync(new URL(entry, import.meta.url), 'utf8')
  const imports = new Set([...source.matchAll(/\b(?:from|import)\s*\(?\s*['"](\.\/[^'"]+)['"]/gu)].map(match => match[1]))
  for (const name of readdirSync(new URL(`./${dir}/`, import.meta.url))) {
    if (name === 'harness.mjs' || /(?:^|-)fixtures\.mjs$/u.test(name)) continue
    if (name.endsWith('.mjs') && !imports.has(`./${dir}/${name}`)) {
      throw new Error(`Import test/${dir}/${name} in test/${entry}`)
    }
  }
}

for (const [name, files] of LAYERS) {
  console.log(`\n── ${name} ${'─'.repeat(Math.max(0, 60 - name.length))}`)
  for (const file of files) {
    const result = spawnSync(process.execPath, [file], { stdio: 'inherit' })
    if (result.status !== 0) {
      console.error(`\n${name} failed: ${file}`)
      process.exit(result.status === null ? 1 : result.status)
    }
  }
}

console.log('\nall layers passed')
