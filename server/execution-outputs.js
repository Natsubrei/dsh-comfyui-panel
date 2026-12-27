/**
 * Output image collection, pagination, deletion marks, and media-type
 * resolution for settled ComfyUI runs. Pure helpers over history/run records.
 */
import { extname } from 'node:path'
import { listRunOutputs } from './outputs.js'
import { historyError, historyStatus } from './run-tracker.js'

/** @param {unknown} value */
function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Most output images one run result carries; a longer list would bloat the message. */
export const MAX_OUTPUT_IMAGES = 4

/** Per-image byte cap for an output returned as an attachment. */
export const MAX_OUTPUT_IMAGE_BYTES = 20 * 1024 * 1024

/** Cap for one saved video. Image attachments keep the smaller limit. */
export const MAX_OUTPUT_VIDEO_BYTES = 100 * 1024 * 1024

/** Saved outputs shown on one page of the run sheet or metadata result. */
export const OUTPUT_PAGE_SIZE = 8

/** How long one output image fetch may take. */
export const OUTPUT_IMAGE_TIMEOUT_MS = 20000

/** Media types the attachment service accepts from a ComfyUI output. */
const OUTPUT_IMAGE_MEDIA_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp'])

/** Extension fallback when `/view` does not declare a supported content type. */
const OUTPUT_IMAGE_EXTENSIONS = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
])

/**
 * @param {any} history - a settled history entry or run record with its outputs.
 * @yields {{filename: string, subfolder: string}} saved image descriptors in report order.
 */
function* outputImageEntries(history) {
  if (!isObject(history) || !isObject(history.outputs)) return
  for (const output of Object.values(history.outputs)) {
    if (!isObject(output) || !Array.isArray(output.images)) continue
    for (const image of output.images) {
      if (!isObject(image) || image.type !== 'output') continue
      if (typeof image.filename !== 'string' || image.filename.length === 0) continue
      yield {
        filename: image.filename,
        subfolder: typeof image.subfolder === 'string' ? image.subfolder : '',
      }
    }
  }
}

/** @param {any} history - one `/history/{id}` entry or a tracked run. */
export function collectOutputImages(history) {
  const images = []
  for (const image of outputImageEntries(history)) {
    images.push(image)
    if (images.length === MAX_OUTPUT_IMAGES) break
  }
  return images
}

/**
 * Reduce one raw ComfyUI history entry to the facts tool results need. The
 * entry carries the submitted prompt graph, including the whole canvas
 * workflow in extra_pnginfo, so it must never be handed to the model.
 * @param {any} entry - one `/history/{id}` value.
 * @returns {{status: string, node: string | null, error: string | null, images: string[]}}
 */
export function historyReport(entry) {
  const status = historyStatus(entry?.status)
  const failure = status === 'error' ? historyError(entry?.status) : { node: null, error: null }
  return {
    status,
    node: failure.node,
    error: failure.error,
    images: collectOutputImages(entry).map(image => image.filename),
  }
}

/** @param {unknown} value - a query or tool offset. */
export function clampOffset(value) {
  const number = Number(value)
  return Number.isSafeInteger(number) && number >= 0 ? number : 0
}

/**
 * One page of saved images and videos. Temporary previews stay out of this list.
 * `isDeleted` filters files deleted from disk that history still reports, so
 * page offsets and boundaries are computed over the remaining items only.
 * @param {any} run - a tracked run with history outputs.
 * @param {number} offset - zero-based start.
 * @param {(item: import('./outputs.js').RunOutput) => boolean} [isDeleted]
 */
export function outputPage(run, offset, isDeleted = () => false) {
  const items = listRunOutputs(run).filter(item => item.type === 'output' && !isDeleted(item))
  // A page that ran past the end after deletions lands on the last non-empty page.
  const start = offset < items.length ? offset : Math.max(0, Math.floor((items.length - 1) / OUTPUT_PAGE_SIZE) * OUTPUT_PAGE_SIZE)
  const page = items.slice(start, start + OUTPUT_PAGE_SIZE).map(({ id, filename, subfolder, kind, mediaType }) => ({
    id, filename, subfolder, kind, mediaType,
  }))
  return { items: page, total: items.length, offset: start, previousOffset: start > 0 ? Math.max(0, start - OUTPUT_PAGE_SIZE) : null, nextOffset: start + page.length < items.length ? start + page.length : null }
}

/**
 * Remember top-level output files deleted from disk so history-based state
 * polling does not resurrect their cards. When a file exists again at the same
 * path it is treated as regenerated and shown (and its mark cleared).
 * @param {(dir: string, name: string) => boolean} existsFile
 */
export function createDeletedOutputTracker(existsFile) {
  /** @type {Map<string, { dir: string, name: string }>} */
  const marks = new Map()
  return {
    get size() { return marks.size },
    /** @param {string} dir @param {string} name */
    remember(dir, name) {
      const key = `${dir}\0${name}`
      marks.delete(key)
      marks.set(key, { dir, name })
      while (marks.size > 2048) marks.delete(marks.keys().next().value)
    },
    /** @param {string | null} dir @param {import('./outputs.js').RunOutput} item */
    isDeleted(dir, item) {
      if (dir === null || item.subfolder !== '') return false
      const key = `${dir}\0${item.filename}`
      if (!marks.has(key)) return false
      if (existsFile(dir, item.filename)) {
        marks.delete(key)
        return false
      }
      return true
    },
  }
}

/**
 * Resolve the media type of a ComfyUI output image.
 * @param {string} filename - the output file name from history.
 * @param {string} [contentType] - the `/view` Content-Type, already stripped of parameters.
 * @returns {string | undefined} the supported media type, or undefined when neither source declares one.
 */
export function outputImageMediaType(filename, contentType) {
  if (typeof contentType === 'string' && OUTPUT_IMAGE_MEDIA_TYPES.has(contentType)) return contentType
  if (typeof filename !== 'string') return undefined
  return OUTPUT_IMAGE_EXTENSIONS.get(extname(filename).toLowerCase())
}
