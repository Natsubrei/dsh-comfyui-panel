/**
 * Auto-detect a neighboring checkout for npm test. An explicit DSH_ROOT
 * (checkout or installed CLI) must work. CI also runs npm run contract directly.
 */
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const dsh = resolve(process.env.DSH_ROOT ?? join(root, '..', 'deepseek-harness'))
const built = join(dsh, 'packages', 'core', 'tools', 'lib', 'index.js')

if (process.env.DSH_ROOT === undefined && !existsSync(built)) {
  console.log(`contract skipped: no built DSH checkout at ${dsh}`)
  process.exit(0)
}

const result = spawnSync(process.execPath, [join(root, 'test', 'dsh-contract.mjs')], {
  cwd: root,
  env: { ...process.env, DSH_ROOT: dsh },
  stdio: 'inherit',
})
process.exit(result.status ?? 1)
