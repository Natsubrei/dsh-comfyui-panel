/** ComfyUI API event mapping and run-bar helpers. */
/**
 * Whether a value is a Blob, whichever realm made it.
 *
 * `b_preview` dispatches a Blob created inside the iframe, where
 * `instanceof Blob` is false in the parent page. The toString tag and the
 * Blob methods are realm-independent.
 * @param {any} value - candidate.
 * @returns {boolean} whether the value is a Blob or a File.
 */
export function isBlob(value) {
  if (value === null || typeof value !== 'object') return false
  if (typeof value.size !== 'number' || typeof value.type !== 'string' || typeof value.slice !== 'function') return false
  const tag = Object.prototype.toString.call(value)
  return tag === '[object Blob]' || tag === '[object File]'
}
/**
 * Normalize a preview event payload.
 *
 * `b_preview` carries the Blob itself; `b_preview_with_metadata` carries
 * `{ blob, nodeId, promptId }`. Both reduce to one shape, and anything else
 * returns null instead of reaching `URL.createObjectURL`.
 * @param {any} payload - the event detail.
 * @returns {{ blob: Blob, nodeId: string | null, promptId: string | null } | null} preview, or null.
 */
export function readPreview(payload) {
  const id = value => (typeof value === 'string' && value.length > 0)
    ? value
    : (Number.isSafeInteger(value) ? String(value) : null)
  if (isBlob(payload)) return { blob: payload, nodeId: null, promptId: null }
  if (payload === null || typeof payload !== 'object') return null
  if (!isBlob(payload.blob)) return null
  return {
    blob: payload.blob,
    nodeId: id(payload.nodeId) ?? id(payload.node_id),
    promptId: id(payload.promptId) ?? id(payload.prompt_id),
  }
}
/**
 * Reduce ComfyUI's `progress_state` payload to one node's progress.
 *
 * The event maps every node in the prompt to its own `{ value, max,
 * state }`; the bar has room for one line, so the running node wins and
 * the lowest id breaks a tie. Without a running node the first node with a
 * usable `max` is used, because a state that finished between ticks still
 * says more than an empty bar.
 * @param {any} payload - `{ nodes: { <id>: { value, max, state } } }`.
 * @returns {{ node: string, value: number, max: number } | null} summary, or null.
 */
export function progressSummary(payload) {
  const nodes = payload?.nodes
  if (nodes === null || typeof nodes !== 'object') return null
  const candidates = []
  for (const [id, entry] of Object.entries(nodes)) {
    if (entry === null || typeof entry !== 'object') continue
    const value = Number(entry.value)
    const max = Number(entry.max)
    if (!Number.isFinite(value) || !Number.isFinite(max) || max <= 0) continue
    candidates.push({ node: String(id), value, max, running: entry.state === 'running' })
  }
  if (candidates.length === 0) return null
  const running = candidates.filter(candidate => candidate.running)
  const pool = running.length > 0 ? running : candidates
  pool.sort((left, right) => Number(left.node) - Number(right.node) || left.node.localeCompare(right.node))
  const chosen = pool[0]
  return { node: chosen.node, value: chosen.value, max: chosen.max }
}
/**
 * File names in an `executed` message, for the bar's tooltip.
 * @param {any} data - the message body.
 * @returns {string[]} file names, bounded.
 */
export function outputFiles(data) {
  const output = data?.output
  if (output === null || typeof output !== 'object') return []
  const files = []
  for (const entry of Object.values(output)) {
    if (!Array.isArray(entry)) continue
    for (const item of entry) {
      if (typeof item?.filename === 'string' && item.filename !== '') files.push(item.filename)
    }
  }
  return files.slice(0, 8)
}
export function emptyRun() {
  return {
    status: null,
    promptId: null,
    node: null,
    value: null,
    max: null,
    startedAt: null,
    files: [],
    preview: null,
    cancel: 'none',
  }
}
/**
 * One event in, the next run state out.
 *
 * Everything the bar shows about a run lives here: the prompt id Cancel
 * needs, node and step progress, the start time the elapsed seconds count
 * from, collected output names, the thumbnail, and the cancel phase.
 * Turning the preview Blob into a URL is the component's job, because that
 * is a browser effect rather than a state transition.
 * @param {any} run - current state, or null before the first event.
 * @param {any} event - a mapped editor event, or a local `preview` / `cancel` one.
 * @param {number} [now] - current time in milliseconds.
 * @returns {any} next state.
 */
export function applyRunEvent(run, event, now = Date.now()) {
  const base = run ?? emptyRun()
  const kind = event?.kind
  const eventPromptId = typeof event?.promptId === 'string' && event.promptId.length > 0 ? event.promptId : null
  const basePromptId = typeof base.promptId === 'string' && base.promptId.length > 0 ? base.promptId : null
  const settled = base.status === 'success' || base.status === 'error' || base.status === 'interrupted'
  const samePrompt = eventPromptId === null || basePromptId === null || eventPromptId === basePromptId
  // Once the bar belongs to prompt B, a late event from an earlier prompt A
  // must not overwrite B's progress, node, or terminal state. Only a new
  // execution_start may hand the bar to another prompt.
  if (basePromptId !== null && eventPromptId !== null && !samePrompt && kind !== 'execution_start') return run
  // A finished prompt stays finished: a progress receipt whose Host reply lands
  // after execution_success must not turn the bar back to running. Another
  // prompt id may still start a new run.
  if (settled && samePrompt) return run
  // Events without a prompt id (the shared socket's `executing` carries only a
  // node id) cannot prove ownership. They may advance an already confirmed
  // running run, but must never activate the bar from idle or reopen a run.
  if (eventPromptId === null) {
    if (base.status !== 'running') return run
    if (kind === 'execution_start') return run
  }
  switch (kind) {
    case 'execution_start':
      // A new prompt owns the bar: an older thumbnail and the previous
      // run's output names do not describe it.
      return { ...emptyRun(), status: 'running', promptId: event.promptId ?? null, startedAt: now }
    case 'executing': {
      if (event.node === null || event.node === undefined) return base
      const sameNode = base.node === event.node
      return {
        ...base,
        status: 'running',
        promptId: event.promptId ?? base.promptId,
        node: event.node,
        value: sameNode ? base.value : null,
        max: sameNode ? base.max : null,
        startedAt: typeof base.startedAt === 'number' ? base.startedAt : now,
      }
    }
    case 'progress':
    case 'progress_state':
      return {
        ...base,
        status: 'running',
        promptId: event.promptId ?? base.promptId,
        node: event.node ?? base.node,
        value: typeof event.value === 'number' ? event.value : base.value,
        max: typeof event.max === 'number' ? event.max : base.max,
        startedAt: typeof base.startedAt === 'number' ? base.startedAt : now,
      }
    case 'executed': {
      const files = Array.isArray(event.files) ? event.files : []
      const merged = files.length === 0 ? base.files : [...new Set([...base.files, ...files])]
      return {
        ...base,
        promptId: event.promptId ?? base.promptId,
        node: event.node ?? base.node,
        files: merged.slice(-8),
      }
    }
    case 'execution_success':
      return {
        ...base,
        status: 'success',
        promptId: event.promptId ?? base.promptId,
        value: null,
        max: null,
        preview: null,
        cancel: 'none',
      }
    case 'execution_error':
      return {
        ...base,
        status: 'error',
        promptId: event.promptId ?? base.promptId,
        node: event.node ?? (event.promptId && event.promptId !== base.promptId ? null : base.node),
        error: event.error ?? null,
        preview: null,
        cancel: 'none',
      }
    case 'execution_interrupted':
      return {
        ...base,
        status: 'interrupted',
        promptId: event.promptId ?? base.promptId,
        preview: null,
        cancel: 'none',
      }
    case 'preview': {
      const preview = readPreview(event.preview)
      if (preview === null) return base
      return { ...base, preview, promptId: preview.promptId ?? base.promptId }
    }
    case 'cancel':
      if (base.status !== 'running') return base
      return { ...base, cancel: event.state === 'busy' ? 'busy' : event.state === 'failed' ? 'failed' : 'none' }
    default:
      return base
  }
}
/**
 * The one line the bar shows for a run.
 *
 * Node and step progress come from `progress_state` (or `progress`), the
 * seconds from the recorded start time, and a failed Cancel replaces the
 * line. Empty when there is nothing to say, so the bar keeps its space.
 * @param {any} run - state from `applyRunEvent`.
 * @param {(key: string) => string} t - translator.
 * @param {number} [now] - current time in milliseconds.
 * @returns {string} label, possibly empty.
 */
export function runLabel(run, t, now = Date.now()) {
  if (run === null || run === undefined) return ''
  if (run.cancel === 'failed') return t('runCancelFailed')
  if (run.status === 'queued') return t('queued')
  if (run.status === 'running') {
    const parts = []
    if (run.node !== null && run.node !== undefined && String(run.node) !== '') {
      parts.push(t('runNode').replace('{{node}}', String(run.node)))
    }
    if (typeof run.value === 'number' && typeof run.max === 'number' && run.max > 0) {
      parts.push(`${run.value}/${run.max}`)
    }
    if (typeof run.startedAt === 'number' && Number.isFinite(run.startedAt)) {
      const seconds = Math.max(0, Math.floor((now - run.startedAt) / 1000))
      parts.push(t('runSeconds').replace('{{seconds}}', String(seconds)))
    }
    return parts.join(' · ')
  }
  if (run.status === 'error') return t('runFailed')
  if (run.status === 'interrupted') return t('runInterrupted')
  return ''
}
/**
 * The Cancel button's label: a request in flight replaces the verb.
 * @param {any} run - state from `applyRunEvent`.
 * @param {(key: string) => string} t - translator.
 * @returns {string} label.
 */
export function cancelLabel(run, t) {
  return run?.cancel === 'busy' ? t('runCancelling') : t('runCancel')
}
/**
 * Whether the Host's cancel reply means the run is (or may soon be) stopped.
 *
 * A 2xx alone is not enough: the Host answers `ok: true` even when the prompt
 * was absent or a queue delete could not be confirmed. Only these outcomes
 * arm the fallback timer and wait for the run's terminal event; anything else
 * must show the failure instead of pretending the run is cancelling.
 * @param {any} body - parsed JSON body of `/api/comfyui/cancel`.
 * @returns {boolean} true when the cancel took effect or is pending.
 */
export function cancelRequested(body) {
  if (body === null || typeof body !== 'object' || body.ok !== true) return false
  return body.cancelled === true
    || body.action === 'interrupt_requested'
    || body.action === 'settled'
    || body.pending === true
}
export const PANEL_EVENTS = [
  'status',
  'execution_start',
  'execution_cached',
  'executing',
  'progress',
  'executed',
  'execution_success',
  'execution_error',
  'execution_interrupted',
]

/** Event kinds the panel reads but the Host does not record. */
export const LOCAL_EVENTS = ['progress_state']

/**
 * Preview kinds carry a Blob. They feed the bar's thumbnail only; the
 * Host's event route takes JSON and has no use for the binary.
 */
export const PREVIEW_EVENTS = ['b_preview', 'b_preview_with_metadata']

/**
 * Reduce one event the editor's own bus delivered to the shape the Host
 * stores.
 *
 * The frontend dispatches these from the `api` object behind the iframe's
 * WebSocket, so the panel can read the same events the editor renders
 * instead of opening a socket of its own. The payload is not uniform:
 * `executing` carries only the node id, `status` only the queue state, and
 * everything else the raw message body. Kinds the panel does not use
 * return null, and `progress_state` is mapped for the bar only.
 */
export function mapApiEvent(kind, detail) {
  const data = detail !== null && typeof detail === 'object' ? detail : {}
  const promptId = typeof data.prompt_id === 'string' ? data.prompt_id : null
  const node = typeof data.node === 'string' ? data.node : null
  switch (kind) {
    case 'status':
      return { kind, queueRemaining: data?.exec_info?.queue_remaining ?? null }
    case 'executing':
      return { kind, promptId, node: typeof detail === 'string' ? detail : node }
    case 'progress':
      return { kind, promptId, node, value: data.value ?? null, max: data.max ?? null }
    case 'progress_state': {
      const summary = progressSummary(data)
      if (summary === null) return null
      return { kind, promptId, node: summary.node, value: summary.value, max: summary.max }
    }
    case 'executed':
      return { kind, promptId, node, files: outputFiles(data) }
    case 'execution_error':
      return {
        kind,
        promptId,
        node: typeof data.node_id === 'string' || Number.isSafeInteger(data.node_id) ? String(data.node_id) : node,
        error: typeof data.exception_message === 'string'
          ? data.exception_message
          : (typeof data.exception_type === 'string' ? data.exception_type : 'execution error'),
      }
    case 'execution_start':
    case 'execution_cached':
    case 'execution_success':
    case 'execution_interrupted':
      return { kind, promptId }
    default:
      return null
  }
}
/**
 * Start relaying one editor api's execution events to the panel.
 *
 * Returns a disposer that removes every listener again. Kept apart from the
 * effect so the wiring itself — every kind subscribed, the payload mapped,
 * the local kinds kept away from the Host, nothing left behind — is
 * testable without a DOM.
 */
export function relayEditorEvents(api, { applyEvent, postEvent }) {
  const listeners = []
  const listen = (kind, listener) => {
    try {
      api.addEventListener(kind, listener)
      listeners.push([kind, listener])
    } catch {
      // A frontend that refuses a listener name is not fatal: the panel
      // still syncs, only the progress readouts stay empty.
    }
  }
  for (const kind of PANEL_EVENTS) {
    listen(kind, event => {
      const mapped = mapApiEvent(kind, event?.detail)
      if (mapped === null) return
      // The event may belong to another session sharing this ComfyUI socket.
      // The Host is the only authority on ownership, so when it answers
      // asynchronously the bar waits for that answer before showing the event.
      // A synchronous postEvent (the legacy contract) still applies now.
      const result = postEvent(mapped)
      if (result !== null && typeof result === 'object' && typeof result.then === 'function') {
        void result.then(
          owned => { if (owned !== false) applyEvent(mapped) },
          () => {},
        )
      } else {
        applyEvent(mapped)
      }
    })
  }
  for (const kind of LOCAL_EVENTS) {
    listen(kind, event => {
      const mapped = mapApiEvent(kind, event?.detail)
      if (mapped !== null) applyEvent(mapped)
    })
  }
  for (const kind of PREVIEW_EVENTS) {
    listen(kind, event => {
      const preview = readPreview(event?.detail)
      if (preview !== null) applyEvent({ kind: 'preview', preview })
    })
  }
  return () => {
    for (const [kind, listener] of listeners) {
      try {
        api.removeEventListener(kind, listener)
      } catch {
        // The iframe reloaded: its realm, and the api with it, are gone.
      }
    }
  }
}
