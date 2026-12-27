/**
 * Desk session HTTP routes: binding, transcript, and chat.
 *
 * The entry owns the desk session id, its pinning and tool registration, and
 * the `sessionController` lookup. This module owns the route handlers plus the
 * DSH compatibility in front of the session service: newer hosts expose
 * `events`, older ones only `page`, and hosts before 0.1.7 reject `turnWindow`.
 */
import { randomUUID } from 'node:crypto'
import { DOCK_HISTORY_WINDOW, sendDeskMessage, transcriptSnapshot, transcriptTurn } from './desk.js'

/**
 * @typedef {{
 *   deskSessionId: (options?: { replace?: boolean }) => Promise<string>,
 *   getDeskId: () => string | null,
 *   sessionController: () => any,
 *   json: (value: unknown, status?: number) => Response,
 * }} DeskRouteDeps
 * @typedef {{
 *   bridgeDesk: (request: Request) => Promise<Response>,
 *   bridgeDeskTranscript: (request: Request) => Promise<Response>,
 *   bridgeDeskChat: (request: Request) => Promise<Response>,
 * }} DeskRoutes
 */

/**
 * Build the three desk session route handlers.
 * @param {DeskRouteDeps} deps - session resolution, current binding, and JSON response helper.
 * @returns {DeskRoutes} the GET/POST desk handlers.
 */
export function createDeskRoutes({ deskSessionId, getDeskId, sessionController, json }) {
  /**
   * @param {unknown} error - a caught failure.
   * @returns {string} its message, or the stringified value.
   */
  const errorDetail = error => error instanceof Error ? error.message : String(error)

  /**
   * @param {Request} request - GET opens the desk, or reads its current id with `current=1`.
   * @returns {Promise<Response>} the id, or why it could not be created.
   */
  async function bridgeDesk(request) {
    if (request.method !== 'GET' && request.method !== 'POST') {
      return json({ ok: false, error: 'method not allowed' }, 405)
    }
    if (request.method === 'GET' && new URL(request.url).searchParams.get('current') === '1') {
      // A healthy session stream still needs to see New from another page.
      // Checking the binding must not create or reactivate an agent.
      return json({ ok: true, sessionId: getDeskId(), current: true })
    }
    try {
      if (request.method === 'POST') {
        let body
        try {
          body = JSON.parse(await request.text())
        } catch {
          return json({ ok: false, error: 'invalid JSON body' }, 400)
        }
        if (body?.action !== 'new') return json({ ok: false, error: 'unknown action' }, 400)
        const sessionId = await deskSessionId({ replace: true })
        return json({ ok: true, sessionId })
      }
      const sessionId = await deskSessionId()
      return json({ ok: true, sessionId })
    } catch (error) {
      return json({ ok: false, error: errorDetail(error) || 'The desk session is unavailable' }, 502)
    }
  }

  /**
   * @param {Request} request - GET returns the desk session's turns.
   * @returns {Promise<Response>} the rows the dock renders.
   */
  async function bridgeDeskTranscript(request) {
    if (request.method !== 'GET') return json({ ok: false, error: 'method not allowed' }, 405)
    const url = new URL(request.url)
    const beforeRaw = url.searchParams.get('beforeSeq')
    let beforeSeq
    if (beforeRaw !== null) {
      beforeSeq = Number(beforeRaw)
      if (beforeRaw.trim() === '' || !Number.isSafeInteger(beforeSeq) || beforeSeq < 0 || Object.is(beforeSeq, -0)) {
        return json({ ok: false, error: 'beforeSeq must be a non-negative integer' }, 400)
      }
    }
    const maxRaw = url.searchParams.get('maxMessages')
    let maxMessages
    if (maxRaw !== null) {
      maxMessages = Number(maxRaw)
      if (maxRaw.trim() === '' || !Number.isSafeInteger(maxMessages) || maxMessages <= 0 || Object.is(maxMessages, -0)) {
        return json({ ok: false, error: 'maxMessages must be a positive integer' }, 400)
      }
    }
    // DSH validates `turnWindow.minMessages <= maxMessages`; a lighter poll
    // window drops the turn window, which no longer fits under 50 messages.
    const window = maxMessages === undefined
      ? DOCK_HISTORY_WINDOW
      : maxMessages >= DOCK_HISTORY_WINDOW.turnWindow.minMessages
        ? { maxMessages, turnWindow: DOCK_HISTORY_WINDOW.turnWindow }
        : { maxMessages }
    let sessionId
    try {
      sessionId = await deskSessionId()
    } catch (error) {
      return json({ ok: false, error: errorDetail(error) || 'The desk session is unavailable' }, 502)
    }
    const sessions = sessionController()
    const readEvents = sessions?.events ?? sessions?.page
    if (typeof readEvents !== 'function') {
      return json({ ok: false, error: 'No session service is available' }, 502)
    }
    try {
      const state = typeof sessions.state === 'function'
        ? await Promise.resolve().then(() => sessions.state({ sessionId }, request.signal)).catch(() => null)
        : null
      const requestBody = {
        address: { kind: 'session', sessionId },
        ...window,
        ...(beforeSeq === undefined ? {} : { beforeSeq }),
      }
      let page
      if (typeof sessions.events === 'function') {
        page = await sessions.events.call(sessions, requestBody, request.signal)
      } else {
        // DSH before 0.2.2 has only `page`, which requires `throughSeq`, and
        // before 0.1.7 had no `turnWindow`; the log end bounds the newest
        // window and the paged first seq bounds every older page.
        const throughSeq = beforeSeq ?? (typeof state?.cursor === 'number' ? state.cursor : undefined)
        if (throughSeq === undefined) return json({ ok: false, error: 'The session cursor is unavailable' }, 502)
        const pageRequest = { ...requestBody, throughSeq }
        try {
          page = await sessions.page.call(sessions, pageRequest, request.signal)
        } catch (error) {
          const code = /** @type {{ code?: string } | null} */ (error)?.code
          if (!('turnWindow' in pageRequest) || (code !== 'gateway/input-invalid' && code !== 'gateway/arguments-invalid')) throw error
          page = await sessions.page.call(sessions, {
            address: pageRequest.address, maxMessages: pageRequest.maxMessages,
            ...(beforeSeq === undefined ? {} : { beforeSeq }), throughSeq,
          }, request.signal)
        }
      }
      // `hasMore` is the history page's own "older records exist"; the page
      // window is DSH's own, so the dock can ask for the page before `baseSeq`.
      const records = page?.records ?? []
      const transcript = transcriptSnapshot(records)
      const baseSeq = records.reduce((min, record) => {
        const seq = record?.type === 'event' ? record.event?.seq : undefined
        return typeof seq === 'number' && (min === undefined || seq < min) ? seq : min
      }, undefined)
      const admitted = new Set(transcript.observed)
      for (const row of transcript.rows) {
        if (row.role !== 'user') continue
        if (typeof row.rpcId === 'string') admitted.add(row.rpcId)
        if (typeof row.messageId === 'string') admitted.add(row.messageId)
      }
      return json({
        ok: true,
        sessionId,
        rows: transcript.rows,
        truncated: page?.hasMore === true,
        ...(baseSeq === undefined ? {} : { baseSeq }),
        cursor: page?.cursor ?? records.at(-1)?.event?.seq ?? -1,
        turn: transcriptTurn(records),
        state: state === null ? null : {
          cursor: state.cursor,
          running: state.running,
          queue: Array.isArray(state.queue) ? state.queue
            .filter(item => item.placement !== 'context' && !admitted.has(item.rpcId) && !admitted.has(item.id))
            .map(item => ({
              id: item.id,
              rpcId: item.rpcId,
              placement: item.placement,
              content: Array.isArray(item.content) ? item.content.filter(part => part?.type === 'text') : [],
            })) : null,
        },
      })
    } catch (error) {
      return json({ ok: false, error: errorDetail(error) || 'The transcript could not be read' }, 502)
    }
  }

  /**
   * @param {Request} request - POST sends one line into the desk session.
   * @returns {Promise<Response>} acceptance, or why the line was refused.
   */
  async function bridgeDeskChat(request) {
    if (request.method !== 'POST') return json({ ok: false, error: 'method not allowed' }, 405)
    let body
    try {
      const text = await request.text()
      if (text.length > 20_000) return json({ ok: false, error: 'message is too large' }, 413)
      body = JSON.parse(text)
    } catch {
      return json({ ok: false, error: 'invalid JSON body' }, 400)
    }
    const requestId = body?.requestId === undefined ? randomUUID() : body.requestId
    if (typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/u.test(requestId)) {
      return json({ ok: false, error: 'invalid requestId' }, 400)
    }
    const expectedSessionId = body?.sessionId
    if (expectedSessionId !== undefined && (typeof expectedSessionId !== 'string' || expectedSessionId.length === 0)) {
      return json({ ok: false, error: 'invalid sessionId' }, 400)
    }
    const mode = body?.mode === undefined ? 'queue' : body.mode
    const result = await sendDeskMessage(body?.message, {
      sessionId: deskSessionId,
      expectedSessionId,
      mode,
      prompt: async (sessionId, text, placement) => {
        const sessions = sessionController()
        if (sessions === null || typeof sessions.prompt !== 'function') {
          throw new Error('No session service is available')
        }
        await sessions.prompt({
          requestId,
          sessionId,
          mode: placement,
          content: [{ type: 'text', text }],
        }, request.signal)
      },
    })
    return json(result, result.ok === true ? 200 : result.status)
  }

  return { bridgeDesk, bridgeDeskTranscript, bridgeDeskChat }
}
