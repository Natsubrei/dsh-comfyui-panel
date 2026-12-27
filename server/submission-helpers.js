/**
 * Submission correlation and pending-intent bookkeeping for lost `/prompt`
 * responses. Pure data matching plus bounded in-memory map helpers.
 */

/** @param {unknown} value */
function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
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
