/**
 * Command channel between the Host tools and the panel's long-poll.
 *
 * `comfyui_edit`, `comfyui_screenshot` and `comfyui_workflow_load` each queue
 * one command for a session; the panel's long-poll takes it, applies it inside
 * the iframe, and posts the result back, because the editor can only be
 * mutated in the browser. Everything those three hops share — the per-session
 * queue, the parked waiters, the pending answers, receipt cache, and their
 * expiry — lives here, so a session's exit ends all of it through one call.
 *
 * A command moves through a small set of states. There is no claimed-vs-
 * executing handshake: once the panel takes a command it is `claimed`, and
 * only a receipt (or an honest `unknown`) closes it. Receipts are cached so a
 * late POST after the tool timed out can still record what happened; a
 * claimed timeout never tells the model to blindly retry.
 */

/**
 * @typedef {'queued' | 'claimed' | 'completed' | 'failed' | 'cancelled' | 'unknown'} CommandState
 * @typedef {{ id?: unknown, at?: unknown, connectionId?: unknown, kind?: unknown, [key: string]: unknown }} QueuedCommand
 * @typedef {{ ok: boolean, value?: any, error?: string | null, state?: CommandState, retryable?: boolean }} PanelAnswer
 * @typedef {{ body: { ok: boolean, command?: QueuedCommand | null, error?: string, editing?: boolean }, status: number }} PollResult
 * @typedef {{
 *   id: string,
 *   sessionId: string,
 *   connectionId: string | null,
 *   kind: string | null,
 *   state: CommandState,
 *   queuedAt: number,
 *   deadlineAt: number,
 *   claimedAt: number | null,
 *   finishedAt: number | null,
 *   result: PanelAnswer | null,
 * }} CommandRecord
 * @typedef {{
 *   ask: (sessionId: string, command: QueuedCommand & { id: string }, options: { timeoutMs: number, what: string, signal?: AbortSignal }) => Promise<PanelAnswer>,
 *   poll: (sessionId: string, options?: { timeoutMs?: number, signal?: AbortSignal, connectionId?: string }) => Promise<PollResult>,
 *   answer: (id: string, result: { ok?: unknown, value?: unknown, error?: unknown }, meta?: { sessionId?: string, connectionId?: string }) => { accepted: boolean, late: boolean, state: CommandState | null },
 *   status: (query: { sessionId?: string, id?: string, connectionId?: string }) => { ok: boolean, commands: CommandRecord[], error?: string },
 *   release: (sessionId: string) => void,
 *   close: () => void,
 *   connected: (sessionId: string) => boolean,
 *   waiting: (sessionId: string) => boolean,
 *   editingConnection: (sessionId: string) => string | null,
 * }} CommandChannel
 */

/** How long a queued command may wait for a panel before it is dropped. */
const COMMAND_TTL_MS = 60_000

/** How long a finished receipt stays in the Host cache. */
const RECEIPT_TTL_MS = 5 * 60_000

/** Upper bound on cached receipts across every session. */
const RECEIPT_CACHE_MAX = 128

/** How long an empty queue state may stay untouched before it is dropped. */
const QUEUE_IDLE_MS = 10 * 60_000

/** Upper bound on queue states kept in memory across every session. */
const MAX_QUEUES = 128

/**
 * Take the next command a panel can still act on.
 *
 * The queue is read through this rather than shifted directly because a command
 * whose tool call has already failed must not be applied later: a panel that
 * reconnects minutes afterwards would change the user's graph for an edit the
 * model reported as never delivered, and the result would be discarded.
 *
 * @param {QueuedCommand[]} queue - commands in arrival order, each stamped with `at`.
 * @param {number} [now] - current time; injectable so the expiry is testable.
 * @returns {QueuedCommand | null} the oldest live command, or `null` when every one has expired.
 */
export function takeCommand(queue, now = Date.now()) {
  while (queue.length > 0) {
    const command = queue.shift()
    const at = typeof command?.at === 'number' && Number.isFinite(command.at) ? command.at : now
    if (now - at <= COMMAND_TTL_MS) return command
  }
  return null
}

/**
 * Create the command channel the Host routes and tools share.
 *
 * @param {{ receiptTtlMs?: number, receiptCacheMax?: number, queueIdleMs?: number, maxQueues?: number }} [options] - optional cache bounds.
 * @returns {CommandChannel} the channel.
 */
export function createCommandChannel(options = {}) {
  const receiptTtlMs = Number.isFinite(options.receiptTtlMs) ? Math.max(1_000, options.receiptTtlMs) : RECEIPT_TTL_MS
  const receiptCacheMax = Number.isFinite(options.receiptCacheMax) ? Math.max(1, Math.floor(options.receiptCacheMax)) : RECEIPT_CACHE_MAX
  const queueIdleMs = Number.isFinite(options.queueIdleMs) ? Math.max(1_000, options.queueIdleMs) : QUEUE_IDLE_MS
  const maxQueues = Number.isFinite(options.maxQueues) ? Math.max(1, Math.floor(options.maxQueues)) : MAX_QUEUES

  /** @type {Map<string, { queue: QueuedCommand[], waiters: Array<{ resolve: (command: QueuedCommand | null) => void, connectionId: string | null }>, lastPollAt: number, connectionId: string | null, seenConnections: Set<string>, holderPollAt: number, holderGone: boolean }>} */
  const queues = new Map()
  /** @type {Map<string, { finish: (outcome: PanelAnswer | ((claimed: boolean) => Error | PanelAnswer)) => void, sessionId: string, record: CommandRecord }>} */
  const pending = new Map()
  /** @type {Map<string, CommandRecord>} */
  const receipts = new Map()
  let closed = false
  const closedMessage = 'The ComfyUI plugin was unloaded; reopen the panel and retry.'

  /**
   * Drop idle queue states so a long-lived Host does not keep one entry per
   * session id ever polled. A state with queued commands or parked waiters is
   * in use and stays; an empty state older than the idle window is gone.
   * @param {string} keepSessionId - the state the caller is about to use.
   * @param {number} [now] - current time; injectable so the expiry is testable.
   */
  function pruneQueues(keepSessionId, now = Date.now()) {
    for (const [sessionId, state] of queues) {
      if (sessionId === keepSessionId) continue
      if (state.queue.length > 0 || state.waiters.length > 0) continue
      if (now - state.lastPollAt < queueIdleMs) continue
      queues.delete(sessionId)
    }
    if (queues.size <= maxQueues) return
    /** @type {Array<[string, { queue: QueuedCommand[], waiters: Array<{ resolve: (command: QueuedCommand | null) => void, connectionId: string | null }>, lastPollAt: number, connectionId: string | null, seenConnections: Set<string>, holderPollAt: number, holderGone: boolean }]>} */
    const idle = []
    for (const [sessionId, state] of queues) {
      if (sessionId === keepSessionId) continue
      if (state.queue.length > 0 || state.waiters.length > 0) continue
      idle.push([sessionId, state])
    }
    idle.sort((left, right) => left[1].lastPollAt - right[1].lastPollAt)
    for (const [sessionId] of idle) {
      if (queues.size <= maxQueues) break
      queues.delete(sessionId)
    }
  }

  /**
   * @param {string} sessionId - the session whose panel polls.
   * @returns {{ queue: QueuedCommand[], waiters: Array<{ resolve: (command: QueuedCommand | null) => void, connectionId: string | null }>, lastPollAt: number, connectionId: string | null, seenConnections: Set<string>, holderPollAt: number, holderGone: boolean }} its queue state, created on first use.
   */
  function stateOf(sessionId) {
    pruneQueues(sessionId)
    let state = queues.get(sessionId)
    if (state === undefined) {
      state = { queue: [], waiters: [], lastPollAt: 0, connectionId: null, seenConnections: new Set(), holderPollAt: 0, holderGone: false }
      queues.set(sessionId, state)
    }
    return state
  }

  /**
   * Drop expired receipts and enforce the cache size bound.
   * @param {number} [now]
   */
  function pruneReceipts(now = Date.now()) {
    for (const [id, record] of receipts) {
      const finishedAt = record.finishedAt ?? record.queuedAt
      if (now - finishedAt > receiptTtlMs) receipts.delete(id)
    }
    if (receipts.size <= receiptCacheMax) return
    const ordered = [...receipts.entries()].sort((a, b) => (a[1].finishedAt ?? a[1].queuedAt) - (b[1].finishedAt ?? b[1].queuedAt))
    const excess = ordered.length - receiptCacheMax
    for (let i = 0; i < excess; i += 1) receipts.delete(ordered[i][0])
  }

  /**
   * @param {CommandRecord} record
   */
  function rememberReceipt(record) {
    pruneReceipts()
    receipts.set(record.id, record)
  }

  /**
   * @param {string} sessionId - the session whose panel should take the command.
   * @param {QueuedCommand & { id: string }} command - the command to hand over.
   */
  function enqueue(sessionId, command) {
    const state = stateOf(sessionId)
    // Prefer the connection that currently holds edit rights. An anonymous
    // waiter (older panel or a test that omits connectionId) may receive a
    // command only while no named connection holds edit rights.
    let index = -1
    if (state.connectionId !== null) {
      index = state.waiters.findIndex(waiter => waiter.connectionId === state.connectionId)
    } else {
      index = state.waiters.findIndex(waiter => waiter.connectionId === null)
    }
    if (index !== -1) {
      const [waiter] = state.waiters.splice(index, 1)
      waiter.resolve(command)
    } else {
      state.queue.push(command)
    }
  }

  /**
   * Drop a command the panel never picked up.
   *
   * @param {string} sessionId - the session the command was queued for.
   * @param {string} id - the command id to forget.
   * @returns {boolean} whether the command was still queued.
   */
  function drop(sessionId, id) {
    const queue = queues.get(sessionId)?.queue
    const index = queue?.findIndex(command => command.id === id) ?? -1
    if (index === -1) return false
    queue.splice(index, 1)
    return true
  }

  /**
   * Mark a command as claimed when a panel takes it from the queue.
   * @param {QueuedCommand | null} command
   * @param {string | null} connectionId
   */
  function markClaimed(command, connectionId) {
    if (command === null || typeof command.id !== 'string') return command
    const waiting = pending.get(command.id)
    if (waiting === undefined) return command
    const record = waiting.record
    if (record.state === 'queued') {
      record.state = 'claimed'
      record.claimedAt = Date.now()
      record.connectionId = typeof connectionId === 'string' && connectionId.length > 0
        ? connectionId
        : record.connectionId
    }
    return command
  }

  /**
   * Queue one command for a session's panel and wait for its result.
   *
   * Cancellation retracts an unclaimed command. Once handed to the panel,
   * a timeout or abort becomes `unknown`: the panel may already have acted,
   * so the model must not blindly retry.
   *
   * @param {string} sessionId - the session whose panel should answer.
   * @param {QueuedCommand & { id: string }} command - command body; its `id` correlates the result.
   * @param {{ timeoutMs: number, what: string, signal?: AbortSignal }} options - wait budget, operation name and caller cancellation.
   * @returns {Promise<PanelAnswer>} the panel's answer.
   */
  function ask(sessionId, command, { timeoutMs, what, signal }) {
    if (closed) return Promise.reject(new Error(closedMessage))
    if (signal?.aborted) return Promise.reject(new DOMException(`The ${what} was cancelled before it reached ComfyUI.`, 'AbortError'))
    const existing = receipts.get(command.id)
    if (existing?.result !== null && existing?.result !== undefined) {
      return Promise.resolve({ ...existing.result, state: existing.state })
    }
    return new Promise((resolve, reject) => {
      const queuedAt = Date.now()
      /** @type {CommandRecord} */
      const record = {
        id: command.id,
        sessionId,
        connectionId: null,
        kind: typeof command.kind === 'string' ? command.kind : (Array.isArray(command.operations) ? 'edit' : what),
        state: 'queued',
        queuedAt,
        deadlineAt: queuedAt + timeoutMs,
        claimedAt: null,
        finishedAt: null,
        result: null,
      }
      /** @param {PanelAnswer | ((claimed: boolean) => Error | PanelAnswer)} outcome */
      const finish = outcome => {
        pending.delete(command.id)
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        const claimed = !drop(sessionId, command.id) || record.state === 'claimed' || record.state === 'unknown'
        if (typeof outcome === 'function') {
          const next = outcome(claimed)
          if (next instanceof Error) {
            if (claimed && record.state !== 'completed' && record.state !== 'failed') {
              record.state = 'unknown'
              record.finishedAt = Date.now()
              record.result = {
                ok: false,
                value: null,
                error: next.message,
                state: 'unknown',
                retryable: false,
              }
              rememberReceipt(record)
            } else if (!claimed) {
              record.state = 'cancelled'
              record.finishedAt = Date.now()
              record.result = {
                ok: false,
                value: null,
                error: next.message,
                state: 'cancelled',
                retryable: true,
              }
              rememberReceipt(record)
            }
            reject(next)
            return
          }
          record.state = next.state ?? (next.ok === false ? 'failed' : 'completed')
          record.finishedAt = Date.now()
          record.result = next
          rememberReceipt(record)
          resolve(next)
          return
        }
        record.state = outcome.state ?? (outcome.ok === false ? 'failed' : 'completed')
        record.finishedAt = Date.now()
        record.result = outcome
        rememberReceipt(record)
        resolve(outcome)
      }
      const onAbort = () => finish(claimed => {
        if (claimed) {
          return {
            ok: false,
            value: null,
            error: `The ${what} was cancelled after the panel took it. The result is unknown; check the editor before deciding whether to retry.`,
            state: 'unknown',
            retryable: false,
          }
        }
        return new DOMException(`The ${what} was cancelled.`, 'AbortError')
      })
      const timer = setTimeout(() => finish(claimed => {
        if (claimed) {
          return {
            ok: false,
            value: null,
            error: `The ComfyUI panel did not confirm the ${what} in time. The result is unknown; check the editor before deciding whether to retry.`,
            state: 'unknown',
            retryable: false,
          }
        }
        return new Error(`The ComfyUI panel did not answer the ${what} in time.`)
      }), timeoutMs)
      pending.set(command.id, { finish, sessionId, record })
      signal?.addEventListener('abort', onAbort, { once: true })
      enqueue(sessionId, { ...command, at: typeof command.at === 'number' ? command.at : queuedAt })
    })
  }

  /**
   * Park a panel's long-poll until a command arrives, the budget runs out, or
   * the request aborts.
   *
   * @param {string} sessionId - the session whose panel is polling.
   * @param {{ timeoutMs?: number, signal?: AbortSignal, connectionId?: string }} [options] - the client's budget, clamped to 1-25 s, and the request's abort signal.
   * @returns {Promise<PollResult>} the response body and its HTTP status.
   */
  function poll(sessionId, options = {}) {
    if (closed) return Promise.resolve({ body: { ok: false, error: closedMessage }, status: 503 })
    if (options.signal?.aborted) return Promise.resolve({ body: { ok: false, error: 'poll aborted' }, status: 499 })
    const requested = typeof options.timeoutMs === 'number' && Number.isFinite(options.timeoutMs)
      ? options.timeoutMs
      : 20000
    const budget = Math.min(25000, Math.max(1000, requested))
    const connectionId = typeof options.connectionId === 'string' && options.connectionId.length > 0
      ? options.connectionId
      : null
    const state = stateOf(sessionId)
    state.lastPollAt = Date.now()
    if (connectionId !== null) {
      // A connection that has never polled this session is a newly opened
      // window and takes edit rights. A connection that already lost them does
      // not take them back just by polling again: both windows poll on a timer,
      // so "last poll wins" would bounce edit rights between them.
      // The previous holder can be replaced once it has gone: its poll was
      // aborted, or it has neither been parked nor polled for longer than a
      // poll cycle plus the gap before the next poll.
      const isNew = !state.seenConnections.has(connectionId)
      state.seenConnections.add(connectionId)
      if (state.seenConnections.size > 32) {
        const oldest = state.seenConnections.values().next().value
        if (oldest !== undefined && oldest !== state.connectionId) state.seenConnections.delete(oldest)
      }
      const holder = state.connectionId
      const holderParked = holder !== null && state.waiters.some(parked => parked.connectionId === holder)
      const holderFresh = holderParked || Date.now() - state.holderPollAt < 45_000
      const holderAvailable = holder === null || holder === connectionId || state.holderGone || !holderFresh
      if (holder !== connectionId && (isNew || holderAvailable)) {
        // Hand the rights over before resolving the old holder's parked waiters
        // so their replies are computed against the new owner.
        state.connectionId = connectionId
        state.holderGone = false
        const keep = []
        for (const parked of [...state.waiters]) {
          if (parked.connectionId === connectionId) keep.push(parked)
          else parked.resolve(null)
        }
        state.waiters = keep
      }
      if (state.connectionId === connectionId) {
        state.holderPollAt = Date.now()
        state.holderGone = false
      }
    }
    const eligible = state.connectionId === null || connectionId === state.connectionId
    const live = eligible ? markClaimed(takeCommand(state.queue), connectionId) : null
    const isEditing = () => connectionId !== null && state.connectionId === connectionId
    const editing = isEditing()
    if (live !== null) return Promise.resolve({ body: { ok: true, command: live, editing }, status: 200 })
    return new Promise(resolve => {
      let settled = false
      const finish = (body, status) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        options.signal?.removeEventListener('abort', onAbort)
        const index = state.waiters.indexOf(waiter)
        if (index !== -1) state.waiters.splice(index, 1)
        if (connectionId !== null && connectionId === state.connectionId) {
          state.holderPollAt = Date.now()
          // An aborted poll means this panel stopped listening. Another window
          // may take edit rights on its next poll instead of waiting out the
          // stale interval. A normal timeout is not a departure: the panel
          // polls again immediately.
          if (status === 499 && !state.waiters.some(parked => parked.connectionId === connectionId)) {
            state.holderGone = true
          }
        }
        // Edit rights may have moved to another panel while this poll was
        // parked; report the rights at settlement, not at parking time.
        const settledBody = body.ok === true ? { ...body, editing: isEditing() } : body
        resolve({ body: settledBody, status })
      }
      const timer = setTimeout(() => finish({ ok: true, command: null }, 200), budget)
      const waiter = {
        connectionId,
        resolve: command => {
          const claimed = markClaimed(command, connectionId)
          finish({ ok: true, command: claimed }, 200)
        },
      }
      state.waiters.push(waiter)
      const onAbort = () => finish({ ok: false, error: 'poll aborted' }, 499)
      options.signal?.addEventListener('abort', onAbort, { once: true })
    })
  }

  /**
   * Hand the panel's posted result to the tool call still waiting for it.
   * A late receipt after the Host timed out still updates the cache.
   *
   * @param {string} id - the command id the panel answers with.
   * @param {{ ok?: unknown, value?: unknown, error?: unknown }} result - the posted result.
   * @param {{ sessionId?: string, connectionId?: string }} [meta] - optional ownership checks.
   * @returns {{ accepted: boolean, late: boolean, state: CommandState | null }}
   */
  function answer(id, result, meta = {}) {
    const payload = {
      ok: result?.ok !== false,
      value: result?.value ?? null,
      error: typeof result?.error === 'string' ? result.error.slice(0, 2000) : null,
    }
    const waiting = pending.get(id)
    if (waiting !== undefined) {
      if (typeof meta.sessionId === 'string' && meta.sessionId.length > 0 && meta.sessionId !== waiting.sessionId) {
        return { accepted: false, late: false, state: waiting.record.state }
      }
      if (
        typeof meta.connectionId === 'string'
        && meta.connectionId.length > 0
        && waiting.record.connectionId !== null
        && waiting.record.connectionId !== meta.connectionId
      ) {
        return { accepted: false, late: false, state: waiting.record.state }
      }
      if (typeof meta.connectionId === 'string' && meta.connectionId.length > 0) {
        waiting.record.connectionId = meta.connectionId
      }
      const state = payload.ok ? 'completed' : 'failed'
      waiting.finish({ ...payload, state, retryable: false })
      return { accepted: true, late: false, state }
    }

    const cached = receipts.get(id)
    if (cached !== undefined) {
      if (typeof meta.sessionId === 'string' && meta.sessionId.length > 0 && meta.sessionId !== cached.sessionId) {
        return { accepted: false, late: true, state: cached.state }
      }
      if (
        typeof meta.connectionId === 'string'
        && meta.connectionId.length > 0
        && cached.connectionId !== null
        && cached.connectionId !== meta.connectionId
      ) {
        return { accepted: false, late: true, state: cached.state }
      }
      // Late receipt after timeout: prefer a concrete panel result over unknown.
      if (cached.state === 'unknown' || cached.result === null) {
        cached.state = payload.ok ? 'completed' : 'failed'
        cached.finishedAt = Date.now()
        cached.result = { ...payload, state: cached.state, retryable: false }
        if (typeof meta.connectionId === 'string' && meta.connectionId.length > 0) {
          cached.connectionId = meta.connectionId
        }
        rememberReceipt(cached)
        return { accepted: true, late: true, state: cached.state }
      }
      return { accepted: true, late: true, state: cached.state }
    }

    // Receipt for a command this Host never saw (restart). Cache what we can.
    if (typeof meta.sessionId === 'string' && meta.sessionId.length > 0) {
      const now = Date.now()
      /** @type {CommandRecord} */
      const record = {
        id,
        sessionId: meta.sessionId,
        connectionId: typeof meta.connectionId === 'string' ? meta.connectionId : null,
        kind: null,
        state: payload.ok ? 'completed' : 'failed',
        queuedAt: now,
        deadlineAt: now,
        claimedAt: now,
        finishedAt: now,
        result: { ...payload, state: payload.ok ? 'completed' : 'failed', retryable: false },
      }
      rememberReceipt(record)
      return { accepted: true, late: true, state: record.state }
    }
    return { accepted: false, late: false, state: null }
  }

  /**
   * Read command records for diagnostics and late reconciliation.
   * @param {{ sessionId?: string, id?: string, connectionId?: string }} query
   */
  function status(query = {}) {
    pruneReceipts()
    const id = typeof query.id === 'string' ? query.id : ''
    const sessionId = typeof query.sessionId === 'string' ? query.sessionId : ''
    const connectionId = typeof query.connectionId === 'string' ? query.connectionId : ''
    /** @type {CommandRecord[]} */
    const commands = []
    const seen = new Set()
    const push = record => {
      if (seen.has(record.id)) return
      if (id.length > 0 && record.id !== id) return
      if (sessionId.length > 0 && record.sessionId !== sessionId) return
      if (connectionId.length > 0 && record.connectionId !== connectionId) return
      seen.add(record.id)
      commands.push({ ...record, result: record.result === null ? null : { ...record.result } })
    }
    for (const waiting of pending.values()) push(waiting.record)
    for (const record of receipts.values()) push(record)
    commands.sort((a, b) => a.queuedAt - b.queuedAt)
    return { ok: true, commands }
  }

  /**
   * End everything the Host is still holding for a session whose agent went
   * away.
   *
   * @param {string} sessionId - the session whose agent was disposed.
   */
  function release(sessionId) {
    for (const waiting of pending.values()) {
      if (waiting.sessionId === sessionId) {
        waiting.finish(claimed => {
          if (claimed) {
            return {
              ok: false,
              value: null,
              error: 'The ComfyUI session closed after the panel took the command. The result is unknown; check the editor before deciding whether to retry.',
              state: 'unknown',
              retryable: false,
            }
          }
          return new Error('The ComfyUI session closed before the panel answered; open the tab again and retry.')
        })
      }
    }
    const state = queues.get(sessionId)
    if (state !== undefined) {
      for (const waiter of [...state.waiters]) waiter.resolve(null)
      queues.delete(sessionId)
    }
  }

  /** End outstanding Host and HTTP waits when the plugin unloads. */
  function close() {
    closed = true
    for (const waiting of pending.values()) {
      waiting.finish(claimed => {
        if (claimed) {
          return {
            ok: false,
            value: null,
            error: 'The ComfyUI plugin was unloaded after the panel took the command. The result is unknown; check the editor before deciding whether to retry.',
            state: 'unknown',
            retryable: false,
          }
        }
        return new Error(closedMessage)
      })
    }
    for (const state of queues.values()) {
      for (const waiter of [...state.waiters]) waiter.resolve(null)
    }
    queues.clear()
  }

  /**
   * The panel connection that currently holds edit rights, if any.
   * @param {string} sessionId
   * @returns {string | null}
   */
  function editingConnection(sessionId) {
    return queues.get(sessionId)?.connectionId ?? null
  }

  /**
   * Whether this session's panel is listening for commands.
   *
   * @param {string} sessionId - the session to ask about.
   * @returns {boolean} whether the panel is connected.
   */
  function connected(sessionId) {
    const state = queues.get(sessionId)
    if (state === undefined) return false
    if (state.waiters.length > 0) return true
    return Date.now() - state.lastPollAt <= 15000
  }

  /**
   * Whether a panel long-poll is parked right now.
   *
   * @param {string} sessionId - the session to ask about.
   * @returns {boolean} whether a poll is waiting for a command.
   */
  function waiting(sessionId) {
    const state = queues.get(sessionId)
    return state !== undefined && state.waiters.length > 0
  }

  return { ask, poll, answer, status, release, close, connected, waiting, editingConnection }
}
