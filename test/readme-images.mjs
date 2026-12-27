/**
 * Check that each bilingual page shows the screenshots captured for it.
 *
 * Both READMEs open with a share card followed by the main screenshots, including Settings.
 * The guide shows the slash menu and the configuration page also shows Settings.
 *
 * Part of `npm test`.
 */
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const IMAGES = 'assets/readme'
/** A picture narrower than this renders its labels unreadably in the guides. */
const MIN_WIDTH = 600
/**
 * Both languages show the same pictures in reading order.
 */
const SCREENSHOTS = {
  README: ['social-preview.png', 'panel.png', 'explain.png', 'latest-run.png', 'failed.png', 'library.png', 'settings.png'],
  'docs/guide': ['commands.png'],
  'docs/configuration': ['settings.png'],
  'docs/tools': [],
}

/**
 * Local screenshot paths referenced by one Markdown document, relative to the
 * repository root. Remote badges and external images are ignored.
 * @param {string} file - repo-relative Markdown path.
 * @returns {string[]} repo-relative image paths.
 */
function imagesIn(file) {
  const text = readFileSync(join(ROOT, file), 'utf8')
  const paths = []
  for (const [, alt, target] of text.matchAll(/!\[([^\]]*)\]\(([^)\s]+)\)/gu)) {
    assert(alt.trim(), `${file} has an image with empty alt text (${target})`)
    const raw = /^https:\/\/raw\.githubusercontent\.com\/Natsubrei\/dsh-comfyui-panel\/main\/(.+)$/u.exec(target)
    if (raw !== null) paths.push(raw[1])
    else if (!/^[a-z][a-z0-9+.-]*:/iu.test(target)) paths.push(posix.join(posix.dirname(file), target))
  }
  return paths
}

/**
 * Width and height from a PNG's IHDR chunk.
 * @param {string} path - absolute file path.
 * @returns {{width: number, height: number} | null} the size, or null when the file is not a PNG.
 */
function pngSize(path) {
  const bytes = readFileSync(path).subarray(0, 24)
  if (bytes.length < 24 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return null
  if (bytes.subarray(12, 16).toString('ascii') !== 'IHDR') return null
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
}

for (const [base, names] of Object.entries(SCREENSHOTS)) {
  const expected = names.map(name => `${IMAGES}/${name}`)
  for (const file of [`${base}.md`, `${base}_en.md`]) {
    assert.deepEqual(imagesIn(file), expected, `${file} image references`)
  }
}

assert.deepEqual(readdirSync(join(ROOT, 'docs')).filter(name => /\.png$/iu.test(name)), [], 'Keep screenshots out of docs/')
const pngs = readdirSync(join(ROOT, IMAGES)).filter(name => name.endsWith('.png')).sort()
const expectedPngs = [...new Set(Object.values(SCREENSHOTS).flat())].sort()
assert.deepEqual(pngs, expectedPngs, `${IMAGES} PNG inventory`)
for (const name of expectedPngs) {
  const size = pngSize(join(ROOT, IMAGES, name))
  assert(size !== null, `${IMAGES}/${name} is not a PNG`)
  assert(
    size.width >= MIN_WIDTH && size.height > 0,
    `${IMAGES}/${name} is ${String(size.width)}x${String(size.height)}; labels need at least ${String(MIN_WIDTH)} px of width`,
  )
  if (name === 'panel.png') {
    assert.deepEqual(size, { width: 1440, height: 900 }, 'panel.png must keep the 1440x900 capture viewport')
  } else if (name === 'social-preview.png') {
    assert.deepEqual(size, { width: 1280, height: 640 }, 'share card dimensions')
  }
}

console.log('readme images test passed')
