/**
 * Check that the pictures in both READMEs resolve to files in this repository
 * and keep the size rules the docs review settled on.
 *
 * A picture is written to `docs/` by `scripts/capture-readme.mjs` and linked
 * from both guides, so forgetting the English file, renaming a PNG, or copying
 * an upscaled capture is invisible until a reader loads a broken or blurry
 * image. The sizes here mirror that capture script: the full-page picture is
 * the native 1440×900 viewport and every picture stays readable at the width
 * the guides render it.
 *
 * Part of `npm test`.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const READMES = ['README.md', 'README_en.md']
const DOCS = join(ROOT, 'docs')

/** Pictures in docs/ that no README shows; the GitHub social preview lives here. */
/** @type {readonly string[]} */
const ALLOWED_UNREFERENCED = ['social-preview.png']
/** The full-page picture is the native viewport, as the capture script writes it. */
const PANEL = { file: 'docs/panel.png', width: 1440, height: 900 }
/** A picture narrower than this renders its labels unreadably in the guides. */
const MIN_WIDTH = 600

/**
 * Every Markdown image in one file.
 * @param {string} text - file contents.
 * @returns {{alt: string, target: string}[]} images in file order.
 */
function imagesIn(text) {
  return [...text.matchAll(/!\[([^\]]*)\]\(([^)\s]+)\)/gu)]
    .map(match => ({ alt: match[1].trim(), target: match[2].trim() }))
}

/**
 * The repository path an image target points at, or null when it is a remote
 * badge rather than a picture from this repository.
 * @param {string} target - Markdown image destination.
 * @returns {string | null} repo-relative path.
 */
function repositoryPath(target) {
  const raw = /^https:\/\/raw\.githubusercontent\.com\/Natsubrei\/dsh-comfyui-panel\/main\/(.+)$/u.exec(target)
  if (raw !== null) return raw[1]
  if (/^[a-z][a-z0-9+.-]*:/iu.test(target)) return null
  return target.replace(/^\.\//u, '')
}

/**
 * Width and height from a PNG's IHDR chunk.
 * @param {string} path - absolute file path.
 * @returns {{width: number, height: number} | null} the size, or null when the file is not a PNG.
 */
function pngSize(path) {
  const bytes = readFileSync(path).subarray(0, 24)
  const signature = '89504e470d0a1a0a'
  if (bytes.subarray(0, 8).toString('hex') !== signature) return null
  if (bytes.subarray(12, 16).toString('ascii') !== 'IHDR') return null
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
}

let failures = 0
/** @type {Map<string, Set<string>>} */
const referencedBy = new Map()

for (const file of READMES) {
  const text = readFileSync(join(ROOT, file), 'utf8')
  const referenced = new Set()
  for (const image of imagesIn(text)) {
    if (image.alt.length === 0) {
      console.error(`readme images: ${file} has an image with empty alt text (${image.target})`)
      failures += 1
    }
    const path = repositoryPath(image.target)
    // A remote image is a status badge, not a picture from docs/.
    if (path === null) continue
    if (!existsSync(join(ROOT, path))) {
      console.error(`readme images: ${file} links ${path}, which does not exist`)
      failures += 1
      continue
    }
    referenced.add(path)
    const size = pngSize(join(ROOT, path))
    if (size === null) {
      console.error(`readme images: ${path} is not a PNG`)
      failures += 1
      continue
    }
    if (path === PANEL.file && (size.width !== PANEL.width || size.height !== PANEL.height)) {
      console.error(`readme images: ${path} is ${String(size.width)}x${String(size.height)}; the full page is captured at ${String(PANEL.width)}x${String(PANEL.height)}`)
      failures += 1
    }
    if (size.width < MIN_WIDTH) {
      console.error(`readme images: ${path} is only ${String(size.width)} px wide; labels need at least ${String(MIN_WIDTH)} px`)
      failures += 1
    }
  }
  referencedBy.set(file, referenced)
}

// Both guides are the same document in two languages: a picture added to one
// has to reach the other, and docs/ should not keep a picture nobody shows.
const [chinese, english] = READMES.map(file => referencedBy.get(file) ?? new Set())
for (const path of chinese) {
  if (!english.has(path)) {
    console.error(`readme images: ${path} appears in README.md but not README_en.md`)
    failures += 1
  }
}
for (const path of english) {
  if (!chinese.has(path)) {
    console.error(`readme images: ${path} appears in README_en.md but not README.md`)
    failures += 1
  }
}
for (const name of readdirSync(DOCS)) {
  if (!name.endsWith('.png') || ALLOWED_UNREFERENCED.includes(name)) continue
  if (chinese.has(`docs/${name}`)) continue
  console.error(`readme images: docs/${name} is in the repository but neither README shows it`)
  failures += 1
}

if (failures > 0) process.exit(1)
console.log('readme images test passed')
