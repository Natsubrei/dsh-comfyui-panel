/** Client-side event confirmation and throttling for the Host event route. */

/** How long a relayed event waits before its POST, and the minimum gap between POSTs. */
export const EVENT_RELAY_THROTTLE_MS = 200

/**
 * Kinds a burst may collapse to the latest copy. Anything else is a
 * different fact: `execution_success` followed by `status` must not
 * disappear, or the Host's run record stays `running` after the graph
 * has finished.
 */
const REPLACEABLE_RELAY_KINDS = new Set(['progress', 'status', 'executing'])

function canReplace(previous, next) {
  return previous.kind === next.kind && previous.promptId === next.promptId && REPLACEABLE_RELAY_KINDS.has(next.kind)
}

/**
 * Whether a prompt id can identify a run. Empty or non-string ids are treated
 * as absent rather than as a prompt that could be confirmed.
 * @param {any} event - a mapped event.
 * @returns {string | null} the prompt id, or null.
 */
function eventPromptId(event) {
  return typeof event?.promptId === 'string' && event.promptId.length > 0 ? event.promptId : null
}

/**
 * Confirm ownership from the Host's event-route reply.
 *
 * Only a successful HTTP reply carrying a readable JSON object that says both
 * `ok: true` and `owned: true` may confirm the event's prompt. A 502, a
 * missing or unparsable body, a refusal, or a network failure all fail closed:
 * treating an unreadable receipt as an acknowledgement is what let a failed
 * relay start the run bar for the wrong session.
 * @param {any} response - the fetch Response, or a response-like double.
 * @returns {Promise<boolean>} whether the Host explicitly confirmed ownership.
 */
export async function readEventReceipt(response) {
  if (response === null || typeof response !== 'object' || response.ok !== true) return false
  let body = null
  try {
    body = await response.json()
  } catch {
    return false
  }
  if (body === null || typeof body !== 'object') return false
  return body.ok === true && body.owned === true
}

/**
 * Create the panel's per-session event relay state.
 *
 * Reset removes queued and in-flight work, including replies for a previous
 * visit to the same session. Only the current prompt can receive local previews.
 * @param {{
 *   now?: () => number,
 *   setTimer?: (fn: () => void, ms: number) => any,
 *   clearTimer?: (timer: any) => void,
 *   throttleMs?: number,
 * }} [options] - clock and timer overrides for tests.
 * @returns {{ post: (input: { sessionId: string | null | undefined, event: any, send: (sessionId: string, event: any) => Promise<any> }) => Promise<boolean>, reset: () => void, hasConfirmedPrompt: (promptId: string | null | undefined) => boolean }} relay state.
 */
export function createEventRelay(options = {}) {
  const now = options.now ?? Date.now
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = options.clearTimer ?? (timer => clearTimeout(timer))
  const throttleMs = options.throttleMs ?? EVENT_RELAY_THROTTLE_MS
  let timer = null
  let sentAt = 0
  let pending = null
  let confirmed = null
  const inflight = new Set()

  // Send immediately but publish in socket order. In particular, a slow
  // execution_start must not replace a newer prompt whose reply arrived first.
  async function dispatch(job) {
    inflight.add(job)
    try {
      job.owned = await readEventReceipt(await job.send(job.sessionId, job.event))
    } catch {
      job.owned = false
    }
    if (!inflight.has(job)) return
    for (const ready of inflight) {
      if (ready.owned === undefined) break
      inflight.delete(ready)
      const id = eventPromptId(ready.event)
      if (ready.owned && id !== null) confirmed = id
      ready.resolve(ready.owned)
    }
  }

  /**
   * @param {{ sessionId: string | null | undefined, event: any, send: (sessionId: string, event: any) => Promise<any> }} input
   * @returns {Promise<boolean>}
   */
  function post({ sessionId, event, send }) {
    if (!sessionId || typeof send !== 'function') return Promise.resolve(false)
    return new Promise(resolve => {
      if (pending) {
        if (canReplace(pending.event, event)) pending.resolve(false)
        else void dispatch(pending)
      }
      pending = { sessionId, event, send, resolve }
      if (timer !== null) return
      timer = setTimer(() => {
        timer = null
        const job = pending
        pending = null
        sentAt = now()
        if (job) void dispatch(job)
      }, Math.max(0, throttleMs - (now() - sentAt)))
    })
  }

  function reset() {
    if (timer !== null) clearTimer(timer)
    timer = null
    pending?.resolve(false)
    pending = null
    sentAt = 0
    confirmed = null
    for (const job of inflight) job.resolve(false)
    inflight.clear()
  }

  return { post, reset, hasConfirmedPrompt: id => confirmed !== null && confirmed === id }
}
