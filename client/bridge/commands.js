import { panelFetch as fetch } from '../connection.js'
import { createEditorAdapter, assertEditTarget, flashNodes, EditBatchError, WorkflowChangedError, AtomicSnapshotUnavailableError } from '../editor/index.js'
import { COMMAND_RECEIPT_TTL_MS, flushCommandReceipts } from './receipts.js'

const COMMAND_POLL_URL = '/api/comfyui/commands/poll'
const COMMAND_RESULT_URL = '/api/comfyui/commands/result'
/** How many times to resend a cached command receipt after a failed POST. */
const COMMAND_RECEIPT_RETRIES = 2
const COMMAND_RECEIPT_CACHE_MAX = 128

/** Keep one poll per session while the editor and callbacks change. */
export function createCommandPoller(React) {
  const { useCallback, useEffect, useRef } = React
  return function useCommands({ sessionId, sessionRef, iframeRef, connectionId, readApp, pushNow, loopRef, review, setEditingWindow, setNotice, t }) {
    const syncNow = useCallback(async (force = true) => {
      try {
        const result = await pushNow(force)
        return result.posted === true && result.accepted !== false
      } catch {
        return false
      }
    }, [pushNow])

    const applyOperations = useCallback(async (app, command) => {
      const finish = review.begin(app, command)
      const adapter = createEditorAdapter(app, iframeRef.current?.contentWindow)
      return adapter.applyEdits(command.operations ?? [], {
        atomic: command.atomic === true,
        sync: async () => {
          try { finish() } catch {
            // A third-party widget can refuse projection after a partial edit.
            // Still deliver the real receipt and synchronize the changed graph.
            setNotice({ text: t('reviewUnavailable'), at: Date.now() })
          }
          return (await pushNow(true)).hostRevision ?? null
        },
        onApplied: (summary, touched) => {
          setNotice({ text: `${t('modelEdited')}: ${summary}`, at: Date.now() })
          flashNodes(app, touched)
        },
      })
    }, [pushNow, review, t])

    const applyWorkflow = useCallback((app, workflow, name) => {
      const adapter = createEditorAdapter(app, iframeRef.current?.contentWindow, {
        sync: async () => syncNow(true),
      })
      return adapter.loadWorkflow(workflow, {
        fit: () => adapter.frameLoadedGraph(),
        name,
      })
    }, [syncNow])

    const switchToTab = useCallback((app, target) => {
      const adapter = createEditorAdapter(app, iframeRef.current?.contentWindow, {
        sync: async () => syncNow(true),
      })
      return adapter.switchTab(target, { fit: () => adapter.frameLoadedGraph() })
    }, [syncNow])

    const closeEditorTab = useCallback((app, target) => {
      const adapter = createEditorAdapter(app, iframeRef.current?.contentWindow, {
        sync: async () => syncNow(true),
      })
      return adapter.closeTab(target)
    }, [syncNow])

    const runCommand = useCallback(async (app, command) => {
      if (review.busy) throw new WorkflowChangedError('The user is restoring an earlier canvas. Read it again after the restore.')
      if (command.kind === 'screenshot') {
        return createEditorAdapter(app, iframeRef.current?.contentWindow).captureScreenshot()
      }
      if (command.kind === 'workflow') return applyWorkflow(app, command.workflow, command.name)
      if (command.kind === 'switch-tab') return switchToTab(app, { name: command.name, path: command.path })
      if (command.kind === 'close-tab') return closeEditorTab(app, { name: command.name, path: command.path })
      // Edit commands carry the Host's view of connection, tab and graph so a
      // user change during the sync interval is caught even before revision moves.
      assertEditTarget(app, command, connectionId)
      return applyOperations(app, command)
    }, [applyOperations, applyWorkflow, switchToTab, closeEditorTab, review])

    const commandRef = useRef(null)
    commandRef.current = runCommand
    const receiptCacheRef = useRef(new Map())

    const rememberReceipt = useCallback((payload) => {
      const cache = receiptCacheRef.current
      const now = Date.now()
      for (const [id, entry] of cache) {
        if (now - entry.at > COMMAND_RECEIPT_TTL_MS) cache.delete(id)
      }
      // A resend keeps the first stamp, so retrying cannot keep an entry alive forever.
      const previous = cache.get(payload.id)
      cache.set(payload.id, { at: previous?.at ?? now, payload, accepted: false })
      if (cache.size <= COMMAND_RECEIPT_CACHE_MAX) return
      const ordered = [...cache.entries()].sort((a, b) => a[1].at - b[1].at)
      const excess = ordered.length - COMMAND_RECEIPT_CACHE_MAX
      for (let i = 0; i < excess; i += 1) cache.delete(ordered[i][0])
    }, [])

    const markReceiptAccepted = (id) => {
      const entry = receiptCacheRef.current.get(id)
      if (entry !== undefined) entry.accepted = true
    }

    /**
     * POST one receipt. `retries` is the number of immediate resends; the
     * background flush uses 0 and relies on the next poll cycle instead.
     */
    const postCommandResult = useCallback(async (payload, retries = COMMAND_RECEIPT_RETRIES) => {
      const body = {
        ...payload,
        connectionId,
      }
      rememberReceipt(body)
      let lastError = null
      for (let attempt = 0; attempt <= retries; attempt += 1) {
        try {
          const response = await fetch(COMMAND_RESULT_URL, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          })
          if (response.ok) {
            markReceiptAccepted(body.id)
            return true
          }
          lastError = new Error(`command result HTTP ${response.status}`)
        } catch (error) {
          lastError = error
        }
      }
      if (retries > 0) console.warn('dsh-comfyui: failed to post command result; it will be resent on the next poll', lastError)
      return false
    }, [rememberReceipt])

    useEffect(() => {
      if (sessionId === undefined || sessionId === null) return undefined
      let disposed = false
      const abort = new AbortController()
      const loop = async () => {
        while (!disposed) {
          try {
            const response = await fetch(COMMAND_POLL_URL, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                sessionId,
                timeoutMs: 20000,
                connectionId,
              }),
              signal: abort.signal,
            })
            if (!response.ok) throw new Error(`command poll HTTP ${response.status}`)
            const data = await response.json()
            if (!disposed && sessionRef.current === sessionId && typeof data?.editing === 'boolean') {
              setEditingWindow(data.editing)
              // Confirmation, not the initial editingWindow=true default.
              // If this window was rejected as not_editor before it held
              // edit rights, post the current graph now.
              loopRef.current?.sync?.setEditing?.(data.editing)
            }
            // The Host answered, so the result route is reachable again:
            // resend receipts that failed earlier, one attempt each.
            await flushCommandReceipts(receiptCacheRef.current, payload => postCommandResult(payload, 0))
            const command = data?.command
            if (command === undefined || command === null) continue
            const cached = typeof command.id === 'string' ? receiptCacheRef.current.get(command.id) : undefined
            if (cached !== undefined) {
              await postCommandResult(cached.payload)
              continue
            }
            if (disposed || sessionRef.current !== sessionId) {
              await postCommandResult({
                sessionId,
                id: command.id,
                ok: false,
                error: 'The ComfyUI editor is closed. Return to ComfyUI and retry.',
              })
              break
            }
            let payload
            try {
              const app = readApp()
              if (app === null) throw new Error('The ComfyUI panel is still loading')
              const value = await commandRef.current(app, command)
              payload = { sessionId, id: command.id, ok: true, value }
            } catch (error) {
              if (error instanceof WorkflowChangedError || error?.code === 'WORKFLOW_CHANGED') {
                payload = {
                  sessionId,
                  id: command.id,
                  ok: false,
                  error: error instanceof Error ? error.message : 'The active graph changed after it was read.',
                  value: {
                    ok: false,
                    code: 'WORKFLOW_CHANGED',
                    message: error instanceof Error ? error.message : 'The active graph changed after it was read.',
                    retryable: false,
                  },
                }
              } else if (error instanceof AtomicSnapshotUnavailableError || error?.code === 'ATOMIC_SNAPSHOT_UNAVAILABLE') {
                payload = {
                  sessionId,
                  id: command.id,
                  ok: false,
                  error: error instanceof Error ? error.message : 'Atomic edit refused: the editor could not snapshot the canvas, so nothing was changed.',
                  value: {
                    ok: false,
                    code: 'ATOMIC_SNAPSHOT_UNAVAILABLE',
                    message: error instanceof Error ? error.message : 'Atomic edit refused: the editor could not snapshot the canvas, so nothing was changed.',
                    retryable: false,
                  },
                }
              } else {
                payload = {
                  sessionId,
                  id: command.id,
                  ok: false,
                  error: error instanceof Error ? error.message : String(error),
                  ...(error instanceof EditBatchError ? { value: error.receipt } : {}),
                }
              }
            }
            await postCommandResult(payload)
          } catch {
            if (disposed) break
            await new Promise(resolve => setTimeout(resolve, 3000))
          }
        }
      }
      void loop()
      return () => {
        disposed = true
        abort.abort()
      }
    }, [postCommandResult, readApp, sessionId])
  }
}
