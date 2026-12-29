/**
 * Host-side run submission, seed control, cancel, and run ownership.
 */
import { mkdtemp, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { listRunOutputs } from './outputs.js'
import { mediaFromFilename } from './media-types.js'
import { RunOwnerNotDurable } from './storage.js'
import { submissionOrder } from './session-store.js'
import { isQueue, queueHas, SETTLED_RUN_STATUSES, TERMINAL_RUN_STATUSES } from './run-tracker.js'

import { applySeedControls } from './seed-controls.js'
import { applyPromptOverrides } from './prompt-overrides.js'
import {
  executionFromHistory, executionFromQueue, findSubmissionInHistory, findSubmissionInQueue,
  getPendingSubmission, promptExtraData, putPendingSubmission, submissionUnknownBody,
} from './submission-helpers.js'
import {
  MAX_OUTPUT_AUDIO_BYTES, MAX_OUTPUT_IMAGE_BYTES, MAX_OUTPUT_VIDEO_BYTES, clampOffset, collectOutputImages,
  collectOutputMedia, historyReport, outputImageMediaType, outputPage,
} from './execution-outputs.js'

export { applySeedControls }
export {
  applyPromptOverrides, copyApiPrompt, describeObjectInfoInput, findObjectInfoInputSpec, overrideSchemaReason,
} from './prompt-overrides.js'
export {
  PENDING_SUBMISSION_MAX, PENDING_SUBMISSION_TTL_MS, executionFromExtra, executionFromHistory, executionFromQueue,
  findSubmissionInHistory, findSubmissionInQueue, getPendingSubmission, promptExtraData, prunePendingSubmissions,
  putPendingSubmission, submissionUnknownBody,
} from './submission-helpers.js'
export {
  MAX_OUTPUT_AUDIO_BYTES, MAX_OUTPUT_IMAGE_BYTES, MAX_OUTPUT_IMAGES, MAX_OUTPUT_MEDIA, MAX_OUTPUT_VIDEO_BYTES,
  OUTPUT_IMAGE_TIMEOUT_MS, OUTPUT_PAGE_SIZE, clampOffset, collectOutputImages, collectOutputMedia,
  createDeletedOutputTracker, historyReport, outputImageMediaType, outputPage,
} from './execution-outputs.js'

/** @param {unknown} value */
function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * @param {Record<string, any>} deps - collaborators from apply()
 */
export function createExecution(deps) {
  const {
    sessionStore, store, tracker, runWaits, commands,
    fetchJson, fetchBytes, clientId, ctx,
    delay, clamp,
    sessionDirectory,
    objectInfoCache,
  } = deps

  /** In-memory intents for lost `/prompt` responses and recent recoveries. Not persisted.
   * Survives agent/disposed (clear/compaction): the same session id may return with a new agent.
   * Entries expire by TTL or the process-wide cap — not by dispose. */
  /** @type {Map<string, { sessionId: string, at: number, revision: number, ticket?: any, seeds?: any, executionNotes?: any, promptId?: string, cursorEntries?: Array<[string, { from: number, used: number }]>, seedSeq?: number }>} */
  const pendingSubmissions = new Map()
  /** In-flight recoverLostSubmission promises, keyed by submissionId. */
  /** @type {Map<string, Promise<{ text: string, prompt_id?: string, seeds?: any, executionNotes?: any } | null>>} */
  const recoveringSubmissions = new Map()
  /** Per-session chain: seed calc → /prompt → cursor commit. GPU wait is outside. */
  /** @type {Map<string, Promise<void>>} */
  const sessionSubmitGates = new Map()

  /**
   * Best-effort `/object_info` for override schema checks. Shares the Host
   * cache with comfyui_node_info. A miss returns null so overrides fall back
   * to scalar-only validation instead of rejecting every value.
   * @returns {Promise<any | null>}
   */
  async function loadObjectInfoSafe(signal) {
    if (objectInfoCache == null) return null
    const holdMs = typeof objectInfoCache.testHoldMs === 'number' ? objectInfoCache.testHoldMs : 0
    if (holdMs > 0) {
      objectInfoCache.testHoldMs = 0
      await delay(holdMs)
    }
    if (objectInfoCache.data !== null && Date.now() - objectInfoCache.at < 15_000) {
      return objectInfoCache.data
    }
    try {
      const response = await fetchJson('/object_info', 30000, { signal })
      if (response.ok !== true || !isObject(response.data)) return null
      objectInfoCache.at = Date.now()
      objectInfoCache.data = response.data
      return response.data
    } catch {
      return null
    }
  }

  /**
   * Serialize seed calculation, /prompt submission, and cursor commit per session.
   * A rejected or failed submission must leave the gate free for the next run.
   * @template T
   * @param {string} sessionId
   * @param {() => Promise<T>} fn
   * @returns {Promise<T>}
   */
  async function withSessionSubmit(sessionId, fn) {
    const previous = sessionSubmitGates.get(sessionId) ?? Promise.resolve()
    let release = /** @type {() => void} */ (() => {})
    const gate = new Promise(/** @param {(value?: void) => void} resolve */ resolve => { release = () => resolve() })
    const chained = previous.catch(() => {}).then(() => gate)
    sessionSubmitGates.set(sessionId, chained)
    await previous.catch(() => {})
    try {
      return await fn()
    } finally {
      release()
      if (sessionSubmitGates.get(sessionId) === chained) sessionSubmitGates.delete(sessionId)
    }
  }

  async function rememberSubmission(sessionId, promptId, order, ticket) {
    const stamped = sessionStore.noteSubmission(sessionId, promptId, order, ticket)
    tracker.watch(sessionId, promptId)
    try {
      return await store.saveRunOrder(sessionId, promptId, stamped) === true
    } catch (error) {
      if (error instanceof RunOwnerNotDurable) return false
      throw error
    }
  }
  
  /**
   * @param {string} sessionId
   * @param {string} promptId
   * @returns {Promise<'owned' | 'conflict' | 'undurable'>}
   */
  async function claimRun(sessionId, promptId) {
    try {
      if (await store.saveRunOwner(sessionId, promptId) !== true) return 'conflict'
      return 'owned'
    } catch (error) {
      if (error instanceof RunOwnerNotDurable) return 'undurable'
      throw error
    }
  }
  
  /**
   * @param {string} sessionId
   * @param {string} promptId
   * @returns {Promise<boolean>} whether this session holds the prompt in memory or on disk.
   */
  async function claimOwner(sessionId, promptId) {
    const claim = await claimRun(sessionId, promptId)
    return claim === 'owned' || claim === 'undurable'
  }
  
  /**
   * Remember a confirmed queue deletion. ComfyUI does not write history for it,
   * so the owner record is what a restarted Host still has.
   * @param {string} sessionId
   * @param {string} promptId
   * @returns {Promise<boolean>} whether the cancellation survived the storage write.
   */
  async function persistCancellation(sessionId, promptId) {
    try {
      return await store.saveRunCancellation(sessionId, promptId) && store.backend === 'storage'
    } catch (error) {
      if (error instanceof RunOwnerNotDurable) return false
      throw error
    }
  }
  
  /**
   * @param {string} promptId
   * @returns {import('./run-tracker.js').RunRecord}
   */
  function cancelledRecord(promptId) {
    return {
      promptId,
      status: 'cancelled',
      startedAt: null,
      updatedAt: Date.now(),
      node: null,
      value: null,
      max: null,
      error: null,
      outputs: null,
    }
  }
  
  /** @param {string} promptId */
  function wakeRun(promptId) {
    const waits = runWaits.get(promptId)
    if (waits === undefined) return
    for (const wake of waits) wake()
  }
  
  /**
   * @param {string} promptId
   * @param {number} ms
   * @param {AbortSignal | undefined} signal
   * @returns {Promise<void>}
   */
  function pauseForRun(promptId, ms, signal) {
    return new Promise(resolve => {
      let found = runWaits.get(promptId)
      if (found === undefined) {
        found = new Set()
        runWaits.set(promptId, found)
      }
      const waits = found
      let settled = false
      const finish = () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        signal?.removeEventListener('abort', finish)
        waits.delete(finish)
        if (waits.size === 0) runWaits.delete(promptId)
        resolve(undefined)
      }
      waits.add(finish)
      const timer = setTimeout(finish, ms)
      if (signal?.aborted) finish()
      else signal?.addEventListener('abort', finish, { once: true })
    })
  }
  
  /**
   * @param {string} sessionId - the requesting session.
   * @param {string | null} wanted - an explicit id, or null for the default.
   * @returns {Promise<string | null>} an id owned by this session, if any.
   */
  async function requireRun(sessionId, wanted) {
    if (wanted === null) return (await recentRuns(sessionId))[0]?.promptId ?? null
    return wanted.length > 0 && await store.runOwner(wanted) === sessionId ? wanted : null
  }
  
  /** @param {string} sessionId */
  async function recentRuns(sessionId) {
    const runs = await store.recentSessionRuns(sessionId)
    const latest = sessionStore.latestSubmission(sessionId)
    if (!latest || runs.some(run => run.promptId === latest.promptId)) return runs
    if (await store.runOwner(latest.promptId) !== sessionId) return runs
    runs.push(latest)
    return runs.sort((a, b) => submissionOrder(b.order, a.order) || b.promptId.localeCompare(a.promptId)).slice(0, 10)
  }
  
  /**
   * @param {string} sessionId - the owning session.
   * @param {string} promptId - already verified against the owner records.
   * @param {boolean} refresh - explicitly retry, including a run marked lost.
   */
  async function readRun(sessionId, promptId, refresh) {
    const cached = tracker.snapshot(promptId)
    if (refresh || cached === null) await refreshRun(sessionId, promptId)
    else sessionStore.mergeRun(sessionId, cached)
    return sessionStore.runFor(sessionId, promptId)
  }
  
  /**
   * @param {string} sessionId - the owning session.
   * @param {string} promptId - an id already verified by `requireRun` or a Host submission.
   * @param {() => boolean} [confirmDeletion] - whether an absent prompt can be confirmed as deleted.
   */
  async function refreshRun(sessionId, promptId, confirmDeletion) {
    // Retry an owner or cancellation write that only reached memory. A domain
    // that just finished opening may also have resolved an owner conflict.
    if (!await claimOwner(sessionId, promptId)) return null
    if (await store.runCancelled(promptId)) {
      const record = cancelledRecord(promptId)
      sessionStore.mergeRun(sessionId, record)
      return record
    }
    tracker.watch(sessionId, promptId, true)
    const record = await tracker.refresh(promptId, confirmDeletion)
    if (record !== null) sessionStore.mergeRun(sessionId, record)
    return record
  }

  /**
   * @param {string | null | undefined} status - a panel or host run status.
   * @returns {boolean} whether that status is a finished outcome.
   */
  function runHasEnded(status) {
    return status === 'success' || (typeof status === 'string' && SETTLED_RUN_STATUSES.has(status))
  }
  
  /** @param {Record<string, unknown>} body */
  function cancelReply(body) {
    return { text: JSON.stringify(body, null, 2) }
  }

  // Share pending reads. Only settled runs retain results, including confirmed
  // absence. Expire them even if an external server restarted between probes.
  /** @type {Map<string, { pending: Promise<any>, expires: number, settled: boolean }>} */
  const metaReads = new Map()

  /** @param {string} promptId @param {boolean} settled */
  async function lookupMeta(promptId, settled) {
    const history = await fetchJson(`/history/${encodeURIComponent(promptId)}`, 2500).catch(() => null)
    const entry = history?.ok === true ? history.data?.[promptId] : null
    const meta = history?.ok === true ? executionFromHistory(history.data, promptId) : null
    if (meta || (settled && Array.isArray(entry?.prompt) && isObject(entry.prompt[3]))) return meta
    const queue = await fetchJson('/queue', 2500).catch(() => null)
    const queued = queue?.ok === true ? executionFromQueue(queue.data, promptId) : null
    // undefined means inconclusive. Never retain a failed or missing history read.
    return queued ?? (isObject(entry) && queue?.ok === true && isQueue(queue.data) ? null : undefined)
  }

  /**
   * Prefer the in-memory note, then the copy ComfyUI kept on the prompt.
   * @param {string} sessionId
   * @param {string | null} promptId
   * @param {string} [status]
   * @param {boolean} [refresh]
   */
  async function readExecutionMeta(sessionId, promptId, status, refresh = false) {
    if (promptId === null) return null
    const remembered = sessionStore.executionFor(sessionId, promptId)
    // A confirmed queue deletion never produces a history entry.
    if (remembered?.overrides || remembered?.seeds || status === 'cancelled') return remembered
    const key = JSON.stringify([sessionId, promptId])
    const settled = runHasEnded(status)
    const cached = metaReads.get(key)
    if (cached?.settled === settled && (cached.expires === Infinity || (!refresh && cached.expires > Date.now()))) {
      return (await cached.pending) ?? remembered
    }
    const entry = { pending: lookupMeta(promptId, settled), expires: Infinity, settled }
    metaReads.delete(key)
    metaReads.set(key, entry)
    if (metaReads.size > 256) metaReads.delete(metaReads.keys().next().value)
    try {
      const result = await entry.pending
      if (settled && result !== undefined) entry.expires = Date.now() + 60_000
      return result ?? remembered
    } finally {
      if (entry.expires === Infinity && metaReads.get(key) === entry) metaReads.delete(key)
    }
  }

  /**
   * After a lost /prompt response, look for a queue entry this session tagged.
   * Single-flight per submissionId: concurrent lookups share one recovery.
   * @param {string} sessionId
   * @param {string} submissionId
   * @param {number} submittedAt
   * @param {any} ticket
   * @param {any} seeds
   * @param {{ revision: number }} state
   * @param {Record<string, unknown>} [executionNotes]
   * @param {{ cursorEntries?: Array<[string, { from: number, used: number }]>, seedSeq?: number }} [seedMeta]
   * @returns {Promise<{ text: string, prompt_id?: string, seeds?: any, executionNotes?: any } | null>}
   */
  function recoverLostSubmission(sessionId, submissionId, submittedAt, ticket, seeds, state, executionNotes = {}, seedMeta = {}) {
    const inflight = recoveringSubmissions.get(submissionId)
    if (inflight !== undefined) return inflight
    const promise = recoverLostSubmissionOnce(
      sessionId, submissionId, submittedAt, ticket, seeds, state, executionNotes, seedMeta,
    ).finally(() => {
      if (recoveringSubmissions.get(submissionId) === promise) recoveringSubmissions.delete(submissionId)
    })
    recoveringSubmissions.set(submissionId, promise)
    return promise
  }

  /**
   * @param {string} sessionId
   * @param {string} submissionId
   * @param {number} submittedAt
   * @param {any} ticket
   * @param {any} seeds
   * @param {{ revision: number }} state
   * @param {Record<string, unknown>} executionNotes
   * @param {{ cursorEntries?: Array<[string, { from: number, used: number }]>, seedSeq?: number }} seedMeta
   * @returns {Promise<{ text: string, prompt_id?: string, seeds?: any, executionNotes?: any } | null>}
   */
  async function recoverLostSubmissionOnce(sessionId, submissionId, submittedAt, ticket, seeds, state, executionNotes, seedMeta) {
    // Exact match only: the Host stamped dsh_submission_id on the prompt.
    // Do not fall back to create_time proximity; a missing field stays unknown.
    const queue = await fetchJson('/queue', 2500).catch(() => null)
    const queued = queue?.ok === true ? findSubmissionInQueue(queue.data, sessionId, submissionId) : []
    const history = await fetchJson('/history', 2500).catch(() => null)
    const finished = history?.ok === true ? findSubmissionInHistory(history.data, sessionId, submissionId) : []
    const matches = [...new Set([...queued, ...finished])]
    // Never claim a prompt this session already tracks. That would attach the
    // lost submission to an earlier run that is still visible.
    const fresh = matches.filter(id => sessionStore.runFor(sessionId, id) === null)
    const promptId = fresh.length === 1 ? fresh[0] : null
    if (promptId === null) return null
    // conflict means another session already owns this promptId. Do not steal
    // it, and do not drop the pending intent before the claim succeeds — a
    // premature delete would turn a later lookup into expired.
    const claim = await claimRun(sessionId, promptId)
    if (claim === 'conflict') return null
    const remembered = await rememberSubmission(sessionId, promptId, { at: submittedAt, number: null }, ticket)
    sessionStore.noteExecution(sessionId, promptId, {
      revision: state.revision,
      seeds,
      at: submittedAt,
      ...(executionNotes.overrides ? { overrides: executionNotes.overrides } : {}),
    })
    const previous = pendingSubmissions.get(submissionId)
    const cursorEntries = Array.isArray(seedMeta.cursorEntries)
      ? seedMeta.cursorEntries
      : (Array.isArray(previous?.cursorEntries) ? previous.cursorEntries : null)
    const seedSeq = typeof seedMeta.seedSeq === 'number'
      ? seedMeta.seedSeq
      : (typeof previous?.seedSeq === 'number' ? previous.seedSeq : undefined)
    // Advance the seed walk as a successful submit would. A lower seedSeq than
    // a later successful run already committed is ignored so delayed recovery
    // cannot roll the cursor back.
    if (Array.isArray(cursorEntries) && cursorEntries.length > 0) {
      sessionStore.commitSeedCursor(sessionId, new Map(cursorEntries), seedSeq)
    }
    // Keep the submissionId→promptId mapping for TTL so a later progress
    // lookup returns recovered instead of expired (which invites a resubmit).
    putPendingSubmission(pendingSubmissions, submissionId, {
      sessionId,
      at: typeof previous?.at === 'number' ? previous.at : submittedAt,
      revision: state.revision,
      ticket,
      seeds,
      executionNotes,
      ...(cursorEntries ? { cursorEntries } : {}),
      ...(typeof seedSeq === 'number' ? { seedSeq } : {}),
      promptId,
    })
    return {
      prompt_id: promptId,
      seeds,
      executionNotes,
      text: JSON.stringify({
        status: 'recovered',
        prompt_id: promptId,
        queued: true,
        recovered: true,
        submissionId,
        sessionId,
        revision: state.revision,
        seeds,
        ...executionNotes,
        ...(!remembered ? { durable: false } : {}),
        ...(claim === 'undurable' ? { durable: false } : {}),
      }, null, 2),
    }
  }
  function runTool(sessionId) {
    return {
      name: 'comfyui_run',
      description: 'Queue the workflow synced in this session, honouring each seed widget\'s control-after-generate (randomize/increment/decrement). Returns the prompt id and the seed values used; increment and decrement continue from the previous run even though the editor keeps showing its own seed. Optional overrides apply temporary scalar widget values for this run only without changing the canvas; an explicit seed override wins over control-after-generate. Optional expectedRevision refuses the run with WORKFLOW_CHANGED when the synced revision moved. If ComfyUI accepted only part of the workflow, node_errors names the invalid nodes and affected outputs. The Host keeps tracking the run after this call returns, so comfyui_progress still works when the panel is closed. Set wait=true to poll /history until it settles and return the output images as image attachments beside the text. The panel shows those attachments. Do not paste a workspace path as a markdown image; the column cannot open it. Output PNG metadata still embeds the unchanged canvas workflow; executed overrides are recorded on the run result.',
      parameters: {
        type: 'object',
        properties: {
          wait: { type: 'boolean', description: 'Wait for the run to settle before returning.' },
          timeoutMs: { type: 'integer', minimum: 1000, maximum: 300000, description: 'Wait budget in milliseconds (default 120000).' },
          expectedRevision: { type: 'integer', description: 'Refuse with WORKFLOW_CHANGED when the synced revision is not this value.' },
          overrides: {
            type: 'object',
            description: 'Temporary scalar widget overrides keyed by node id, then input name. Does not change the canvas. Omit for current behaviour.',
            additionalProperties: {
              type: 'object',
              additionalProperties: { type: ['string', 'number', 'boolean', 'null'] },
            },
          },
        },
        additionalProperties: false,
      },
      output: runOutput(),
      async execute(args, exec) {
        const expectedRevision = Number.isSafeInteger(args?.expectedRevision) ? args.expectedRevision : null

        /**
         * Wait for a queued prompt to settle and attach output images.
         * Shared by a normal submit and an immediately recovered lost response.
         * @param {string} promptId
         * @param {any} seeds
         * @param {Record<string, unknown>} submissionNotes
         */
        const waitForQueuedRun = async (promptId, seeds, submissionNotes) => {
          const timeout = clamp(args?.timeoutMs ?? 120000, 1000, 300000)
          const deadline = Date.now() + timeout
          const timedOut = () => ({ text: JSON.stringify({ prompt_id: promptId, timedOut: true, seeds, ...submissionNotes }, null, 2) })
          const cancelledReply = () => ({ text: JSON.stringify({ prompt_id: promptId, cancelled: true, seeds, ...submissionNotes }, null, 2) })
          for (;;) {
            if (exec.signal.aborted) throw new Error('comfyui_run was cancelled')
            if (Date.now() > deadline) return timedOut()
            if (await store.runCancelled(promptId)) return cancelledReply()
            const record = await tracker.refresh(promptId).catch(() => null)
            if (exec.signal.aborted) throw new Error('comfyui_run was cancelled')
            // Queue deletion never writes history. A confirmed cancel is the
            // outcome; waiting for an entry that will not appear just times out.
            if (record?.status === 'cancelled' || await store.runCancelled(promptId)) return cancelledReply()
            if (record?.status === 'interrupted') {
              // ComfyUI confirms the interruption without identifying who requested it.
              return {
                text: JSON.stringify({
                  prompt_id: promptId,
                  cancelled: true,
                  interrupted: true,
                  note: 'This run was interrupted. Do not resubmit automatically. Ask the user how to proceed.',
                  seeds,
                  ...submissionNotes,
                }, null, 2),
              }
            }
            if (record !== null && TERMINAL_RUN_STATUSES.has(record.status)) {
              // `lost` means the tracker stopped looking. Do not claim images for a
              // run it no longer follows.
              if (record.status === 'lost') return timedOut()
              const history = await fetchJson(`/history/${encodeURIComponent(promptId)}`, 5000).catch(() => undefined)
              if (history?.ok === true && isObject(history.data) && isObject(history.data[promptId])) {
                const settled = history.data[promptId]
                const report = historyReport(settled)
                const collected = collectOutputMedia(settled)
                const media = collected.map(({ id, filename, kind, mediaType, subfolder }) => ({
                  id, filename, kind, mediaType, subfolder,
                }))
                // Attachments keep their image-only contract. Mixing media kinds
                // must not let a video or audio entry consume one of the four
                // image slots that older runs attached.
                const images = collectOutputImages(settled)
                const attached = images.length > 0
                  ? await attachOutputImages(images, exec)
                  : { images: [], skipped: [], note: null }
                const nonImageMedia = collected.filter(item => item.kind !== 'image')
                const attachments = attached.images.length > 0
                  ? 'inline'
                  : images.length === 0 ? 'none' : 'unavailable'
                const mediaNote = images.length === 0
                  ? collected.length > 0
                    ? 'This run produced only video or audio outputs; they are not attached. Preview them in the plugin web page or save them with comfyui_outputs mode=save.'
                    : 'This run produced no output media.'
                  : nonImageMedia.length > 0
                    ? `${nonImageMedia.length} video or audio output(s) are not attached. Preview them in the plugin web page or save them with comfyui_outputs mode=save.`
                    : null
                const text = JSON.stringify({
                  prompt_id: promptId,
                  seeds,
                  status: report.status,
                  ...report.node === null ? {} : { node: report.node },
                  ...report.error === null ? {} : { error: report.error },
                  images: images.map(image => image.filename),
                  media,
                  ...submissionNotes,
                  attachments,
                  ...attached.note === null ? {} : { imageNote: attached.note },
                  ...mediaNote === null ? {} : { mediaNote },
                  ...attached.skipped.length > 0 ? { skippedImages: attached.skipped } : {},
                }, null, 2)
                return {
                  text,
                  ...attached.images.length > 0 ? { images: attached.images } : {},
                }
              }
              // The tracker can settle a moment before this read sees the entry.
              // Keep looking until the deadline instead of reporting a timeout.
            }
            const waitMs = Math.min(1000, deadline - Date.now())
            if (waitMs <= 0) return timedOut()
            await pauseForRun(promptId, waitMs, exec.signal)
          }
        }

        const workflowChanged = (revision) => ({
          text: JSON.stringify({
            ok: false,
            code: 'WORKFLOW_CHANGED',
            message: 'The synced workflow changed after it was read.',
            retryable: false,
            expectedRevision,
            revision,
          }, null, 2),
        })

        // Seed calc, /prompt, and cursor commit are serialized per session so
        // concurrent increment runs cannot read the same cursor. GPU wait stays
        // outside this gate.
        const submitted = await withSessionSubmit(sessionId, async () => {
          // The signal may have aborted while this run waited for an earlier
          // submission's session gate. Cancelled runs must not POST /prompt.
          if (exec.signal.aborted) throw new Error('comfyui_run was cancelled')
          const state = sessionStore.get(sessionId)
          if (state === undefined) throw new Error('No ComfyUI workflow has synced in this session. Return to ComfyUI first.')
          if (state.prompt === null) throw new Error('The synced workflow has no API prompt yet. Wait for the ComfyUI panel to finish syncing.')
          if (expectedRevision !== null && expectedRevision !== state.revision) {
            return { kind: 'reply', reply: workflowChanged(state.revision) }
          }
          /** @type {Array<{ nodeId: string, field: string, from: unknown, to: unknown }>} */
          let appliedOverrides = []
          let workingPrompt = state.prompt
          if (args?.overrides !== undefined) {
            const objectInfo = await loadObjectInfoSafe(exec.signal)
            // Parameter checks awaited /object_info; a cancellation that arrived
            // meanwhile must not queue the graph.
            if (exec.signal.aborted) throw new Error('comfyui_run was cancelled')
            // A panel sync may have replaced the session record while we awaited.
            if (expectedRevision !== null) {
              const current = sessionStore.get(sessionId)
              if (current === undefined || current.revision !== expectedRevision) {
                return { kind: 'reply', reply: workflowChanged(current?.revision ?? null) }
              }
            }
            const overridden = applyPromptOverrides(state.prompt, args.overrides, objectInfo)
            if (overridden.ok !== true) {
              return {
                kind: 'reply',
                reply: {
                  text: JSON.stringify({
                    ok: false,
                    code: 'INVALID_OVERRIDES',
                    message: 'Temporary overrides were rejected.',
                    retryable: false,
                    errors: overridden.errors,
                  }, null, 2),
                },
              }
            }
            workingPrompt = overridden.prompt
            appliedOverrides = overridden.applied
          }
          // The panel keeps showing the seed it had, so an `increment` would walk
          // from the same number on every run and reproduce the image. The cursor
          // carries where the previous runs left off; compute on a copy so a
          // prompt ComfyUI rejects does not advance it. An explicit seed override
          // skips control-after-generate for that node and does not move the cursor.
          const cursor = sessionStore.seedCursor(sessionId)
          const seedSeq = sessionStore.allocateSeedCommitSeq(sessionId)
          /** @type {Set<string>} */
          const skipSeedNodes = new Set()
          for (const change of appliedOverrides) {
            if (change.field !== 'seed' && change.field !== 'noise_seed') continue
            if (typeof change.from !== 'number' || !Number.isInteger(change.from)) continue
            skipSeedNodes.add(change.nodeId)
          }
          const { prompt, seeds } = applySeedControls(
            state.workflow,
            workingPrompt,
            Math.random,
            cursor,
            skipSeedNodes.size > 0 ? { skipSeedNodes } : null,
          )
          const cursorEntries = [...cursor.entries()]
          const seedMeta = cursorEntries.length > 0 ? { cursorEntries, seedSeq } : { seedSeq }
          const executionNotes = appliedOverrides.length > 0
            ? {
                overrides: appliedOverrides,
                overrideNote: 'Temporary overrides were applied for this run only. The canvas and PNG workflow metadata were not changed.',
              }
            : {}
          // Recheck immediately before /prompt: overrides awaited object_info and
          // a sync may have bumped the revision. When expectedRevision was set,
          // refuse rather than queue the old prompt against a newer mirror.
          if (expectedRevision !== null) {
            const current = sessionStore.get(sessionId)
            if (current === undefined || current.revision !== expectedRevision) {
              return { kind: 'reply', reply: workflowChanged(current?.revision ?? null) }
            }
          }
          // Final guard immediately before /prompt: no cancellation may slip
          // through the gate wait or schema check and still queue a run.
          if (exec.signal.aborted) throw new Error('comfyui_run was cancelled')
          const submittedAt = Date.now()
          const ticket = sessionStore.beginSubmission()
          const submissionId = randomUUID()
          /** @type {{ ok: boolean, status: number, data: any, error?: string } | null} */
          let response = null
          try {
            response = await fetchJson('/prompt', 15000, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                prompt,
                // Queue as the panel's socket when it reported one: ComfyUI sends
                // execution events only to that client, and without it the run
                // never appears in the queue, preview, or history of the UI.
                client_id: state.clientId ?? clientId,
                extra_data: promptExtraData({
                  sessionId,
                  submissionId,
                  revision: state.revision,
                  workflow: state.workflow,
                  overrides: appliedOverrides,
                  seeds,
                }),
              }),
            })
          } catch (error) {
            // Transport lost the response: ComfyUI may already have the prompt.
            // Query the queue once; never resubmit from this failure path.
            const recovered = await recoverLostSubmission(
              sessionId, submissionId, submittedAt, ticket, seeds, state, executionNotes, seedMeta,
            )
            if (recovered !== null) {
              return { kind: 'recovered', recovered, executionNotes }
            }
            const detail = error instanceof Error ? error.message : String(error)
            putPendingSubmission(pendingSubmissions, submissionId, {
              sessionId,
              at: submittedAt,
              revision: state.revision,
              ticket,
              seeds,
              executionNotes,
              ...seedMeta,
            })
            return {
              kind: 'reply',
              reply: {
                text: JSON.stringify(submissionUnknownBody(submissionId, {
                  sessionId,
                  revision: state.revision,
                  seeds,
                  ...executionNotes,
                  error: detail,
                  action: 'Call comfyui_progress with this submissionId before queuing again. Do not resubmit this graph until the unknown submission is resolved.',
                }), null, 2),
              },
            }
          }
          if (response.ok !== true) {
            throw new Error(`ComfyUI rejected the prompt (HTTP ${response.status}): ${JSON.stringify(response.data)}`)
          }
          const promptId = response.data?.prompt_id
          if (typeof promptId !== 'string') throw new Error(`ComfyUI returned no prompt_id: ${JSON.stringify(response.data)}`)
          // The id is in ComfyUI's queue now. A conflicting owner is not this
          // session's run. A durable put that fails still keeps the memory owner,
          // and the id is returned so a later save from this session can retry.
          const claim = await claimRun(sessionId, promptId)
          if (claim === 'conflict') throw new Error('This ComfyUI prompt does not belong to this session.')
          const accepted = response.data
          // ComfyUI can accept the valid outputs of a partially invalid prompt.
          const nodeErrors = accepted?.node_errors
          const number = typeof accepted?.number === 'number' && Number.isFinite(accepted.number) ? accepted.number : null
          const createdAt = typeof accepted?.create_time === 'number' && Number.isFinite(accepted.create_time) ? accepted.create_time : undefined
          const remembered = await rememberSubmission(sessionId, promptId, { at: submittedAt, number, createdAt }, ticket)
          const submissionNotes = {
            ...(isObject(nodeErrors) && Object.keys(nodeErrors).length > 0 ? { node_errors: nodeErrors } : {}),
            ...executionNotes,
            ...(!remembered ? { durable: false } : {}),
          }
          sessionStore.noteExecution(sessionId, promptId, {
            revision: state.revision,
            seeds,
            ...(appliedOverrides.length > 0 ? { overrides: appliedOverrides } : {}),
            at: submittedAt,
          })
          // Only a queued prompt moves the seed walk forward.
          if (cursor.size > 0) sessionStore.commitSeedCursor(sessionId, cursor, seedSeq)
          return {
            kind: 'queued',
            promptId,
            seeds,
            submissionNotes,
            claim,
            revision: state.revision,
          }
        })

        if (submitted.kind === 'reply') return submitted.reply
        if (submitted.kind === 'recovered') {
          const { recovered, executionNotes } = submitted
          if (args?.wait === true && typeof recovered.prompt_id === 'string') {
            return waitForQueuedRun(recovered.prompt_id, recovered.seeds, {
              recovered: true,
              ...(executionNotes ?? {}),
            })
          }
          return { text: recovered.text }
        }
        const { promptId, seeds, submissionNotes, claim, revision } = submitted
        if (claim === 'undurable') {
          return {
            text: JSON.stringify({
              prompt_id: promptId, queued: true, durable: false, sessionId, revision, seeds, ...submissionNotes,
            }, null, 2),
          }
        }
        if (args?.wait !== true) {
          return { text: JSON.stringify({ prompt_id: promptId, queued: true, sessionId, revision, seeds, ...submissionNotes }, null, 2) }
        }
        return waitForQueuedRun(promptId, seeds, submissionNotes)
      },
    }
  }

  /**
   * Cancel a run this session owns.
   *
   * Shared by the `comfyui_cancel` tool and the browser's cancel route so both
   * enforce the same ownership check and queue protocol. Resolves to the cancel
   * reply body; an ownership refusal carries `status: 404`, while every
   * upstream queue failure is a plain Error (the route answers 502).
   * @param {string} sessionId
   * @param {string | null} wanted - explicit prompt id, or null for this session's latest run.
   * @returns {Promise<Record<string, unknown>>} the cancel reply body.
   */
  async function cancelSessionRun(sessionId, wanted) {
    const promptId = await requireRun(sessionId, wanted)
    if (promptId === null) {
      throw Object.assign(new Error(wanted === null
        ? 'No ComfyUI run to cancel in this session.'
        : 'This ComfyUI prompt does not belong to this session.'), { status: 404 })
    }
    // `/interrupt` stops whatever is running and returns 200 even when this
    // id is not that prompt. Read the outcome first, and only then delete
    // or interrupt the queue entry that is actually this prompt.
    const observed = async () => {
      const record = await refreshRun(sessionId, promptId).catch(() => null)
      return sessionStore.runFor(sessionId, promptId)?.status ?? record?.status ?? null
    }
    if (runHasEnded(await observed())) return { cancelled: false, promptId, action: 'settled' }
    const queue = await fetchJson('/queue', 2500).catch(() => null)
    if (queue?.ok !== true) {
      throw new Error('ComfyUI queue could not be read, so the prompt was not cancelled.')
    }
    if (queueHas(queue.data?.queue_pending, promptId)) {
      const removed = await fetchJson('/queue', 10000, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ delete: [promptId] }),
      }).catch(() => null)
      if (removed?.ok !== true) {
        throw new Error(`ComfyUI did not remove the queued prompt (HTTP ${removed?.status ?? 'no response'}).`)
      }
      const record = await refreshRun(sessionId, promptId, () => true).catch(() => null)
      const status = sessionStore.runFor(sessionId, promptId)?.status ?? record?.status ?? null
      if (status === 'cancelled') {
        const durable = await persistCancellation(sessionId, promptId)
        return { cancelled: true, promptId, action: 'deleted', ...(durable ? {} : { durable: false }) }
      }
      if (runHasEnded(status)) return { cancelled: false, promptId, action: 'settled' }
      return { cancelled: false, promptId, action: 'delete_unconfirmed' }
    }
    if (!queueHas(queue.data?.queue_running, promptId)) {
      return { cancelled: false, promptId, action: 'absent' }
    }
    const response = await fetchJson('/interrupt', 10000, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prompt_id: promptId }),
    })
    if (response.ok !== true) {
      throw new Error(`ComfyUI did not accept the interrupt (HTTP ${response.status}): ${JSON.stringify(response.data)}`)
    }
    const record = await refreshRun(sessionId, promptId).catch(() => null)
    const status = sessionStore.runFor(sessionId, promptId)?.status ?? record?.status ?? null
    if (status === 'interrupted') return { cancelled: true, promptId, action: 'interrupted' }
    if (runHasEnded(status)) return { cancelled: false, promptId, action: 'settled' }
    return { cancelled: false, promptId, action: 'interrupt_requested', pending: true }
  }

  function cancelTool(sessionId) {
    return {
      name: 'comfyui_cancel',
      description: 'Cancel the run this session queued, or a prompt id that belongs to this session. A prompt still waiting is deleted only once the queue and history both confirm the removal; a running prompt is interrupted, and that stays pending until history or a non-conflicting panel terminal state confirms it. Defaults to this session\'s latest submission. An explicit id from another session is refused. A prompt that already finished is left alone, and a prompt that is not in the queue is not interrupted.',
      parameters: {
        type: 'object',
        properties: { promptId: { type: 'string', description: 'Optional prompt id to cancel; defaults to this session\'s latest submission.' } },
        additionalProperties: false,
      },
      output: textOutput(),
      async execute(args) {
        const wanted = typeof args?.promptId === 'string' && args.promptId.length > 0 ? args.promptId : null
        return cancelReply(await cancelSessionRun(sessionId, wanted))
      },
    }
  }

  /**
   * Resolve an unresolved `/prompt` by the Host-issued submission id.
   * Exact match only; never resubmits; foreign or expired ids return `expired`.
   * @param {string} sessionId
   * @param {string} submissionId
   */
  async function resolveSubmissionById(sessionId, submissionId) {
    const looked = getPendingSubmission(pendingSubmissions, sessionId, submissionId)
    if (looked.kind === 'expired') {
      return {
        text: JSON.stringify({
          status: 'expired',
          submissionId,
          sessionId,
          retryable: false,
          action: 'This submission id is no longer held. Check comfyui_progress for tracked runs, or queue a new run only if no matching prompt is already active.',
        }, null, 2),
      }
    }
    const entry = looked.entry
    // Already recovered in this Host process: return the same prompt id without
    // claiming again.
    if (typeof entry.promptId === 'string' && entry.promptId.length > 0) {
      return {
        text: JSON.stringify({
          status: 'recovered',
          prompt_id: entry.promptId,
          queued: true,
          recovered: true,
          submissionId,
          sessionId,
          revision: entry.revision,
          seeds: entry.seeds,
          ...(entry.executionNotes ?? {}),
        }, null, 2),
      }
    }
    const seedMeta = {
      ...(Array.isArray(entry.cursorEntries) ? { cursorEntries: entry.cursorEntries } : {}),
      ...(typeof entry.seedSeq === 'number' ? { seedSeq: entry.seedSeq } : {}),
    }
    const recovered = await recoverLostSubmission(
      sessionId,
      submissionId,
      entry.at,
      entry.ticket,
      entry.seeds,
      { revision: entry.revision },
      entry.executionNotes ?? {},
      seedMeta,
    )
    if (recovered !== null) return { text: recovered.text }
    return {
      text: JSON.stringify(submissionUnknownBody(submissionId, {
        sessionId,
        revision: entry.revision,
        seeds: entry.seeds,
        ...(entry.executionNotes ?? {}),
        action: 'Call comfyui_progress with this submissionId before queuing again. Do not resubmit this graph until the unknown submission is resolved.',
      }), null, 2),
    }
  }
  function progressTool(sessionId) {
    return {
      name: 'comfyui_progress',
      description: 'Report the latest ComfyUI execution state for this session: panel events (current node, step progress, errors), the run record, the live queue snapshot, and `hostRun` — the Host\'s own tracking of a run started by comfyui_run, which keeps working after the panel closes and carries the output files. `history` is a small summary (status, failing node or error, output image names) and is set only for a prompt id the Host is not already watching. An explicit prompt id must belong to this session; the default is this session\'s latest submission. After a `submission_unknown` result from comfyui_run, pass that `submissionId` here to retry exact recovery (`recovered`, `submission_unknown`, or `expired`); do not resubmit until it resolves.',
      parameters: {
        type: 'object',
        properties: {
          promptId: { type: 'string', description: 'Optional prompt id to inspect; defaults to this session\'s latest submission. Ignored when submissionId is set.' },
          submissionId: { type: 'string', description: 'Unresolved submission id from a submission_unknown comfyui_run result. Retries exact queue/history recovery for this session only.' },
        },
        additionalProperties: false,
      },
      output: textOutput(),
      async execute(args) {
        const submissionId = typeof args?.submissionId === 'string' && args.submissionId.length > 0 ? args.submissionId : null
        if (submissionId !== null) return resolveSubmissionById(sessionId, submissionId)
        const wanted = typeof args?.promptId === 'string' && args.promptId.length > 0 ? args.promptId : null
        const promptId = await requireRun(sessionId, wanted)
        if (wanted !== null && promptId === null) throw new Error('This ComfyUI prompt does not belong to this session.')
        // Poll now rather than waiting for the tracker's timer: the tool answer
        // must describe the run at the moment it was called. That refresh already
        // read history when the prompt left the queue, so a tracked prompt is
        // not read again here. An owned id the tracker never watched still needs
        // one history read, or a settled entry would stay invisible.
        const hostRun = promptId === null ? null : await refreshRun(sessionId, promptId).catch(() => null)
        const latest = sessionStore.latestRun(sessionId)
        const run = promptId === null ? null : sessionStore.runFor(sessionId, promptId)
        const queue = await fetchJson('/queue', 2500).catch(error => ({
          ok: false, status: 0, data: null, error: error.message,
        }))
        let history = null
        if (wanted !== null && promptId !== null && hostRun === null && (run === null || run.status === 'queued' || run.status === 'running')) {
          const settled = await fetchJson('/history/' + encodeURIComponent(promptId), 2500).catch(() => undefined)
          if (settled?.ok === true && isObject(settled.data) && isObject(settled.data[promptId])) history = historyReport(settled.data[promptId])
        }
        const execution = await readExecutionMeta(sessionId, promptId, run?.status)
        return {
          text: JSON.stringify({
            sessionId,
            panelConnected: commands.connected(sessionId),
            hasPanelEvents: latest.latest !== null,
            run,
            hostRun,
            execution,
            history,
            queue: queue.ok === true
              ? {
                  running: Array.isArray(queue.data?.queue_running) ? queue.data.queue_running.length : 0,
                  pending: Array.isArray(queue.data?.queue_pending) ? queue.data.queue_pending.length : 0,
                }
              : null,
            queueError: queue.ok === true ? undefined : (queue.error ?? `HTTP ${queue.status}`),
          }, null, 2),
        }
      },
    }
  }
  /** @param {string} sessionId - the session whose runs can be retrieved. */
  function outputsTool(sessionId) {
    return {
      name: 'comfyui_outputs',
      description: 'List this session’s recent ComfyUI runs, inspect a run’s output IDs, or retrieve selected files without running it again. ComfyUI outputs include images, video, and audio. mode=metadata lists all output media and their IDs. mode=attach attaches only static PNG, JPEG, or WebP images to the panel. mode=save writes images, videos, or audio originals to the session workspace; do not embed that path as a markdown image.',
      parameters: {
        type: 'object',
        properties: {
          promptId: { type: 'string', minLength: 1, maxLength: 128, description: 'Omit to list up to ten recent runs in this session.' },
          mode: { type: 'string', enum: ['metadata', 'attach', 'save'], description: 'List all output media and their IDs, attach static PNG/JPEG/WebP images (default), or save image, video, and audio originals to the session workspace.' },
          outputIds: { type: 'array', minItems: 1, maxItems: 4, uniqueItems: true, items: { type: 'string' }, description: 'Exact output IDs from metadata for this prompt. With no IDs, save uses the first four saved output media (image, video, or audio) and attach uses the first four attachable PNG/JPEG/WebP images.' },
          offset: { type: 'integer', minimum: 0, description: 'Start index for the metadata page. Pass nextOffset from the previous result.' },
          includeRaw: { type: 'boolean', description: 'Include the full unpaginated ComfyUI outputs field for this prompt. Defaults to false. Prefer metadata items, total and nextOffset for large runs.' },
        },
        additionalProperties: false,
      },
      output: runOutput(),
      async execute(args, exec) {
        const wanted = args?.promptId
        if (wanted === undefined) {
          if (args?.includeRaw === true || args?.outputIds !== undefined || args?.mode === 'save' || args?.mode === 'attach') throw new Error('Select a promptId first.')
          const runs = (await recentRuns(sessionId)).map(({ promptId, order }) => ({
            promptId, submittedAt: order.createdAt ?? order.at,
          }))
          return { text: JSON.stringify({ runs }, null, 2) }
        }
        const promptId = await requireRun(sessionId, wanted)
        if (promptId === null) throw new Error('This ComfyUI prompt does not belong to this session.')
        const run = await readRun(sessionId, promptId, true)
        const raw = args?.includeRaw === true ? { outputs: run?.outputs ?? null } : {}
        const selected = args?.outputIds
        const execution = selected === undefined ? await readExecutionMeta(sessionId, promptId, run?.status) : null
        const report = {
          promptId,
          status: run?.status ?? 'unknown',
          observation: run?.observation ?? null,
          ...raw,
          ...(execution?.overrides ? { overrides: execution.overrides, overrideNote: 'Temporary overrides were applied for this run only. The canvas and PNG workflow metadata were not changed.' } : {}),
          ...(execution?.seeds ? { seeds: execution.seeds } : {}),
        }
        if (selected !== undefined) {
          if (!Array.isArray(selected) || selected.length < 1 || selected.length > 4 || new Set(selected).size !== selected.length) {
            throw new Error('Select one to four distinct output IDs.')
          }
          const known = new Map(listRunOutputs(run).map(item => [item.id, item]))
          const files = selected.map(id => {
            const item = known.get(id)
            if (item === undefined) throw new Error(`No output with ID ${id} belongs to this run.`)
            return item
          })
          const selectedReport = { promptId, status: report.status, items: files, ...raw }
          if (args.mode === 'metadata') return { text: JSON.stringify(selectedReport, null, 2) }
          if (args.mode === 'save') {
            const result = await saveOutputFiles(files, exec)
            return {
              text: JSON.stringify({
                ...selectedReport, saved: result.saved, skippedImages: result.skipped, skippedOutputs: result.skipped,
              }, null, 2),
            }
          }
          if (files.some(item => outputImageMediaType(item.filename) === undefined)) {
            throw new Error('Attach supports PNG, JPEG, and WebP images only. Use mode=save for videos, audio, or other outputs.')
          }
          const { images, skipped, note } = await attachOutputImages(files, exec)
          return {
            text: JSON.stringify({ ...selectedReport, attached: images.length, skippedImages: skipped, imageNote: note }, null, 2),
            ...(images.length > 0 ? { images } : {}),
          }
        }
        const mode = args?.mode ?? 'attach'
        if (mode === 'save') {
          const collected = collectOutputMedia(run)
          if (collected.length === 0) {
            const page = outputPage(run, clampOffset(args?.offset))
            return { text: JSON.stringify({ ...report, ...page }, null, 2) }
          }
          const result = await saveOutputFiles(collected, exec)
          return {
            text: JSON.stringify({
              ...report, saved: result.saved, skippedImages: result.skipped, skippedOutputs: result.skipped,
            }, null, 2),
          }
        }
        const attachable = mode === 'attach'
          ? listRunOutputs(run)
            .filter(item => item.type === 'output' && item.kind === 'image' && outputImageMediaType(item.filename) !== undefined)
            .slice(0, 4)
          : []
        if (attachable.length === 0) {
          const page = outputPage(run, clampOffset(args?.offset))
          return {
            text: JSON.stringify({
              ...report,
              ...page,
              ...(page.total > 0 && mode === 'attach'
                ? {
                    attached: 0,
                    skippedImages: [],
                    mediaNote: 'Attach supports only static PNG, JPEG, and WebP images. Use mode=save for videos, audio, or other outputs.',
                  }
                : {}),
            }, null, 2),
          }
        }
        const collected = attachable.map(({ filename, subfolder, kind, mediaType }) => ({
          filename, subfolder, kind, mediaType,
        }))
        const { images, skipped, note } = await attachOutputImages(collected, exec)
        return {
          text: JSON.stringify({ ...report, attached: images.length, skippedImages: skipped, imageNote: note }, null, 2),
          ...(images.length > 0 ? { images } : {}),
        }
      },
    }
  }
  
  // ── Helpers ─────────────────────────────────────────────────────────────
  
  function textOutput() {
    return {
      schema: {
        type: 'object',
        properties: { text: { type: 'string' } },
        required: ['text'],
        additionalProperties: false,
      },
      render(_args, value) {
        return [{ type: 'text', text: value.text }]
      },
    }
  }
  
  /**
   * The run tools' output: text, plus the images a settled wait=true run
   * returned as durable attachment references.
   * @returns {{schema: any, render: (args: unknown, value: {text: string, images?: Array<{attachment: any}>}) => any[]}} the output contract.
   */
  function runOutput() {
    return {
      schema: {
        type: 'object',
        properties: {
          text: { type: 'string' },
          images: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                // Loose on purpose: the attachment service owns the reference
                // shape, and this plugin only forwards what it returned.
                attachment: { type: 'object', additionalProperties: true },
              },
              required: ['attachment'],
              additionalProperties: false,
            },
          },
        },
        required: ['text'],
        additionalProperties: false,
      },
      render(_args, value) {
        /** @type {any[]} */
        const blocks = [{ type: 'text', text: value.text }]
        for (const image of value.images ?? []) blocks.push({ type: 'image', attachment: image.attachment })
        return blocks
      },
    }
  }
  
  /**
   * Fetch and store a settled run's output images. Every image failure is
   * reported in the text and never fails the run; a missing attachment
   * service or an image-incapable model route skips the whole batch.
   * @param {Array<{filename: string, subfolder: string}>} images - output files in history order.
   * @param {any} exec - the tool execution, used to resolve the calling model route.
   * @returns {Promise<{images: Array<{attachment: any}>, skipped: Array<{filename: string, reason: string}>, note: string | null}>} what was stored, what was skipped, and why the batch was skipped.
   */
  async function attachOutputImages(images, exec) {
    if (images.length === 0) return { images: [], skipped: [], note: null }
    const attachments = ctx.get('attachments')
    if (attachments === undefined || typeof attachments.saveImage !== 'function') {
      return {
        images: [],
        skipped: [],
        note: 'no attachment service is mounted, so the images stay in ComfyUI and only their file names are returned',
      }
    }
    const refusal = await imageRouteRefusal(exec)
    if (refusal !== null) return { images: [], skipped: [], note: refusal }
    /** @type {Array<{attachment: any}>} */
    const stored = []
    /** @type {Array<{filename: string, reason: string}>} */
    const skipped = []
    for (const image of images) {
      const result = await downloadOutputImage(image, exec?.signal)
      if ('reason' in result) {
        skipped.push({ filename: image.filename, reason: result.reason })
        continue
      }
      try {
        const attachment = await attachments.saveImage({ data: result.bytes, mediaType: result.mediaType, name: image.filename })
        stored.push({ attachment })
      } catch (error) {
        skipped.push({ filename: image.filename, reason: `the attachment service refused it: ${error instanceof Error ? error.message : String(error)}` })
      }
    }
    return { images: stored, skipped, note: null }
  }
  
  /**
   * Copy originals into a fresh workspace directory.
   * @param {Array<{filename: string, subfolder: string, type?: string, kind?: string, mediaType?: string}>} files
   * @param {any} exec
   */
  async function saveOutputFiles(files, exec) {
    let directory = null
    const saved = []
    const skipped = []
    for (const [index, file] of files.entries()) {
      const media = mediaFromFilename(file.filename)
      const result = file.mediaType === undefined
        ? await downloadOutputImage(file, exec?.signal)
        : await downloadOutput(file, exec?.signal)
      if ('reason' in result) {
        skipped.push({ filename: file.filename, reason: result.reason })
        continue
      }
      try {
        directory ??= await mkdtemp(join(sessionDirectory(exec), 'comfyui-'))
        const name = basename(file.filename).replace(/[^\p{L}\p{N}._-]/gu, '_').slice(-120)
        const path = join(directory, `${index + 1}-${name || 'output'}`)
        await writeFile(path, result.bytes, { flag: 'wx' })
        saved.push({
          filename: file.filename,
          path,
          bytes: result.bytes.byteLength,
          kind: file.kind ?? media?.kind ?? result.mediaType?.split('/')[0],
          mediaType: file.mediaType ?? media?.mediaType ?? result.mediaType,
        })
      } catch (error) {
        skipped.push({ filename: file.filename, reason: error instanceof Error ? error.message : String(error) })
      }
    }
    return { saved, skipped }
  }
  
  /**
   * @param {{filename: string, subfolder: string, type?: string, kind?: string}} file
   * @param {AbortSignal} [signal]
   * @returns {Promise<{bytes: Uint8Array, mediaType: string} | {reason: string}>}
   */
  async function downloadOutput(file, signal) {
    signal?.throwIfAborted()
    const query = new URLSearchParams({ filename: file.filename, subfolder: file.subfolder, type: file.type ?? 'output' })
    try {
      const kind = file.kind ?? mediaFromFilename(file.filename)?.kind
      const cap = kind === 'video'
        ? MAX_OUTPUT_VIDEO_BYTES
        : kind === 'audio' ? MAX_OUTPUT_AUDIO_BYTES : MAX_OUTPUT_IMAGE_BYTES
      const fetched = await fetchBytes(`/view?${query}`, signal, cap)
      signal?.throwIfAborted()
      if (!fetched.ok || fetched.bytes === undefined) return { reason: fetched.error ?? `HTTP ${fetched.status}` }
      return { bytes: fetched.bytes, mediaType: fetched.mediaType }
    } catch (error) {
      signal?.throwIfAborted()
      return { reason: error instanceof Error ? error.message : String(error) }
    }
  }
  
  /**
   * @param {{filename: string, subfolder: string, type?: string}} image
   * @param {AbortSignal} [signal]
   */
  async function downloadOutputImage(image, signal) {
    const output = await downloadOutput(image, signal)
    if ('reason' in output) return { reason: `could not read the image: ${output.reason}` }
    const mediaType = outputImageMediaType(image.filename, output.mediaType)
    if (mediaType === undefined) return { reason: 'the image is not PNG, JPEG, or WebP' }
    return { bytes: output.bytes, mediaType }
  }
  
  /**
   * Require the calling model route to declare image input, like `read_image`
   * does. An image block that a text-only adapter cannot serialize would fail
   * the next model request and take the run's text result down with it, so an
   * unknown route counts as negative and only the text is returned.
   * @param {any} exec - the tool execution carrying the calling agent.
   * @returns {Promise<string | null>} why images cannot be attached, or null when they can.
   */
  async function imageRouteRefusal(exec) {
    const routed = exec?.agent?.session?.requestHeader?.()?.config
    const provider = routed?.provider ?? exec?.agent?.options?.provider
    const model = routed?.model ?? exec?.agent?.options?.model
    const llm = ctx.get('llm')
    if (provider === undefined || model === undefined || llm === undefined) {
      return 'the current model route could not be resolved for image input, so only the file names are returned'
    }
    let info
    try {
      info = await llm.resolveModelInfo(provider, model, exec.signal)
    } catch {
      return 'the current model route could not be verified for image input, so only the file names are returned'
    }
    if (info?.inputModalities === undefined || !info.inputModalities.includes('image')) {
      return `model "${model}" does not declare image input, so only the file names are returned`
    }
    return null
  }

  return {
    rememberSubmission, claimRun, claimOwner, persistCancellation, cancelledRecord, readExecutionMeta,
    clearExecutionMeta: () => metaReads.clear(),
    wakeRun, pauseForRun, requireRun, recentRuns, readRun, refreshRun,
    runTool, cancelTool, cancelSessionRun, progressTool, outputsTool,
    runHasEnded, cancelReply,
    textOutput, runOutput, attachOutputImages, saveOutputFiles, downloadOutput, downloadOutputImage, imageRouteRefusal,
  }
}
