import { createEventRelay } from '../bridge/event-relay.js'
import { panelFetch as fetch } from '../connection.js'
import { applyRunEvent, runLabel, cancelRequested, relayEditorEvents } from '../editor/events.js'
import { confirmedInterrupt } from '../assistant/questions.js'

const CANCEL_URL = '/api/comfyui/cancel'
/** How long a successful Cancel waits for its event before re-enabling. */
const CANCEL_FALLBACK_MS = 10_000
const EVENT_URL = '/api/comfyui/events'

/** The editor socket stays mounted across conversations. Only the current session owns the bar. */
export function createRunBar(React) {
  const { useCallback, useEffect, useLayoutEffect, useRef, useState } = React
  return function useRunBar({ sessionId, sessionRef, iframeRef, frameKey, onRunCancelled, t }) {
    const [run, setRun] = useState(null)
    const runRef = useRef(null)
    runRef.current = run
    /** Pending fallback for a successful Cancel; see `cancelRun`. */
    const cancelTimerRef = useRef(null)
    /** Bumped once a second while a run with a start time is on screen. */
    const [runClock, setRunClock] = useState(0)
    const [previewUrl, setPreviewUrl] = useState('')
    // The relay owns the Host confirmation set, throttle queue, and session
    // generation; `reset` on a session change invalidates in-flight replies.
    const [relay] = useState(() => createEventRelay())

    /**
     * Forward one relayed event to the Host and report whether this session
     * owns it.
     *
     * Resolves false when the Host says the prompt belongs elsewhere, and
     * false on a non-2xx reply, an unreadable or non-JSON body, a refusal,
     * or a network failure. A late reply after a session switch never
     * confirms a prompt for the session now on screen.
     * @param {any} event - the mapped event being posted.
     * @returns {Promise<boolean>} whether the event may be applied locally.
     */
    const postEvent = useCallback((event) => {
      if (sessionId === undefined || sessionId === null) return Promise.resolve(false)
      if (sessionRef.current !== sessionId) return Promise.resolve(false)
      return relay.post({
        sessionId,
        event,
        send: (activeSessionId, payload) => fetch(EVENT_URL, {
          signal: AbortSignal.timeout(12_000),
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId: activeSessionId, event: payload }),
        }),
      })
    }, [sessionId, relay])

    /**
     * Apply one event to the bar, only when this session owns it.
     *
     * Events with a prompt id need the Host's confirmation first. Events
     * without an id cannot activate the bar from idle; `applyRunEvent`
     * only lets them advance a run that is already running. Previews carry
     * no ownership answer (they never reach the Host), so a preview applies
     * only while the confirmed run is running, and only to that run when it
     * names a prompt.
     * @param {any} event - mapped event or preview envelope.
     * @returns {void}
     */
    const applyEvent = useCallback((event) => {
      if (event?.kind === 'preview') {
        const previewPromptId = typeof event.preview?.promptId === 'string' && event.preview.promptId.length > 0
          ? event.preview.promptId
          : null
        setRun(current => {
          if (current === null || current === undefined || current.status !== 'running') return current
          if (previewPromptId !== null && previewPromptId !== current.promptId) return current
          return applyRunEvent(current, event, Date.now())
        })
        return
      }
      const promptId = typeof event?.promptId === 'string' && event.promptId.length > 0 ? event.promptId : null
      if (promptId !== null && !relay.hasConfirmedPrompt(promptId)) return
      setRun(current => applyRunEvent(current, event, Date.now()))
    }, [relay])

    /**
     * Drop the fallback timer a successful Cancel armed, if any.
     * @returns {void}
     */
    const clearCancelTimer = useCallback(() => {
      if (cancelTimerRef.current === null) return
      clearTimeout(cancelTimerRef.current)
      cancelTimerRef.current = null
    }, [])

    // The shared iframe socket can deliver another session's run at any
    // time. Switching sessions drops the bar, the fallback timer, any
    // queued or in-flight event, and every ownership confirmation the old
    // session had, so even a reply that lands late cannot confirm or apply
    // for the session now on screen.
    useLayoutEffect(() => {
      clearCancelTimer()
      setRun(null)
      return relay.reset
    }, [sessionId, frameKey, clearCancelTimer, relay])

    /**
     * Ask the Host to stop this session's prompt.
     *
     * The button is disabled while the request is in flight and returns on a
     * failure; a success waits for `execution_interrupted` / `execution_error`
     * to end the run. `/interrupt` stops whatever ComfyUI is running, so the
     * browser must not call it directly: the Host checks that the prompt
     * belongs to this session before touching the queue. If the terminal
     * event never arrives, the fallback re-enables the button after
     * `CANCEL_FALLBACK_MS`. A reply whose body is absent, unreadable, or not
     * one of the accepted outcomes is a failure: the bar says it could not
     * cancel rather than pretending the run is stopping.
     * @returns {Promise<void>} resolves when the request settles.
     */
    const cancelRun = useCallback(async () => {
      const current = runRef.current
      if (current === null || current === undefined || current.status !== 'running') return
      if (current.cancel === 'busy') return
      const promptId = typeof current.promptId === 'string' ? current.promptId : ''
      if (promptId === '') return
      clearCancelTimer()
      setRun(value => (value !== null && value.promptId === promptId && value.status === 'running')
        ? applyRunEvent(value, { kind: 'cancel', state: 'busy' })
        : value)
      try {
        const response = await fetch(CANCEL_URL, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ sessionId, promptId }),
        })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        let body = null
        try { body = await response.json() } catch { body = null }
        if (!cancelRequested(body)) throw new Error('cancel was not accepted')
        if (sessionRef.current !== sessionId) return
        if (runRef.current?.promptId !== promptId || runRef.current.status !== 'running') return
        cancelTimerRef.current = setTimeout(() => {
          cancelTimerRef.current = null
          setRun(value => (value !== null && value.promptId === promptId && value.status === 'running' && value.cancel === 'busy')
            ? applyRunEvent(value, { kind: 'cancel', state: 'none' })
          : value)
        }, CANCEL_FALLBACK_MS)
      } catch {
        if (sessionRef.current !== sessionId) return
        clearCancelTimer()
        setRun(value => (value !== null && value.promptId === promptId && value.status === 'running')
          ? applyRunEvent(value, { kind: 'cancel', state: 'failed' })
          : value)
      }
    }, [clearCancelTimer, sessionId])

    // The fallback belongs to one run. A new prompt or a status change makes
    // it irrelevant; progress updates on the same running prompt leave it
    // armed, or a busy server would keep the button disabled forever.
    const cancelScope = run === null ? '' : `${run.promptId ?? ''}:${run.status ?? ''}`
    useEffect(() => clearCancelTimer, [cancelScope, clearCancelTimer])
    // A 200 from /interrupt also covers a prompt that has already finished.
    const previousRun = useRef(null)
    useEffect(() => {
      const before = previousRun.current
      previousRun.current = { sessionId, run }
      if (before?.sessionId === sessionId && confirmedInterrupt(before.run, run)) onRunCancelled?.()
    }, [run, sessionId, onRunCancelled])

    // Execution events follow the socket that queued the prompt, and that is
    // the editor's own. Reading them from its event bus is what lets the
    // Host's progress, the digest and `comfyui_progress` see a run at all: a
    // socket the panel opened for itself would receive nothing but `status`,
    // because no prompt ever queues under that id.
    useEffect(() => {
      if (sessionId === undefined || sessionId === null) return undefined
      let attached = null
      const detach = () => {
        if (attached === null) return
        attached.detach()
        attached = null
      }
      // The shim exposes the api inside the app; the namespace path is the
      // fallback for a frontend whose app object no longer carries it.
      const editorApi = () => {
        const win = iframeRef.current?.contentWindow
        for (const candidate of [win?.comfyAPI?.app?.app?.api, win?.comfyAPI?.api?.api]) {
          if (typeof candidate?.addEventListener === 'function') return candidate
        }
        return null
      }
      const attach = () => {
        const api = editorApi()
        if (api === null) return
        if (attached !== null && attached.api === api) return
        detach()
        attached = { api, detach: relayEditorEvents(api, { applyEvent, postEvent }) }
      }
      attach()
      // The iframe finishes booting after this effect runs, and every reload
      // brings a new api: keep checking until we are attached to the current
      // one, and re-attach when it changes.
      const timer = setInterval(attach, 1000)
      return () => {
        clearInterval(timer)
        detach()
      }
    }, [applyEvent, postEvent, sessionId, frameKey])

    // One interval while a run with a start time is on screen; its cleanup
    // covers the run ending, a reload, and unmounting the panel.
    const runningStartedAt = run !== null && run.status === 'running' && typeof run.startedAt === 'number'
      ? run.startedAt
      : null
    useEffect(() => {
      if (runningStartedAt === null) return undefined
      const timer = setInterval(() => setRunClock(Date.now()), 1000)
      return () => clearInterval(timer)
    }, [runningStartedAt])

    // The preview Blob becomes an object URL only here. Replacing the
    // preview or ending the run runs this cleanup, which revokes the old URL,
    // so a run that produces dozens of previews leaks no object URLs.
    const previewBlob = run?.preview?.blob ?? null
    useEffect(() => {
      if (previewBlob === null) {
        setPreviewUrl('')
        return undefined
      }
      if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return undefined
      let url = ''
      try {
        url = URL.createObjectURL(previewBlob)
      } catch {
        setPreviewUrl('')
        return undefined
      }
      setPreviewUrl(url)
      return () => URL.revokeObjectURL(url)
    }, [previewBlob])

    // The label is one pure function so node, steps, seconds and cancel
    // failures cannot drift apart; the ticking clock is the only state it
    // reads beyond the run.
    const runText = runLabel(run, t, runningStartedAt === null ? Date.now() : Math.max(Date.now(), runClock))
    const filesTitle = run !== null && Array.isArray(run.files) && run.files.length > 0
      ? run.files.join(' · ')
      : ''
    const previewNode = run?.preview?.nodeId
    const previewTitle = previewNode === null || previewNode === undefined
      ? filesTitle
      : [t('runNode').replace('{{node}}', String(previewNode)), filesTitle].filter(part => part !== '').join(' · ')

    return { run, runText, previewUrl, previewTitle, filesTitle, cancelRun }
  }
}
