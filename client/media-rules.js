/** Delete eligibility and page reconciliation rules for inputs and outputs. */

/** Keep output deletion in sync with the media types listed in server/outputs.js. */
const OUTPUT_DELETE_EXTENSIONS = /\.(?:png|jpe?g|webp|gif|apng|avif|mp4|webm|mkv|mov|avi)$/iu
const INPUT_DELETE_EXTENSIONS = /\.(?:png|jpe?g|webp)$/iu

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
