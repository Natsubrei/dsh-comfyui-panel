/**
 * The ComfyUI desk session. The page syncs under this id, and a line from the
 * composer is admitted to the same session. The session's agent calls the tools.
 */

const MAX_MESSAGE = 4000

/** DSH's own first-page window: whole turns until 50 messages and two turns, capped at 500 messages. */
export const DOCK_HISTORY_WINDOW = { maxMessages: 500, turnWindow: { minMessages: 50, minTurns: 2 } }
/** How many admitted rpcIds the queue dedupe remembers. */
const MAX_OBSERVED = 200

/**
 * @typedef {{ id: string, question: string, header?: string, detail?: string, multi: boolean, options: { label: string, description?: string }[] }} DeskQuestion
 * @typedef {{ id: string, selected: string[], custom?: string }} DeskAnswer
 * @typedef {{ id: string, role: string, text: string, at?: number, tokens?: number, name?: string, args?: string, result?: string, images?: object[], status?: string, durationMs?: number, rpcId?: string, messageId?: string, callId?: string, questions?: DeskQuestion[], answers?: DeskAnswer[], questionState?: 'open' | 'continued' | 'settled' | 'error', label?: string, recall?: true }} DeskRow
 */

/** How much of one tool argument or result the column keeps. */
const MAX_TOOL_TEXT = 65536

/**
 * Bound one tool string for the column.
 * @param {unknown} value - the raw text.
 * @param {number} [limit] - characters to keep.
 * @returns {string | null} the clipped text, or null when there is nothing to show.
 */
function clip(value, limit = MAX_TOOL_TEXT) {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (text.length === 0) return null
  return text.length > limit ? text.slice(0, limit) + '…' : text
}

/**
 * The arguments a tool was called with, as the column shows them.
 *
 * An empty payload is dropped: `{}` is what every argument-less tool sends,
 * and a card whose detail is "{}" teaches the reader nothing.
 *
 * @param {unknown} raw - the `arguments` string from `tool/call`.
 * @returns {string | null} the payload, or null.
 */
function toolArguments(raw) {
  const text = clip(raw)
  if (text === null) return null
  try {
    const parsed = JSON.parse(text)
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) && Object.keys(parsed).length === 0) return null
    return text
  } catch {
    return text
  }
}

/**
 * The visible text of one message's content.
 * @param {unknown} content - a message's `content` blocks.
 * @returns {string} the text blocks, joined; empty when there are none.
 */
function contentText(content) {
  if (!Array.isArray(content)) return ''
  return content
    .filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n')
    .trim()
}

/**
 * Model reasoning without its signature preamble, the way DSH prepares it.
 * @param {string} text - raw reasoning text.
 * @returns {string} display text, or empty when nothing is displayable yet.
 */
function reasoningText(text) {
  if (typeof text !== 'string' || text === '') return ''
  if (text[0] !== '<') return text
  const opening = '<signature>'
  if (opening.startsWith(text)) return ''
  if (!text.startsWith(opening)) return text
  const closing = '</signature>'
  const end = text.indexOf(closing, opening.length)
  if (end === -1) return ''
  let start = end + closing.length
  while (start < text.length) {
    if (text[start] === '\n') start++
    else if (text[start] === '\r' && text[start + 1] === '\n') start += 2
    else break
  }
  return text.slice(start)
}

/**
 * Reasoning blocks of one assistant message, in order.
 * @param {unknown} content - a message's `content` blocks.
 * @returns {string} the display text, or empty.
 */
function contentReasoning(content) {
  if (!Array.isArray(content)) return ''
  return content
    .filter(block => block?.type === 'reasoning' && typeof block.text === 'string')
    .map(block => reasoningText(block.text))
    .join('\n')
    .trim()
}

/**
 * The producer a non-user message source names, as DSH labels it.
 * @param {any} source - durable message source.
 * @returns {string} the label, or empty when the source has no kind.
 */
function contextLabel(source) {
  if (source === null || typeof source !== 'object') return ''
  const names = (list, field) => {
    if (!Array.isArray(list)) return []
    const seen = []
    for (const item of list) {
      const value = item?.[field]
      if (typeof value === 'string' && value.length > 0 && !seen.includes(value)) seen.push(value)
    }
    return seen
  }
  if (source.kind === 'session-reference') {
    const labels = names(source.references, 'label')
    if (labels.length > 0) return labels.join(', ')
  } else if (source.kind === 'agent-instructions') {
    const paths = names(source.changes, 'path')
    if (paths.length > 0) return paths.join(', ')
  } else if (source.kind === 'skill-invocation' && typeof source.name === 'string' && source.name.length > 0) {
    return source.name
  }
  return typeof source.kind === 'string' ? source.kind : ''
}

/**
 * Image attachments on a tool result. The column can read these through the
 * session; a workspace path written into the reply text cannot.
 * @param {unknown} content - a message's `content` blocks.
 * @returns {object[]} up to four image references, unchanged.
 */
function contentImages(content) {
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
 * @param {unknown} value - a candidate record.
 * @returns {value is Record<string, unknown>} whether it is a plain object.
 */
function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * @param {unknown} value - JSON text or an already parsed value.
 * @returns {unknown} the parsed value, or null when the text is not JSON.
 */
function parseJson(value) {
  if (typeof value !== 'string') return value
  try {
    return JSON.parse(value)
  } catch {
    return null
  }
}

/**
 * Questions an `ask_user_question` call asked, in the shape the dock renders.
 * An approval intent stays out: that card belongs to the permission UI.
 * @param {unknown} raw - tool arguments, a `{ questions }` object, or the question array.
 * @returns {DeskQuestion[] | null} the batch, or null when it cannot be shown.
 */
export function parseDeskQuestions(raw) {
  const parsed = parseJson(raw)
  const list = Array.isArray(parsed) ? parsed : (isRecord(parsed) && Array.isArray(parsed.questions) ? parsed.questions : null)
  if (list === null || list.length === 0) return null
  /** @type {DeskQuestion[]} */
  const questions = []
  const ids = new Set()
  for (const item of list) {
    if (!isRecord(item) || typeof item.id !== 'string' || item.id === '' || typeof item.question !== 'string' || item.question === '') return null
    if (ids.has(item.id) || (isRecord(item.intent) && item.intent.kind === 'approval')) return null
    ids.add(item.id)
    /** @type {{ label: string, description?: string }[]} */
    const options = []
    if (item.options !== undefined) {
      if (!Array.isArray(item.options)) return null
      for (const option of item.options) {
        if (!isRecord(option) || typeof option.label !== 'string' || option.label === '') return null
        /** @type {{ label: string, description?: string }} */
        const entry = { label: option.label }
        if (typeof option.description === 'string' && option.description !== '') entry.description = option.description
        options.push(entry)
      }
    }
    /** @type {DeskQuestion} */
    const question = {
      id: item.id,
      question: item.question,
      multi: item.multi_select === true || item.multiSelect === true,
      options,
    }
    if (typeof item.header === 'string' && item.header !== '') question.header = item.header
    if (typeof item.detail === 'string' && item.detail !== '') question.detail = item.detail
    questions.push(question)
  }
  return questions
}

/**
 * @param {readonly DeskQuestion[]} questions - the call's questions.
 * @param {unknown} parsed - a tool result or late-reply object.
 * @returns {DeskAnswer[] | null} the batch, or null when it does not name each question once.
 */
function answersMatching(questions, parsed) {
  if (!isRecord(parsed) || !Array.isArray(parsed.answers) || parsed.answers.length !== questions.length) return null
  const ids = new Set(questions.map(question => question.id))
  const used = new Set()
  /** @type {DeskAnswer[]} */
  const answers = []
  for (const item of parsed.answers) {
    if (!isRecord(item) || typeof item.id !== 'string' || !ids.has(item.id) || used.has(item.id)) return null
    if (!Array.isArray(item.selected) || !item.selected.every(value => typeof value === 'string')) return null
    if (item.custom !== undefined && typeof item.custom !== 'string') return null
    used.add(item.id)
    /** @type {DeskAnswer} */
    const answer = { id: item.id, selected: item.selected }
    if (typeof item.custom === 'string' && item.custom !== '') answer.custom = item.custom
    answers.push(answer)
  }
  return used.size === ids.size ? answers : null
}

/**
 * @param {DeskRow[]} rows - rows already folded.
 * @param {string} callId - the question call.
 * @returns {DeskRow | undefined} the question row still in the window.
 */
function findQuestionRow(rows, callId) {
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    if (rows[index].callId === callId && Array.isArray(rows[index].questions)) return rows[index]
  }
  return undefined
}

/**
 * @param {DeskRow} row - the question card.
 * @param {DeskAnswer[]} answers - the recorded batch; empty when the reply carried none.
 */
function settleQuestionRow(row, answers) {
  row.questionState = 'settled'
  row.answers = answers
  if (row.status !== 'error') row.status = 'done'
  delete row.result
}

/**
 * Paint a tool result onto an `ask_user_question` row.
 * @param {DeskRow} row - the call's row.
 * @param {any} data - the `tool/result` data.
 */
function paintQuestionResult(row, data) {
  const message = data.message
  const code = data.error?.code ?? message?.error?.code
  if (code === 'TOOL_OUTCOME_UNKNOWN') {
    row.questionState = 'continued'
    if (row.status !== 'error') row.status = 'done'
    delete row.result
    return
  }
  const text = contentText(message?.content)
  const parsed = text === '' ? null : parseJson(text)
  if (isRecord(parsed) && parsed.pending === true) {
    row.questionState = 'continued'
    if (row.status !== 'error') row.status = 'done'
    delete row.result
    return
  }
  const errored = data.isError === true || message?.isError === true
  if (!errored && Array.isArray(row.questions)) {
    const answers = answersMatching(row.questions, parsed)
    if (answers !== null) {
      settleQuestionRow(row, answers)
      return
    }
  }
  if (errored) row.questionState = 'error'
}

/**
 * A late reply settles the call and is not a second user bubble.
 * @param {DeskRow} row - the question card.
 * @param {any} message - the `user-question-reply` message.
 */
function paintQuestionReply(row, message) {
  const text = contentText(message?.content)
  const answers = Array.isArray(row.questions) ? answersMatching(row.questions, text === '' ? null : parseJson(text)) : null
  settleQuestionRow(row, answers ?? [])
}

/**
 * Reduce session wire records to the rows the dock renders.
 *
 * A tool call becomes one row that its result fills in, so the column shows a
 * finished edit as one card instead of two lines. Injected context and
 * reasoning keep their own collapsed rows, the way DSH's chat shows them; the
 * page is the whole window the Host sent, with no extra row cap here.
 *
 * @param {readonly any[]} records - `SessionHistoryRecord`s from `sessionController.events`.
 * @returns {{ rows: DeskRow[], observed: Set<string> }} the rows, oldest first, and the rpcIds the transcript has already admitted.
 */
export function transcriptSnapshot(records) {
  /** @type {DeskRow[]} */
  const rows = []
  /** @type {Map<string, DeskRow>} callId -> the row its result paints. */
  const calls = new Map()
  /** @type {Set<string>} rpcIds already shown or admitted, for queue dedupe. */
  const observed = new Set()
  /** @param {unknown} id */
  const remember = id => {
    if (typeof id !== 'string') return
    observed.add(id)
    if (observed.size > MAX_OBSERVED) observed.delete(observed.values().next().value)
  }
  for (const record of records) {
    if (record?.type !== 'event') continue
    const event = record.event
    if (event === null || typeof event !== 'object') continue
    const data = event.data
    if (data === null || typeof data !== 'object') continue
    const id = String(event.seq)
    /** When the event happened; the wire carries it beside the data. */
    const at = typeof event.time === 'number' ? event.time : null
    if (event.type === 'agent/inbox/spliced') {
      if (Array.isArray(data.inserted)) {
        for (const item of data.inserted) remember(item?.source?.kind === 'user' ? item.source.rpcId : undefined)
      }
      continue
    }
    if (event.type === 'user/message' || event.type === 'assistant/message') {
      // A user message stores the message itself; an assistant message stores
      // `{ message, stream, usage }`. Both fields are optional in the wire type.
      const message = data.message ?? data
      if (message === null || typeof message !== 'object') continue
      if (event.type === 'user/message' && message.source?.kind === 'user-question-reply') {
        const callId = message.source.callId
        const row = typeof callId === 'string' ? findQuestionRow(rows, callId) : undefined
        if (row !== undefined) paintQuestionReply(row, message)
        continue
      }
      if (event.type === 'user/message' && message.source?.kind !== 'user') {
        const text = contentText(message.content)
        if (text.length === 0) continue
        /** @type {DeskRow} */
        const row = { id, role: 'context', text }
        const label = contextLabel(message.source)
        if (label !== '') row.label = label
        if (message.source?.kind === 'session-reference') row.recall = true
        if (at !== null) row.at = at
        rows.push(row)
        continue
      }
      const rpcId = event.type === 'user/message' ? message.source?.rpcId : undefined
      remember(rpcId)
      const text = contentText(message.content)
      const images = contentImages(message.content)
      const reasoning = event.type === 'assistant/message' ? contentReasoning(message.content) : ''
      if (text.length === 0 && images.length === 0) {
        if (reasoning !== '') {
          /** @type {DeskRow} */
          const row = { id, role: 'reasoning', text: reasoning }
          if (at !== null) row.at = at
          rows.push(row)
        }
        continue
      }
      if (reasoning !== '') {
        /** @type {DeskRow} */
        const row = { id: id + '-reasoning', role: 'reasoning', text: reasoning }
        if (at !== null) row.at = at
        rows.push(row)
      }
      /** @type {DeskRow} */
      const row = { id, role: event.type === 'user/message' ? 'user' : 'assistant', text }
      if (images.length > 0) row.images = images
      if (typeof rpcId === 'string') row.rpcId = rpcId
      if (event.type === 'user/message' && typeof message.id === 'string') row.messageId = message.id
      if (at !== null) row.at = at
      // Output tokens are the one usage figure a reader can act on; the input
      // count is the whole context and reads as noise per turn.
      if (event.type === 'assistant/message' && typeof data.usage?.outputTokens === 'number') {
        row.tokens = data.usage.outputTokens
      }
      rows.push(row)
      continue
    }
    if (event.type === 'turn/end') {
      const reason = typeof data.reason === 'string' ? data.reason : data.reason?.kind
      if (['error', 'aborted', 'blocked', 'interrupted', 'max-tokens'].includes(reason)) {
        /** @type {DeskRow} */
        const row = { id, role: 'turn', status: reason, text: typeof data.reason?.error?.message === 'string' ? data.reason.error.message : '' }
        if (at !== null) row.at = at
        rows.push(row)
      }
      continue
    }
    if (event.type === 'tool/call') {
      const name = typeof data.name === 'string' && data.name.length > 0 ? data.name : 'tool'
      /** @type {DeskRow} */
      const row = { id, role: 'tool', name, text: name, status: 'running' }
      if (typeof data.callId === 'string' && data.callId.length > 0) row.callId = data.callId
      if (at !== null) row.at = at
      const args = toolArguments(data.arguments)
      if (args !== null) row.args = args
      if (name === 'ask_user_question') {
        const questions = parseDeskQuestions(data.arguments)
        if (questions !== null) {
          row.questions = questions
          row.questionState = 'open'
          delete row.args
        }
      }
      rows.push(row)
      if (typeof data.callId === 'string' && data.callId.length > 0) calls.set(data.callId, row)
      continue
    }
    if (event.type === 'tool/result') {
      const message = data.message
      const callId = typeof data.toolCallId === 'string' && data.toolCallId.length > 0
        ? data.toolCallId
        : typeof message?.toolCallId === 'string' && message.toolCallId.length > 0
          ? message.toolCallId
          : (typeof message?.source?.callId === 'string' ? message.source.callId : null)
      if (callId === null) continue
      const row = calls.get(callId)
      // A result whose call fell outside the window has nowhere to paint.
      if (row === undefined) continue
      row.status = data.isError === true || message?.isError === true ? 'error' : 'done'
      const result = clip(contentText(message?.content) || data.error?.message || message?.error?.message || '')
      if (result !== null) row.result = result
      const images = contentImages(message?.content)
      if (images.length > 0) row.images = images
      if (at !== null && typeof row.at === 'number' && at >= row.at) row.durationMs = at - row.at
      if (Array.isArray(row.questions)) paintQuestionResult(row, data)
      calls.delete(callId)
      continue
    }
  }
  return { rows, observed }
}

/**
 * Reduce session wire records to the rows the dock renders.
 * @param {readonly any[]} records - `SessionHistoryRecord`s from `sessionController.events`.
 * @returns {DeskRow[]} the rows, oldest first.
 */
export function transcriptRows(records) {
  return transcriptSnapshot(records).rows
}

/**
 * Read the latest durable turn boundary even if it had no visible message.
 * @param {readonly any[]} records - the latest history page.
 * @returns {{ seq: number, running: boolean } | null} the newest boundary.
 */
export function transcriptTurn(records) {
  for (let index = records.length - 1; index >= 0; index--) {
    const event = records[index]?.type === 'event' ? records[index].event : null
    if (event?.type === 'turn/start' || event?.type === 'turn/end') {
      return { seq: event.seq, running: event.type === 'turn/start' }
    }
  }
  return null
}

/** The stored desk session is not in the session service anymore. */
export class DeskSessionMissing extends Error {
  constructor() {
    super('The desk session is gone')
    this.name = 'DeskSessionMissing'
  }
}

/**
 * The one session that owns the canvas.
 *
 * A stored id is reused. The first visit creates one and saves it after its
 * Agent is ready, so the page can sync as soon as the id is returned.
 *
 * @param {{
 *   read: () => Promise<string | null>,
 *   save: (sessionId: string) => Promise<void>,
 *   create: () => Promise<string>,
 *   resume: (sessionId: string) => Promise<void>,
 *   discard?: ((sessionId: string) => Promise<void> | void) | undefined,
 * }} adapters - stored id, persistence, session creation, and agent resume.
 * @returns {Promise<string>} the session id the page syncs under.
 */
export async function ensureDeskSession({ read, save, create, resume, discard }) {
  const stored = await read()
  if (typeof stored === 'string' && stored.length > 0) {
    try {
      await resume(stored)
      return stored
    } catch (error) {
      if (!(error instanceof DeskSessionMissing)) throw error
    }
  }
  const sessionId = await create()
  if (typeof sessionId !== 'string' || sessionId.length === 0) {
    throw new Error('The desk session was not created')
  }
  try {
    await resume(sessionId)
    await save(sessionId)
  } catch (error) {
    // A session created here that never became usable would stay in the
    // sidebar as an orphan titled "ComfyUI". Archive only this fresh id, never
    // a reused stored session, and keep the original failure.
    try {
      await discard?.(sessionId)
    } catch {}
    throw error
  }
  return sessionId
}

/**
 * Send one line into the desk session. The session's own agent calls the tools.
 *
 * @param {unknown} message - the user's text.
 * @param {{
 *   sessionId: () => Promise<string>,
 *   expectedSessionId?: string,
 *   mode?: 'queue' | 'steer',
 *   prompt: (sessionId: string, text: string, mode: 'queue' | 'steer') => Promise<void>,
 * }} adapters - where the session id comes from, and how a line is admitted.
 * @returns {Promise<{ ok: true, sessionId: string } | { ok: false, status: number, error: string, sessionId?: string }>} the turn.
 */
export async function sendDeskMessage(message, { sessionId, expectedSessionId, mode = 'queue', prompt }) {
  if (typeof message !== 'string') return { ok: false, status: 400, error: 'message must be a string' }
  if (mode !== 'queue' && mode !== 'steer') return { ok: false, status: 400, error: 'mode must be queue or steer' }
  const text = message.trim()
  if (text.length === 0) return { ok: false, status: 400, error: 'message is empty' }
  if (text.length > MAX_MESSAGE) return { ok: false, status: 400, error: 'message is too long' }
  let id
  try {
    id = await sessionId()
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    return { ok: false, status: 502, error: detail || 'The desk session is unavailable' }
  }
  if (expectedSessionId !== undefined && expectedSessionId !== id) {
    return { ok: false, status: 409, error: 'The desk session changed', sessionId: id }
  }
  try {
    await prompt(id, text, mode)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    return { ok: false, status: 502, error: detail || 'The session did not accept the message' }
  }
  return { ok: true, sessionId: id }
}
