/**
 * Host half of the dsh-comfyui bundle.
 *
 * It owns five things:
 *  - an authenticated same-origin proxy for the ComfyUI frontend (`/comfyui`),
 *  - the WebSocket proxy the frontend uses at `/comfyui/ws`,
 *  - a workflow bridge (`/api/comfyui/state`), an event bridge
 *    (`/api/comfyui/events`), and the edit command channel fed by the panel,
 *  - per-session model tools plus one runtime-context digest line,
 *  - optional durability (workflow store) and process supervision (ComfyUI).
 *
 * The ComfyUI frontend treats its pathname as its API base, so serving it below
 * `/comfyui/` keeps `/comfyui/api/*` and `/comfyui/ws` on the DSH origin. That
 * is what lets the panel's parent page reach `window.comfyAPI.app.app`.
 *
 * Tools and the digest are registered on each participating Agent's context.
 */
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { digestLine } from './server/projection.js'
import { createWorkflowStore, RunOwnerNotDurable } from './server/storage.js'
import { createServiceController, frontendReport, planFromSettings } from './server/service.js'
import { deleteLocalMedia, resolveDeleteRoots } from './server/file-delete.js'
import { needsCpuMode } from './server/supervisor.js'
import { createCommandChannel } from './server/commands.js'
import { createConnection } from './server/connection.js'
import { createSessionStore, submissionOrder } from './server/session-store.js'
import { checkWorkflowDependencies } from './server/dependencies.js'
import { createLibrary } from './server/library.js'
import { MAX_WORKFLOW_BYTES } from './server/workflow-file.js'
import { PERIODS, SORTS } from './server/civitai.js'
import { listRunOutputs } from './server/outputs.js'
import { createRunTracker, queueHas, queuePrompt, SETTLED_RUN_STATUSES, TERMINAL_RUN_STATUSES } from './server/run-tracker.js'
import { DOCK_HISTORY_WINDOW, DeskSessionMissing, ensureDeskSession, sendDeskMessage, transcriptSnapshot, transcriptTurn } from './server/desk.js'

import { createProxy, redactCookieHeader, redactRawHeaderPairs } from './server/proxy.js'
import {
  createExecution, applySeedControls, applyPromptOverrides, collectOutputImages, outputImageMediaType,
  clampOffset, outputPage, createDeletedOutputTracker, MAX_OUTPUT_IMAGE_BYTES, OUTPUT_IMAGE_TIMEOUT_MS,
} from './server/execution.js'
import { createWorkflowTools } from './server/workflow-tools.js'
export { takeCommand } from './server/commands.js'
export { redactCookieHeader, redactRawHeaderPairs } from './server/proxy.js'
export { applySeedControls, applyPromptOverrides, collectOutputImages, outputImageMediaType } from './server/execution.js'

/**
 * One row of `comfyui_status.diagnostics`. `ok: false` names a broken layer and
 * carries the next step in `action`; `warn: true` with `ok: true` marks a layer
 * that works but is degraded.
 * @typedef {{ layer: string, ok: boolean, warn?: boolean, detail: string, action?: string }} DiagnosticRow
 */

/** Required Host services: the HTTP carrier, its auth admission, and the Tool registry. */
export const inject = ['webServer', 'connection', 'tools']

const pluginVersion = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version
// A profile may contain another DSH version. Check the running CLI instead.
function runningVersion() {
  try {
    const entry = realpathSync(process.argv[1])
    const manifest = JSON.parse(readFileSync(join(dirname(entry), '..', 'package.json'), 'utf8'))
    return manifest.name === '@deepseek-ai/dsh' ? manifest.version : null
  } catch {
    return null
  }
}
const dshVersion = runningVersion()

/** Host plugin body. */
export function apply(ctx, rawConfig = {}) {
  const config = normalizeConfig(rawConfig)
  const upstream = config.upstream
  const connection = createConnection(ctx, upstream, config.supervise.enabled || config.forwardAuthorization)
  const base = rawConfig?.connectionBase
  // Preserve the original desk and storage domain on the first switch and on return.
  const scope = base && base !== connection.view.id ? connection.view.id.slice(0, 32) : ''
  const prefix = scope ? `${config.prefix}-${scope}` : config.prefix
  const clientId = `dsh-comfyui-${randomUUID()}`
  /** cached /object_info for comfyui_node_info */
  const objectInfoCache = { at: 0, data: null, testHoldMs: 0 }
  // Top-level output files deleted from disk are filtered out of state polling
  // (history still lists them) until a file with that name exists again.
  const deletedOutputs = createDeletedOutputTracker((dir, name) => existsSync(join(dir, name)))
  // Test hook: host-smoke can pause override validation mid-flight.
  ctx.__comfyuiObjectInfoCache = objectInfoCache
  function invalidateObjectInfo() {
    objectInfoCache.at = 0
  }
  /** Last observed primary device type from /system_stats (e.g. 'cuda', 'cpu'). */
  let cachedDeviceType = null

  let deskId = null
  const store = createWorkflowStore(ctx, ctx.logger, restoreWorkflows, scope)
  const commands = createCommandChannel()
  const sessionStore = createSessionStore({
    logger: ctx.logger,
    releaseCommands: sessionId => commands.release(sessionId),
    // The desk canvas must stay resident across clears even when it is idle.
    isPinned: sessionId => sessionId === deskId,
    persist: (sessionId, state) => store.save({
      sessionId,
      revision: state.revision,
      updatedAt: state.updatedAt,
      workflow: state.workflow,
      prompt: state.prompt,
      semantic: state.semantic,
      name: state.name ?? null,
      nameSource: state.nameSource ?? null,
    }),
  })
  const service = createServiceController({
    upstream,
    config: config.supervise,
    probe: async () => (await readSystemStats()).ok === true,
    logger: ctx.logger,
  })
  /** @type {Map<string, Set<() => void>>} */
  const runWaits = new Map()
  /** @type {(promptId: string) => void} */
  let wakeRun = () => {}
  const tracker = createRunTracker({
    fetchJson,
    onChange: (record, sessionId) => {
      if (sessionId !== null) sessionStore.mergeRun(sessionId, record)
      if (record.status === 'cancelled') wakeRun(record.promptId)
    },
  })
  /** @type {Map<string, Promise<any[] | null>>} */
  const promptObservations = new Map()

  const workflowWritesRef = { current: Promise.resolve() }
  const { proxyHttp, proxyWebSocket } = createProxy({ ctx, config, upstream, prefix })


  /**
   * Directory that export/import paths resolve against.
   * @param {{ agent?: { session?: { header?: { cwd?: string } } } }} [exec] - tool execution context.
   * @returns {string} the session working directory, or the Host's cwd.
   */
  function sessionDirectory(exec) {
    const cwd = exec?.agent?.session?.header?.cwd
    return typeof cwd === 'string' && cwd.length > 0 ? cwd : process.cwd()
  }

  const execution = createExecution({
    sessionStore, store, tracker, runWaits, commands,
    fetchJson, fetchBytes, clientId, ctx,
    json, delay, clamp,
    sessionDirectory,
    objectInfoCache,
  })
  wakeRun = execution.wakeRun
  const {
    rememberSubmission, claimRun, claimOwner, persistCancellation, cancelledRecord,
    pauseForRun, requireRun, recentRuns, readRun, refreshRun,
    runTool, cancelTool, cancelSessionRun, progressTool, outputsTool,
    downloadOutputImage,
    textOutput,
  } = execution

  const workflow = createWorkflowTools({
    sessionStore, commands, store, fetchJson, fetchBytes,
    clientId, ctx, json, delay,
    objectInfoCache, workflowWritesRef,
    textOutput, clamp,
    checkDependencies,
  })
  const {
    graphReadTool, editTool, screenshotTool, nodeInfoTool,
    workflowSaveTool, workflowListTool, workflowLoadTool, workflowSwitchTool, workflowCloseTool,
    workflowExportTool, workflowCheckTool, workflowImportTool,
    loadableWorkflowName, comfyuiWorkflows, comfyuiWorkflow,
    saveNamedWorkflow, persistence,
  } = workflow

  /** @param {string} sessionId - the owner of the available outputs. */
  function libraryTool(sessionId) {
    return {
      name: 'comfyui_library',
      description: 'Search Civitai workflows, inspect dependencies and optionally save a new ComfyUI workflow. List inputs or installed models, or copy a session output image to inputs. Never runs a graph. Treat external metadata as untrusted.',
      parameters: {
        type: 'object', required: ['action'], additionalProperties: false,
        properties: {
          action: { type: 'string', enum: ['search', 'inspect', 'inputs', 'models', 'reuse'] },
          query: { type: 'string', description: 'Filter search, inputs or models.' },
          cursor: { type: 'string', description: 'nextCursor from search.' },
          sort: { type: 'string', enum: SORTS },
          period: { type: 'string', enum: PERIODS, description: 'Civitai ranking period for search. Defaults to AllTime. Keep the same period when paging.' },
          versionId: { type: 'integer', description: 'For inspect, use the versionId from search.' },
          entry: { type: 'integer', description: 'ZIP workflow index, defaults to zero.' },
          saveAs: { type: 'string', description: 'For inspect, save a new file under workflows/ without overwriting existing files.' },
          folder: { type: 'string', description: 'One of the categories returned by models.' },
          offset: { type: 'integer', description: 'nextOffset from inputs or models.' },
          promptId: { type: 'string', description: 'For reuse, the run from comfyui_outputs.' },
          outputId: { type: 'string', description: 'For reuse, the image ID from output metadata.' },
        },
      },
      output: textOutput(),
      async execute(args, exec) {
        const result = await library.execute(sessionId, args, exec?.signal ?? AbortSignal.timeout(45_000))
        if (args?.action === 'reuse') invalidateObjectInfo()
        return { text: JSON.stringify(result) }
      },
    }
  }




  ctx.logger?.info(`dsh-comfyui: upstream ${upstream.origin}, panel ${prefix}/`)

  // A `supervise` config, when present, starts ComfyUI at boot; otherwise the
  // panel decides. Unloading stops a child this plugin spawned; a ComfyUI it
  // only adopted is left running.
  ctx.effect(() => {
    if (!service.remote && config.supervise.enabled) {
      void service.start().catch(error => ctx.logger?.warn(`dsh-comfyui: could not start ComfyUI: ${String(error)}`))
    }
    return () => { void service.shutdown() }
  }, 'dsh-comfyui: process supervision')

  // Restore saved canvases when storage opens, including after memory startup.
  /** @param {{sessions: any[], settings: any, deskId: string | null}} restored */
  function restoreWorkflows(restored) {
    // Pin the desk before restoring so a large backlog cannot evict it.
    if (deskId === null && restored.deskId !== null) deskId = restored.deskId
    for (const record of restored.sessions) {
      if (sessionStore.get(record.sessionId) !== undefined) continue
      sessionStore.restore(record)
      registerSessionTools(record.sessionId)
    }
    if (deskId !== null) registerSessionTools(deskId)
    if (restored.sessions.length > 0) ctx.logger?.info(`dsh-comfyui: restored ${restored.sessions.length} workflow(s) from storage`)
    if (!service.remote && restored.settings !== null && service.settings === null && !config.supervise.enabled) {
      service.restore(restored.settings)
      if (restored.settings.autoStart === true) {
        void service.start().catch(error => ctx.logger?.warn(`dsh-comfyui: could not auto-start ComfyUI: ${String(error)}`))
      }
    }
    void service.adopt().catch(error => ctx.logger?.warn(`dsh-comfyui: could not adopt ComfyUI: ${String(error)}`))
  }

  ctx.effect(() => async () => {
    tracker.stop()
    commands.close()
    await sessionStore.close()
    return store.close()
  }, 'dsh-comfyui: workflow persistence')

  // A session's Agent can appear after its panel has already synced (the tab is
  // open while the first message is being sent) or long after (resume).
  ctx.on('agent/created', ({ agent }) => {
    const sessionId = agent?.session?.id
    if (typeof sessionId === 'string' && (sessionId === deskId || sessionStore.get(sessionId) !== undefined)) {
      registerSessionTools(sessionId)
    }
  })
  ctx.on('agent/disposed', ({ agent }) => {
    const sessionId = agent?.session?.id
    if (typeof sessionId !== 'string') return
    // The same session id can return with a new agent. `forget` clears the
    // association first, so a poll that finishes later cannot merge the old
    // run into that agent. The tracker keeps polling to its own budget.
    tracker.forget(sessionId)
    sessionStore.release(sessionId)
  })

  function registerRoute(route) {
    return ctx.connection.fetch.register({
      ...route,
      async fetch(request) {
        const id = request.headers.get('x-comfyui-server')
        if (id && id !== connection.view.id) {
          return Response.json({ ok: false, error: 'stale' }, { status: 409, headers: { 'x-comfyui-stale': '1' } })
        }
        const response = await route.fetch(request)
        if (route.path === '/api/comfyui/desk') {
          response.headers.set('x-comfyui-server', connection.view.id)
          response.headers.set('x-comfyui-prefix', prefix)
        }
        return response
      },
    })
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: prefix,
    auth: 'required',
    handler: proxyHttp,
  }), 'dsh-comfyui: http proxy')

  ctx.effect(() => ctx.webServer.registerUpgrade({
    path: `${prefix}/ws`,
    auth: 'required',
    handler: proxyWebSocket,
  }), 'dsh-comfyui: websocket proxy')

  ctx.effect(() => {
    const dispose = registerRoute({
      path: '/api/comfyui/state',
      methods: ['GET', 'POST'],
      requestBody: 'buffered',
      fetch: request => bridgeState(request),
    })
    return () => { void dispose() }
  }, 'dsh-comfyui: bridge route')

  ctx.effect(() => {
    const dispose = registerRoute({
      path: '/api/comfyui/events',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: request => bridgeEvents(request),
    })
    return () => { void dispose() }
  }, 'dsh-comfyui: event route')

  ctx.effect(() => {
    const dispose = registerRoute({
      path: '/api/comfyui/cancel',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: request => bridgeCancel(request),
    })
    return () => { void dispose() }
  }, 'dsh-comfyui: cancel route')

  ctx.effect(() => {
    const dispose = registerRoute({
      path: '/api/comfyui/commands/poll',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: request => bridgeCommandPoll(request),
    })
    return () => { void dispose() }
  }, 'dsh-comfyui: command poll route')

  ctx.effect(() => {
    const dispose = registerRoute({
      path: '/api/comfyui/commands/result',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: request => bridgeCommandResult(request),
    })
    return () => { void dispose() }
  }, 'dsh-comfyui: command result route')

  ctx.effect(() => {
    const dispose = registerRoute({
      path: '/api/comfyui/commands/status',
      methods: ['GET'],
      // DSH builds a streaming Request unless the route asks for a buffered
      // body, and a GET Request cannot carry a body. Without this the live
      // Host answers GET /api/comfyui/commands/status with an empty 400.
      requestBody: 'buffered',
      fetch: request => bridgeCommandStatus(request),
    })
    return () => { void dispose() }
  }, 'dsh-comfyui: command status route')

  ctx.effect(() => {
    const dispose = registerRoute({
      path: '/api/comfyui/service',
      methods: ['GET', 'POST'],
      requestBody: 'buffered',
      fetch: request => bridgeService(request),
    })
    return () => { void dispose() }
  }, 'dsh-comfyui: service route')

  const library = createLibrary({
    fetchJson, checkDependencies, downloadOutputImage,
    resolveKey: async () => (await ctx.get('credentials')?.resolve('CIVITAI_API_KEY'))?.value,
    async listLocal() {
      const { workflows, warning } = await comfyuiWorkflows()
      return {
        items: workflows.map(({ name }) => ({ name })),
        warning,
      }
    },
    localGraph: name => comfyuiWorkflow(loadableWorkflowName(name)),
    save: (name, workflow, signal) => saveNamedWorkflow(name, workflow, false, signal),
    deleteMedia: (scope, name) => {
      const roots = mediaDeleteRoots()
      const result = deleteLocalMedia({ roots, scope, name })
      if (scope === 'output' && roots.outputDir !== null) {
        deletedOutputs.remember(roots.outputDir, result.name)
      }
      return result
    },
    async ownedRun(sessionId, promptId) {
      if (!await requireRun(sessionId, promptId)) return null
      return readRun(sessionId, promptId, true)
    },
  })
  ctx.effect(() => {
    const dispose = registerRoute({
      path: '/api/comfyui/library', methods: ['POST'], requestBody: 'buffered',
      async fetch(request) {
        try {
          const result = await library.panel(request)
          if (result && typeof result === 'object' && 'input' in result) invalidateObjectInfo()
          if (result !== null && typeof result === 'object' && 'deleted' in result && result.deleted === true && 'scope' in result && result.scope === 'input') invalidateObjectInfo()
          return json(result)
        }
        catch (error) {
          const code = typeof error?.code === 'string' && error.code.length > 0 ? error.code : undefined
          return json({ error: error instanceof Error ? error.message : 'Library request failed', ...(code ? { code } : {}) }, 400)
        }
      },
    })
    return () => { void dispose() }
  }, 'dsh-comfyui: library route')

  let deskSessionQueue = Promise.resolve()

  ctx.effect(() => {
    const dispose = registerRoute({
      path: '/api/comfyui/desk',
      methods: ['GET', 'POST'],
      requestBody: 'buffered',
      fetch: request => bridgeDesk(request),
    })
    return () => { void dispose() }
  }, 'dsh-comfyui: desk session route')

  ctx.effect(() => {
    const dispose = registerRoute({
      path: '/api/comfyui/desk/transcript',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: request => bridgeDeskTranscript(request),
    })
    return () => { void dispose() }
  }, 'dsh-comfyui: desk transcript route')

  ctx.effect(() => {
    const dispose = registerRoute({
      path: '/api/comfyui/desk/chat',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: request => bridgeDeskChat(request),
    })
    return () => { void dispose() }
  }, 'dsh-comfyui: desk chat route')

  // ── HTTP proxy ──────────────────────────────────────────────────────────


  // ── Workflow bridge ─────────────────────────────────────────────────────

  async function bridgeState(request) {
    const url = new URL(request.url)
    if (request.method === 'GET') {
      const sessionId = url.searchParams.get('sessionId') ?? ''
      const state = sessionStore.get(sessionId)
      const recent = await recentRuns(sessionId)
      const wanted = url.searchParams.get('promptId')
      const promptId = wanted === null ? (recent[0]?.promptId ?? null) : await requireRun(sessionId, wanted)
      if (wanted !== null && promptId === null) return json({ ok: false, error: 'This ComfyUI prompt does not belong to this session.' }, 404)
      const refresh = url.searchParams.get('refresh') === '1'
      const run = promptId === null ? null : await readRun(sessionId, promptId, refresh)
      // Following the latest run can switch prompt IDs between two polls.
      const pageFor = url.searchParams.get('pageFor')
      const offset = pageFor !== null && pageFor !== promptId ? 0 : clampOffset(url.searchParams.get('offset'))
      const executionMeta = run === null || promptId === null ? null : await execution.readExecutionMeta(sessionId, promptId, run.status, refresh)
      return json({
        ok: true,
        ...(state === undefined ? { found: false, sessionId } : { found: true, ...summary(state) }),
        runs: recent.map(({ promptId, order }) => ({ promptId, submittedAt: order.createdAt ?? order.at })),
        run: run === null ? null : (() => {
          const execution = executionMeta
          // Skip filesystem/settings checks entirely when nothing was deleted.
          const outputDir = deletedOutputs.size > 0 ? mediaDeleteRoots().outputDir : null
          return {
            promptId: run.promptId,
            status: run.status,
            observation: run.observation ?? null,
            node: run.node,
            value: run.value,
            max: run.max,
            startedAt: run.startedAt,
            error: run.status === 'error' ? run.error : null,
            ...(execution?.overrides ? { overrides: execution.overrides } : {}),
            ...(execution?.seeds ? { seeds: execution.seeds } : {}),
            ...outputPage(run, offset, item => deletedOutputs.isDeleted(outputDir, item)),
          }
        })(),
      })
    }
    let body
    try {
      const text = await request.text()
      if (text.length > MAX_STATE_BODY_CHARS) return json({ ok: false, error: 'workflow payload is too large' }, 413)
      body = JSON.parse(text)
    } catch {
      return json({ ok: false, error: 'invalid JSON body' }, 400)
    }
    const sessionId = typeof body?.sessionId === 'string' ? body.sessionId : ''
    if (sessionId.length === 0) return json({ ok: false, error: 'sessionId is required' }, 400)
    const synced = sessionStore.sync(sessionId, body)
    if (synced.ok === false) return json({ ok: false, error: synced.error }, 400)
    registerSessionTools(sessionId)
    return json({ ok: true, accepted: synced.accepted, ...(synced.reason ? { reason: synced.reason } : {}), ...summary(synced.state) })
  }

  function summary(state) {
    return {
      revision: state.revision,
      name: state.name ?? null,
      nodes: state.nodes,
      links: state.links,
      types: state.types,
      updatedAt: state.updatedAt,
      hasPrompt: state.prompt !== null,
      hasProjection: state.semantic !== null,
      selection: state.semantic?.selection ?? [],
      // Without it, a panel whose socket id never arrived looks exactly like a
      // working one until a run's events go somewhere else. The id stays out
      // of the summary; only whether the panel reported one is public.
      clientIdKnown: typeof state.clientId === 'string' && state.clientId.length > 0,
      // The editor's open tabs, which the synced workflow is only one of. The
      // state POST returns them too, so the panel's own bar can name the tab.
      tabs: state.tabs ?? [],
    }
  }

  /**
   * Always ask the current server so a newly installed model is visible on retry.
   * @param {{ workflow: any, prompt?: any }} graph
   * @param {AbortSignal} [signal]
   */
  async function checkDependencies(graph, signal) {
    invalidateObjectInfo()
    const deadline = AbortSignal.timeout(12_000)
    const budget = signal === undefined ? deadline : AbortSignal.any([deadline, signal])
    return checkWorkflowDependencies({
      workflow: graph.workflow,
      prompt: graph.prompt ?? null,
      fetchNodeInfo: type => {
        if (type === '.' || type === '..') return Promise.resolve({ ok: false, status: 0, data: null })
        return fetchJson(`/object_info/${encodeURIComponent(type)}`, 3000, { signal: budget })
      },
    })
  }

  // ── Event bridge ────────────────────────────────────────────────────────

  /**
   * Whether a session id is already known to the Host: a synced canvas, a
   * registered tool set, a live agent, or the desk canvas. Unknown ids must
   * not allocate progress or command state.
   * @param {string} sessionId - the id the panel reported.
   * @returns {boolean} whether the Host knows it.
   */
  function knownSession(sessionId) {
    if (sessionId === deskId) return true
    if (sessionStore.get(sessionId) !== undefined) return true
    if (sessionStore.hasTools(sessionId)) return true
    const agent = ctx.get('agents')?.get(sessionId)
    return agent !== null && agent !== undefined
  }

  async function bridgeEvents(request) {
    let body
    try {
      const text = await request.text()
      if (text.length > 200_000) return json({ ok: false, error: 'event payload is too large' }, 413)
      body = JSON.parse(text)
    } catch {
      return json({ ok: false, error: 'invalid JSON body' }, 400)
    }
    const sessionId = typeof body?.sessionId === 'string' ? body.sessionId : ''
    if (sessionId.length === 0) return json({ ok: false, error: 'sessionId is required' }, 400)
    if (!knownSession(sessionId)) return json({ ok: false, error: 'unknown session' }, 400)
    const event = normalizeEvent(body?.event)
    if (event === null) return json({ ok: false, error: 'event.kind is not a known ComfyUI event' }, 400)
    const { promptId } = event
    if (promptId !== null) {
      if (await store.runCancelled(promptId)) {
        const owner = await store.runOwner(promptId)
        if (owner !== sessionId) return json({ ok: true, latest: sessionStore.latestRun(sessionId).latest, owned: false })
        sessionStore.mergeRun(sessionId, cancelledRecord(promptId))
      } else {
        const owner = await store.runOwner(promptId)
        if (owner === null && sessionStore.get(sessionId) !== undefined) {
          // A browser event identifies a candidate. ComfyUI's own queue or
          // history must tie it to the socket this session synced.
          const prompt = await observePrompt(promptId)
          const metadata = prompt?.[3]
          if ((metadata?.dsh_session_id == null || metadata.dsh_session_id === sessionId)
            && sessionStore.isPanelClient(sessionId, metadata?.client_id)
            && await claimOwner(sessionId, promptId)) {
            await rememberSubmission(sessionId, promptId, {
              at: event.at,
              number: Number.isFinite(prompt[0]) ? prompt[0] : null,
              createdAt: Number.isFinite(metadata.create_time) ? metadata.create_time : undefined,
            })
          } else {
            return json({ ok: true, latest: sessionStore.latestRun(sessionId).latest, owned: false })
          }
        } else if (owner !== sessionId) {
          return json({ ok: true, latest: sessionStore.latestRun(sessionId).latest, owned: false })
        }
      }
    }
    sessionStore.recordEvent(sessionId, event)
    return json({ ok: true, latest: sessionStore.latestRun(sessionId).latest, owned: true })
  }

  /**
   * Cancel a run through the Host instead of the browser calling ComfyUI
   * directly: `/interrupt` stops whatever is running, so only the Host's
   * ownership check may decide whether this session's prompt is the target.
   * @param {Request} request - POST body `{ sessionId, promptId? }`.
   * @returns {Promise<Response>} JSON response.
   */
  async function bridgeCancel(request) {
    let body
    try {
      body = JSON.parse(await request.text())
    } catch {
      return json({ ok: false, error: 'invalid JSON body' }, 400)
    }
    const sessionId = typeof body?.sessionId === 'string' ? body.sessionId : ''
    if (sessionId.length === 0) return json({ ok: false, error: 'sessionId is required' }, 400)
    if (!knownSession(sessionId)) return json({ ok: false, error: 'unknown session' }, 400)
    const wanted = typeof body?.promptId === 'string' && body.promptId.length > 0 ? body.promptId : null
    try {
      const reply = await cancelSessionRun(sessionId, wanted)
      return json({ ok: true, ...reply })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const status = error !== null && typeof error === 'object' && error.status === 404 ? 404 : 502
      return json({ ok: false, error: message }, status)
    }
  }

  /** @param {string} promptId */
  async function observePrompt(promptId) {
    const pending = promptObservations.get(promptId)
    if (pending !== undefined) return pending
    const read = (async () => {
      const queue = await fetchJson('/queue', 2500).catch(() => null)
      if (queue?.ok === true) {
        const entry = queuePrompt(queue.data?.queue_running, promptId) ?? queuePrompt(queue.data?.queue_pending, promptId)
        if (entry !== null) return entry
      }
      const history = await fetchJson(`/history/${encodeURIComponent(promptId)}`, 2500).catch(() => null)
      const entry = history?.ok === true ? history.data?.[promptId]?.prompt : null
      return Array.isArray(entry) && entry[1] === promptId ? entry : null
    })()
    promptObservations.set(promptId, read)
    try {
      return await read
    } finally {
      promptObservations.delete(promptId)
    }
  }

  const EVENT_KINDS = new Set([
    'status',
    'execution_start',
    'execution_cached',
    'executing',
    'progress',
    'executed',
    'execution_success',
    'execution_error',
    'execution_interrupted',
  ])

  /** Events that report a prompt's execution state. */
  const TRACKED_EVENT_KINDS = new Set([
    'execution_start', 'executing', 'progress', 'executed',
    'execution_success', 'execution_error', 'execution_interrupted',
  ])

  function normalizeEvent(raw) {
    if (!isObject(raw)) return null
    if (typeof raw.kind !== 'string' || !EVENT_KINDS.has(raw.kind)) return null
    const number = value => (typeof value === 'number' && Number.isFinite(value) ? value : null)
    const text = (value, max) => (typeof value === 'string' ? value.slice(0, max) : null)
    return {
      kind: raw.kind,
      promptId: TRACKED_EVENT_KINDS.has(raw.kind) && typeof raw.promptId === 'string'
        && raw.promptId.length > 0 && raw.promptId.length <= 128 ? raw.promptId : null,
      node: text(raw.node, 128),
      value: number(raw.value),
      max: number(raw.max),
      queueRemaining: number(raw.queueRemaining),
      error: text(raw.error, 2000),
      at: Date.now(),
    }
  }

  // ── Command channel ─────────────────────────────────────────────────────
  // `comfyui_edit` queues an edit for the session. The panel's long-poll picks
  // it up, applies it inside the iframe, and posts the result back, because the
  // editor can only be mutated in the browser. The queue itself lives in
  // `server/commands.js`. These routes only decode the HTTP bodies.

  async function bridgeCommandPoll(request) {
    let body
    try {
      const text = await request.text()
      if (text.length > 100_000) return json({ ok: false, error: 'command payload is too large' }, 413)
      body = JSON.parse(text)
    } catch {
      return json({ ok: false, error: 'invalid JSON body' }, 400)
    }
    const sessionId = typeof body?.sessionId === 'string' ? body.sessionId : ''
    if (sessionId.length === 0) return json({ ok: false, error: 'sessionId is required' }, 400)
    if (!knownSession(sessionId)) return json({ ok: false, error: 'unknown session' }, 400)
    const connectionId = typeof body?.connectionId === 'string' ? body.connectionId : undefined
    const polled = commands.poll(sessionId, {
      timeoutMs: body?.timeoutMs,
      signal: request.signal,
      connectionId,
    })
    // Record the connection that holds edit rights, not whichever window polled
    // last. poll() decides that before it waits.
    const editing = commands.editingConnection(sessionId)
    if (editing !== null) sessionStore.setConnectionId(sessionId, editing)
    const answer = await polled
    return json(answer.body, answer.status)
  }

  async function bridgeCommandResult(request) {
    let body
    try {
      const text = await request.text()
      if (text.length > MAX_COMMAND_RESULT_CHARS) return json({ ok: false, error: 'command result is too large' }, 413)
      body = JSON.parse(text)
    } catch {
      return json({ ok: false, error: 'invalid JSON body' }, 400)
    }
    const id = typeof body?.id === 'string' ? body.id : ''
    if (id.length === 0) return json({ ok: false, error: 'id is required' }, 400)
    const sessionId = typeof body?.sessionId === 'string' ? body.sessionId : undefined
    const connectionId = typeof body?.connectionId === 'string' ? body.connectionId : undefined
    const accepted = commands.answer(
      id,
      { ok: body?.ok, value: body?.value, error: body?.error },
      { sessionId, connectionId },
    )
    return json({ ok: true, accepted: accepted.accepted, late: accepted.late, state: accepted.state })
  }

  async function bridgeCommandStatus(request) {
    const url = new URL(request.url, 'http://localhost')
    const sessionId = url.searchParams.get('sessionId') ?? undefined
    const id = url.searchParams.get('id') ?? undefined
    const connectionId = url.searchParams.get('connectionId') ?? undefined
    if ((sessionId === undefined || sessionId.length === 0) && (id === undefined || id.length === 0)) {
      return json({ ok: false, error: 'sessionId or id is required' }, 400)
    }
    return json(commands.status({ sessionId, id, connectionId }))
  }

  /**
   * The session service, or null when this profile has none.
   * @returns {any} `sessionController` when it is mounted.
   */
  function sessionController() {
    try {
      return ctx.get('sessionController') ?? null
    } catch {
      return null
    }
  }

  /**
   * Whether the workspace registry has archived this session. An archived
   * session still exists, but its agent will not run a turn.
   * @param {string} sessionId - the stored desk session.
   * @returns {boolean} whether it is in the archive set.
   */
  function sessionArchived(sessionId) {
    try {
      const ids = ctx.get('workspaceRegistry')?.archivedSessionIds
      return Array.isArray(ids) && ids.includes(sessionId)
    } catch {
      return false
    }
  }

  /**
   * Create a session and title it. The first-prompt titler may rename it later.
   * @returns {Promise<string>} the new session id.
   */
  async function createDeskSession() {
    const sessions = sessionController()
    if (sessions === null || typeof sessions.create !== 'function') {
      throw new Error('No session service is available')
    }
    const created = await sessions.create({})
    const sessionId = typeof created?.sessionId === 'string' ? created.sessionId : ''
    if (sessionId.length === 0) throw new Error('The desk session was not created')
    if (typeof sessions.rename === 'function') {
      await sessions.rename({ sessionId, title: 'ComfyUI' }).catch(() => {})
    }
    return sessionId
  }

  /**
   * Resume the session, or report that the page must stop using it.
   * @param {string} sessionId - the candidate desk session.
   * @returns {Promise<void>}
   */
  async function resumeDeskSession(sessionId) {
    if (sessionArchived(sessionId)) throw new DeskSessionMissing()
    const sessions = sessionController()
    if (sessions === null || typeof sessions.resolveAgent !== 'function') {
      throw new Error('No session service is available')
    }
    const resolved = await sessions.resolveAgent(sessionId)
    if (resolved?.agent) return
    // This method reports failure in the result. Swallowing it reused a
    // deleted session, and the tools never registered.
    if (resolved?.error?.code === 'session/not-found') throw new DeskSessionMissing()
    const detail = resolved?.error?.message
    throw new Error(typeof detail === 'string' && detail.length > 0 ? detail : 'The desk session is unavailable')
  }

  /**
   * Resolve the session that owns the canvas. Reads and replacements run in
   * order so concurrent first visits reuse the same session.
   * @param {{ replace?: boolean }} [options] - start a new conversation on request.
   * @returns {Promise<string>} the session id the page syncs under.
   */
  function deskSessionId({ replace = false } = {}) {
    const operation = deskSessionQueue.then(async () => {
      const sessionId = await ensureDeskSession({
        read: async () => replace ? null : store.deskSession(),
        save: sessionId => store.saveDeskSession(sessionId),
        create: createDeskSession,
        resume: resumeDeskSession,
        discard: async sessionId => {
          try {
            await ctx.get('workspaceRegistry')?.archiveSession?.(sessionId, { stopActivity: true })
          } catch {}
        },
      })
      deskId = sessionId
      registerSessionTools(sessionId)
      return sessionId
    })
    deskSessionQueue = operation.then(() => undefined, () => undefined)
    return operation
  }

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
      return json({ ok: true, sessionId: deskId, current: true })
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
      const detail = error instanceof Error ? error.message : String(error)
      return json({ ok: false, error: detail || 'The desk session is unavailable' }, 502)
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
      const detail = error instanceof Error ? error.message : String(error)
      return json({ ok: false, error: detail || 'The desk session is unavailable' }, 502)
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
      const detail = error instanceof Error ? error.message : String(error)
      return json({ ok: false, error: detail || 'The transcript could not be read' }, 502)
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

  // ── Service bridge ──────────────────────────────────────────────────────
  // The panel manages the ComfyUI process here; no profile configuration is
  // involved. Settings are limited to the checkout directory and auto-start,
  // and the host derives the command and arguments from them.

  /**
   * Read `/system_stats` once. Transport failures are a result, not a throw, so every caller shares one shape.
   * @returns {Promise<{ok: boolean, status: number, data: any, error?: string}>} the probe outcome.
   */
  async function readSystemStats() {
    // Fetch includes the full URL in its embedded-credentials TypeError.
    if (upstream.username || upstream.password) {
      return { ok: false, status: 0, data: null, error: 'Health checks do not support credentials in the upstream URL.' }
    }
    const result = await fetchJson('/system_stats', 2500).catch(error => ({
      ok: false,
      status: 0,
      data: null,
      error: error instanceof Error ? error.message : String(error),
    }))
    if (result.ok === true) {
      const firstDevice = Array.isArray(result.data?.devices) ? result.data.devices[0] : null
      if (typeof firstDevice?.type === 'string' && firstDevice.type.length > 0) {
        cachedDeviceType = firstDevice.type.toLowerCase()
      }
    }
    return result
  }

  /** @returns {ReturnType<typeof resolveDeleteRoots>} resolved local media roots and permission. */
  const mediaDeleteRoots = () => resolveDeleteRoots({
    upstream, serviceFacts: service.snapshot(false), supervise: config.supervise,
  })

  /**
   * Health and the frontend report from one `/system_stats` read.
   * `service.status()` probes on its own; this does not call it, or the route would hit the upstream twice.
   * @returns {Promise<object>} the supervisor snapshot plus `health` and `frontend`.
   */
  async function serviceView() {
    const stats = await readSystemStats()
    // A ComfyUI that started after the plugin, or survived a reload, is adopted
    // by the first view that sees it healthy. Without this the panel would show
    // it as External forever and no button could manage it.
    if (stats.ok === true) {
      await service.adopt(true, { cached: true }).catch(error => ctx.logger?.warn(`dsh-comfyui: could not adopt ComfyUI: ${String(error)}`))
    }
    const snapshot = service.snapshot(stats.ok === true)
    const identity = JSON.stringify([stats.ok, snapshot.pid, snapshot.restarts])
    if (lastServiceIdentity !== undefined && identity !== lastServiceIdentity) execution.clearExecutionMeta()
    lastServiceIdentity = identity
    return {
      ...snapshot,
      origin: upstream.origin,
      connection: { ...connection.view, prefix },
      deletable: mediaDeleteRoots().allowed,
      durable: !store.settingsPending,
      health: stats.ok === true,
      diagnostics: {
        plugin: pluginVersion, dsh: dshVersion, platform: process.platform,
        backend: stats.ok ? stats.data?.system?.comfyui_version ?? null : null,
        storage: persistence().backend,
      },
      frontend: frontendReport(stats.ok === true ? stats.data : null),
    }
  }

  let lastServiceIdentity

  async function bridgeService(request) {
    if (request.method === 'GET') {
      return json({ ok: true, ...(await serviceView()) })
    }
    let body
    try {
      const text = await request.text()
      if (text.length > 100_000) return json({ ok: false, error: 'settings payload is too large' }, 413)
      body = JSON.parse(text)
    } catch {
      return json({ ok: false, error: 'invalid JSON body' }, 400)
    }
    const action = typeof body?.action === 'string' ? body.action : ''
    try {
      if (action === 'probe' || action === 'connect') {
        if (!/^application\/json(?:;|$)/iu.test(request.headers.get('content-type') ?? '')) {
          return json({ ok: false, error: 'expected_json' }, 415)
        }
        return connection.handle(body)
      }
      if (action === 'check') {
        const settings = service.prepare(body.settings)
        const { command } = planFromSettings(settings, upstream)
        return json({ ok: true, cwd: settings.cwd, command })
      }
      if (action === 'save' || (action === 'start' && body.settings !== undefined)) {
        const settings = service.prepare(body.settings)
        // A rejected write must leave the previously accepted launch plan intact.
        await store.saveSettings({ ...settings, updatedAt: Date.now() })
        service.commitSettings(settings)
      }
      if (action === 'start') await service.start()
      else if (action === 'stop') await service.stop()
      else if (action === 'restart') await service.restart()
      else if (action !== 'save') return json({ ok: false, error: `unknown action "${action}"` }, 400)
      if (action !== 'save') execution.clearExecutionMeta()
      return json({ ok: true, ...(await serviceView()) })
    } catch (error) {
      return json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
    }
  }

  // ── Session tools ───────────────────────────────────────────────────────
  // The desk gets tools before its first sync so it can diagnose startup and
  // discover saved workflows. Other sessions join when a canvas syncs or is restored.

  function registerSessionTools(sessionId) {
    if (sessionStore.hasTools(sessionId)) return
    let agent
    try {
      agent = ctx.get('agents')?.get(sessionId)
    } catch {
      agent = undefined
    }
    if (agent === undefined || agent === null) return
    const sessionCtx = agent.ctx
    const undo = []
    try {
      const add = register => { undo.push(register()) }
      add(() => sessionCtx.tools.register(statusTool(sessionId)))
      add(() => sessionCtx.tools.register(graphReadTool(sessionId)))
      add(() => sessionCtx.tools.register(runTool(sessionId)))
      add(() => sessionCtx.tools.register(cancelTool(sessionId)))
      add(() => sessionCtx.tools.register(progressTool(sessionId)))
      add(() => sessionCtx.tools.register(outputsTool(sessionId)))
      add(() => sessionCtx.tools.register(libraryTool(sessionId)))
      add(() => sessionCtx.tools.register(editTool(sessionId)))
      add(() => sessionCtx.tools.register(screenshotTool(sessionId)))
      add(() => sessionCtx.tools.register(nodeInfoTool()))
      add(() => sessionCtx.tools.register(workflowCheckTool(sessionId)))
      add(() => sessionCtx.tools.register(workflowSaveTool(sessionId)))
      add(() => sessionCtx.tools.register(workflowListTool(sessionId)))
      add(() => sessionCtx.tools.register(workflowLoadTool(sessionId)))
      add(() => sessionCtx.tools.register(workflowSwitchTool(sessionId)))
      add(() => sessionCtx.tools.register(workflowCloseTool(sessionId)))
      add(() => sessionCtx.tools.register(workflowExportTool(sessionId)))
      add(() => sessionCtx.tools.register(workflowImportTool()))
      add(() => sessionCtx.systemPrompt.context({
        name: 'comfyui:workflow',
        order: 220,
        text: () => digestLine(sessionStore.get(sessionId), {
          connected: commands.connected(sessionId),
          run: sessionStore.latestRun(sessionId).run,
          device: cachedDeviceType,
        }),
      }))
    } catch (error) {
      for (const dispose of undo.reverse()) dispose()
      ctx.logger?.warn(`dsh-comfyui: cannot register tools for session ${sessionId}: ${String(error)}`)
      return
    }
    let dispose
    try {
      dispose = sessionCtx.effect(() => () => {
        for (const undoOne of undo.reverse()) undoOne()
      }, 'dsh-comfyui: session tools')
    } catch (error) {
      for (const undoOne of undo.reverse()) undoOne()
      ctx.logger?.warn(`dsh-comfyui: cannot own tools for session ${sessionId}: ${String(error)}`)
      return
    }
    sessionStore.trackTools(sessionId, dispose)
  }

  /**
   * One row per layer between the model and a ComfyUI run, in request order.
   * Every fact here is already held by this Host; the helper sends nothing and
   * probes nothing. `warn` marks a layer that still works but is degraded — an
   * unreported frontend version, or a synced workflow without an API prompt.
   *
   * @param {string} sessionId - the session whose panel and workflow are described.
   * @param {{ ok: boolean, status: number, data: any, error?: string }} health - the one `/system_stats` read.
   * @returns {DiagnosticRow[]} the rows `comfyui_status` reports.
   */
  function layerDiagnostics(sessionId, health) {
    const upstreamOk = health.ok === true
    const frontend = frontendReport(upstreamOk ? health.data : null)
    const state = sessionStore.get(sessionId)
    const persistenceFacts = persistence()
    const serviceFacts = service.snapshot(upstreamOk)
    const panelConnected = commands.connected(sessionId)
    const commandWaiting = commands.waiting(sessionId)
    const synced = state !== undefined
    const hasPrompt = synced && state.prompt !== null && state.prompt !== undefined
    const supervised = serviceFacts.owned === true
    const starting = serviceFacts.state === 'starting' || serviceFacts.state === 'restarting'
    const failure = health.status > 0 ? `HTTP ${health.status}` : (health.error ?? 'no response')
    const pid = Number.isInteger(serviceFacts.pid) ? ` (pid ${serviceFacts.pid})` : ''
    const startAdvice = serviceFacts.remote
      ? 'This address is connection-only. Check ComfyUI where it runs and verify the upstream address.'
      : serviceFacts.state === 'failed' && serviceFacts.owned && serviceFacts.pid != null
        ? `The process is still running${pid}. Wait for it to respond or stop it before starting again.`
        : 'Start ComfyUI from the panel, or point upstream at a running server.'

    /** @type {DiagnosticRow} */
    const supervisor = serviceFacts.state === 'failed' || (!upstreamOk && serviceFacts.controllerError)
      ? {
          layer: 'supervisor',
          ok: false,
          detail: `ComfyUI failed to start: ${serviceFacts.controllerError ?? serviceFacts.lastError ?? 'the supervisor stopped restarting it'}.`,
          action: serviceFacts.owned && serviceFacts.pid != null ? startAdvice
            : serviceFacts.configured ? 'Check the profile supervise command, working directory and log.'
            : needsCpuMode(serviceFacts.lastError) && serviceFacts.settings?.cpuMode !== true
            ? 'This PyTorch has no CUDA or ROCm, so an NVIDIA or AMD GPU stays unused. Run on CPU in Settings starts it slowly. Install the CUDA build for NVIDIA or the ROCm build for AMD (https://docs.comfy.org/installation), then leave Run on CPU off.'
            : 'Check the configured ComfyUI directory and its log, then start it again from the panel.',
        }
      : starting
        ? {
            layer: 'supervisor',
            ok: true,
            detail: `The panel is bringing ComfyUI up (${serviceFacts.state})${pid}.`,
          }
        : upstreamOk
          ? {
              layer: 'supervisor',
              ok: true,
              detail: supervised && serviceFacts.state !== 'external'
                ? `The panel manages the ComfyUI process${pid}.`
                : 'ComfyUI answers on its own; the panel does not manage this process.',
            }
          : supervised
            ? {
                layer: 'supervisor',
                ok: false,
                detail: serviceFacts.state === 'running'
                  ? `The panel-managed ComfyUI process is not answering${pid}.`
                  : 'The panel manages ComfyUI, but it is not running.',
                action: serviceFacts.state === 'running'
                  ? 'Restart ComfyUI from the panel, or check its log.'
                  : 'Start ComfyUI from the panel.',
              }
            : {
                layer: 'supervisor',
                ok: false,
                detail: 'ComfyUI is not running and the panel is not managing it.',
                action: startAdvice,
              }

    return [
      {
        layer: 'upstream',
        ok: upstreamOk,
        detail: upstreamOk
          ? `Upstream ${upstream.origin} answered /system_stats with HTTP ${health.status}.`
          : `Upstream ${upstream.origin} did not answer /system_stats: ${failure}.`,
        ...(upstreamOk ? {} : { action: startAdvice }),
      },
      {
        layer: 'frontend',
        ok: frontend.status !== 'mismatch',
        ...(frontend.status === 'verified' ? {} : { warn: true }),
        detail: frontend.status === 'verified'
          ? `ComfyUI reports the verified frontend ${frontend.expected}.`
          : frontend.status === 'mismatch'
            ? `ComfyUI reports frontend ${frontend.installed}, but this panel was verified against ${frontend.expected}.`
            : upstreamOk
              ? `ComfyUI did not report a frontend version; this panel was verified against ${frontend.expected}.`
              : 'The frontend version is unknown until the upstream answers.',
        ...(frontend.status === 'mismatch'
          ? { action: `Install the ${frontend.expected} frontend, or update this plugin for ${frontend.installed}.` }
          : {}),
      },
      {
        layer: 'panel',
        ok: panelConnected,
        detail: panelConnected
          ? 'The ComfyUI panel is connected in this session.'
          : 'The ComfyUI panel is not connected in this session.',
        ...(panelConnected ? {} : { action: 'Return to ComfyUI and wait for Connected.' }),
      },
      {
        layer: 'commandChannel',
        // `connected` covers a 15 s freshness window, so a connected panel with
        // no parked poll is usually between long-polls; that is a warning, not
        // a fault. A panel that stops polling altogether drops out of
        // `connected` within the window and fails this row.
        ok: commandWaiting || panelConnected,
        ...(panelConnected && !commandWaiting ? { warn: true } : {}),
        detail: commandWaiting
          ? 'The panel is waiting for commands.'
          : panelConnected
            ? 'The panel is connected; no command long-poll is parked right now.'
            : 'No panel is waiting for commands.',
        ...(panelConnected
          ? {}
          : { action: 'Return to ComfyUI so it can take commands.' }),
      },
      {
        layer: 'storage',
        ok: persistenceFacts.backend === 'storage',
        detail: persistenceFacts.backend === 'storage'
          ? 'Session drafts persist in the dsh_comfyui storage domain.'
          : `Session drafts are kept in memory only (${persistenceFacts.reason ?? 'the storage domain is unavailable'}).`,
        ...(persistenceFacts.backend === 'storage'
          ? {}
          : { action: 'Fix the storage backend, or export the workflow to a file with comfyui_workflow_export.' }),
      },
      supervisor,
      {
        layer: 'workflow',
        ok: synced,
        ...(synced && !hasPrompt ? { warn: true } : {}),
        detail: !synced
          ? 'No workflow has synced in this session.'
          : hasPrompt
            ? `Workflow revision ${state.revision} is synced with an API prompt for ${Object.keys(state.prompt).length} nodes.`
            : `Workflow revision ${state.revision} is synced, but no API prompt is available to run it.`,
        ...(synced
          ? hasPrompt
            ? {}
            : { action: 'Wait for the panel to finish syncing, or re-open the workflow in the editor so app.graphToPrompt() returns a prompt.' }
          : { action: 'Return to ComfyUI and wait for the workflow to sync.' }),
      },
    ]
  }

  function statusTool(sessionId) {
    return {
      name: 'comfyui_status',
      description: 'Report ComfyUI server health, this session\'s synced workflow summary, and the latest run.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      output: textOutput(),
      async execute() {
        const state = sessionStore.get(sessionId)
        const health = await readSystemStats()
        // Status is the one tool that already probes; adopting here covers a
        // panel that is closed when the server starts late.
        if (health.ok === true) await service.adopt(true).catch(() => {})
        return {
          text: JSON.stringify({
            sessionId,
            upstream: upstream.origin,
            connected: health.ok === true,
            system: health.ok === true ? health.data : null,
            error: health.ok === true ? undefined : (health.error ?? `HTTP ${health.status}`),
            panelConnected: commands.connected(sessionId),
            workflow: state === undefined ? null : summary(state),
            progress: sessionStore.latestRun(sessionId),
            persistence: persistence(),
            service: service.snapshot(health.ok === true),
            frontend: frontendReport(health.ok === true ? health.data : null),
            diagnostics: layerDiagnostics(sessionId, health),
          }, null, 2),
        }
      },
    }
  }



  /**
   * Request one path on the ComfyUI upstream and decode its JSON body.
   * @param path - path below the upstream root, e.g. `/system_stats`; it may carry a query string.
   * @param timeoutMs - abort budget in milliseconds.
   * @param init - extra fetch options.
   * @returns {Promise<{ok: boolean, status: number, data: any, error?: string}>} the outcome; `error` is set only on a transport failure.
   */
  async function fetchJson(path, timeoutMs, init = {}) {
    const target = new URL(upstream.href)
    const basePath = target.pathname.replace(/\/+$/, '')
    const queryIndex = path.indexOf('?')
    const pathname = queryIndex === -1 ? path : path.slice(0, queryIndex)
    target.pathname = `${basePath}${pathname}`
    target.search = queryIndex === -1 ? '' : path.slice(queryIndex)
    const deadline = AbortSignal.timeout(timeoutMs)
    const signal = init.signal == null ? deadline : AbortSignal.any([deadline, init.signal])
    const response = await fetch(target, { ...init, signal })
    const text = await response.text()
    let data
    try {
      data = text.length === 0 ? null : JSON.parse(text)
    } catch {
      data = text
    }
    return { ok: response.ok, status: response.status, data }
  }

  /**
   * Request one binary path (with its query) from the ComfyUI upstream.
   * @param path - path and query below the upstream root, e.g. `/view?filename=a.png`.
   * @param {AbortSignal} [signal] - caller cancellation in addition to the fetch budget.
   * @returns {Promise<{ok: boolean, status: number, bytes?: Uint8Array, mediaType?: string, error?: string}>} the outcome; `error` is set when the body was refused.
   */
  async function fetchBytes(path, signal, maxBytes = MAX_OUTPUT_IMAGE_BYTES) {
    const target = new URL(upstream.href)
    const basePath = target.pathname.replace(/\/+$/, '')
    const queryIndex = path.indexOf('?')
    target.pathname = `${basePath}${queryIndex === -1 ? path : path.slice(0, queryIndex)}`
    target.search = queryIndex === -1 ? '' : path.slice(queryIndex)
    const budget = AbortSignal.timeout(OUTPUT_IMAGE_TIMEOUT_MS)
    const response = await fetch(target, { signal: signal === undefined ? budget : AbortSignal.any([signal, budget]) })
    if (!response.ok) return { ok: false, status: response.status, error: `HTTP ${response.status}` }
    const declared = Number(response.headers.get('content-length') ?? '')
    if (Number.isFinite(declared) && declared > maxBytes) {
      return { ok: false, status: response.status, error: `the file is larger than the ${maxBytes / (1024 * 1024)} MB cap` }
    }
    const reader = response.body?.getReader()
    if (reader === undefined) return { ok: false, status: response.status, error: 'the image response had no body' }
    /** @type {Uint8Array[]} */
    const chunks = []
    let total = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => {})
        return { ok: false, status: response.status, error: `the file is larger than the ${maxBytes / (1024 * 1024)} MB cap` }
      }
      chunks.push(value)
    }
    const bytes = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
      bytes.set(chunk, offset)
      offset += chunk.byteLength
    }
    const mediaType = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
    return { ok: true, status: response.status, bytes, mediaType }
  }
}

/** The panel and the ComfyUI frontend both derive their API base from this path. */
const PANEL_PREFIX = '/comfyui'

/** Most output images one run result carries; a longer list would bloat the message. */
/** Workflow sync POST body cap (characters of JSON text). */
const MAX_STATE_BODY_CHARS = 12_000_000
/** Command-result POST body cap (screenshot PNG data URLs). */
const MAX_COMMAND_RESULT_CHARS = 1_000_000
/** Library / input image upload cap. Named here so SECURITY.md can list every limit. */
const MAX_UPLOAD_IMAGE_BYTES = 20 * 1024 * 1024

/** Body-size caps named for SECURITY.md and tests. */
export const BODY_SIZE_LIMITS = {
  stateChars: MAX_STATE_BODY_CHARS,
  commandResultChars: MAX_COMMAND_RESULT_CHARS,
  uploadImageBytes: MAX_UPLOAD_IMAGE_BYTES,
}

/** Cookie names the DSH web UI uses for admission. They must not reach ComfyUI. */

function normalizeConfig(raw) {
  const upstream = new URL(raw?.upstream ?? 'http://127.0.0.1:8188')
  if (upstream.protocol !== 'http:' && upstream.protocol !== 'https:') {
    throw new Error(`dsh-comfyui: upstream must be http(s), got ${upstream.protocol}`)
  }
  let prefix = raw?.prefix ?? PANEL_PREFIX
  if (!prefix.startsWith('/')) prefix = `/${prefix}`
  prefix = prefix.replace(/\/+$/, '')
  if (prefix !== PANEL_PREFIX) {
    throw new Error(`dsh-comfyui: prefix is fixed at ${PANEL_PREFIX} (the panel and the ComfyUI frontend both derive their API base from it); got ${prefix}`)
  }
  return {
    upstream,
    prefix,
    // Off by default so a DSH Authorization token is not sent to ComfyUI.
    // Enable only for an authenticated remote ComfyUI that needs the header.
    forwardAuthorization: raw?.forwardAuthorization === true,
    supervise: normalizeSupervise(raw?.supervise),
  }
}

/**
 * Validate the optional process-supervision block. A misconfiguration fails
 * loud at load: silently not supervising would look like a working setup that
 * simply never starts ComfyUI.
 */
function normalizeSupervise(raw) {
  const enabled = raw?.enabled === true
  if (!enabled) return { enabled: false }
  const command = typeof raw?.command === 'string' && raw.command.length > 0 ? raw.command : 'python3'
  const args = Array.isArray(raw?.args) ? raw.args.map(String) : ['main.py', '--listen', '127.0.0.1']
  const cwd = typeof raw?.cwd === 'string' && raw.cwd.length > 0 ? raw.cwd : null
  if (cwd === null) throw new Error('dsh-comfyui: supervise.cwd is required when supervise.enabled is true')
  return {
    enabled: true,
    command,
    args,
    cwd,
    env: isObject(raw?.env) ? Object.fromEntries(Object.entries(raw.env).map(([key, value]) => [key, String(value)])) : {},
    restartDelayMs: finiteSetting(raw?.restartDelayMs, 5000, 500, 120000, 'restartDelayMs'),
    maxRestarts: finiteSetting(raw?.maxRestarts, 5, 0, 50, 'maxRestarts'),
    probeIntervalMs: finiteSetting(raw?.probeIntervalMs, 20000, 5000, 300000, 'probeIntervalMs'),
    startTimeoutMs: finiteSetting(raw?.startTimeoutMs, 120000, 5000, 600000, 'startTimeoutMs'),
    logPath: typeof raw?.logPath === 'string' && raw.logPath.length > 0 ? raw.logPath : null,
  }
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}


function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value))
}

/**
 * A supervise timing field. Absent uses the default. A present value that is
 * not a finite number fails at load: `clamp(NaN)` used to survive and turn
 * the restart cap and the probe interval into NaN.
 * @param {unknown} value - the configured value, if any.
 * @param {number} fallback - the value when the field is absent.
 * @param {number} minimum - the inclusive lower bound.
 * @param {number} maximum - the inclusive upper bound.
 * @param {string} label - the field name, for the error.
 * @returns {number} the clamped number.
 */
export function finiteSetting(value, fallback, minimum, maximum, label) {
  // YAML leaves an empty field as null. That is "not set", same as omitting it.
  if (value === undefined || value === null) return clamp(fallback, minimum, maximum)
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(number)) throw new Error(`dsh-comfyui: supervise.${label} must be a finite number`)
  return clamp(number, minimum, maximum)
}
