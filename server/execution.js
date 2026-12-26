/**
 * Host-side run submission, seed control, cancel, and run ownership.
 */
import { mkdtemp, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { listRunOutputs } from './outputs.js'
import { RunOwnerNotDurable } from './storage.js'
import { submissionOrder } from './session-store.js'
import { historyError, historyStatus, isQueue, queueHas, SETTLED_RUN_STATUSES, TERMINAL_RUN_STATUSES } from './run-tracker.js'

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

const SEED_CONTROLS = new Set(['fixed', 'randomize', 'increment', 'decrement'])

/**
 * Honour a node's "control after generate" when the Host queues the prompt.
 *
 * The control is a frontend behaviour: the editor rewrites the seed *after*
 * queueing, so the API prompt the panel hands us still carries one fixed seed.
 * Without this, a run driven by `comfyui_run` would quietly reproduce the last
 * image even though the workflow says "randomize".
 *
 * `increment` and `decrement` need one more thing the editor cannot give us:
 * after its own run the frontend advances the widget, so the next value is one
 * past the last seed *used*. The panel is canonical and keeps showing the old
 * number, so `cursor` remembers how far this session has walked past it; a seed
 * the user has edited since (the widget no longer matches what the walk started
 * from) becomes the new base.
 *
 * Returns a fresh prompt (the stored state is shared) plus the seeds used, so
 * the run result stays reproducible. A `cursor` is updated in place: pass a
 * copy when the run may still be rejected.
 *
 * @param {any} workflow
 * @param {any} prompt
 * @param {() => number} [random]
 * @param {Map<string, { from: number, used: number }> | null} [cursor]
 * @param {{ skipSeedNodes?: Set<string> } | null} [options]
 *   skipSeedNodes: node ids whose seed was set by a temporary override.
 */
export function applySeedControls(workflow, prompt, random = Math.random, cursor = null, options = null) {
  const skipSeedNodes = options?.skipSeedNodes instanceof Set ? options.skipSeedNodes : null
  const nodes = Array.isArray(workflow?.nodes) ? workflow.nodes : []
  const controlOf = new Map()
  for (const node of nodes) {
    if (!isObject(node) || !Array.isArray(node.widgets_values)) continue
    const control = node.widgets_values.find(value => typeof value === 'string' && SEED_CONTROLS.has(value))
    if (control !== undefined) controlOf.set(String(node.id), control)
  }
  if (controlOf.size === 0 && (skipSeedNodes === null || skipSeedNodes.size === 0)) return { prompt, seeds: {} }

  const next = {}
  const seeds = {}
  for (const [id, node] of Object.entries(isObject(prompt) ? prompt : {})) {
    if (!isObject(node) || !isObject(node.inputs)) {
      next[id] = node
      continue
    }
    // An explicit seed override wins over control-after-generate for this run.
    // It is temporary, so it must not move the seed cursor that later runs use.
    if (skipSeedNodes?.has(id)) {
      const field = ['noise_seed', 'seed'].find(name => Number.isInteger(node.inputs[name]))
      if (field !== undefined) {
        seeds[id] = { field, value: node.inputs[field], overridden: true }
      }
      next[id] = node
      continue
    }
    const control = controlOf.get(id)
    if (control === undefined || control === 'fixed') {
      next[id] = node
      continue
    }
    const field = ['noise_seed', 'seed'].find(name => Number.isInteger(node.inputs[name]))
    if (field === undefined) {
      next[id] = node
      continue
    }
    const current = node.inputs[field]
    let value
    if (control === 'randomize') value = Math.floor(random() * 2 ** 48)
    else {
      const previous = cursor?.get(id)
      const base = previous !== undefined && previous.from === current ? previous.used : current
      value = control === 'increment' ? base + 1 : Math.max(0, base - 1)
    }
    cursor?.set(id, { from: current, used: value })
    next[id] = { ...node, inputs: { ...node.inputs, [field]: value } }
    seeds[id] = { field, value }
  }
  return { prompt: next, seeds }
}

/** @param {unknown} value */
function isScalar(value) {
  return value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
}

/**
 * Read a finite number option from an object_info input options object.
 * @param {unknown} value
 * @returns {number | null}
 */
function finiteOption(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/**
 * Normalize one ComfyUI `/object_info` input spec into a checkable shape.
 * Combo lists may be the type slot itself (`[['euler', …], {}]`) or
 * `['COMBO', { options: […] }]`. Link types (MODEL, CLIP, …) are not widgets.
 * @param {unknown} spec
 * @returns {{ kind: 'int', min: number | null, max: number | null }
 *   | { kind: 'float', min: number | null, max: number | null }
 *   | { kind: 'string' }
 *   | { kind: 'boolean' }
 *   | { kind: 'combo', choices: string[] }
 *   | { kind: 'link' }
 *   | { kind: 'unknown' }}
 */
export function describeObjectInfoInput(spec) {
  if (!Array.isArray(spec) || spec.length === 0) return { kind: 'unknown' }
  const type = spec[0]
  const options = spec.length > 1 && isObject(spec[1]) ? spec[1] : {}
  if (Array.isArray(type)) {
    if (!type.every(value => typeof value === 'string')) return { kind: 'unknown' }
    return { kind: 'combo', choices: type }
  }
  if (type === 'COMBO') {
    const choices = options.options
    if (!Array.isArray(choices) || !choices.every(value => typeof value === 'string')) {
      return { kind: 'combo', choices: [] }
    }
    return { kind: 'combo', choices }
  }
  if (type === 'INT') {
    return { kind: 'int', min: finiteOption(options.min), max: finiteOption(options.max) }
  }
  if (type === 'FLOAT') {
    return { kind: 'float', min: finiteOption(options.min), max: finiteOption(options.max) }
  }
  if (type === 'STRING') return { kind: 'string' }
  if (type === 'BOOLEAN') return { kind: 'boolean' }
  if (typeof type === 'string' && /^[A-Z][A-Z0-9_]*$/u.test(type)) return { kind: 'link' }
  return { kind: 'unknown' }
}

/**
 * Look up one input spec on a class in a full `/object_info` map.
 * @param {any} objectInfo
 * @param {string} classType
 * @param {string} field
 * @returns {unknown | null} the raw spec, or null when the class/field is absent.
 */
export function findObjectInfoInputSpec(objectInfo, classType, field) {
  if (!isObject(objectInfo) || typeof classType !== 'string' || classType.length === 0) return null
  if (typeof field !== 'string' || field.length === 0) return null
  const entry = objectInfo[classType]
  if (!isObject(entry) || !isObject(entry.input)) return null
  for (const section of ['required', 'optional']) {
    const inputs = entry.input[section]
    if (!isObject(inputs) || !Object.prototype.hasOwnProperty.call(inputs, field)) continue
    return inputs[field]
  }
  return null
}

/**
 * Extra checks once `/object_info` describes this widget.
 * Returns null when the value is acceptable or the spec is too incomplete to judge.
 * @param {unknown} value
 * @param {ReturnType<typeof describeObjectInfoInput>} desc
 * @returns {string | null}
 */
export function overrideSchemaReason(value, desc) {
  if (desc.kind === 'unknown') return null
  if (desc.kind === 'link') return 'only existing scalar widget inputs can be overridden'
  if (desc.kind === 'int') {
    if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) {
      return 'override value must be an integer'
    }
    if (desc.min !== null && value < desc.min) return `override value must be >= ${desc.min}`
    // Seed and similar fields publish max above Number.MAX_SAFE_INTEGER; only
    // enforce a max that JavaScript can compare safely.
    if (desc.max !== null && Number.isSafeInteger(desc.max) && value > desc.max) {
      return `override value must be <= ${desc.max}`
    }
    return null
  }
  if (desc.kind === 'float') {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return 'override value must be a finite number'
    }
    if (desc.min !== null && value < desc.min) return `override value must be >= ${desc.min}`
    if (desc.max !== null && value > desc.max) return `override value must be <= ${desc.max}`
    return null
  }
  if (desc.kind === 'string') {
    if (typeof value !== 'string') return 'override value must be a string'
    return null
  }
  if (desc.kind === 'boolean') {
    if (typeof value !== 'boolean') return 'override value must be a boolean'
    return null
  }
  if (desc.kind === 'combo') {
    if (typeof value !== 'string') return 'override value must be a string enum value'
    // An empty combo (no models installed yet, dynamic list) is incomplete:
    // keep the scalar string and let ComfyUI decide.
    if (desc.choices.length === 0) return null
    if (!desc.choices.includes(value)) {
      const preview = desc.choices.slice(0, 8).join(', ')
      const more = desc.choices.length > 8 ? `, … (${desc.choices.length} choices)` : ''
      return `override value must be one of: ${preview}${more}`
    }
    return null
  }
  return null
}

/**
 * Copy an API prompt so overrides and seed rewrites never mutate session state.
 * @param {any} prompt
 */
export function copyApiPrompt(prompt) {
  /** @type {Record<string, any>} */
  const next = {}
  for (const [id, node] of Object.entries(isObject(prompt) ? prompt : {})) {
    if (!isObject(node)) {
      next[id] = node
      continue
    }
    next[id] = {
      ...node,
      ...(isObject(node.inputs) ? { inputs: { ...node.inputs } } : {}),
    }
  }
  return next
}

/**
 * Apply temporary scalar parameter overrides to a copy of the synced API prompt.
 *
 * Always rejects missing nodes, unknown input names, linked/complex values, and
 * non-scalar overrides. When `objectInfo` is a full `/object_info` map, also
 * checks INT/FLOAT ranges and COMBO choices for inputs the schema describes.
 * If the class or field is missing from `objectInfo`, or the spec is incomplete
 * (unknown kind / empty combo), the scalar checks still apply and the value is
 * not rejected for schema reasons — ComfyUI remains the final authority.
 *
 * @param {any} prompt - the synced API prompt (not mutated).
 * @param {Record<string, Record<string, unknown>>} overrides - node id -> input name -> value.
 * @param {any} [objectInfo] - optional `/object_info` map; omit or null to skip schema checks.
 * @returns {{ ok: true, prompt: Record<string, any>, applied: Array<{ nodeId: string, field: string, from: unknown, to: unknown }>, validation: 'schema' | 'scalar' } | { ok: false, errors: Array<{ nodeId?: string, field?: string, reason: string }> }}
 */
export function applyPromptOverrides(prompt, overrides, objectInfo = null) {
  if (!isObject(overrides)) {
    return { ok: false, errors: [{ reason: 'overrides must be an object keyed by node id' }] }
  }
  /** @type {Array<{ nodeId?: string, field?: string, reason: string }>} */
  const errors = []
  /** @type {Array<{ nodeId: string, field: string, from: unknown, to: unknown }>} */
  const applied = []
  const next = copyApiPrompt(prompt)
  const useSchema = isObject(objectInfo)

  for (const [nodeId, fields] of Object.entries(overrides)) {
    if (!isObject(fields)) {
      errors.push({ nodeId, reason: 'override for a node must be an object of input names to scalar values' })
      continue
    }
    const node = next[nodeId]
    if (!isObject(node) || !isObject(node.inputs)) {
      errors.push({ nodeId, reason: 'node is not in the synced API prompt' })
      continue
    }
    for (const [field, value] of Object.entries(fields)) {
      if (!Object.prototype.hasOwnProperty.call(node.inputs, field)) {
        errors.push({ nodeId, field, reason: 'input does not exist on this node' })
        continue
      }
      const current = node.inputs[field]
      if (!isScalar(current)) {
        errors.push({ nodeId, field, reason: 'only existing scalar widget inputs can be overridden' })
        continue
      }
      if (!isScalar(value)) {
        errors.push({ nodeId, field, reason: 'override value must be a string, number, boolean, or null' })
        continue
      }
      if (useSchema) {
        const classType = typeof node.class_type === 'string' ? node.class_type : ''
        const spec = findObjectInfoInputSpec(objectInfo, classType, field)
        if (spec !== null) {
          const reason = overrideSchemaReason(value, describeObjectInfoInput(spec))
          if (reason !== null) {
            errors.push({ nodeId, field, reason })
            continue
          }
        }
      }
      applied.push({ nodeId, field, from: current, to: value })
      node.inputs[field] = value
    }
  }

  if (errors.length > 0) return { ok: false, errors }
  return { ok: true, prompt: next, applied, validation: useSchema ? 'schema' : 'scalar' }
}

/**
 * Match a prompt by the Host-issued submission id ComfyUI kept in extra_data.
 * Used when recovering a lost `/prompt` response. A missing field does not match.
 * @param {any[]} list
 * @param {string} sessionId
 * @param {string} submissionId
 * @returns {string[]}
 */
function submissionPromptsFromItems(list, sessionId, submissionId) {
  /** @type {string[]} */
  const ids = []
  if (typeof sessionId !== 'string' || sessionId.length === 0) return ids
  if (typeof submissionId !== 'string' || submissionId.length === 0) return ids
  for (const item of list) {
    if (!Array.isArray(item) || item.length < 4) continue
    const promptId = item[1]
    const extra = item[3]
    if (typeof promptId !== 'string' || promptId.length === 0) continue
    if (!isObject(extra)) continue
    if (extra.dsh_session_id !== sessionId) continue
    if (extra.dsh_submission_id !== submissionId) continue
    ids.push(promptId)
  }
  return ids
}

/**
 * Scan `/queue` for the prompt that carries this Host submission id.
 * @param {any} data
 * @param {string} sessionId
 * @param {string} submissionId
 * @returns {string[]}
 */
export function findSubmissionInQueue(data, sessionId, submissionId) {
  if (!isObject(data) || !Array.isArray(data.queue_running) || !Array.isArray(data.queue_pending)) return []
  return [
    ...submissionPromptsFromItems(data.queue_running, sessionId, submissionId),
    ...submissionPromptsFromItems(data.queue_pending, sessionId, submissionId),
  ]
}

/**
 * Scan `/history` for the prompt that carries this Host submission id.
 * @param {any} data
 * @param {string} sessionId
 * @param {string} submissionId
 * @returns {string[]}
 */
export function findSubmissionInHistory(data, sessionId, submissionId) {
  if (!isObject(data) || typeof sessionId !== 'string' || sessionId.length === 0) return []
  if (typeof submissionId !== 'string' || submissionId.length === 0) return []
  /** @type {any[]} */
  const items = []
  for (const [promptId, entry] of Object.entries(data)) {
    if (!isObject(entry) || !Array.isArray(entry.prompt)) continue
    const item = entry.prompt.slice()
    if (typeof item[1] !== 'string' || item[1].length === 0) item[1] = promptId
    items.push(item)
  }
  return submissionPromptsFromItems(items, sessionId, submissionId)
}

/**
 * Build the extra_data object posted with `/prompt`.
 * dsh_* keys stay on the ComfyUI prompt for recovery and the outputs page;
 * only extra_pnginfo.workflow is written into PNG text chunks by SaveImage.
 * @param {{
 *   sessionId: string,
 *   submissionId: string,
 *   revision: number,
 *   workflow: any,
 *   overrides?: any[],
 *   seeds?: Record<string, any>,
 * }} input
 */
export function promptExtraData(input) {
  const { sessionId, submissionId, revision, workflow, overrides, seeds } = input
  return {
    dsh_session_id: sessionId,
    dsh_submission_id: submissionId,
    dsh_workflow_revision: revision,
    // Overrides stay out of PNG chunks: SaveImage only writes
    // extra_pnginfo, which still carries the unchanged canvas.
    ...(Array.isArray(overrides) && overrides.length > 0 ? { dsh_overrides: overrides } : {}),
    ...(isObject(seeds) && Object.keys(seeds).length > 0 ? { dsh_seeds: seeds } : {}),
    // SaveImage writes each extra_pnginfo key as a PNG text chunk, so
    // the UI workflow travels with the image and a PNG dragged back
    // into ComfyUI restores it. The API prompt is not attached.
    extra_pnginfo: { workflow },
  }
}

/**
 * Result body when `/prompt` may have been accepted but the response was lost.
 * @param {string} submissionId
 * @param {Record<string, unknown>} [extra]
 * @returns {{ status: 'submission_unknown', submissionId: string, retryable: false } & Record<string, unknown>}
 */
export function submissionUnknownBody(submissionId, extra = {}) {
  return {
    status: 'submission_unknown',
    submissionId,
    retryable: false,
    ...extra,
  }
}

/**
 * How long an unresolved `/prompt` intent stays queryable by submissionId.
 * Fifteen minutes is long enough for a follow-up `comfyui_progress` in the same
 * turn chain, and shorter than the run-tracker's 30-minute `lost` budget so a
 * stale intent expires while ComfyUI may still hold the prompt in queue/history.
 */
export const PENDING_SUBMISSION_TTL_MS = 15 * 60 * 1000

/**
 * Cap on in-memory submission intents for one Host process: unresolved
 * `submission_unknown` entries and recently recovered submissionId→promptId
 * mappings. Successful `/prompt` responses are never stored here, so in-flight
 * successes cannot evict an unknown. 32 bounds process-wide debris without
 * dropping a short burst of parallel unknown failures.
 */
export const PENDING_SUBMISSION_MAX = 32

/**
 * Drop pending entries older than PENDING_SUBMISSION_TTL_MS.
 * @param {Map<string, { sessionId: string, at: number }>} map
 * @param {number} [now]
 */
export function prunePendingSubmissions(map, now = Date.now()) {
  for (const [id, entry] of map) {
    if (typeof entry?.at !== 'number' || now - entry.at > PENDING_SUBMISSION_TTL_MS) map.delete(id)
  }
}

/**
 * Remember an unresolved (or just-recovered) submission intent. Call this only
 * when a `/prompt` response is lost and immediate recovery failed, or when
 * recording a successful recovery mapping — not before every queue request.
 * Prunes expired entries and evicts the oldest when the map would exceed
 * PENDING_SUBMISSION_MAX.
 * @param {Map<string, any>} map
 * @param {string} submissionId
 * @param {{ sessionId: string, at: number } & Record<string, unknown>} entry
 */
export function putPendingSubmission(map, submissionId, entry) {
  prunePendingSubmissions(map, entry.at)
  if (map.has(submissionId)) map.delete(submissionId)
  while (map.size >= PENDING_SUBMISSION_MAX) {
    const oldest = map.keys().next().value
    if (oldest === undefined) break
    map.delete(oldest)
  }
  map.set(submissionId, entry)
}

/**
 * Look up a pending submission for this session.
 * Another session's id, a missing id, or an expired id all return `expired`
 * without revealing whether a foreign entry existed.
 * @param {Map<string, { sessionId: string, at: number }>} map
 * @param {string} sessionId
 * @param {string} submissionId
 * @param {number} [now]
 * @returns {{ kind: 'expired' } | { kind: 'pending', entry: any }}
 */
export function getPendingSubmission(map, sessionId, submissionId, now = Date.now()) {
  prunePendingSubmissions(map, now)
  if (typeof sessionId !== 'string' || sessionId.length === 0) return { kind: 'expired' }
  if (typeof submissionId !== 'string' || submissionId.length === 0) return { kind: 'expired' }
  const entry = map.get(submissionId)
  if (entry === undefined) return { kind: 'expired' }
  if (entry.sessionId !== sessionId) return { kind: 'expired' }
  if (typeof entry.at !== 'number' || now - entry.at > PENDING_SUBMISSION_TTL_MS) {
    map.delete(submissionId)
    return { kind: 'expired' }
  }
  return { kind: 'pending', entry }
}
/**
 * Read the overrides and seeds ComfyUI kept with a queued or finished prompt.
 * extra_data survives in /queue and /history, unlike the in-memory execution note.
 * @param {any} extra
 * @returns {{ overrides?: any[], seeds?: any } | null}
 */
export function executionFromExtra(extra) {
  if (!isObject(extra)) return null
  /** @type {{ overrides?: any[], seeds?: any }} */
  const meta = {}
  if (Array.isArray(extra.dsh_overrides) && extra.dsh_overrides.length > 0) meta.overrides = extra.dsh_overrides
  if (isObject(extra.dsh_seeds) && Object.keys(extra.dsh_seeds).length > 0) meta.seeds = extra.dsh_seeds
  return meta.overrides || meta.seeds ? meta : null
}

/**
 * @param {any} queue
 * @param {string} promptId
 */
export function executionFromQueue(queue, promptId) {
  if (!isObject(queue) || typeof promptId !== 'string') return null
  for (const list of [queue.queue_running, queue.queue_pending]) {
    if (!Array.isArray(list)) continue
    for (const item of list) {
      if (Array.isArray(item) && item[1] === promptId) return executionFromExtra(item[3])
    }
  }
  return null
}

/**
 * @param {any} history
 * @param {string} promptId
 */
export function executionFromHistory(history, promptId) {
  if (!isObject(history) || typeof promptId !== 'string') return null
  const entry = history[promptId]
  if (!isObject(entry) || !Array.isArray(entry.prompt)) return null
  return executionFromExtra(entry.prompt[3])
}

const PANEL_PREFIX = '/comfyui'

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
function historyReport(entry) {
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


/**
 * @param {Record<string, any>} deps - collaborators from apply()
 */
export function createExecution(deps) {
  const {
    sessionStore, store, tracker, runWaits, commands,
    fetchJson, fetchBytes, clientId, ctx,
    json, delay, clamp,
    sessionDirectory,
    objectInfoCache,
  } = deps

  /** In-memory intents for lost `/prompt` responses and recent recoveries. Not persisted.
   * Survives agent/disposed (clear/compaction): the same session id may return with a new agent.
   * Entries expire by TTL or the process-wide cap — not by dispose. */
  /** @type {Map<string, { sessionId: string, at: number, revision: number, ticket?: any, seeds?: any, executionNotes?: any, promptId?: string, cursorEntries?: Array<[string, { from: number, used: number }]>, seedSeq?: number }>} */
  const pendingSubmissions = new Map()
  /** In-flight recoverLostSubmission promises, keyed by submissionId. */
  /** @type {Map<string, Promise<{ text: string, prompt_id?: string, seeds?: any, executionNotes?: any } | null>>} */
  const recoveringSubmissions = new Map()
  /** Per-session chain: seed calc → /prompt → cursor commit. GPU wait is outside. */
  /** @type {Map<string, Promise<void>>} */
  const sessionSubmitGates = new Map()

  /**
   * Best-effort `/object_info` for override schema checks. Shares the Host
   * cache with comfyui_node_info. A miss returns null so overrides fall back
   * to scalar-only validation instead of rejecting every value.
   * @returns {Promise<any | null>}
   */
  async function loadObjectInfoSafe() {
    if (objectInfoCache == null) return null
    const holdMs = typeof objectInfoCache.testHoldMs === 'number' ? objectInfoCache.testHoldMs : 0
    if (holdMs > 0) {
      objectInfoCache.testHoldMs = 0
      await delay(holdMs)
    }
    if (objectInfoCache.data !== null && Date.now() - objectInfoCache.at < 15_000) {
      return objectInfoCache.data
    }
    try {
      const response = await fetchJson('/object_info', 30000)
      if (response.ok !== true || !isObject(response.data)) return null
      objectInfoCache.at = Date.now()
      objectInfoCache.data = response.data
      return response.data
    } catch {
      return null
    }
  }

  /**
   * Serialize seed calculation, /prompt submission, and cursor commit per session.
   * A rejected or failed submission must leave the gate free for the next run.
   * @template T
   * @param {string} sessionId
   * @param {() => Promise<T>} fn
   * @returns {Promise<T>}
   */
  async function withSessionSubmit(sessionId, fn) {
    const previous = sessionSubmitGates.get(sessionId) ?? Promise.resolve()
    let release = /** @type {() => void} */ (() => {})
    const gate = new Promise(/** @param {(value?: void) => void} resolve */ resolve => { release = () => resolve() })
    const chained = previous.catch(() => {}).then(() => gate)
    sessionSubmitGates.set(sessionId, chained)
    await previous.catch(() => {})
    try {
      return await fn()
    } finally {
      release()
      if (sessionSubmitGates.get(sessionId) === chained) sessionSubmitGates.delete(sessionId)
    }
  }

  async function rememberSubmission(sessionId, promptId, order, ticket) {
    const stamped = sessionStore.noteSubmission(sessionId, promptId, order, ticket)
    tracker.watch(sessionId, promptId)
    try {
      return await store.saveRunOrder(sessionId, promptId, stamped) === true
    } catch (error) {
      if (error instanceof RunOwnerNotDurable) return false
      throw error
    }
  }
  
  /**
   * @param {string} sessionId
   * @param {string} promptId
   * @returns {Promise<'owned' | 'conflict' | 'undurable'>}
   */
  async function claimRun(sessionId, promptId) {
    try {
      if (await store.saveRunOwner(sessionId, promptId) !== true) return 'conflict'
      return 'owned'
    } catch (error) {
      if (error instanceof RunOwnerNotDurable) return 'undurable'
      throw error
    }
  }
  
  /**
   * @param {string} sessionId
   * @param {string} promptId
   * @returns {Promise<boolean>} whether this session holds the prompt in memory or on disk.
   */
  async function claimOwner(sessionId, promptId) {
    const claim = await claimRun(sessionId, promptId)
    return claim === 'owned' || claim === 'undurable'
  }
  
  /**
   * Remember a confirmed queue deletion. ComfyUI does not write history for it,
   * so the owner record is what a restarted Host still has.
   * @param {string} sessionId
   * @param {string} promptId
   * @returns {Promise<boolean>} whether the cancellation survived the storage write.
   */
  async function persistCancellation(sessionId, promptId) {
    try {
      return await store.saveRunCancellation(sessionId, promptId) && store.backend === 'storage'
    } catch (error) {
      if (error instanceof RunOwnerNotDurable) return false
      throw error
    }
  }
  
  /**
   * @param {string} promptId
   * @returns {import('./run-tracker.js').RunRecord}
   */
  function cancelledRecord(promptId) {
    return {
      promptId,
      status: 'cancelled',
      startedAt: null,
      updatedAt: Date.now(),
      node: null,
      value: null,
      max: null,
      error: null,
      outputs: null,
    }
  }
  
  /** @param {string} promptId */
  function wakeRun(promptId) {
    const waits = runWaits.get(promptId)
    if (waits === undefined) return
    for (const wake of waits) wake()
  }
  
  /**
   * @param {string} promptId
   * @param {number} ms
   * @param {AbortSignal | undefined} signal
   * @returns {Promise<void>}
   */
  function pauseForRun(promptId, ms, signal) {
    return new Promise(resolve => {
      let found = runWaits.get(promptId)
      if (found === undefined) {
        found = new Set()
        runWaits.set(promptId, found)
      }
      const waits = found
      let settled = false
      const finish = () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        signal?.removeEventListener('abort', finish)
        waits.delete(finish)
        if (waits.size === 0) runWaits.delete(promptId)
        resolve(undefined)
      }
      waits.add(finish)
      const timer = setTimeout(finish, ms)
      if (signal?.aborted) finish()
      else signal?.addEventListener('abort', finish, { once: true })
    })
  }
  
  /**
   * @param {string} sessionId - the requesting session.
   * @param {string | null} wanted - an explicit id, or null for the default.
   * @returns {Promise<string | null>} an id owned by this session, if any.
   */
  async function requireRun(sessionId, wanted) {
    if (wanted === null) return (await recentRuns(sessionId))[0]?.promptId ?? null
    return wanted.length > 0 && await store.runOwner(wanted) === sessionId ? wanted : null
  }
  
  /** @param {string} sessionId */
  async function recentRuns(sessionId) {
    const runs = await store.sessionRuns(sessionId)
    const latest = sessionStore.latestSubmission(sessionId)
    if (latest !== null && !runs.some(run => run.promptId === latest.promptId)
      && await store.runOwner(latest.promptId) === sessionId) runs.push(latest)
    return runs.sort((a, b) => submissionOrder(b.order, a.order) || b.promptId.localeCompare(a.promptId)).slice(0, 10)
  }
  
  /**
   * @param {string} sessionId - the owning session.
   * @param {string} promptId - already verified against the owner records.
   * @param {boolean} refresh - explicitly retry, including a run marked lost.
   */
  async function readRun(sessionId, promptId, refresh) {
    const cached = tracker.snapshot(promptId)
    if (refresh || cached === null) await refreshRun(sessionId, promptId)
    else sessionStore.mergeRun(sessionId, cached)
    return sessionStore.runFor(sessionId, promptId)
  }
  
  /**
   * @param {string} sessionId - the owning session.
   * @param {string} promptId - an id already verified by `requireRun` or a Host submission.
   * @param {() => boolean} [confirmDeletion] - whether an absent prompt can be confirmed as deleted.
   */
  async function refreshRun(sessionId, promptId, confirmDeletion) {
    // Retry an owner or cancellation write that only reached memory. A domain
    // that just finished opening may also have resolved an owner conflict.
    if (!await claimOwner(sessionId, promptId)) return null
    if (await store.runCancelled(promptId)) {
      const record = cancelledRecord(promptId)
      sessionStore.mergeRun(sessionId, record)
      return record
    }
    tracker.watch(sessionId, promptId, true)
    const record = await tracker.refresh(promptId, confirmDeletion)
    if (record !== null) sessionStore.mergeRun(sessionId, record)
    return record
  }

  /**
   * @param {string | null | undefined} status - a panel or host run status.
   * @returns {boolean} whether that status is a finished outcome.
   */
  function runHasEnded(status) {
    return status === 'success' || (typeof status === 'string' && SETTLED_RUN_STATUSES.has(status))
  }
  
  /** @param {Record<string, unknown>} body */
  function cancelReply(body) {
    return { text: JSON.stringify(body, null, 2) }
  }

  // Share pending reads. Only settled runs retain results, including confirmed
  // absence. Expire them even if an external server restarted between probes.
  /** @type {Map<string, { pending: Promise<any>, expires: number, settled: boolean }>} */
  const metaReads = new Map()

  /** @param {string} promptId @param {boolean} settled */
  async function lookupMeta(promptId, settled) {
    const history = await fetchJson(`/history/${encodeURIComponent(promptId)}`, 2500).catch(() => null)
    const entry = history?.ok === true ? history.data?.[promptId] : null
    const meta = history?.ok === true ? executionFromHistory(history.data, promptId) : null
    if (meta || (settled && Array.isArray(entry?.prompt) && isObject(entry.prompt[3]))) return meta
    const queue = await fetchJson('/queue', 2500).catch(() => null)
    const queued = queue?.ok === true ? executionFromQueue(queue.data, promptId) : null
    // undefined means inconclusive. Never retain a failed or missing history read.
    return queued ?? (isObject(entry) && queue?.ok === true && isQueue(queue.data) ? null : undefined)
  }

  /**
   * Prefer the in-memory note, then the copy ComfyUI kept on the prompt.
   * @param {string} sessionId
   * @param {string | null} promptId
   * @param {string} [status]
   * @param {boolean} [refresh]
   */
  async function readExecutionMeta(sessionId, promptId, status, refresh = false) {
    if (promptId === null) return null
    const remembered = sessionStore.executionFor(sessionId, promptId)
    // A confirmed queue deletion never produces a history entry.
    if (remembered?.overrides || remembered?.seeds || status === 'cancelled') return remembered
    const key = JSON.stringify([sessionId, promptId])
    const settled = runHasEnded(status)
    const cached = metaReads.get(key)
    if (cached?.settled === settled && (cached.expires === Infinity || (!refresh && cached.expires > Date.now()))) {
      return (await cached.pending) ?? remembered
    }
    const entry = { pending: lookupMeta(promptId, settled), expires: Infinity, settled }
    metaReads.delete(key)
    metaReads.set(key, entry)
    if (metaReads.size > 256) metaReads.delete(metaReads.keys().next().value)
    try {
      const result = await entry.pending
      if (settled && result !== undefined) entry.expires = Date.now() + 60_000
      return result ?? remembered
    } finally {
      if (entry.expires === Infinity && metaReads.get(key) === entry) metaReads.delete(key)
    }
  }

  /**
   * After a lost /prompt response, look for a queue entry this session tagged.
   * Single-flight per submissionId: concurrent lookups share one recovery.
   * @param {string} sessionId
   * @param {string} submissionId
   * @param {number} submittedAt
   * @param {any} ticket
   * @param {any} seeds
   * @param {{ revision: number }} state
   * @param {Record<string, unknown>} [executionNotes]
   * @param {{ cursorEntries?: Array<[string, { from: number, used: number }]>, seedSeq?: number }} [seedMeta]
   * @returns {Promise<{ text: string, prompt_id?: string, seeds?: any, executionNotes?: any } | null>}
   */
  function recoverLostSubmission(sessionId, submissionId, submittedAt, ticket, seeds, state, executionNotes = {}, seedMeta = {}) {
    const inflight = recoveringSubmissions.get(submissionId)
    if (inflight !== undefined) return inflight
    const promise = recoverLostSubmissionOnce(
      sessionId, submissionId, submittedAt, ticket, seeds, state, executionNotes, seedMeta,
    ).finally(() => {
      if (recoveringSubmissions.get(submissionId) === promise) recoveringSubmissions.delete(submissionId)
    })
    recoveringSubmissions.set(submissionId, promise)
    return promise
  }

  /**
   * @param {string} sessionId
   * @param {string} submissionId
   * @param {number} submittedAt
   * @param {any} ticket
   * @param {any} seeds
   * @param {{ revision: number }} state
   * @param {Record<string, unknown>} executionNotes
   * @param {{ cursorEntries?: Array<[string, { from: number, used: number }]>, seedSeq?: number }} seedMeta
   * @returns {Promise<{ text: string, prompt_id?: string, seeds?: any, executionNotes?: any } | null>}
   */
  async function recoverLostSubmissionOnce(sessionId, submissionId, submittedAt, ticket, seeds, state, executionNotes, seedMeta) {
    // Exact match only: the Host stamped dsh_submission_id on the prompt.
    // Do not fall back to create_time proximity; a missing field stays unknown.
    const queue = await fetchJson('/queue', 2500).catch(() => null)
    const queued = queue?.ok === true ? findSubmissionInQueue(queue.data, sessionId, submissionId) : []
    const history = await fetchJson('/history', 2500).catch(() => null)
    const finished = history?.ok === true ? findSubmissionInHistory(history.data, sessionId, submissionId) : []
    const matches = [...new Set([...queued, ...finished])]
    // Never claim a prompt this session already tracks. That would attach the
    // lost submission to an earlier run that is still visible.
    const fresh = matches.filter(id => sessionStore.runFor(sessionId, id) === null)
    const promptId = fresh.length === 1 ? fresh[0] : null
    if (promptId === null) return null
    // conflict means another session already owns this promptId. Do not steal
    // it, and do not drop the pending intent before the claim succeeds — a
    // premature delete would turn a later lookup into expired.
    const claim = await claimRun(sessionId, promptId)
    if (claim === 'conflict') return null
    const remembered = await rememberSubmission(sessionId, promptId, { at: submittedAt, number: null }, ticket)
    sessionStore.noteExecution(sessionId, promptId, {
      revision: state.revision,
      seeds,
      at: submittedAt,
      ...(executionNotes.overrides ? { overrides: executionNotes.overrides } : {}),
    })
    const previous = pendingSubmissions.get(submissionId)
    const cursorEntries = Array.isArray(seedMeta.cursorEntries)
      ? seedMeta.cursorEntries
      : (Array.isArray(previous?.cursorEntries) ? previous.cursorEntries : null)
    const seedSeq = typeof seedMeta.seedSeq === 'number'
      ? seedMeta.seedSeq
      : (typeof previous?.seedSeq === 'number' ? previous.seedSeq : undefined)
    // Advance the seed walk as a successful submit would. A lower seedSeq than
    // a later successful run already committed is ignored so delayed recovery
    // cannot roll the cursor back.
    if (Array.isArray(cursorEntries) && cursorEntries.length > 0) {
      sessionStore.commitSeedCursor(sessionId, new Map(cursorEntries), seedSeq)
    }
    // Keep the submissionId→promptId mapping for TTL so a later progress
    // lookup returns recovered instead of expired (which invites a resubmit).
    putPendingSubmission(pendingSubmissions, submissionId, {
      sessionId,
      at: typeof previous?.at === 'number' ? previous.at : submittedAt,
      revision: state.revision,
      ticket,
      seeds,
      executionNotes,
      ...(cursorEntries ? { cursorEntries } : {}),
      ...(typeof seedSeq === 'number' ? { seedSeq } : {}),
      promptId,
    })
    return {
      prompt_id: promptId,
      seeds,
      executionNotes,
      text: JSON.stringify({
        status: 'recovered',
        prompt_id: promptId,
        queued: true,
        recovered: true,
        submissionId,
        sessionId,
        revision: state.revision,
        seeds,
        ...executionNotes,
        ...(!remembered ? { durable: false } : {}),
        ...(claim === 'undurable' ? { durable: false } : {}),
      }, null, 2),
    }
  }
  function runTool(sessionId) {
    return {
      name: 'comfyui_run',
      description: 'Queue the workflow synced in this session, honouring each seed widget\'s control-after-generate (randomize/increment/decrement). Returns the prompt id and the seed values used; increment and decrement continue from the previous run even though the editor keeps showing its own seed. Optional overrides apply temporary scalar widget values for this run only without changing the canvas; an explicit seed override wins over control-after-generate. Optional expectedRevision refuses the run with WORKFLOW_CHANGED when the synced revision moved. If ComfyUI accepted only part of the workflow, node_errors names the invalid nodes and affected outputs. The Host keeps tracking the run after this call returns, so comfyui_progress still works when the panel is closed. Set wait=true to poll /history until it settles and return the output images as image attachments beside the text. The panel shows those attachments. Do not paste a workspace path as a markdown image; the column cannot open it. Output PNG metadata still embeds the unchanged canvas workflow; executed overrides are recorded on the run result.',
      parameters: {
        type: 'object',
        properties: {
          wait: { type: 'boolean', description: 'Wait for the run to settle before returning.' },
          timeoutMs: { type: 'integer', minimum: 1000, maximum: 300000, description: 'Wait budget in milliseconds (default 120000).' },
          expectedRevision: { type: 'integer', description: 'Refuse with WORKFLOW_CHANGED when the synced revision is not this value.' },
          overrides: {
            type: 'object',
            description: 'Temporary scalar widget overrides keyed by node id, then input name. Does not change the canvas. Omit for current behaviour.',
            additionalProperties: {
              type: 'object',
              additionalProperties: { type: ['string', 'number', 'boolean', 'null'] },
            },
          },
        },
        additionalProperties: false,
      },
      output: runOutput(),
      async execute(args, exec) {
        const expectedRevision = Number.isSafeInteger(args?.expectedRevision) ? args.expectedRevision : null

        /**
         * Wait for a queued prompt to settle and attach output images.
         * Shared by a normal submit and an immediately recovered lost response.
         * @param {string} promptId
         * @param {any} seeds
         * @param {Record<string, unknown>} submissionNotes
         */
        const waitForQueuedRun = async (promptId, seeds, submissionNotes) => {
          const timeout = clamp(args?.timeoutMs ?? 120000, 1000, 300000)
          const deadline = Date.now() + timeout
          const timedOut = () => ({ text: JSON.stringify({ prompt_id: promptId, timedOut: true, seeds, ...submissionNotes }, null, 2) })
          const cancelledReply = () => ({ text: JSON.stringify({ prompt_id: promptId, cancelled: true, seeds, ...submissionNotes }, null, 2) })
          for (;;) {
            if (exec.signal.aborted) throw new Error('comfyui_run was cancelled')
            if (Date.now() > deadline) return timedOut()
            if (await store.runCancelled(promptId)) return cancelledReply()
            const record = await tracker.refresh(promptId).catch(() => null)
            if (exec.signal.aborted) throw new Error('comfyui_run was cancelled')
            // Queue deletion never writes history. A confirmed cancel is the
            // outcome; waiting for an entry that will not appear just times out.
            if (record?.status === 'cancelled' || await store.runCancelled(promptId)) return cancelledReply()
            if (record?.status === 'interrupted') {
              // ComfyUI confirms the interruption without identifying who requested it.
              return {
                text: JSON.stringify({
                  prompt_id: promptId,
                  cancelled: true,
                  interrupted: true,
                  note: 'This run was interrupted. Do not resubmit automatically. Ask the user how to proceed.',
                  seeds,
                  ...submissionNotes,
                }, null, 2),
              }
            }
            if (record !== null && TERMINAL_RUN_STATUSES.has(record.status)) {
              // `lost` means the tracker stopped looking. Do not claim images for a
              // run it no longer follows.
              if (record.status === 'lost') return timedOut()
              const history = await fetchJson(`/history/${encodeURIComponent(promptId)}`, 5000).catch(() => undefined)
              if (history?.ok === true && isObject(history.data) && isObject(history.data[promptId])) {
                const settled = history.data[promptId]
                const report = historyReport(settled)
                const collected = collectOutputImages(settled)
                const attached = await attachOutputImages(collected, exec)
                const text = JSON.stringify({
                  prompt_id: promptId,
                  seeds,
                  status: report.status,
                  ...report.node === null ? {} : { node: report.node },
                  ...report.error === null ? {} : { error: report.error },
                  images: collected.map(image => image.filename),
                  ...submissionNotes,
                  attachments: attached.images.length > 0 ? 'inline' : 'unavailable',
                  ...attached.note === null ? {} : { imageNote: attached.note },
                  ...attached.skipped.length > 0 ? { skippedImages: attached.skipped } : {},
                }, null, 2)
                return {
                  text,
                  ...attached.images.length > 0 ? { images: attached.images } : {},
                }
              }
              // The tracker can settle a moment before this read sees the entry.
              // Keep looking until the deadline instead of reporting a timeout.
            }
            const waitMs = Math.min(1000, deadline - Date.now())
            if (waitMs <= 0) return timedOut()
            await pauseForRun(promptId, waitMs, exec.signal)
          }
        }

        const workflowChanged = (revision) => ({
          text: JSON.stringify({
            ok: false,
            code: 'WORKFLOW_CHANGED',
            message: 'The synced workflow changed after it was read.',
            retryable: false,
            expectedRevision,
            revision,
          }, null, 2),
        })

        // Seed calc, /prompt, and cursor commit are serialized per session so
        // concurrent increment runs cannot read the same cursor. GPU wait stays
        // outside this gate.
        const submitted = await withSessionSubmit(sessionId, async () => {
          const state = sessionStore.get(sessionId)
          if (state === undefined) throw new Error('No ComfyUI workflow has synced in this session. Return to ComfyUI first.')
          if (state.prompt === null) throw new Error('The synced workflow has no API prompt yet. Wait for the ComfyUI panel to finish syncing.')
          if (expectedRevision !== null && expectedRevision !== state.revision) {
            return { kind: 'reply', reply: workflowChanged(state.revision) }
          }
          /** @type {Array<{ nodeId: string, field: string, from: unknown, to: unknown }>} */
          let appliedOverrides = []
          let workingPrompt = state.prompt
          if (args?.overrides !== undefined) {
            const objectInfo = await loadObjectInfoSafe()
            // A panel sync may have replaced the session record while we awaited.
            if (expectedRevision !== null) {
              const current = sessionStore.get(sessionId)
              if (current === undefined || current.revision !== expectedRevision) {
                return { kind: 'reply', reply: workflowChanged(current?.revision ?? null) }
              }
            }
            const overridden = applyPromptOverrides(state.prompt, args.overrides, objectInfo)
            if (overridden.ok !== true) {
              return {
                kind: 'reply',
                reply: {
                  text: JSON.stringify({
                    ok: false,
                    code: 'INVALID_OVERRIDES',
                    message: 'Temporary overrides were rejected.',
                    retryable: false,
                    errors: overridden.errors,
                  }, null, 2),
                },
              }
            }
            workingPrompt = overridden.prompt
            appliedOverrides = overridden.applied
          }
          // The panel keeps showing the seed it had, so an `increment` would walk
          // from the same number on every run and reproduce the image. The cursor
          // carries where the previous runs left off; compute on a copy so a
          // prompt ComfyUI rejects does not advance it. An explicit seed override
          // skips control-after-generate for that node and does not move the cursor.
          const cursor = sessionStore.seedCursor(sessionId)
          const seedSeq = sessionStore.allocateSeedCommitSeq(sessionId)
          /** @type {Set<string>} */
          const skipSeedNodes = new Set()
          for (const change of appliedOverrides) {
            if (change.field !== 'seed' && change.field !== 'noise_seed') continue
            if (typeof change.from !== 'number' || !Number.isInteger(change.from)) continue
            skipSeedNodes.add(change.nodeId)
          }
          const { prompt, seeds } = applySeedControls(
            state.workflow,
            workingPrompt,
            Math.random,
            cursor,
            skipSeedNodes.size > 0 ? { skipSeedNodes } : null,
          )
          const cursorEntries = [...cursor.entries()]
          const seedMeta = cursorEntries.length > 0 ? { cursorEntries, seedSeq } : { seedSeq }
          const executionNotes = appliedOverrides.length > 0
            ? {
                overrides: appliedOverrides,
                overrideNote: 'Temporary overrides were applied for this run only. The canvas and PNG workflow metadata were not changed.',
              }
            : {}
          // Recheck immediately before /prompt: overrides awaited object_info and
          // a sync may have bumped the revision. When expectedRevision was set,
          // refuse rather than queue the old prompt against a newer mirror.
          if (expectedRevision !== null) {
            const current = sessionStore.get(sessionId)
            if (current === undefined || current.revision !== expectedRevision) {
              return { kind: 'reply', reply: workflowChanged(current?.revision ?? null) }
            }
          }
          const submittedAt = Date.now()
          const ticket = sessionStore.beginSubmission()
          const submissionId = randomUUID()
          /** @type {{ ok: boolean, status: number, data: any, error?: string } | null} */
          let response = null
          try {
            response = await fetchJson('/prompt', 15000, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                prompt,
                // Queue as the panel's socket when it reported one: ComfyUI sends
                // execution events only to that client, and without it the run
                // never appears in the queue, preview, or history of the UI.
                client_id: state.clientId ?? clientId,
                extra_data: promptExtraData({
                  sessionId,
                  submissionId,
                  revision: state.revision,
                  workflow: state.workflow,
                  overrides: appliedOverrides,
                  seeds,
                }),
              }),
            })
          } catch (error) {
            // Transport lost the response: ComfyUI may already have the prompt.
            // Query the queue once; never resubmit from this failure path.
            const recovered = await recoverLostSubmission(
              sessionId, submissionId, submittedAt, ticket, seeds, state, executionNotes, seedMeta,
            )
            if (recovered !== null) {
              return { kind: 'recovered', recovered, executionNotes }
            }
            const detail = error instanceof Error ? error.message : String(error)
            putPendingSubmission(pendingSubmissions, submissionId, {
              sessionId,
              at: submittedAt,
              revision: state.revision,
              ticket,
              seeds,
              executionNotes,
              ...seedMeta,
            })
            return {
              kind: 'reply',
              reply: {
                text: JSON.stringify(submissionUnknownBody(submissionId, {
                  sessionId,
                  revision: state.revision,
                  seeds,
                  ...executionNotes,
                  error: detail,
                  action: 'Call comfyui_progress with this submissionId before queuing again. Do not resubmit this graph until the unknown submission is resolved.',
                }), null, 2),
              },
            }
          }
          if (response.ok !== true) {
            throw new Error(`ComfyUI rejected the prompt (HTTP ${response.status}): ${JSON.stringify(response.data)}`)
          }
          const promptId = response.data?.prompt_id
          if (typeof promptId !== 'string') throw new Error(`ComfyUI returned no prompt_id: ${JSON.stringify(response.data)}`)
          // The id is in ComfyUI's queue now. A conflicting owner is not this
          // session's run. A durable put that fails still keeps the memory owner,
          // and the id is returned so a later save from this session can retry.
          const claim = await claimRun(sessionId, promptId)
          if (claim === 'conflict') throw new Error('This ComfyUI prompt does not belong to this session.')
          const accepted = response.data
          // ComfyUI can accept the valid outputs of a partially invalid prompt.
          const nodeErrors = accepted?.node_errors
          const number = typeof accepted?.number === 'number' && Number.isFinite(accepted.number) ? accepted.number : null
          const createdAt = typeof accepted?.create_time === 'number' && Number.isFinite(accepted.create_time) ? accepted.create_time : undefined
          const remembered = await rememberSubmission(sessionId, promptId, { at: submittedAt, number, createdAt }, ticket)
          const submissionNotes = {
            ...(isObject(nodeErrors) && Object.keys(nodeErrors).length > 0 ? { node_errors: nodeErrors } : {}),
            ...executionNotes,
            ...(!remembered ? { durable: false } : {}),
          }
          sessionStore.noteExecution(sessionId, promptId, {
            revision: state.revision,
            seeds,
            ...(appliedOverrides.length > 0 ? { overrides: appliedOverrides } : {}),
            at: submittedAt,
          })
          // Only a queued prompt moves the seed walk forward.
          if (cursor.size > 0) sessionStore.commitSeedCursor(sessionId, cursor, seedSeq)
          return {
            kind: 'queued',
            promptId,
            seeds,
            submissionNotes,
            claim,
            revision: state.revision,
          }
        })

        if (submitted.kind === 'reply') return submitted.reply
        if (submitted.kind === 'recovered') {
          const { recovered, executionNotes } = submitted
          if (args?.wait === true && typeof recovered.prompt_id === 'string') {
            return waitForQueuedRun(recovered.prompt_id, recovered.seeds, {
              recovered: true,
              ...(executionNotes ?? {}),
            })
          }
          return { text: recovered.text }
        }
        const { promptId, seeds, submissionNotes, claim, revision } = submitted
        if (claim === 'undurable') {
          return {
            text: JSON.stringify({
              prompt_id: promptId, queued: true, durable: false, sessionId, revision, seeds, ...submissionNotes,
            }, null, 2),
          }
        }
        if (args?.wait !== true) {
          return { text: JSON.stringify({ prompt_id: promptId, queued: true, sessionId, revision, seeds, ...submissionNotes }, null, 2) }
        }
        return waitForQueuedRun(promptId, seeds, submissionNotes)
      },
    }
  }

  /**
   * Cancel a run this session owns.
   *
   * Shared by the `comfyui_cancel` tool and the browser's cancel route so both
   * enforce the same ownership check and queue protocol. Resolves to the cancel
   * reply body; an ownership refusal carries `status: 404`, while every
   * upstream queue failure is a plain Error (the route answers 502).
   * @param {string} sessionId
   * @param {string | null} wanted - explicit prompt id, or null for this session's latest run.
   * @returns {Promise<Record<string, unknown>>} the cancel reply body.
   */
  async function cancelSessionRun(sessionId, wanted) {
    const promptId = await requireRun(sessionId, wanted)
    if (promptId === null) {
      throw Object.assign(new Error(wanted === null
        ? 'No ComfyUI run to cancel in this session.'
        : 'This ComfyUI prompt does not belong to this session.'), { status: 404 })
    }
    // `/interrupt` stops whatever is running and returns 200 even when this
    // id is not that prompt. Read the outcome first, and only then delete
    // or interrupt the queue entry that is actually this prompt.
    const observed = async () => {
      const record = await refreshRun(sessionId, promptId).catch(() => null)
      return sessionStore.runFor(sessionId, promptId)?.status ?? record?.status ?? null
    }
    if (runHasEnded(await observed())) return { cancelled: false, promptId, action: 'settled' }
    const queue = await fetchJson('/queue', 2500).catch(() => null)
    if (queue?.ok !== true) {
      throw new Error('ComfyUI queue could not be read, so the prompt was not cancelled.')
    }
    if (queueHas(queue.data?.queue_pending, promptId)) {
      const removed = await fetchJson('/queue', 10000, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ delete: [promptId] }),
      }).catch(() => null)
      if (removed?.ok !== true) {
        throw new Error(`ComfyUI did not remove the queued prompt (HTTP ${removed?.status ?? 'no response'}).`)
      }
      const record = await refreshRun(sessionId, promptId, () => true).catch(() => null)
      const status = sessionStore.runFor(sessionId, promptId)?.status ?? record?.status ?? null
      if (status === 'cancelled') {
        const durable = await persistCancellation(sessionId, promptId)
        return { cancelled: true, promptId, action: 'deleted', ...(durable ? {} : { durable: false }) }
      }
      if (runHasEnded(status)) return { cancelled: false, promptId, action: 'settled' }
      return { cancelled: false, promptId, action: 'delete_unconfirmed' }
    }
    if (!queueHas(queue.data?.queue_running, promptId)) {
      return { cancelled: false, promptId, action: 'absent' }
    }
    const response = await fetchJson('/interrupt', 10000, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prompt_id: promptId }),
    })
    if (response.ok !== true) {
      throw new Error(`ComfyUI did not accept the interrupt (HTTP ${response.status}): ${JSON.stringify(response.data)}`)
    }
    const record = await refreshRun(sessionId, promptId).catch(() => null)
    const status = sessionStore.runFor(sessionId, promptId)?.status ?? record?.status ?? null
    if (status === 'interrupted') return { cancelled: true, promptId, action: 'interrupted' }
    if (runHasEnded(status)) return { cancelled: false, promptId, action: 'settled' }
    return { cancelled: false, promptId, action: 'interrupt_requested', pending: true }
  }

  function cancelTool(sessionId) {
    return {
      name: 'comfyui_cancel',
      description: 'Cancel the run this session queued, or a prompt id that belongs to this session. A prompt still waiting is deleted only once the queue and history both confirm the removal; a running prompt is interrupted, and that stays pending until history or a non-conflicting panel terminal state confirms it. Defaults to this session\'s latest submission. An explicit id from another session is refused. A prompt that already finished is left alone, and a prompt that is not in the queue is not interrupted.',
      parameters: {
        type: 'object',
        properties: { promptId: { type: 'string', description: 'Optional prompt id to cancel; defaults to this session\'s latest submission.' } },
        additionalProperties: false,
      },
      output: textOutput(),
      async execute(args) {
        const wanted = typeof args?.promptId === 'string' && args.promptId.length > 0 ? args.promptId : null
        return cancelReply(await cancelSessionRun(sessionId, wanted))
      },
    }
  }

  /**
   * Resolve an unresolved `/prompt` by the Host-issued submission id.
   * Exact match only; never resubmits; foreign or expired ids return `expired`.
   * @param {string} sessionId
   * @param {string} submissionId
   */
  async function resolveSubmissionById(sessionId, submissionId) {
    const looked = getPendingSubmission(pendingSubmissions, sessionId, submissionId)
    if (looked.kind === 'expired') {
      return {
        text: JSON.stringify({
          status: 'expired',
          submissionId,
          sessionId,
          retryable: false,
          action: 'This submission id is no longer held. Check comfyui_progress for tracked runs, or queue a new run only if no matching prompt is already active.',
        }, null, 2),
      }
    }
    const entry = looked.entry
    // Already recovered in this Host process: return the same prompt id without
    // claiming again.
    if (typeof entry.promptId === 'string' && entry.promptId.length > 0) {
      return {
        text: JSON.stringify({
          status: 'recovered',
          prompt_id: entry.promptId,
          queued: true,
          recovered: true,
          submissionId,
          sessionId,
          revision: entry.revision,
          seeds: entry.seeds,
          ...(entry.executionNotes ?? {}),
        }, null, 2),
      }
    }
    const seedMeta = {
      ...(Array.isArray(entry.cursorEntries) ? { cursorEntries: entry.cursorEntries } : {}),
      ...(typeof entry.seedSeq === 'number' ? { seedSeq: entry.seedSeq } : {}),
    }
    const recovered = await recoverLostSubmission(
      sessionId,
      submissionId,
      entry.at,
      entry.ticket,
      entry.seeds,
      { revision: entry.revision },
      entry.executionNotes ?? {},
      seedMeta,
    )
    if (recovered !== null) return { text: recovered.text }
    return {
      text: JSON.stringify(submissionUnknownBody(submissionId, {
        sessionId,
        revision: entry.revision,
        seeds: entry.seeds,
        ...(entry.executionNotes ?? {}),
        action: 'Call comfyui_progress with this submissionId before queuing again. Do not resubmit this graph until the unknown submission is resolved.',
      }), null, 2),
    }
  }
  function progressTool(sessionId) {
    return {
      name: 'comfyui_progress',
      description: 'Report the latest ComfyUI execution state for this session: panel events (current node, step progress, errors), the run record, the live queue snapshot, and `hostRun` — the Host\'s own tracking of a run started by comfyui_run, which keeps working after the panel closes and carries the output files. `history` is a small summary (status, failing node or error, output image names) and is set only for a prompt id the Host is not already watching. An explicit prompt id must belong to this session; the default is this session\'s latest submission. After a `submission_unknown` result from comfyui_run, pass that `submissionId` here to retry exact recovery (`recovered`, `submission_unknown`, or `expired`); do not resubmit until it resolves.',
      parameters: {
        type: 'object',
        properties: {
          promptId: { type: 'string', description: 'Optional prompt id to inspect; defaults to this session\'s latest submission. Ignored when submissionId is set.' },
          submissionId: { type: 'string', description: 'Unresolved submission id from a submission_unknown comfyui_run result. Retries exact queue/history recovery for this session only.' },
        },
        additionalProperties: false,
      },
      output: textOutput(),
      async execute(args) {
        const submissionId = typeof args?.submissionId === 'string' && args.submissionId.length > 0 ? args.submissionId : null
        if (submissionId !== null) return resolveSubmissionById(sessionId, submissionId)
        const wanted = typeof args?.promptId === 'string' && args.promptId.length > 0 ? args.promptId : null
        const promptId = await requireRun(sessionId, wanted)
        if (wanted !== null && promptId === null) throw new Error('This ComfyUI prompt does not belong to this session.')
        // Poll now rather than waiting for the tracker's timer: the tool answer
        // must describe the run at the moment it was called. That refresh already
        // read history when the prompt left the queue, so a tracked prompt is
        // not read again here. An owned id the tracker never watched still needs
        // one history read, or a settled entry would stay invisible.
        const hostRun = promptId === null ? null : await refreshRun(sessionId, promptId).catch(() => null)
        const latest = sessionStore.latestRun(sessionId)
        const run = promptId === null ? null : sessionStore.runFor(sessionId, promptId)
        const queue = await fetchJson('/queue', 2500).catch(error => ({
          ok: false, status: 0, data: null, error: error.message,
        }))
        let history = null
        if (wanted !== null && promptId !== null && hostRun === null && (run === null || run.status === 'queued' || run.status === 'running')) {
          const settled = await fetchJson('/history/' + encodeURIComponent(promptId), 2500).catch(() => undefined)
          if (settled?.ok === true && isObject(settled.data) && isObject(settled.data[promptId])) history = historyReport(settled.data[promptId])
        }
        const execution = await readExecutionMeta(sessionId, promptId, run?.status)
        return {
          text: JSON.stringify({
            sessionId,
            panelConnected: commands.connected(sessionId),
            hasPanelEvents: latest.latest !== null,
            run,
            hostRun,
            execution,
            history,
            queue: queue.ok === true
              ? {
                  running: Array.isArray(queue.data?.queue_running) ? queue.data.queue_running.length : 0,
                  pending: Array.isArray(queue.data?.queue_pending) ? queue.data.queue_pending.length : 0,
                }
              : null,
            queueError: queue.ok === true ? undefined : (queue.error ?? `HTTP ${queue.status}`),
          }, null, 2),
        }
      },
    }
  }
  /** @param {string} sessionId - the session whose runs can be retrieved. */
  function outputsTool(sessionId) {
    return {
      name: 'comfyui_outputs',
      description: 'List this session’s recent ComfyUI runs, inspect a run’s output IDs, or retrieve selected files without running it again. mode=attach shows images in the panel. mode=save writes files the column cannot display; do not embed that path as a markdown image.',
      parameters: {
        type: 'object',
        properties: {
          promptId: { type: 'string', minLength: 1, maxLength: 128, description: 'Omit to list up to ten recent runs in this session.' },
          mode: { type: 'string', enum: ['metadata', 'attach', 'save'], description: 'List outputs and their IDs, attach PNG/JPEG/WebP images (default), or save originals to the session workspace.' },
          outputIds: { type: 'array', minItems: 1, maxItems: 4, uniqueItems: true, items: { type: 'string' }, description: 'Exact output IDs from metadata for this prompt. With no IDs, attach and save use the first four saved images as before.' },
          offset: { type: 'integer', minimum: 0, description: 'Start index for the metadata page. Pass nextOffset from the previous result.' },
          includeRaw: { type: 'boolean', description: 'Include the full unpaginated ComfyUI outputs field for this prompt. Defaults to false. Prefer metadata items, total and nextOffset for large runs.' },
        },
        additionalProperties: false,
      },
      output: runOutput(),
      async execute(args, exec) {
        const wanted = args?.promptId
        if (wanted === undefined) {
          if (args?.includeRaw === true || args?.outputIds !== undefined || args?.mode === 'save' || args?.mode === 'attach') throw new Error('Select a promptId first.')
          const runs = (await recentRuns(sessionId)).map(({ promptId, order }) => ({
            promptId, submittedAt: order.createdAt ?? order.at,
          }))
          return { text: JSON.stringify({ runs }, null, 2) }
        }
        const promptId = await requireRun(sessionId, wanted)
        if (promptId === null) throw new Error('This ComfyUI prompt does not belong to this session.')
        const run = await readRun(sessionId, promptId, true)
        const raw = args?.includeRaw === true ? { outputs: run?.outputs ?? null } : {}
        const selected = args?.outputIds
        const execution = selected === undefined ? await readExecutionMeta(sessionId, promptId, run?.status) : null
        const report = {
          promptId,
          status: run?.status ?? 'unknown',
          observation: run?.observation ?? null,
          ...raw,
          ...(execution?.overrides ? { overrides: execution.overrides, overrideNote: 'Temporary overrides were applied for this run only. The canvas and PNG workflow metadata were not changed.' } : {}),
          ...(execution?.seeds ? { seeds: execution.seeds } : {}),
        }
        if (selected !== undefined) {
          if (!Array.isArray(selected) || selected.length < 1 || selected.length > 4 || new Set(selected).size !== selected.length) {
            throw new Error('Select one to four distinct output IDs.')
          }
          const known = new Map(listRunOutputs(run).map(item => [item.id, item]))
          const files = selected.map(id => {
            const item = known.get(id)
            if (item === undefined) throw new Error(`No output with ID ${id} belongs to this run.`)
            return item
          })
          const selectedReport = { promptId, status: report.status, items: files, ...raw }
          if (args.mode === 'metadata') return { text: JSON.stringify(selectedReport, null, 2) }
          if (args.mode === 'save') {
            const result = await saveOutputFiles(files, exec)
            return { text: JSON.stringify({ ...selectedReport, saved: result.saved, skippedOutputs: result.skipped }, null, 2) }
          }
          if (files.some(item => outputImageMediaType(item.filename) === undefined)) {
            throw new Error('Attach supports PNG, JPEG, and WebP. Use mode=save for other outputs.')
          }
          const { images, skipped, note } = await attachOutputImages(files, exec)
          return {
            text: JSON.stringify({ ...selectedReport, attached: images.length, skippedImages: skipped, imageNote: note }, null, 2),
            ...(images.length > 0 ? { images } : {}),
          }
        }
        const collected = args?.mode === 'metadata' ? [] : collectOutputImages(run)
        if (collected.length === 0) {
          const page = outputPage(run, clampOffset(args?.offset))
          return { text: JSON.stringify({ ...report, ...page }, null, 2) }
        }
        if (args?.mode === 'save') {
          const result = await saveOutputFiles(collected, exec)
          return { text: JSON.stringify({ ...report, saved: result.saved, skippedImages: result.skipped }, null, 2) }
        }
        const { images, skipped, note } = await attachOutputImages(collected, exec)
        return {
          text: JSON.stringify({ ...report, attached: images.length, skippedImages: skipped, imageNote: note }, null, 2),
          ...(images.length > 0 ? { images } : {}),
        }
      },
    }
  }
  
  // ── Helpers ─────────────────────────────────────────────────────────────
  
  function textOutput() {
    return {
      schema: {
        type: 'object',
        properties: { text: { type: 'string' } },
        required: ['text'],
        additionalProperties: false,
      },
      render(_args, value) {
        return [{ type: 'text', text: value.text }]
      },
    }
  }
  
  /**
   * The run tools' output: text, plus the images a settled wait=true run
   * returned as durable attachment references.
   * @returns {{schema: any, render: (args: unknown, value: {text: string, images?: Array<{attachment: any}>}) => any[]}} the output contract.
   */
  function runOutput() {
    return {
      schema: {
        type: 'object',
        properties: {
          text: { type: 'string' },
          images: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                // Loose on purpose: the attachment service owns the reference
                // shape, and this plugin only forwards what it returned.
                attachment: { type: 'object', additionalProperties: true },
              },
              required: ['attachment'],
              additionalProperties: false,
            },
          },
        },
        required: ['text'],
        additionalProperties: false,
      },
      render(_args, value) {
        /** @type {any[]} */
        const blocks = [{ type: 'text', text: value.text }]
        for (const image of value.images ?? []) blocks.push({ type: 'image', attachment: image.attachment })
        return blocks
      },
    }
  }
  
  /**
   * Fetch and store a settled run's output images. Every image failure is
   * reported in the text and never fails the run; a missing attachment
   * service or an image-incapable model route skips the whole batch.
   * @param {Array<{filename: string, subfolder: string}>} images - output files in history order.
   * @param {any} exec - the tool execution, used to resolve the calling model route.
   * @returns {Promise<{images: Array<{attachment: any}>, skipped: Array<{filename: string, reason: string}>, note: string | null}>} what was stored, what was skipped, and why the batch was skipped.
   */
  async function attachOutputImages(images, exec) {
    if (images.length === 0) return { images: [], skipped: [], note: null }
    const attachments = ctx.get('attachments')
    if (attachments === undefined || typeof attachments.saveImage !== 'function') {
      return {
        images: [],
        skipped: [],
        note: 'no attachment service is mounted, so the images stay in ComfyUI and only their file names are returned',
      }
    }
    const refusal = await imageRouteRefusal(exec)
    if (refusal !== null) return { images: [], skipped: [], note: refusal }
    /** @type {Array<{attachment: any}>} */
    const stored = []
    /** @type {Array<{filename: string, reason: string}>} */
    const skipped = []
    for (const image of images) {
      const result = await downloadOutputImage(image, exec?.signal)
      if ('reason' in result) {
        skipped.push({ filename: image.filename, reason: result.reason })
        continue
      }
      try {
        const attachment = await attachments.saveImage({ data: result.bytes, mediaType: result.mediaType, name: image.filename })
        stored.push({ attachment })
      } catch (error) {
        skipped.push({ filename: image.filename, reason: `the attachment service refused it: ${error instanceof Error ? error.message : String(error)}` })
      }
    }
    return { images: stored, skipped, note: null }
  }
  
  /**
   * Copy originals into a fresh workspace directory.
   * @param {Array<{filename: string, subfolder: string, type?: string, kind?: string, mediaType?: string}>} files
   * @param {any} exec
   */
  async function saveOutputFiles(files, exec) {
    let directory = null
    const saved = []
    const skipped = []
    for (const [index, file] of files.entries()) {
      const result = file.mediaType === undefined
        ? await downloadOutputImage(file, exec?.signal)
        : await downloadOutput(file, exec?.signal)
      if ('reason' in result) {
        skipped.push({ filename: file.filename, reason: result.reason })
        continue
      }
      try {
        directory ??= await mkdtemp(join(sessionDirectory(exec), 'comfyui-'))
        const name = basename(file.filename).replace(/[^\p{L}\p{N}._-]/gu, '_').slice(-120)
        const path = join(directory, `${index + 1}-${name || 'output'}`)
        await writeFile(path, result.bytes, { flag: 'wx' })
        saved.push({ filename: file.filename, path, bytes: result.bytes.byteLength })
      } catch (error) {
        skipped.push({ filename: file.filename, reason: error instanceof Error ? error.message : String(error) })
      }
    }
    return { saved, skipped }
  }
  
  /**
   * @param {{filename: string, subfolder: string, type?: string, kind?: string}} file
   * @param {AbortSignal} [signal]
   * @returns {Promise<{bytes: Uint8Array, mediaType: string} | {reason: string}>}
   */
  async function downloadOutput(file, signal) {
    signal?.throwIfAborted()
    const query = new URLSearchParams({ filename: file.filename, subfolder: file.subfolder, type: file.type ?? 'output' })
    try {
      const cap = file.kind === 'video' ? MAX_OUTPUT_VIDEO_BYTES : MAX_OUTPUT_IMAGE_BYTES
      const fetched = await fetchBytes(`/view?${query}`, signal, cap)
      signal?.throwIfAborted()
      if (!fetched.ok || fetched.bytes === undefined) return { reason: fetched.error ?? `HTTP ${fetched.status}` }
      return { bytes: fetched.bytes, mediaType: fetched.mediaType }
    } catch (error) {
      signal?.throwIfAborted()
      return { reason: error instanceof Error ? error.message : String(error) }
    }
  }
  
  /**
   * @param {{filename: string, subfolder: string, type?: string}} image
   * @param {AbortSignal} [signal]
   */
  async function downloadOutputImage(image, signal) {
    const output = await downloadOutput(image, signal)
    if ('reason' in output) return { reason: `could not read the image: ${output.reason}` }
    const mediaType = outputImageMediaType(image.filename, output.mediaType)
    if (mediaType === undefined) return { reason: 'the image is not PNG, JPEG, or WebP' }
    return { bytes: output.bytes, mediaType }
  }
  
  /**
   * Require the calling model route to declare image input, like `read_image`
   * does. An image block that a text-only adapter cannot serialize would fail
   * the next model request and take the run's text result down with it, so an
   * unknown route counts as negative and only the text is returned.
   * @param {any} exec - the tool execution carrying the calling agent.
   * @returns {Promise<string | null>} why images cannot be attached, or null when they can.
   */
  async function imageRouteRefusal(exec) {
    const routed = exec?.agent?.session?.requestHeader?.()?.config
    const provider = routed?.provider ?? exec?.agent?.options?.provider
    const model = routed?.model ?? exec?.agent?.options?.model
    const llm = ctx.get('llm')
    if (provider === undefined || model === undefined || llm === undefined) {
      return 'the current model route could not be resolved for image input, so only the file names are returned'
    }
    let info
    try {
      info = await llm.resolveModelInfo(provider, model, exec.signal)
    } catch {
      return 'the current model route could not be verified for image input, so only the file names are returned'
    }
    if (info?.inputModalities === undefined || !info.inputModalities.includes('image')) {
      return `model "${model}" does not declare image input, so only the file names are returned`
    }
    return null
  }

  return {
    rememberSubmission, claimRun, claimOwner, persistCancellation, cancelledRecord, readExecutionMeta,
    clearExecutionMeta: () => metaReads.clear(),
    wakeRun, pauseForRun, requireRun, recentRuns, readRun, refreshRun,
    runTool, cancelTool, cancelSessionRun, progressTool, outputsTool,
    runHasEnded, cancelReply,
    textOutput, runOutput, attachOutputImages, saveOutputFiles, downloadOutput, downloadOutputImage, imageRouteRefusal,
  }
}
