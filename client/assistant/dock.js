import { panelFetch as fetch } from '../connection.js'
import { isComposingKey } from '../pages/controls.js'
import { createDockMenus } from './menus.js'
import { createReviewCard } from './review.js'
import { DEFAULT_BUSY_ENTER, resolveSubmitMode, watchBusyEnter } from './submission.js'
import { approvalInteraction, approvalRowFor, questionEntry, questionFeed, questionInteraction, questionRowFor } from './questions.js'
import { createDockHistory, dockView, watchDesk } from './history.js'

/** @typedef {import('../../server/desk.js').DeskRow & { messageId?: string }} DockTranscriptRow */
/** @typedef {{ id: string, text: string, accepted: boolean }} DockSubmission */
/** @typedef {{ rows: DockTranscriptRow[], queue: DockTranscriptRow[], live: string, liveReasoning: string, running: boolean, reconnecting: boolean, truncated: boolean, observed: Set<string>, baseSeq?: number }} DockView */

const DESK_CHAT_URL = '/api/comfyui/desk/chat'
const DESK_TRANSCRIPT_URL = '/api/comfyui/desk/transcript'

export function createAssistantDock({ React, icon, contextOf, deskRemote, remoteNamespace, transcript, libraryButton, commandGlyph, commandOutcome, slashMenu, lineCommand, DESK_URL, DOCK_ID }) {
  const { createElement: h, useCallback, useEffect, useLayoutEffect, useRef, useState } = React
  const remoteCall = async fn => {
    try {
      return await fn()
    } catch {
      return null
    }
  }
  const useDockMenus = createDockMenus({ React, icon, deskRemote, commandOutcome, commandGlyph, remoteCall })
  const { TranscriptRow, QuestionCard, ApprovalCard } = transcript
  const ReviewCard = createReviewCard(React)

  /**
   * The session's composer. A line is admitted to the desk session, not answered here.
   * @param {{ t: (key: string) => string, sessionId: string | null, context?: string | null, review?: any, open: boolean, floating: boolean, width: number | undefined, carry: { text: string, message: string } | null, draftRef: { current: ((text: string) => void) | null }, followRef: {current: ((id: string) => boolean) | null}, onSession: (sessionId: string, carry?: { text: string, message: string }) => void, onClose?: () => void, onApprovalChange: (pending: boolean) => void, assistantRef?: { current: { running: boolean, stop: (() => Promise<void>) | null } | null } | null, interruptHint?: boolean, onDismissInterruptHint?: () => void }} props - the dock's session and layout controls.
   * @returns {any} the column.
   */
  function AssistantDock({ t, sessionId, context, open, floating, width, carry, onSession, onClose, draftRef, followRef, assistantRef, onApprovalChange, interruptHint = false, onDismissInterruptHint, review = null }) {
    const deskCtx = contextOf()
    /** @type {[DockView, (view: DockView) => void]} */
    const [view, setView] = useState(() => dockView(createDockHistory().read(), null, false))
    /** @type {[DockSubmission[], (update: (items: DockSubmission[]) => DockSubmission[]) => void]} */
    const [pending, setPending] = useState([])
    const [draft, setDraft] = useState(carry?.text ?? '')
    const [attachment, setAttachment] = useState(null)
    const [attaching, setAttaching] = useState(false)
    const [stopping, setStopping] = useState(false)
    const [canStop, setCanStop] = useState(false)
    const contentRef = useRef(null)
    const following = useRef(true)
    /** Scroll position kept while "Load earlier" prepends an older page. */
    const olderAnchor = useRef(/** @type {null | { top: number, height: number, count: number, first: string | null }} */ (null))
    const [otherSession, setOtherSession] = useState(null)
    const [busy, setBusy] = useState(false)
    /**
     * Synchronous guard for the lazy command-catalog read in `admit`: the
     * `busy` state is not set until after the catalog answers, so a second
     * Enter during that wait must be turned away by a ref instead.
     */
    const catalogLoading = useRef(false)
    /** @type {[null | { message: string, text: string, requestId?: string, mode?: 'queue' | 'steer' }, any]} */
    const [error, setError] = useState(carry === null ? null : { message: carry.message, text: '' })
    /** DSH's `busyEnter` preference (queue or steer while a turn runs), read live from the Host. */
    const [busyEnter, setBusyEnter] = useState(/** @type {'queue' | 'steer'} */ (DEFAULT_BUSY_ENTER))
    /** DSH's own input machine for this session, when the host exposes it. */
    const [native, setNative] = useState(/** @type {null | { sessionId: string, input: any, session: any }} */ (null))
    /** Lines the native session reports as accepted but not yet in the transcript. */
    const [nativePending, setNativePending] = useState(/** @type {{ id: string, text: string, status: string }[]} */ ([]))
    const [inputBusy, setInputBusy] = useState(false)
    /** Native input machine's phase (`plain` while the shell holds a plain draft). */
    const [inputPhase, setInputPhase] = useState('plain')
    /** Whether an older page is in flight behind the "Load earlier" button. */
    const [olderBusy, setOlderBusy] = useState(false)
    /** Whether the log follows new turns; a reader who scrolled up keeps their place. */
    const [stick, setStick] = useState(true)
    /** What the last command answered: the only place its outcome is visible. */
    const [note, setNote] = useState(
      /** @type {{ tone: 'ok' | 'error', text: string } | null} */ (null),
    )
    useEffect(() => {
      if (note === null) return undefined
      const timer = setTimeout(() => setNote(null), 6000)
      return () => clearTimeout(timer)
    }, [note])
    const [questionLive, setQuestionLive] = useState(null)
    const [approvalLive, setApprovalLive] = useState(null)
    useEffect(() => { onApprovalChange?.(approvalLive != null) }, [approvalLive, onApprovalChange])
    const [questionTick, setQuestionTick] = useState(0)
    useEffect(() => {
      if (sessionId === null) return undefined
      let ui = null
      try { ui = deskCtx === null ? null : deskCtx.get('uiSession') } catch { ui = null }
      const source = questionFeed(ui)
      if (source === null) return undefined
      const read = () => {
        let map = null
        try { map = source.getSnapshot() } catch { map = null }
        const entry = questionEntry(typeof map?.get === 'function' ? map.get(sessionId) : null)
        setQuestionLive(questionInteraction(entry, sessionId))
        setApprovalLive(approvalInteraction(entry, sessionId))
      }
      read()
      return source.subscribe(read)
    }, [sessionId, open])
    useEffect(() => {
      if (typeof questionLive?.subscribe !== 'function') return undefined
      return questionLive.subscribe(() => setQuestionTick(value => value + 1))
    }, [questionLive])
    const logRef = useRef(null)
    const inputRef = useRef(/** @type {HTMLTextAreaElement | null} */ (null))
    useLayoutEffect(() => {
      if (floating) inputRef.current?.focus({ preventScroll: true })
    }, [floating])
    useLayoutEffect(() => {
      draftRef.current = text => {
        setDraft(current => current ? `${current}\n${text}` : text)
        requestAnimationFrame(() => {
          const field = inputRef.current
          if (!field) return
          field.focus({ preventScroll: true })
          field.setSelectionRange(field.value.length, field.value.length)
          field.scrollTop = field.scrollHeight
        })
      }
      return () => { draftRef.current = null }
    }, [draftRef])
    useLayoutEffect(() => {
      const field = inputRef.current
      if (field === null) return
      field.style.overflowY = 'hidden'
      field.style.height = 'auto'
      field.style.height = `${field.scrollHeight}px`
      field.style.overflowY = ''
    }, [draft, open, width])
    /** Which row of the `/` menu is highlighted, and whether Esc closed it. */
    const [slashIndex, setSlashIndex] = useState(0)
    const [slashDismissed, setSlashDismissed] = useState(false)
    /** The scroll container of the `/` menu: keyboard focus stays in the textarea. */
    const slashMenuRef = useRef(/** @type {HTMLDivElement | null} */ (null))
    const follow = useRef(null)
    const busyRef = useRef(false)
    busyRef.current = busy
    const sentText = useRef('')
    const sentMode = useRef(/** @type {'queue' | 'steer'} */ ('queue'))
    const lastNotice = useRef(0)
    // Bumped when the session prop changes, so a frame already in flight from
    // the previous follow cannot publish into the next conversation.
    const epoch = useRef(0)
    // The `/` menu is a leading-token trigger, the way the native composer's
    // is: it belongs to the command name being typed and closes when the
    // reader types past it into the argument.
    const leading = draft.trimStart()
    const slashQuery = leading.startsWith('/') && !/^\/\S*\s/u.test(leading) ? leading.slice(1) : null
    const slashOpen = slashQuery !== null && !slashDismissed && !attachment
    const { resetMenu, closeMenu, menuOpen, controls, picker, commands, skills, menuCommand, pickCommand } = useDockMenus({
      sessionId, epoch, t, inputRef, setDraft, setSlashDismissed, setSlashIndex, setNote, slashOpen,
    })
    // Drop the previous session's rows before paint. The first id arrives
    // with nothing local to discard; a later switch must not keep it, and a
    // carried draft is the line the session change failed to admit.
    const [boundSession, setBoundSession] = useState(sessionId)
    // Both focus and the desk watcher can discover a change in another tab.
    useLayoutEffect(() => {
      followRef.current = id => {
        if (id === sessionId) { setOtherSession(null); return false }
        if (busy) return false
        if (draft.trim() || attachment || attaching) {
          setOtherSession(id)
          return false
        }
        onSession(id)
        return true
      }
      return () => { followRef.current = null }
    }, [busy, draft, attachment, attaching, followRef, onSession, sessionId])
    if (boundSession !== sessionId) {
      const previous = boundSession
      setOtherSession(null)
      setBoundSession(sessionId)
      epoch.current += 1
      resetMenu()
      setAttaching(false)
      setStopping(false)
      setOlderBusy(false)
      setNote(null)
      setQuestionLive(null)
      setApprovalLive(null)
      following.current = true
      if (previous !== null) {
        setAttachment(null)
        setView(dockView(createDockHistory().read(), null, false))
        setPending(() => [])
        setBusy(false)
        setInputBusy(false)
        setInputPhase('plain')
        setNative(null)
        setNativePending([])
        setStick(true)
        setSlashDismissed(false)
        setSlashIndex(0)
        if (carry !== null && carry !== undefined) {
          setDraft(typeof carry.text === 'string' ? carry.text : '')
          setError({ message: typeof carry.message === 'string' ? carry.message : '', text: '' })
        } else {
          setDraft('')
          setError(null)
        }
      }
    }
    useEffect(() => {
      if (sessionId === null) return undefined
      const generation = epoch.current
      const controller = new AbortController()
      const current = () => epoch.current === generation
      let identityProbe = true
      follow.current = watchDesk(sessionId, {
        lookup: () => deskRemote('session'),
        load: async (signal, beforeSeq, window) => {
          const params = new URLSearchParams()
          if (beforeSeq !== undefined) params.set('beforeSeq', String(beforeSeq))
          if (window !== undefined && typeof window.maxMessages === 'number') params.set('maxMessages', String(window.maxMessages))
          const query = params.toString()
          const url = query === '' ? DESK_TRANSCRIPT_URL : `${DESK_TRANSCRIPT_URL}?${query}`
          return (await fetch(url, { signal })).json()
        },
        publish: next => { if (current()) setView(next) },
        adopt: id => {
          if (!current() || busyRef.current) return false
          return followRef.current?.(id) ?? false
        },
        // `?current=1` reads the bound id. `current: true` marks a Host that
        // does not resume an agent for that read. An older answer stops the
        // poll; focus and a chat 409 still notice a switch.
        identify: async signal => {
          if (identityProbe === false) return null
          const body = await (await fetch(DESK_URL + '?current=1', { signal })).json()
          if (body?.current !== true) {
            identityProbe = false
            return null
          }
          return body?.ok === true && typeof body.sessionId === 'string' ? body.sessionId : null
        },
      }, controller.signal)
      return () => controller.abort()
    }, [sessionId, onSession])
    const loadOlderPage = useCallback(async () => {
      if (olderBusy) return
      const generation = epoch.current
      const log = logRef.current
      const wasFollowing = following.current
      // Prepending rows must keep the reader on the same line: remember the
      // scroll offset and restore it once the older page has been laid out.
      olderAnchor.current = log === null ? null : {
        top: log.scrollTop, height: log.scrollHeight, count: view.rows.length,
        first: view.rows.length > 0 ? view.rows[0].id : null,
      }
      following.current = false
      setStick(false)
      setOlderBusy(true)
      let loaded = false
      try { loaded = (await follow.current?.loadOlder?.()) === true }
      finally { if (epoch.current === generation) setOlderBusy(false) }
      // Nothing was paged in: give the reader back the follow state.
      if (!loaded && epoch.current === generation) {
        olderAnchor.current = null
        following.current = wasFollowing
        setStick(wasFollowing)
      }
    }, [olderBusy, view.rows.length])
    // The dock draws its own rows, but when the host exposes DSH's services
    // the native input machine still owns submission, queue edits and cancel.
    // Without them (older hosts, unit tests) every path falls back to HTTP.
    useEffect(() => {
      if (sessionId === null) {
        setNative(null)
        setNativePending([])
        setInputBusy(false)
        return undefined
      }
      const sessions = remoteNamespace(deskCtx, 'sessions')
      const conversation = remoteNamespace(deskCtx, 'conversation')
      if (sessions === null || typeof sessions.retain !== 'function' || typeof conversation?.input?.for !== 'function') {
        setNative(null)
        setNativePending([])
        setInputBusy(false)
        return undefined
      }
      let reference
      try {
        reference = sessions.retain(sessionId, { source: 'comfyuiDesk' })
      } catch {
        setNative(null)
        setNativePending([])
        setInputBusy(false)
        return undefined
      }
      let cancelled = false
      let teardown = () => {}
      const attach = binding => {
        if (cancelled) return
        try {
          const input = conversation.input.for(binding.ctx)
          if (typeof input?.submit !== 'function' || typeof input?.state?.subscribe !== 'function' || typeof input?.notices?.subscribe !== 'function') {
            throw new Error('native input unavailable')
          }
          const session = binding.session
          const publishPending = () => {
            let snapshot = null
            try { snapshot = session.getSnapshot?.() ?? null } catch { snapshot = null }
            const list = Array.isArray(snapshot?.pendingSubmissions) ? snapshot.pendingSubmissions : []
            setNativePending(list.map(item => ({
              id: String(item.requestId),
              text: typeof item.text === 'string' ? item.text : '',
              status: item.placement === 'steering' ? 'steering' : item.placement === 'queued' ? 'queued' : 'sending',
            })))
          }
          const stopState = input.state.subscribe(() => {
            const phase = input.state.getSnapshot()?.phase
            setInputBusy(phase === 'adjudicating' || phase === 'submitting' || phase === 'sending')
            setInputPhase(phase === 'plain' ? 'plain' : String(phase ?? 'plain'))
          })
          lastNotice.current = 0
          const stopNotices = input.notices.subscribe(() => {
            const notice = input.notices.getSnapshot()
            if (!notice || typeof notice.text !== 'string' || notice.seq === lastNotice.current) return
            lastNotice.current = notice.seq
            if (notice.level === 'error') {
              const text = sentText.current
              if (text !== '') setDraft(current => current.trim() === '' || current.trim() === text ? text : current)
              setError({ message: notice.text, text, mode: sentMode.current })
            } else {
              setNote({ tone: 'ok', text: notice.text })
            }
          })
          const stopSession = typeof session?.subscribe === 'function' ? session.subscribe(publishPending) : () => {}
          publishPending()
          teardown = () => {
            try { stopState?.() } catch { /* already unsubscribed */ }
            try { stopNotices?.() } catch { /* already unsubscribed */ }
            try { stopSession?.() } catch { /* already unsubscribed */ }
          }
          setNative({ sessionId, input, session })
          const phase = input.state.getSnapshot?.()?.phase
          setInputBusy(phase === 'adjudicating' || phase === 'submitting' || phase === 'sending')
          setInputPhase(phase === 'plain' ? 'plain' : String(phase ?? 'plain'))
        } catch {
          setNative(null)
          setNativePending([])
          setInputBusy(false)
          setInputPhase('plain')
        }
      }
      const fail = () => {
        if (cancelled) return
        setNative(null)
        setNativePending([])
        setInputBusy(false)
      }
      const ready = reference?.ready
      if (ready && typeof ready.then === 'function') ready.then(attach, fail)
      else if (reference?.binding) attach(reference.binding)
      else fail()
      return () => {
        cancelled = true
        teardown()
        try { reference?.release?.() } catch { /* already released */ }
        setNative(null)
        setNativePending([])
        setInputBusy(false)
        setInputPhase('plain')
      }
    }, [sessionId])
    const activeNative = native !== null && native.sessionId === sessionId ? native : null
    const steerable = view.running === true
    const pendingVisible = item => !view.observed.has(item.id) && !view.queue.some(row => row.rpcId === item.id)
    useEffect(() => {
      setPending(current => current.some(item => !pendingVisible(item)) ? current.filter(pendingVisible) : current)
    }, [view])
    const thinking = !view.reconnecting && view.running && questionLive == null && approvalLive == null
    const workingTool = view.rows.at(-1)?.status === 'running'
    useEffect(() => {
      const nativeStop = activeNative !== null && typeof activeNative.session?.cancel === 'function'
      if (view.running) setCanStop(typeof deskRemote('session')?.cancel === 'function' || nativeStop)
      else setCanStop(false)
    }, [view.running, sessionId, open, view.reconnecting, activeNative])
    useLayoutEffect(() => {
      const log = logRef.current
      if (!log || !open || !stick) return undefined
      const followBottom = () => { if (following.current) log.scrollTop = log.scrollHeight }
      followBottom()
      if (typeof ResizeObserver === 'undefined') return undefined
      const observer = new ResizeObserver(followBottom)
      observer.observe(log)
      observer.observe(contentRef.current)
      return () => observer.disconnect()
    }, [open, stick, sessionId])
    useLayoutEffect(() => {
      const log = logRef.current
      const anchor = olderAnchor.current
      if (anchor !== null) {
        const first = view.rows.length > 0 ? view.rows[0].id : null
        if (first === anchor.first && view.rows.length <= anchor.count) {
          // The older page has not arrived yet: a pending row or a status
          // change must not consume the anchor meant for the prepend.
          return
        }
        olderAnchor.current = null
        if (first !== anchor.first && view.rows.length > anchor.count && log !== null) {
          log.scrollTop = anchor.top + (log.scrollHeight - anchor.height)
        }
        return
      }
      if (log && following.current) log.scrollTop = log.scrollHeight
    }, [view, pending, questionLive, approvalLive])
    useLayoutEffect(() => {
      if (open && approvalLive) logRef.current?.querySelector('.dsh-comfyui-approval')?.scrollIntoView({ block: 'nearest' })
    }, [open, approvalLive])
    const onScroll = event => {
      const log = event.currentTarget
      following.current = log.scrollHeight - log.scrollTop - log.clientHeight < 24
      setStick(following.current)
    }
    const jumpToLatest = () => {
      const log = logRef.current
      following.current = true
      if (log !== null) log.scrollTop = log.scrollHeight
      setStick(true)
    }
    /**
     * Admit one line to the desk session.
     * @param {string} message - the trimmed text.
     * @param {{ retry?: boolean, requestId?: string, mode?: 'queue' | 'steer', source?: 'enter' | 'click' }} [options] - retries keep the draft and request identity.
     * @returns {Promise<void>}
     */
    const admit = useCallback(async (message, options = /** @type {{ retry?: boolean, requestId?: string, mode?: 'queue' | 'steer', source?: 'enter' | 'click' }} */ ({})) => {
      const { retry = false, requestId, mode: requestedMode, source = 'enter' } = options
      const generation = epoch.current
      const current = () => epoch.current === generation
      if (busy || inputBusy || message.length === 0) return
      if (sessionId === null) {
        setError({ message: t('assistantClosed'), text: message })
        return
      }
      // A line whose leading name is in the command catalog runs as a command,
      // the same rule the native composer follows; any other `/name` line is a
      // prompt so the Host can expand a skill reference. The catalog may still
      // be loading on a fast first keystroke, so read it before deciding.
      let catalog = commands
      if (catalog === undefined && sessionId !== null && message.trim().startsWith('/')) {
        if (catalogLoading.current) return
        catalogLoading.current = true
        try {
          const listed = deskRemote('commands')
          const reply = listed === null ? null : await remoteCall(() => listed.list(sessionId))
          if (!current()) return
          catalog = reply?.ok === true && Array.isArray(reply.value) ? reply.value : []
        } finally {
          catalogLoading.current = false
        }
      }
      if (lineCommand(message, catalog) !== null) {
        const remote = deskRemote('commands')
        if (remote === null) {
          setError({ message: t('commandFailed'), text: message })
          return
        }
        setBusy(true)
        setError(null)
        if (!retry) setDraft('')
        const result = await remoteCall(() => remote.execute(sessionId, message.trim(), []))
        if (!current()) return
        setBusy(false)
        const outcome = commandOutcome(result)
        if (outcome !== null) setNote(outcome)
        else {
          setError({ message: result?.error?.message ?? t('commandFailed'), text: message })
          setDraft(value => value || message)
        }
        void follow.current?.refresh()
        return
      }
      const mode = requestedMode === 'steer' && steerable ? 'steer' : 'queue'
      // When DSH's input machine is attached it owns the turn; the dock only
      // hands it the line. The shell is shared with the native composer, so
      // touch it only while it holds nothing the user owns: a plain phase,
      // no attachments, and an empty draft (or the same line on retry).
      let shellDraft = null
      if (activeNative !== null) {
        try {
          const shell = activeNative.input.state.getSnapshot?.()
          if (shell?.phase === 'plain' && (shell.attachmentIds?.length ?? 0) === 0
            && (shell.draft === '' || shell.draft === message)) shellDraft = shell.draft
        } catch { shellDraft = null }
      }
      if (activeNative !== null && shellDraft !== null) {
        sentText.current = message
        sentMode.current = mode
        let submitted = false
        try {
          if (shellDraft !== message) activeNative.input.setDraft(message)
          const ready = activeNative.input.state.getSnapshot?.()
          if (ready?.phase === 'plain' && ready?.draft === message && (ready?.attachmentIds?.length ?? 0) === 0) {
            activeNative.input.submit(mode, source)
            submitted = true
          }
        } catch {
          // Fall through to the HTTP bridge: the native machine refused the line.
        }
        if (submitted) {
          if (!retry) { setDraft(''); setAttachment(null) }
          else setDraft(value => value.trim() === message ? '' : value)
          setError(null)
          following.current = true
          setStick(true)
          void follow.current?.refresh()
          return
        }
        // Put back only what this attempt changed: shellDraft is '' here.
        if (shellDraft !== message) {
          try { activeNative.input.setDraft(shellDraft) } catch { /* best effort */ }
        }
      }
      const id = requestId ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
      const failed = detail => {
        setPending(current => current.filter(item => item.id !== id))
        setDraft(current => current === '' ? message : current)
        setError({ message: detail || t('assistantFailed'), text: message, requestId: id, mode })
      }
      setBusy(true)
      setError(null)
      following.current = true
      setStick(true)
      setPending(current => [...current, { id, text: message, accepted: false }])
      if (!retry) { setDraft(''); setAttachment(null) }
      else setDraft(value => value.trim() === message ? '' : value)
      try {
        const response = await fetch(DESK_CHAT_URL, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ message, sessionId, requestId: id, mode }),
        })
        if (!current()) return
        const body = await response.json().catch(() => null)
        if (!current()) return
        if (response.status === 409 && typeof body?.sessionId === 'string' && body.sessionId !== sessionId) {
          setPending(current => current.filter(item => item.id !== id))
          setDraft(current => current === '' ? message : current)
          setError({ message: t('assistantSessionChanged'), text: '', mode })
          if (inputRef.current?.value?.trim()) {
            setError(null)
            setOtherSession(body.sessionId)
          } else onSession(body.sessionId, { text: message, message: t('assistantSessionChanged') })
        } else if (body?.ok !== true) {
          failed(typeof body?.error === 'string' ? body.error : '')
        } else {
          setPending(current => current.map(item => item.id === id ? { ...item, accepted: true } : item))
          void follow.current?.refresh()
        }
      } catch {
        if (current()) failed('')
      } finally {
        if (current()) setBusy(false)
      }
    }, [activeNative, busy, commands, inputBusy, onSession, sessionId, steerable, t])
    const queueUpdate = useCallback(async (itemId, action) => {
      if (activeNative !== null && typeof activeNative.session?.updateQueue === 'function') {
        return remoteCall(() => activeNative.session.updateQueue(itemId, action))
      }
      const remote = deskRemote('session')
      if (remote === null || typeof remote.updateQueue !== 'function') return null
      return remoteCall(() => remote.updateQueue({ sessionId, itemId, action }))
    }, [activeNative, sessionId])
    const queueFailure = reply => {
      const code = reply?.error?.code
      if (code === 'session/queue-item-not-found') { void follow.current?.refresh(); return }
      if (code === 'session/steer-unavailable') {
        setNote({ tone: 'error', text: t('assistantSteerUnavailable') })
        void follow.current?.refresh()
        return
      }
      setError({ message: reply?.error?.message || t('dockQueueFailed'), text: '' })
    }
    const runQueueAction = useCallback(async (row, action, onDone) => {
      if (!row?.messageId) return
      const generation = epoch.current
      const reply = await queueUpdate(row.messageId, action)
      if (generation !== epoch.current) return
      if (reply?.ok !== true) { queueFailure(reply); return }
      if (onDone) onDone(row)
      else void follow.current?.refresh()
    }, [queueUpdate, t])
    const editQueueRow = useCallback(row => runQueueAction(row, { kind: 'remove' }, edited => {
      const text = typeof edited.text === 'string' ? edited.text : ''
      setDraft(current => current.trim() === '' ? text : `${current.trimEnd()}\n${text}`)
      setError(null)
      requestAnimationFrame(() => inputRef.current?.focus())
    }), [runQueueAction])
    const steerQueueRow = useCallback(async row => {
      await runQueueAction(row, { kind: 'steer' })
    }, [runQueueAction])
    const removeQueueRow = useCallback(async row => {
      await runQueueAction(row, { kind: 'remove' })
    }, [runQueueAction])
    // DSH's InputBar: `busyEnter` is the Host's queue/steer preference, read
    // live from the `conversation.composer.bar` slot's `hooks.busyEnter`.
    useEffect(() => watchBusyEnter(deskCtx, sessionId, setBusyEnter), [sessionId])
    const plainMessageDraft = draft.trim() !== '' && inputPhase === 'plain' && !draft.trimStart().startsWith('/')
    const primarySubmitMode = resolveSubmitMode(busyEnter, steerable, 'enter', steerable)
    // An empty draft cannot hold an open `/` menu, so no separate command-menu check is needed.
    const canSteerQueue = !busy && !inputBusy && !attaching && !attachment
      && draft.trim() === '' && steerable && view.queue.length > 0
    const steerAllQueued = useCallback(async () => {
      if (!steerable || draft.trim() !== '') return
      // Native DSH shell exposes `input.steerQueue()` (hub steers inbox next-turn).
      if (activeNative !== null && typeof activeNative.input?.steerQueue === 'function') {
        try { activeNative.input.steerQueue(); return } catch { /* fall back to per-item updates */ }
      }
      const queued = view.queue.filter(row => row.status === 'queued' && row.messageId)
      if (queued.length === 0) return
      const generation = epoch.current
      for (const row of queued) {
        const reply = await queueUpdate(row.messageId, { kind: 'steer' })
        if (generation !== epoch.current) return
        if (reply?.ok !== true) {
          const code = reply?.error?.code
          if (code === 'session/steer-unavailable' || code === 'session/queue-item-not-found') return
          setNote({ tone: 'error', text: t('queueSteerFailed') })
          return
        }
      }
      void follow.current?.refresh()
    }, [activeNative, draft, queueUpdate, steerable, t, view.queue])
    const send = (event, gesture = 'enter') => {
      event.preventDefault()
      if (attaching || busy || inputBusy) return
      if (attachment && draft.trimStart().startsWith('/')) { setError({ message: t('dockCommandFile'), text: '' }); return }
      const line = [draft.trim(), attachment?.body].filter(Boolean).join('\n\n')
      if (line.length > 4000) { setError({ message: t('dockLimit'), text: '' }); return }
      // Accelerated Enter on an empty draft steers everything already queued
      // into the running turn; otherwise Ctrl/Cmd+Enter flips queue vs steer.
      if (gesture === 'accelerated' && canSteerQueue) {
        void steerAllQueued()
        return
      }
      const mode = resolveSubmitMode(busyEnter, steerable, gesture === 'click' ? 'enter' : gesture, steerable)
      const source = gesture === 'click' ? 'click' : 'enter'
      void admit(line, error?.text === line ? { requestId: error.requestId, mode, source } : { mode, source })
    }
    /** @param {File} file */
    const attach = async file => {
      if (!file || attaching || busy) return
      const generation = epoch.current
      setAttaching(true)
      try {
        if (!/\.(?:txt|md|json)$/iu.test(file.name)) throw new Error(t('dockAttachmentError'))
        if (file.size > 16000) throw new Error(t('dockLimit'))
        const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
        if (!text.trim() || text.includes('\0')) throw new Error(t('dockAttachmentError'))
        const fence = '`'.repeat(Math.max(3, ...Array.from(text.matchAll(/`+/gu), match => match[0].length + 1)))
        const body = `[${file.name.replace(/[\r\n]/gu, ' ')}]\n${fence}\n${text}\n${fence}`
        if (body.length > 4000) throw new Error(t('dockLimit'))
        if (generation !== epoch.current) return
        setAttachment({ name: file.name, body })
        setError(null)
        inputRef.current?.focus()
      } catch (reason) {
        if (generation === epoch.current) setError({ message: reason instanceof Error && reason.message === t('dockLimit') ? reason.message : t('dockAttachmentError'), text: '' })
      } finally { if (generation === epoch.current) setAttaching(false) }
    }
    const stopResponse = async () => {
      if (!sessionId || stopping) return
      const generation = epoch.current
      setStopping(true)
      const nativeStop = activeNative !== null && typeof activeNative.session?.cancel === 'function'
      const reply = nativeStop
        ? await remoteCall(() => activeNative.session.cancel())
        : await remoteCall(() => deskRemote('session')?.cancel({ sessionId }))
      if (generation !== epoch.current) return
      setStopping(false)
      if (reply?.ok !== true) setNote({ tone: 'error', text: nativeStop ? t('dockStopFailed') : (reply?.error?.message || t('dockStopFailed')) })
      void follow.current?.refresh()
    }
    if (assistantRef) assistantRef.current = { running: view.running === true, stop: stopResponse }
    useEffect(() => {
      if (interruptHint && !view.running) onDismissInterruptHint?.()
    }, [interruptHint, view.running, onDismissInterruptHint])
    const startNew = () => {
      if (busy || inputBusy) return
      if ((draft.trim() || attachment || attaching) && !window.confirm(t('assistantNewConfirm'))) return
      const generation = epoch.current
      setBusy(true)
      setError(null)
      const fail = message => {
        if (epoch.current !== generation) return
        setError({ message: message || t('assistantFailed'), text: '' })
      }
      void (async () => {
        try {
          // New conversation only: the canvas on screen stays exactly as it is.
          const response = await fetch(DESK_URL, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'new' }),
          })
          const body = await response.json().catch(() => null)
          if (epoch.current !== generation) return
          if (body?.ok === true && typeof body.sessionId === 'string') onSession(body.sessionId)
          else {
            fail(typeof body?.error === 'string' && body.error.length > 0 ? body.error : t('assistantFailed'))
          }
        } catch {
          fail(t('assistantFailed'))
        } finally {
          if (epoch.current === generation) setBusy(false)
        }
      })()
    }
    const shown = [...view.rows]
    if (view.liveReasoning !== '') shown.push({ id: 'live-reasoning', role: 'reasoning', text: view.liveReasoning, status: 'running' })
    if (view.live !== '') shown.push({ id: 'live', role: 'assistant', text: view.live, status: 'streaming' })
    shown.push(...view.queue)
    for (const item of pending.filter(pendingVisible)) {
      shown.push({ id: 'pending-' + item.id, role: 'user', text: item.text, status: item.accepted ? 'queued' : 'sending' })
    }
    for (const item of nativePending.filter(pendingVisible)) {
      shown.push({ id: 'native-' + item.id, role: 'user', text: item.text, status: item.status })
    }
    const displayedError = error?.requestId !== undefined && !pendingVisible({ id: error.requestId }) ? null : error
    const waiting = questionLive != null
    const badge = view.reconnecting ? 'assistantReconnecting' : approvalLive != null ? 'approvalOpen' : waiting ? 'questionOpen' : thinking ? 'assistantWorking' : view.queue.length > 0 ? 'assistantQueued' : null
    const showStarter = !shown.length && !badge && sessionId && !busy && !inputBusy && !displayedError
      && !draft && !attachment && !attaching && inputPhase === 'plain'
    const suggestions = context === 'workflow'
      ? [['canvas', 'suggestExplain', 'draftExplain'], ['search', 'suggestCheck', 'draftCheckCanvas'], ['server', 'suggestTune', 'draftTune']]
      : context === 'connection' ? [['server', 'suggestConnect', 'draftConnect']]
        : context === 'blank' ? [['library', 'suggestBrowse', 'draftBrowse']] : []
    const title = (!view.truncated && view.rows.find(row => row.role === 'user' && row.text)?.text.split('\n')[0].slice(0, 100)) || t('assistant')
    const askedRow = questionRowFor(shown, questionLive)
    const approvalRow = approvalRowFor(shown, approvalLive)
    const resolveLocaleText = typeof deskCtx?.locale?.resolveText === 'function'
      ? value => deskCtx.locale.resolveText(value)
      : undefined
    const slashSections = slashOpen ? slashMenu(commands, slashQuery, t, skills) : []
    const slashRows = slashSections.flatMap(section => section.rows)
    // The native menu shows its loading skeleton until the catalogs answer
    // and closes when no candidate matches; only those two states are drawn.
    const slashLoading = slashOpen && commands === undefined
    const active = slashRows.length === 0 ? 0 : Math.min(slashIndex, slashRows.length - 1)
    const activeRow = slashRows[active]
    const activeRowKey = activeRow === undefined ? '' : activeRow.kind + '\u0000' + activeRow.name
    // Focus stays in the textarea (combobox pattern), so the browser never
    // scrolls the highlighted option into view on arrow keys. Nudge only the
    // menu's own scroll offset (like the native menu's block: 'nearest') so
    // the conversation behind it does not move.
    useLayoutEffect(() => {
      if (!slashOpen) return
      const menu = slashMenuRef.current
      if (menu === null || typeof menu.getBoundingClientRect !== 'function') return
      const selected = menu.querySelector('[data-selected="true"]')
      if (selected === null || typeof selected.getBoundingClientRect !== 'function') return
      const box = menu.getBoundingClientRect()
      const row = selected.getBoundingClientRect()
      if (row.top < box.top) menu.scrollTop -= box.top - row.top
      else if (row.bottom > box.bottom) menu.scrollTop += row.bottom - box.bottom
    }, [slashOpen, slashQuery, activeRowKey, slashRows.length, slashLoading])
    return h('aside', {
      id: DOCK_ID,
      className: 'dsh-comfyui-dock',
      hidden: !open,
      style: { width },
      'aria-label': t('assistant'),
      onKeyDown: event => {
        if (event.key !== 'Escape' || event.defaultPrevented || isComposingKey(event.nativeEvent)) return
        if (!slashOpen && !menuOpen) return
        event.preventDefault()
        event.stopPropagation()
        if (slashOpen) setSlashDismissed(true)
        closeMenu()
        inputRef.current?.focus({ preventScroll: true })
      },
    },
      h('header', { className: 'dsh-comfyui-dock-head' },
        h('div', { className: 'dsh-comfyui-dock-title' },
          h('strong', { title, 'aria-label': `${t('assistant')} · ${title}` }, title),
          badge === null ? null : h('span', { className: 'dsh-comfyui-dock-badge', role: 'status' }, t(badge)),
        ),
        h('button', {
          type: 'button',
          className: 'dsh-comfyui-button dsh-comfyui-dock-new',
          disabled: busy || inputBusy || sessionId === null,
          onClick: startNew,
        }, t('assistantNew')),
        floating && h('button', {
          type: 'button',
          className: 'dsh-comfyui-button dsh-comfyui-dock-close',
          'aria-label': t('close'),
          title: t('close'),
          onClick: onClose,
        }, icon('clear', 16)),
      ),
      open ? h('div', { className: 'dsh-comfyui-dock-log', ref: logRef, onScroll, tabIndex: 0, 'aria-label': t('assistant') },
        h('div', { ref: contentRef, className: 'dsh-comfyui-dock-content' },
        showStarter ? h('div', { className: 'dsh-comfyui-dock-empty' },
          h('p', null, t(suggestions.length ? 'dockSuggestHint' : 'dockEmpty')),
          suggestions.map(([symbol, label, question]) => h('button', {
            type: 'button', key: question, className: 'dsh-comfyui-suggestion', title: t(question),
            onClick: () => draftRef.current?.(t(question)),
          }, icon(/** @type {'canvas' | 'search' | 'server' | 'library'} */ (symbol), 16), t(label), icon('right', 14))),
        ) : null,
        view.truncated && shown.length > 0
          ? h('div', { className: 'dsh-comfyui-dock-older' },
            h('button', {
              type: 'button',
              className: 'dsh-comfyui-dock-older-button',
              disabled: olderBusy,
              onClick: () => { void loadOlderPage() },
            }, olderBusy ? t('dockLoadingOlder') : t('dockLoadOlder')))
          : null,
        shown.map(row => h(TranscriptRow, {
          key: `${sessionId}:${row.id}`, row, t, sessionId,
          asked: askedRow?.id === row.id ? questionLive : null,
          approval: approvalRow?.id === row.id ? approvalLive : null,
          resolveText: approvalRow?.id === row.id ? resolveLocaleText : undefined,
          questionTick: askedRow?.id === row.id ? questionTick : 0,
          queueRunning: steerable,
          onEditQueue: editQueueRow,
          onSteerQueue: steerQueueRow,
          onRemoveQueue: removeQueueRow,
        })),
        questionLive && askedRow == null
          ? h(QuestionCard, {
            key: questionLive.key ?? questionLive.callId ?? 'live-question',
            questions: questionLive.questions,
            state: questionLive.snapshot?.().state === 'continued' ? 'continued' : 'open',
            callId: questionLive.callId ?? null,
            sessionId, asked: questionLive, t,
          })
          : null,
        approvalLive && approvalRow == null
          ? h(ApprovalCard, {
            key: approvalLive.key ?? approvalLive.callId ?? 'live-approval',
            approval: approvalLive,
            args: approvalLive.args ?? approvalLive.arguments ?? null,
            t,
            resolveText: resolveLocaleText,
          })
          : null,
        thinking && !workingTool && view.live === '' && view.liveReasoning === '' ? h('div', { className: 'dsh-comfyui-dock-row', 'data-role': 'assistant', 'data-thinking': 'true' },
          h('div', { className: 'dsh-comfyui-thinking' },
            h('span', { className: 'dsh-comfyui-thinking-dot' }),
            h('span', { className: 'dsh-comfyui-thinking-dot' }),
            h('span', { className: 'dsh-comfyui-thinking-dot' }),
            h('span', { className: 'dsh-comfyui-thinking-label' }, t('assistantThinking')))) : null,
      )) : null,
      open ? h('button', {
        type: 'button',
        className: 'dsh-comfyui-dock-jump',
        hidden: stick || shown.length === 0,
        onClick: jumpToLatest,
      }, t('assistantJump')) : null,
      open && interruptHint ? h('div', { className: 'dsh-comfyui-dock-note dsh-comfyui-dock-interrupt', role: 'status' },
        h('span', null, t('runInterruptedAssistantRunning')),
        h('div', { className: 'dsh-comfyui-dock-interrupt-actions' },
          canStop ? libraryButton(t('stopAssistantToo'), () => { onDismissInterruptHint?.(); void stopResponse() }, stopping) : null,
          h('button', { type: 'button', className: 'dsh-comfyui-dock-action', 'aria-label': t('dockDismiss'), onClick: () => onDismissInterruptHint?.() }, icon('clear', 14)),
        ),
      ) : null,
      open && otherSession && h('div', { className: 'dsh-comfyui-dock-note', role: 'status' },
        t('assistantOtherSession'), ' ', libraryButton(t('assistantSwitch'), () => {
          if (window.confirm(t('assistantSwitchConfirm'))) onSession(otherSession)
        }, busy)),
      open && note !== null
        ? h('div', { className: 'dsh-comfyui-dock-note', 'data-tone': note.tone }, note.text)
        : null,
      open && displayedError !== null ? h('div', { className: 'dsh-comfyui-dock-error', role: 'alert' },
        h('span', { className: 'dsh-comfyui-dock-error-text' }, displayedError.message),
        h('button', { type: 'button', className: 'dsh-comfyui-dock-action', 'aria-label': t('dockDismiss'), onClick: () => setError(null) }, icon('clear', 14)),
        displayedError.text.length > 0 && !busy && !inputBusy
          ? h('button', {
            type: 'button',
            className: 'dsh-comfyui-dock-retry',
            onClick: () => { void admit(displayedError.text, { retry: true, requestId: displayedError.requestId, mode: displayedError.mode }) },
          }, t('retry'))
          : null) : null,
      open && review && h(ReviewCard, {
        key: review.turnId, review, t, running: view.running || view.reconnecting,
        onDone: text => setNote({ tone: 'ok', text }),
      }),
      open ? controls : null,
      open && attachment ? h('div', { className: 'dsh-comfyui-dock-file' }, h('span', null, attachment.name),
        h('button', { type: 'button', 'aria-label': t('dockRemove'), className: 'dsh-comfyui-dock-action', onClick: () => setAttachment(null) }, icon('clear', 14))) : null,
      open ? h('form', { className: 'dsh-comfyui-dock-form', onSubmit: event => send(event, 'enter') },
        h('textarea', {
          ref: inputRef,
          title: t('dockSendHint'),
          className: 'dsh-comfyui-dock-input',
          rows: 1,
          value: draft,
          placeholder: canSteerQueue ? t('steerQueuePlaceholder') : t('assistantPlaceholder'),
          'aria-label': canSteerQueue ? t('steerQueuePlaceholder') : t('assistantPlaceholder'),
          onPaste: event => {
            const pasted = event.clipboardData?.files?.[0]
              ?? [...(event.clipboardData?.items ?? [])].find(item => item.kind === 'file')?.getAsFile()
            if (!pasted) return
            event.preventDefault()
            void attach(pasted)
          },
          onChange: event => {
            setDraft(event.target.value)
            setSlashIndex(0)
            setSlashDismissed(false)
          },
          onKeyDown: event => {
            if (isComposingKey(event.nativeEvent)) return
            if (slashOpen) {
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault()
                if (slashRows.length > 0) {
                  const step = event.key === 'ArrowDown' ? 1 : -1
                  setSlashIndex((active + step + slashRows.length) % slashRows.length)
                }
                return
              }
              if (event.key === 'Enter' && !event.shiftKey && slashRows.length > 0) {
                event.preventDefault()
                pickCommand(slashRows[active])
                return
              }
              // Tab takes the highlighted row like the native menu; Shift+Tab
              // closes the menu without settling. With no menu drawn the key
              // keeps its normal focus behavior.
              if (event.key === 'Tab' && !event.shiftKey && slashRows.length > 0) {
                event.preventDefault()
                pickCommand(slashRows[active])
                return
              }
              if (event.key === 'Tab' && event.shiftKey && (slashLoading || slashRows.length > 0)) {
                event.preventDefault()
                setSlashDismissed(true)
                return
              }
            }
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault()
              if (event.ctrlKey || event.metaKey) send(event, 'accelerated')
              else event.currentTarget.form?.requestSubmit()
            }
          },
        }),
        canStop && view.running && !draft.trim() && !attachment ? h('button', {
          type: 'button', className: 'dsh-comfyui-send', 'data-stop': true, disabled: stopping,
          onClick: stopResponse, title: t('dockStop'), 'aria-label': t('dockStop'),
        }, icon('stop', 16)) : h('button', {
          className: 'dsh-comfyui-send',
          type: 'button',
          disabled: busy || inputBusy || attaching || (!draft.trim() && !attachment),
          onClick: event => send(event, 'click'),
          'aria-label': busy || inputBusy
            ? t('dockSending')
            : steerable && plainMessageDraft
              ? t(primarySubmitMode === 'steer' ? 'dockSendSteer' : 'dockSendQueue')
              : t('dockSendDefault'),
          title: busy || inputBusy
            ? t('dockSending')
            : steerable && plainMessageDraft
              ? t(primarySubmitMode === 'steer' ? 'dockSendSteer' : 'dockSendQueue')
              : t('dockSendDefault'),
        }, icon('send', 17)),
        slashOpen && (slashLoading || slashSections.length > 0)
          ? h('div', {
            ref: slashMenuRef,
            className: 'dsh-comfyui-dock-menu',
            role: 'listbox',
            'aria-label': t('sectionCommands'),
          },
            // Commands come from the session registry, so a plugin that adds
            // /rewind appears here without this file knowing it. An empty
            // query is the native menu's sections; a typed one is the ranked
            // matches. A catalog that has not answered yet is loading, not
            // empty.
            slashLoading
              ? h('p', { key: 'loading', className: 'dsh-comfyui-dock-menu-empty' }, t('slashLoading'))
              : slashSections.map((section, sectionIndex) => h('div', { key: 's' + String(sectionIndex) },
                section.title === null
                  ? null
                  : h('p', { className: 'dsh-comfyui-dock-menu-head' }, section.title),
                section.rows.map(row => menuCommand(row, slashRows[active] === row, () => {
                  const index = slashRows.indexOf(row)
                  if (index >= 0 && index !== active) setSlashIndex(index)
                })))))
          : picker,
      ) : null,
    )
  }

  return { AssistantDock }
}
