/**
 * Host-side execution state for prompts owned by a session. The panel receives
 * execution events while its socket is open. Queue and history polling can
 * follow the same prompt after the panel closes.
 */

/** Outcomes confirmed by history or by verifying deletion from the queue. */
export const SETTLED_RUN_STATUSES = new Set(['completed', 'error', 'interrupted', 'cancelled'])

/** Statuses that end the automatic watch. An explicit refresh can recover a lost run. */
export const TERMINAL_RUN_STATUSES = new Set([...SETTLED_RUN_STATUSES, 'lost'])

/** One queue or history read. */
const PROBE_TIMEOUT_MS = 2500

/** Soft reuse window for concurrent `/queue` probes. Cancel verification bypasses it. */
const QUEUE_CACHE_MS = 400

/**
 * @typedef {object} RunRecord
 * @property {string} promptId
 * @property {string} status
 * @property {number | null} startedAt
 * @property {number} updatedAt
 * @property {string | null} node
 * @property {number | null} value
 * @property {number | null} max
 * @property {string | null} error
 * @property {'confirmed' | 'unreachable' | 'missing'} [observation] - the latest upstream check.
 * @property {any} outputs - the history `outputs` once the run settles, else null.
 */

/**
 * @typedef {object} RunEntry
 * @property {string | null} sessionId
 * @property {RunRecord} record
 * @property {number | null} unconfirmedSince
 * @property {any} timer
 * @property {string} signature
 * @property {Promise<void>} chain
 */

/**
 * @typedef {object} RunTrackerOptions
 * @property {(path: string, timeoutMs: number) => Promise<{ ok: boolean, status: number, data: any, error?: string }>} fetchJson - one read of the ComfyUI upstream.
 * @property {number} [intervalMs] - delay between polls (default 2000).
 * @property {number} [maxMs] - how long probes can go without confirming a prompt (default 30 minutes).
 * @property {number} [queueCacheMs] - soft reuse window for shared `/queue` reads (default 400). Cancel verification bypasses it.
 * @property {number} [maxEntries] - cap on retained run records (default 50). After a run settles, the oldest terminal entries are dropped while the map is over the cap; the run that just settled and runs still being polled stay.
 * @property {() => number} [now] - clock, injectable for tests.
 * @property {(fn: () => void, ms: number) => any} [setTimer] - timer, injectable for tests.
 * @property {(handle: any) => void} [clearTimer] - timer cancellation, injectable for tests.
 * @property {(record: RunRecord, sessionId: string | null) => void} [onChange] - called when a record's observed state changes. `sessionId` is the session passed to `watch`, or null after `forget`.
 */

/**
 * @typedef {object} RunTracker
 * @property {(sessionId: string, promptId: string, restoring?: boolean) => void} watch - watch an accepted prompt or restore one whose state is unknown.
 * @property {(sessionId: string) => void} forget - clear that session's association. Polling continues; later `onChange` calls pass a null session id.
 * @property {(promptId: string, confirmDeletion?: () => boolean) => Promise<RunRecord | null>} refresh - poll now and resume watching if a lost prompt is back in the queue. A pending deletion can be confirmed when both queue and history are empty for the prompt.
 * @property {(promptId: string) => RunRecord | null} snapshot - the last observed record, without polling. A terminal record may have been dropped by the `maxEntries` cap.
 * @property {() => void} stop - cancel every timer.
 */

/**
 * Create the poller that follows the prompts this plugin queued.
 * @param {RunTrackerOptions} options - the upstream reader plus optional clock and timers.
 * @returns {RunTracker} the tracker.
 */
export function createRunTracker(options) {
  const {
    fetchJson,
    intervalMs = 2000,
    maxMs = 30 * 60 * 1000,
    queueCacheMs = QUEUE_CACHE_MS,
    maxEntries = 50,
    now = () => Date.now(),
    setTimer = (fn, ms) => setTimeout(fn, ms),
    clearTimer = handle => clearTimeout(handle),
    onChange = () => {},
  } = options ?? {}
  if (typeof fetchJson !== 'function') throw new TypeError('createRunTracker requires a fetchJson function')

  /** @type {Map<string, RunEntry>} */
  const entries = new Map()
  let stopped = false
  /** @type {Promise<{ ok: boolean, status: number, data: any, error?: string }> | null} */
  let queueInflight = null
  let queueSeq = 0
  /** @type {{ at: number, result: { ok: boolean, status: number, data: any, error?: string } } | null} */
  let queueCached = null

  /**
   * @param {string} sessionId - the session that queued the prompt.
   * @param {string} promptId - the prompt id ComfyUI returned.
   * @param {boolean} [restoring] - the current state must be read from ComfyUI.
   */
  function watch(sessionId, promptId, restoring = false) {
    if (stopped) return
    if (typeof sessionId !== 'string' || sessionId.length === 0) return
    if (typeof promptId !== 'string' || promptId.length === 0) return
    if (entries.has(promptId)) return
    const at = now()
    /** @type {RunRecord} */
    const record = {
      promptId,
      status: restoring ? 'unknown' : 'queued',
      startedAt: null,
      updatedAt: at,
      node: null,
      value: null,
      max: null,
      error: null,
      outputs: null,
    }
    const entry = {
      sessionId,
      record,
      unconfirmedSince: null,
      timer: null,
      signature: '',
      chain: Promise.resolve(),
    }
    entries.set(promptId, entry)
    // The run exists as "queued" from the moment ComfyUI accepted it, so the
    // session record is written before the first poll, not two seconds later.
    publish(entry)
    schedule(entry)
  }

  /**
   * Drop the session association for every prompt that session queued.
   *
   * Polling continues until the prompt settles or cannot be confirmed within
   * the budget. Later `onChange` calls for those prompts pass `null`.
   * `snapshot` and `refresh` still return the record, and a second `watch`
   * of the same prompt stays a no-op.
   * @param {string} sessionId - the session whose prompts should stop naming it.
   * @returns {void}
   */
  function forget(sessionId) {
    if (typeof sessionId !== 'string' || sessionId.length === 0) return
    for (const entry of entries.values()) {
      if (entry.sessionId === sessionId) entry.sessionId = null
    }
  }

  /**
   * Bring one watched run up to date without waiting for its timer.
   * @param {string} promptId - the prompt to poll.
   * @param {() => boolean} [confirmDeletion] - may the caller confirm an absent prompt was deleted while queued?
   * @returns {Promise<RunRecord | null>} the record after the poll, or null when this prompt was never watched.
   */
  async function refresh(promptId, confirmDeletion) {
    const entry = entries.get(promptId)
    if (entry === undefined) return null
    if (!stopped && !SETTLED_RUN_STATUSES.has(entry.record.status)) {
      await enqueue(entry, { manual: true, confirmDeletion }).catch(() => {})
    }
    return clone(entry.record)
  }

  /**
   * @param {string} promptId - the prompt to read.
   * @returns {RunRecord | null} the last observed record, or null when unknown.
   */
  function snapshot(promptId) {
    const entry = entries.get(promptId)
    return entry === undefined ? null : clone(entry.record)
  }

  /** Cancel every pending poll. Records stay readable through `snapshot`. */
  function stop() {
    stopped = true
    for (const entry of entries.values()) {
      if (entry.timer === null) continue
      clearTimer(entry.timer)
      entry.timer = null
    }
  }

  /**
   * Serialize work for one prompt: a timer tick and a `refresh` must not read
   * the upstream at the same time and overwrite each other's result.
   * @param {RunEntry} entry - the watched run.
   * @param {{ manual?: boolean, confirmDeletion?: () => boolean }} [options] - explicit refresh and deletion checks.
   * @returns {Promise<void>} the queued probe.
   */
  function enqueue(entry, options) {
    const next = entry.chain.then(() => probe(entry, options))
    entry.chain = next.then(() => undefined, () => undefined)
    return next
  }

  /**
   * @param {RunEntry} entry - the watched run.
   */
  function schedule(entry) {
    if (stopped || TERMINAL_RUN_STATUSES.has(entry.record.status) || entry.timer !== null) return
    entry.timer = setTimer(() => {
      entry.timer = null
      void enqueue(entry)
        .catch(() => {})
        .finally(() => { schedule(entry) })
    }, intervalMs)
  }

  /**
   * One poll: queue first, history only when the prompt is in neither queue.
   * @param {RunEntry} entry - the watched run.
   * @param {{ manual?: boolean, confirmDeletion?: () => boolean }} [options]
   */
  async function probe(entry, { manual = false, confirmDeletion } = {}) {
    const record = entry.record
    if (stopped || (manual ? SETTLED_RUN_STATUSES : TERMINAL_RUN_STATUSES).has(record.status)) return
    const at = now()
    record.updatedAt = at
    // Explicit refresh and cancel verification must see the live queue, not a soft cache.
    const queue = await readQueue({ fresh: manual || typeof confirmDeletion === 'function' })
    if (stopped) return
    if (queue.ok !== true || !isQueue(queue.data)) {
      unconfirmed(entry, queue.error ?? (queue.ok ? 'Invalid ComfyUI queue' : `HTTP ${queue.status}`))
      return
    }
    const location = queueLocation(queue.data, record.promptId)
    if (location !== null) {
      const resuming = record.status === 'lost'
      entry.unconfirmedSince = null
      if (location === 'running') record.startedAt ??= at
      record.status = record.startedAt === null ? location : 'running'
      record.observation = 'confirmed'
      record.error = null
      publish(entry)
      if (resuming) schedule(entry)
      return
    }
    const history = await read(`/history/${encodeURIComponent(record.promptId)}`)
    if (stopped) return
    if (history.ok !== true || !isObject(history.data)) {
      unconfirmed(entry, history.error ?? (history.ok ? 'Invalid ComfyUI history' : `HTTP ${history.status}`))
      return
    }
    const settled = history.data[record.promptId]
    if (isObject(settled)) {
      record.outputs = settled.outputs ?? null
      record.status = historyStatus(settled.status)
      record.observation = 'confirmed'
      if (record.status === 'error') {
        const details = historyError(settled.status)
        record.node = details.node
        record.error = details.error
      } else {
        record.error = null
      }
      finish(entry)
      return
    }
    // A normal absence can be temporary. After deleting a pending prompt,
    // absence from both endpoints confirms deletion if it never ran.
    if (!Object.hasOwn(history.data, record.promptId) && record.startedAt === null && confirmDeletion?.() === true) {
      record.status = 'cancelled'
      record.observation = 'confirmed'
      record.error = null
      finish(entry)
    } else {
      unconfirmed(entry, null)
    }
  }

  /**
   * @param {RunEntry} entry - the run this probe could not confirm.
   * @param {string | null} error - a read error, if any.
   */
  function unconfirmed(entry, error) {
    const record = entry.record
    record.error = error
    record.observation = error === null ? 'missing' : 'unreachable'
    entry.unconfirmedSince ??= record.updatedAt
    if (record.updatedAt - entry.unconfirmedSince >= maxMs) {
      record.status = 'lost'
      finish(entry)
    } else {
      publish(entry)
    }
  }

  /**
   * @param {RunEntry} entry - the watched run that settled or was lost.
   */
  function finish(entry) {
    if (entry.timer !== null) {
      clearTimer(entry.timer)
      entry.timer = null
    }
    publish(entry)
    evict(entry)
  }

  /**
   * Bound the records kept for the Host's lifetime. `snapshot` returns null
   * for a dropped prompt; runs still being polled and the run that just
   * settled are never dropped here, so a caller polling it keeps its result.
   * @param {RunEntry} keep - the run that just became terminal.
   */
  function evict(keep) {
    if (entries.size <= maxEntries) return
    for (const [promptId, entry] of entries) {
      if (entries.size <= maxEntries) break
      if (entry === keep || !TERMINAL_RUN_STATUSES.has(entry.record.status)) continue
      entries.delete(promptId)
    }
  }

  /**
   * Tell the listener about a change the session record cares about. `updatedAt`
   * moves on every probe; the signature keeps a quiet tick from rewriting the
   * record.
   * @param {RunEntry} entry - the watched run.
   */
  function publish(entry) {
    const signature = JSON.stringify([entry.record.status, entry.record.observation, entry.record.startedAt, entry.record.error, entry.record.outputs])
    if (signature === entry.signature) return
    entry.signature = signature
    try {
      onChange(clone(entry.record), entry.sessionId)
    } catch {
      // A listener must not stop the poll loop.
    }
  }

  /**
   * Shared `/queue` read: one in-flight promise plus a short cache so concurrent
   * watches do not stampede ComfyUI. Pass `fresh: true` to bypass both (cancel).
   * @param {{ fresh?: boolean }} [options]
   * @returns {Promise<{ ok: boolean, status: number, data: any, error?: string }>}
   */
  async function readQueue(options = {}) {
    const fresh = options.fresh === true
    const at = now()
    if (!fresh && queueCached !== null && at - queueCached.at < queueCacheMs) {
      return queueCached.result
    }
    if (!fresh && queueInflight !== null) return queueInflight
    const seq = ++queueSeq
    const pending = read('/queue').then(result => {
      // A slower earlier read must not replace a newer fresh read.
      if (seq === queueSeq) queueCached = { at: now(), result }
      if (queueInflight === pending) queueInflight = null
      return result
    })
    if (!fresh) queueInflight = pending
    return pending
  }

  /**
   * @param {string} path - upstream path.
   * @returns {Promise<{ ok: boolean, status: number, data: any, error?: string }>} the read, with a rejection folded into `ok: false`.
   */
  async function read(path) {
    try {
      return await fetchJson(path, PROBE_TIMEOUT_MS)
    } catch (error) {
      return { ok: false, status: 0, data: null, error: error instanceof Error ? error.message : String(error) }
    }
  }

  return {
    watch,
    forget,
    refresh,
    snapshot,
    stop,
  }
}

/** Return a copy: a reader must not be able to mutate the tracked record. */
function clone(record) {
  return /** @type {RunRecord} */ (JSON.parse(JSON.stringify(record)))
}

/**
 * @param {any} data - a `/queue` body.
 * @param {string} promptId - the prompt to find.
 * @returns {'running' | 'queued' | null} where the prompt is, or null when it is in neither list.
 */
function queueLocation(data, promptId) {
  if (!isObject(data)) return null
  if (queueHas(data.queue_running, promptId)) return 'running'
  if (queueHas(data.queue_pending, promptId)) return 'queued'
  return null
}

/** @param {any} data - a `/queue` response body. */
export function isQueue(data) {
  return isObject(data) && Array.isArray(data.queue_running) && Array.isArray(data.queue_pending)
}

/**
 * ComfyUI queue entries are `[number, prompt_id, prompt, extra_data, outputs]`.
 * @param {any} list - `queue_running` or `queue_pending`.
 * @param {string} promptId - the prompt to find.
 */
export function queuePrompt(list, promptId) {
  return Array.isArray(list) ? list.find(entry => Array.isArray(entry) && entry[1] === promptId) ?? null : null
}

/**
 * @param {any} list - `queue_running` or `queue_pending`.
 * @param {string} promptId - the prompt to find.
 */
export function queueHas(list, promptId) {
  return queuePrompt(list, promptId) !== null
}

/**
 * Map a history status to the tracker's vocabulary: a success is `completed`,
 * an interruption is `interrupted`, any other error is `error`.
 * @param {any} status - the history `status` object.
 * @returns {string} the run status.
 */
export function historyStatus(status) {
  if (!isObject(status) || status.status_str !== 'error') return 'completed'
  return Array.isArray(status.messages) && status.messages.some(message => Array.isArray(message) && message[0] === 'execution_interrupted')
    ? 'interrupted'
    : 'error'
}

/**
 * @param {any} status - the history `status` object.
 * @returns {{node: string | null, error: string}} the failing node and exception.
 */
export function historyError(status) {
  const messages = isObject(status) && Array.isArray(status.messages) ? status.messages : []
  const data = messages.find(message => Array.isArray(message) && message[0] === 'execution_error')?.[1]
  const id = data?.node_id
  const node = typeof id === 'string' || Number.isSafeInteger(id) ? String(id) : null
  const text = data?.exception_message || data?.exception_type
  return { node, error: typeof text === 'string' && text !== '' ? text.slice(0, 2000) : 'ComfyUI reported status_str "error"' }
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
