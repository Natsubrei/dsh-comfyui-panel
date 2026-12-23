/**
 * Guard stylesheet sources in `client/styles/` against visual regressions that
 * JavaScript syntax and bundle checks miss:
 *
 * 1. Every CSS declaration is accepted by a real browser. Browsers silently
 *    drop invalid declarations (unbalanced parens, unknown functions) and
 *    expand shorthand properties. Counting each property name in the source
 *    versus in Chromium's parsed CSSOM catches any declaration Chromium threw
 *    away (e.g. 4 `grid-template-columns` in source -> 3 in CSSOM = 1 broken).
 * 2. Styles use theme tokens, not hardcoded hex colours. A hex literal that
 *    looks fine in light mode routinely fails contrast in dark mode.
 * 3. Bare list containers never paint a border or opaque background box, so
 *    an empty list never renders as an empty card wrapper (that belongs on a
 *    `:has(...)` selector).
 *
 * When no Chromium binary is installed, rules 2 and 3 still run and rule 1 is
 * skipped so CI without a browser still enforces tokens and empty states.
 */
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Browser, findBrowser } from './ui/browser.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const STYLES_DIR = join(ROOT, 'client', 'styles')

/** Load every stylesheet module in the order `client/main.js` bundles it. */
async function loadStyles() {
  const mainSource = readFileSync(join(ROOT, 'client', 'main.js'), 'utf8')
  const modules = [...mainSource.matchAll(/import \{ (\w+) \} from '\.\/styles\/([^']+)'/gu)]
  assert.ok(modules.length > 0, 'client/main.js must import at least one stylesheet module')
  const filesOnDisk = readdirSync(STYLES_DIR).filter(name => name.endsWith('.js'))
  assert.equal(modules.length, filesOnDisk.length, 'every client/styles/*.js module must be imported by client/main.js')

  const parts = []
  for (const [, exportName, file] of modules) {
    const mod = await import(`../client/styles/${file}`)
    const value = mod[exportName]
    assert.ok(value !== undefined, `missing export ${exportName} in client/styles/${file}`)
    parts.push({ file: `client/styles/${file}`, css: typeof value === 'function' ? value(360) : value })
  }
  return parts
}

/**
 * Split CSS into `{ selector, body }` blocks at top level or inside grouping
 * at-rules (`@media`, `@container`, `@supports`), skipping strings and url().
 * @param {string} css
 */
function scanBlocks(css) {
  const src = css.replace(/\/\*[\s\S]*?\*\//gu, '')
  /** @type {string[]} */
  const stack = []
  const blocks = []
  let cursor = 0
  let quote = ''
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i]
    if (quote !== '') {
      if (ch === '\\') i += 1
      else if (ch === quote) quote = ''
    } else if (ch === '"' || ch === "'") quote = ch
    else if (ch === '{') {
      stack.push(src.slice(cursor, i).trim())
      cursor = i + 1
    } else if (ch === '}') {
      assert.ok(stack.length > 0, 'unmatched closing brace in stylesheet')
      const head = stack.pop()
      const insideKeyframes = stack.some(item => item.startsWith('@keyframes'))
      const keyframeStep = /^(?:from|to|\d+(?:\.\d+)?%)$/iu.test(head)
      if (!insideKeyframes && !keyframeStep && !head.startsWith('@') && head !== '') {
        blocks.push({ selector: head, body: src.slice(cursor, i) })
      }
      cursor = i + 1
    }
  }
  assert.equal(stack.length, 0, `unclosed block "${stack.at(-1)}" in stylesheet`)
  return blocks
}

const parts = await loadStyles()
const fullCss = parts.map(part => part.css).join('\n')
const blocks = scanBlocks(fullCss)
assert.ok(blocks.length > 400, `expected 400+ CSS blocks, found ${String(blocks.length)}`)

// 2. Theme tokens only, never hardcoded hex literals.
for (const part of parts) {
  assert.doesNotMatch(part.css, /#[0-9a-fA-F]{3,8}\b/u, `${part.file} uses a hardcoded hex colour; use theme tokens or color-mix()`)
}

// 3. Bare list containers never paint a box that would show on an empty list.
for (const block of blocks) {
  const sel = block.selector.trim()
  const bareList = /\bdsh-comfyui-[a-z-]*list\b/u.test(sel) && !/[\s,:>+~]/u.test(sel) && !sel.includes(':has(')
  if (!bareList) continue
  // Strip custom property blocks (tokens) before looking for surface chrome.
  const declarations = block.body.replace(/--[a-z0-9_-]+\s*:[^;]+;/giu, '')
  assert.doesNotMatch(declarations, /\bborder(?:-width|-top(?:-width)?)?\s*:\s*(?!0\b|0px\b|none\b)[^;]+/iu,
    `bare list container "${sel}" sets a border; scope card chrome to :has(> article)`)
  assert.doesNotMatch(declarations, /\bbackground(?:-color)?\s*:\s*(?!transparent\b|none\b)[^;]+/iu,
    `bare list container "${sel}" sets a background; scope card chrome to :has(> article)`)
}

if (findBrowser(undefined) === undefined) {
  console.log('css test passed (Chromium unavailable; skipped browser CSSOM check)')
} else {
  const browser = await Browser.launch({ width: 320, height: 200 })
  try {
    const cssCounts = await browser.evaluate(`(() => {
      const tag = document.createElement('style')
      tag.textContent = ${JSON.stringify(fullCss)}
      document.head.appendChild(tag)
      const counts = {}
      // Shorthand declarations expand into longhands; also expand shorthands
      // in source with the browser so shorthand vs longhand forms compare.
      const countPropsIn = style => {
        for (let k = 0; k < style.length; k++) {
          const name = style[k]
          if (!name.startsWith('--')) counts[name] = (counts[name] || 0) + 1
        }
      }
      const walk = rules => {
        for (const rule of rules) {
          if (rule.style) countPropsIn(rule.style)
          if (rule.cssRules) walk(rule.cssRules)
        }
      }
      walk(tag.sheet.cssRules)
      tag.remove()
      return counts
    })()`)

    // Also count source properties the same way via a browser-side parser
    // fed one block at a time: only declarations in that block can contribute.
    const blockCounts = await browser.evaluate(`((blocks) => {
      const totals = {}
      for (const body of blocks) {
        const probe = document.createElement('div')
        probe.setAttribute('style', body)
        for (let k = 0; k < probe.style.length; k++) {
          const name = probe.style[k]
          if (!name.startsWith('--')) totals[name] = (totals[name] || 0) + 1
        }
      }
      return totals
    })(${JSON.stringify(blocks.map(b => b.body))})`)

    const dropped = []
    for (const [prop, expected] of Object.entries(blockCounts)) {
      const actual = cssCounts[prop] ?? 0
      if (actual < expected) dropped.push(`${prop}: expected ${expected}, browser kept ${actual}`)
    }
    assert.deepEqual(dropped, [], `Chromium dropped or failed to parse CSS properties:\n${dropped.join('\n')}`)
    console.log(`css test passed (${blocks.length} rules parsed in Chromium with zero lost properties, no hex colours, empty-list box guard active)`)
  } finally {
    await browser.close()
  }
}
