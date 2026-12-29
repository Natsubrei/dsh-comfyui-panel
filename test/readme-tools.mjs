/**
 * Check that both languages document every model tool the Host registers.
 *
 * A README may mention only part of the tool set, so coverage is checked over
 * README.md plus docs/tools.md (and the English pair) rather than against the
 * homepage alone. docs/tools.md and docs/tools_en.md hold the complete table,
 * one row per registered tool. No backticked `comfyui_…` name in those four
 * files may refer to a tool the Host modules do not register.
 *
 * Part of `npm test`.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
/** Host modules that define `name: 'comfyui_…'` tool registrations. */
const HOST_TOOL_SOURCES = ['index.js', 'server/execution.js', 'server/workflow-tools.js', 'server/media-tools.js']
/** Each language's documents that together have to cover every tool. */
const LANGUAGE_DOCS = [
  ['Chinese', ['README.md', 'docs/tools.md']],
  ['English', ['README_en.md', 'docs/tools_en.md']],
]
const TABLE_DOCS = ['docs/tools.md', 'docs/tools_en.md']
const TOOL_NAME = /\bname:\s*'(comfyui_[a-z0-9_]+)'/gu
const MENTIONED_TOOL = /`(comfyui_[a-z0-9_]+)`/gu

/**
 * Every name captured by a pattern's first group.
 * @param {string} text - file contents.
 * @param {RegExp} pattern - global pattern with the name in group 1.
 * @returns {Set<string>} the names found.
 */
function namesIn(text, pattern) {
  return new Set([...text.matchAll(pattern)].map(match => match[1]))
}

/**
 * Tool names that appear in Markdown table rows.
 * @param {string} text - file contents.
 * @returns {Set<string>} tool names found in table rows.
 */
function tableNamesIn(text) {
  const rows = text.split('\n').filter(line => line.trimStart().startsWith('|'))
  return namesIn(rows.join('\n'), MENTIONED_TOOL)
}

const registered = namesIn(
  HOST_TOOL_SOURCES.map(file => readFileSync(join(ROOT, file), 'utf8')).join('\n'),
  TOOL_NAME,
)

for (const [language, files] of LANGUAGE_DOCS) {
  const documented = new Set()
  for (const file of files) {
    const mentioned = namesIn(readFileSync(join(ROOT, file), 'utf8'), MENTIONED_TOOL)
    for (const name of mentioned) {
      assert(registered.has(name), `${file} mentions ${name}, which the Host modules do not register`)
      documented.add(name)
    }
  }
  const missing = [...registered].filter(name => !documented.has(name)).sort()
  assert.deepEqual(missing, [], `${language} README and tools docs must mention every registered tool`)
}

for (const file of TABLE_DOCS) {
  const rows = tableNamesIn(readFileSync(join(ROOT, file), 'utf8'))
  const missing = [...registered].filter(name => !rows.has(name)).sort()
  assert.deepEqual(missing, [], `${file} tool table must list every registered tool`)
}

console.log('readme tools test passed')
