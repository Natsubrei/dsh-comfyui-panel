import { createRunBar } from './run-bar.js'
import { createCommandPoller } from '../bridge/commands.js'
import { createSync } from '../bridge/sync.js'
import {
  panelApp, bindWorkflowLabel, workflowFileExists, findNode, visibleRect, nodeBounds,
  frameLoadedGraph, keepFramed, flashNodes, applyEdits,
  createEditorAdapter, refreshWorkflowFiles,
} from '../editor/index.js'
import { refreshNodeDefs } from '../editor/tabs.js'
import { createEditReview } from '../editor/review.js'
import { createServiceSettings } from '../pages/settings.js'
import { panelFetch as fetch, panelUrl as PANEL_URL } from '../connection.js'
import { probeMissed, shouldReloadEditor } from '../service-model.js'
import { openCheckedWorkflow } from '../workflow-open.js'
import { isComposingKey } from '../pages/controls.js'
import { mediaNodeTarget } from '../media-rules.js'


/** How long a "file missing" answer is reused before checking userdata again. */
const WORKFLOW_FILE_NEGATIVE_TTL_MS = 4_000

/**
 * Cache answers to `workflowFileExists` without turning a transient miss into
 * a permanent verdict: positive answers are reused, negative answers expire
 * after a short TTL so a file saved moments later is still found, and a burst
 * of pushes inside the TTL makes at most one userdata request per name.
 * @param {{ check: (win: any, name: string) => Promise<boolean>, negativeTtlMs?: number, now?: () => number, maxEntries?: number }} options - lookup and clock.
 */
export function createWorkflowFileChecker({ check, negativeTtlMs = WORKFLOW_FILE_NEGATIVE_TTL_MS, now = () => Date.now(), maxEntries = 200 }) {
  /** @type {Map<string, { exists: boolean, expiresAt: number }>} */
  const cache = new Map()
  /** @type {Map<string, Promise<boolean>>} */
  const inflight = new Map()
  return {
    clear() {
      cache.clear()
    },
    /**
     * @param {any} win - the editor iframe's window.
     * @param {string} name - workflow name relative to `workflows/`, without `.json`.
     * @returns {Promise<boolean>}
     */
    async exists(win, name) {
      if (win === null || win === undefined || typeof name !== 'string' || name.length === 0) return false
      const entry = cache.get(name)
      if (entry !== undefined && (entry.exists || now() < entry.expiresAt)) return entry.exists
      const pending = inflight.get(name)
      if (pending !== undefined) return pending
      const run = (async () => {
        const exists = (await check(win, name)) === true
        cache.set(name, { exists, expiresAt: exists ? Infinity : now() + negativeTtlMs })
        while (cache.size > maxEntries) cache.delete(cache.keys().next().value)
        return exists
      })().finally(() => { inflight.delete(name) })
      inflight.set(name, run)
      return run
    },
  }
}

/**
 * Adopt a Host-held workflow name into the editor tab once its file exists.
 * `isCurrent` is re-checked after the async file lookup so an answer arriving
 * after a session switch or iframe reload never renames (or adopts into) the
 * new session's editor.
 * @param {{ checker: ReturnType<typeof createWorkflowFileChecker>, win: any, app: any, name: string, isCurrent?: () => boolean, onAdopt?: (name: string) => void }} options - lookup and guards.
 * @returns {Promise<boolean>} whether the editor's label changed.
 */
export async function adoptWorkflowFileName({ checker, win, app, name, isCurrent = () => true, onAdopt }) {
  if (win === null || win === undefined || typeof name !== 'string' || name.length === 0) return false
  if (!isCurrent()) return false
  const exists = await checker.exists(win, name)
  if (!exists || !isCurrent()) return false
  if (!bindWorkflowLabel(app, name)) return false
  onAdopt?.(name)
  return true
}

export function createComfyPanel({ React, icon, controls, copyText, TopBar, StageOverlay, OutputsPage, LibraryPage, STATE_URL }) {
  const { createElement: h, useCallback, useEffect, useLayoutEffect, useRef, useState } = React
  const useServiceSettings = createServiceSettings({ React, icon, controls, copyText })
  const useRunBar = createRunBar(React)
  const useCommands = createCommandPoller(React)

  function ComfyPanel({ sessionId, t, compact, assistantOpen, approvalPending, onToggleAssistant, onDraft, onRunCancelled, onSession, onContext, reviewPending, onReview, setCompactOpen }) {
    const iframeRef = useRef(null)
    const appRef = useRef(null)
    const lastForcedAtRef = useRef(0)
    /** Set by an iframe load: the next tick must post even if it looks unchanged. */
    const forceNextRef = useRef(false)
    const fittedRef = useRef(false)
    /** Keeps the fitted graph framed while the workbench resizes the iframe. */
    const framedWatchRef = useRef(null)
    /** Caches workflow file existence (positive answers sticky, misses on a short TTL). */
    const [workflowFileChecker] = useState(() => createWorkflowFileChecker({ check: workflowFileExists }))
    const [status, setStatus] = useState('loading')
    const [bootSeconds, setBootSeconds] = useState(0)
    const [stats, setStats] = useState({ nodes: 0, links: 0, revision: 0, name: null, tabs: 0 })
    const [message, setMessage] = useState('')
    const [lastSyncAt, setLastSyncAt] = useState(0)
    const [notice, setNotice] = useState(null)
    const [editingWindow, setEditingWindow] = useState(true)
    const [connectionId] = useState(() =>
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `panel-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    )
    const sessionRef = useRef(sessionId)
    sessionRef.current = sessionId
    /** Bumped by `reload()`: a new key is a new iframe element. */
    const [frameKey, setFrameKey] = useState(0)
    const previousService = useRef(null)
    const [page, setPage] = useState('canvas')
    const [outputTarget, setOutputTarget] = useState(null)
    useLayoutEffect(() => { setNotice(null) }, [sessionId, frameKey])
    const canvasButton = useRef(/** @type {HTMLButtonElement | null} */ (null))
    // Clicks on page whitespace and disappearing controls can leave focus on body.
    // Listen after menus and the Assistant have had a chance to consume Escape.
    useEffect(() => {
      if (page === 'canvas' || (compact && assistantOpen)) return undefined
      const escape = event => {
        if (event.key !== 'Escape' || event.defaultPrevented || event.repeat || isComposingKey(event)) return
        const desk = canvasButton.current?.closest('.dsh-comfyui-desk')
        if (!desk?.getClientRects().length || desk.closest('[inert], [aria-hidden="true"]')) return
        if (event.target !== document.body && event.target !== document && !desk.contains(event.target)) return
        if (document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return
        event.preventDefault()
        event.stopPropagation()
        const back = /** @type {HTMLButtonElement | null} */ (desk.querySelector('.dsh-comfyui-library [data-back]'))
        if (back) return back.click()
        setPage('canvas')
        canvasButton.current?.focus()
      }
      document.addEventListener('keydown', escape)
      return () => document.removeEventListener('keydown', escape)
    }, [page, compact, assistantOpen])
    const discovery = useRef(null)
    const lastError = useRef(null)
    // Fixed 24-hour HH:MM: `toLocaleTimeString` can grow "12:59 PM" or a
    // localized 上午/下午 marker and wrap a narrow bar.
    const syncTime = new Date(lastSyncAt)
    const syncClock = `${String(syncTime.getHours()).padStart(2, '0')}:${String(syncTime.getMinutes()).padStart(2, '0')}`
    const syncBase = status === 'syncing'
      ? t('syncPending')
      : (lastSyncAt > 0 ? t('syncedAt').replace('{{time}}', syncClock) : '')
    const syncLabel = editingWindow
      ? syncBase
      : [syncBase, t('viewOnly')].filter(part => part !== '').join(' · ')
    const { settingsPage, service, serviceAction, settingsDirty, serverStarting, serverStopped, stage, plan, libraryStart, serverReady, serviceNote } = useServiceSettings({
      page, status, stats, lastSyncAt, syncLabel, bootSeconds, lastError, t,
    })
    // A stopped local server is waiting for Start, even if an old bridge error remains.
    const connectionIssue = serverStopped ? service.remote || stage.failed || serviceNote?.launch : status === 'error' && !serverStarting
    const context = connectionIssue ? 'connection'
      : !serverStarting && service?.health && editingWindow && lastSyncAt && status !== 'loading'
        ? stats.nodes > 0 ? 'workflow' : 'blank' : null
    useLayoutEffect(() => { onContext?.(context) }, [context, onContext])
    const readApp = useCallback(() => {
      const app = panelApp(iframeRef.current?.contentWindow)
      if (app === null) return null
      appRef.current = app
      return app
    }, [])

    const readEditor = useCallback(() => {
      const app = readApp()
      return app === null ? null : createEditorAdapter(app, iframeRef.current?.contentWindow)
    }, [readApp])

    // One loop per session: it owns the last signature, both names and the
    // revision, which have to survive every re-render.
    const loopRef = useRef(null)
    // Kept in refs so the loop always calls the current locale-bound `post`
    // and translator without being rebuilt when the locale changes.
    const tRef = useRef(t)
    tRef.current = t
    const postRef = useRef(null)
    const post = useCallback(async payload => {
      // The body names the session the push captured. An in-flight push from
      // the previous session must not be retargeted by the query string.
      const id = typeof payload?.sessionId === 'string' && payload.sessionId.length > 0 ? payload.sessionId : sessionId
      const response = await fetch(`${STATE_URL}?sessionId=${encodeURIComponent(id)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!response.ok) throw new Error(`${t('syncFailed')} HTTP ${response.status}`)
      return response.json().catch(() => null)
    }, [sessionId, t])
    postRef.current = post
    if (loopRef.current === null || loopRef.current.sessionId !== sessionId) {
      // Cancel pending reads before the next conversation takes over the canvas.
      loopRef.current?.sync.reset()
      loopRef.current = {
        sessionId,
        sync: createSync({
          sessionId,
          allow: () => loopRef.current?.sync === loop,
          editor: readEditor,
          post: payload => postRef.current(payload),
          now: () => Date.now(),
          connectionId,
          onPost: () => {
            // A post makes this graph the known one, so an iframe load's
            // pending invalidation is satisfied.
            forceNextRef.current = false
            setStatus('syncing')
            setMessage('')
          },
          bridgeError: () => tRef.current('bridgeUnavailable'),
        }),
      }
    }
    const loop = loopRef.current.sync

    /**
     * Adopt a name the Host holds for this session.
     *
     * The bar always shows it. The editor's tab follows only when the file
     * really exists, so a stale session label cannot redirect Save.
     * @param {any} app - the editor's `comfyAPI.app.app`.
     * @param {string} name - the Host's name for this session's workflow.
     * @returns {Promise<boolean>} whether the editor's label changed.
     */
    const adoptWorkflowName = useCallback(async (app, name) => {
      const win = iframeRef.current?.contentWindow
      const startedSession = sessionRef.current
      const startedLoop = loopRef.current?.sync
      return adoptWorkflowFileName({
        checker: workflowFileChecker,
        win,
        app,
        name,
        // The lookup is async: by the time it resolves the session, loop, or
        // iframe document may already belong to someone else.
        isCurrent: () => sessionRef.current === startedSession
          && loopRef.current?.sync === startedLoop
          && startedLoop !== undefined
          && iframeRef.current?.contentWindow === win
          && panelApp(win) === app,
        // The editor now carries the name, so the next sync must not report
        // it back as if it were a rename the user just made.
        onAdopt: adoptedName => { startedLoop.adopt(adoptedName) },
      })
    }, [])

    /**
     * Render one push's decision.
     *
     * These updates used to sit inside the push callback; keeping them here
     * leaves the loop free of React while both callers (the timer and the
     * manual sync) still show the same result.
     * @param {any} app - the editor the push read.
     * @param {any} result - the object `sync.push` resolved with.
     * @returns {void}
     */
    const applySync = useCallback((app, result) => {
      if (result.reason === 'unstable') {
        setStatus('syncing')
        return
      }
      if (result.posted !== true) return
      // A snapshot the Host refused because this window is not the editor
      // was not stored. Do not show it as a successful sync.
      if (result.accepted === false) {
        setStatus(current => current === 'syncing' ? 'ready' : current)
        return
      }
      setStats({ nodes: result.nodes, links: result.links, revision: result.revision, name: result.name, tabs: result.tabs })
      // A tool can name the session (save, load) while the panel is open; the
      // editor's tab follows when the file it names really exists.
      if (result.adoptName !== null) void adoptWorkflowName(app, result.adoptName)
      setLastSyncAt(result.at)
      setStatus('ready')
      // A fresh editor opens at ComfyUI's default camera, which leaves parts
      // of the graph off-screen. Frame it once. A later sync must not jump
      // the camera out from under the user.
      if (!fittedRef.current && visibleRect(app.canvas) !== null
        && nodeBounds(app.rootGraph ?? app.graph) !== null) {
        fittedRef.current = true
        void frameLoadedGraph(app).then(framed => {
          // A workflow file stores the camera of the window that saved it;
          // frameLoadedGraph refits when that camera no longer fits this
          // viewport. Once framed, follow the viewport until the user moves
          // the camera, so opening or closing the assistant dock does not
          // leave the graph pinned to a corner. A reload mid-fit must not
          // attach a watcher to the old document.
          if (!framed || readApp() !== app) return
          framedWatchRef.current?.dispose()
          framedWatchRef.current = keepFramed(app)
        }).catch(() => {})
      }
    }, [adoptWorkflowName, readApp])

    const pushNow = useCallback(async (force) => {
      const app = readApp()
      if (app === null) {
        // An initial sync can precede both the service probe and iframe boot.
        // The stage already handles stopped, starting and stalled editors.
        setStatus('loading')
        setMessage('')
        return { posted: false }
      }
      try {
        const result = await loop.push(force)
        applySync(app, result)
        return result
      } catch (error) {
        lastError.current = 'sync'
        setStatus('error')
        setMessage(error instanceof Error ? error.message : String(error))
        throw error
      }
    }, [applySync, loop, readApp, t])

    // Conversations share the visible canvas: switching or creating a session
    // never opens or switches editor tabs. Push the current canvas into the new
    // session's mirror right away so its assistant reads and edits this graph.
    useLayoutEffect(() => {
      setStats(loop.snapshot())
      setLastSyncAt(0)
    }, [loop])
    useEffect(() => {
      let cancelled = false
      void (async () => {
        try {
          await loop.settled()
          if (cancelled) return
          await pushNow(true)
        } catch {
          // The 1.2s tick retries while the editor is reachable.
        }
      })()
      return () => {
        cancelled = true
        loop.reset()
      }
    }, [sessionId, loop, pushNow])

    const editingRef = useRef(editingWindow)
    editingRef.current = editingWindow
    const review = React.useMemo(() => createEditReview({
      sessionId, readApp, publish: onReview,
      canEdit: () => editingRef.current && sessionRef.current === sessionId,
      sync: async () => (await pushNow(true)).hostRevision != null,
      showCanvas: () => { setPage('canvas'); setCompactOpen(false) },
    }), [sessionId, readApp, pushNow, onReview, setCompactOpen])
    useLayoutEffect(() => () => review.clear(), [review, frameKey])
    useEffect(() => () => {
      framedWatchRef.current?.dispose()
      framedWatchRef.current = null
    }, [])
    useCommands({ sessionId, sessionRef, iframeRef, connectionId, readApp, pushNow, loopRef, review, setEditingWindow, setNotice, t })

    const { run, runText, previewUrl, previewTitle, filesTitle, cancelRun } = useRunBar({
      sessionId, sessionRef, iframeRef, frameKey, onRunCancelled, t,
    })

    useEffect(() => {
      if (sessionId === undefined || sessionId === null) return undefined
      let disposed = false
      let timer
      const tick = async () => {
        if (disposed) return
        if (document.visibilityState !== 'visible') return
        const app = readApp()
        if (app === null) {
          setStatus(current => current === 'ready' || current === 'syncing' ? 'loading' : current)
          return
        }
        try {
          const due = Date.now() - lastForcedAtRef.current > 30000
          if (due) lastForcedAtRef.current = Date.now()
          const force = forceNextRef.current || due
          forceNextRef.current = false
          applySync(app, await loop.push(force))
        } catch (error) {
          lastError.current = 'sync'
          setStatus('error')
          setMessage(error instanceof Error ? error.message : String(error))
        }
      }
      timer = setInterval(() => { void tick() }, 1200)
      void tick()
      return () => {
        disposed = true
        clearInterval(timer)
      }
    }, [applySync, loop, readApp, sessionId])

    // Remounting, not navigating: ComfyUI arms a beforeunload guard while the
    // workflow has unsaved changes, and assigning `src` makes the browser ask
    // "leave this page?" about a reload the user never asked for. Replacing
    // the element drops the old document without a navigation (pagehide, no
    // beforeunload), and the new one starts from the same URL.
    const reload = useCallback(() => {
      if (iframeRef.current === null) return
      // The new page fetches its own autosaved graph, so the signature and
      // the name the old one carried say nothing about it.
      loopRef.current?.sync.reset()
      appRef.current = null
      fittedRef.current = false
      framedWatchRef.current?.dispose()
      framedWatchRef.current = null
      workflowFileChecker.clear()
      setStatus('loading')
      setMessage('')
      setFrameKey(key => key + 1)
    }, [sessionId])
    // Remember an actual stop/start through any missed probes during boot.
    useEffect(() => {
      if (service === null) return
      const previous = previousService.current
      if (probeMissed(service) && previous?.health === false) return
      previousService.current = service
      if (shouldReloadEditor(previous, service, !!appRef.current)) reload()
    }, [service, reload])

    useEffect(() => {
      // The boot clock also runs while the Host is starting the child process:
      // "Starting ComfyUI… 12s" is the difference between a progress report
      // and a spinner that looks hung. It must not run while the server is
      // stopped, or an hour of waiting would turn the first second of a real
      // start into "the editor did not load".
      const counting = !serverStopped && (status === 'loading' || serverStarting)
      if (!counting) {
        setBootSeconds(0)
        return undefined
      }
      setBootSeconds(0)
      const started = Date.now()
      const timer = setInterval(() => {
        setBootSeconds(Math.round((Date.now() - started) / 1000))
      }, 1000)
      return () => clearInterval(timer)
    }, [serverStarting, serverStopped, status])

    // A model edit is announced once and fades; it is a glance, not a log.
    useEffect(() => {
      if (notice === null) return undefined
      const timer = setTimeout(() => setNotice(null), 4500)
      return () => clearTimeout(timer)
    }, [notice])

    if (sessionId === undefined || sessionId === null) {
      return h('div', { className: 'dsh-comfyui-panel' },
        h('div', { className: 'dsh-comfyui-notice' }, t('noSession')),
      )
    }

    const navigate = (next, promptId = '') => {
      if (compact && assistantOpen) onToggleAssistant()
      if (next === 'latest-run' && page !== next) setOutputTarget({ sessionId, promptId })
      setPage(next)
      if (next === 'canvas') canvasButton.current?.focus()
    }
    return h(React.Fragment, null,
      h(TopBar, {
        stats,
        settingsDirty,
        syncAlert: !editingWindow ? t('viewOnly') : status === 'syncing' ? t('syncPending') : '',
        syncLabel,
        syncAt: lastSyncAt,
        runText,
        previewUrl,
        previewTitle,
        filesTitle,
        run,
        plan,
        page, canvasButton, onPage: navigate,
        assistantOpen, approvalPending, reviewPending, onToggleAssistant, t,
        onCancel: () => { void cancelRun() },
      }),
      h('div', { className: 'dsh-comfyui-panel', inert: compact && assistantOpen ? 'inert' : undefined },
        message === '' ? null : h('div', { className: 'dsh-comfyui-notice', 'data-tone': status === 'error' ? 'error' : 'info' }, message),
        // Keep the editor at its real size. React 18 forwards inert only as a string attribute.
        h('div', { className: 'dsh-comfyui-stage', inert: page === 'canvas' ? undefined : 'inert' },
          h('iframe', {
            key: frameKey,
            ref: iframeRef,
            className: 'dsh-comfyui-frame',
            title: t('title'),
            src: PANEL_URL,
            allow: 'clipboard-read; clipboard-write; fullscreen',
            onLoad: () => {
              review.clear()
              loopRef.current?.sync.reset()
              forceNextRef.current = true
              appRef.current = null
              fittedRef.current = false
              framedWatchRef.current?.dispose()
              framedWatchRef.current = null
              setStatus('loading')
            },
          }),
          // The iframe paints ComfyUI's own splash first; without this the
          // panel looks stuck on a white rectangle while the frontend boots.
          // A stopped server, a starting one, and a stuck frontend each get
          // their own face: only the last untouched state is a bare spinner.
          h(StageOverlay, {
            stage,
            t,
            onReload: reload, startDisabled: plan.actions[0].disabled,
            onRecover: () => stage.canStart ? void serviceAction('start') : navigate('server'),
          }),
          notice === null ? null : h('div', { className: 'dsh-comfyui-toast' }, notice.text),
        ),
        settingsPage,
        page === 'latest-run' ? h(OutputsPage, { key: sessionId, sessionId, t, onDraft,
          initialPromptId: outputTarget?.sessionId === sessionId ? outputTarget.promptId : '',
          onCanvas: () => navigate('canvas'), canDelete: service?.deletable === true }) : null,
        ['library', 'civitai', 'inputs', 'models'].includes(page) ? h(LibraryPage, {
          key: `${sessionId}:${frameKey}:${page}`, page, sessionId, t, start: libraryStart, serverReady, canvasName: stats.name, discovery, onDraft,
          canDelete: service?.deletable === true,
          readCanvas: () => {
            const app = readApp()
            const graph = app?.rootGraph ?? app?.graph
            if (!graph?.serialize) throw new Error(t('editorNeeded'))
            return graph.serialize()
          },
          onSaved: () => { void refreshWorkflowFiles(readApp()).catch(() => {}) },
          onOpen: async (workflow, name, options) => {
            const app = readApp()
            if (!app) throw new Error(t('editorNeeded'))
            const opened = await openCheckedWorkflow(app, workflow, {
              name,
              label: typeof options?.label === 'string' ? options.label : null,
              copy: options?.copy === true,
              signal: options?.signal,
              sync: async () => (await pushNow(true)).hostRevision != null,
              failure: t('tabFailed'),
            })
            if (opened.preserved) setNotice({ text: t('draftKept') })
            setPage(current => current === page ? 'canvas' : current)
          },
          addMedia: async (/** @type {{name: string, kind?: string}} */ { name, kind = 'image' }) => {
            const target = mediaNodeTarget(kind)
            const app = readApp()
            if (!app) throw new Error(t('editorNeeded'))
            await refreshNodeDefs(app)
            const bounds = nodeBounds(app.rootGraph ?? app.graph)
            const pos = bounds ? [bounds.maxX + 80, bounds.minY] : [0, 0]
            try {
              await applyEdits(app, [{ op: 'add_node', type: target.type, widgets: { [target.widget]: name }, pos }], {
                liteGraph: iframeRef.current?.contentWindow?.LiteGraph,
                sync: async () => (await pushNow(true)).hostRevision ?? null,
                onApplied: (_, ids) => {
                  // The editor cached its combo choices before this upload.
                  const node = findNode(app.rootGraph ?? app.graph, ids.values().next().value)
                  const values = node?.widgets?.find(widget => widget.name === target.widget)?.options?.values
                  if (Array.isArray(values) && !values.includes(name)) values.push(name)
                  flashNodes(app, ids)
                },
              })
            } catch (failure) {
              const message = failure instanceof Error ? failure.message : String(failure)
              if (/Unknown node type/i.test(message)) {
                throw new Error(t('mediaNodeMissing').replace('{{type}}', () => target.type))
              }
              if (/graph is not ready/i.test(message)) throw new Error(t('editorNeeded'))
              throw failure
            }
            await frameLoadedGraph(app).catch(() => {})
            setPage(current => current === page ? 'canvas' : current)
          },
        }) : null,
      ),
    )
  }

  return ComfyPanel
}
