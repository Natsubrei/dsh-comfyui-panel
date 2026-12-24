/**
 * Keep a Changelog shape, and the rename the release script applies to it.
 *
 * The release script reads `## [Unreleased]` and the compare link under it.
 * A hand-edited heading that the script cannot rename fails here, before a
 * release workflow does.
 *
 * Part of `npm test`.
 */
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  flowNotes, marketIndexCommitMessage, nameUnreleased, preflightNotesFile,
  releaseCommitMessage, releaseNotes, runRelease, sectionBody, shanghaiDate,
} from '../scripts/release.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const CATEGORIES = ['Added', 'Changed', 'Deprecated', 'Removed', 'Fixed', 'Security']

/**
 * @param {string} text - one version section, without the heading.
 * @param {string} label - heading text, for the error.
 */
function assertSection(text, label) {
  /** @type {string | null} */
  let category = null
  /** @type {Map<string, boolean>} */
  const used = new Map()
  for (const line of text.split('\n')) {
    const heading = /^### ([A-Za-z]+)$/u.exec(line)
    if (heading !== null) {
      const name = heading[1]
      if (!CATEGORIES.includes(name)) throw new Error(`${label} has an unknown category "${name}"`)
      if (used.has(name)) throw new Error(`${label} repeats ### ${name}`)
      if (category !== null && used.get(category) !== true) {
        throw new Error(`${label} has an empty ### ${category}`)
      }
      category = name
      used.set(name, false)
      continue
    }
    if (line.startsWith('- ')) {
      if (category === null) throw new Error(`${label} has a bullet outside a category`)
      used.set(category, true)
    }
  }
  if (category !== null && used.get(category) !== true) {
    throw new Error(`${label} has an empty ### ${category}`)
  }
  if (label !== 'Unreleased' && used.size === 0 && text.trim() !== '') {
    throw new Error(`${label} has text but no category`)
  }
}

/**
 * @param {string} changelog - full changelog text.
 */
function assertChangelog(changelog) {
  if (!changelog.includes('https://keepachangelog.com/en/1.1.0/')) {
    throw new Error('CHANGELOG.md does not name Keep a Changelog 1.1.0')
  }
  if (!changelog.includes('https://semver.org/spec/v2.0.0.html')) {
    throw new Error('CHANGELOG.md does not name Semantic Versioning')
  }
  const unreleased = changelog.match(/^## \[Unreleased\]$/gm)
  if (unreleased === null || unreleased.length !== 1) {
    throw new Error('CHANGELOG.md needs exactly one "## [Unreleased]" section')
  }
  const versions = [...changelog.matchAll(/^## \[(\d+\.\d+\.\d+)\] - (\d{4}-\d{2}-\d{2})$/gm)]
  if (versions.length === 0) throw new Error('CHANGELOG.md has no dated version section')
  const link = changelog.match(/^\[Unreleased\]: https:\/\/github\.com\/Natsubrei\/dsh-comfyui-panel\/compare\/v(\d+\.\d+\.\d+)\.\.\.HEAD$/m)
  if (link === null) throw new Error('CHANGELOG.md needs one [Unreleased] compare link')
  if (link[1] !== versions[0][1]) {
    throw new Error(`[Unreleased] compares against v${link[1]}, but the first section is ${versions[0][1]}`)
  }
  const body = changelog.split(/^## /m).slice(1)
  const unreleasedBody = body[0].replace(/^\[Unreleased\]\n/u, '')
  assertSection(unreleasedBody.split(/^\[/m)[0], 'Unreleased')
  for (let index = 0; index < versions.length; index += 1) {
    const version = versions[index][1]
    if (!changelog.includes(`[${version}]: https://github.com/Natsubrei/dsh-comfyui-panel/`)) {
      throw new Error(`CHANGELOG.md does not link [${version}]`)
    }
    const section = body[index + 1]
    if (section === undefined || !section.startsWith(`[${version}] - `)) {
      throw new Error(`version section ${version} is not in order`)
    }
    assertSection(section.replace(/^\[[^\]]+\] - \d{4}-\d{2}-\d{2}\n/u, '').split(/^\[/m)[0], version)
  }
}

const changelog = readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8')
assertChangelog(changelog)

const latest = /^## \[(\d+)\.(\d+)\.(\d+)\] - /mu.exec(changelog)
if (latest === null) throw new Error('CHANGELOG.md has no version to release past')
const next = `${latest[1]}.${latest[2]}.${Number(latest[3]) + 1}`
const previous = /^\[Unreleased\]: https:\/\/github\.com\/Natsubrei\/dsh-comfyui-panel\/compare\/v(\d+\.\d+\.\d+)\.\.\.HEAD$/mu.exec(changelog)
if (previous === null) throw new Error('CHANGELOG.md needs one [Unreleased] compare link')
const named = nameUnreleased(changelog, next, '2026-11-05')
assert.equal(named.match(/^## \[Unreleased\]$/gm)?.length, 1)
assert.match(named, new RegExp(`^## \\[Unreleased\\]\\n\\n## \\[${next}\\] - 2026-11-05$`, 'mu'))
assert.match(named, new RegExp(`^\\[Unreleased\\]: https://github\\.com/Natsubrei/dsh-comfyui-panel/compare/v${next}\\.\\.\\.HEAD$`, 'mu'))
assert.match(named, new RegExp(`^\\[${next}\\]: https://github\\.com/Natsubrei/dsh-comfyui-panel/compare/v${previous[1]}\\.\\.\\.v${next}$`, 'mu'))
assertChangelog(named)
const notes = sectionBody(named, next)
assert.equal(/^## /mu.test(notes), false)
assert.equal(notes.includes(`[${previous[1]}]:`), false)
assert.equal(sectionBody(named, 'Unreleased'), '')

assert.throws(() => nameUnreleased(changelog, `${latest[1]}.${latest[2]}.${latest[3]}`, '2026-11-05'), /already has/)
assert.throws(() => nameUnreleased('## Unreleased\n', '0.9.1', '2026-11-05'), /no "## \[Unreleased\]"/)
assert.throws(() => nameUnreleased('## [Unreleased]\n', '0.9.1', '2026-11-05'), /compare link/)
assert.throws(() => nameUnreleased(changelog, '1.0', '2026-11-05'), /x\.y\.z/)
assert.throws(() => sectionBody(changelog, '9.9.9'), /no "## \[9\.9\.9\]"/)

// A release body renders every source line as a line break, so the column the
// changelog wraps to would break its own bullets. The notes file is unwrapped.
const wrapped = [
  '### Fixed',
  '',
  '- A run that stopped being tracked is reported',
  '  as lost, not as a failure.',
  '',
  '### Added',
  '',
  '- One more.',
  '',
  '| Tool | Does |',
  '| --- | --- |',
  '| `a` | One |',
].join('\n')
const flowed = flowNotes(wrapped)
assert.match(flowed, /^- A run that stopped being tracked is reported as lost, not as a failure\.$/mu)
assert.match(flowed, /^### Fixed\n\n/mu)
assert.match(flowed, /^### Added\n\n- One more\.$/mu)
assert.match(flowed, /^\| Tool \| Does \|$/mu)
assert.equal(flowed.split('\n').some(line => /^\s+\S/u.test(line)), false)

// The release body is a glance, not the section: one bullet per category per
// round, eight at most, and a link to the part of the changelog that holds the
// rest. The anchor is GitHub's own slug for the section heading.
const many = [
  '### Added', '', ...Array.from({ length: 5 }, (_, i) => `- Added ${i}.`),
  '', '### Changed', '', '- Changed 0.', '', '### Fixed', '', ...Array.from({ length: 5 }, (_, i) => `- Fixed ${i}.`),
].join('\n')
const body = releaseNotes(many, '9.9.9', '2026-01-02')
assert.match(body, /^### Highlights\n\n/u)
assert.equal(body.split('\n').filter(line => line.startsWith('- ')).length, 8)
assert.match(body, /^- Added 0\.$/mu)
assert.match(body, /^- Changed 0\.$/mu)
assert.match(body, /^- Fixed 0\.$/mu)
assert.match(body, /- Added 1\.$/mu)
assert.match(body, /\[CHANGELOG\.md\]\(https:\/\/github\.com\/Natsubrei\/dsh-comfyui-panel\/blob\/main\/CHANGELOG\.md#999---2026-01-02\)$/mu)
assert.equal(releaseNotes('', '9.9.9', '2026-01-02'), '\n')

const carried = [
  '## [Unreleased]',
  '',
  '### Fixed',
  '',
  '- The panel keeps the graph.',
  '',
  '## [0.9.0] - 2026-11-04',
  '',
  '### Added',
  '',
  '- Old.',
  '',
  '[Unreleased]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/v0.9.0...HEAD',
  '[0.9.0]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/v0.8.1...v0.9.0',
  '',
].join('\n')
const moved = nameUnreleased(carried, '0.9.1', '2026-11-05')
assert.equal(sectionBody(moved, '0.9.1'), '### Fixed\n\n- The panel keeps the graph.')
assert.equal(sectionBody(moved, '0.9.0'), '### Added\n\n- Old.')

assert.equal(shanghaiDate(new Date('2026-11-04T15:30:00Z')), '2026-11-04')
assert.equal(shanghaiDate(new Date('2026-11-04T16:30:00Z')), '2026-11-05')

// runRelease against a throwaway root and an in-memory fake git, so a failing
// step can be tested without ever touching this repository.
function makeReleaseSandbox() {
  const root = mkdtempSync(join(tmpdir(), 'dsh-release-test-'))
  const origPkg = `${JSON.stringify({ name: 'x', version: '0.20.0' }, null, 2)}\n`
  const origLock = `${JSON.stringify({ name: 'x', version: '0.20.0', lockfileVersion: 3, packages: { '': { name: 'x', version: '0.20.0' } } }, null, 2)}\n`
  const origChangelog = [
    '## [Unreleased]',
    '',
    '### Fixed',
    '',
    '- Fix the thing.',
    '',
    '## [0.20.0] - 2026-12-01',
    '',
    '### Fixed',
    '',
    '- Old fix.',
    '',
    '[Unreleased]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/v0.20.0...HEAD',
    '[0.20.0]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/v0.19.0...v0.20.0',
    '',
  ].join('\n')
  const origMarketIndex = '{"plugins":[]}\n'
  writeFileSync(join(root, 'package.json'), origPkg)
  writeFileSync(join(root, 'package-lock.json'), origLock)
  writeFileSync(join(root, 'CHANGELOG.md'), origChangelog)
  mkdirSync(join(root, 'market'))
  writeFileSync(join(root, 'market', 'index.json'), origMarketIndex)

  /** @type {{ head: string, commits: number, tags: Set<string>, tagTargets: Map<string, string>, commands: string[][], failOn: ((program: string, argv: string[]) => Error | null) | null }} */
  const state = { head: 'start-sha', commits: 0, tags: new Set(), tagTargets: new Map(), commands: [], failOn: null }
  const output = (program, argv) => {
    state.commands.push([program, ...argv])
    if (program !== 'git') throw new Error(`unexpected output command: ${program} ${argv.join(' ')}`)
    if (argv[0] === 'rev-parse' && argv[1] === '--abbrev-ref') return 'main'
    if (argv[0] === 'status' && argv[1] === '--porcelain') return ''
    if (argv[0] === 'tag' && argv[1] === '-l') return state.tags.has(argv[2]) ? argv[2] : ''
    if (argv[0] === 'rev-parse' && argv[1] === 'HEAD') return state.head
    throw new Error(`unexpected output git args: ${argv.join(' ')}`)
  }
  const run = (program, argv) => {
    state.commands.push([program, ...argv])
    const failure = state.failOn?.(program, argv)
    if (failure != null) throw failure
    if (program === 'git') {
      if (argv[0] === 'add') return
      if (argv[0] === 'commit') { state.commits += 1; state.head = `commit-${state.commits}`; return }
      if (argv[0] === 'tag' && argv[1] === '-d') { state.tags.delete(argv[2]); state.tagTargets.delete(argv[2]); return }
      if (argv[0] === 'tag') { state.tags.add(argv[1]); state.tagTargets.set(argv[1], state.head); return }
      if (argv[0] === 'reset' && argv[1] === '--hard') { state.head = argv[2]; return }
    }
    if (program === 'node' && argv[0] === 'scripts/market-index.mjs') {
      writeFileSync(join(root, 'market', 'index.json'), '{"plugins":["0.21.0"]}\n')
      return
    }
    if (program === 'node' && argv[0] === 'test/market-index.mjs') return
    throw new Error(`unexpected run command: ${program} ${argv.join(' ')}`)
  }

  const gitActions = () => state.commands.filter(([program, sub, third]) => (
    program === 'git' && (sub === 'commit' || sub === 'reset' || (sub === 'tag' && third !== '-l'))
  ))
  const assertCleanDisk = () => {
    assert.equal(readFileSync(join(root, 'package.json'), 'utf8'), origPkg)
    assert.equal(readFileSync(join(root, 'package-lock.json'), 'utf8'), origLock)
    assert.equal(readFileSync(join(root, 'CHANGELOG.md'), 'utf8'), origChangelog)
    assert.equal(readFileSync(join(root, 'market', 'index.json'), 'utf8'), origMarketIndex)
    assert.equal(readdirSync(root).some(name => name.includes('.tmp')), false, 'no temporary files left in root')
  }
  return { root, state, deps: { root, run, output }, origChangelog, gitActions, assertCleanDisk }
}

// Case A: notes preflight failures happen before any mutation.
for (const notesFile of ['no-such-dir/notes.md', 'market']) {
  const box = makeReleaseSandbox()
  try {
    assert.throws(() => runRelease({ version: '0.21.0', notesFile, date: '2026-12-24' }, box.deps))
    assert.deepEqual(box.gitActions(), [], `no git mutation for ${notesFile}`)
    box.assertCleanDisk()
  } finally {
    rmSync(box.root, { recursive: true, force: true })
  }
}
// Windows ignores directory write bits and root bypasses them, so only check the
// 0o555 probe where POSIX permissions actually prevent a non-root write.
if (process.platform !== 'win32' && process.getuid?.() !== 0) {
  const box = makeReleaseSandbox()
  try {
    const locked = join(box.root, 'locked')
    mkdirSync(locked)
    chmodSync(locked, 0o555)
    try {
      assert.throws(() => preflightNotesFile(box.root, 'locked/notes.md'), /not writable/)
      assert.deepEqual(readdirSync(locked), [], 'write probe cleaned up')
    } finally {
      chmodSync(locked, 0o755)
    }
  } finally {
    rmSync(box.root, { recursive: true, force: true })
  }
}

// Case B1: market-index validation fails after the release commit; full rollback and clean rerun.
{
  const box = makeReleaseSandbox()
  try {
    const boom = new Error('market index failed')
    box.state.failOn = (program, argv) => (program === 'node' && argv[0] === 'test/market-index.mjs' ? boom : null)
    let caught = null
    try {
      runRelease({ version: '0.21.0', notesFile: 'notes.md', date: '2026-12-24' }, box.deps)
    } catch (error) {
      caught = error
    }
    assert.equal(caught, boom, 'original error rethrown unchanged')
    assert.equal(box.state.head, 'start-sha')
    assert.equal(box.state.tags.size, 0)
    assert.ok(box.state.commands.some(c => c[0] === 'git' && c[1] === 'reset' && c[2] === '--hard' && c[3] === 'start-sha'))
    assert.equal(existsSync(join(box.root, 'notes.md')), false)
    box.assertCleanDisk()

    // Clean rerun on the same root after fixing the fault.
    box.state.failOn = null
    box.state.commands = []
    runRelease({ version: '0.21.0', notesFile: 'notes.md', date: '2026-12-24' }, box.deps)
    assert.equal(JSON.parse(readFileSync(join(box.root, 'package.json'), 'utf8')).version, '0.21.0')
    assert.equal(box.state.tags.has('v0.21.0'), true)
    assert.ok(readFileSync(join(box.root, 'notes.md'), 'utf8').includes('Fix the thing.'))
  } finally {
    rmSync(box.root, { recursive: true, force: true })
  }
}

// Case B2: `git tag` itself fails after both commits; both commits roll back.
{
  const box = makeReleaseSandbox()
  try {
    box.state.failOn = (program, argv) => (program === 'git' && argv[0] === 'tag' && argv[1] === 'v0.21.0' ? new Error('tag failed') : null)
    assert.throws(() => runRelease({ version: '0.21.0', notesFile: 'notes.md', date: '2026-12-24' }, box.deps), /tag failed/)
    assert.equal(box.state.head, 'start-sha')
    assert.equal(box.state.tags.size, 0)
    assert.equal(existsSync(join(box.root, 'notes.md')), false)
    box.assertCleanDisk()
  } finally {
    rmSync(box.root, { recursive: true, force: true })
  }
}

// Case B3: `git tag` succeeded but publishing the notes fails; tag deleted, commits and files rolled back.
{
  const box = makeReleaseSandbox()
  try {
    const deps = { ...box.deps, renameSync() { throw new Error('rename failed') } }
    assert.throws(() => runRelease({ version: '0.21.0', notesFile: 'notes.md', date: '2026-12-24' }, deps), /rename failed/)
    assert.equal(box.state.head, 'start-sha')
    assert.equal(box.state.tags.size, 0)
    assert.ok(box.state.commands.some(c => c[0] === 'git' && c[1] === 'tag' && c[2] === '-d' && c[3] === 'v0.21.0'))
    assert.equal(existsSync(join(box.root, 'notes.md')), false)
    box.assertCleanDisk()
  } finally {
    rmSync(box.root, { recursive: true, force: true })
  }
}

// Case C: the happy path writes both commits, tags the index commit, and publishes the notes.
{
  const box = makeReleaseSandbox()
  try {
    mkdirSync(join(box.root, 'out'))
    runRelease({ version: '0.21.0', notesFile: 'out/release-notes.md', date: '2026-12-24' }, box.deps)
    const subjects = box.state.commands.filter(c => c[0] === 'git' && c[1] === 'commit').map(c => c[4])
    assert.deepEqual(subjects, [releaseCommitMessage('0.21.0'), marketIndexCommitMessage('0.21.0')])
    assert.equal(box.state.tags.has('v0.21.0'), true)
    assert.equal(box.state.tagTargets.get('v0.21.0'), 'commit-2')
    assert.equal(JSON.parse(readFileSync(join(box.root, 'package.json'), 'utf8')).version, '0.21.0')
    const lock = JSON.parse(readFileSync(join(box.root, 'package-lock.json'), 'utf8'))
    assert.equal(lock.version, '0.21.0')
    assert.equal(lock.packages[''].version, '0.21.0')
    const expectedNotes = releaseNotes(sectionBody(nameUnreleased(box.origChangelog, '0.21.0', '2026-12-24'), '0.21.0'), '0.21.0', '2026-12-24')
    assert.equal(readFileSync(join(box.root, 'out', 'release-notes.md'), 'utf8'), expectedNotes)
    assert.equal(readdirSync(join(box.root, 'out')).length, 1)
  } finally {
    rmSync(box.root, { recursive: true, force: true })
  }
}

// Case D: --dry-run reports the plan and touches nothing.
{
  const box = makeReleaseSandbox()
  try {
    const logs = []
    const originalLog = console.log
    console.log = (...args) => { logs.push(args.join(' ')) }
    try {
      runRelease({ version: '0.21.0', dryRun: true, notesFile: 'notes.md', date: '2026-12-24' }, box.deps)
    } finally {
      console.log = originalLog
    }
    assert.match(logs.join('\n'), /dry run: would release 0\.20\.0 -> 0\.21\.0 from main, tag v0\.21\.0, changelog date 2026-12-24/)
    assert.deepEqual(box.gitActions(), [])
    box.assertCleanDisk()
    assert.equal(existsSync(join(box.root, 'notes.md')), false)
    assert.equal(statSync(box.root).isDirectory(), true)
  } finally {
    rmSync(box.root, { recursive: true, force: true })
  }
}

console.log('changelog release test passed')
