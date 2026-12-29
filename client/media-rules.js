/** Media type, delete eligibility, and page reconciliation rules for inputs and outputs. */

/** Mirror server/media-types.js so the panel and Host agree on every media extension. */
export const MEDIA_EXTENSIONS = Object.freeze({
  image: Object.freeze(['png', 'jpg', 'jpeg', 'webp', 'gif', 'apng', 'avif']),
  video: Object.freeze(['mp4', 'webm', 'mkv', 'mov', 'avi']),
  audio: Object.freeze(['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac']),
})

export const MEDIA_KINDS = Object.freeze(['image', 'video', 'audio'])

/** Extensions the panel accepts when uploading one media kind. */
export const UPLOAD_EXTENSIONS = Object.freeze({
  image: Object.freeze(['png', 'jpg', 'jpeg', 'webp']),
  video: Object.freeze(['mp4', 'webm', 'mkv', 'mov', 'avi']),
  audio: Object.freeze(['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac']),
})

/** @type {Readonly<Record<string, number>>} */
export const MEDIA_LIMITS = Object.freeze({
  image: 20 * 1024 * 1024,
  video: 100 * 1024 * 1024,
  audio: 50 * 1024 * 1024,
})

/** @type {Readonly<Record<string, string>>} */
const ACCEPT_BY_KIND = Object.freeze({
  image: '.png,.jpg,.jpeg,.webp',
  video: '.mp4,.webm,.mkv,.mov,.avi',
  audio: '.mp3,.wav,.ogg,.flac,.m4a,.aac',
})

/** @type {Readonly<Record<string, {type: string, widget: string}>>} */
const MEDIA_NODE_TARGETS = Object.freeze({
  image: Object.freeze({ type: 'LoadImage', widget: 'image' }),
  video: Object.freeze({ type: 'LoadVideo', widget: 'file' }),
  audio: Object.freeze({ type: 'LoadAudio', widget: 'audio' }),
})

/** Keep output deletion in sync with server/media-types.js. */
const OUTPUT_DELETE_EXTENSIONS = /\.(?:png|jpe?g|webp|gif|apng|avif|mp4|webm|mkv|mov|avi|mp3|wav|ogg|flac|m4a|aac)$/iu
const INPUT_DELETE_EXTENSIONS = /\.(?:png|jpe?g|webp|gif|apng|avif|mp4|webm|mkv|mov|avi|mp3|wav|ogg|flac|m4a|aac)$/iu

const EXTENSION_BY_KIND = new Map()
for (const [kind, extensions] of Object.entries(MEDIA_EXTENSIONS)) {
  for (const extension of extensions) EXTENSION_BY_KIND.set(extension, kind)
}
/** @type {Map<string, Set<string>>} */
const UPLOAD_EXTENSION_SETS = new Map(
  Object.entries(UPLOAD_EXTENSIONS).map(([kind, extensions]) => [kind, new Set(extensions)]),
)

/** @param {unknown} name */
function extensionOf(name) {
  if (typeof name !== 'string') return undefined
  const match = /\.([a-z0-9]+)$/iu.exec(name)
  return match ? match[1].toLowerCase() : undefined
}

/**
 * Media kind from a filename extension, matching server/media-types.js.
 * @param {unknown} name
 * @returns {'image' | 'video' | 'audio' | undefined}
 */
export function mediaKindFromName(name) {
  const extension = extensionOf(name)
  return extension === undefined ? undefined : EXTENSION_BY_KIND.get(extension)
}

/**
 * Resolve a caller-supplied kind, falling back to the filename and then image
 * so existing image-only callers keep working.
 * @param {unknown} kind
 * @param {unknown} name
 * @returns {'image' | 'video' | 'audio'}
 */
export function resolveMediaKind(kind, name) {
  if (kind === 'image' || kind === 'video' || kind === 'audio') return kind
  return mediaKindFromName(name) ?? 'image'
}

/** @param {unknown} kind @returns {string} the file picker accept list. */
export function mediaAccept(kind) {
  return typeof kind === 'string' ? ACCEPT_BY_KIND[kind] ?? ACCEPT_BY_KIND.image : ACCEPT_BY_KIND.image
}

/** @param {unknown} kind @returns {number} the upload byte limit for one kind. */
export function mediaLimit(kind) {
  return typeof kind === 'string' ? MEDIA_LIMITS[kind] ?? MEDIA_LIMITS.image : MEDIA_LIMITS.image
}

/**
 * Whether an uploaded filename is allowed for the selected kind.
 * @param {unknown} name
 * @param {unknown} kind
 * @returns {boolean}
 */
export function uploadKindMatches(name, kind) {
  const allowed = typeof kind === 'string' ? UPLOAD_EXTENSION_SETS.get(kind) : undefined
  const extension = extensionOf(name)
  return allowed !== undefined && extension !== undefined && allowed.has(extension)
}

/**
 * The ComfyUI node type and widget key that accept one media kind. Node
 * definitions may use another display title, but the LiteGraph type stays
 * LoadImage, LoadVideo or LoadAudio.
 * @param {unknown} kind
 * @returns {{type: string, widget: string}}
 */
export function mediaNodeTarget(kind) {
  const target = typeof kind === 'string' ? MEDIA_NODE_TARGETS[kind] : undefined
  if (target === undefined) throw new Error(`Unsupported media kind "${String(kind)}"`)
  return target
}

/**
 * Whether a listed name can be deleted. The Host unlinks one plain,
 * non-hidden filename at a directory root, so nested paths, overlong names
 * and control characters stay hidden.
 * @param {unknown} name - the listed filename.
 * @param {'input' | 'output'} scope - which folder lists it.
 * @returns {boolean}
 */
export function deletableMediaName(name, scope) {
  return typeof name === 'string' && name.length > 0 && name.length <= 255
    && !name.startsWith('.') && !/[\\/\u0000-\u001f]/u.test(name)
    && (scope === 'output' ? OUTPUT_DELETE_EXTENSIONS : INPUT_DELETE_EXTENSIONS).test(name)
}

/**
 * Confirmation text for one file. A replacement function keeps `$&`, `$'`
 * and other `$` patterns in a filename literal.
 * @param {(key: string) => string} t
 * @param {string} name
 * @returns {string}
 */
export function deleteConfirmMessage(t, name) {
  return t('confirmDeleteFile').replace('{{name}}', () => name)
}

/**
 * Update the loaded input page after one file was deleted. A file from the
 * loaded page pulls `nextOffset` back one so "Load more" cannot skip the
 * item that shifted into its place; a pinned upload that was not on the
 * page leaves its offset alone.
 * @param {any} data - the loaded page, or null before the first response.
 * @param {string[]} uploads - uploaded names pinned above the page.
 * @param {string} fileName - the deleted name.
 * @returns {any} the same object when the file was not shown, otherwise the updated page.
 */
export function inputPageAfterDelete(data, uploads, fileName) {
  if (!data || !Array.isArray(data.items)) return data
  const listed = data.items.includes(fileName)
  if (!listed && !uploads.includes(fileName)) return data
  const items = listed ? data.items.filter(item => item !== fileName) : data.items
  const total = typeof data.total === 'number' ? Math.max(0, data.total - 1) : data.total
  const exhausted = typeof total === 'number' && total <= items.length
  const nextOffset = listed && data.nextOffset != null
    ? Math.max(0, data.nextOffset - 1)
    : data.nextOffset != null && exhausted ? null : data.nextOffset
  return { ...data, items, total, nextOffset }
}

/**
 * Clearing a filter normally reloads the unfiltered first page, but not
 * while a request (a delete, for one) is running: the shared task queue
 * would abort it after the server may already have applied the change.
 * @param {string} value - the search box's new value.
 * @param {string} uploading - name of the image being uploaded, if any.
 * @param {boolean} applied - whether the page is showing an applied filter.
 * @param {boolean} busy - whether a request is in flight.
 * @returns {boolean} whether the clear may reload now.
 */
export function shouldReloadAfterClear(value, uploading, applied, busy) {
  return value === '' && uploading === '' && applied && !busy
}

/**
 * Delete one output by its owning prompt and id; the Host re-checks that
 * pair before unlinking the filename.
 * @param {{promptId: string}} run
 * @param {{id: string, filename: string}} item
 * @returns {{action: 'delete-output', name: string, promptId: string, outputId: string}}
 */
export function deleteOutputArgs(run, item) {
  return { action: 'delete-output', name: item.filename, promptId: run.promptId, outputId: item.id }
}

/**
 * Apply one confirmed output delete to the page it came from. If the reader
 * moved to another run or page while the request was in flight, leave the
 * new page alone: the next poll carries the Host's view.
 * @param {any} run - the current page snapshot.
 * @param {{promptId: string, offset?: number}} target - the page the delete came from.
 * @param {string} outputId - the deleted output's id.
 * @returns {any} a filtered run, or the same object when the reader moved on.
 */
export function outputRunAfterDelete(run, target, outputId) {
  if (run.promptId !== target.promptId || (run.offset ?? 0) !== (target.offset ?? 0)) return run
  return { ...run, items: run.items.filter(entry => entry.id !== outputId) }
}

/**
 * A non-first output page that lost its last file steps back to the page
 * before it instead of showing an empty tail.
 * @param {{promptId: string, offset?: number, previousOffset?: number | null, items?: any[]}} run
 * @returns {{promptId: string, offset: number} | null | undefined} the page to open, null for the first page, or undefined to stay.
 */
export function outputPageAfterEmpty(run) {
  if (!(run.offset > 0) || (run.items?.length ?? 0) > 0) return undefined
  return run.previousOffset ? { promptId: run.promptId, offset: run.previousOffset } : null
}
