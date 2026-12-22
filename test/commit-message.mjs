/**
 * Conventional Commits message check, and the release commits that must pass it.
 *
 * The checker is exercised directly, then through its command line on a
 * message file (as the commit-msg hook calls it) and on a revision range (as
 * pull request CI calls it). The range is built in a temporary repository, so
 * the prose subjects in this repository's history never take part.
 *
 * Part of `npm test`.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { TYPES, checkCommitMessage, subjectOf } from '../scripts/commit-message.mjs'
import { marketIndexCommitMessage, releaseCommitMessage } from '../scripts/release.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const CHECKER = join(ROOT, 'scripts', 'commit-message.mjs')
// A linked worktree's pre-commit hook exports GIT_DIR and GIT_INDEX_FILE.
// Even git init can target the caller's repository if those reach the fixture.
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)))

/** @param {string} message - a message expected to pass. */
function accepts(message) {
  const result = checkCommitMessage(message)
  assert.equal(result.ok, true, `expected acceptance: ${JSON.stringify(message)} ${'reason' in result ? result.reason : ''}`)
}

/**
 * @param {string} message - a message expected to fail.
 * @param {RegExp} [reason] - part of the rejection reason.
 */
function rejects(message, reason) {
  const result = checkCommitMessage(message)
  assert.equal(result.ok, false, `expected rejection: ${JSON.stringify(message)}`)
  if (reason !== undefined && !result.ok) assert.match(result.reason, reason)
}

// Every allowed type, with and without a scope.
assert.deepEqual(TYPES, ['feat', 'fix', 'docs', 'style', 'refactor', 'perf', 'test', 'build', 'ci', 'chore', 'revert'])
for (const type of TYPES) {
  accepts(`${type}: describe the change`)
  accepts(`${type}(scope): describe the change`)
}

// Scopes, breaking changes, bodies, and footers.
accepts('feat(graph): add node search')
accepts('fix(client/ui): keep the panel width')
accepts('chore(release): release 0.17.0')
accepts('feat!: drop the old route')
accepts('feat(api)!: drop the old route')
accepts('fix: keep the default read stable\n\nA longer body explains why.\n\nBREAKING CHANGE: none\n')
rejects('修复：中文描述也可以')

// Prose subjects and malformed headers.
rejects('Add precise graph queries and tighten proxy credential forwarding.', /not "<type>/u)
rejects('Keep default graph reads stable and drop proxy credentials.')
rejects('Release 0.16.0')
rejects('Publish the 0.16.0 market index')
rejects('Feat: capitalize the type', /not an allowed type/u)
rejects('feature: unknown type', /not an allowed type/u)
rejects('wip: unknown type', /not an allowed type/u)
rejects('feat:missing space', /space/u)
rejects('feat:', /description is empty/u)
rejects('feat:   ', /description is empty/u)
rejects('feat(): empty scope')
rejects('feat(unclosed: scope')
rejects('')
rejects('\n\n# only a comment\n')

// Subjects git and GitHub write themselves.
accepts('Merge pull request #6 from Natsubrei/refactor/pr3-query-security')
accepts("Merge branch 'main' into chore/conventional-commits")
accepts("Merge branch 'feature'")
accepts("Merge remote-tracking branch 'origin/main'")
accepts('Merge 3f2a1b0c9d8e7f6a5b4c3d2e1f0a9b8c7d6e5f4a into 1e976b5a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e')
accepts('Revert "fix(graph): keep the default read stable"')
accepts('fixup! feat(graph): add node search')
accepts('squash! feat(graph): add node search')
rejects('Merge the run tracker session ownership')
rejects('Revert the panel width change')

// The message file git hands the commit-msg hook: comments, CRLF, verbose diff.
assert.equal(subjectOf('# comment first\n\nfeat: real subject\n'), 'feat: real subject')
accepts('feat: windows line endings\r\n\r\nbody\r\n')
accepts('feat: verbose commit\n# Please enter the commit message.\n# ------------------------ >8 ------------------------\ndiff --git a/x b/x\n')
rejects('# ------------------------ >8 ------------------------\nAdd prose only in the diff\n')

// Release commits follow the rule too.
accepts(releaseCommitMessage('0.17.0'))
accepts(marketIndexCommitMessage('0.17.0'))
assert.equal(releaseCommitMessage('0.17.0'), 'chore(release): release 0.17.0')
assert.equal(marketIndexCommitMessage('0.17.0'), 'chore(release): publish the 0.17.0 market index')

/**
 * @param {string[]} args - checker arguments.
 * @param {string} [cwd] - working directory.
 * @returns {{status: number | null, output: string}} exit status and combined output.
 */
function cli(args, cwd = ROOT) {
  const result = spawnSync(process.execPath, [CHECKER, ...args], { cwd, env, encoding: 'utf8' })
  return { status: result.status, output: `${result.stdout}${result.stderr}` }
}

const scratch = mkdtempSync(join(tmpdir(), 'dsh-commit-message-'))
try {
  const file = join(scratch, 'COMMIT_EDITMSG')
  writeFileSync(file, 'fix(proxy): drop credentials\n\n# comment\n')
  assert.equal(cli(['--file', file]).status, 0)
  writeFileSync(file, 'Drop proxy credentials\n')
  const rejected = cli(['--file', file])
  assert.equal(rejected.status, 1)
  assert.match(rejected.output, /commit message rejected: "Drop proxy credentials"/u)
  assert.match(rejected.output, /<type>\[optional scope\]\[!\]: <description>/u)
  assert.equal(cli([]).status, 2)

  // A temporary repository: prose history, then a base, then new commits.
  const repo = join(scratch, 'repo')
  const git = (/** @type {string[]} */ args) => {
    const result = spawnSync('git', args, { cwd: repo, env, encoding: 'utf8' })
    assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`)
    return result.stdout.trim()
  }
  const init = spawnSync('git', ['init', '-q', '-b', 'main', repo], { env, encoding: 'utf8' })
  assert.equal(init.status, 0, init.stderr)
  assert.equal(git(['rev-parse', '--git-dir']), '.git')
  git(['config', 'user.name', 'Test'])
  git(['config', 'user.email', 'test@example.invalid'])
  git(['config', 'commit.gpgsign', 'false'])
  const commit = (/** @type {string} */ message) => {
    writeFileSync(join(repo, 'file.txt'), `${message}\n${Math.random()}\n`)
    git(['add', 'file.txt'])
    git(['commit', '-q', '--allow-empty', '-m', message])
  }
  commit('Old prose subject')
  const base = git(['rev-parse', 'HEAD'])
  commit('feat(graph): add node search')
  commit('fix: keep the default read stable')
  git(['checkout', '-q', '-b', 'side'])
  commit('docs: explain the query')
  git(['checkout', '-q', 'main'])
  git(['merge', '-q', '--no-ff', '-m', "Merge branch 'side'", 'side'])
  const clean = cli(['--range', `${base}..HEAD`], repo)
  assert.equal(clean.status, 0, clean.output)
  assert.match(clean.output, /4 commit\(s\)/u)

  commit('Another prose subject')
  const dirty = cli(['--range', `${base}..HEAD`], repo)
  assert.equal(dirty.status, 1)
  assert.match(dirty.output, /Another prose subject/u)
  assert.doesNotMatch(dirty.output, /Old prose subject/u)

  // The whole history fails on the old prose, which is why CI checks a range.
  assert.equal(cli(['--range', 'HEAD'], repo).status, 1)
} finally {
  rmSync(scratch, { recursive: true, force: true })
}

console.log('commit message test passed')
