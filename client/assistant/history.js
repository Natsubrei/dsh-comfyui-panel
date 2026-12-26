/** Assistant transcript folding, queue view and the session follow loop. */

import { toolDetail } from './tools.js'
import { parseClientQuestions, questionAnswersMatching, questionRecord } from './questions.js'

/** @typedef {import('../../server/desk.js').DeskRow & { messageId?: string }} DockTranscriptRow */
/** @typedef {{ cursor: number, running: boolean, queue: readonly any[] | null }} DockSessionState */
/** @typedef {{ seq: number, running: boolean }} DockTurn */
/** @typedef {{ id: string, text: string, accepted: boolean }} DockSubmission */
/** @typedef {{ rows: DockTranscriptRow[], queue: DockTranscriptRow[], live: string, running: boolean, reconnecting: boolean, truncated: boolean, observed: Set<string> }} DockView */

const DOCK_HISTORY_LIMIT = 40
export const dockTurnLabels = new Map([
  ['error', 'assistantTurnFailed'], ['aborted', 'assistantTurnAborted'],
  ['blocked', 'assistantTurnBlocked'], ['interrupted', 'assistantTurnInterrupted'],
  ['max-tokens', 'assistantTurnMaxTokens'],
])

/** @param {unknown} content - DSH message blocks. */
function dockText(content) {
  return Array.isArray(content) ? content
    .filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text).join('\n').trim() : ''
}

/**
 * Image attachments a tool result carried. At most four, the same cap the
 * run tools use. The reference is kept whole so the session can read it.
 * @param {unknown} content - DSH message blocks.
 * @returns {object[]} image references.
 */
function dockImages(content) {
  if (!Array.isArray(content)) return []
  /** @type {object[]} */
  const images = []
  for (const block of content) {
    const attachment = block?.type === 'image' ? block.attachment : null
    if (attachment === null || typeof attachment !== 'object') continue
    if (typeof attachment.attachmentId !== 'string' || attachment.attachmentId === '') continue
    if (typeof attachment.mediaType !== 'string' || !attachment.mediaType.startsWith('image/')) continue
    images.push(attachment)
    if (images.length === 4) break
  }
  return images
}

/**
 * @param {any} row - the question row being finished.
 * @param {any} data - `tool/result` data.
 */
function paintClientQuestionResult(row, data) {
  const message = data.message
  const code = data.error?.code ?? message?.error?.code
  if (code === 'TOOL_OUTCOME_UNKNOWN') {
    row.questionState = 'continued'
    if (row.status !== 'error') row.status = 'done'
    delete row.result
    return
  }
  const text = dockText(message?.content)
  let parsed = null
  if (text !== '') {
    try { parsed = JSON.parse(text) } catch { parsed = null }
  }
  if (questionRecord(parsed) && parsed.pending === true) {
    row.questionState = 'continued'
    if (row.status !== 'error') row.status = 'done'
    delete row.result
    return
  }
  const errored = data.isError === true || message?.isError === true
  if (!errored && Array.isArray(row.questions)) {
    const answers = questionAnswersMatching(row.questions, parsed)
    if (answers !== null) {
      row.questionState = 'settled'
      row.answers = answers
      row.status = 'done'
      delete row.result
      return
    }
  }
  if (errored) row.questionState = 'error'
}

/**
 * Fold one follow generation. A new snapshot replaces both the durable
 * window and the transient attempt, even when the Host revision restarts.
 */
export function createDockHistory() {
  /** @type {DockTranscriptRow[]} */
  let rows = []
  /** @type {Map<string, DockTranscriptRow>} */
  const calls = new Map()
  /** @type {Set<string>} */
  const observed = new Set()
  /** @type {DockTurn | null} */
  let turn = null
  let cursor = -1
  let truncated = false
  /** @type {number | undefined} */
  let revision
  /** @type {{ id: string, turn: number, step: number, after: number, next: number, text: string, settlement?: { seq: number, type: string } } | null} */
  let attempt = null

  const remember = id => {
    if (typeof id !== 'string') return
    observed.add(id)
    if (observed.size > DOCK_HISTORY_LIMIT) observed.delete(observed.values().next().value)
  }

  /** @param {any} event - one durable DSH session event. */
  function append(event) {
    const { data, seq, time } = event
    if (data === null || typeof data !== 'object') return
    /** @type {DockTranscriptRow | undefined} */
    let row
    if (event.type === 'turn/start' || event.type === 'turn/end') {
      turn = { seq, running: event.type === 'turn/start' }
      const status = typeof data.reason === 'string' ? data.reason : data.reason?.kind
      if (!turn.running && dockTurnLabels.has(status)) {
        row = { id: String(seq), role: 'turn', status, text: typeof data.reason?.error?.message === 'string' ? data.reason.error.message : '' }
      }
    } else if (event.type === 'agent/inbox/spliced' && Array.isArray(data.inserted)) {
      for (const item of data.inserted) remember(item?.source?.kind === 'user' ? item.source.rpcId : undefined)
    } else if (event.type === 'user/message' || event.type === 'assistant/message') {
      const message = data.message ?? data
      const isUser = event.type === 'user/message'
      if (isUser && message.source?.kind === 'user-question-reply') {
        const callId = message.source.callId
        if (typeof callId === 'string') {
          const text = dockText(message.content)
          let parsed = null
          if (text !== '') {
            try { parsed = JSON.parse(text) } catch { parsed = null }
          }
          rows = rows.map(item => {
            if (item.callId !== callId || !Array.isArray(item.questions)) return item
            const answers = questionAnswersMatching(item.questions, parsed) ?? []
            return {
              ...item, questionState: 'settled', answers,
              status: item.status === 'error' ? item.status : 'done',
            }
          })
        }
        return
      }
      if (isUser && message.source?.kind !== 'user') return
      const rpcId = isUser ? message.source?.rpcId : undefined
      remember(rpcId)
      const text = dockText(message.content)
      const images = dockImages(message.content)
      if (text === '' && !images.length) return
      row = { id: String(seq), role: isUser ? 'user' : 'assistant', text }
      if (images.length) row.images = images
      if (typeof rpcId === 'string') row.rpcId = rpcId
      if (isUser && typeof message.id === 'string') row.messageId = message.id
      if (!isUser && typeof data.usage?.outputTokens === 'number') row.tokens = data.usage.outputTokens
    } else if (event.type === 'tool/call') {
      const name = typeof data.name === 'string' && data.name.length > 0 ? data.name : 'tool'
      row = { id: String(seq), role: 'tool', name, text: name, status: 'running' }
      if (typeof data.callId === 'string' && data.callId !== '') row.callId = data.callId
      const args = toolDetail(data.arguments)
      if (args !== '' && !/^\{\s*\}$/u.test(args)) row.args = args
      if (name === 'ask_user_question') {
        const questions = parseClientQuestions(data.arguments)
        if (questions !== null) {
          row.questions = questions
          row.questionState = 'open'
          delete row.args
        }
      }
      if (typeof data.callId === 'string') calls.set(data.callId, row)
    } else if (event.type === 'tool/result') {
      const callId = data.toolCallId ?? data.message?.toolCallId ?? data.message?.source?.callId
      const call = calls.get(callId)
      if (call === undefined) return
      const result = toolDetail(dockText(data.message?.content) || data.error?.message || data.message?.error?.message || '')
      const images = dockImages(data.message?.content)
      const status = data.isError === true || data.message?.isError === true ? 'error' : 'done'
      const duration = typeof time === 'number' && typeof call.at === 'number' && time >= call.at
        ? { durationMs: time - call.at } : {}
      const finished = {
        ...call, ...duration, status,
        ...(result === '' ? {} : { result }),
        ...(images.length === 0 ? {} : { images }),
      }
      if (Array.isArray(finished.questions)) paintClientQuestionResult(finished, data)
      rows = rows.map(item => item === call ? finished : item)
      calls.delete(callId)
    }
    if (row === undefined) return
    if (typeof time === 'number') row.at = time
    rows.push(row)
    if (rows.length > DOCK_HISTORY_LIMIT) {
      const first = rows.shift()
      truncated = true
      for (const [id, call] of calls) if (call === first) calls.delete(id)
    }
  }

  /** @param {any} frame - one DSH session.follow frame. */
  function accept(frame) {
    if (frame.type === 'snapshot') {
      rows = []
      calls.clear()
      observed.clear()
      turn = null
      cursor = frame.cursor
      truncated = frame.hasMore === true
      for (const record of frame.records) if (record.type === 'event') append(record.event)
      revision = frame.assistantStream?.revision
      const active = frame.assistantStream?.activeAttempt
      attempt = active === undefined ? null : {
        id: active.attemptId, turn: active.turn, step: active.step, after: active.startedAfterSeq, next: active.nextIndex,
        text: active.stream.map(member => {
          if (member.type === 'text-chunks') return member.texts.join('')
          return member.type === 'chunk' && member.chunk?.type === 'text-delta' ? member.chunk.text : ''
        }).join(''),
      }
    } else if (frame.type === 'event') {
      const event = frame.event
      if (event.seq <= cursor) return
      if (event.seq !== cursor + 1) throw new Error('Session event sequence skipped')
      cursor = event.seq
      if (attempt !== null && (event.type === 'assistant/attempt' || event.type === 'assistant/message') &&
        event.seq > attempt.after && event.data?.turn === attempt.turn && event.data?.step === attempt.step &&
        (event.type !== 'assistant/message' || typeof event.surfaceOp !== 'object')) {
        attempt.settlement = { seq: event.seq, type: event.type }
        attempt.text = ''
      }
      append(event)
    } else if (frame.type === 'assistant-stream') {
      const live = frame.frame
      if (live.revision !== (revision ?? 0) + 1) throw new Error('Assistant stream revision skipped')
      revision = live.revision
      if (live.type === 'start') {
        if (attempt !== null) throw new Error('Assistant stream attempt did not end')
        attempt = { id: live.attemptId, turn: live.turn, step: live.step, after: live.startedAfterSeq, next: 0, text: '' }
      } else if (attempt !== null && attempt.id === live.attemptId) {
        if (live.index !== attempt.next) throw new Error('Assistant stream chunk skipped')
        if (live.type === 'chunk') {
          attempt.next += 1
          if (live.chunk?.type === 'text-delta') attempt.text += live.chunk.text
        } else if (live.type === 'end') {
          if (live.outcome.kind === 'committed' &&
            (live.outcome.seq !== attempt.settlement?.seq || live.outcome.eventType !== attempt.settlement?.type)) {
            throw new Error('Assistant stream settlement missing')
          }
          attempt = null
        }
      }
    }
  }

  return {
    accept,
    read: () => ({ cursor, turn, rows: [...rows], truncated, live: attempt?.text.trim() ?? '', observed: new Set(observed) }),
  }
}

/** @param {readonly any[]} records - session history records. @returns {DockTranscriptRow[]} */
export function dockRowsFromRecords(records) {
  const history = createDockHistory()
  history.accept({ type: 'snapshot', cursor: -1, records: Array.isArray(records) ? records : [] })
  return history.read().rows
}

/**
 * Combine durable turn boundaries with the latest queue and running sample.
 *
 * A boundary newer than the sample wins. Otherwise the sample does, so an
 * idle agent stops "thinking" after a failure, a cancel, or a line that is
 * only queued — even when the log's last `turn/start` was never closed.
 * @param {{ turn: DockTurn | null, rows: DockTranscriptRow[], truncated: boolean, live: string, observed: Set<string> }} history - the current transcript.
 * @param {DockSessionState | null} state - complete sample from observeState or its fallback.
 * @param {boolean} reconnecting - whether a previously opened stream is unavailable.
 * @returns {DockView} the right column's current view.
 */
export function dockView(history, state, reconnecting) {
  const { turn, rows, truncated, live, observed } = history
  const admitted = new Set(rows.filter(row => row.role === 'user').flatMap(row => [row.rpcId, row.messageId].filter(Boolean)))
  const queue = []
  for (const item of state?.queue ?? []) {
    if (!['queued', 'steering'].includes(item.placement) || admitted.has(item.rpcId) || admitted.has(item.id)) continue
    const text = dockText(item.content)
    if (text !== '') {
      queue.push({
        id: 'queue-' + item.id,
        role: 'user',
        text,
        status: item.placement === 'steering' ? 'steering' : 'queued',
        rpcId: item.rpcId,
        messageId: item.id,
      })
    }
  }
  const running = turn !== null && (state === null || turn.seq > state.cursor) ? turn.running : state?.running === true
  return { rows, queue, running, reconnecting, truncated, live, observed }
}

/**
 * Keep the DSH journal and state subscriptions scoped to this mounted desk.
 * HTTP snapshots cover older DSH hosts and gaps while the carrier reconnects.
 * A healthy journal stream does not re-read the transcript; `identify` checks
 * only the desk session id, so another window's New is adopted without a
 * second copy of the history.
 * @param {string} sessionId - the desk session to display.
 * @param {{ lookup: () => any, load: (signal: AbortSignal) => Promise<any>, publish: (view: DockView) => void, adopt: (id: string) => void | boolean, identify?: (signal: AbortSignal) => Promise<string | null>, retryMs?: number }} options - session I/O and the view destination. `adopt` returning false keeps this subscription.
 * @param {AbortSignal} signal - the owner unmounted or changed sessions.
 */
export function watchDesk(sessionId, { lookup, load, publish, adopt, identify, retryMs = 2000 }, signal) {
  let history = createDockHistory().read()
  /** @type {DockSessionState | null} */
  let remoteState = null
  /** @type {DockSessionState | null} */
  let httpState = null
  let remoteStamp = 0
  let httpStamp = 0
  let stateStamp = 0
  let native = false
  let openedNative = false
  let replaced = false
  let polling = false
  let identifying = false
  const alive = () => !signal.aborted && !replaced
  /**
   * The sample the column should trust.
   *
   * While the journal stream is up, observeState is live and the transcript
   * is not polled. While it is down, a newer cursor wins, so a stale
   * `running` sample cannot hide a later idle transcript. The same cursor
   * keeps whichever sample arrived later: a queue or running change does
   * not move the cursor.
   * @returns {DockSessionState | null} the sample to fold into the view.
   */
  const preferredState = () => {
    if (remoteState === null) return httpState
    if (httpState === null || native) return remoteState
    const remoteCursor = typeof remoteState.cursor === 'number' ? remoteState.cursor : -1
    const httpCursor = typeof httpState.cursor === 'number' ? httpState.cursor : -1
    if (httpCursor !== remoteCursor) return httpCursor > remoteCursor ? httpState : remoteState
    return httpStamp >= remoteStamp ? httpState : remoteState
  }
  const show = () => {
    if (alive()) publish(dockView(history, preferredState(), openedNative && !native))
  }
  /** @param {DockSessionState | null} state - one observeState or state() sample. */
  const rememberRemote = state => {
    remoteState = state
    remoteStamp = ++stateStamp
  }
  /** @param {DockSessionState | null} state - one transcript `state` sample. */
  const rememberHttp = state => {
    httpState = state
    httpStamp = ++stateStamp
  }
  const pause = () => new Promise(resolve => {
    if (signal.aborted) { resolve(undefined); return }
    const finish = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      resolve(undefined)
    }
    const timer = setTimeout(finish, retryMs)
    signal.addEventListener('abort', finish, { once: true })
  })
  const poll = async () => {
    if (!alive() || native || polling) return
    polling = true
    try {
      const body = await load(signal)
      if (!alive() || native || body?.ok !== true) return
      if (typeof body.sessionId === 'string' && body.sessionId !== sessionId) {
        if (adopt(body.sessionId) === false) return
        replaced = true
        return
      }
      if (!Array.isArray(body.rows)) return
      const cursor = typeof body.cursor === 'number' ? body.cursor : history.cursor
      if (cursor < history.cursor) return
      // An unchanged poll must keep the previous row objects (and array), so
      // memoized rows — and their loaded images — do not re-render every 2s.
      const rows = body.rows.map((row, index) => {
        const previous = history.rows[index]
        return previous !== undefined && JSON.stringify(row) === JSON.stringify(previous) ? previous : row
      })
      const sameRows = rows.length === history.rows.length && rows.every((row, index) => row === history.rows[index])
      history = {
        cursor,
        rows: sameRows ? history.rows : rows,
        truncated: body.truncated === true, turn: body.turn ?? null, live: '',
        observed: sameRows ? history.observed : new Set(rows.map(row => row.rpcId).filter(id => typeof id === 'string')),
      }
      rememberHttp(body.state ?? null)
      show()
    } catch { /* the next retry reads a fresh snapshot */ }
    finally { polling = false }
  }
  const checkIdentity = async () => {
    if (!alive() || !native || identifying || typeof identify !== 'function') return
    identifying = true
    try {
      const found = await identify(signal)
      if (!alive() || !native) return
      if (typeof found === 'string' && found.length > 0 && found !== sessionId) {
        if (adopt(found) === false) return
        replaced = true
      }
    } catch { /* the next interval reads the id again */ }
    finally { identifying = false }
  }
  const watchIdentity = async () => {
    if (typeof identify !== 'function') return
    while (alive()) {
      if (native) await checkIdentity()
      if (alive()) await pause()
    }
  }
  const follow = async () => {
    let assistantStream = true
    while (alive()) {
      const remote = lookup()
      if (typeof remote?.follow === 'function') {
        const journal = createDockHistory()
        try {
          const request = { address: { kind: 'session', sessionId }, maxMessages: DOCK_HISTORY_LIMIT }
          const frames = remote.follow(assistantStream ? { ...request, assistantStream: true } : request, signal)
          for await (const frame of frames) {
            if (!alive()) return
            if (!native && frame.type !== 'snapshot') throw new Error('Session follow did not open with a snapshot')
            journal.accept(frame)
            native = true
            openedNative = true
            httpState = null
            history = journal.read()
            show()
          }
        } catch (error) {
          const code = /** @type {{ code?: string } | null} */ (error)?.code
          if (assistantStream && !native && (code === 'gateway/input-invalid' || code === 'gateway/arguments-invalid')) {
            assistantStream = false
            continue
          }
        }
        native = false
        history = { ...history, live: '' }
        show()
      }
      await poll()
      if (alive()) await pause()
    }
  }
  const observeState = async () => {
    let useStream = true
    while (alive()) {
      const remote = lookup()
      try {
        if (useStream && typeof remote?.observeState === 'function') {
          for await (const state of remote.observeState({ sessionId }, signal)) {
            if (!alive()) return
            rememberRemote(state)
            show()
          }
        } else if (typeof remote?.state === 'function') {
          const result = await remote.state({ sessionId }, signal)
          if (!alive()) return
          rememberRemote(result?.ok === true ? result.value : null)
          show()
        }
      } catch (error) {
        const code = /** @type {{ code?: string } | null} */ (error)?.code
        if (code === 'gateway/method-unavailable' || code === 'gateway/lookup-not-found' || code === 'gateway/invocation-unavailable') useStream = false
        remoteState = null
        show()
      }
      if (alive()) await pause()
    }
  }
  void follow()
  void observeState()
  void watchIdentity()
  return { refresh: poll }
}
