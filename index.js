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
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import tls from 'node:tls'
import { mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { digestLine, layoutReport, projectFromWorkflow, queryProjection } from './projection.js'
import { createWorkflowStore, RunOwnerNotDurable } from './storage.js'
import { createServiceController, frontendReport, planFromSettings } from './service.js'
import { needsCpuMode } from './supervisor.js'
import { createCommandChannel } from './commands.js'
import { createSessionStore, submissionOrder, validWorkflowName } from './session-store.js'
import { checkWorkflowDependencies } from './dependencies.js'
import { createLibrary } from './library.js'
import { MAX_WORKFLOW_BYTES, validateWorkflow } from './workflow-file.js'
import { SORTS } from './civitai.js'
import { listRunOutputs } from './outputs.js'
import { createRunTracker, isQueue, queueHas, queuePrompt, SETTLED_RUN_STATUSES, TERMINAL_RUN_STATUSES } from './run-tracker.js'
import { DeskSessionMissing, MAX_TRANSCRIPT, ensureDeskSession, sendDeskMessage, transcriptRows, transcriptTurn } from './desk.js'

export { takeCommand } from './commands.js'

/**
 * One row of `comfyui_status.diagnostics`. `ok: false` names a broken layer and
 * carries the next step in `action`; `warn: true` with `ok: true` marks a layer
 * that works but is degraded.
 * @typedef {{ layer: string, ok: boolean, warn?: boolean, detail: string, action?: string }} DiagnosticRow
 */

/** Required Host services: the HTTP carrier, its auth admission, and the Tool registry. */
export const inject = ['webServer', 'connection', 'tools']

/** Host plugin body. */
export function apply(ctx, rawConfig = {}) {
  const config = normalizeConfig(rawConfig)
  const upstream = config.upstream
  const prefix = config.prefix
  const clientId = `dsh-comfyui-${randomUUID()}`
  /** cached /object_info for comfyui_node_info */
  let objectInfoCache = { at: 0, data: null }

  let deskId = null
  const store = createWorkflowStore(ctx, ctx.logger, restoreWorkflows)
  const commands = createCommandChannel()
  const sessionStore = createSessionStore({
    logger: ctx.logger,
    releaseCommands: sessionId => commands.release(sessionId),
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
  const tracker = createRunTracker({
    fetchJson,
    onChange: (record, sessionId) => {
      if (sessionId !== null) sessionStore.mergeRun(sessionId, record)
      if (record.status === 'cancelled') wakeRun(record.promptId)
    },
  })
  /** @type {Map<string, Promise<any[] | null>>} */
  const promptObservations = new Map()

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
    for (const record of restored.sessions) {
      if (sessionStore.get(record.sessionId) !== undefined) continue
      sessionStore.restore(record)
      registerSessionTools(record.sessionId)
    }
    if (deskId === null && restored.deskId !== null) deskId = restored.deskId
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

  ctx.effect(() => () => {
    tracker.stop()
    commands.close()
    sessionStore.close()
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
    const dispose = ctx.connection.fetch.register({
      path: '/api/comfyui/state',
      methods: ['GET', 'POST'],
      requestBody: 'buffered',
      fetch: request => bridgeState(request),
    })
    return () => { void dispose() }
  }, 'dsh-comfyui: bridge route')

  ctx.effect(() => {
    const dispose = ctx.connection.fetch.register({
      path: '/api/comfyui/events',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: request => bridgeEvents(request),
    })
    return () => { void dispose() }
  }, 'dsh-comfyui: event route')

  ctx.effect(() => {
    const dispose = ctx.connection.fetch.register({
      path: '/api/comfyui/commands/poll',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: request => bridgeCommandPoll(request),
    })
    return () => { void dispose() }
  }, 'dsh-comfyui: command poll route')

  ctx.effect(() => {
    const dispose = ctx.connection.fetch.register({
      path: '/api/comfyui/commands/result',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: request => bridgeCommandResult(request),
    })
    return () => { void dispose() }
  }, 'dsh-comfyui: command result route')

  ctx.effect(() => {
    const dispose = ctx.connection.fetch.register({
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
    const dispose = ctx.connection.fetch.register({
      path: '/api/comfyui/service',
      methods: ['GET', 'POST'],
      requestBody: 'buffered',
      fetch: request => bridgeService(request),
    })
    return () => { void dispose() }
  }, 'dsh-comfyui: service route')

  let workflowWrites = Promise.resolve()
  const library = createLibrary({
    fetchJson, checkDependencies, downloadOutputImage,
    resolveKey: async () => (await ctx.get('credentials')?.resolve('CIVITAI_API_KEY'))?.value,
    async listLocal() {
      const [{ workflows, warning }, slots] = await Promise.all([
        comfyuiWorkflows(),
        store.legacyWorkflows(),
      ])
      const legacyWarning = legacyStorageError()
      const legacy = []
      for (const record of slots) {
        const name = validWorkflowName(record?.name)
        if (name !== null && name === record.name) legacy.push({ name })
      }
      return {
        items: workflows.map(({ name }) => ({ name })),
        legacy,
        warning,
        ...(legacyWarning === null ? {} : { legacyWarning }),
      }
    },
    localGraph: name => comfyuiWorkflow(loadableWorkflowName(name)),
    legacyGraph: readLegacyWorkflow,
    save: (name, workflow, signal) => saveNamedWorkflow(name, workflow, false, signal),
    async ownedRun(sessionId, promptId) {
      if (!await requireRun(sessionId, promptId)) return null
      return readRun(sessionId, promptId, true)
    },
  })
  ctx.effect(() => {
    const dispose = ctx.connection.fetch.register({
      path: '/api/comfyui/library', methods: ['POST'], requestBody: 'buffered',
      async fetch(request) {
        try { return json(await library.panel(request)) }
        catch (error) { return json({ error: error instanceof Error ? error.message : 'Library request failed' }, 400) }
      },
    })
    return () => { void dispose() }
  }, 'dsh-comfyui: library route')

  let deskSessionQueue = Promise.resolve()

  ctx.effect(() => {
    const dispose = ctx.connection.fetch.register({
      path: '/api/comfyui/desk',
      methods: ['GET', 'POST'],
      requestBody: 'buffered',
      fetch: request => bridgeDesk(request),
    })
    return () => { void dispose() }
  }, 'dsh-comfyui: desk session route')

  ctx.effect(() => {
    const dispose = ctx.connection.fetch.register({
      path: '/api/comfyui/desk/transcript',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: request => bridgeDeskTranscript(request),
    })
    return () => { void dispose() }
  }, 'dsh-comfyui: desk transcript route')

  ctx.effect(() => {
    const dispose = ctx.connection.fetch.register({
      path: '/api/comfyui/desk/chat',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: request => bridgeDeskChat(request),
    })
    return () => { void dispose() }
  }, 'dsh-comfyui: desk chat route')

  // ── HTTP proxy ──────────────────────────────────────────────────────────

  function isAdmitted(request, peer) {
    try {
      // Only older carriers need a separate admission. Never retry a rejected Peer.
      const admitted = peer === undefined ? ctx.connection.admit(request).peer : peer
      return admitted?.principal?.kind === 'owner' && admitted.signal?.aborted === false
    } catch {
      return false
    }
  }

  function refuse(request, response, peer) {
    if (isAdmitted(request, peer)) return false
    response.writeHead(401, { 'content-type': 'text/plain; charset=utf-8' })
    response.end('dsh-comfyui: not authenticated\n')
    return true
  }

  function proxyHttp(req, res, peer) {
    if (refuse(req, res, peer)) return
    const pathname = pathOf(req.url)
    if (pathname === prefix) {
      const query = queryOf(req.url)
      res.writeHead(308, { location: `${prefix}/${query}` })
      res.end()
      return
    }
    const target = targetUrl(req.url)
    const transport = target.protocol === 'https:' ? https : http
    const headers = redactUpstreamHeaders(req.headers, { forwardAuthorization: config.forwardAuthorization })
    headers.host = target.host
    delete headers['proxy-connection']
    delete headers.connection
    delete headers['keep-alive']
    // ComfyUI rejects POSTs whose Origin netloc differs from Host when the Host
    // is loopback (server.py origin_only_middleware). The browser talks to the
    // DSH origin, so the upstream must not see that Origin at all.
    delete headers.origin
    delete headers.referer
    const upstreamRequest = transport.request({
      protocol: target.protocol,
      hostname: target.hostname,
      port: target.port || (target.protocol === 'https:' ? 443 : 80),
      method: req.method,
      path: `${target.pathname}${target.search}`,
      headers,
      servername: target.hostname,
    }, upstreamResponse => {
      const headersOut = filterResponseHeaders(upstreamResponse.headers)
      rewriteLocation(headersOut, target)
      allowAssetCaching(headersOut, target)
      res.writeHead(upstreamResponse.statusCode ?? 502, headersOut)
      upstreamResponse.pipe(res)
    })
    upstreamRequest.on('error', error => {
      if (res.headersSent) {
        res.destroy(error)
        return
      }
      res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' })
      res.end(`dsh-comfyui: ComfyUI upstream is not reachable at ${upstream.origin}\n${error.message}\n`)
    })
    res.on('close', () => upstreamRequest.destroy())
    req.pipe(upstreamRequest)
  }

  // ── WebSocket proxy ─────────────────────────────────────────────────────

  function proxyWebSocket(req, socket, head, peer) {
    if (!isAdmitted(req, peer)) {
      socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
      return
    }
    const target = targetUrl(req.url)
    const port = target.port || (target.protocol === 'https:' ? 443 : 80)
    const upstreamSocket = target.protocol === 'https:'
      ? tls.connect({ host: target.hostname, port: Number(port), servername: target.hostname })
      : net.connect({ host: target.hostname, port: Number(port) })

    const fail = (error) => {
      if (!socket.destroyed) {
        socket.end(`HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
        socket.destroy()
      }
      upstreamSocket.destroy()
      ctx.logger?.warn(`dsh-comfyui: websocket upstream failed: ${error.message}`)
    }
    upstreamSocket.once('error', fail)
    socket.once('error', () => upstreamSocket.destroy())

    upstreamSocket.once(target.protocol === 'https:' ? 'secureConnect' : 'connect', () => {
      const lines = [`GET ${target.pathname}${target.search} HTTP/1.1`]
      const pairs = redactRawHeaderPairs(req.rawHeaders, { forwardAuthorization: config.forwardAuthorization })
      for (let index = 0; index < pairs.length; index += 2) {
        lines.push(`${pairs[index]}: ${pairs[index + 1]}`)
      }
      lines.push(`Host: ${target.host}`)
      lines.push('', '')
      upstreamSocket.write(lines.join('\r\n'))
      if (head.length > 0) upstreamSocket.write(head)
      upstreamSocket.pipe(socket)
      socket.pipe(upstreamSocket)
    })
  }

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
      const run = promptId === null ? null : await readRun(sessionId, promptId, url.searchParams.get('refresh') === '1')
      // Following the latest run can switch prompt IDs between two polls.
      const pageFor = url.searchParams.get('pageFor')
      const offset = pageFor !== null && pageFor !== promptId ? 0 : clampOffset(url.searchParams.get('offset'))
      return json({
        ok: true,
        ...(state === undefined ? { found: false, sessionId } : { found: true, ...summary(state) }),
        runs: recent.map(({ promptId, order }) => ({ promptId, submittedAt: order.createdAt ?? order.at })),
        run: run === null ? null : {
          promptId: run.promptId,
          status: run.status,
          observation: run.observation ?? null,
          node: run.node,
          value: run.value,
          max: run.max,
          startedAt: run.startedAt,
          error: run.status === 'error' ? run.error : null,
          previousOffset: offset > 0 ? Math.max(0, offset - OUTPUT_PAGE_SIZE) : null,
          ...outputPage(run, offset),
        },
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
    return json({ ok: true, accepted: synced.accepted, ...summary(synced.state) })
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
    const event = normalizeEvent(body?.event)
    if (event === null) return json({ ok: false, error: 'event.kind is not a known ComfyUI event' }, 400)
    const { promptId } = event
    if (promptId !== null) {
      if (await store.runCancelled(promptId)) {
        const owner = await store.runOwner(promptId)
        if (owner !== sessionId) return json({ ok: true, latest: sessionStore.latestRun(sessionId).latest })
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
            return json({ ok: true, latest: sessionStore.latestRun(sessionId).latest })
          }
        } else if (owner !== sessionId) {
          return json({ ok: true, latest: sessionStore.latestRun(sessionId).latest })
        }
      }
    }
    sessionStore.recordEvent(sessionId, event)
    return json({ ok: true, latest: sessionStore.latestRun(sessionId).latest })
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
  // `commands.js`; these routes only decode the HTTP bodies.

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
      const page = await readEvents.call(sessions, {
        address: { kind: 'session', sessionId },
        maxMessages: MAX_TRANSCRIPT,
      }, request.signal)
      const state = typeof sessions.state === 'function'
        ? await Promise.resolve().then(() => sessions.state({ sessionId }, request.signal)).catch(() => null)
        : null
      // `hasMore` is the history page's own "older records exist". A page that
      // happens to hold 40 records is the whole session when `hasMore` is
      // false, and most of those records are not turns the column shows.
      const records = page?.records ?? []
      return json({
        ok: true,
        sessionId,
        rows: transcriptRows(records),
        truncated: page?.hasMore === true,
        cursor: page?.cursor ?? records.at(-1)?.event?.seq ?? -1,
        turn: transcriptTurn(records),
        state: state === null ? null : {
          cursor: state.cursor,
          running: state.running,
          queue: Array.isArray(state.queue) ? state.queue.filter(item => item.placement !== 'context').map(item => ({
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
    const result = await sendDeskMessage(body?.message, {
      sessionId: deskSessionId,
      expectedSessionId,
      prompt: async (sessionId, text) => {
        const sessions = sessionController()
        if (sessions === null || typeof sessions.prompt !== 'function') {
          throw new Error('No session service is available')
        }
        await sessions.prompt({
          requestId,
          sessionId,
          mode: 'queue',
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
    return fetchJson('/system_stats', 2500).catch(error => ({
      ok: false,
      status: 0,
      data: null,
      error: error instanceof Error ? error.message : String(error),
    }))
  }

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
      await service.adopt(true).catch(error => ctx.logger?.warn(`dsh-comfyui: could not adopt ComfyUI: ${String(error)}`))
    }
    return {
      ...service.snapshot(stats.ok === true),
      origin: upstream.origin,
      durable: !store.settingsPending,
      health: stats.ok === true,
      frontend: frontendReport(stats.ok === true ? stats.data : null),
    }
  }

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
      return json({ ok: true, ...(await serviceView()) })
    } catch (error) {
      return json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
    }
  }

  // ── Session tools ───────────────────────────────────────────────────────
  // The desk gets tools before its first sync so it can diagnose startup and
  // discover saved workflows. Other sessions join when a canvas syncs or is restored.

  /**
   * Register an owned prompt. Only an accepted submission or a first verified
   * observation participates in default selection.
   * @param {string} sessionId - the owning session.
   * @param {string} promptId - the accepted prompt id.
   * @param {import('./session-store.js').SubmissionOrder} order
   * @param {import('./session-store.js').SubmissionTicket} [ticket] - taken before the prompt request, when this Host sent it.
   */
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
    const runs = await store.sessionRuns(sessionId)
    const latest = sessionStore.latestSubmission(sessionId)
    if (latest !== null && !runs.some(run => run.promptId === latest.promptId)
      && await store.runOwner(latest.promptId) === sessionId) runs.push(latest)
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

  function graphReadTool(sessionId) {
    return {
      name: 'comfyui_graph_read',
      description: 'Read the ComfyUI workflow synced in this session: each node\'s id, class type, widget values, and inputs. An input maps to "<sourceNodeId>:<outputSlot>". Pass layout=true for node ids and canvas boxes only, or full=true for the raw UI workflow and API prompt. Optional filters narrow the projection: nodeIds, nodeTypes, search, upstreamDepth/downstreamDepth (BFS along links), includeWidgets, includeConnections, fullWidgets, and limit. Always returns revision for a later expectedRevision on comfyui_edit.',
      parameters: {
        type: 'object',
        properties: {
          full: { type: 'boolean', description: 'Return the raw UI workflow and API prompt instead of the projection.' },
          layout: { type: 'boolean', description: 'Return only node ids, types, and canvas pos/size — the cheap read before placing a node.' },
          nodeIds: {
            type: 'array',
            items: { type: 'integer' },
            description: 'Only these node ids (then expand with upstreamDepth/downstreamDepth when set).',
          },
          nodeTypes: {
            type: 'array',
            items: { type: 'string' },
            description: 'Only nodes whose class type is in this list.',
          },
          search: {
            type: 'string',
            description: 'Case-insensitive substring match on node type, title, widget names, and widget values.',
          },
          upstreamDepth: {
            type: 'integer',
            minimum: 0,
            maximum: 32,
            description: 'Include ancestors within this many link hops of the matched nodes.',
          },
          downstreamDepth: {
            type: 'integer',
            minimum: 0,
            maximum: 32,
            description: 'Include descendants within this many link hops of the matched nodes.',
          },
          includeWidgets: {
            type: 'boolean',
            description: 'Include widget values on each node (default true). Set false for id/type/inputs only.',
          },
          includeConnections: {
            type: 'boolean',
            description: 'Include the inputs map on each node (default true).',
          },
          fullWidgets: {
            type: 'boolean',
            description: 'Return untruncated widget strings and raw widgetsValues from the UI workflow when available.',
          },
          limit: {
            type: 'integer',
            minimum: 1,
            maximum: 600,
            description: 'Cap how many nodes are returned after filtering (default: all matched, up to 600).',
          },
        },
        additionalProperties: false,
      },
      output: textOutput(),
      async execute(args) {
        const state = sessionStore.get(sessionId)
        if (state === undefined) {
          throw new Error('No ComfyUI workflow has synced in this session. Return to ComfyUI and wait for Connected.')
        }
        if (args?.layout === true) {
          const nodes = Array.isArray(state.workflow?.nodes) ? state.workflow.nodes : []
          const projected = nodes.map(node => ({
            id: node?.id,
            type: node?.type,
            pos: node?.pos,
            size: node?.size,
          }))
          // Boxes that share pixels are the one layout fault nobody can see in a
          // `pos` list, so the verdict travels with the boxes.
          const { overlaps, tight, missing } = layoutReport(projected)
          return {
            text: JSON.stringify({
              sessionId,
              revision: state.revision,
              name: state.name ?? null,
              nodes: projected,
              overlaps,
              tight,
              ...(missing.length > 0 ? { missing } : {}),
            }, null, 2),
          }
        }
        if (args?.full === true) {
          return {
            text: JSON.stringify({
              sessionId,
              revision: state.revision,
              name: state.name ?? null,
              updatedAt: state.updatedAt,
              workflow: state.workflow,
              prompt: state.prompt,
            }, null, 2),
          }
        }
        const semantic = state.semantic ?? projectFromWorkflow(state.workflow)
        const queried = queryProjection(semantic, state.workflow, {
          nodeIds: args?.nodeIds,
          nodeTypes: args?.nodeTypes,
          search: args?.search,
          upstreamDepth: args?.upstreamDepth,
          downstreamDepth: args?.downstreamDepth,
          includeWidgets: args?.includeWidgets,
          includeConnections: args?.includeConnections,
          fullWidgets: args?.fullWidgets,
          limit: args?.limit,
        })
        return {
          text: JSON.stringify({
            sessionId,
            revision: state.revision,
            name: state.name ?? null,
            updatedAt: state.updatedAt,
            projectedFrom: state.semantic === null ? 'workflow' : 'panel',
            ...(state.semantic === null
              ? { note: 'Widget names are unavailable without the panel; widgetsValues is positional.' }
              : {}),
            nodes: queried.nodes,
            matched: queried.matched,
            truncated: queried.truncated,
            linkCount: queried.linkCount ?? state.links,
            selection: queried.selection ?? [],
            apiPrompt: {
              available: state.prompt !== null,
              nodes: isObject(state.prompt) ? Object.keys(state.prompt).length : 0,
            },
          }, null, 2),
        }
      },
    }
  }

  function runTool(sessionId) {
    return {
      name: 'comfyui_run',
      description: 'Queue the workflow synced in this session, honouring each seed widget\'s control-after-generate (randomize/increment/decrement). Returns the prompt id and the seed values used; increment and decrement continue from the previous run even though the editor keeps showing its own seed. If ComfyUI accepted only part of the workflow, node_errors names the invalid nodes and affected outputs. The Host keeps tracking the run after this call returns, so comfyui_progress still works when the panel is closed. Set wait=true to poll /history until it settles and return the output images as image attachments beside the text. The panel shows those attachments. Do not paste a workspace path as a markdown image; the column cannot open it.',
      parameters: {
        type: 'object',
        properties: {
          wait: { type: 'boolean', description: 'Wait for the run to settle before returning.' },
          timeoutMs: { type: 'integer', minimum: 1000, maximum: 300000, description: 'Wait budget in milliseconds (default 120000).' },
        },
        additionalProperties: false,
      },
      output: runOutput(),
      async execute(args, exec) {
        const state = sessionStore.get(sessionId)
        if (state === undefined) throw new Error('No ComfyUI workflow has synced in this session. Return to ComfyUI first.')
        if (state.prompt === null) throw new Error('The synced workflow has no API prompt yet. Wait for the ComfyUI panel to finish syncing.')
        // The panel keeps showing the seed it had, so an `increment` would walk
        // from the same number on every run and reproduce the image. The cursor
        // carries where the previous runs left off; compute on a copy so a
        // prompt ComfyUI rejects does not advance it.
        const cursor = sessionStore.seedCursor(sessionId)
        const { prompt, seeds } = applySeedControls(state.workflow, state.prompt, Math.random, cursor)
        const submittedAt = Date.now()
        const ticket = sessionStore.beginSubmission()
        const response = await fetchJson('/prompt', 15000, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            prompt,
            // Queue as the panel's socket when it reported one: ComfyUI sends
            // execution events only to that client, and without it the run
            // never appears in the queue, preview, or history of the UI.
            client_id: state.clientId ?? clientId,
            extra_data: {
              dsh_session_id: sessionId,
              dsh_workflow_revision: state.revision,
              // SaveImage writes each extra_pnginfo key as a PNG text chunk, so
              // the UI workflow travels with the image and a PNG dragged back
              // into ComfyUI restores it. The API prompt is not attached.
              extra_pnginfo: { workflow: state.workflow },
            },
          }),
        })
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
          ...(!remembered ? { durable: false } : {}),
        }
        // Only a queued prompt moves the seed walk forward.
        if (cursor.size > 0) sessionStore.commitSeedCursor(sessionId, cursor)
        if (claim === 'undurable') {
          return {
            text: JSON.stringify({
              prompt_id: promptId, queued: true, durable: false, sessionId, revision: state.revision, seeds, ...submissionNotes,
            }, null, 2),
          }
        }
        if (args?.wait !== true) {
          return { text: JSON.stringify({ prompt_id: promptId, queued: true, sessionId, revision: state.revision, seeds, ...submissionNotes }, null, 2) }
        }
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
          if (record !== null && TERMINAL_RUN_STATUSES.has(record.status)) {
            // `lost` means the tracker stopped looking. Do not claim images for a
            // run it no longer follows.
            if (record.status === 'lost') return timedOut()
            const history = await fetchJson(`/history/${encodeURIComponent(promptId)}`, 5000).catch(() => undefined)
            if (history?.ok === true && isObject(history.data) && isObject(history.data[promptId])) {
              const settled = history.data[promptId]
              const collected = collectOutputImages(settled)
              const attached = await attachOutputImages(collected, exec)
              const text = JSON.stringify({
                prompt_id: promptId,
                seeds,
                history: settled,
                images: collected.map(image => image.filename),
                ...submissionNotes,
                attachments: attached.images.length > 0 ? 'inline' : 'unavailable',
                ...attached.note === null ? {} : { imageNote: attached.note },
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
      },
    }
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
        const promptId = await requireRun(sessionId, wanted)
        if (promptId === null) {
          throw new Error(wanted === null
            ? 'No ComfyUI run to cancel in this session.'
            : 'This ComfyUI prompt does not belong to this session.')
        }
        // `/interrupt` stops whatever is running and returns 200 even when this
        // id is not that prompt. Read the outcome first, and only then delete
        // or interrupt the queue entry that is actually this prompt.
        const observed = async () => {
          const record = await refreshRun(sessionId, promptId).catch(() => null)
          return sessionStore.runFor(sessionId, promptId)?.status ?? record?.status ?? null
        }
        if (runHasEnded(await observed())) return cancelReply({ cancelled: false, promptId, action: 'settled' })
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
            return cancelReply({ cancelled: true, promptId, action: 'deleted', ...(durable ? {} : { durable: false }) })
          }
          if (runHasEnded(status)) return cancelReply({ cancelled: false, promptId, action: 'settled' })
          return cancelReply({ cancelled: false, promptId, action: 'delete_unconfirmed' })
        }
        if (!queueHas(queue.data?.queue_running, promptId)) {
          return cancelReply({ cancelled: false, promptId, action: 'absent' })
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
        if (status === 'interrupted') return cancelReply({ cancelled: true, promptId, action: 'interrupted' })
        if (runHasEnded(status)) return cancelReply({ cancelled: false, promptId, action: 'settled' })
        return cancelReply({ cancelled: false, promptId, action: 'interrupt_requested', pending: true })
      },
    }
  }

  function progressTool(sessionId) {
    return {
      name: 'comfyui_progress',
      description: 'Report the latest ComfyUI execution state for this session: panel events (current node, step progress, errors), the run record, the live queue snapshot, and `hostRun` — the Host\'s own tracking of a run started by comfyui_run, which keeps working after the panel closes and carries the output files. `history` is set only for a prompt id the Host is not already watching. An explicit prompt id must belong to this session; the default is this session\'s latest submission.',
      parameters: {
        type: 'object',
        properties: { promptId: { type: 'string', description: 'Optional prompt id to inspect; defaults to this session\'s latest submission.' } },
        additionalProperties: false,
      },
      output: textOutput(),
      async execute(args) {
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
          const settled = await fetchJson(`/history/${encodeURIComponent(promptId)}`, 2500).catch(() => undefined)
          if (settled?.ok === true && isObject(settled.data) && isObject(settled.data[promptId])) history = settled.data[promptId]
        }
        return {
          text: JSON.stringify({
            sessionId,
            panelConnected: commands.connected(sessionId),
            hasPanelEvents: latest.latest !== null,
            run,
            hostRun,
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

  function editTool(sessionId) {
    return {
      name: 'comfyui_edit',
      description: 'Edit this session\'s synced workflow with its ComfyUI panel open. Call comfyui_graph_read first and pass the revision you read as expectedRevision so a concurrent change is rejected instead of applied on top of a stale plan. Call comfyui_node_info for class types and input names. Edits run in order and stop at the first failure. With atomic true, a failed batch restores the pre-edit canvas; the default keeps partial applies. The panel syncs the resulting graph. A WORKFLOW_CHANGED result means the active graph moved after the read — re-read before planning another edit.',
      parameters: {
        type: 'object',
        properties: {
          expectedRevision: {
            type: 'integer',
            description: 'The revision returned by the last comfyui_graph_read (or status) for this session. When set, the Host rejects the edit if the mirrored graph has moved since that read. Omit only for callers that cannot supply it.',
          },
          atomic: {
            type: 'boolean',
            description: 'When true, restore the pre-batch canvas if any operation fails. Defaults to false, which keeps the previous partial-apply behaviour.',
          },
          operations: {
            type: 'array',
            minItems: 1,
            maxItems: 128,
            description: 'Up to 128 edits to apply in order inside the ComfyUI editor.',
            items: {
              type: 'object',
              properties: {
                op: { type: 'string', enum: ['add_node', 'remove_node', 'move_node', 'set_widget', 'connect', 'disconnect'] },
                type: { type: 'string', description: 'Node class for add_node, e.g. KSampler.' },
                id: { type: 'integer', description: 'Node id: the target of remove_node, move_node, set_widget, connect and disconnect (connect/disconnect also accept to.id), and the id to assign on add_node.' },
                pos: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: 'Canvas position: the new placement for move_node, or the initial one for add_node. Positions come from comfyui_graph_read layout=true.' },
                widgets: { type: 'object', additionalProperties: { description: 'Initial widget value.' }, description: 'Widget values for add_node, keyed by widget name.' },
                name: { type: 'string', description: 'Widget name for set_widget.' },
                value: { description: 'New widget value for set_widget; coerced to the widget type.' },
                from: {
                  type: 'object',
                  properties: {
                    id: { type: 'integer' },
                    output: { type: 'integer', description: 'Output slot index on the source node.' },
                  },
                  required: ['id', 'output'],
                  additionalProperties: false,
                },
                to: {
                  type: 'object',
                  properties: {
                    id: { type: 'integer' },
                    input: { type: 'string', description: 'Input name on the target node.' },
                  },
                  required: ['id', 'input'],
                  additionalProperties: false,
                },
              },
              required: ['op'],
              additionalProperties: false,
            },
          },
        },
        required: ['operations'],
        additionalProperties: false,
      },
      output: textOutput(),
      async execute(args, exec) {
        const operations = Array.isArray(args?.operations) ? args.operations : []
        if (operations.length === 0) throw new Error('operations must contain at least one edit')
        const state = sessionStore.get(sessionId)
        if (state === undefined) {
          throw new Error('No ComfyUI workflow has synced in this session. Return to ComfyUI and wait for Connected.')
        }
        if (!commands.connected(sessionId)) {
          throw new Error('The ComfyUI editor is closed. Return to ComfyUI and retry.')
        }
        const expectedRevision = Number.isSafeInteger(args?.expectedRevision) ? args.expectedRevision : null
        if (expectedRevision !== null && expectedRevision !== state.revision) {
          return {
            text: JSON.stringify({
              ok: false,
              code: 'WORKFLOW_CHANGED',
              message: 'The active graph changed after it was read.',
              retryable: false,
              expectedRevision,
              revision: state.revision,
            }, null, 2),
          }
        }
        const atomic = args?.atomic === true
        const id = randomUUID()
        const answer = await commands.ask(sessionId, {
          id,
          operations,
          atomic,
          targetConnectionId: state.connectionId ?? commands.editingConnection(sessionId),
          targetTabId: state.activeTabId ?? null,
          targetGraphSignature: state.graphSignature,
          at: Date.now(),
        }, { timeoutMs: 20000, what: 'edit', signal: exec?.signal })
        const value = answer.value ?? null
        const ok = answer.ok === true
        if (value?.code === 'WORKFLOW_CHANGED' || (ok !== true && typeof answer.error === 'string' && answer.error.includes('changed after it was read'))) {
          return {
            text: JSON.stringify({
              ok: false,
              code: 'WORKFLOW_CHANGED',
              message: typeof value?.message === 'string' ? value.message : 'The active graph changed after it was read.',
              retryable: false,
            }, null, 2),
          }
        }
        if (answer.state === 'unknown') {
          return {
            text: JSON.stringify({
              id,
              sessionId,
              ok: false,
              state: 'unknown',
              retryable: false,
              error: answer.error ?? 'The edit result is unknown; check the editor before deciding whether to retry.',
              result: value,
            }, null, 2),
          }
        }
        if (!ok && !Number.isSafeInteger(value?.applied)) {
          throw new Error(`ComfyUI rejected the edit: ${answer.error ?? 'unknown error'}`)
        }
        return {
          text: JSON.stringify({
            id,
            sessionId,
            ok,
            applied: value?.applied ?? operations.length,
            failed: value?.failed ?? null,
            nodes: value?.nodes ?? null,
            links: value?.links ?? null,
            revision: value?.revision ?? null,
            syncError: value?.syncError ?? null,
            state: value?.state,
            error: ok ? undefined : answer.error,
            result: value,
          }, null, 2),
        }
      },
    }
  }

  function screenshotTool(sessionId) {
    return {
      name: 'comfyui_screenshot',
      description: 'Capture the ComfyUI panel exactly as it looks right now — nodes, links, zoom and pan — into a PNG on disk, and return its path. Open that path with read_image to see the graph. Use it after a layout edit instead of judging positions from coordinates. Requires the panel to be open in this session.',
      parameters: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
      output: textOutput(),
      async execute(_args, exec) {
        if (!commands.connected(sessionId)) {
          throw new Error('The ComfyUI editor is closed. Return to ComfyUI and retry.')
        }
        const id = randomUUID()
        const answer = await commands.ask(sessionId, { id, kind: 'screenshot', at: Date.now() }, { timeoutMs: 15000, what: 'screenshot', signal: exec?.signal })
        if (answer.state === 'unknown') {
          throw new Error(answer.error ?? 'The screenshot result is unknown; check the editor before deciding whether to retry.')
        }
        if (answer.ok !== true) throw new Error(`ComfyUI rejected the screenshot: ${answer.error ?? 'unknown error'}`)
        const value = answer.value ?? {}
        const dataUrl = typeof value.dataUrl === 'string' ? value.dataUrl : ''
        const comma = dataUrl.indexOf(',')
        if (!dataUrl.startsWith('data:image/png;base64,') || comma === -1) {
          throw new Error('The panel did not return a PNG. Update the plugin and reload the page so the panel learns the screenshot command.')
        }
        const bytes = Buffer.from(dataUrl.slice(comma + 1), 'base64')
        if (bytes.byteLength === 0) throw new Error('The panel returned an empty image')
        const directory = join(tmpdir(), 'dsh-comfyui')
        await mkdir(directory, { recursive: true })
        const file = join(directory, `panel-${sessionId.slice(0, 8)}-${Date.now()}.png`)
        await writeFile(file, bytes)
        return {
          text: JSON.stringify({
            path: file,
            bytes: bytes.byteLength,
            width: value.width ?? null,
            height: value.height ?? null,
            hint: 'read_image on this path shows the graph as the panel renders it.',
          }, null, 2),
        }
      },
    }
  }

  async function objectInfo() {
    if (objectInfoCache.data !== null && Date.now() - objectInfoCache.at < 600_000) return objectInfoCache.data
    const response = await fetchJson('/object_info', 30000)
    if (response.ok !== true) throw new Error(`Could not load /object_info: ${response.error ?? `HTTP ${response.status}`}`)
    objectInfoCache = { at: Date.now(), data: response.data }
    return objectInfoCache.data
  }

  function nodeInfoTool() {
    return {
      name: 'comfyui_node_info',
      description: 'Look up ComfyUI node classes: pass `type` for the exact class input/output schema, or `search` for matching class names. Use it before comfyui_edit add_node to get the class_type and input names right.',
      parameters: {
        type: 'object',
        properties: {
          type: { type: 'string', description: 'Exact class_type, e.g. KSampler.' },
          search: { type: 'string', description: 'Case-insensitive substring to match class names.' },
          limit: { type: 'integer', minimum: 1, maximum: 100, description: 'Maximum matches for search (default 20).' },
        },
        additionalProperties: false,
      },
      output: textOutput(),
      async execute(args) {
        const data = await objectInfo()
        const wanted = typeof args?.type === 'string' ? args.type : ''
        if (wanted !== '') {
          const entry = data[wanted]
          if (entry === undefined) throw new Error(`Unknown node type "${wanted}". Use search to find the right class_type.`)
          return {
            text: JSON.stringify({
              type: wanted,
              category: entry.category,
              description: entry.description,
              input: entry.input,
              output: entry.output,
              output_name: entry.output_name,
            }, null, 2),
          }
        }
        const needle = typeof args?.search === 'string' ? args.search.toLowerCase() : ''
        const names = Object.keys(data)
          .filter(name => needle === '' || name.toLowerCase().includes(needle))
          .slice(0, clamp(args?.limit ?? 20, 1, 100))
        return { text: JSON.stringify({ total: Object.keys(data).length, matches: names }, null, 2) }
      },
    }
  }

  // ── Saved workflows ─────────────────────────────────────────────────────
  // DSH mirrors the current canvas. Named workflows live in ComfyUI's user
  // directory and are shared by the editor, the panel and the session tools.

  /**
   * Validate an editor tab label.
   * @param {unknown} value - the requested name.
   * @returns {string} the trimmed name.
   */
  function workflowName(value) {
    if (typeof value !== 'string') throw new Error('name is required')
    const name = validWorkflowName(value)
    if (name === null) throw new Error('name must be 1-80 characters without control characters')
    return name
  }

  /**
   * Why historical DSH slots cannot be read, or null when the domain is open.
   * Call after a store read so an in-flight open is not reported as unavailable.
   * @returns {string | null}
   */
  function legacyStorageError() {
    if (store.backend === 'storage') return null
    return `Older DSH workflow slots are unavailable: ${store.reason ?? 'storage is not open'}`
  }

  /**
   * Read one historical DSH slot. Validates the stored graph and does not write the table.
   * A workflow supplied by the caller is ignored; the name selects the stored row.
   * @param {unknown} value - the slot name.
   * @returns {Promise<{name: string, workflow: any}>}
   */
  async function readLegacyWorkflow(value) {
    const name = workflowName(value)
    const record = await store.legacyWorkflow(name)
    const unavailable = legacyStorageError()
    if (unavailable !== null) throw new Error(unavailable)
    if (record == null) throw new Error(`No saved DSH workflow named "${name}".`)
    return { name, workflow: validateWorkflow(record.workflow) }
  }

  /**
   * Validate a name that may also name a file below ComfyUI's `workflows/`
   * directory. Slashes are allowed because a workflow file can live in a
   * subfolder; traversal, absolute paths, and backslashes never reach a URL.
   * @param {unknown} value - the requested name.
   * @returns {string} the trimmed name.
   */
  function loadableWorkflowName(value) {
    if (typeof value !== 'string') throw new Error('name is required')
    const name = value.trim()
    if (name.length === 0) throw new Error('name is required')
    if (/[\u0000-\u001f\u007f]/u.test(name)) throw new Error('name must not contain control characters')
    // ComfyUI unquotes a second time after its HTTP router decodes the path.
    if (/%[\da-f]{2}/iu.test(name)) throw new Error('name must not contain percent-encoded characters')
    if (name.includes('\\')) throw new Error('name must not contain a backslash')
    if (name.startsWith('/') || /^[a-zA-Z]:/u.test(name)) {
      throw new Error('name must be relative to ComfyUI\'s workflows directory')
    }
    if (name.split('/').some(segment => segment === '' || segment === '.' || segment === '..')) {
      throw new Error('name must not contain empty, "." or ".." path segments')
    }
    return name
  }

  /**
   * The `.json` workflows in ComfyUI's user data directory.
   * @returns {Promise<{ workflows: { name: string, size: number | null, modified: number | null }[], warning?: string }>}
   *   the readable files, or why they could not be read.
   */
  async function comfyuiWorkflows() {
    let response
    try {
      response = await fetchJson('/userdata?dir=workflows&recurse=true&full_info=true', 5000)
    } catch (error) {
      return { workflows: [], warning: `Could not list ComfyUI workflows: ${error instanceof Error ? error.message : String(error)}` }
    }
    // A user data directory that has never held a workflow has no `workflows/`
    // yet; ComfyUI answers 404, which its own workflow browser treats as empty.
    if (response.status === 404) return { workflows: [] }
    if (!response.ok) return { workflows: [], warning: `Could not list ComfyUI workflows: HTTP ${response.status}` }
    if (!Array.isArray(response.data)) {
      return { workflows: [], warning: 'Could not list ComfyUI workflows: the response was not an array' }
    }
    const workflows = []
    for (const entry of response.data) {
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue
      if (typeof entry.path !== 'string' || !entry.path.endsWith('.json') || entry.path === '.json') continue
      workflows.push({
        name: entry.path.slice(0, -'.json'.length),
        size: typeof entry.size === 'number' && Number.isFinite(entry.size) ? entry.size : null,
        modified: typeof entry.modified === 'number' && Number.isFinite(entry.modified) ? entry.modified : null,
      })
    }
    workflows.sort((left, right) => (right.modified ?? 0) - (left.modified ?? 0)
      || (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
    return { workflows }
  }

  /**
   * Read one UI workflow file from ComfyUI's user data directory.
   * @param {string} name - a loadable name below `workflows/`, without `.json`.
   * @returns {Promise<any>} the workflow object.
   */
  async function comfyuiWorkflow(name) {
    // `/userdata/{file}` matches one path segment and ComfyUI's own frontend
    // encodes the whole relative path, so a subfolder's slash travels as `%2F`
    // instead of becoming a route boundary.
    const path = `/userdata/${encodeURIComponent(`workflows/${name}.json`)}`
    let response
    try {
      response = await fetchJson(path, 15000)
    } catch (error) {
      throw new Error(`Could not read the ComfyUI workflow "${name}": ${error instanceof Error ? error.message : String(error)}`)
    }
    if (response.status === 404) {
      throw new Error(`No ComfyUI workflow named "${name}" under workflows/. Call comfyui_workflow_list to see the available names.`)
    }
    if (!response.ok) throw new Error(`Could not read the ComfyUI workflow "${name}": HTTP ${response.status}`)
    const workflow = response.data
    if (workflow === null || typeof workflow !== 'object' || Array.isArray(workflow) || !Array.isArray(workflow.nodes)) {
      throw new Error(`ComfyUI returned "${name}" as something other than a UI workflow (an object with a nodes array).`)
    }
    return workflow
  }

  /**
   * Directory that export/import paths resolve against.
   * @param {{ agent?: { session?: { header?: { cwd?: string } } } }} [exec] - tool execution context.
   * @returns {string} the session working directory, or the Host's cwd.
   */
  function sessionDirectory(exec) {
    const cwd = exec?.agent?.session?.header?.cwd
    return typeof cwd === 'string' && cwd.length > 0 ? cwd : process.cwd()
  }

  /**
   * Resolve a path against the session workspace and reject escapes from it.
   * @param {string} value - the requested path, or a file name for the default.
   * @param {{ agent?: { session?: { header?: { cwd?: string } } } }} exec - tool execution context.
   * @returns {string} an absolute path inside the session workspace.
   */
  function workspaceFile(value, exec) {
    const root = resolve(sessionDirectory(exec))
    const target = resolve(root, value)
    const edge = relative(root, target)
    if (edge.startsWith('..') || isAbsolute(edge)) {
      throw new Error(`path must stay inside the session workspace (${root})`)
    }
    return target
  }

  /**
   * Resolve where an export should be written, defaulting inside the workspace.
   * @param {unknown} value - the requested `path`, if any.
   * @param {{ agent?: { session?: { header?: { cwd?: string } } } }} exec - tool execution context.
   * @param {string} label - fallback name for the default file.
   * @returns {string} an absolute path inside the session workspace.
   */
  function workflowFile(value, exec, label) {
    if (typeof value === 'string' && value.trim().length > 0) return workspaceFile(value.trim(), exec)
    const safe = String(label).replace(/[^\p{L}\p{N}._ -]+/gu, '_').trim() || 'workflow'
    return workspaceFile(`comfyui-${safe}.json`, exec)
  }

  /**
   * Save the UI graph alone. Never send prompts or session metadata to userdata.
   * @param {unknown} value - relative workflow name.
   * @param {object} workflow - ComfyUI UI graph.
   * @param {boolean} [overwrite] - allow a tool to replace an existing file.
   * @param {AbortSignal} [signal] - caller cancellation.
   * @returns {Promise<{name: string, replaced: boolean}>}
   */
  async function saveNamedWorkflow(value, workflow, overwrite, signal) {
    const name = loadableWorkflowName(typeof value === 'string' ? value.trim().replace(/\.json$/iu, '') : value)
    if (name.split('/').some(part => part.startsWith('.') || part.endsWith('.') || part !== part.trim() || /[:*?"<>|]/u.test(part))) {
      throw new Error('Invalid workflow filename. Choose a visible name without reserved characters.')
    }
    const file = `workflows/${name}.json`
    const body = JSON.stringify(validateWorkflow(workflow))
    if (Buffer.byteLength(body) > MAX_WORKFLOW_BYTES) throw new Error('Workflow file exceeds 12 MB')
    // ComfyUI checks for a collision before reading the body. Serialize panel
    // and tool writes so concurrent saves cannot both pass that check.
    const result = workflowWrites.then(async () => {
      const write = replace => fetchJson(`/userdata/${encodeURIComponent(file)}?overwrite=${replace}`, 15000, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal,
      })
      let response = await write(false)
      const replaced = response.status === 409
      if (replaced) {
        if (overwrite !== true) throw new Error('Workflow already exists. Choose another name.')
        response = await write(true)
      }
      if (!response.ok) throw new Error(`Could not save ComfyUI workflow "${name}": HTTP ${response.status}`)
      if (typeof response.data !== 'string' || response.data.replaceAll('\\', '/') !== file) {
        throw new Error(`ComfyUI did not confirm saving "${file}". Check the workflow list before retrying.`)
      }
      return { name, replaced }
    })
    workflowWrites = result.then(() => {}, () => {})
    return result
  }

  /**
   * Persistence of the session mirror, independent of ComfyUI's files.
   * @returns {{ backend: string, reason?: string | null }} the backend and, when persistence is off, why.
   */
  function persistence() {
    return { backend: store.backend, ...(store.reason === null ? {} : { reason: store.reason }) }
  }

  /**
   * Build the tool that saves this session's workflow under a name.
   * @param {string} sessionId - the session whose workflow is saved.
   * @returns {object} the tool definition.
   */
  function workflowSaveTool(sessionId) {
    return {
      name: 'comfyui_workflow_save',
      description: 'Save the synced canvas as a workflow file on the connected ComfyUI server.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Path relative to workflows/ without .json. Subfolders are allowed.' },
          overwrite: { type: 'boolean', description: 'Replace an existing file only when explicitly requested. Defaults to false.' },
        },
        required: ['name'],
        additionalProperties: false,
      },
      output: textOutput(),
      /**
       * @param {{ name?: unknown, overwrite?: boolean }} args
       * @param {{signal?: AbortSignal}} [exec]
       * @returns {Promise<{ text: string }>} the saved workflow facts.
       */
      async execute(args, exec) {
        const state = sessionStore.get(sessionId)
        if (state === undefined) {
          throw new Error('No ComfyUI workflow has synced in this session. Return to ComfyUI and wait for Connected.')
        }
        const { name, replaced } = await saveNamedWorkflow(args?.name, state.workflow, args?.overwrite, exec?.signal)
        if (validWorkflowName(name) !== null && sessionStore.get(sessionId) === state) sessionStore.rename(sessionId, name)
        return {
          text: JSON.stringify({
            saved: name,
            replaced,
            name,
            nodes: state.nodes,
            links: state.links,
            revision: state.revision,
          }, null, 2),
        }
      },
    }
  }

  /**
   * Build the tool that lists the workflows this session can load.
   * @param {string} sessionId - the session whose current workflow is flagged.
   * @returns {object} the tool definition.
   */
  function workflowListTool(sessionId) {
    return {
      name: 'comfyui_workflow_list',
      description: 'List up to 100 recently modified ComfyUI workflow files, marking the current workflow.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      output: textOutput(),
      /**
       * @returns {Promise<{ text: string }>} the ComfyUI files.
       */
      async execute() {
        const current = sessionStore.get(sessionId)?.name ?? null
        const files = await comfyuiWorkflows()
        const workflows = files.workflows.slice(0, 100).map(file => ({ ...file, current: file.name === current }))
        return {
          text: JSON.stringify({
            current,
            count: workflows.length,
            truncated: files.workflows.length > workflows.length,
            ...(files.warning === undefined ? {} : { warning: files.warning }),
            workflows,
          }, null, 2),
        }
      },
    }
  }

  /**
   * Build the tool that loads a workflow into this session's panel.
   * @param {string} sessionId - the session whose panel applies the load.
   * @returns {object} the tool definition.
   */
  function workflowLoadTool(sessionId) {
    return {
      name: 'comfyui_workflow_load',
      description: 'Load a ComfyUI workflow file into the open panel and sync it. Reuses an open draft tab and discards unsaved canvas changes.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'A name from comfyui_workflow_list.' },
        },
        required: ['name'],
        additionalProperties: false,
      },
      output: textOutput(),
      /**
       * @param {{ name?: unknown }} args - the workflow to load.
       * @param {{ signal?: AbortSignal }} [exec]
       * @returns {Promise<{ text: string }>} the loaded workflow facts.
       */
      async execute(args, exec) {
        const name = loadableWorkflowName(args?.name)
        const workflow = await comfyuiWorkflow(name)
        if (!commands.connected(sessionId)) {
          throw new Error('The ComfyUI editor is closed. Return to ComfyUI and retry.')
        }
        const id = randomUUID()
        // `name` rides along so the panel can load the graph into the tab that
        // already holds `workflows/<name>.json`. Without it the frontend opens a
        // temporary workflow beside that tab, and the sync that follows reports
        // its "Unsaved Workflow" label as a rename of the session's workflow.
        const answer = await commands.ask(
          sessionId,
          { id, kind: 'workflow', workflow, name, at: Date.now() },
          { timeoutMs: 20000, what: 'workflow load', signal: exec?.signal },
        )
        if (answer.state === 'unknown') {
          // The panel took the load but never confirmed it. Reporting a
          // rejection would invite a blind retry that could load it twice.
          return {
            text: JSON.stringify({
              id,
              sessionId,
              name,
              ok: false,
              state: 'unknown',
              retryable: false,
              error: answer.error ?? 'The workflow load result is unknown; check the editor before deciding whether to retry.',
            }, null, 2),
          }
        }
        if (answer.ok !== true) throw new Error(`ComfyUI rejected the workflow load: ${answer.error ?? 'unknown error'}`)
        const value = answer.value ?? {}
        // A page holding the previous client treats an unknown kind as an edit
        // with no operations and returns success; only a panel that ran the
        // load reports it.
        const loaded = Array.isArray(value.operations) && value.operations.some(operation => operation?.op === 'load_workflow')
        if (!loaded) {
          throw new Error('The panel did not confirm the workflow load. Hard-refresh the page so the panel learns the command, then retry.')
        }
        // The canvas now holds that workflow; the name follows it so a later
        // `comfyui_workflow_save` does not silently rename the session. A
        // ComfyUI file name can be longer than the session-name domain allows,
        // in which case only the editor's own name survives.
        const state = sessionStore.get(sessionId)
        if (validWorkflowName(name) !== null) sessionStore.rename(sessionId, name)
        return {
          text: JSON.stringify({
            id,
            sessionId,
            name,
            nodes: value.nodes ?? workflow.nodes.length,
            links: value.links ?? workflow.links?.length ?? 0,
            revision: state?.revision ?? null,
          }, null, 2),
        }
      },
    }
  }

  /**
   * Build the tool that switches the editor to another open tab.
   *
   * A switch loads that tab's own state, so it is the same graph the user sees
   * when they click the tab — not a re-read of the file, which may be older
   * than the unsaved edits the tab carries.
   * @param {string} sessionId - the session whose panel switches.
   * @returns {object} the tool definition.
   */
  function workflowSwitchTool(sessionId) {
    return {
      name: 'comfyui_workflow_switch',
      description: 'Switch this session\'s ComfyUI editor to another tab that is already open. Tabs come from `tabs` in comfyui_status; address one by `name`, or by `path` when two tabs share a label. A tab that is not open is an error — use comfyui_workflow_load to open a saved workflow. The graph this session mirrors follows the tab.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Label of an open tab, as comfyui_status reports it.' },
          path: { type: 'string', description: 'The tab\'s path from comfyui_status; exact, so it settles duplicate labels.' },
        },
        additionalProperties: false,
      },
      output: textOutput(),
      /**
       * @param {{ name?: unknown, path?: unknown }} args - the tab to switch to, by label or path.
       * @param {{ signal?: AbortSignal }} [exec]
       * @returns {Promise<{ text: string }>} the tab that is now active.
       */
      async execute(args, exec) {
        const target = tabTarget(args)
        const asked = await askPanel(sessionId, { kind: 'switch-tab', ...target }, 'tab switch', exec?.signal)
        if (asked.unknown !== undefined) return asked.unknown
        const { id, value } = asked
        if (typeof value.switched !== 'string' || typeof value.path !== 'string') {
          throw new Error('The panel did not confirm the tab switch. Hard-refresh the page so the panel learns the command, then retry.')
        }
        return {
          text: JSON.stringify({
            id,
            sessionId,
            name: value.switched,
            path: value.path,
            nodes: value.nodes ?? null,
            links: value.links ?? null,
            revision: sessionStore.get(sessionId)?.revision ?? null,
          }, null, 2),
        }
      },
    }
  }

  /**
   * Build the tool that closes one of the editor's tabs.
   *
   * Closing is the one destructive tab operation, so it demands two things the
   * model cannot supply on its own: `confirm: true`, which exists only after
   * the user asked for the close in the conversation, and — for a tab with
   * unsaved work — the user's answer to ComfyUI's own dialog, which decides
   * whether the tab is saved. The command returns as soon as that dialog is
   * open; the tab list in the next sync says what the user chose.
   * @param {string} sessionId - the session whose panel closes a tab.
   * @returns {object} the tool definition.
   */
  function workflowCloseTool(sessionId) {
    return {
      name: 'comfyui_workflow_close',
      description: 'Close one open tab in this session\'s ComfyUI editor. Only call this after the user has explicitly asked for that tab to be closed; pass confirm: true to say so. Address the tab by `name`, or by `path` when two tabs share a label. A tab with a file and unsaved changes opens ComfyUI\'s own save dialog and the user decides — this tool never chooses for them, and never force-closes. A temporary tab (no file) with unsaved changes is refused: only the user can decide to discard that work. The command returns while the dialog may still be open; comfyui_status shows the tabs that remain.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Label of an open tab, as comfyui_status reports it.' },
          path: { type: 'string', description: 'The tab\'s path from comfyui_status; exact, so it settles duplicate labels.' },
          confirm: { type: 'boolean', description: 'Set to true only when the user asked for this tab to be closed.' },
        },
        required: ['confirm'],
        additionalProperties: false,
      },
      output: textOutput(),
      /**
       * @param {{ name?: unknown, path?: unknown, confirm?: unknown }} args - the tab to close and the user's consent.
       * @param {{ signal?: AbortSignal }} [exec]
       * @returns {Promise<{ text: string }>} whether the tab closed or is waiting on the user.
       */
      async execute(args, exec) {
        const target = tabTarget(args)
        if (args?.confirm !== true) {
          throw new Error('Closing a tab needs confirm: true, and only after the user asked for it. Ask them first, then retry.')
        }
        const asked = await askPanel(sessionId, { kind: 'close-tab', ...target }, 'tab close', exec?.signal)
        if (asked.unknown !== undefined) return asked.unknown
        const { id, value } = asked
        if (typeof value.name !== 'string' || (value.status !== 'closed' && value.status !== 'awaiting-confirmation')) {
          throw new Error('The panel did not confirm the tab close. Hard-refresh the page so the panel learns the command, then retry.')
        }
        return {
          text: JSON.stringify({
            id,
            sessionId,
            name: value.name,
            path: value.path ?? null,
            status: value.status,
            ...(value.status === 'awaiting-confirmation'
              ? { note: 'ComfyUI is asking the user whether to save. The next comfyui_status shows whether the tab closed.' }
              : { remaining: Array.isArray(value.remaining) ? value.remaining : [] }),
          }, null, 2),
        }
      },
    }
  }

  /**
   * Validate a tab path from `comfyui_status`.
   *
   * A tab's path is its identity, so it is compared exactly. It is not a
   * filesystem path the Host joins anything onto, which is why the check is
   * about shape rather than containment.
   * @param {unknown} value - the reported path.
   * @returns {string} the trimmed path.
   */
  function tabPath(value) {
    if (typeof value !== 'string') throw new Error('path must be a string')
    const path = value.trim()
    if (path.length === 0 || path.length > 200) throw new Error('path must be 1-200 characters')
    if (/[\u0000-\u001f\u007f]/u.test(path)) throw new Error('path must not contain control characters')
    if (path.split('/').some(segment => segment === '' || segment === '.' || segment === '..')) {
      throw new Error('path must not contain empty, "." or ".." path segments')
    }
    return path
  }

  /**
   * Resolve which tab a command addresses.
   *
   * A label is what the user reads and what the model usually has; a path is
   * exact, and is the way out when two tabs share a label.
   * @param {{ name?: unknown, path?: unknown }} args - the tool arguments.
   * @returns {{ name: string | null, path: string | null }} the target.
   */
  function tabTarget(args) {
    const name = args?.name === undefined ? null : workflowName(args.name)
    const path = args?.path === undefined ? null : tabPath(args.path)
    if (name === null && path === null) throw new Error('name or path is required')
    return { name, path }
  }

  /**
   * Ask this session's panel to run one command and wait for its answer.
   *
   * Every tab command is the same round trip as a load: the panel is the only
   * side that can touch the editor, and a command that never arrives is an
   * error rather than a silent success.
   * @param {string} sessionId - the session whose panel runs the command.
   * @param {Record<string, unknown>} body - the command's `kind` and arguments.
   * @param {string} what - the operation's name, for the error messages.
   * @param {AbortSignal} [signal] - the tool cancellation signal.
   * @returns {Promise<{id: string, value: any, unknown?: { text: string }}>} the command id and what the panel answered, or a structured unknown result when the panel took the command but never confirmed it.
   */
  async function askPanel(sessionId, body, what, signal) {
    if (!commands.connected(sessionId)) {
      throw new Error('The ComfyUI editor is closed. Return to ComfyUI and retry.')
    }
    const id = randomUUID()
    const answer = await commands.ask(sessionId, { id, ...body, at: Date.now() }, { timeoutMs: 20000, what, signal })
    if (answer.state === 'unknown') {
      // Claimed but never confirmed: hand the caller a structured unknown
      // result instead of a rejection that reads like "it failed, retry".
      return {
        id,
        value: answer.value ?? {},
        unknown: {
          text: JSON.stringify({
            id,
            sessionId,
            ok: false,
            state: 'unknown',
            retryable: false,
            error: answer.error ?? `The ${what} result is unknown; check the editor before deciding whether to retry.`,
          }, null, 2),
        },
      }
    }
    if (answer.ok !== true) throw new Error(`ComfyUI rejected the ${what}: ${answer.error ?? 'unknown error'}`)
    return { id, value: answer.value ?? {} }
  }

  /**
   * Build the tool that exports a workflow to a file in the session workspace.
   * @param {string} sessionId - the session whose workflow may be exported.
   * @returns {object} the tool definition.
   */
  function workflowExportTool(sessionId) {
    return {
      name: 'comfyui_workflow_export',
      description: 'Write a ComfyUI UI workflow JSON file: the named saved workflow, or this session\'s workflow when no name is given. Returns the absolute path.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Saved workflow to write; omit for this session\'s workflow.' },
          path: { type: 'string', description: 'Path inside the session workspace; relative paths resolve there and paths outside it are rejected.' },
        },
        additionalProperties: false,
      },
      output: textOutput(),
      /**
       * @param {{ name?: unknown, path?: unknown }} args - the workflow name and output path.
       * @param {{ agent?: { session?: { header?: { cwd?: string } } } }} exec - tool execution context.
       * @returns {Promise<{ text: string }>} the written path and counts.
       */
      async execute(args, exec) {
        const name = args?.name === undefined ? null : loadableWorkflowName(args.name)
        let workflow
        let label
        let nodes
        let links
        if (name === null) {
          const state = sessionStore.get(sessionId)
          if (state === undefined) {
            throw new Error('No ComfyUI workflow has synced in this session. Return to ComfyUI and wait for Connected.')
          }
          workflow = state.workflow
          label = `session-${sessionId.slice(0, 8)}`
          nodes = state.nodes
          links = state.links
        } else {
          workflow = await comfyuiWorkflow(name)
          label = name
          nodes = workflow.nodes.length
          links = workflow.links?.length ?? 0
        }
        const target = workflowFile(args?.path, exec, label)
        const text = `${JSON.stringify(workflow, null, 2)}\n`
        await mkdir(dirname(target), { recursive: true })
        await writeFile(target, text)
        return {
          text: JSON.stringify({
            path: target,
            bytes: Buffer.byteLength(text),
            nodes,
            links,
          }, null, 2),
        }
      },
    }
  }

  /**
   * Build the tool that checks a synced workflow or a ComfyUI file.
   * @param {string} sessionId - the session whose workflow is checked.
   */
  function workflowCheckTool(sessionId) {
    return {
      name: 'comfyui_workflow_check',
      description: 'Check the current or saved workflow for missing node types and model inputs on the configured ComfyUI server. Reports checks that could not be verified.',
      parameters: {
        type: 'object',
        properties: { name: { type: 'string', description: 'Name from comfyui_workflow_list. Omit to check the synced canvas.' } },
        additionalProperties: false,
      },
      output: textOutput(),
      async execute(args, exec) {
        const graph = args?.name === undefined ? sessionStore.get(sessionId) : { workflow: await comfyuiWorkflow(loadableWorkflowName(args.name)) }
        if (graph == null) throw new Error('Sync the editor or choose a saved ComfyUI workflow.')
        const report = await checkDependencies(graph, exec?.signal)
        return { text: JSON.stringify(report, null, 2) }
      },
    }
  }

  function workflowImportTool() {
    return {
      name: 'comfyui_workflow_import',
      description: 'Import a workspace UI workflow JSON into the connected ComfyUI server and check its dependencies.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Path inside the session workspace; relative paths resolve there and paths outside it are rejected.' },
          name: { type: 'string', description: 'Path relative to workflows/ without .json. Defaults to the input filename stem.' },
          overwrite: { type: 'boolean', description: 'Replace an existing file only when explicitly requested. Defaults to false.' },
        },
        required: ['path'],
        additionalProperties: false,
      },
      output: textOutput(),
      /**
       * @param {{ path?: unknown, name?: unknown, overwrite?: boolean }} args - the input file and destination.
       * @param {{ signal?: AbortSignal, agent?: { session?: { header?: { cwd?: string } } } }} exec - tool execution context.
       * @returns {Promise<{ text: string }>} the imported workflow facts.
       */
      async execute(args, exec) {
        const requested = typeof args?.path === 'string' ? args.path.trim() : ''
        if (requested.length === 0) throw new Error('path is required')
        const target = workspaceFile(requested, exec)
        const info = await stat(target).catch(() => null)
        if (info === null || !info.isFile()) throw new Error(`No file at ${target}`)
        if (info.size > MAX_WORKFLOW_BYTES) throw new Error(`Workflow file is larger than 12 MB: ${target}`)
        const text = await readFile(target, 'utf8')
        let workflow
        try {
          workflow = JSON.parse(text)
        } catch {
          throw new Error(`Not JSON: ${target}`)
        }
        if (workflow === null || typeof workflow !== 'object' || Array.isArray(workflow) || !Array.isArray(workflow.nodes)) {
          throw new Error('Expected a ComfyUI UI workflow (an object with a nodes array), not an API prompt.')
        }
        const destination = args?.name ?? (/\.json$/iu.test(target) ? basename(target) : basename(target).replace(/\.[^.]+$/u, ''))
        const { name, replaced } = await saveNamedWorkflow(destination, workflow, args?.overwrite, exec?.signal)
        return {
          text: JSON.stringify({
            imported: name,
            path: target,
            nodes: workflow.nodes.length,
            links: workflow.links?.length ?? 0,
            replaced,
            dependencies: await checkDependencies({ workflow }, exec?.signal),
          }, null, 2),
        }
      },
    }
  }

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
        return { text: JSON.stringify(await library.execute(sessionId, args, exec?.signal ?? AbortSignal.timeout(45_000))) }
      },
    }
  }

  /** @param {string} sessionId - the session whose runs can be retrieved. */
  function outputsTool(sessionId) {
    return {
      name: 'comfyui_outputs',
      description: 'List this session’s recent ComfyUI runs, inspect a run’s output IDs, or retrieve selected files without running it again. mode=attach shows images in the panel. mode=save writes files the column cannot display; do not embed that path as a markdown image.',
      parameters: {
        type: 'object',
        properties: {
          promptId: { type: 'string', minLength: 1, maxLength: 128, description: 'Omit to list up to ten recent runs in this session.' },
          mode: { type: 'string', enum: ['metadata', 'attach', 'save'], description: 'List outputs and their IDs, attach PNG/JPEG/WebP images (default), or save originals to the session workspace.' },
          outputIds: { type: 'array', minItems: 1, maxItems: 4, uniqueItems: true, items: { type: 'string' }, description: 'Exact output IDs from metadata for this prompt. With no IDs, attach and save use the first four saved images as before.' },
          offset: { type: 'integer', minimum: 0, description: 'Start index for the metadata page. Pass nextOffset from the previous result.' },
        },
        additionalProperties: false,
      },
      output: runOutput(),
      async execute(args, exec) {
        const wanted = args?.promptId
        if (wanted === undefined) {
          if (args?.outputIds !== undefined || args?.mode === 'save' || args?.mode === 'attach') throw new Error('Select a promptId first.')
          const runs = (await recentRuns(sessionId)).map(({ promptId, order }) => ({
            promptId, submittedAt: order.createdAt ?? order.at,
          }))
          return { text: JSON.stringify({ runs }, null, 2) }
        }
        const promptId = await requireRun(sessionId, wanted)
        if (promptId === null) throw new Error('This ComfyUI prompt does not belong to this session.')
        const run = await readRun(sessionId, promptId, true)
        const report = { promptId, status: run?.status ?? 'unknown', observation: run?.observation ?? null, outputs: run?.outputs ?? null }
        const selected = args?.outputIds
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
          const selectedReport = { promptId, status: report.status, items: files }
          if (args.mode === 'metadata') return { text: JSON.stringify(selectedReport, null, 2) }
          if (args.mode === 'save') {
            const result = await saveOutputFiles(files, exec)
            return { text: JSON.stringify({ ...selectedReport, saved: result.saved, skippedOutputs: result.skipped }, null, 2) }
          }
          if (files.some(item => outputImageMediaType(item.filename) === undefined)) {
            throw new Error('Attach supports PNG, JPEG, and WebP. Use mode=save for other outputs.')
          }
          const { images, skipped, note } = await attachOutputImages(files, exec)
          return {
            text: JSON.stringify({ ...selectedReport, attached: images.length, skippedImages: skipped, imageNote: note }, null, 2),
            ...(images.length > 0 ? { images } : {}),
          }
        }
        const collected = collectOutputImages(run)
        if (args?.mode === 'metadata' || collected.length === 0) {
          const page = outputPage(run, clampOffset(args?.offset))
          return { text: JSON.stringify({ ...report, ...page }, null, 2) }
        }
        if (args?.mode === 'save') {
          const result = await saveOutputFiles(collected, exec)
          return { text: JSON.stringify({ ...report, saved: result.saved, skippedImages: result.skipped }, null, 2) }
        }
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
        saved.push({ filename: file.filename, path, bytes: result.bytes.byteLength })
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
      const cap = file.kind === 'video' ? MAX_OUTPUT_VIDEO_BYTES : MAX_OUTPUT_IMAGE_BYTES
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

  function targetUrl(requestUrl) {
    const suffix = requestUrl.startsWith(prefix) ? requestUrl.slice(prefix.length) || '/' : '/'
    const queryIndex = suffix.indexOf('?')
    const pathname = queryIndex === -1 ? suffix : suffix.slice(0, queryIndex)
    const search = queryIndex === -1 ? '' : suffix.slice(queryIndex)
    const target = new URL(upstream.href)
    const basePath = target.pathname.replace(/\/+$/, '')
    target.pathname = `${basePath}${pathname.startsWith('/') ? pathname : `/${pathname}`}` || '/'
    target.search = search
    return target
  }

  function rewriteLocation(headers, target) {
    if (typeof headers.location !== 'string') return
    try {
      const location = new URL(headers.location, target)
      if (location.origin === target.origin) headers.location = `${prefix}${location.pathname}${location.search}${location.hash}`
    } catch {
      // A relative or malformed Location is forwarded as-is.
    }
  }

  /**
   * The ComfyUI frontend serves hashed bundles under /assets/ with
   * `Cache-Control: no-store`, which makes every panel open re-download them.
   * Hashed names are safe to cache forever; everything else keeps the upstream
   * policy.
   */
  function allowAssetCaching(headers, target) {
    if (!target.pathname.includes('/assets/')) return
    headers['cache-control'] = 'public, max-age=31536000, immutable'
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
const MAX_OUTPUT_IMAGES = 4

/** Per-image byte cap for an output returned as an attachment. */
const MAX_OUTPUT_IMAGE_BYTES = 20 * 1024 * 1024

/** Cap for one saved video. Image attachments keep the smaller limit. */
const MAX_OUTPUT_VIDEO_BYTES = 100 * 1024 * 1024

/** Saved outputs shown on one page of the run sheet or metadata result. */
const OUTPUT_PAGE_SIZE = 8

/** How long one output image fetch may take. */
const OUTPUT_IMAGE_TIMEOUT_MS = 20000

/** Media types the attachment service accepts from a ComfyUI output. */
const OUTPUT_IMAGE_MEDIA_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp'])

/** Extension fallback when `/view` does not declare a supported content type. */
const OUTPUT_IMAGE_EXTENSIONS = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
])

/**
 * @param {any} history - a settled history entry or run record with its outputs.
 * @yields {{filename: string, subfolder: string}} saved image descriptors in report order.
 */
function* outputImageEntries(history) {
  if (!isObject(history) || !isObject(history.outputs)) return
  for (const output of Object.values(history.outputs)) {
    if (!isObject(output) || !Array.isArray(output.images)) continue
    for (const image of output.images) {
      if (!isObject(image) || image.type !== 'output') continue
      if (typeof image.filename !== 'string' || image.filename.length === 0) continue
      yield {
        filename: image.filename,
        subfolder: typeof image.subfolder === 'string' ? image.subfolder : '',
      }
    }
  }
}

/** @param {any} history - one `/history/{id}` entry or a tracked run. */
export function collectOutputImages(history) {
  const images = []
  for (const image of outputImageEntries(history)) {
    images.push(image)
    if (images.length === MAX_OUTPUT_IMAGES) break
  }
  return images
}

/** @param {unknown} value - a query or tool offset. */
function clampOffset(value) {
  const number = Number(value)
  return Number.isSafeInteger(number) && number >= 0 ? number : 0
}

/**
 * One page of saved images and videos. Temporary previews stay out of this list.
 * @param {any} run - a tracked run with history outputs.
 * @param {number} offset - zero-based start.
 */
function outputPage(run, offset) {
  const items = listRunOutputs(run).filter(item => item.type === 'output')
  const page = items.slice(offset, offset + OUTPUT_PAGE_SIZE).map(({ id, filename, subfolder, kind, mediaType }) => ({
    id, filename, subfolder, kind, mediaType,
  }))
  return { items: page, offset, nextOffset: offset + page.length < items.length ? offset + page.length : null }
}

/**
 * Resolve the media type of a ComfyUI output image.
 * @param {string} filename - the output file name from history.
 * @param {string} [contentType] - the `/view` Content-Type, already stripped of parameters.
 * @returns {string | undefined} the supported media type, or undefined when neither source declares one.
 */
export function outputImageMediaType(filename, contentType) {
  if (typeof contentType === 'string' && OUTPUT_IMAGE_MEDIA_TYPES.has(contentType)) return contentType
  if (typeof filename !== 'string') return undefined
  return OUTPUT_IMAGE_EXTENSIONS.get(extname(filename).toLowerCase())
}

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
const DSH_AUTH_COOKIE = /^dsh-auth(?:-|$)/iu

/**
 * Remove DSH admission cookies from one Cookie header value.
 * @param {string | undefined} value - the raw Cookie header.
 * @returns {string} the header with those cookies removed; empty when none remain.
 */
export function redactCookieHeader(value) {
  if (typeof value !== 'string' || value.length === 0) return ''
  return value.split(';').map(part => part.trim()).filter(part => {
    if (part.length === 0) return false
    const name = part.split('=')[0].trim()
    return !DSH_AUTH_COOKIE.test(name)
  }).join('; ')
}

/**
 * Copy request headers for the upstream, without DSH admission cookies.
 * Authorization is dropped unless `forwardAuthorization` is set, so a DSH
 * bearer is not sent to ComfyUI by default. ComfyUI session cookies still cross.
 * @param {import('node:http').IncomingHttpHeaders} headers - the browser's headers.
 * @param {{ forwardAuthorization?: boolean }} [options]
 * @returns {import('node:http').OutgoingHttpHeaders} headers safe to forward.
 */
function redactUpstreamHeaders(headers, options = {}) {
  /** @type {import('node:http').OutgoingHttpHeaders} */
  const out = { ...headers }
  const cookie = out.cookie
  if (typeof cookie === 'string') {
    const next = redactCookieHeader(cookie)
    if (next.length === 0) delete out.cookie
    else out.cookie = next
  } else if (Array.isArray(cookie)) {
    const next = cookie.map(part => redactCookieHeader(part)).filter(part => part.length > 0)
    if (next.length === 0) delete out.cookie
    else out.cookie = next
  }
  if (options.forwardAuthorization !== true) {
    delete out.authorization
    delete out.Authorization
  }
  // Hop-by-hop: a proxy credential is for the proxy, not for ComfyUI.
  delete out['proxy-authorization']
  delete out['Proxy-Authorization']
  return out
}

/**
 * Copy a WebSocket handshake's raw headers, without DSH admission cookies.
 * Host, Origin, and Referer are dropped here; the caller sets Host itself.
 * Authorization is dropped unless `forwardAuthorization` is set.
 * @param {string[]} rawHeaders - Node's `rawHeaders` pairs.
 * @param {{ forwardAuthorization?: boolean }} [options]
 * @returns {string[]} pairs safe to forward.
 */
export function redactRawHeaderPairs(rawHeaders, options = {}) {
  /** @type {string[]} */
  const pairs = []
  for (let index = 0; index < rawHeaders.length; index += 2) {
    const name = rawHeaders[index]
    const value = rawHeaders[index + 1]
    const lower = name.toLowerCase()
    if (lower === 'host' || lower === 'origin' || lower === 'referer') continue
    if (lower === 'authorization' && options.forwardAuthorization !== true) continue
    if (lower === 'proxy-authorization') continue
    if (lower === 'cookie') {
      const next = redactCookieHeader(value)
      if (next.length === 0) continue
      pairs.push(name, next)
      continue
    }
    pairs.push(name, value)
  }
  return pairs
}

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

function pathOf(requestUrl) {
  const index = requestUrl.indexOf('?')
  return index === -1 ? requestUrl : requestUrl.slice(0, index)
}

function queryOf(requestUrl) {
  const index = requestUrl.indexOf('?')
  return index === -1 ? '' : requestUrl.slice(index + 1)
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

const SEED_CONTROLS = new Set(['fixed', 'randomize', 'increment', 'decrement'])

/**
 * Honour a node's "control after generate" when the Host queues the prompt.
 *
 * The control is a frontend behaviour: the editor rewrites the seed *after*
 * queueing, so the API prompt the panel hands us still carries one fixed seed.
 * Without this, a run driven by `comfyui_run` would quietly reproduce the last
 * image even though the workflow says "randomize".
 *
 * `increment` and `decrement` need one more thing the editor cannot give us:
 * after its own run the frontend advances the widget, so the next value is one
 * past the last seed *used*. The panel is canonical and keeps showing the old
 * number, so `cursor` remembers how far this session has walked past it; a seed
 * the user has edited since (the widget no longer matches what the walk started
 * from) becomes the new base.
 *
 * Returns a fresh prompt (the stored state is shared) plus the seeds used, so
 * the run result stays reproducible. A `cursor` is updated in place: pass a
 * copy when the run may still be rejected.
 */
export function applySeedControls(workflow, prompt, random = Math.random, cursor = null) {
  const nodes = Array.isArray(workflow?.nodes) ? workflow.nodes : []
  const controlOf = new Map()
  for (const node of nodes) {
    if (!isObject(node) || !Array.isArray(node.widgets_values)) continue
    const control = node.widgets_values.find(value => typeof value === 'string' && SEED_CONTROLS.has(value))
    if (control !== undefined) controlOf.set(String(node.id), control)
  }
  if (controlOf.size === 0) return { prompt, seeds: {} }

  const next = {}
  const seeds = {}
  for (const [id, node] of Object.entries(isObject(prompt) ? prompt : {})) {
    const control = controlOf.get(id)
    if (control === undefined || control === 'fixed' || !isObject(node) || !isObject(node.inputs)) {
      next[id] = node
      continue
    }
    const field = ['noise_seed', 'seed'].find(name => Number.isInteger(node.inputs[name]))
    if (field === undefined) {
      next[id] = node
      continue
    }
    const current = node.inputs[field]
    let value
    if (control === 'randomize') value = Math.floor(random() * 2 ** 48)
    else {
      const previous = cursor?.get(id)
      const base = previous !== undefined && previous.from === current ? previous.used : current
      value = control === 'increment' ? base + 1 : Math.max(0, base - 1)
    }
    cursor?.set(id, { from: current, used: value })
    next[id] = { ...node, inputs: { ...node.inputs, [field]: value } }
    seeds[id] = { field, value }
  }
  return { prompt: next, seeds }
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

function filterResponseHeaders(headers) {
  const out = {}
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined) continue
    if (HOP_BY_HOP.has(name.toLowerCase())) continue
    out[name] = value
  }
  return out
}

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
])
