/**
 * Check that the package ships, and type-checks, everything it imports.
 *
 * `npm publish` ships only `package.json`'s `files`, and `npm run typecheck`
 * only checks `tsconfig.json`'s `include` (both may use globs). A module
 * missing from either breaks the consumer or hides itself from the checker
 * while the whole suite stays green. Both lists are kept by hand, so this
 * checks them against the imports the entry points reach.
 *
 * The plugin page uses the package README unless a locale file names a detail
 * document. When `meta.detail` is present, its document and local images must
 * ship too; a missing target fails the page instead of falling back.
 *
 * Part of `npm test`.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, posix, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const failures = []

/** @param {string} message - what is wrong with the package. */
function fail(message) {
  failures.push(message)
}

const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
const tsconfig = JSON.parse(readFileSync(join(ROOT, 'tsconfig.json'), 'utf8'))

// The package and the Host source list use a wildcard in the last segment.
// The other tsconfig globs cover development files outside the package.
/** @param {string} entry */
function expandEntry(entry) {
  const slash = entry.lastIndexOf('/')
  const dir = slash < 0 ? '.' : entry.slice(0, slash)
  const segment = entry.slice(slash + 1)
  if (!segment.includes('*')) return [entry]
  const [prefix, suffix] = segment.split('*')
  if (!existsSync(join(ROOT, dir))) return []
  const names = readdirSync(join(ROOT, dir)).filter(name => name.startsWith(prefix) && name.endsWith(suffix))
  return names.map(name => `${dir}/${name}`.replace(/^\.\//u, ''))
}

const included = new Set(tsconfig.include.flatMap(expandEntry))
const shipped = new Set(pkg.files.flatMap(entry => {
  const files = expandEntry(entry)
  if (!files.length) fail(`"files" lists ${entry}, which matches nothing`)
  return files
}))

// Entry points: the Host half plus every JavaScript target `exports` names.
// `client.js` is served as-is to the browser and imports nothing, but it is
// checked here because a published tarball needs it.
const entries = [...new Set([
  'index.js',
  ...Object.values(pkg.exports ?? {})
    .filter(target => typeof target === 'string' && target.endsWith('.js'))
    .map(target => target.replace(/^\.\//u, '')),
])]

/**
 * @param {string} file - repo-relative path.
 * @returns {string[]} its relative import targets, repo-relative.
 */
function importsOf(file) {
  const text = readFileSync(join(ROOT, file), 'utf8')
  const found = []
  for (const match of text.matchAll(/\b(?:from|import)\s*\(?\s*['"](\.[^'"]+)['"]/gu)) {
    // Package entries are forward-slash paths on every platform.
    found.push(relative(ROOT, resolve(ROOT, dirname(file), match[1])).replaceAll('\\', '/'))
  }
  return found
}

for (const entry of entries) {
  if (!shipped.has(entry)) fail(`${entry} is an entry point, but "files" does not ship it`)
}

// Check imports of every shipped module, including indirect dependencies.
for (const file of shipped) {
  if (!existsSync(join(ROOT, file))) {
    fail(`"files" lists ${file}, which does not exist`)
    continue
  }
  if (!file.endsWith('.js')) continue
  // The generated client is checked against a fresh build in client-bundle.mjs.
  if (file !== 'client.js' && !included.has(file)) fail(`${file} ships but tsconfig include does not check it`)
  for (const target of importsOf(file)) {
    if (!shipped.has(target)) fail(`${file} imports ${target}, which "files" does not ship`)
  }
}

// A locale can optionally point `meta.detail` at a packaged Markdown document
// instead of the README. Any such target and its local images must ship.
const locales = existsSync(join(ROOT, 'locale'))
  ? readdirSync(join(ROOT, 'locale')).filter(name => name.endsWith('.json')).sort()
  : []
// Check the files npm actually includes, even when ignore rules change.
const [pack] = JSON.parse(execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
  cwd: ROOT, encoding: 'utf8', shell: process.platform === 'win32',
}))
const packed = new Set(pack.files.map(file => file.path))
for (const name of ['en.json', 'zh.json']) {
  if (!packed.has(`locale/${name}`)) fail(`locale/${name} does not ship`)
}
for (const name of locales) {
  const path = join('locale', name)
  let meta
  try {
    meta = JSON.parse(readFileSync(join(ROOT, path), 'utf8'))?.meta
  } catch (error) {
    fail(`${path}: ${error.message}`)
    continue
  }
  for (const field of ['title', 'description']) {
    const value = meta?.[field]
    if (typeof value !== 'string' || value.trim() === '') fail(`${path}: meta.${field} is not a non-empty string`)
  }
  const detail = typeof meta?.detail === 'string' ? meta.detail : null
  if (detail === null) continue
  if (!packed.has(detail)) {
    fail(`${path}: meta.detail names ${detail}, which does not ship`)
    continue
  }
  const markdown = readFileSync(join(ROOT, detail), 'utf8').trim()
  for (const [, alt, target] of markdown.matchAll(/!\[([^\]]*)\]\(([^)\s]+)\)/gu)) {
    if (!alt.trim()) fail(`${detail}: image ${target} has empty alternative text`)
    if (/^[a-z][a-z0-9+.-]*:/iu.test(target)) continue
    const local = posix.normalize(posix.join(posix.dirname(detail), target))
    if (local === '..' || local.startsWith('../') || local.startsWith('/')) fail(`${detail}: ${target} escapes the package`)
    else if (!packed.has(local)) fail(`${detail}: ${target} does not ship`)
  }
}

if (failures.length > 0) {
  for (const message of failures) console.error(`packaging: ${message}`)
  process.exit(1)
}
console.log('packaging test passed')
