#!/usr/bin/env node
/**
 * Check commit messages against Conventional Commits 1.0.0.
 *
 * New commits use `<type>[optional scope][!]: <description>` with one of the
 * types below. Git writes a few subjects itself, and those pass as they are:
 * merge commits (`Merge pull request ...`, `Merge branch ...`, `Merge
 * remote-tracking branch ...`, and the `Merge <sha> into <sha>` commit that
 * GitHub checks out for a pull request), `git revert` subjects (`Revert
 * "..."`), and the temporary `fixup!` / `squash!` / `amend!` subjects that an
 * autosquash rebase folds away.
 *
 * Existing history is prose and is not rewritten, so nothing here scans the
 * whole log. The commit-msg hook checks the message being committed, and CI
 * checks only the commits a pull request introduces.
 *
 * Usage:
 *   node scripts/commit-message.mjs --file .git/COMMIT_EDITMSG   (commit-msg hook)
 *   node scripts/commit-message.mjs --range <base>..<head>       (pull request CI)
 *   node scripts/commit-message.mjs --message "feat: add x"
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/** Types accepted before the optional scope. */
export const TYPES = ['feat', 'fix', 'docs', 'style', 'refactor', 'perf', 'test', 'build', 'ci', 'chore', 'revert']

const CONVENTIONAL = new RegExp(`^(${TYPES.join('|')})(?:\\(([^()\\s][^()]*)\\))?(!)?: (\\S.*)$`, 'u')

/** Subjects git or GitHub generate for merges, reverts, and autosquash. */
const GENERATED = [
  /^Merge pull request #\d+(?: |$)/u,
  /^Merge (?:remote-tracking )?branch(?:es)? \S/u,
  /^Merge [0-9a-f]{7,64} into [0-9a-f]{7,64}$/u,
  /^Revert ".+"$/u,
  /^(?:fixup|squash|amend)! \S/u,
]

/**
 * The subject of a commit message: its first non-empty line, ignoring the
 * comment lines and the verbose diff that git may leave in the message file.
 * @param {string} message - the full commit message.
 * @returns {string} the subject, trimmed.
 */
export function subjectOf(message) {
  const lines = message.replace(/^\uFEFF/u, '').split(/\r?\n/u)
  for (const line of lines) {
    if (/^# -{2,} >8 -{2,}$/u.test(line.trim())) break
    if (line.startsWith('#')) continue
    if (line.trim() === '') continue
    return line.trim()
  }
  return ''
}

/**
 * Check one commit message.
 * @param {string} message - the full commit message.
 * @returns {{ok: true, subject: string} | {ok: false, subject: string, reason: string}} the result.
 */
export function checkCommitMessage(message) {
  const subject = subjectOf(message)
  if (subject === '') return { ok: false, subject, reason: 'the commit message is empty' }
  if (GENERATED.some(pattern => pattern.test(subject))) return { ok: true, subject }
  const match = CONVENTIONAL.exec(subject)
  if (match === null) {
    const type = /^([A-Za-z]+)(?:\([^)]*\))?!?:/u.exec(subject)?.[1]
    if (type !== undefined && !TYPES.includes(type)) {
      return { ok: false, subject, reason: `"${type}" is not an allowed type` }
    }
    if (/^[a-z]+(?:\([^)]*\))?!?:\S/u.test(subject)) {
      return { ok: false, subject, reason: 'the colon must be followed by a space and a description' }
    }
    if (/^[a-z]+(?:\([^)]*\))?!?: *$/u.test(subject)) {
      return { ok: false, subject, reason: 'the description is empty' }
    }
    return { ok: false, subject, reason: 'the subject is not "<type>[optional scope][!]: <description>"' }
  }
  return { ok: true, subject }
}

/** The format reminder printed with every rejection. */
const HELP = [
  'Commit messages follow Conventional Commits 1.0.0:',
  '  <type>[optional scope][!]: <description>',
  `  types: ${TYPES.join(', ')}`,
  '  examples: feat(graph): add node search    fix: keep the default read stable    docs!: rename a tool',
  'Merge commits, git revert subjects, and fixup!/squash!/amend! subjects are accepted.',
  'See CONTRIBUTING.md. Rewrite the message with: git commit --amend (or git rebase -i).',
].join('\n')

/**
 * @param {string[]} args - git arguments.
 * @returns {string} stdout.
 */
function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

/**
 * Check every commit in a revision range.
 * @param {string} range - a git revision range, such as `<base>..<head>`.
 * @returns {number} exit code.
 */
function checkRange(range) {
  const commits = git(['rev-list', range]).split('\n').filter(commit => commit !== '')
  /** @type {string[]} */
  const failures = []
  for (const commit of commits) {
    const result = checkCommitMessage(git(['log', '-1', '--format=%B', commit]))
    if (!result.ok) failures.push(`  ${commit.slice(0, 8)} ${result.subject}${'reason' in result ? `  (${result.reason})` : ''}`)
  }
  if (failures.length === 0) {
    console.log(`commit messages: ${String(commits.length)} commit(s) in ${range} follow Conventional Commits`)
    return 0
  }
  console.error(`commit messages: ${String(failures.length)} commit(s) in ${range} do not follow Conventional Commits:`)
  for (const failure of failures) console.error(failure)
  console.error(HELP)
  return 1
}

/**
 * @param {string} message - the full commit message.
 * @returns {number} exit code.
 */
function checkOne(message) {
  const result = checkCommitMessage(message)
  if (result.ok) return 0
  console.error(`commit message rejected: "${result.subject}"${'reason' in result ? ` (${result.reason})` : ''}`)
  console.error(HELP)
  return 1
}

/** @returns {number} exit code. */
function main() {
  const args = process.argv.slice(2)
  const [mode, value] = args
  if (value === undefined) {
    console.error('usage: commit-message.mjs --file <path> | --range <range> | --message <text>')
    return 2
  }
  if (mode === '--file') return checkOne(readFileSync(value, 'utf8'))
  if (mode === '--message') return checkOne(value)
  if (mode === '--range') return checkRange(value)
  console.error(`unknown option "${mode}"`)
  return 2
}

/**
 * True when this file is the process entry point, so a test can import it.
 * @returns {boolean} whether to run the check.
 */
function isDirectRun() {
  const entry = process.argv[1]
  if (entry === undefined) return false
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (isDirectRun()) process.exitCode = main()
