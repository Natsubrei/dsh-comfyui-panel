/**
 * Host smoke test. It exercises the proxy, the workflow/event bridges, the
 * session-scoped tools, persistence, and the process supervisor against mock
 * upstreams. It does not start a browser or a real ComfyUI.
 */
import assert from 'node:assert/strict'
import http from 'node:http'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply, applySeedControls, applyPromptOverrides, collectOutputImages, finiteSetting, outputImageMediaType, redactCookieHeader, redactRawHeaderPairs } from '../index.js'
import { createSupervisor } from '../supervisor.js'
import { stopsOnUnload } from '../service.js'
import { createUserdata } from './userdata.mjs'


/**
 * Ports come as a contiguous block of five so several checkouts can run the
 * suite at once: `DSH_COMFYUI_TEST_PORT=19188 npm test`. The default block is
 * the historical one.
 */
const PORT_BASE = Number(process.env.DSH_COMFYUI_TEST_PORT ?? 18188)
if (!Number.isSafeInteger(PORT_BASE) || PORT_BASE < 1024 || PORT_BASE > 65531) {
  throw new Error(`DSH_COMFYUI_TEST_PORT must leave five free ports (1024-65531), got ${String(process.env.DSH_COMFYUI_TEST_PORT)}`)
}
const UPSTREAM_PORT = PORT_BASE
const PROXY_PORT = PORT_BASE + 1
const SUPERVISOR_PORT = PORT_BASE + 3

const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

/** One Host stand-in: routes, tools, agents, and a shared storage medium. */
function createHost(storage, services = new Map()) {
  const routes = new Map()
  const fetches = new Map()
  const handlers = new Map()
  const agents = new Map()
  const disposers = []
  const host = {
    routes,
    fetches,
    agents,
    services,
    logger: { info() {}, warn() {}, error() {} },
    effect(factory) {
      const dispose = factory()
      if (typeof dispose === 'function') disposers.push(dispose)
      return dispose
    },
    webServer: {
      register(route) { routes.set(route.path, route); return () => {} },
      registerUpgrade(route) { routes.set(`upgrade:${route.path}`, route); return () => {} },
    },
    connection: {
      /** @returns {{ rejection: number } | { peer: typeof owner }} */
      admit() { return { rejection: 401 } },
      fetch: { register(route) { fetches.set(route.path, route); return async () => {} } },
    },
    on(event, handler) {
      const list = handlers.get(event) ?? []
      list.push(handler)
      handlers.set(event, list)
      return () => {}
    },
    get(name) {
      if (name === 'agents') return { get: id => agents.get(id), list: () => [...agents.values()] }
      if (name === 'storageDomain') return storage
      return services.get(name)
    },
    emit(event, payload) {
      for (const handler of handlers.get(event) ?? []) handler(payload)
    },
    dispose() {
      for (const dispose of disposers.reverse()) dispose()
    },
  }
  return host
}

/** A per-agent context stand-in: scoped tool registry + prompt contexts. */
function agentScope(sessionId) {
  const tools = new Map()
  const contexts = []
  const disposers = []
  const ctx = {
    tools: {
      register(tool) {
        if (tools.has(tool.name)) throw new Error(`tool "${tool.name}" is already registered`)
        tools.set(tool.name, tool)
        return () => tools.delete(tool.name)
      },
    },
    systemPrompt: {
      context(entry) {
        contexts.push(entry)
        return () => {
          const index = contexts.indexOf(entry)
          if (index !== -1) contexts.splice(index, 1)
        }
      },
    },
    effect(factory) {
      const dispose = factory()
      if (typeof dispose === 'function') disposers.push(dispose)
      return dispose
    },
  }
  return {
    ctx,
    tools,
    contexts,
    digest: () => contexts.find(entry => entry.name === 'comfyui:workflow')?.text() ?? '',
    dispose() {
      for (const dispose of disposers.reverse()) dispose()
    },
  }
}

function addAgent(host, sessionId) {
  const scope = agentScope(sessionId)
  const agent = { id: sessionId, session: { id: sessionId }, ctx: scope.ctx }
  host.agents.set(sessionId, agent)
  host.emit('agent/created', { agent })
  return scope
}

/** Storage medium shared across Host instances, like the JSON backend file. */
function createStorage(state = { sessions: new Map(), workflows: new Map(), settings: new Map(), desk: new Map(), run_owners: new Map() }) {
  const opened = []
  /** @type {string[]} */
  const puts = []
  return {
    state,
    opened,
    puts,
    async open(spec) {
      opened.push(spec)
      for (const value of state.sessions.values()) spec.tables.sessions.valueSchema.parse(value)
      const tableFor = name => {
        const records = state[name]
        if (records === undefined) throw new Error(`undeclared table ${name}`)
        return {
          get: key => records.get(key),
          entries: () => records.entries(),
          get size() { return records.size },
          async put(key, value) {
            puts.push(name)
            if (name === 'run_owners' && failRunOwnerPuts > 0) {
              failRunOwnerPuts -= 1
              throw new Error('run owner disk write failed')
            }
            records.set(key, value)
          },
          async delete(key) { return records.delete(key) },
        }
      }
      return { table: tableFor, close: async () => {} }
    },
  }
}

const execOf = sessionId => ({
  agent: {
    session: { id: sessionId },
    options: { provider: 'mock-llm', model: 'mock-vision' },
  },
  signal: new AbortController().signal,
})
const parse = value => JSON.parse(value.text)
/** The diagnostics row for one layer, or undefined when the report has no such row. */
const diagnosticRow = (report, layer) => report.diagnostics.find(row => row.layer === layer)

// ── Mock ComfyUI upstream ─────────────────────────────────────────────────

/** Bodies the proxy forwarded to /prompt, newest last. */
const queuedBodies = []
/** Bodies the proxy forwarded to /interrupt, newest last. */
const interruptedBodies = []
/** Bodies the proxy forwarded to a queue delete, newest last. */
const deletedQueueBodies = []
/** Cookie headers the proxy forwarded, newest last. */
const upstreamCookies = []
/** Authorization headers the proxy forwarded, newest last. */
const upstreamAuthorizations = []
/** What the mock reports from /queue; the tracker test scripts a run here. */
const mockQueue = { queue_running: [], queue_pending: [] }
/** When false, a queue delete is acknowledged but the prompt stays queued. */
let removeDeletedPrompts = true
/** Optional hook invoked after a successful /interrupt, before the response ends. */
let afterInterrupt = null
/** What the mock reports from /history/{id}; the tracker test adds the settled run. */
const mockHistory = {
  p1: { status: { status_str: 'success', completed: true, messages: [] }, outputs: {} },
}
/** The prompt id the next /prompt call returns. */
let promptIdToReturn = 'p1'
/** When true, /prompt accepts the body then drops the connection so the Host sees a lost response. */
let dropPromptResponse = false
/** When true with dropPromptResponse, put the dropped prompt on mockQueue for immediate recovery. */
let queueDroppedPrompt = false
/** When > 0, /object_info waits this many ms before responding (once). */
let slowObjectInfoMs = 0
/** Queue number the next /prompt call returns. ComfyUI does not send create_time here. */
let promptNumberToReturn = 1
/** Partial validation errors the upstream includes in an accepted response. */
let promptNodeErrors = {}
/** How many durable run-owner puts should fail before succeeding again. */
let failRunOwnerPuts = 0
/** Prompt ids read from /history, in order. */
const historyReads = []
/** The frontend version the mock /system_stats reports; one test changes it. */
let frontendVersionToReport = '1.61.13'
/** Query parameters the mock received on /view, newest last. */
const viewRequests = []
/** A real 1x1 PNG, so the attachment stand-in receives decodable bytes. */
const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)
const mockUserdata = createUserdata()
const { files: userdataFiles, writes: userdataWrites } = mockUserdata
/** The workflow file seeded at `workflows/a.json`. */
const SEEDED_WORKFLOW = {
  last_node_id: 2,
  last_link_id: 1,
  nodes: [
    { id: 1, type: 'CheckpointLoaderSimple', pos: [0, 0], size: [320, 100], flags: {}, order: 0, mode: 0 },
    { id: 2, type: 'KSampler', pos: [400, 0], size: [320, 250], flags: {}, order: 1, mode: 0 },
  ],
  links: [[1, 1, 0, 2, 0, 'MODEL']],
  groups: [],
  config: {},
  extra: {},
  version: 0.4,
}

userdataFiles.set('workflows/a.json', { body: JSON.stringify(SEEDED_WORKFLOW), modified: 1_700_000_000_000 })
userdataFiles.set('workflows/b.txt', { body: 'not a workflow', modified: 1_700_000_000_001 })

const upstream = http.createServer((req, res) => {
  upstreamCookies.push(req.headers.cookie ?? '')
  upstreamAuthorizations.push(req.headers.authorization ?? '')
  const requestUrl = new URL(req.url, 'http://127.0.0.1')
  if (mockUserdata.handle(req, res, requestUrl)) return
  const requestPath = decodeURIComponent(requestUrl.pathname)
  if (requestPath === '/models' || requestPath.startsWith('/models/')) {
    // folder_paths mixes non-model directories into /models. A custom category stays.
    const modelLists = {
      '/models': ['custom_nodes', 'configs', 'datasets', 'ipadapter', 'checkpoints', 'bad/name'],
      '/models/checkpoints': ['folder/model.safetensors'],
      '/models/ipadapter': ['plus/face.safetensors', 'other.txt'],
    }
    const body = modelLists[requestPath]
    if (body === undefined) {
      res.writeHead(404)
      res.end('{}')
      return
    }
    res.end(JSON.stringify(body))
    return
  }
  if (requestPath === '/upload/image') {
    const chunks = []
    req.on('data', chunk => chunks.push(chunk))
    req.on('end', () => {
      const form = Buffer.concat(chunks).toString()
      assert.match(form, /name="overwrite"\r\n\r\nfalse/)
      assert.match(form, /name="type"\r\n\r\ninput/)
      res.end(JSON.stringify({ name: 'reused (1).png', type: 'input', subfolder: '' }))
    })
    return
  }
  if (req.url === '/system_stats') {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({
      system: {
        comfyui_version: '0.47.0',
        comfy_package_versions: [
          { name: 'comfyui-frontend-package', installed: frontendVersionToReport, required: '1.61.13' },
        ],
      },
    }))
    return
  }
  if (req.url.startsWith('/view')) {
    const url = new URL(req.url, 'http://127.0.0.1')
    viewRequests.push(Object.fromEntries(url.searchParams))
    res.writeHead(200, { 'content-type': 'image/png', 'content-length': PNG_BYTES.length })
    res.end(PNG_BYTES)
    return
  }
  if (req.url === '/prompt' && req.method === 'POST') {
    const chunks = []
    req.on('data', chunk => chunks.push(chunk))
    req.on('end', () => {
      try {
        queuedBodies.push(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        queuedBodies.push(null)
      }
      if (dropPromptResponse) {
        dropPromptResponse = false
        if (queueDroppedPrompt) {
          queueDroppedPrompt = false
          const body = queuedBodies.at(-1)
          const promptId = promptIdToReturn
          if (body && typeof body === 'object') {
            mockQueue.queue_pending = [[1, promptId, body.prompt ?? {}, body.extra_data ?? {}, []]]
          }
        }
        res.destroy()
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ prompt_id: promptIdToReturn, number: promptNumberToReturn, node_errors: promptNodeErrors }))
    })
    return
  }
  if (req.url === '/interrupt' && req.method === 'POST') {
    const chunks = []
    req.on('data', chunk => chunks.push(chunk))
    req.on('end', () => {
      try {
        interruptedBodies.push(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        interruptedBodies.push(null)
      }
      afterInterrupt?.(interruptedBodies.at(-1))
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('{}')
    })
    return
  }
  if (req.url === '/assets/app-abc123.js') {
    res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' })
    res.end('console.log("app")')
    return
  }
  if (requestPath.startsWith('/object_info/')) {
    const type = requestPath.slice('/object_info/'.length)
    const classes = {
      LoadImage: { input: { required: { image: [['one.png', 'two.jpg', '../bad.png', 'three.txt']] } } },
      CheckpointLoaderSimple: {
        python_module: 'nodes',
        input: { required: { ckpt_name: [['model.safetensors'], {}] } },
        input_order: { required: ['ckpt_name'] },
      },
    }
    const info = classes[type]
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(info === undefined ? {} : { [type]: info }))
    return
  }
  if (req.url === '/object_info') {
    const reply = () => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({
      KSampler: {
        category: 'sampling',
        input: {
          required: {
            model: ['MODEL', {}],
            seed: ['INT', { min: 0, max: 0xffffffff }],
            steps: ['INT', { min: 1, max: 10000 }],
            cfg: ['FLOAT', { min: 0, max: 100 }],
            sampler_name: [['euler', 'heun', 'dpmpp_2m'], {}],
          },
        },
        output: ['LATENT'],
        output_name: ['LATENT'],
      },
      CLIPTextEncode: {
        input: { required: { text: ['STRING', { multiline: true }], clip: ['CLIP', {}] } },
      },
    }))
    }
    if (slowObjectInfoMs > 0) {
      const wait = slowObjectInfoMs
      slowObjectInfoMs = 0
      setTimeout(reply, wait)
      return
    }
    reply()
    return
  }
  if (req.url === '/queue' && req.method === 'POST') {
    const chunks = []
    req.on('data', chunk => chunks.push(chunk))
    req.on('end', () => {
      let body = null
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      } catch {
        body = null
      }
      deletedQueueBodies.push(body)
      if (removeDeletedPrompts && Array.isArray(body?.delete)) {
        const ids = new Set(body.delete)
        const keep = entry => !Array.isArray(entry) || !ids.has(entry[1])
        // ComfyUI's queue delete drops a waiting prompt only. A running prompt
        // stays, and the delete does not write history.
        mockQueue.queue_pending = mockQueue.queue_pending.filter(keep)
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('{}')
    })
    return
  }
  if (req.url === '/queue') {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(mockQueue))
    return
  }
  if (req.url.startsWith('/history/')) {
    const promptId = decodeURIComponent(req.url.slice('/history/'.length))
    historyReads.push(promptId)
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(mockHistory[promptId] === undefined ? {} : { [promptId]: mockHistory[promptId] }))
    return
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
  res.end('<!doctype html><title>mock comfy</title><div id="ok">mock</div>')
})

await new Promise(resolve => { upstream.listen(UPSTREAM_PORT, '127.0.0.1', () => { resolve(undefined) }) })

// ── Proxy, bridge, and session tools ──────────────────────────────────────

const storage = createStorage()
storage.state.sessions.set('s-restored', {
  sessionId: 's-restored',
  revision: 7,
  updatedAt: Date.now() - 60000,
  workflow: {
    nodes: [{ id: 1, type: 'KSampler' }, { id: 2, type: 'EmptyLatentImage' }],
    links: [[1, 2, 0, 1, 0, 'LATENT']],
  },
  prompt: { 1: { class_type: 'KSampler', inputs: {} }, 2: { class_type: 'EmptyLatentImage', inputs: {} } },
  semantic: {
    nodes: [
      { id: 1, type: 'KSampler', widgets: { steps: 8 }, inputs: { latent_image: '2:0' } },
      { id: 2, type: 'EmptyLatentImage', widgets: { width: 1024 }, inputs: {} },
    ],
    linkCount: 1,
    selection: [],
  },
})

const host = createHost(storage)
const restoredScope = addAgent(host, 's-restored')
apply(host, { upstream: `http://127.0.0.1:${UPSTREAM_PORT}`, prefix: '/comfyui' })
await delay(50)

// Restored session gets tools and its projection before the panel ever opens.
assert.ok(restoredScope.tools.has('comfyui_graph_read'), 'restored session should get tools')
const restoredRead = parse(await restoredScope.tools.get('comfyui_graph_read').execute({}, execOf('s-restored')))
assert.equal(restoredRead.revision, 7)
assert.equal(restoredRead.nodes.find(node => node.id === 1).widgets.steps, 8)
assert.equal(restoredRead.nodes.find(node => node.id === 1).inputs.latent_image, '2:0')
const restoredStatus = parse(await restoredScope.tools.get('comfyui_status').execute({}, execOf('s-restored')))
assert.equal(restoredStatus.persistence.backend, 'storage')
assert.equal(restoredStatus.service.state, 'external', 'a healthy upstream without a configured checkout is external')
assert.equal(restoredStatus.service.owned, false)
assert.equal(restoredStatus.service.settings, null)
assert.equal(restoredStatus.panelConnected, false)

const owner = { principal: { kind: 'owner' }, signal: new AbortController().signal }
const proxy = host.routes.get('/comfyui')
const upgrade = host.routes.get('upgrade:/comfyui/ws')
assert.equal(proxy.auth, 'required')
assert.equal(upgrade.auth, 'required')
/** @type {typeof owner | undefined} */
let requestPeer
const proxyServer = http.createServer((req, res) => proxy.handler(req, res, requestPeer))
await new Promise(resolve => { proxyServer.listen(PROXY_PORT, '127.0.0.1', () => { resolve(undefined) }) })

const denied = await fetch(`http://127.0.0.1:${PROXY_PORT}/comfyui/`)
assert.equal(denied.status, 401)
host.connection.admit = () => ({ peer: owner })
const legacyPage = await fetch(`http://127.0.0.1:${PROXY_PORT}/comfyui/`)
assert.equal(legacyPage.status, 200)
for (const peer of [{ ...owner, signal: AbortSignal.abort() }, { ...owner, principal: { kind: 'guest' } }]) {
  requestPeer = peer
  assert.equal((await fetch(`http://127.0.0.1:${PROXY_PORT}/comfyui/`)).status, 401)
  let reply = ''
  upgrade.handler({}, { end(value) { reply = value } }, Buffer.alloc(0), peer)
  assert.match(reply, /^HTTP\/1\.1 401/)
}
host.connection.admit = () => ({ rejection: 401 })
requestPeer = owner
const page = await fetch(`http://127.0.0.1:${PROXY_PORT}/comfyui/`)
assert.equal(page.status, 200)
assert.match(await page.text(), /mock comfy/)

const redirect = await fetch(`http://127.0.0.1:${PROXY_PORT}/comfyui`, { redirect: 'manual' })
assert.equal(redirect.status, 308)
assert.equal(redirect.headers.get('location'), '/comfyui/')

const asset = await fetch(`http://127.0.0.1:${PROXY_PORT}/comfyui/assets/app-abc123.js`)
assert.equal(asset.status, 200)
assert.equal(asset.headers.get('cache-control'), 'public, max-age=31536000, immutable')

// DSH admission cookies stay on the DSH origin. ComfyUI's own cookies still cross.
upstreamCookies.length = 0
const forwarded = await fetch(`http://127.0.0.1:${PROXY_PORT}/comfyui/`, {
  headers: { cookie: 'dsh-auth-abc=secret; comfy_session=keep; dsh-auth=also' },
})
assert.equal(forwarded.status, 200)
assert.equal(upstreamCookies.at(-1), 'comfy_session=keep')
upstreamCookies.length = 0
const stripped = await fetch(`http://127.0.0.1:${PROXY_PORT}/comfyui/`, {
  headers: { cookie: 'dsh-auth-abc=secret' },
})
assert.equal(stripped.status, 200)
assert.equal(upstreamCookies.at(-1), '')
assert.equal(redactCookieHeader('dsh-auth-abc=secret; theme=dark'), 'theme=dark')
assert.deepEqual(
  redactRawHeaderPairs(['Cookie', 'dsh-auth-abc=secret', 'Origin', 'http://dsh', 'X-Trace', '1']),
  ['X-Trace', '1'],
)
assert.deepEqual(
  redactRawHeaderPairs(['Authorization', 'Bearer dsh-secret', 'X-Trace', '1']),
  ['X-Trace', '1'],
  'Authorization is stripped by default',
)
assert.deepEqual(
  redactRawHeaderPairs(['Authorization', 'Bearer keep', 'X-Trace', '1'], { forwardAuthorization: true }),
  ['Authorization', 'Bearer keep', 'X-Trace', '1'],
  'forwardAuthorization keeps Authorization',
)
assert.deepEqual(
  redactRawHeaderPairs(['Proxy-Authorization', 'Basic proxy-secret', 'X-Trace', '1'], { forwardAuthorization: true }),
  ['X-Trace', '1'],
  'Proxy-Authorization is never forwarded',
)

upstreamAuthorizations.length = 0
const authStripped = await fetch(`http://127.0.0.1:${PROXY_PORT}/comfyui/`, {
  headers: { authorization: 'Bearer dsh-secret' },
})
assert.equal(authStripped.status, 200)
assert.equal(upstreamAuthorizations.at(-1), '', 'default Host does not forward Authorization')

assert.throws(
  () => apply(createHost(createStorage()), { upstream: `http://127.0.0.1:${UPSTREAM_PORT}`, prefix: '/other' }),
  /prefix is fixed/,
)

const workflow = {
  nodes: [
    { id: 7, type: 'KSampler', title: 'Sampler', pos: [420, 40], size: [315, 262], inputs: [{ name: 'model', link: 1 }], outputs: [{ name: 'LATENT' }] },
    { id: 4, type: 'UNETLoader', title: 'UNETLoader', pos: [0, 40], size: [340, 82], inputs: [], outputs: [{ name: 'MODEL' }] },
  ],
  links: [[1, 4, 0, 7, 0, 'MODEL']],
}
const semantic = {
  nodes: [
    { id: 7, type: 'KSampler', title: 'Sampler', widgets: { steps: 12, cfg: 2.5, sampler_name: 'euler' }, inputs: { model: '4:0' } },
    { id: 4, type: 'UNETLoader', widgets: { unet_name: 'qwen.safetensors' }, inputs: {} },
  ],
  linkCount: 1,
  selection: [7],
}
// A sync that carries no socket id leaves runs invisible in the editor, and
// nothing else in the summary would tell the model so.
const bare = await host.fetches.get('/api/comfyui/state').fetch(new Request(
  'http://127.0.0.1/api/comfyui/state?sessionId=s-bare',
  {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sessionId: 's-bare', revision: 1, workflow, prompt: null, semantic }),
  },
))
assert.equal((await bare.json()).clientIdKnown, false, 'a session with no socket id says so')
const post = await host.fetches.get('/api/comfyui/state').fetch(new Request(
  'http://127.0.0.1/api/comfyui/state?sessionId=s1',
  {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      sessionId: 's1',
      revision: 1,
      workflow,
      prompt: { 7: { class_type: 'KSampler', inputs: {} }, 4: { class_type: 'UNETLoader', inputs: {} } },
      semantic,
      clientId: '0f3c2b1a9d8e7f60',
    }),
  },
))
assert.equal(post.status, 200)
const saved = await post.json()
assert.equal(saved.nodes, 2)
assert.equal(saved.links, 1)
assert.equal(saved.hasPrompt, true)
assert.equal(saved.hasProjection, true)
assert.deepEqual(saved.selection, [7])
assert.equal(saved.clientIdKnown, true, 'a sync that names the editor socket is reported as such')
assert.equal(saved.accepted, true)

// A slower snapshot from a second panel must not get the newer graph's revision as its receipt.
{
  const syncPanel = (pushedAt, workflow) => host.fetches.get('/api/comfyui/state').fetch(new Request(
    'http://127.0.0.1/api/comfyui/state',
    { method: 'POST', body: JSON.stringify({ sessionId: 'state-race', pushedAt, workflow }) },
  ))
  const newer = await (await syncPanel(200, { nodes: [{ id: 1 }], links: [] })).json()
  const older = await (await syncPanel(100, { nodes: [], links: [] })).json()
  assert.equal(newer.accepted, true)
  assert.equal(older.accepted, false)
  assert.equal(older.revision, newer.revision)
  assert.equal(older.nodes, 1)
}

const got = await host.fetches.get('/api/comfyui/state').fetch(
  new Request('http://127.0.0.1/api/comfyui/state?sessionId=s1'),
)
assert.equal(got.status, 200)
assert.equal((await got.json()).revision, 1)

// A forced re-sync of identical content must not invent a new revision.
const resync = await host.fetches.get('/api/comfyui/state').fetch(new Request(
  'http://127.0.0.1/api/comfyui/state?sessionId=s1',
  {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      sessionId: 's1',
      revision: 2,
      workflow,
      prompt: { 7: { class_type: 'KSampler', inputs: {} }, 4: { class_type: 'UNETLoader', inputs: {} } },
      semantic,
    }),
  },
))
assert.equal((await resync.json()).revision, 1)

// Zoom, pan, and window resizes only change `extra.ds`; a scroll must not
// count as an edit or the revision would creep while the user looks around.
const scrolled = await host.fetches.get('/api/comfyui/state').fetch(new Request(
  'http://127.0.0.1/api/comfyui/state?sessionId=s1',
  {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      sessionId: 's1',
      revision: 3,
      workflow: { ...workflow, extra: { ds: { scale: 0.5, offset: [12, 34] } } },
      prompt: { 7: { class_type: 'KSampler', inputs: {} }, 4: { class_type: 'UNETLoader', inputs: {} } },
      semantic,
    }),
  },
))
assert.equal((await scrolled.json()).revision, 1, 'view-only canvas state must not bump the revision')

// The workflow name rides with the sync but is metadata, not graph content:
// renaming a workflow must not look like an edit to the model.
const named = await host.fetches.get('/api/comfyui/state').fetch(new Request(
  'http://127.0.0.1/api/comfyui/state?sessionId=s1',
  {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      sessionId: 's1',
      revision: 4,
      workflow,
      prompt: { 7: { class_type: 'KSampler', inputs: {} }, 4: { class_type: 'UNETLoader', inputs: {} } },
      semantic,
      name: 'portrait',
    }),
  },
))
const namedBody = await named.json()
assert.equal(namedBody.name, 'portrait')
assert.equal(namedBody.revision, 1, 'naming a workflow is not a graph edit')

// The panel sends a name only when the editor's name changed, so a body
// without one means "keep what the session already has" — the case a tool-set
// name depends on.
const quiet = await host.fetches.get('/api/comfyui/state').fetch(new Request(
  'http://127.0.0.1/api/comfyui/state?sessionId=s1',
  {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      sessionId: 's1',
      revision: 5,
      workflow,
      prompt: { 7: { class_type: 'KSampler', inputs: {} }, 4: { class_type: 'UNETLoader', inputs: {} } },
      semantic,
    }),
  },
))
assert.equal((await quiet.json()).name, 'portrait', 'a quiet re-sync keeps the name')

const cleared = await host.fetches.get('/api/comfyui/state').fetch(new Request(
  'http://127.0.0.1/api/comfyui/state?sessionId=s1',
  {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      sessionId: 's1',
      revision: 6,
      workflow,
      prompt: { 7: { class_type: 'KSampler', inputs: {} }, 4: { class_type: 'UNETLoader', inputs: {} } },
      semantic,
      name: null,
    }),
  },
))
assert.equal((await cleared.json()).name, null, 'a null name means the canvas has no name')

// Open tabs are page state beside the the graph: they never bump the revision,
// a malformed entry costs only itself, and a body without the field keeps the
// list the panel last sent.
const tabsBody = JSON.stringify({
  sessionId: 's1',
  revision: 7,
  workflow,
  prompt: { 7: { class_type: 'KSampler', inputs: {} }, 4: { class_type: 'UNETLoader', inputs: {} } },
  semantic,
  tabs: [
    { name: 'deepseek-chan-emoji', path: 'workflows/deepseek-chan-emoji.json', temporary: false, modified: false, active: true },
    { name: 'Unsaved Workflow', path: 'workflows/Unsaved Workflow.json', temporary: true, modified: false, active: false },
    { name: 'broken', path: '' },
    'not-an-object',
  ],
})
const tabsSync = await host.fetches.get('/api/comfyui/state').fetch(new Request(
  'http://127.0.0.1/api/comfyui/state?sessionId=s1',
  { method: 'POST', headers: { 'content-type': 'application/json' }, body: tabsBody },
))
const tabsSynced = await tabsSync.json()
assert.equal(tabsSynced.revision, 1, 'open tabs are not graph content')
assert.deepEqual(tabsSynced.tabs.map(tab => tab.name), ['deepseek-chan-emoji', 'Unsaved Workflow'], 'unusable entries are dropped, not fatal')
assert.equal(tabsSynced.tabs[1].temporary, true)
assert.equal(tabsSynced.tabs[1].active, false)
assert.equal(tabsSynced.tabs[0].active, true)

const tabsQuiet = await host.fetches.get('/api/comfyui/state').fetch(new Request(
  'http://127.0.0.1/api/comfyui/state?sessionId=s1',
  {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      sessionId: 's1',
      revision: 8,
      workflow,
      prompt: { 7: { class_type: 'KSampler', inputs: {} }, 4: { class_type: 'UNETLoader', inputs: {} } },
      semantic,
    }),
  },
))
assert.equal((await tabsQuiet.json()).tabs.length, 2, 'a sync without the field keeps the last tab list')

const rejected = await host.fetches.get('/api/comfyui/state').fetch(new Request(
  'http://127.0.0.1/api/comfyui/state?sessionId=s1',
  {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      sessionId: 's1',
      revision: 7,
      workflow,
      prompt: { 7: { class_type: 'KSampler', inputs: {} }, 4: { class_type: 'UNETLoader', inputs: {} } },
      semantic,
      name: 'x'.repeat(81),
    }),
  },
))
assert.equal(rejected.status, 200, 'a long editor file name does not refuse the graph')
assert.equal((await rejected.json()).name, null, 'and it is not stored as the session label')

const renamed = await host.fetches.get('/api/comfyui/state').fetch(new Request(
  'http://127.0.0.1/api/comfyui/state?sessionId=s1',
  {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      sessionId: 's1',
      revision: 8,
      workflow,
      prompt: { 7: { class_type: 'KSampler', inputs: {} }, 4: { class_type: 'UNETLoader', inputs: {} } },
      semantic,
      name: 'portrait',
    }),
  },
))
assert.equal((await renamed.json()).name, 'portrait')


// A session only sees ComfyUI once its own workflow has synced.
const s1 = addAgent(host, 's1')
const s2 = addAgent(host, 's2')
assert.ok(s1.tools.has('comfyui_edit'))
assert.equal(s2.tools.size, 0, 'a session without a synced workflow must not see ComfyUI tools')
assert.ok(s1.digest().includes('rev 1'), 'digest names the current revision')
assert.ok(s1.digest().includes('"portrait"'), 'digest names the workflow')
assert.ok(s1.digest().includes('selected 7'))
assert.equal(s1.digest().includes('panel'), true)
assert.ok(s1.digest().includes('2 tabs'), 'the digest names the tabs the graph does not show')

const exec = execOf('s1')
const status = parse(await s1.tools.get('comfyui_status').execute({}, exec))
assert.equal(status.connected, true)
assert.equal(status.panelConnected, false)
assert.equal(status.frontend.status, 'verified')
assert.equal(status.frontend.installed, '1.61.13')

// Not connected is the first-use state: the panel row names it and carries the
// next step, while every other layer is still readable.
assert.equal(status.diagnostics.length, 7)
assert.deepEqual(
  status.diagnostics.map(row => row.layer),
  ['upstream', 'frontend', 'panel', 'commandChannel', 'storage', 'supervisor', 'workflow'],
)
assert.equal(diagnosticRow(status, 'upstream').ok, true)
assert.equal(diagnosticRow(status, 'frontend').ok, true)
assert.equal(diagnosticRow(status, 'panel').ok, false)
assert.ok(diagnosticRow(status, 'panel').action, 'a closed panel carries the next step')
assert.equal(diagnosticRow(status, 'commandChannel').ok, false)
assert.equal(diagnosticRow(status, 'storage').ok, true)
assert.equal(diagnosticRow(status, 'supervisor').ok, true)
assert.equal(diagnosticRow(status, 'workflow').ok, true)

// A different frontend than the one this panel was verified against is a
// frontend fault, not an upstream fault.
frontendVersionToReport = '1.60.0'
try {
  const mismatch = parse(await s1.tools.get('comfyui_status').execute({}, exec))
  const frontend = diagnosticRow(mismatch, 'frontend')
  assert.equal(frontend.ok, false)
  assert.match(frontend.detail, /1\.60\.0/)
  assert.match(frontend.action, /1\.61\.13/)
  assert.equal(diagnosticRow(mismatch, 'upstream').ok, true, 'the upstream still answers')
} finally {
  frontendVersionToReport = '1.61.13'
}

const read = parse(await s1.tools.get('comfyui_graph_read').execute({}, exec))
assert.equal(read.projectedFrom, 'panel')
assert.equal(read.linkCount, 1)
assert.deepEqual(read.selection, [7])
const sampler = read.nodes.find(node => node.id === 7)
assert.equal(sampler.title, 'Sampler')
assert.equal(sampler.widgets.steps, 12)
assert.equal(sampler.inputs.model, '4:0')
assert.equal(read.matched, 2)
assert.equal(read.truncated, false)
assert.equal(read.revision, 1)

const filtered = parse(await s1.tools.get('comfyui_graph_read').execute({
  nodeTypes: ['KSampler'],
  includeWidgets: true,
  includeConnections: true,
  fullWidgets: false,
}, exec))
assert.deepEqual(filtered.nodes.map(node => node.id), [7])
assert.equal(filtered.matched, 1)
assert.equal(filtered.nodes[0].widgets.steps, 12)
assert.equal(filtered.nodes[0].inputs.model, '4:0')

const withUpstream = parse(await s1.tools.get('comfyui_graph_read').execute({
  nodeIds: [7],
  upstreamDepth: 1,
}, exec))
assert.deepEqual(withUpstream.nodes.map(node => node.id), [4, 7])

const readRaw = parse(await s1.tools.get('comfyui_graph_read').execute({ full: true }, exec))
assert.equal(readRaw.workflow.nodes.length, 2)
assert.equal(readRaw.revision, 1)
assert.equal('ds' in (readRaw.workflow.extra ?? {}), false, 'view state is stripped from the stored workflow')

// The layout read carries the overlap verdict: boxes that share pixels are the
// one layout fault a `pos` list hides.
const layout = parse(await s1.tools.get('comfyui_graph_read').execute({ layout: true }, exec))
assert.equal(layout.nodes.length, 2)
assert.deepEqual(layout.nodes.find(node => node.id === 4).size, [340, 82])
assert.deepEqual(layout.overlaps, [])
assert.deepEqual(layout.tight, [])
assert.equal('missing' in layout, false)
{
  const sOverlap = addAgent(host, 's-overlap')
  await host.fetches.get('/api/comfyui/state').fetch(new Request(
    'http://127.0.0.1/api/comfyui/state?sessionId=s-overlap',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sessionId: 's-overlap',
        revision: 1,
        workflow: {
          nodes: [
            { id: 1, type: 'A', pos: [0, 0], size: [100, 50] },
            { id: 2, type: 'B', pos: [60, 20], size: [100, 50] },
          ],
          links: [],
        },
        prompt: null,
      }),
    },
  ))
  const overlapping = parse(await sOverlap.tools.get('comfyui_graph_read').execute({ layout: true }, execOf('s-overlap')))
  assert.equal(overlapping.overlaps.length, 1)
  assert.deepEqual([overlapping.overlaps[0].a, overlapping.overlaps[0].b].sort(), [1, 2])
  assert.ok(overlapping.overlaps[0].x > 0 && overlapping.overlaps[0].y > 0)
}

// A semantic payload can still carry live LiteGraph ids as strings. Coercion
// keeps the panel projection; dropping `"9"` would empty it and the store
// would fall back to the raw workflow.
{
  const sessionId = 's-string-semantic'
  const scope = addAgent(host, sessionId)
  const posted = await host.fetches.get('/api/comfyui/state').fetch(new Request(
    `http://127.0.0.1/api/comfyui/state?sessionId=${sessionId}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sessionId,
        revision: 1,
        workflow: {
          nodes: [{ id: 9, type: 'KSampler' }],
          links: [],
        },
        prompt: null,
        semantic: {
          nodes: [{ id: '9', type: 'KSampler', widgets: {}, inputs: {} }],
          linkCount: 0,
          selection: ['9'],
        },
      }),
    },
  ))
  assert.equal(posted.status, 200)
  const stringSemantic = parse(await scope.tools.get('comfyui_graph_read').execute({}, execOf(sessionId)))
  assert.equal(stringSemantic.projectedFrom, 'panel')
  assert.equal(stringSemantic.nodes.length, 1)
  assert.equal(typeof stringSemantic.nodes[0].id, 'number')
  assert.equal(stringSemantic.nodes[0].id, 9)
  assert.equal(stringSemantic.nodes[0].type, 'KSampler')
  assert.deepEqual(stringSemantic.selection, [9])
}

// A non-canonical id drops that node only. The sibling stays, so the store
// keeps the panel projection instead of falling back to the raw workflow.
{
  const sessionId = 's-bad-id'
  const scope = addAgent(host, sessionId)
  const posted = await host.fetches.get('/api/comfyui/state').fetch(new Request(
    `http://127.0.0.1/api/comfyui/state?sessionId=${sessionId}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sessionId,
        revision: 1,
        workflow: {
          nodes: [{ id: 9, type: 'KSampler' }, { id: 3, type: 'VAEDecode' }],
          links: [],
        },
        prompt: null,
        semantic: {
          nodes: [
            { id: '9', type: 'KSampler', widgets: {}, inputs: {} },
            { id: '09', type: 'VAEDecode', widgets: {}, inputs: {} },
          ],
          linkCount: 0,
          selection: ['9', '09'],
        },
      }),
    },
  ))
  assert.equal(posted.status, 200)
  const badId = parse(await scope.tools.get('comfyui_graph_read').execute({}, execOf(sessionId)))
  assert.equal(badId.projectedFrom, 'panel', 'one rejected id must not empty the projection')
  assert.equal(badId.nodes.length, 1)
  assert.equal(badId.nodes[0].id, 9)
  assert.equal(badId.nodes[0].type, 'KSampler')
  assert.deepEqual(badId.selection, [9])
}

// With no panel projection, a raw workflow whose node id is still the string
// `"12"` is read from the workflow and that id comes back as a number.
{
  const sessionId = 's-string-workflow'
  const scope = addAgent(host, sessionId)
  const posted = await host.fetches.get('/api/comfyui/state').fetch(new Request(
    `http://127.0.0.1/api/comfyui/state?sessionId=${sessionId}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sessionId,
        revision: 1,
        workflow: {
          nodes: [{ id: '12', type: 'KSampler' }],
          links: [],
        },
        prompt: null,
        semantic: null,
      }),
    },
  ))
  assert.equal(posted.status, 200)
  const stringWorkflow = parse(await scope.tools.get('comfyui_graph_read').execute({}, execOf(sessionId)))
  assert.equal(stringWorkflow.projectedFrom, 'workflow')
  assert.equal(stringWorkflow.nodes.length, 1)
  assert.equal(typeof stringWorkflow.nodes[0].id, 'number')
  assert.equal(stringWorkflow.nodes[0].id, 12)
  assert.equal(stringWorkflow.nodes[0].type, 'KSampler')
}

const run = parse(await s1.tools.get('comfyui_run').execute({}, exec))
assert.equal(run.prompt_id, 'p1')
// Execution events only reach the client that queued the prompt, so a run the
// model starts has to use the panel's socket or it is invisible in the UI.
assert.equal(queuedBodies.at(-1)?.client_id, '0f3c2b1a9d8e7f60')

// SaveImage writes every extra_pnginfo key into a PNG text chunk, so the run
// carries the UI workflow (not the API prompt) and the output PNG restores the
// graph when dragged back into ComfyUI.
const runBody = queuedBodies.at(-1)
assert.ok(Array.isArray(runBody?.extra_data?.extra_pnginfo?.workflow?.nodes), 'the run carries the UI workflow')
assert.ok(runBody.extra_data.extra_pnginfo.workflow.nodes.length > 0)
assert.equal(runBody.extra_data.dsh_session_id, 's1')
assert.equal(typeof runBody.extra_data.dsh_submission_id, 'string')
assert.ok(runBody.extra_data.dsh_submission_id.length > 0, 'each queued prompt carries a Host submission id')
assert.equal('prompt' in runBody.extra_data.extra_pnginfo, false, 'the API prompt stays out of the PNG metadata')
assert.equal(storage.state.run_owners.get(run.prompt_id)?.sessionId, 's1', 'an accepted run is owned by the session that queued it')

// --- PR7: temporary overrides and expectedRevision on comfyui_run ---
{
  const sessionId = 's-overrides'
  const scope = addAgent(host, sessionId)
  const overrideWorkflow = {
    nodes: [
      { id: 12, type: 'KSampler', widgets_values: [1, 'fixed', 20, 7] },
      { id: 6, type: 'CLIPTextEncode', widgets_values: ['a cat'] },
    ],
    links: [],
  }
  const overridePrompt = {
    12: { class_type: 'KSampler', inputs: { seed: 1, steps: 20, cfg: 7 } },
    6: { class_type: 'CLIPTextEncode', inputs: { text: 'a cat' } },
  }
  assert.equal((await host.fetches.get('/api/comfyui/state').fetch(new Request(
    'http://127.0.0.1/api/comfyui/state',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sessionId,
        revision: 1,
        workflow: overrideWorkflow,
        prompt: overridePrompt,
        clientId: 'override-client',
      }),
    },
  ))).status, 200)
  const graph = parse(await scope.tools.get('comfyui_graph_read').execute({ full: true }, execOf(sessionId)))
  const beforeQueue = queuedBodies.length

  const stale = parse(await scope.tools.get('comfyui_run').execute({
    expectedRevision: graph.revision - 1,
  }, execOf(sessionId)))
  assert.equal(stale.ok, false)
  assert.equal(stale.code, 'WORKFLOW_CHANGED')
  assert.equal(stale.retryable, false)
  assert.equal(queuedBodies.length, beforeQueue, 'a revision mismatch must not POST /prompt')

  const invalid = parse(await scope.tools.get('comfyui_run').execute({
    overrides: { '999': { steps: 1 } },
  }, execOf(sessionId)))
  assert.equal(invalid.ok, false)
  assert.equal(invalid.code, 'INVALID_OVERRIDES')
  assert.equal(queuedBodies.length, beforeQueue)

  const badSchema = parse(await scope.tools.get('comfyui_run').execute({
    overrides: { 12: { steps: 'abc', cfg: -100, seed: 1.5, sampler_name: 'not_a_sampler' } },
  }, execOf(sessionId)))
  assert.equal(badSchema.ok, false)
  assert.equal(badSchema.code, 'INVALID_OVERRIDES')
  assert.ok(badSchema.errors.some(item => item.field === 'steps'))
  assert.ok(badSchema.errors.some(item => item.field === 'cfg'))
  assert.ok(badSchema.errors.some(item => item.field === 'seed'))
  assert.ok(badSchema.errors.some(item => item.field === 'sampler_name'))
  assert.equal(queuedBodies.length, beforeQueue, 'schema-invalid overrides must not POST /prompt')

  promptIdToReturn = 'p-override'
  const overridden = parse(await scope.tools.get('comfyui_run').execute({
    expectedRevision: graph.revision,
    overrides: {
      12: { steps: 25, cfg: 5.5 },
      6: { text: 'A mountain landscape at sunrise' },
    },
  }, execOf(sessionId)))
  assert.equal(overridden.prompt_id, 'p-override')
  assert.ok(Array.isArray(overridden.overrides) && overridden.overrides.length === 3)
  assert.match(overridden.overrideNote ?? '', /PNG/)
  const queued = queuedBodies.at(-1)
  assert.equal(queued.prompt['12'].inputs.steps, 25)
  assert.equal(queued.prompt['12'].inputs.cfg, 5.5)
  assert.equal(queued.prompt['6'].inputs.text, 'A mountain landscape at sunrise')
  assert.deepEqual(queued.extra_data.dsh_overrides?.map(item => `${item.nodeId}.${item.field}`).sort(), ['12.cfg', '12.steps', '6.text'])
  assert.equal(typeof queued.extra_data.dsh_submission_id, 'string')
  assert.ok(queued.extra_data.dsh_submission_id.length > 0)
  assert.ok(Array.isArray(queued.extra_data.extra_pnginfo.workflow.nodes), 'PNG still carries the canvas workflow')
  assert.equal('dsh_overrides' in (queued.extra_data.extra_pnginfo ?? {}), false, 'overrides stay out of PNG chunks')

  const stateAfter = await (await host.fetches.get('/api/comfyui/state').fetch(new Request(
    `http://127.0.0.1/api/comfyui/state?sessionId=${sessionId}&promptId=${overridden.prompt_id}`,
  ))).json()
  assert.ok(Array.isArray(stateAfter.run?.overrides) && stateAfter.run.overrides.length === 3)

  // Omitting overrides keeps the previous behaviour: canvas values go through.
  promptIdToReturn = 'p-override-plain'
  const plain = parse(await scope.tools.get('comfyui_run').execute({}, execOf(sessionId)))
  assert.equal(plain.prompt_id, 'p-override-plain')
  assert.equal(plain.overrides, undefined)
  assert.equal(queuedBodies.at(-1).prompt['12'].inputs.steps, 20)
  promptIdToReturn = 'p1'
}


// --- submission_unknown recovery via comfyui_progress(submissionId) ---
{
  const sessionId = 's-sub-resolve'
  const scope = addAgent(host, sessionId)
  assert.equal((await host.fetches.get('/api/comfyui/state').fetch(new Request(
    'http://127.0.0.1/api/comfyui/state',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sessionId,
        revision: 1,
        workflow: { nodes: [{ id: 1, type: 'EmptyImage' }], links: [] },
        prompt: { 1: { class_type: 'EmptyImage', inputs: { width: 8, height: 8, batch_size: 1, color: 0 } } },
        clientId: 'sub-resolve-client',
      }),
    },
  ))).status, 200)

  promptIdToReturn = 'p-lost-then-found'
  dropPromptResponse = true
  const beforeQueue = queuedBodies.length
  const unknown = parse(await scope.tools.get('comfyui_run').execute({}, execOf(sessionId)))
  assert.equal(unknown.status, 'submission_unknown')
  assert.equal(unknown.retryable, false)
  assert.equal(typeof unknown.submissionId, 'string')
  assert.match(unknown.action ?? '', /submissionId/)
  assert.equal(queuedBodies.length, beforeQueue + 1)
  const lostBody = queuedBodies.at(-1)
  assert.equal(lostBody.extra_data.dsh_submission_id, unknown.submissionId)

  mockQueue.queue_pending = []
  mockQueue.queue_running = []
  const still = parse(await scope.tools.get('comfyui_progress').execute({ submissionId: unknown.submissionId }, execOf(sessionId)))
  assert.equal(still.status, 'submission_unknown')
  assert.equal(still.submissionId, unknown.submissionId)

  mockQueue.queue_pending = [[1, 'p-lost-then-found', {}, {
    dsh_session_id: sessionId,
    dsh_submission_id: unknown.submissionId,
    create_time: Date.now(),
  }, []]]
  const recovered = parse(await scope.tools.get('comfyui_progress').execute({ submissionId: unknown.submissionId }, execOf(sessionId)))
  assert.equal(recovered.status, 'recovered')
  assert.equal(recovered.prompt_id, 'p-lost-then-found')
  assert.equal(recovered.recovered, true)
  assert.equal(recovered.submissionId, unknown.submissionId)
  assert.equal(storage.state.run_owners.get('p-lost-then-found')?.sessionId, sessionId)

  // Same submissionId within TTL returns recovered again without re-claiming.
  mockQueue.queue_pending = []
  const again = parse(await scope.tools.get('comfyui_progress').execute({ submissionId: unknown.submissionId }, execOf(sessionId)))
  assert.equal(again.status, 'recovered')
  assert.equal(again.prompt_id, 'p-lost-then-found')
  assert.equal(again.submissionId, unknown.submissionId)

  promptIdToReturn = 'p-cross-lost'
  dropPromptResponse = true
  const unknown2 = parse(await scope.tools.get('comfyui_run').execute({}, execOf(sessionId)))
  assert.equal(unknown2.status, 'submission_unknown')
  const other = addAgent(host, 's-sub-other')
  assert.equal((await host.fetches.get('/api/comfyui/state').fetch(new Request(
    'http://127.0.0.1/api/comfyui/state',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sessionId: 's-sub-other',
        revision: 1,
        workflow: { nodes: [], links: [] },
        prompt: { 1: { class_type: 'EmptyImage', inputs: { width: 8, height: 8, batch_size: 1, color: 0 } } },
      }),
    },
  ))).status, 200)
  // Syncing registers tools for the new agent.
  host.emit('agent/created', { agent: host.agents.get('s-sub-other') })
  const leaked = parse(await other.tools.get('comfyui_progress').execute({ submissionId: unknown2.submissionId }, execOf('s-sub-other')))
  assert.equal(leaked.status, 'expired')
  assert.equal(leaked.sessionId, 's-sub-other')
  assert.equal('prompt_id' in leaked, false, 'foreign session must not learn the prompt id')

  mockQueue.queue_pending = [[2, 'p-cross-lost', {}, {
    dsh_session_id: sessionId,
    dsh_submission_id: unknown2.submissionId,
  }, []]]
  const ownerRecovered = parse(await scope.tools.get('comfyui_progress').execute({ submissionId: unknown2.submissionId }, execOf(sessionId)))
  assert.equal(ownerRecovered.status, 'recovered')
  assert.equal(ownerRecovered.prompt_id, 'p-cross-lost')

  // Successful runs must not push an unresolved intent out of the pending map.
  promptIdToReturn = 'p-keep-unknown'
  dropPromptResponse = true
  const unknownKeep = parse(await scope.tools.get('comfyui_run').execute({}, execOf(sessionId)))
  assert.equal(unknownKeep.status, 'submission_unknown')
  dropPromptResponse = false
  for (let i = 0; i < 8; i++) {
    promptIdToReturn = `p-success-${i}`
    const ok = parse(await scope.tools.get('comfyui_run').execute({}, execOf(sessionId)))
    assert.equal(ok.prompt_id, `p-success-${i}`)
  }
  mockQueue.queue_pending = [[3, 'p-keep-unknown', {}, {
    dsh_session_id: sessionId,
    dsh_submission_id: unknownKeep.submissionId,
  }, []]]
  const kept = parse(await scope.tools.get('comfyui_progress').execute({ submissionId: unknownKeep.submissionId }, execOf(sessionId)))
  assert.equal(kept.status, 'recovered')
  assert.equal(kept.prompt_id, 'p-keep-unknown')

  // agent/disposed (clear/compaction) must not drop pending intents for this session id.
  promptIdToReturn = 'p-dispose-lost'
  dropPromptResponse = true
  const unknown3 = parse(await scope.tools.get('comfyui_run').execute({}, execOf(sessionId)))
  assert.equal(unknown3.status, 'submission_unknown')
  host.emit('agent/disposed', { agent: host.agents.get(sessionId) })
  // A new agent for the same session id re-registers tools after sync.
  const revived = addAgent(host, sessionId)
  assert.equal((await host.fetches.get('/api/comfyui/state').fetch(new Request(
    'http://127.0.0.1/api/comfyui/state',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sessionId,
        revision: 2,
        workflow: { nodes: [{ id: 1, type: 'EmptyImage' }], links: [] },
        prompt: { 1: { class_type: 'EmptyImage', inputs: { width: 8, height: 8, batch_size: 1, color: 0 } } },
        clientId: 'sub-resolve-revived',
      }),
    },
  ))).status, 200)
  host.emit('agent/created', { agent: host.agents.get(sessionId) })
  mockQueue.queue_pending = [[4, 'p-dispose-lost', {}, {
    dsh_session_id: sessionId,
    dsh_submission_id: unknown3.submissionId,
  }, []]]
  const afterDispose = parse(await revived.tools.get('comfyui_progress').execute({ submissionId: unknown3.submissionId }, execOf(sessionId)))
  assert.equal(afterDispose.status, 'recovered')
  assert.equal(afterDispose.prompt_id, 'p-dispose-lost')

  mockQueue.queue_pending = []
  mockQueue.queue_running = []
  promptIdToReturn = 'p1'
  dropPromptResponse = false
}

// History already says success, but the prompt is still in the running queue, so
// the interrupt is only a request until a later read confirms it.
mockQueue.queue_running = [[1, run.prompt_id, [], {}, []]]
let cancelled
try {
  cancelled = parse(await s1.tools.get('comfyui_cancel').execute({ promptId: run.prompt_id }, exec))
} finally {
  mockQueue.queue_running = []
}
assert.deepEqual(cancelled, { cancelled: false, promptId: run.prompt_id, action: 'interrupt_requested', pending: true })
assert.equal(interruptedBodies.at(-1)?.prompt_id, run.prompt_id)

// A prompt still waiting in the queue is removed, not interrupted: interrupting
// it would stop whatever is running instead. Removal counts only once the
// prompt is gone from both the queue and history.
{
  const before = interruptedBodies.length
  promptIdToReturn = 'p-pending'
  try {
    const queued = parse(await s1.tools.get('comfyui_run').execute({}, exec))
    assert.equal(queued.prompt_id, 'p-pending')
    mockQueue.queue_pending = [[1, 'p-pending', [], {}, []]]
    const deleted = parse(await s1.tools.get('comfyui_cancel').execute({ promptId: 'p-pending' }, exec))
    assert.deepEqual(deleted, { cancelled: true, promptId: 'p-pending', action: 'deleted' })
    assert.deepEqual(deletedQueueBodies.at(-1), { delete: ['p-pending'] })
    assert.equal(interruptedBodies.length, before, 'a queued prompt must not be interrupted')
  } finally {
    promptIdToReturn = 'p1'
    mockQueue.queue_pending = []
  }
}

// A delete the queue does not actually apply cannot be reported as cancelled.
{
  promptIdToReturn = 'p-stuck'
  removeDeletedPrompts = false
  try {
    const queued = parse(await s1.tools.get('comfyui_run').execute({}, exec))
    assert.equal(queued.prompt_id, 'p-stuck')
    mockQueue.queue_pending = [[1, 'p-stuck', [], {}, []]]
    const stuck = parse(await s1.tools.get('comfyui_cancel').execute({ promptId: 'p-stuck' }, exec))
    assert.deepEqual(stuck, { cancelled: false, promptId: 'p-stuck', action: 'delete_unconfirmed' })
  } finally {
    removeDeletedPrompts = true
    promptIdToReturn = 'p1'
    mockQueue.queue_pending = []
  }
}

// A running prompt is interrupted only once history records the interruption.
// Asking again, after that, reports the run as already settled.
{
  const before = interruptedBodies.length
  promptIdToReturn = 'p-running'
  try {
    const queued = parse(await s1.tools.get('comfyui_run').execute({}, exec))
    assert.equal(queued.prompt_id, 'p-running')
    mockQueue.queue_running = [[1, 'p-running', [], {}, []]]
    afterInterrupt = () => {
      mockQueue.queue_running = mockQueue.queue_running.filter(entry => entry[1] !== 'p-running')
      mockHistory['p-running'] = {
        status: { status_str: 'error', messages: [['execution_interrupted', { node_id: '7' }]] },
        outputs: {},
      }
    }
    const interrupted = parse(await s1.tools.get('comfyui_cancel').execute({ promptId: 'p-running' }, exec))
    assert.deepEqual(interrupted, { cancelled: true, promptId: 'p-running', action: 'interrupted' })
    assert.equal(interruptedBodies.length, before + 1)
    assert.equal(interruptedBodies.at(-1)?.prompt_id, 'p-running')
    const again = parse(await s1.tools.get('comfyui_cancel').execute({ promptId: 'p-running' }, exec))
    assert.deepEqual(again, { cancelled: false, promptId: 'p-running', action: 'settled' })
    assert.equal(interruptedBodies.length, before + 1, 'a settled run is not interrupted again')
  } finally {
    afterInterrupt = null
    promptIdToReturn = 'p1'
    mockQueue.queue_running = []
    delete mockHistory['p-running']
  }
}

// Without a prompt id, cancel targets the run this session's panel last
// reported, which is the one the model just queued.
{
  const sCancel = addAgent(host, 's-cancel')
  const synced = await host.fetches.get('/api/comfyui/state').fetch(new Request(
    'http://127.0.0.1/api/comfyui/state?sessionId=s-cancel',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sessionId: 's-cancel',
        revision: 1,
        workflow,
        prompt: { 7: { class_type: 'KSampler', inputs: {} }, 4: { class_type: 'UNETLoader', inputs: {} } },
        semantic,
      }),
    },
  ))
  assert.equal(synced.status, 200)
  promptIdToReturn = 'p-cancel'
  const queued = parse(await sCancel.tools.get('comfyui_run').execute({}, execOf('s-cancel')))
  const evented = await host.fetches.get('/api/comfyui/events').fetch(new Request(
    'http://127.0.0.1/api/comfyui/events',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: 's-cancel', event: { kind: 'execution_start', promptId: queued.prompt_id } }),
    },
  ))
  assert.equal(evented.status, 200)
  const before = interruptedBodies.length
  const defaulted = parse(await sCancel.tools.get('comfyui_cancel').execute({}, execOf('s-cancel')))
  assert.deepEqual(defaulted, { cancelled: false, promptId: queued.prompt_id, action: 'absent' })
  assert.equal(interruptedBodies.length, before, 'a prompt that is not running is not interrupted')
  promptIdToReturn = 'p1'
}

// A session that synced a workflow but never ran anything has no run to
// cancel, and must not fall back to a global interrupt.
{
  const sNoRun = addAgent(host, 's-no-run')
  const synced = await host.fetches.get('/api/comfyui/state').fetch(new Request(
    'http://127.0.0.1/api/comfyui/state?sessionId=s-no-run',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: 's-no-run', revision: 1, workflow, prompt: {}, semantic }),
    },
  ))
  assert.equal(synced.status, 200)
  await assert.rejects(
    sNoRun.tools.get('comfyui_cancel').execute({}, execOf('s-no-run')),
    /No ComfyUI run to cancel/,
  )
}

// POST /prompt carries a process-local number and no create_time. After the
// process restarts, that number goes backwards; the default progress and
// cancel target must follow the new run.
{
  promptIdToReturn = 'p-before-reset'
  promptNumberToReturn = 40
  try {
    const first = parse(await s1.tools.get('comfyui_run').execute({}, exec))
    assert.equal(first.prompt_id, 'p-before-reset')
    promptIdToReturn = 'p-after-reset'
    promptNumberToReturn = 1
    const second = parse(await s1.tools.get('comfyui_run').execute({}, exec))
    assert.equal(second.prompt_id, 'p-after-reset')
    assert.equal('durable' in second, false)
    const progress = parse(await s1.tools.get('comfyui_progress').execute({}, exec))
    assert.equal(progress.run.promptId, 'p-after-reset', 'a restarted queue number does not keep the old run as the default')
    const cancelled = parse(await s1.tools.get('comfyui_cancel').execute({}, exec))
    assert.equal(cancelled.promptId, 'p-after-reset')
    assert.equal(cancelled.action, 'absent')
  } finally {
    promptIdToReturn = 'p1'
    promptNumberToReturn = 1
  }
}

// Deleting a queued prompt ends a waiting comfyui_run immediately, and the
// cancellation is still there after a Host restart because the queue write
// does not create a history entry.
{
  promptIdToReturn = 'p-wait-cancel'
  promptNumberToReturn = 6
  mockQueue.queue_pending = [[6, 'p-wait-cancel', [], {}, []]]
  const started = Date.now()
  const waiting = s1.tools.get('comfyui_run').execute({ wait: true, timeoutMs: 4000 }, exec)
  try {
    const deadline = Date.now() + 2000
    while (storage.state.run_owners.get('p-wait-cancel') === undefined) {
      if (Date.now() > deadline) break
      await delay(20)
    }
    failRunOwnerPuts = 1
    const deleted = parse(await s1.tools.get('comfyui_cancel').execute({ promptId: 'p-wait-cancel' }, exec))
    assert.deepEqual(deleted, { cancelled: true, promptId: 'p-wait-cancel', action: 'deleted', durable: false })
    const finished = parse(await waiting)
    assert.equal(finished.prompt_id, 'p-wait-cancel')
    assert.equal(finished.cancelled, true)
    assert.equal('timedOut' in finished, false)
    assert.equal('history' in finished, false)
    assert.ok(Date.now() - started < 3000, 'a confirmed delete ends the wait before the timeout')
    assert.equal(mockHistory['p-wait-cancel'], undefined, 'queue deletion does not write history')
    assert.equal(storage.state.run_owners.get('p-wait-cancel')?.status, undefined, 'the failed write did not persist the cancellation')
    const progress = parse(await s1.tools.get('comfyui_progress').execute({ promptId: 'p-wait-cancel' }, exec))
    assert.equal(progress.run.status, 'cancelled')
    assert.equal(storage.state.run_owners.get('p-wait-cancel')?.status, 'cancelled', 'the next query retries the cancellation write')
  } finally {
    failRunOwnerPuts = 0
    mockQueue.queue_pending = []
    promptIdToReturn = 'p1'
    promptNumberToReturn = 1
  }
}

{
  const revived = createHost(createStorage(storage.state))
  apply(revived, { upstream: `http://127.0.0.1:${UPSTREAM_PORT}`, prefix: '/comfyui' })
  const revivedScope = addAgent(revived, 's1')
  try {
    await delay(50)
    const posted = await revived.fetches.get('/api/comfyui/state').fetch(new Request(
      'http://127.0.0.1/api/comfyui/state?sessionId=s1',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId: 's1', revision: 1, workflow, prompt: {}, semantic, clientId: '0f3c2b1a9d8e7f60' }),
      },
    ))
    assert.equal(posted.status, 200)
    const progress = parse(await revivedScope.tools.get('comfyui_progress').execute({ promptId: 'p-wait-cancel' }, exec))
    assert.equal(progress.run.status, 'cancelled', 'a restarted Host still treats the deleted queue item as cancelled')
    assert.equal(progress.hostRun.status, 'cancelled')
    const again = parse(await revivedScope.tools.get('comfyui_cancel').execute({ promptId: 'p-wait-cancel' }, exec))
    assert.deepEqual(again, { cancelled: false, promptId: 'p-wait-cancel', action: 'settled' })

    storage.state.run_owners.set('p-stale', { sessionId: 's1' })
    const seen = () => historyReads.filter(id => id === 'p-stale').length
    const before = seen()
    const evented = await revived.fetches.get('/api/comfyui/events').fetch(new Request(
      'http://127.0.0.1/api/comfyui/events',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId: 's1', event: { kind: 'execution_start', promptId: 'p-stale' } }),
      },
    ))
    assert.equal(evented.status, 200)
    const untouched = parse(await revivedScope.tools.get('comfyui_progress').execute({}, exec))
    assert.notEqual(untouched.run?.promptId, 'p-stale')
    await delay(2500)
    assert.equal(seen(), before, 'a persisted owner does not start a background watch from a socket event')
    const inspected = parse(await revivedScope.tools.get('comfyui_progress').execute({ promptId: 'p-stale' }, exec))
    assert.equal(inspected.run.promptId, 'p-stale')
    assert.ok(seen() > before, 'an explicit progress inspects the run')
  } finally {
    revived.dispose()
  }
}

// A durable owner put that fails still returns the queued prompt id. The same
// session's next save retries and then the owner is on disk.
{
  failRunOwnerPuts = 2
  promptIdToReturn = 'p-undurable'
  try {
    const queued = parse(await s1.tools.get('comfyui_run').execute({ wait: true, timeoutMs: 3000 }, exec))
    assert.equal(queued.prompt_id, 'p-undurable')
    assert.equal(queued.queued, true)
    assert.equal(queued.durable, false)
    assert.equal('timedOut' in queued, false)
    assert.equal('cancelled' in queued, false)
    assert.equal(storage.state.run_owners.has('p-undurable'), false, 'the failed put does not land in the domain')
    const progress = parse(await s1.tools.get('comfyui_progress').execute({ promptId: 'p-undurable' }, exec))
    assert.equal(progress.run.promptId, 'p-undurable')
    assert.equal(storage.state.run_owners.get('p-undurable')?.sessionId, 's1', 'the same owner can retry the save')
  } finally {
    failRunOwnerPuts = 0
    promptIdToReturn = 'p1'
  }
}

// Without a reported socket the Host falls back to its own client id.
{
  const s3 = addAgent(host, 's3')
  const posted = await host.fetches.get('/api/comfyui/state').fetch(new Request(
    'http://127.0.0.1/api/comfyui/state?sessionId=s3',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: 's3', revision: 1, workflow, prompt: {}, semantic }),
    },
  ))
  assert.equal(posted.status, 200)
  promptIdToReturn = 'p-s3'
  try {
    await s3.tools.get('comfyui_run').execute({}, execOf('s3'))
    assert.match(queuedBodies.at(-1)?.client_id ?? '', /^dsh-comfyui-/)
  } finally {
    promptIdToReturn = 'p1'
  }
}
// The output-image collector is pure: only `type: 'output'` entries count, the
// order is ComfyUI's, and no run carries more than four images.
const OUTPUT_IMAGES = [
  { filename: 'dsh-run_0001_.png', subfolder: '', type: 'output' },
  { filename: 'dsh-run_0002_.png', subfolder: 'batch', type: 'output' },
  { filename: 'dsh-run_0003_.png', subfolder: '', type: 'temp' },
  { filename: 'dsh-run_0004_.png', subfolder: '', type: 'output' },
  { filename: 'dsh-run_0005_.png', subfolder: '', type: 'output' },
  { filename: 'dsh-run_0006_.png', subfolder: '', type: 'output' },
]
mockHistory.p1.outputs = { 7: { images: OUTPUT_IMAGES } }
assert.deepEqual(
  collectOutputImages(mockHistory.p1).map(image => image.filename),
  ['dsh-run_0001_.png', 'dsh-run_0002_.png', 'dsh-run_0004_.png', 'dsh-run_0005_.png'],
  'only output images count, capped at four in report order',
)
assert.deepEqual(
  collectOutputImages({ outputs: { 1: { images: [{ filename: 'preview.png', subfolder: '', type: 'temp' }] } } }),
  [],
)
assert.equal(outputImageMediaType('frame.PNG', 'application/octet-stream'), 'image/png')
assert.equal(outputImageMediaType('frame', 'image/jpeg'), 'image/jpeg')
assert.equal(outputImageMediaType('frame', 'image/gif'), undefined)

// The fake attachment store decodes nothing, but it is the same save contract
// the Host uses: bytes + declared media type in, a durable ref out. The fake
// model route declares image input; `comfyui_run` must prove that before it
// puts an image block in a result.
const savedImages = []
const fakeAttachments = {
  imageLimits: {
    maxImageBytes: 20 * 1024 * 1024,
    maxImagesPerMessage: 8,
    maxMessageImageBytes: 80 * 1024 * 1024,
    maxImagePixels: 16_777_216,
    maxImageDimension: 16_384,
    mediaTypes: ['image/png', 'image/jpeg', 'image/webp'],
  },
  async saveImage(input) {
    if (input.name === 'broken.png') throw new Error('the bytes do not decode as an image')
    savedImages.push(input)
    return {
      attachmentId: `att-${savedImages.length}`,
      mediaType: input.mediaType,
      bytes: input.data.byteLength,
      width: 1,
      height: 1,
      name: input.name,
    }
  },
}
const fakeLlm = {
  inputModalities: ['text', 'image'],
  async resolveModelInfo() { return { inputModalities: fakeLlm.inputModalities } },
}
host.services.set('attachments', fakeAttachments)
host.services.set('llm', fakeLlm)

const runTool = s1.tools.get('comfyui_run')
const waitedValue = await runTool.execute({ wait: true, timeoutMs: 3000 }, exec)
const waited = JSON.parse(waitedValue.text)
assert.equal(waited.history.status.status_str, 'success')
assert.deepEqual(waited.images, ['dsh-run_0001_.png', 'dsh-run_0002_.png', 'dsh-run_0004_.png', 'dsh-run_0005_.png'])
assert.equal(waited.attachments, 'inline')
assert.equal('imageNote' in waited, false)
assert.equal('skippedImages' in waited, false)
assert.equal(waitedValue.images.length, 4)
assert.deepEqual(
  waitedValue.images.map(value => value.attachment.attachmentId),
  ['att-1', 'att-2', 'att-3', 'att-4'],
)
assert.equal(waitedValue.images[0].attachment.mediaType, 'image/png')
assert.deepEqual(savedImages.map(input => input.name), waited.images)
assert.deepEqual(viewRequests.at(-1), { filename: 'dsh-run_0005_.png', subfolder: '', type: 'output' })
const rendered = runTool.output.render({ wait: true }, waitedValue)
assert.equal(rendered.length, 5)
assert.equal(rendered[0].type, 'text')
assert.match(rendered[0].text, /"attachments": "inline"/)
assert.deepEqual(
  rendered.slice(1).map(block => block.attachment.attachmentId),
  ['att-1', 'att-2', 'att-3', 'att-4'],
)

// No attachment service: the run result survives as text, names its images,
// and says the images did not come inline.
{
  const attachments = host.services.get('attachments')
  host.services.delete('attachments')
  try {
    const degradedValue = await runTool.execute({ wait: true, timeoutMs: 3000 }, exec)
    const degraded = JSON.parse(degradedValue.text)
    assert.equal(degraded.attachments, 'unavailable')
    assert.deepEqual(degraded.images, waited.images)
    assert.match(degraded.imageNote, /no attachment service is mounted/)
    assert.equal('images' in degradedValue, false)
  } finally {
    host.services.set('attachments', attachments)
  }
}

// A text-only model route is the same text fallback: attaching an image block
// there would make the next model request fail instead of losing only the image.
{
  fakeLlm.inputModalities = ['text']
  try {
    const refusedValue = await runTool.execute({ wait: true, timeoutMs: 3000 }, exec)
    const refused = JSON.parse(refusedValue.text)
    assert.equal(refused.attachments, 'unavailable')
    assert.match(refused.imageNote, /does not declare image input/)
    assert.equal('images' in refusedValue, false)
  } finally {
    fakeLlm.inputModalities = ['text', 'image']
  }
}

// One image the attachment store refuses is skipped with its reason; the
// others still arrive.
{
  mockHistory.p1.outputs = {
    7: {
      images: [
        { filename: 'dsh-good_0001_.png', subfolder: '', type: 'output' },
        { filename: 'broken.png', subfolder: '', type: 'output' },
      ],
    },
  }
  try {
    const partialValue = await runTool.execute({ wait: true, timeoutMs: 3000 }, exec)
    const partial = JSON.parse(partialValue.text)
    assert.equal(partial.attachments, 'inline')
    assert.deepEqual(partial.images, ['dsh-good_0001_.png', 'broken.png'])
    assert.equal(partialValue.images.length, 1)
    assert.equal(partial.skippedImages.length, 1)
    assert.equal(partial.skippedImages[0].filename, 'broken.png')
    assert.match(partial.skippedImages[0].reason, /refused it/)
  } finally {
    mockHistory.p1.outputs = { 7: { images: OUTPUT_IMAGES } }
  }
}

const sendEvent = event => host.fetches.get('/api/comfyui/events').fetch(new Request(
  'http://127.0.0.1/api/comfyui/events',
  { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: 's1', event }) },
))
assert.equal((await sendEvent({ kind: 'execution_start', promptId: 'p1' })).status, 200)
assert.equal((await sendEvent({ kind: 'executing', promptId: 'p1', node: '7' })).status, 200)
assert.equal((await sendEvent({ kind: 'progress', promptId: 'p1', node: '7', value: 3, max: 12 })).status, 200)
assert.equal((await sendEvent({ kind: 'not-a-real-event' })).status, 400)

const progress = parse(await s1.tools.get('comfyui_progress').execute({ promptId: 'p1' }, exec))
assert.equal(progress.run.status, 'completed', 'a late execution_start cannot reopen a completed run')
assert.equal(progress.hostRun.status, 'completed')
assert.equal(progress.run.value, null)
assert.equal(progress.queue.pending, 0)
const beforeSettledCancel = interruptedBodies.length
const settled = parse(await s1.tools.get('comfyui_cancel').execute({ promptId: 'p1' }, exec))
assert.deepEqual(settled, { cancelled: false, promptId: 'p1', action: 'settled' })
assert.equal(interruptedBodies.length, beforeSettledCancel, 'a finished run is not interrupted')

// A run that is still in the queue keeps the panel's step counters. The default
// target is this session's latest submission, not a prompt another session owns.
{
  promptIdToReturn = 'p-live'
  mockQueue.queue_running = [[4, 'p-live', {}, { client_id: '0f3c2b1a9d8e7f60', dsh_session_id: 's1' }, []]]
  try {
    const queued = parse(await s1.tools.get('comfyui_run').execute({}, exec))
    assert.equal(queued.prompt_id, 'p-live')
    assert.equal((await sendEvent({ kind: 'progress', promptId: 'p-live', node: '7', value: 3, max: 12 })).status, 200)
    const live = parse(await s1.tools.get('comfyui_progress').execute({}, exec))
    assert.equal(live.run.promptId, 'p-live')
    assert.equal(live.run.status, 'running')
    assert.equal(live.run.value, 3)
    assert.equal(live.run.max, 12)
    assert.equal(live.hasPanelEvents, true)
    assert.equal(live.hostRun.status, 'running')
    assert.equal(live.queue.pending, 0)
  } finally {
    promptIdToReturn = 'p1'
    mockQueue.queue_running = []
  }
}

// A Run-button submission uses ComfyUI's queue timestamp rather than a Tool's
// submission ticket. It becomes the default even if the process reset its number.
{
  promptIdToReturn = 'p-tool-before-panel-reset'
  promptNumberToReturn = 50
  try {
    await s1.tools.get('comfyui_run').execute({}, exec)
    mockQueue.queue_running = [[1, 'p-panel-after-reset', {}, { client_id: '0f3c2b1a9d8e7f60', create_time: Date.now() + 1 }, []]]
    assert.equal((await sendEvent({ kind: 'execution_start', promptId: 'p-panel-after-reset' })).status, 200)
    const progress = parse(await s1.tools.get('comfyui_progress').execute({}, exec))
    assert.equal(progress.run.promptId, 'p-panel-after-reset')
    const before = interruptedBodies.length
    const cancelled = parse(await s1.tools.get('comfyui_cancel').execute({}, exec))
    assert.equal(cancelled.promptId, 'p-panel-after-reset')
    assert.deepEqual(interruptedBodies.slice(before), [{ prompt_id: 'p-panel-after-reset' }])
  } finally {
    mockQueue.queue_running = []
    promptIdToReturn = 'p1'
    promptNumberToReturn = 1
  }
}

// A panel that attached after `execution_start` still has to show the run as
// running rather than leave it "queued" until the success event lands. The
// queue entry's socket is what lets this session claim a prompt it did not submit.
{
  mockQueue.queue_pending = [[8, 'p2', {}, { client_id: '0f3c2b1a9d8e7f60' }, []]]
  try {
    assert.equal((await sendEvent({ kind: 'progress', promptId: 'p2', node: '9', value: 1, max: 4 })).status, 200)
    const joined = parse(await s1.tools.get('comfyui_progress').execute({ promptId: 'p2' }, exec))
    assert.equal(joined.run.status, 'running', 'a progress event proves the run started')
    assert.ok(Number.isFinite(joined.run.startedAt), 'the record counts from the first event it saw')
    assert.equal(joined.hostRun.status, 'queued')
  } finally {
    mockQueue.queue_pending = []
  }
}

{
  const synced = await host.fetches.get('/api/comfyui/state').fetch(new Request(
    'http://127.0.0.1/api/comfyui/state?sessionId=s2',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: 's2', revision: 1, workflow, prompt: {}, semantic }),
    },
  ))
  assert.equal(synced.status, 200)
  const before = interruptedBodies.length
  await assert.rejects(
    s2.tools.get('comfyui_progress').execute({ promptId: 'p1' }, execOf('s2')),
    /does not belong to this session/,
  )
  await assert.rejects(
    s2.tools.get('comfyui_cancel').execute({ promptId: 'p1' }, execOf('s2')),
    /does not belong to this session/,
  )
  await assert.rejects(
    s1.tools.get('comfyui_progress').execute({ promptId: 'p-foreign' }, exec),
    /does not belong to this session/,
  )
  assert.equal(interruptedBodies.length, before, 'another session must not interrupt this session\'s run')
}

// A run the Host queued is tracked without the panel. comfyui_progress drives
// the poller, so the answer is immediate; the second call sees the history and
// the output file even though no panel is mounted to relay execution events.
{
  const hostSession = 's-host-run'
  const synced = await host.fetches.get('/api/comfyui/state').fetch(new Request(
    `http://127.0.0.1/api/comfyui/state?sessionId=${hostSession}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sessionId: hostSession,
        revision: 1,
        workflow,
        prompt: { 7: { class_type: 'KSampler', inputs: {} } },
        semantic,
      }),
    },
  ))
  assert.equal(synced.status, 200)
  const hostScope = addAgent(host, hostSession)
  const readRun = async (sessionId, page = {}) => {
    const response = await host.fetches.get('/api/comfyui/state').fetch(new Request(
      `http://127.0.0.1/api/comfyui/state?${new URLSearchParams({ sessionId, ...page })}`,
    ))
    assert.equal(response.status, 200)
    return (await response.json()).run
  }
  assert.equal(await readRun(hostSession), null, 'the latest run is empty before the first submission')
  promptIdToReturn = 'p-host'
  promptNodeErrors = {
    5: { class_type: 'CheckpointLoaderSimple', dependent_outputs: ['9'], errors: [{ type: 'value_not_in_list' }] },
  }
  mockQueue.queue_running = [[1, 'p-host', [], { dsh_session_id: hostSession }, []]]
  try {
    const queued = parse(await hostScope.tools.get('comfyui_run').execute({}, execOf(hostSession)))
    assert.equal(queued.prompt_id, 'p-host')
    assert.equal(queued.queued, true)
    assert.deepEqual(queued.node_errors, promptNodeErrors, 'an accepted prompt can skip invalid outputs')
    assert.equal((await readRun(hostSession)).status, 'queued')
    const running = parse(await hostScope.tools.get('comfyui_progress').execute({}, execOf(hostSession)))
    assert.equal(running.panelConnected, false)
    assert.equal(running.hostRun.promptId, 'p-host')
    assert.equal(running.hostRun.status, 'running', 'the Host reads the queue when no panel is there')
    assert.equal(running.run.status, 'running', 'the host record is the latest run without panel events')
    assert.equal((await readRun(hostSession)).status, 'running')

    mockQueue.queue_running = []
    mockHistory['p-host'] = {
      status: { status_str: 'success', completed: true, messages: [] },
      outputs: { 7: { images: [
        { filename: 'dsh-run_0001_.png', subfolder: 'run #1', type: 'output' },
        { filename: 'preview.png', subfolder: '', type: 'temp' },
        { filename: 'metadata.txt', subfolder: '', type: 'output' },
      ] } },
    }
    const finished = parse(await hostScope.tools.get('comfyui_progress').execute({}, execOf(hostSession)))
    assert.equal(finished.hostRun.status, 'completed')
    assert.equal(finished.hostRun.outputs[7].images[0].filename, 'dsh-run_0001_.png')
    const historyReadsBefore = historyReads.length
    const completed = await readRun(hostSession)
    assert.equal(completed.promptId, 'p-host')
    assert.equal(completed.status, 'completed')
    assert.equal(completed.observation, 'confirmed')
    assert.equal(completed.startedAt, running.run.startedAt)
    assert.deepEqual(completed.items.map(item => item.filename), ['dsh-run_0001_.png'])
    assert.equal(completed.items[0].kind, 'image')
    assert.equal(completed.nextOffset, null)
    const changed = await readRun(hostSession, { offset: '8', pageFor: 'older' })
    assert.equal(changed.offset, 0, 'a new run starts on its own first page')
    assert.deepEqual(changed.items, completed.items)
    assert.equal(historyReads.length, historyReadsBefore, 'state polling reads the tracker without probing upstream')
    assert.notEqual((await readRun('s1'))?.promptId, 'p-host', 'the route reports only the named session’s run')

    promptIdToReturn = 'p-host-wait'
    mockHistory['p-host-wait'] = mockHistory['p-host']
    const waited = parse(await hostScope.tools.get('comfyui_run').execute({ wait: true }, execOf(hostSession)))
    assert.deepEqual(waited.node_errors, promptNodeErrors, 'waiting retains partial validation errors')

    promptIdToReturn = 'p-host-error'
    mockHistory['p-host-error'] = {
      status: { status_str: 'error', messages: [['execution_error', { node_id: '4:7', exception_message: 'Incompatible image shape' }]] },
      outputs: { 7: { images: [
        ...Array.from({ length: 5 }, (_, i) => ({ filename: `unsupported-${i}.txt`, type: 'output' })),
        ...Array.from({ length: 9 }, (_, i) => ({ filename: `image-${i}.png`, type: 'output' })),
      ] } },
    }
    await hostScope.tools.get('comfyui_run').execute({ wait: true }, execOf(hostSession))
    const failed = await readRun(hostSession)
    assert.equal(failed.status, 'error')
    assert.equal(failed.node, '4:7')
    assert.equal(failed.error, 'Incompatible image shape')
    assert.deepEqual(failed.items.map(item => item.filename), Array.from({ length: 8 }, (_, i) => `image-${i}.png`))
    assert.equal(failed.nextOffset, 8)
    const last = await readRun(hostSession, { offset: '8', pageFor: failed.promptId })
    assert.deepEqual(last.items.map(item => item.filename), ['image-8.png'])
    assert.equal(last.previousOffset, 0)
    assert.equal(last.nextOffset, null)
  } finally {
    promptIdToReturn = 'p1'
    promptNodeErrors = {}
    mockQueue.queue_running = []
    delete mockHistory['p-host-wait']
    delete mockHistory['p-host-error']
  }
}

// A run the panel's Queue button started reaches the Host only as events. The
// event route starts the Host's own watch, so `hostRun` keeps moving to the
// terminal state after the panel is gone.
{
  const panelSession = 's-panel-run'
  const synced = await host.fetches.get('/api/comfyui/state').fetch(new Request(
    `http://127.0.0.1/api/comfyui/state?sessionId=${panelSession}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sessionId: panelSession,
        revision: 1,
        workflow,
        prompt: { 7: { class_type: 'KSampler', inputs: {} } },
        semantic,
        clientId: 'aa11bb22cc33dd44',
      }),
    },
  ))
  assert.equal(synced.status, 200)
  const panelScope = addAgent(host, panelSession)
  mockQueue.queue_pending = [[1, 'p-panel', [], { dsh_session_id: panelSession, client_id: 'aa11bb22cc33dd44' }, []]]
  try {
    const evented = await host.fetches.get('/api/comfyui/events').fetch(new Request(
      'http://127.0.0.1/api/comfyui/events',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          sessionId: panelSession,
          event: { kind: 'execution_start', promptId: 'p-panel' },
        }),
      },
    ))
    assert.equal(evented.status, 200)
    const queued = parse(await panelScope.tools.get('comfyui_progress').execute({ promptId: 'p-panel' }, execOf(panelSession)))
    assert.equal(queued.panelConnected, false)
    assert.equal(queued.hostRun.promptId, 'p-panel')
    assert.equal(queued.hostRun.status, 'queued', 'the Host follows a run the panel started')

    mockQueue.queue_pending = []
    mockQueue.queue_running = [[2, 'p-panel', [], {}, []]]
    const running = parse(await panelScope.tools.get('comfyui_progress').execute({ promptId: 'p-panel' }, execOf(panelSession)))
    assert.equal(running.hostRun.status, 'running', 'the queue moves the record without the panel')

    mockQueue.queue_running = []
    mockHistory['p-panel'] = {
      status: { status_str: 'success', completed: true, messages: [] },
      outputs: { 7: { images: [{ filename: 'panel-run_0001_.png', subfolder: '', type: 'output' }] } },
    }
    const finished = parse(await panelScope.tools.get('comfyui_progress').execute({ promptId: 'p-panel' }, execOf(panelSession)))
    assert.equal(finished.hostRun.status, 'completed')
    assert.equal(finished.hostRun.outputs[7].images[0].filename, 'panel-run_0001_.png')

    // `status` and `execution_cached` carry no live run, even when a prompt id
    // rides along, so they must not start a watch.
    const statused = await host.fetches.get('/api/comfyui/events').fetch(new Request(
      'http://127.0.0.1/api/comfyui/events',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId: panelSession, event: { kind: 'status', promptId: 'p-status-only' } }),
      },
    ))
    assert.equal(statused.status, 200)
    await assert.rejects(
      panelScope.tools.get('comfyui_progress').execute({ promptId: 'p-status-only' }, execOf(panelSession)),
      /does not belong to this session/,
      'a status event names no run to follow',
    )
  } finally {
    delete mockHistory['p-panel']
    mockQueue.queue_pending = []
    mockQueue.queue_running = []
  }
}

const nodeInfo = parse(await s1.tools.get('comfyui_node_info').execute({ type: 'KSampler' }, exec))
assert.ok(nodeInfo.input.required.model)
const searched = parse(await s1.tools.get('comfyui_node_info').execute({ search: 'ksam' }, exec))
assert.ok(searched.matches.includes('KSampler'))

// The edit needs this session's panel; the restored session has none.
await assert.rejects(
  restoredScope.tools.get('comfyui_edit').execute({ operations: [{ op: 'remove_node', id: 1 }] }, execOf('s-restored')),
  /editor is closed/,
)

// Simulate the open panel: keep a long-poll pending, enqueue an edit, answer it.
const pollPromise = host.fetches.get('/api/comfyui/commands/poll').fetch(new Request(
  'http://127.0.0.1/api/comfyui/commands/poll',
  { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: 's1', timeoutMs: 3000 }) },
))
await delay(30)
assert.equal(parse(await s1.tools.get('comfyui_status').execute({}, exec)).panelConnected, true)

// A parked poll is the healthy first-run state: every layer reports ok.
const healthy = parse(await s1.tools.get('comfyui_status').execute({}, exec))
assert.equal(healthy.diagnostics.length, 7)
for (const row of healthy.diagnostics) assert.equal(row.ok, true, `${row.layer} should be ok`)
assert.equal(diagnosticRow(healthy, 'panel').ok, true)
assert.equal(diagnosticRow(healthy, 'commandChannel').ok, true)
assert.match(diagnosticRow(healthy, 'frontend').detail, /verified frontend 1\.61\.13/)
assert.equal(healthy.diagnostics.some(row => row.warn === true), false, 'a fully healthy report has no warnings')
const editPromise = s1.tools.get('comfyui_edit').execute({ operations: [{ op: 'set_widget', id: 7, name: 'steps', value: 6 }] }, exec)
const polled = await (await pollPromise).json()
assert.equal(polled.command.operations[0].op, 'set_widget')
const answered = await host.fetches.get('/api/comfyui/commands/result').fetch(new Request(
  'http://127.0.0.1/api/comfyui/commands/result',
  {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sessionId: 's1', id: polled.command.id, ok: true, value: { applied: 1, nodes: 2, links: 1 } }),
  },
))
assert.equal((await answered.json()).accepted, true)
const edited = parse(await editPromise)
assert.equal(edited.applied, 1)
assert.equal(edited.sessionId, 's1')
assert.equal(edited.ok, true)
assert.equal(edited.failed, null)
assert.equal(edited.revision, null)
assert.equal(edited.syncError, null)
// The panel's end-of-edit counters ride along, so a batch that dropped every
// link shows up in the tool result instead of the next status read.
assert.equal(edited.nodes, 2)
assert.equal(edited.links, 1)

// A rejected batch can still have changed the graph. Keep its receipt in the tool response.
{
  const operations = [
    { op: 'set_widget', id: 7, name: 'steps', value: 6 },
    { op: 'remove_node', id: 99 },
  ]
  const edit = s1.tools.get('comfyui_edit').execute({ operations }, exec)
  const { command } = await (await host.fetches.get('/api/comfyui/commands/poll').fetch(new Request(
    'http://127.0.0.1/api/comfyui/commands/poll',
    { method: 'POST', body: JSON.stringify({ sessionId: 's1', timeoutMs: 3000 }) },
  ))).json()
  const value = {
    applied: 1, nodes: 2, links: 1, operations: [operations[0]],
    failed: { index: 1, op: 'remove_node', error: 'Node 99 not found' }, revision: 42, syncError: null,
  }
  const error = 'Edit at index 1 failed: Node 99 not found'
  const response = await host.fetches.get('/api/comfyui/commands/result').fetch(new Request(
    'http://127.0.0.1/api/comfyui/commands/result',
    { method: 'POST', body: JSON.stringify({ sessionId: 's1', id: command.id, ok: false, value, error }) },
  ))
  assert.equal((await response.json()).accepted, true)
  assert.deepEqual(parse(await edit), {
    id: command.id, sessionId: 's1', ok: false, applied: 1, failed: value.failed,
    nodes: 2, links: 1, revision: 42, syncError: null, error, result: value,
  })
}

// Sync can fail after the canvas moved. The tool keeps that receipt instead of
// throwing the sync away, so the caller can see the canvas may already differ.
{
  const operations = [
    { op: 'set_widget', id: 7, name: 'steps', value: 6 },
    { op: 'remove_node', id: 99 },
  ]
  const edit = s1.tools.get('comfyui_edit').execute({ operations }, exec)
  const { command } = await (await host.fetches.get('/api/comfyui/commands/poll').fetch(new Request(
    'http://127.0.0.1/api/comfyui/commands/poll',
    { method: 'POST', body: JSON.stringify({ sessionId: 's1', timeoutMs: 3000 }) },
  ))).json()
  const syncError = 'The Host did not confirm the updated graph. Check the editor before retrying the edit (HTTP 500)'
  const value = {
    applied: 1, nodes: 2, links: 1, operations: [operations[0]],
    failed: { index: 1, op: 'remove_node', error: 'Node 99 not found' }, revision: null, syncError,
  }
  const error = `Edit at index 1 failed: Node 99 not found. ${syncError}`
  const response = await host.fetches.get('/api/comfyui/commands/result').fetch(new Request(
    'http://127.0.0.1/api/comfyui/commands/result',
    { method: 'POST', body: JSON.stringify({ sessionId: 's1', id: command.id, ok: false, value, error }) },
  ))
  assert.equal((await response.json()).accepted, true)
  assert.deepEqual(parse(await edit), {
    id: command.id, sessionId: 's1', ok: false, applied: 1, failed: value.failed,
    nodes: 2, links: 1, revision: null, syncError, error, result: value,
  })
}

// --- PR2: expectedRevision and edit target stamping ---
{
  const before = parse(await s1.tools.get('comfyui_graph_read').execute({}, exec))
  // Start the poll first so the Host records edit rights before the tool stamps the command.
  const pollPromise = host.fetches.get('/api/comfyui/commands/poll').fetch(new Request(
    'http://127.0.0.1/api/comfyui/commands/poll',
    { method: 'POST', body: JSON.stringify({ sessionId: 's1', timeoutMs: 3000, connectionId: 'panel-pr2' }) },
  ))
  await delay(30)
  assert.equal(parse(await s1.tools.get('comfyui_status').execute({}, exec)).panelConnected, true)
  const edit = s1.tools.get('comfyui_edit').execute({ operations: [{ op: 'set_widget', id: 7, name: 'steps', value: 6 }] }, exec)
  const polled = await (await pollPromise).json()
  assert.equal(typeof polled.command.targetGraphSignature, 'string')
  assert.ok('targetTabId' in polled.command)
  assert.equal(polled.command.targetConnectionId, 'panel-pr2')
  assert.equal(polled.command.atomic, false)
  await host.fetches.get('/api/comfyui/commands/result').fetch(new Request(
    'http://127.0.0.1/api/comfyui/commands/result',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sessionId: 's1',
        connectionId: 'panel-pr2',
        id: polled.command.id,
        ok: true,
        value: { applied: 1, nodes: 2, links: 1, revision: before.revision, state: 'completed' },
      }),
    },
  ))
  const edited = parse(await edit)
  assert.equal(edited.ok, true)
  assert.equal(edited.state, 'completed')

  const stale = parse(await s1.tools.get('comfyui_edit').execute({
    expectedRevision: before.revision - 1,
    operations: [{ op: 'set_widget', id: 7, name: 'steps', value: 9 }],
  }, exec))
  assert.equal(stale.ok, false)
  assert.equal(stale.code, 'WORKFLOW_CHANGED')
  assert.equal(stale.retryable, false)
  assert.equal(stale.expectedRevision, before.revision - 1)
  assert.equal(stale.revision, before.revision)

  const claimPoll = host.fetches.get('/api/comfyui/commands/poll').fetch(new Request(
    'http://127.0.0.1/api/comfyui/commands/poll',
    { method: 'POST', body: JSON.stringify({ sessionId: 's1', timeoutMs: 3000, connectionId: 'panel-pr2' }) },
  ))
  await delay(30)
  const fresh = s1.tools.get('comfyui_edit').execute({
    expectedRevision: before.revision,
    atomic: true,
    operations: [{ op: 'set_widget', id: 7, name: 'steps', value: 9 }],
  }, exec)
  const claimed = await (await claimPoll).json()
  assert.equal(claimed.command.atomic, true)
  await host.fetches.get('/api/comfyui/commands/result').fetch(new Request(
    'http://127.0.0.1/api/comfyui/commands/result',
    {
      method: 'POST',
      body: JSON.stringify({
        sessionId: 's1',
        connectionId: 'panel-pr2',
        id: claimed.command.id,
        ok: false,
        error: 'The active graph changed after it was read.',
        value: { ok: false, code: 'WORKFLOW_CHANGED', message: 'The active graph changed after it was read.', retryable: false },
      }),
    },
  ))
  assert.deepEqual(parse(await fresh), {
    ok: false,
    code: 'WORKFLOW_CHANGED',
    message: 'The active graph changed after it was read.',
    retryable: false,
  })
}

// The status route is GET-only. DSH rejects a GET whose route does not ask
// for a buffered body, so the registration must match the other GET routes.
{
  const route = host.fetches.get('/api/comfyui/commands/status')
  assert.equal(route.requestBody, 'buffered', 'GET status must use a buffered body so DSH can dispatch it')
  const missing = await route.fetch(new Request('http://127.0.0.1/api/comfyui/commands/status'))
  assert.equal(missing.status, 400)
  assert.equal((await missing.json()).error, 'sessionId or id is required')
  const listed = await route.fetch(new Request('http://127.0.0.1/api/comfyui/commands/status?sessionId=s1'))
  assert.equal(listed.status, 200)
  assert.equal((await listed.json()).ok, true)
}

// Both command routes cap the body like the state, event and service bridges
// do. A route without a cap reads whatever a client sends into memory, and the
// poll is the one a panel can hit every few seconds.
{
  const polled = await host.fetches.get('/api/comfyui/commands/poll').fetch(new Request(
    'http://127.0.0.1/api/comfyui/commands/poll',
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: 's1', pad: 'x'.repeat(100_000) }) },
  ))
  assert.equal(polled.status, 413)
  assert.equal((await polled.json()).error, 'command payload is too large')
  const answered = await host.fetches.get('/api/comfyui/commands/result').fetch(new Request(
    'http://127.0.0.1/api/comfyui/commands/result',
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: 's1', id: 'big', pad: 'x'.repeat(1_000_000) }) },
  ))
  assert.equal(answered.status, 413)
  assert.equal((await answered.json()).error, 'command result is too large')
}

// A screenshot takes the same command channel: the panel serializes its canvas,
// the Host keeps the bytes and hands back a path.
{
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
  const pollShot = host.fetches.get('/api/comfyui/commands/poll').fetch(new Request(
    'http://127.0.0.1/api/comfyui/commands/poll',
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: 's1', connectionId: 'panel-pr2', timeoutMs: 3000 }) },
  ))
  await delay(30)
  const shotPromise = s1.tools.get('comfyui_screenshot').execute({}, exec)
  const shotCommand = (await (await pollShot).json()).command
  assert.equal(shotCommand.kind, 'screenshot', 'a screenshot is not an edit: it carries no operations')
  await host.fetches.get('/api/comfyui/commands/result').fetch(new Request(
    'http://127.0.0.1/api/comfyui/commands/result',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sessionId: 's1',
        id: shotCommand.id,
        ok: true,
        value: { dataUrl: `data:image/png;base64,${png.toString('base64')}`, width: 800, height: 600 },
      }),
    },
  ))
  const shot = parse(await shotPromise)
  assert.equal(shot.bytes, png.byteLength)
  assert.equal(shot.width, 800)
  assert.equal(shot.height, 600)
  assert.deepEqual(readFileSync(shot.path), png, 'the written file must be the panel bytes')
  rmSync(shot.path, { force: true })
}

// A panel that answers a screenshot without pixels is an error, not an empty file.
{
  const pollBad = host.fetches.get('/api/comfyui/commands/poll').fetch(new Request(
    'http://127.0.0.1/api/comfyui/commands/poll',
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: 's1', connectionId: 'panel-pr2', timeoutMs: 3000 }) },
  ))
  await delay(30)
  const badPromise = s1.tools.get('comfyui_screenshot').execute({}, exec)
  const badCommand = (await (await pollBad).json()).command
  await host.fetches.get('/api/comfyui/commands/result').fetch(new Request(
    'http://127.0.0.1/api/comfyui/commands/result',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: 's1', id: badCommand.id, ok: true, value: { kind: 'screenshot' } }),
    },
  ))
  await assert.rejects(badPromise, /did not return a PNG/)
}

// Named workflows live in ComfyUI's user directory. Save, import, list, and
// export talk to that directory; only load needs the panel.
{
  const dir = mkdtempSync(join(tmpdir(), 'dsh-comfyui-workflows-'))
  const workflowExec = {
    agent: { session: { id: 's1', header: { cwd: dir } } },
    signal: new AbortController().signal,
  }
  const startPoll = () => host.fetches.get('/api/comfyui/commands/poll').fetch(new Request(
    'http://127.0.0.1/api/comfyui/commands/poll',
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: 's1', connectionId: 'panel-pr2', timeoutMs: 1000 }) },
  ))
  const answerLoad = (command, nodes, links) => host.fetches.get('/api/comfyui/commands/result').fetch(new Request(
    'http://127.0.0.1/api/comfyui/commands/result',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: 's1', id: command.id, ok: true, value: { applied: 1, nodes, links, operations: [{ op: 'load_workflow' }] } }),
    },
  ))
  const saveWorkflow = args => s1.tools.get('comfyui_workflow_save').execute(args, workflowExec)
  const importWorkflow = args => s1.tools.get('comfyui_workflow_import').execute(args, workflowExec)
  try {
    const saved = parse(await saveWorkflow({ name: 'portrait' }))
    assert.equal(saved.saved, 'portrait')
    assert.equal(saved.replaced, false)
    assert.equal(saved.name, 'portrait', 'saving names the session after the file')
    assert.equal(saved.nodes, 2)
    assert.equal(saved.links, 1)
    assert.equal('persistence' in saved, false)
    assert.equal('source' in saved, false)
    const posted = userdataWrites.at(-1)
    assert.equal(posted.file, 'workflows/portrait.json')
    assert.equal(posted.overwrite, 'false')
    assert.equal(posted.status, 200)
    assert.equal(posted.contentType, 'application/json')
    assert.equal(posted.url.split('?')[0], `/userdata/${encodeURIComponent('workflows/portrait.json')}`)
    const stored = JSON.parse(userdataFiles.get('workflows/portrait.json').body)
    assert.deepEqual(stored, workflow)
    assert.equal('prompt' in stored, false, 'userdata keeps the UI graph, not the session API prompt')
    assert.equal('semantic' in stored, false, 'userdata keeps the UI graph, not the session projection')
    assert.equal(storage.state.workflows.size, 0, 'a named workflow is not a DSH slot')

    const beforeRefuse = userdataWrites.length
    await assert.rejects(saveWorkflow({ name: 'portrait' }), /already exists/i)
    const forced = parse(await saveWorkflow({ name: 'portrait', overwrite: true }))
    assert.equal(forced.replaced, true, 'overwrite: true is what replaces the file')
    assert.equal(forced.saved, 'portrait')
    assert.deepEqual(
      userdataWrites.slice(beforeRefuse).map(write => [write.overwrite, write.status]),
      [['false', 409], ['false', 409], ['true', 200]],
    )
    assert.equal(userdataFiles.get('workflows/portrait.json').body, JSON.stringify(workflow))

    const listed = parse(await s1.tools.get('comfyui_workflow_list').execute({}, workflowExec))
    assert.equal(listed.current, 'portrait', 'the list says which file the session is editing')
    assert.equal(listed.count, 2)
    assert.equal(listed.truncated, false)
    assert.equal('persistence' in listed, false)
    assert.equal('warning' in listed, false)
    const portrait = listed.workflows.find(item => item.name === 'portrait')
    assert.ok(portrait, 'the saved file is listed')
    assert.deepEqual(Object.keys(portrait).sort(), ['current', 'modified', 'name', 'size'])
    assert.equal(portrait.current, true)
    assert.equal(portrait.size, Buffer.byteLength(JSON.stringify(workflow)))
    assert.equal(typeof portrait.modified, 'number')
    assert.match(mockUserdata.query, /dir=workflows/u)
    assert.match(mockUserdata.query, /recurse=true/u)
    assert.match(mockUserdata.query, /full_info=true/u)
    const seeded = listed.workflows.find(item => item.name === 'a')
    assert.ok(seeded, 'a .json file already in workflows/ is listed')
    assert.equal(seeded.size, Buffer.byteLength(JSON.stringify(SEEDED_WORKFLOW)))
    assert.equal(seeded.modified, 1_700_000_000_000)
    assert.equal(seeded.current, false)
    assert.equal(listed.workflows.some(item => item.name === 'b' || item.name === 'b.txt'), false, 'only .json files are listed')
    assert.equal(listed.workflows.some(item => 'source' in item), false, 'a file has no slot/comfyui source')

    const exportedPath = join(dir, 'portrait.json')
    const exported = parse(await s1.tools.get('comfyui_workflow_export').execute({ name: 'portrait', path: 'portrait.json' }, workflowExec))
    assert.equal(exported.path, exportedPath)
    assert.equal(exported.nodes, 2)
    assert.equal(exported.links, 1)
    assert.deepEqual(JSON.parse(readFileSync(exportedPath, 'utf8')), workflow)

    const defaultExport = parse(await s1.tools.get('comfyui_workflow_export').execute({}, workflowExec))
    assert.equal(defaultExport.path, join(dir, 'comfyui-session-s1.json'), 'the default export stays in the workspace')

    const pollSeed = startPoll()
    await delay(30)
    const seedPromise = s1.tools.get('comfyui_workflow_load').execute({ name: 'a' }, exec)
    const seedCommand = (await (await pollSeed).json()).command
    assert.equal(seedCommand.kind, 'workflow')
    assert.equal(seedCommand.workflow.nodes.length, 2, 'load reads the file under workflows/')
    assert.equal(seedCommand.workflow.nodes[0].type, 'CheckpointLoaderSimple')
    await answerLoad(seedCommand, 2, 1)
    const seedLoaded = parse(await seedPromise)
    assert.equal(seedLoaded.name, 'a')
    assert.equal(seedLoaded.nodes, 2)
    assert.equal(seedLoaded.links, 1)
    assert.equal('source' in seedLoaded, false)

    const checkedGraph = {
      nodes: [{ id: 1, type: 'CheckpointLoaderSimple', widgets_values: ['missing.safetensors'] }],
      links: [],
    }
    writeFileSync(join(dir, 'checked.json'), JSON.stringify(checkedGraph))
    const checked = parse(await importWorkflow({ path: 'checked.json' }))
    assert.equal(checked.imported, 'checked', 'the name defaults to the file stem')
    assert.equal(checked.nodes, 1)
    assert.equal(checked.links, 0)
    assert.equal(checked.replaced, false)
    assert.equal('persistence' in checked, false)
    assert.equal('source' in checked, false)
    const checkedReport = parse(await s1.tools.get('comfyui_workflow_check').execute({ name: 'checked' }, workflowExec))
    assert.equal(checkedReport.status, 'missing', 'a named check reads the ComfyUI file')
    assert.equal(checkedReport.missingModels[0].value, 'missing.safetensors')
    const checkedExport = join(dir, 'checked-out.json')
    const exportedCheck = parse(await s1.tools.get('comfyui_workflow_export').execute({ name: 'checked', path: 'checked-out.json' }, workflowExec))
    assert.equal(exportedCheck.path, checkedExport)
    assert.deepEqual(JSON.parse(readFileSync(checkedExport, 'utf8')), checkedGraph)

    const importPath = join(dir, 'imported.json')
    writeFileSync(importPath, JSON.stringify({ nodes: [{ id: 9, type: 'KSampler' }], links: [] }))
    const imported = parse(await importWorkflow({ path: 'imported.json' }))
    assert.equal(imported.imported, 'imported')
    assert.equal(imported.nodes, 1)
    assert.equal(imported.links, 0)
    assert.equal(imported.replaced, false)

    writeFileSync(join(dir, 'a.json'), JSON.stringify({ nodes: [{ id: 3, type: 'KSampler' }], links: [] }))
    await assert.rejects(importWorkflow({ path: 'a.json', name: 'a' }), /already exists/i)
    const replacedA = parse(await importWorkflow({ path: 'a.json', name: 'a', overwrite: true }))
    assert.equal(replacedA.imported, 'a')
    assert.equal(replacedA.replaced, true)
    assert.equal(replacedA.nodes, 1)
    assert.equal(JSON.parse(userdataFiles.get('workflows/a.json').body).nodes.length, 1, 'overwrite replaces the one file')
    await assert.rejects(
      s1.tools.get('comfyui_workflow_export').execute({ path: '../escape.json' }, workflowExec),
      /inside the session workspace/,
    )
    await assert.rejects(
      importWorkflow({ path: '../escape.json' }),
      /inside the session workspace/,
    )

    const pollLoad = startPoll()
    await delay(30)
    const loadPromise = s1.tools.get('comfyui_workflow_load').execute({ name: 'imported' }, exec)
    const loadCommand = (await (await pollLoad).json()).command
    assert.equal(loadCommand.kind, 'workflow')
    assert.equal(loadCommand.workflow.nodes.length, 1)
    await answerLoad(loadCommand, 1, 0)
    const loaded = parse(await loadPromise)
    assert.equal(loaded.name, 'imported')
    assert.equal(loaded.nodes, 1)
    assert.equal('source' in loaded, false)
    assert.ok(s1.digest().includes('"imported"'), 'loading names the session after the file')

    const nested = parse(await saveWorkflow({ name: '目录/人像' }))
    assert.equal(nested.saved, '目录/人像')
    assert.equal(nested.name, '目录/人像')
    assert.equal(nested.replaced, false)
    assert.equal(nested.nodes, 2)
    assert.equal(nested.links, 1)
    const nestedPost = userdataWrites.at(-1)
    assert.equal(nestedPost.file, 'workflows/目录/人像.json')
    assert.equal(nestedPost.overwrite, 'false')
    assert.equal(nestedPost.url.split('?')[0], `/userdata/${encodeURIComponent('workflows/目录/人像.json')}`)
    const nestedList = parse(await s1.tools.get('comfyui_workflow_list').execute({}, workflowExec))
    assert.equal(nestedList.current, '目录/人像')
    assert.ok(nestedList.workflows.some(item => item.name === '目录/人像' && item.current === true))
    const pollNested = startPoll()
    await delay(30)
    const nestedPromise = s1.tools.get('comfyui_workflow_load').execute({ name: '目录/人像' }, exec)
    const nestedCommand = (await (await pollNested).json()).command
    assert.equal(nestedCommand.workflow.nodes.length, 2)
    await answerLoad(nestedCommand, 2, 1)
    const nestedLoaded = parse(await nestedPromise)
    assert.equal(nestedLoaded.name, '目录/人像')
    assert.equal('source' in nestedLoaded, false)
    assert.ok(s1.digest().includes('目录/人像'))

    const writesBeforeIllegal = userdataWrites.length
    const filesBeforeIllegal = userdataFiles.size
    /** @type {[string, RegExp][]} */
    const illegal = [
      ['../escape', /\.\./u],
      ['/etc/passwd', /relative/u],
      ['sub\\a', /backslash/u],
      ['%2e%2e/%2e%2e/secret', /percent-encoded/u],
      ['%252e%252e/secret', /percent-encoded/u],
      ['foo/%2E%2E/bar', /percent-encoded/u],
      ['.hidden', /Invalid workflow filename/u],
      ['foo//bar', /empty/u],
    ]
    for (const [name, pattern] of illegal) {
      await assert.rejects(saveWorkflow({ name }), pattern)
    }
    assert.equal(userdataWrites.length, writesBeforeIllegal, 'an illegal name never reaches userdata')
    assert.equal(userdataFiles.size, filesBeforeIllegal)
    await assert.rejects(s1.tools.get('comfyui_workflow_load').execute({ name: '../escape' }, exec), /\.\./u)
    await assert.rejects(s1.tools.get('comfyui_workflow_load').execute({ name: '/etc/passwd' }, exec), /relative/u)
    await assert.rejects(s1.tools.get('comfyui_workflow_load').execute({ name: 'sub\\a' }, exec), /backslash/u)
    await assert.rejects(s1.tools.get('comfyui_workflow_load').execute({ name: '%2e%2e/secret' }, exec), /percent-encoded/u)
    await assert.rejects(
      s1.tools.get('comfyui_workflow_load').execute({ name: 'not-there' }, exec),
      /No ComfyUI workflow named "not-there"/u,
    )
    assert.equal(userdataFiles.has('secret.json'), false, 'a double-encoded .. is not a file outside workflows/')

    // ComfyUI being unreadable is a warning and an empty list. Nothing is kept beside it.
    mockUserdata.fail = true
    try {
      const warned = parse(await s1.tools.get('comfyui_workflow_list').execute({}, workflowExec))
      assert.match(warned.warning, /Could not list ComfyUI workflows/u)
      assert.deepEqual(warned.workflows, [])
      assert.equal(warned.count, 0)
      assert.equal(warned.truncated, false)
    } finally {
      mockUserdata.fail = false
    }
    assert.equal(storage.state.workflows.size, 0)

    // A page with the previous client falls back to "edit with no operations"
    // and answers success; the tool must not accept that as a load.
    const pollOld = startPoll()
    await delay(30)
    const oldPromise = s1.tools.get('comfyui_workflow_load').execute({ name: 'imported' }, exec)
    const oldCommand = (await (await pollOld).json()).command
    await host.fetches.get('/api/comfyui/commands/result').fetch(new Request(
      'http://127.0.0.1/api/comfyui/commands/result',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId: 's1', id: oldCommand.id, ok: true, value: { applied: 0, nodes: 1, links: 0 } }),
      },
    ))
    await assert.rejects(oldPromise, /did not confirm/)

    // Switching and closing use the same channel as a load. The tool reports
    // what the panel answered, and a panel that refuses comes back as an error
    // instead of a success the model would believe.
    const pollSwitch = startPoll()
    await delay(30)
    const switchPromise = s1.tools.get('comfyui_workflow_switch').execute({ name: 'portrait' }, exec)
    const switchCommand = (await (await pollSwitch).json()).command
    assert.equal(switchCommand.kind, 'switch-tab')
    assert.equal(switchCommand.name, 'portrait')
    await host.fetches.get('/api/comfyui/commands/result').fetch(new Request(
      'http://127.0.0.1/api/comfyui/commands/result',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId: 's1', id: switchCommand.id, ok: true, value: { switched: 'portrait', path: 'workflows/portrait.json', nodes: 2, links: 1 } }),
      },
    ))
    const switched = parse(await switchPromise)
    assert.equal(switched.name, 'portrait')
    assert.equal(switched.nodes, 2)

    const pollNoTab = startPoll()
    await delay(30)
    const noTabPromise = s1.tools.get('comfyui_workflow_switch').execute({ name: 'nope' }, exec)
    const noTabCommand = (await (await pollNoTab).json()).command
    await host.fetches.get('/api/comfyui/commands/result').fetch(new Request(
      'http://127.0.0.1/api/comfyui/commands/result',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId: 's1', id: noTabCommand.id, ok: false, error: 'No open tab is named "nope"' }),
      },
    ))
    await assert.rejects(noTabPromise, /No open tab is named/)

    // Closing is destructive, so consent is checked before anything is queued.
    await assert.rejects(
      s1.tools.get('comfyui_workflow_close').execute({ name: 'portrait' }, exec),
      /needs confirm: true/,
    )
    const pollClose = startPoll()
    await delay(30)
    const closePromise = s1.tools.get('comfyui_workflow_close').execute({ name: 'portrait', confirm: true }, exec)
    const closeCommand = (await (await pollClose).json()).command
    assert.equal(closeCommand.kind, 'close-tab')
    assert.equal(closeCommand.name, 'portrait')
    await host.fetches.get('/api/comfyui/commands/result').fetch(new Request(
      'http://127.0.0.1/api/comfyui/commands/result',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId: 's1', id: closeCommand.id, ok: true, value: { status: 'closed', name: 'portrait', path: 'workflows/portrait.json', remaining: ['imported'] } }),
      },
    ))
    const closed = parse(await closePromise)
    assert.equal(closed.status, 'closed')
    assert.deepEqual(closed.remaining, ['imported'])

    // The save question can still be open when the command answers: that is a
    // result the model can report, not a failure it should retry.
    const pollAsk = startPoll()
    await delay(30)
    const askPromise = s1.tools.get('comfyui_workflow_close').execute({ name: 'portrait', confirm: true }, exec)
    const askCommand = (await (await pollAsk).json()).command
    await host.fetches.get('/api/comfyui/commands/result').fetch(new Request(
      'http://127.0.0.1/api/comfyui/commands/result',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId: 's1', id: askCommand.id, ok: true, value: { status: 'awaiting-confirmation', name: 'portrait', path: 'workflows/portrait.json' } }),
      },
    ))
    const asked = parse(await askPromise)
    assert.equal(asked.status, 'awaiting-confirmation')
    assert.match(asked.note, /save/)

    // Two tabs can share a label, so a path addresses one exactly; a command
    // with neither is refused before anything is queued.
    const pollPath = startPoll()
    await delay(30)
    const pathPromise = s1.tools.get('comfyui_workflow_switch').execute({ path: 'workflows/portrait.json' }, exec)
    const pathCommand = (await (await pollPath).json()).command
    assert.equal(pathCommand.kind, 'switch-tab')
    assert.equal(pathCommand.name, null)
    assert.equal(pathCommand.path, 'workflows/portrait.json')
    await host.fetches.get('/api/comfyui/commands/result').fetch(new Request(
      'http://127.0.0.1/api/comfyui/commands/result',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId: 's1', id: pathCommand.id, ok: true, value: { switched: 'portrait', path: 'workflows/portrait.json', nodes: 2, links: 1 } }),
      },
    ))
    assert.equal(parse(await pathPromise).path, 'workflows/portrait.json')
    await assert.rejects(
      s1.tools.get('comfyui_workflow_switch').execute({}, exec),
      /name or path is required/,
    )
    await assert.rejects(
      s1.tools.get('comfyui_workflow_switch').execute({ path: '../escape.json' }, exec),
      /path segments|control characters/,
    )

    // A command the panel claimed but never confirmed is unknown, not a
    // rejection: the tool says so and marks it not retryable, so the model
    // checks the editor instead of loading or switching again.
    const claimThenCancel = async (tool, args) => {
      const controller = new AbortController()
      const poll = startPoll()
      await delay(30)
      const pending = s1.tools.get(tool).execute(args, { ...exec, signal: controller.signal })
      const command = (await (await poll).json()).command
      assert.ok(command?.id, tool + ' hands its command to the panel')
      controller.abort()
      return { command, result: parse(await pending) }
    }
    {
      const { command, result } = await claimThenCancel('comfyui_workflow_load', { name: 'imported' })
      assert.equal(command.kind, 'workflow')
      assert.equal(result.state, 'unknown', 'a claimed load that is never confirmed is unknown')
      assert.equal(result.retryable, false)
      assert.equal(result.ok, false)
      assert.equal(result.id, command.id)
      assert.match(result.error, /unknown/)
      assert.doesNotMatch(result.error, /rejected/)
    }
    {
      const { result } = await claimThenCancel('comfyui_workflow_switch', { name: 'portrait' })
      assert.equal(result.state, 'unknown', 'a claimed tab switch that is never confirmed is unknown')
      assert.equal(result.retryable, false)
      assert.doesNotMatch(result.error, /rejected/)
    }
    {
      const { result } = await claimThenCancel('comfyui_workflow_close', { name: 'portrait', confirm: true })
      assert.equal(result.state, 'unknown', 'a claimed tab close that is never confirmed is unknown')
      assert.equal(result.retryable, false)
      assert.doesNotMatch(result.error, /rejected/)
    }
    // A panel that answers and refuses is still a rejection.
    {
      const poll = startPoll()
      await delay(30)
      const refused = s1.tools.get('comfyui_workflow_load').execute({ name: 'imported' }, exec)
      const command = (await (await poll).json()).command
      await host.fetches.get('/api/comfyui/commands/result').fetch(new Request(
        'http://127.0.0.1/api/comfyui/commands/result',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId: 's1', id: command.id, ok: false, error: 'The editor refused the file' }),
        },
      ))
      await assert.rejects(refused, /ComfyUI rejected the workflow load: The editor refused the file/)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// A disposed agent must not leave its panel waiting: DSH fires this event on
// clear and compaction too, and the same session id comes back with a fresh
// agent. The queued edit and the tool call end together, or a later poll would
// hand the old edit to an editor the model no longer believes it touched.
{
  const quiet = await host.fetches.get('/api/comfyui/commands/poll').fetch(new Request(
    'http://127.0.0.1/api/comfyui/commands/poll',
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: 's1', connectionId: 'panel-pr2', timeoutMs: 1000 }) },
  ))
  assert.equal((await quiet.json()).command, null)
  // `panelConnected` still holds for its 15 s window, so this edit is queued
  // with no waiter to take it.
  const abandoned = s1.tools.get('comfyui_edit').execute({ operations: [{ op: 'remove_node', id: 7 }] }, exec)
  await delay(50)
  assert.equal(parse(await s1.tools.get('comfyui_status').execute({}, exec)).panelConnected, true)
  host.emit('agent/disposed', { agent: host.agents.get('s1') })
  await assert.rejects(abandoned, /session closed/)
  const after = parse(await s1.tools.get('comfyui_status').execute({}, exec))
  assert.equal(after.panelConnected, false, 'a disposed session has no panel')
  assert.equal(after.progress.run, null, 'its run record went with it')
  await assert.rejects(
    s1.tools.get('comfyui_edit').execute({ operations: [{ op: 'remove_node', id: 7 }] }, exec),
    /editor is closed/,
  )
  const revived = await host.fetches.get('/api/comfyui/commands/poll').fetch(new Request(
    'http://127.0.0.1/api/comfyui/commands/poll',
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: 's1', connectionId: 'panel-pr2', timeoutMs: 1000 }) },
  ))
  assert.equal((await revived.json()).command, null, 'the abandoned edit must not reach the next agent')
}

// An older panel (or a record persisted before projections) still reads:
// widgets are positional, but links resolve to their source.
const legacyPost = await host.fetches.get('/api/comfyui/state').fetch(new Request(
  'http://127.0.0.1/api/comfyui/state?sessionId=s-legacy',
  {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      sessionId: 's-legacy',
      revision: 1,
      workflow: {
        nodes: [
          { id: 1, type: 'KSampler', inputs: [{ name: 'latent_image', link: 5 }], widgets_values: [0, 'randomize', 8] },
          { id: 2, type: 'EmptyLatentImage', inputs: [], widgets_values: [1024, 1024, 1] },
        ],
        links: [[5, 2, 0, 1, 0, 'LATENT']],
      },
      prompt: null,
    }),
  },
))
assert.equal(legacyPost.status, 200)
const legacy = addAgent(host, 's-legacy')
const legacyRead = parse(await legacy.tools.get('comfyui_graph_read').execute({}, execOf('s-legacy')))
assert.equal(legacyRead.projectedFrom, 'workflow')
assert.equal(legacyRead.nodes.find(node => node.id === 1).inputs.latent_image, '2:0')
assert.ok(Array.isArray(legacyRead.nodes.find(node => node.id === 1).widgetsValues))
assert.equal(legacyRead.apiPrompt.available, false)

// A real edit still moves the revision forward, and view state around it
// does not change that.
const postChange = body => host.fetches.get('/api/comfyui/state').fetch(new Request(
  'http://127.0.0.1/api/comfyui/state?sessionId=s-change',
  { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
))
const changeBody = semanticNow => ({
  sessionId: 's-change',
  revision: 1,
  workflow: { ...workflow, extra: { ds: { scale: 1, offset: [0, 0] } } },
  prompt: { 7: { class_type: 'KSampler', inputs: {} }, 4: { class_type: 'UNETLoader', inputs: {} } },
  semantic: semanticNow,
})
assert.equal((await (await postChange(changeBody(semantic))).json()).revision, 1)
const editedSemantic = {
  ...semantic,
  nodes: semantic.nodes.map(node => node.id === 7
    ? { ...node, widgets: { ...node.widgets, steps: 20 } }
    : node),
}
assert.equal((await (await postChange({ ...changeBody(editedSemantic), revision: 2 })).json()).revision, 2)

// ── Persistence ───────────────────────────────────────────────────────────

await delay(2000)
const persisted = storage.state.sessions.get('s1')
assert.ok(persisted, 'the synced workflow should be persisted')
assert.equal(persisted.semantic.nodes.find(node => node.id === 7).widgets.steps, 12)
assert.equal(persisted.prompt[7].class_type, 'KSampler')
assert.throws(
  () => storage.opened[0].tables.sessions.valueSchema.parse({ ...persisted, revision: -1 }),
  /revision/,
)

// ── Panel-managed service settings ────────────────────────────────────────

const deskPrompts = []
const deskRenames = []
let deskCreated = 0
let deskHasMore = false
/** @type {(sessionId: string) => void | Promise<void>} */
let beforeDeskResume = () => {}
host.services.set('sessionController', {
  async create() {
    deskCreated += 1
    return { sessionId: deskCreated === 1 ? 'desk-session' : `desk-session-${deskCreated}` }
  },
  async resolveAgent(sessionId) {
    await beforeDeskResume(sessionId)
    return { agent: { id: sessionId } }
  },
  async rename(request) {
    deskRenames.push(request)
    return { title: request.title, seq: 1 }
  },
  async events() {
    return {
      hasMore: deskHasMore,
      records: [{
        type: 'event',
        event: {
          type: 'assistant/message',
          seq: 9,
          data: {
            message: {
              role: 'assistant',
              source: { kind: 'model' },
              content: [{ type: 'text', text: 'Steps are 20.' }],
            },
          },
        },
      }],
    }
  },
  async prompt(request) {
    deskPrompts.push(request)
    return { accepted: true }
  },
})

const readDesk = () => host.fetches.get('/api/comfyui/desk').fetch(new Request('http://127.0.0.1/api/comfyui/desk'))
const currentDesk = () => host.fetches.get('/api/comfyui/desk').fetch(new Request('http://127.0.0.1/api/comfyui/desk?current=1'))
const readDeskTranscript = () => host.fetches.get('/api/comfyui/desk/transcript').fetch(new Request('http://127.0.0.1/api/comfyui/desk/transcript'))
const newDesk = () => host.fetches.get('/api/comfyui/desk').fetch(new Request('http://127.0.0.1/api/comfyui/desk', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ action: 'new' }),
}))

assert.deepEqual(await (await currentDesk()).json(), { ok: true, sessionId: null, current: true })
assert.equal(deskCreated, 0, 'reading the current binding does not create a desk')

// Concurrent first opens, including the transcript route, share one session.
const firstDeskReads = await Promise.all([readDesk(), readDesk(), readDeskTranscript()])
assert.equal(deskCreated, 1)
for (const response of firstDeskReads) {
  assert.equal(response.status, 200)
  assert.equal((await response.json()).sessionId, 'desk-session')
}
const deskEmpty = await host.fetches.get('/api/comfyui/desk/chat').fetch(new Request('http://127.0.0.1/api/comfyui/desk/chat', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ message: '   ' }),
}))
assert.equal(deskEmpty.status, 400)
const deskSent = await host.fetches.get('/api/comfyui/desk/chat').fetch(new Request('http://127.0.0.1/api/comfyui/desk/chat', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ message: 'set steps to 20' }),
}))
const deskSentBody = await deskSent.json()
assert.equal(deskSent.status, 200)
assert.equal(deskSentBody.ok, true)
assert.equal(deskSentBody.sessionId, 'desk-session')
assert.equal(deskPrompts.length, 1)
assert.equal(deskPrompts[0].sessionId, 'desk-session')
assert.equal(deskPrompts[0].content[0].text, 'set steps to 20')
assert.equal(storage.state.desk.get('session').sessionId, 'desk-session')
assert.deepEqual(deskRenames, [{ sessionId: 'desk-session', title: 'ComfyUI' }])
const transcript = await readDeskTranscript()
const transcriptBody = await transcript.json()
assert.equal(transcript.status, 200)
assert.deepEqual(transcriptBody.rows, [{ id: '9', role: 'assistant', text: 'Steps are 20.' }])
assert.equal(transcriptBody.truncated, false)
deskHasMore = true
const transcriptMore = await (await readDeskTranscript()).json()
assert.equal(transcriptMore.truncated, true)
deskHasMore = false
const deskUnknown = await host.fetches.get('/api/comfyui/desk').fetch(new Request('http://127.0.0.1/api/comfyui/desk', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ action: 'other' }),
}))
assert.equal(deskUnknown.status, 400)
host.services.set('workspaceRegistry', { archivedSessionIds: ['desk-session'] })
const deskArchived = await (await readDesk()).json()
assert.equal(deskArchived.sessionId, 'desk-session-2')
assert.equal(storage.state.desk.get('session').sessionId, 'desk-session-2')
host.services.set('workspaceRegistry', { archivedSessionIds: [] })

// Keep the existing session when a replacement cannot start its agent.
beforeDeskResume = sessionId => {
  if (sessionId === 'desk-session-3') throw new Error('desk agent could not start')
}
const deskFailed = await newDesk()
assert.equal(deskFailed.status, 502)
assert.match((await deskFailed.json()).error, /desk agent could not start/)
assert.equal(storage.state.desk.get('session').sessionId, 'desk-session-2')
assert.equal((await (await readDesk()).json()).sessionId, 'desk-session-2')

// A transcript requested during New follows the switch to the resumed session.
/** @type {() => void} */
let deskResumeStarted
/** @type {() => void} */
let finishDeskResume
const deskResuming = new Promise(resolve => { deskResumeStarted = () => resolve(undefined) })
const deskResumeGate = new Promise(resolve => { finishDeskResume = () => resolve(undefined) })
beforeDeskResume = sessionId => {
  if (sessionId !== 'desk-session-4') return
  deskResumeStarted()
  return deskResumeGate
}
const deskSwitch = newDesk()
await deskResuming
const deskDuringSwitch = readDeskTranscript()
await new Promise(resolve => setImmediate(resolve))
const deskBeforeSwitch = storage.state.desk.get('session').sessionId
assert.equal((await (await currentDesk()).json()).sessionId, 'desk-session-2', 'a pending New keeps the current binding')
finishDeskResume()
const [deskNew, deskSwitchedTranscript] = await Promise.all([deskSwitch, deskDuringSwitch])
assert.equal(deskBeforeSwitch, 'desk-session-2')
assert.equal(deskNew.status, 200)
assert.equal((await deskNew.json()).sessionId, 'desk-session-4')
assert.equal((await deskSwitchedTranscript.json()).sessionId, 'desk-session-4')
assert.equal(storage.state.desk.get('session').sessionId, 'desk-session-4')
beforeDeskResume = () => assert.fail('reading the current binding must not resume the agent')
assert.equal((await (await currentDesk()).json()).sessionId, 'desk-session-4')
beforeDeskResume = () => {}

const serviceGet = await host.fetches.get('/api/comfyui/service').fetch(new Request('http://127.0.0.1/api/comfyui/service'))
const initialService = await serviceGet.json()
assert.equal(serviceGet.status, 200)
assert.equal(initialService.ok, true)
assert.equal(initialService.health, true)
assert.equal(initialService.origin, `http://127.0.0.1:${UPSTREAM_PORT}`)
assert.equal(initialService.remote, false)
assert.equal(initialService.settings, null)
assert.equal(initialService.frontend.status, 'verified')
assert.ok(initialService.detected === null || typeof initialService.detected === 'string')

const comfyRoot = mkdtempSync(join(tmpdir(), 'dsh-comfyui-service-'))
writeFileSync(join(comfyRoot, 'main.py'), '')
const requestService = async (target, body = undefined) => {
  const response = await target.fetches.get('/api/comfyui/service').fetch(new Request('http://host/api/comfyui/service',
    body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }))
  return response.json()
}
const checked = await requestService(host, { action: 'check', settings: { cwd: comfyRoot } })
assert.equal(checked.cwd, comfyRoot)
assert.ok(checked.command, 'directory check reports the interpreter without executing it')
assert.equal((await requestService(host)).settings, null)
assert.equal(storage.state.settings.has('service'), false)
assert.match((await requestService(host, { action: 'check', settings: { cwd: tmpdir() } })).error, /main\.py/)
const saveService = await host.fetches.get('/api/comfyui/service').fetch(new Request('http://127.0.0.1/api/comfyui/service', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ action: 'save', settings: { cwd: comfyRoot, autoStart: false } }),
}))
const savedService = await saveService.json()
assert.equal(saveService.status, 200)
assert.equal(savedService.ok, true)
assert.equal(savedService.durable, true)
assert.equal(savedService.settings.cwd, comfyRoot)
// The mock upstream listens from this checkout, not from comfyRoot, so the
// saved settings describe a different server: it stays external, with its pid.
assert.equal(savedService.state, 'external')
assert.equal(savedService.owned, false)
// Windows cannot name the listener, so the pid is only required where the
// platform can report one.
assert.ok(savedService.pid === null || Number.isInteger(savedService.pid), 'an external server is named by pid when the platform can')
if (process.platform !== 'win32') assert.ok(Number.isInteger(savedService.pid), 'an external server is named by pid')
const storedSettings = storage.state.settings.get('service')
assert.equal(storedSettings.cwd, comfyRoot)
assert.equal(storedSettings.autoStart, false)
assert.equal(storedSettings.inputDir, undefined, 'a save without inputDir stores no inputDir')
assert.equal(storedSettings.outputDir, undefined, 'a save without outputDir stores no outputDir')

// Exercise connection-only controls against the mock port, without contacting a remote server.
{
  const proxyStorage = createStorage()
  proxyStorage.state.desk.set('session', { sessionId: 'proxy-desk' })
  proxyStorage.state.settings.set('service', { cwd: comfyRoot, autoStart: true, updatedAt: Date.now() })
  const proxyHost = createHost(proxyStorage)
  const proxyScope = addAgent(proxyHost, 'proxy-desk')
  const origin = `http://127.0.0.1:${UPSTREAM_PORT}`
  apply(proxyHost, { upstream: `http://user:private-marker@127.0.0.1:${UPSTREAM_PORT}/gateway?key=private-marker`, prefix: '/comfyui' })
  try {
    const view = await requestService(proxyHost)
    assert.equal(view.remote, true)
    assert.equal(view.origin, origin)
    assert.equal(view.settings, null)
    assert.equal(view.owned, false)
    for (const action of ['check', 'save', 'start', 'stop', 'restart']) {
      const denied = await requestService(proxyHost, { action, settings: { cwd: comfyRoot } })
      assert.equal(denied.ok, false)
      assert.match(denied.error, /connection-only/)
    }
    const report = parse(await proxyScope.tools.get('comfyui_status').execute({}, execOf('proxy-desk')))
    assert.match(diagnosticRow(report, 'upstream').action, /connection-only/)
    assert.match(diagnosticRow(report, 'supervisor').action, /connection-only/)
    assert.equal(report.upstream, origin)
    assert.doesNotMatch(JSON.stringify(report), /private-marker/)
    assert.equal(proxyStorage.state.settings.get('service').autoStart, true)
  } finally {
    proxyHost.dispose()
  }
}

// Failed storage must not install the new launch plan in memory.
{
  const table = storage.state.settings
  const original = table.set
  table.set = () => { throw new Error('settings write rejected') }
  try {
    const failedSave = await requestService(host, { action: 'save', settings: { cwd: comfyRoot, cpuMode: true } })
    assert.equal(failedSave.ok, false)
    assert.match(failedSave.error, /settings write rejected/)
    assert.equal((await requestService(host)).settings.cpuMode, undefined)
  } finally {
    table.set = original
  }
}

// Optional input/output directories round-trip through save and storage.
{
  const inputDir = join(comfyRoot, 'input')
  const outputDir = join(comfyRoot, 'output')
  const withDirs = await host.fetches.get('/api/comfyui/service').fetch(new Request('http://127.0.0.1/api/comfyui/service', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'save', settings: { cwd: comfyRoot, autoStart: false, inputDir, outputDir } }),
  }))
  const withDirsBody = await withDirs.json()
  assert.equal(withDirs.status, 200)
  assert.equal(withDirsBody.ok, true)
  assert.equal(withDirsBody.settings.inputDir, inputDir)
  assert.equal(withDirsBody.settings.outputDir, outputDir)
  const stored = storage.state.settings.get('service')
  assert.equal(stored.inputDir, inputDir)
  assert.equal(stored.outputDir, outputDir)
  // A blank inputDir is dropped, not stored as an empty string.
  const blank = await host.fetches.get('/api/comfyui/service').fetch(new Request('http://127.0.0.1/api/comfyui/service', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'save', settings: { cwd: comfyRoot, autoStart: false, inputDir: '  ', outputDir } }),
  }))
  const blankBody = await blank.json()
  assert.equal(blank.status, 200)
  assert.equal(blankBody.settings.inputDir, undefined, 'a blank inputDir is dropped')
  assert.equal(blankBody.settings.outputDir, outputDir)
  // A relative path is an error, not a silent drop, matching how cwd is treated.
  const relative = await host.fetches.get('/api/comfyui/service').fetch(new Request('http://127.0.0.1/api/comfyui/service', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'save', settings: { cwd: comfyRoot, autoStart: false, inputDir: 'relative/path' } }),
  }))
  assert.equal(relative.status, 400)
  assert.match((await relative.json()).error, /not an absolute path/)
  // CPU mode round-trips through save and storage, and only when true.
  const cpu = await host.fetches.get('/api/comfyui/service').fetch(new Request('http://127.0.0.1/api/comfyui/service', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'save', settings: { cwd: comfyRoot, autoStart: false, cpuMode: true } }),
  }))
  const cpuBody = await cpu.json()
  assert.equal(cpu.status, 200)
  assert.equal(cpuBody.settings.cpuMode, true)
  assert.equal(storage.state.settings.get('service').cpuMode, true)
  const noCpu = await host.fetches.get('/api/comfyui/service').fetch(new Request('http://127.0.0.1/api/comfyui/service', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'save', settings: { cwd: comfyRoot, autoStart: false, cpuMode: false } }),
  }))
  assert.equal((await noCpu.json()).settings.cpuMode, undefined, 'cpuMode false is not stored')
}

// A directory without main.py is rejected with the reason.
const badService = await host.fetches.get('/api/comfyui/service').fetch(new Request('http://127.0.0.1/api/comfyui/service', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ action: 'save', settings: { cwd: tmpdir(), autoStart: false } }),
}))
assert.equal(badService.status, 400)
assert.match((await badService.json()).error, /main\.py/)

const stopService = await host.fetches.get('/api/comfyui/service').fetch(new Request('http://127.0.0.1/api/comfyui/service', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ action: 'stop' }),
}))
const stoppedExternal = await stopService.json()
assert.equal(stopService.status, 400)
assert.match(stoppedExternal.error, /started outside the plugin/)

// The desk works before optional storage is mounted. A named workflow still
// goes to ComfyUI, and mounting storage later does not copy it into DSH.
{
  /** @type {(ctx: {storageDomain: ReturnType<typeof createStorage>}) => void} */
  let mountStorage
  const memoryHost = Object.assign(createHost(undefined), {
    inject(_keys, callback) { mountStorage = callback },
  })
  /** @type {ReturnType<typeof addAgent> | undefined} */
  let memoryScope
  memoryHost.services.set('sessionController', {
    async create() {
      memoryScope = addAgent(memoryHost, 'memory-desk')
      return { sessionId: 'memory-desk' }
    },
    async resolveAgent(sessionId) { return { agent: memoryHost.agents.get(sessionId) } },
  })
  apply(memoryHost, { upstream: `http://127.0.0.1:${UPSTREAM_PORT}`, prefix: '/comfyui' })
  try {
    const buffered = await requestService(memoryHost, { action: 'save', settings: { cwd: comfyRoot } })
    assert.equal(buffered.durable, false)
    assert.equal((await requestService(memoryHost)).durable, false)
    const readMemoryDesk = () => memoryHost.fetches.get('/api/comfyui/desk').fetch(new Request('http://host/api/comfyui/desk'))
    assert.equal((await (await readMemoryDesk()).json()).sessionId, 'memory-desk')
    if (memoryScope === undefined) throw new Error('the memory desk did not register tools')
    const memoryTools = /** @type {NonNullable<typeof memoryScope>} */ (memoryScope).tools
    const memoryExec = execOf('memory-desk')
    assert.equal(parse(await memoryTools.get('comfyui_status').execute({}, memoryExec)).persistence.backend, 'memory')
    const postLibrary = body => memoryHost.fetches.get('/api/comfyui/library').fetch(new Request('http://host/api/comfyui/library', {
      method: 'POST', body: JSON.stringify({ sessionId: 'memory-desk', ...body }),
    }))
    const unavailableList = await (await postLibrary({ action: 'local' })).json()
    assert.equal('legacy' in unavailableList, false)
    assert.equal('legacyWarning' in unavailableList, false)
    const unavailableSlot = await postLibrary({ action: 'legacy', name: 'kept' })
    assert.equal(unavailableSlot.status, 400)
    assert.match((await unavailableSlot.json()).error, /Unknown library action/u)
    const listed = parse(await memoryTools.get('comfyui_workflow_list').execute({}, memoryExec))
    assert.equal(listed.workflows.every(item => !('source' in item)), true)
    assert.ok(listed.workflows.some(item => item.name === 'a'), 'listing does not need DSH storage')
    await assert.rejects(memoryTools.get('comfyui_graph_read').execute({}, memoryExec), /No ComfyUI workflow/)
    const synced = await memoryHost.fetches.get('/api/comfyui/state').fetch(new Request('http://host/api/comfyui/state', {
      method: 'POST', body: JSON.stringify({ sessionId: 'memory-desk', workflow, prompt: {} }),
    }))
    assert.equal(synced.status, 200)
    const savedFile = parse(await memoryTools.get('comfyui_workflow_save').execute({ name: 'in-memory' }, memoryExec))
    assert.equal(savedFile.saved, 'in-memory')
    assert.equal(savedFile.name, 'in-memory')
    assert.equal(savedFile.replaced, false)
    assert.equal('persistence' in savedFile, false)
    assert.equal('source' in savedFile, false)
    const saved = parse(await memoryTools.get('comfyui_workflow_list').execute({}, memoryExec))
    assert.ok(saved.workflows.some(item => item.name === 'in-memory' && item.current === true && typeof item.size === 'number'))
    assert.equal(userdataFiles.has('workflows/in-memory.json'), true)
    const late = createStorage()
    mountStorage({ storageDomain: late })
    assert.equal((await (await readMemoryDesk()).json()).sessionId, 'memory-desk')
    assert.equal(late.state.desk.get('session').sessionId, 'memory-desk')
    assert.equal(late.state.settings.get('service').cwd, comfyRoot)
    assert.equal((await requestService(memoryHost)).durable, true)
    assert.equal(late.state.workflows.size, 0, 'mounting storage does not migrate the ComfyUI file')
    const openedLegacy = await (await postLibrary({ action: 'local' })).json()
    assert.equal('legacy' in openedLegacy, false)
    assert.equal('legacyWarning' in openedLegacy, false)
  } finally {
    memoryHost.dispose()
  }
}

// A second Host with the same medium restores the workflow and its tools.
const storage2 = createStorage(storage.state)
const host2 = createHost(storage2)
host2.services.set('attachments', fakeAttachments)
host2.services.set('llm', fakeLlm)
const s1Again = addAgent(host2, 's1')
apply(host2, { upstream: `http://127.0.0.1:${UPSTREAM_PORT}`, prefix: '/comfyui' })
await delay(50)
assert.ok(s1Again.tools.has('comfyui_graph_read'), 'a restored session should get tools')
const restoredService = await (await host2.fetches.get('/api/comfyui/service').fetch(new Request('http://127.0.0.1/api/comfyui/service'))).json()
assert.equal(restoredService.settings.cwd, comfyRoot)
const restoredAgain = parse(await s1Again.tools.get('comfyui_graph_read').execute({}, exec))
assert.ok(restoredAgain.revision >= 1)
assert.equal(restoredAgain.nodes.find(node => node.id === 7).widgets.steps, 12)
// Retrieve the earlier run by id after a Host restart, with no resubmission.
mockHistory.p1.outputs = { 7: { images: OUTPUT_IMAGES } }
const outputs = s1Again.tools.get('comfyui_outputs')
const earlierSubmissions = queuedBodies.length
const earlierDownloads = viewRequests.length
const metadata = parse(await outputs.execute({ promptId: 'p1', mode: 'metadata' }, exec))
assert.equal(metadata.status, 'completed')
assert.deepEqual(metadata.outputs[7].images, OUTPUT_IMAGES)
assert.equal(viewRequests.length, earlierDownloads)
{
  const route = host2.fetches.get('/api/comfyui/library')
  assert.equal(route.requestBody, 'buffered')
  const request = (args, sessionId = 's1') => route.fetch(new Request('http://localhost/api/comfyui/library', {
    method: 'POST', body: JSON.stringify({ ...args, sessionId }),
  }))
  const tool = s1Again.tools.get('comfyui_library')
  const starters = parse(await tool.execute({ action: 'template' }, exec))
  assert.deepEqual(starters.templates.map(item => item.id), ['txt2img', 'img2img', 'hires'])
  assert.deepEqual(parse(await tool.execute({ action: 'templates' }, exec)), starters)
  assert.deepEqual(await (await request({ action: 'template' })).json(), starters)
  const build = { action: 'template', id: 'img2img' }
  const built = parse(await tool.execute(build, exec))
  assert.equal(built.template.id, build.id)
  assert.equal(built.workflow.nodes.find(node => node.type === 'LoadImage').widgets_values[0], 'one.png')
  assert.deepEqual(await (await request(build)).json(), built)
  await assert.rejects(tool.execute({ action: 'template', id: 'unknown' }, exec), /Unknown starter template/)
  const inputs = parse(await tool.execute({ action: 'inputs' }, exec))
  assert.deepEqual(inputs.items, ['one.png', 'two.jpg'])
  assert.deepEqual(await (await request({ action: 'inputs' })).json(), inputs)
  const models = await (await request({ action: 'models', query: 'MODEL' })).json()
  assert.deepEqual(models.categories, ['ipadapter', 'checkpoints'])
  assert.equal(models.folder, 'checkpoints')
  assert.deepEqual(models.items, ['folder/model.safetensors'])
  const customModels = await (await request({ action: 'models', folder: 'ipadapter', query: 'FACE' })).json()
  assert.equal(customModels.folder, 'ipadapter')
  assert.deepEqual(customModels.items, ['plus/face.safetensors'])
  for (const folder of ['..', 'configs', 'custom_nodes', 'datasets', 'bad/name']) {
    const rejected = await request({ action: 'models', folder })
    assert.equal(rejected.status, 400)
    assert.equal((await rejected.json()).error, 'Unknown ComfyUI model folder')
  }
  const reuse = { action: 'reuse', promptId: 'p1', outputId: metadata.items[1].id }
  assert.equal((await request(reuse, 's2')).status, 400)
  assert.equal((await request({ ...reuse, outputId: 'unknown' })).status, 400)
  assert.equal(viewRequests.length, earlierDownloads)
  assert.equal(parse(await tool.execute(reuse, exec)).input, 'reused (1).png')
  assert.equal(viewRequests.at(-1).subfolder, 'batch')
  const graph = { nodes: [{ id: 1, type: 'CheckpointLoaderSimple', widgets_values: ['other.safetensors'] }] }
  const preview = await (await request({ action: 'preview', workflow: graph })).json()
  assert.equal(preview.dependencies.missingModels[0].value, 'other.safetensors')
  assert.equal(preview.source, undefined)
  const save = { action: 'save', name: 'From library', workflow: graph }
  const race = await Promise.all([request(save), request(save)])
  assert.deepEqual(race.map(res => res.status).sort(), [200, 400])
  const accepted = await race.find(res => res.status === 200).json()
  const rejectedSave = await race.find(res => res.status === 400).json()
  assert.deepEqual(accepted, { name: 'From library', replaced: false })
  assert.match(rejectedSave.error, /already exists/i)
  const named = await (await request({ action: 'preview', name: save.name })).json()
  assert.deepEqual(named.workflow, graph)
  assert.equal(named.source, undefined)
  assert.equal('persistence' in named, false)
  const local = await (await request({ action: 'local' })).json()
  assert.ok(local.items.some(item => item.name === 'From library'))
  assert.ok(local.items.every(item => Object.keys(item).join() === 'name'))
  const libraryWrites = userdataWrites.filter(write => write.file === 'workflows/From library.json')
  assert.ok(libraryWrites.length >= 2 && libraryWrites.every(write => write.overwrite === 'false'))
  assert.equal(libraryWrites.filter(write => write.status === 200).length, 1, 'the panel cannot overwrite')
  assert.equal((await request({ action: 'preview', workflow: { prompt: {} } })).status, 400)
  assert.equal(queuedBodies.length, earlierSubmissions)
}

{
  // Historical DSH workflow rows stay in storage, but the panel no longer lists
  // or reads them. The model tool never gained action "legacy".
  const legacyGraph = { nodes: [{ id: 1, type: 'CheckpointLoaderSimple', widgets_values: ['other.safetensors'] }] }
  const oldSlot = {
    name: 'old-slot',
    workflow: legacyGraph,
    revision: 4,
    nodes: 1,
    links: 0,
    sourceSessionId: 'retired-session',
    createdAt: 10,
    updatedAt: 30,
  }
  storage.state.workflows.set(oldSlot.name, oldSlot)
  const route = host2.fetches.get('/api/comfyui/library')
  const request = args => route.fetch(new Request('http://localhost/api/comfyui/library', {
    method: 'POST', body: JSON.stringify({ sessionId: 's1', ...args }),
  }))
  const listed = await (await request({ action: 'local' })).json()
  assert.equal('legacy' in listed, false)
  assert.equal(listed.items.some(item => item.name === 'old-slot'), false)
  const removed = await request({ action: 'legacy', name: 'old-slot' })
  assert.equal(removed.status, 400)
  assert.match((await removed.json()).error, /Unknown library action/u)
  await assert.rejects(
    s1Again.tools.get('comfyui_library').execute({ action: 'legacy', name: 'old-slot' }, exec),
    /Unknown library action/u,
  )
  assert.equal(storage.state.workflows.get('old-slot'), oldSlot)
  assert.equal(storage2.puts.includes('workflows'), false)
}

const attachments = await outputs.execute({ promptId: 'p1' }, exec)
assert.equal(attachments.images.length, 4)
const outputWorkspace = mkdtempSync(join(tmpdir(), 'dsh-comfyui-output-test-'))
try {
  const workspaceExec = { ...exec, agent: { ...exec.agent, session: { ...exec.agent.session, header: { cwd: outputWorkspace } } } }
  const copy = parse(await outputs.execute({ promptId: 'p1', mode: 'save' }, workspaceExec))
  assert.equal(copy.saved.length, 4)
  for (const file of copy.saved) {
    assert.ok(file.path.startsWith(join(outputWorkspace, 'comfyui-')))
    assert.deepEqual(readFileSync(file.path), PNG_BYTES)
  }
} finally {
  rmSync(outputWorkspace, { recursive: true, force: true })
}
assert.equal(queuedBodies.length, earlierSubmissions)

// The persisted API prompt is still runnable without the panel.
const rerun = parse(await s1Again.tools.get('comfyui_run').execute({}, exec))
assert.equal(rerun.prompt_id, 'p1')

// A portable build is unzipped into a folder holding ComfyUI/: saving that
// folder stores the checkout inside it, which is where main.py really is.
const bundleRoot = mkdtempSync(join(tmpdir(), 'dsh-comfyui-bundle-'))
mkdirSync(join(bundleRoot, 'ComfyUI'), { recursive: true })
writeFileSync(join(bundleRoot, 'ComfyUI', 'main.py'), '')
const savedBundle = await (await host.fetches.get('/api/comfyui/service').fetch(new Request('http://127.0.0.1/api/comfyui/service', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ action: 'save', settings: { cwd: bundleRoot, autoStart: false } }),
}))).json()
assert.equal(savedBundle.ok, true)
assert.equal(savedBundle.settings.cwd, join(bundleRoot, 'ComfyUI'))
rmSync(bundleRoot, { recursive: true, force: true })

// ── Process supervision ───────────────────────────────────────────────────

const healthProbe = async () => {
  const response = await fetch(`http://127.0.0.1:${SUPERVISOR_PORT}/`, { signal: AbortSignal.timeout(1000) })
  return response.ok
}
const supervisorLog = `/tmp/dsh-comfyui-supervisor-${process.pid}.log`
const supervisor = createSupervisor({
  config: {
    enabled: true,
    command: process.execPath,
    args: ['-e', `require('node:http').createServer((req,res)=>{res.writeHead(200,{'content-type':'application/json'});res.end('{"ok":true}')}).listen(${SUPERVISOR_PORT},'127.0.0.1')`],
    cwd: process.cwd(),
    env: {},
    restartDelayMs: 200,
    maxRestarts: 1,
    probeIntervalMs: 5000,
    startTimeoutMs: 15000,
    logPath: supervisorLog,
  },
  probe: healthProbe,
  logger: { info() {}, warn() {}, error() {} },
})
await supervisor.start()
const supervisorDeadline = Date.now() + 15000
while (supervisor.snapshot().state !== 'running' && Date.now() < supervisorDeadline) await delay(100)
const supervisionState = supervisor.snapshot()
assert.equal(supervisionState.state, 'running', `supervisor state: ${supervisionState.state}`)
assert.ok(Number.isInteger(supervisionState.pid))
assert.equal(supervisionState.enabled, true)
await supervisor.stop()
assert.equal(supervisor.snapshot().state, 'stopped')
await assert.rejects(healthProbe())

// A healthy upstream is adopted instead of duplicated.
const adopter = createSupervisor({
  config: {
    enabled: true,
    command: process.execPath,
    args: ['-e', 'process.exit(1)'],
    cwd: process.cwd(),
    env: {},
    restartDelayMs: 200,
    maxRestarts: 0,
    probeIntervalMs: 5000,
    startTimeoutMs: 5000,
    logPath: supervisorLog,
  },
  probe: async () => true,
  logger: { info() {}, warn() {}, error() {} },
})
await adopter.start()
assert.equal(adopter.snapshot().state, 'external')
assert.equal(adopter.snapshot().pid, null)
await adopter.stop()
assert.equal(adopter.snapshot().state, 'stopped')

// A server that was started elsewhere can be adopted by pid: a reloaded plugin
// finds its surviving child again, and Stop keeps working on it.
const ATTACHED_PORT = PORT_BASE + 4
const attachedChild = spawn(process.execPath, [
  '-e',
  `require('node:http').createServer((req,res)=>{res.writeHead(200);res.end('{"ok":true}')}).listen(${ATTACHED_PORT},'127.0.0.1')`,
], { stdio: 'ignore' })
const attachedProbe = async () => {
  const response = await fetch(`http://127.0.0.1:${ATTACHED_PORT}/`, { signal: AbortSignal.timeout(1000) }).catch(() => null)
  return response?.ok === true
}
const attacher = createSupervisor({
  config: {
    enabled: true,
    command: process.execPath,
    args: ['-e', 'process.exit(1)'],
    cwd: process.cwd(),
    env: {},
    restartDelayMs: 200,
    maxRestarts: 0,
    probeIntervalMs: 5000,
    startTimeoutMs: 5000,
    logPath: supervisorLog,
  },
  probe: attachedProbe,
  logger: { info() {}, warn() {}, error() {} },
})
try {
  const attachDeadline = Date.now() + 10000
  while (!(await attachedProbe()) && Date.now() < attachDeadline) await delay(100)
  const attached = attacher.attach(attachedChild.pid)
  assert.equal(attached.state, 'running')
  assert.equal(attached.attached, true)
  assert.equal(attached.pid, attachedChild.pid)
  // Unloading the plugin must not signal a process it adopted: only a child it
  // spawned is the plugin's to stop.
  assert.equal(stopsOnUnload(attacher.snapshot()), false, 'an adopted server survives unload')
  const exited = new Promise(resolve => attachedChild.once('exit', resolve))
  await attacher.stop()
  await exited
  assert.equal(attacher.snapshot().state, 'stopped')
  assert.equal(attacher.snapshot().pid, null)
  assert.equal(await attachedProbe(), false)
} finally {
  attachedChild.kill('SIGKILL')
}

// A failed start must not mask a server that answers afterwards: the supervisor
// keeps probing after the restart budget is spent, and a healthy upstream
// clears the latch so the panel reports External instead of "start failed".
// Reuses ATTACHED_PORT: the adopted child is killed before this block runs.
{
  const LATCH_PORT = ATTACHED_PORT
  const latchProbe = async () => {
    const response = await fetch(`http://127.0.0.1:${LATCH_PORT}/`, { signal: AbortSignal.timeout(1000) }).catch(() => null)
    return response?.ok === true
  }
  const latcher = createSupervisor({
    config: {
      enabled: true,
      command: process.execPath,
      args: ['-e', 'process.exit(1)'],
      cwd: process.cwd(),
      env: {},
      restartDelayMs: 100,
      maxRestarts: 0,
      probeIntervalMs: 200,
      startTimeoutMs: 5000,
      logPath: supervisorLog,
    },
    probe: latchProbe,
    logger: { info() {}, warn() {}, error() {} },
  })
  try {
    // Seed the log the way a real CUDA failure looks: a byte window can start
    // mid-word, the exception sits under a traceback, and ComfyUI's logger
    // keeps writing colored INFO lines after it.
    const esc = '\u001b'
    writeFileSync(supervisorLog, [
      `${'x'.repeat(80)}ce`,
      '    return torch.device(torch.cuda.current_device())',
      'AssertionError: Torch not compiled with CUDA enabled',
      `${esc}[32m[INFO]${esc}[0m setup plugin alembic`,
    ].join('\n'))
    await latcher.start()
    const failedDeadline = Date.now() + 10000
    while (latcher.snapshot().state !== 'failed' && Date.now() < failedDeadline) await delay(50)
    const failedSnap = latcher.snapshot()
    assert.equal(failedSnap.state, 'failed', 'a process that exits immediately fails')
    const failedText = String(failedSnap.lastError)
    assert.match(
      failedText,
      /^ComfyUI exited \d+ times \(last code 1\): AssertionError: Torch not compiled with CUDA enabled; see /,
      failedText,
    )
    assert.equal(failedText.includes(supervisorLog), true)
    assert.equal(failedText.includes('[32m'), false, failedText)
    assert.equal(failedText.includes('alembic'), false, failedText)
    assert.equal(failedText.includes('xxx'), false, failedText)
    const server = spawn(process.execPath, [
      '-e',
      `require('node:http').createServer((req,res)=>{res.writeHead(200,{'content-type':'application/json'});res.end('{"ok":true}')}).listen(${LATCH_PORT},'127.0.0.1')`,
    ], { stdio: 'ignore' })
    try {
      const clearDeadline = Date.now() + 10000
      while (latcher.snapshot().state === 'failed' && Date.now() < clearDeadline) await delay(50)
      const cleared = latcher.snapshot()
      assert.equal(cleared.state, 'external', 'a healthy upstream clears the failed latch')
      assert.equal(cleared.lastError, null)
    } finally {
      server.kill('SIGKILL')
    }
  } finally {
    await latcher.stop().catch(() => {})
  }
}

// Only a spawned child is the plugin's to stop on unload. An adopted pid is
// somebody else's process, and the snapshot has to say so for every state.
assert.equal(stopsOnUnload({ state: 'running', attached: true }), false, 'adopted')
assert.equal(stopsOnUnload({ state: 'running', attached: false }), true, 'spawned child')
assert.equal(stopsOnUnload({ state: 'starting', attached: false }), true, 'child still booting')
assert.equal(stopsOnUnload({ state: 'external', attached: false }), false, 'unmanaged upstream')
assert.equal(stopsOnUnload({ state: 'stopped', attached: false }), false, 'already stopped')
assert.equal(stopsOnUnload({ state: 'failed', attached: false }), false, 'failed to start')
assert.equal(stopsOnUnload(undefined), false, 'no supervisor at all')

// ── Panel-managed start/stop against a throwaway "ComfyUI" ─────────────────

const PANEL_SERVICE_PORT = PORT_BASE + 2
const panelRoot = mkdtempSync(join(tmpdir(), 'dsh-comfyui-panel-'))
writeFileSync(join(panelRoot, 'main.py'), `
from http.server import BaseHTTPRequestHandler, HTTPServer
class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.end_headers()
        self.wfile.write(b'{"system": {"comfyui_version": "fake"}}')
    def log_message(self, *args):
        pass
HTTPServer(('127.0.0.1', ${PANEL_SERVICE_PORT}), Handler).serve_forever()
`)

const panelHost = createHost(createStorage())
apply(panelHost, { upstream: `http://127.0.0.1:${PANEL_SERVICE_PORT}`, prefix: '/comfyui' })
const servicePath = '/api/comfyui/service'
const serviceStatus = async () => (await panelHost.fetches.get(servicePath).fetch(new Request(`http://127.0.0.1${servicePath}`))).json()
const servicePost = async body => (await panelHost.fetches.get(servicePath).fetch(new Request(`http://127.0.0.1${servicePath}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
}))).json()
const waitForHealth = async expected => {
  const deadline = Date.now() + 15000
  while (Date.now() < deadline) {
    const status = await serviceStatus()
    const settled = expected
      ? status.health === true && status.state === 'running'
      : status.health === false && (status.state === 'stopped' || status.state === 'failed')
    if (settled) return status
    await delay(250)
  }
  throw new Error(`service did not become ${expected ? 'running' : 'stopped'}`)
}

try {
  const initialPanel = await serviceStatus()
  assert.equal(initialPanel.health, false)
  const started = await servicePost({ action: 'start', settings: { cwd: panelRoot, autoStart: false } })
  assert.equal(started.ok, true)
  assert.equal(started.state, 'starting')
  const running = await waitForHealth(true)
  assert.equal(running.state, 'running')
  assert.equal(running.owned, true)
  assert.ok(Number.isInteger(running.pid))

  const stopped = await servicePost({ action: 'stop' })
  assert.equal(stopped.ok, true)
  const down = await waitForHealth(false)
  assert.equal(down.state, 'stopped')

  // The panel can start it again after a stop.
  const restarted = await servicePost({ action: 'start' })
  assert.equal(restarted.ok, true)
  const runningAgain = await waitForHealth(true)
  assert.notEqual(runningAgain.pid, running.pid)
  const updated = await servicePost({ action: 'save', settings: { cwd: panelRoot, cpuMode: true } })
  assert.equal(updated.restartRequired, true)
  assert.equal(updated.pid, runningAgain.pid)
  assert.equal((await servicePost({ action: 'restart' })).ok, true)
  const applied = await waitForHealth(true)
  assert.notEqual(applied.pid, runningAgain.pid)
  assert.equal(applied.restartRequired, false)
  await servicePost({ action: 'stop' })
  await waitForHealth(false)
} finally {
  await servicePost({ action: 'stop' }).catch(() => {})
  panelHost.dispose()
}

assert.throws(
  () => apply(createHost(createStorage()), { upstream: 'http://127.0.0.1:8188', supervise: { enabled: true } }),
  /supervise\.cwd is required/,
)
assert.throws(
  () => apply(createHost(createStorage()), {
    upstream: 'http://127.0.0.1:8188',
    supervise: { enabled: true, cwd: '/tmp/ComfyUI', maxRestarts: '5s' },
  }),
  /supervise\.maxRestarts must be a finite number/,
)
assert.equal(finiteSetting(null, 5, 0, 50, 'maxRestarts'), 5, 'an empty YAML value keeps the default')
assert.throws(() => finiteSetting(Number.NaN, 5, 0, 50, 'maxRestarts'), /finite number/)

// "Control after generate" is a frontend behaviour, so a Host-queued run has
// to apply it itself — otherwise every tool-driven run repeats the last image.
{
  const workflow = {
    nodes: [
      { id: 7, type: 'KSampler', widgets_values: [42, 'randomize', 8, 1, 'euler', 'simple', 1] },
      { id: 8, type: 'RandomNoise', widgets_values: [5, 'increment'] },
      { id: 9, type: 'KSamplerAdvanced', widgets_values: ['enable', 10, 'decrement', 8] },
      { id: 10, type: 'KSampler', widgets_values: [11, 'fixed', 8, 1, 'euler', 'simple', 1] },
      { id: 11, type: 'EmptyLatentImage', widgets_values: [1024, 1024, 1] },
    ],
  }
  const stored = {
    7: { class_type: 'KSampler', inputs: { seed: 42, steps: 8 } },
    8: { class_type: 'RandomNoise', inputs: { noise_seed: 5 } },
    9: { class_type: 'KSamplerAdvanced', inputs: { noise_seed: 10 } },
    10: { class_type: 'KSampler', inputs: { seed: 11 } },
    11: { class_type: 'EmptyLatentImage', inputs: { width: 1024 } },
  }
  const { prompt: queued, seeds } = applySeedControls(workflow, stored, () => 0.5)
  const random = Math.floor(0.5 * 2 ** 48)
  assert.equal(queued[7].inputs.seed, random)
  assert.equal(queued[8].inputs.noise_seed, 6, 'increment adds one')
  assert.equal(queued[9].inputs.noise_seed, 9, 'decrement subtracts one')
  assert.equal(queued[10].inputs.seed, 11, 'fixed leaves the seed alone')
  assert.deepEqual(queued[11], stored[11], 'a node without a seed input is untouched')
  assert.deepEqual(seeds, { 7: { field: 'seed', value: random }, 8: { field: 'noise_seed', value: 6 }, 9: { field: 'noise_seed', value: 9 } })
  assert.equal(stored[7].inputs.seed, 42, 'the stored prompt must not be mutated')
  // Nothing to do when no node asks for a control.
  assert.equal(applySeedControls({ nodes: [{ id: 7, widgets_values: [1, 2] }] }, stored).prompt, stored)

  // The editor keeps showing its own seed, so increment/decrement have to walk
  // from what the previous run used, or every run starts from the same number.
  const cursor = new Map()
  assert.equal(applySeedControls(workflow, stored, () => 0.5, cursor).seeds[8].value, 6)
  assert.equal(applySeedControls(workflow, stored, () => 0.5, cursor).seeds[8].value, 7, 'a second increment continues past the first')
  assert.equal(applySeedControls(workflow, stored, () => 0.5, cursor).seeds[8].value, 8)
  assert.equal(applySeedControls(workflow, stored, () => 0.5, cursor).seeds[9].value, 6, 'decrement walks down the same way')
  // A seed the user edited since is the new base, not the remembered one.
  const edited = { ...stored, 8: { ...stored[8], inputs: { noise_seed: 100 } } }
  assert.equal(applySeedControls(workflow, edited, () => 0.5, cursor).seeds[8].value, 101)
}

// A restarted Host can name the latest owned run without the panel, and a
// dependency check reports a missing class and a model that is not installed.
{
  // ComfyUI keeps history only while its own process runs; the restart test
  // restores that entry for the new Host to read.
  mockHistory['p-host-error'] = {
    status: { status_str: 'error', messages: [['execution_error', { node_id: '4:7', exception_message: 'Incompatible image shape' }]] },
    outputs: {},
  }
  const restarted = createHost(storage)
  apply(restarted, { upstream: `http://127.0.0.1:${UPSTREAM_PORT}`, prefix: '/comfyui' })
  const restored = await (await restarted.fetches.get('/api/comfyui/state').fetch(new Request(
    'http://127.0.0.1/api/comfyui/state?sessionId=s-host-run',
  ))).json()
  assert.equal(restored.runs[0]?.promptId, 'p-host-error')
  assert.equal(restored.run.promptId, 'p-host-error')
  assert.equal(restored.run.status, 'error')
  assert.equal(restored.run.node, '4:7')
  assert.equal(restored.run.observation, 'confirmed')
  restarted.dispose()
  delete mockHistory['p-host-error']

  const dependencySession = 's-dependencies'
  const dependencyWorkflow = {
    nodes: [
      { id: 1, type: 'CheckpointLoaderSimple', inputs: [], widgets_values: ['missing.safetensors'] },
      { id: 2, type: 'NotInstalled', inputs: [] },
      { id: 3, type: 'Note', inputs: [] },
    ],
    links: [],
  }
  assert.equal((await host.fetches.get('/api/comfyui/state').fetch(new Request('http://127.0.0.1/api/comfyui/state', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sessionId: dependencySession, revision: 1, workflow: dependencyWorkflow }),
  }))).status, 200)
  const dependencyScope = addAgent(host, dependencySession)
  const dependencies = parse(await dependencyScope.tools.get('comfyui_workflow_check').execute({}, execOf(dependencySession)))
  assert.equal(dependencies.status, 'missing')
  assert.deepEqual(dependencies.missingNodes, [{ nodeId: '2', type: 'NotInstalled' }])
  assert.equal(dependencies.missingModels[0].input, 'ckpt_name')
  assert.equal(dependencies.missingModels[0].value, 'missing.safetensors')
  assert.equal(dependencies.missingNodes.some(node => node.type === 'Note'), false)
}

// ── Diagnostics: upstream down ────────────────────────────────────────────

// The first-use failure this report exists for: the upstream row names it and
// carries the next step, while an unknown frontend stays a warning, not an
// error.
// --- Sync edit rights, submit serialization, revision recheck, recovery seed ---
{
  const sessionId = 's-consistency'
  const scope = addAgent(host, sessionId)
  const incrementWorkflow = {
    nodes: [
      { id: 8, type: 'RandomNoise', widgets_values: [100, 'increment'] },
      { id: 6, type: 'CLIPTextEncode', widgets_values: ['a cat'] },
    ],
    links: [],
  }
  const incrementPrompt = {
    8: { class_type: 'RandomNoise', inputs: { noise_seed: 100 } },
    6: { class_type: 'CLIPTextEncode', inputs: { text: 'a cat' } },
  }

  // Establish mirror before any holder exists (single-window startup).
  assert.equal((await host.fetches.get('/api/comfyui/state').fetch(new Request(
    'http://127.0.0.1/api/comfyui/state',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sessionId,
        revision: 1,
        workflow: incrementWorkflow,
        prompt: incrementPrompt,
        clientId: 'consistency-client',
        connectionId: 'panel-a',
        pushedAt: 1000,
      }),
    },
  ))).status, 200)

  // Panel A takes edit rights by polling.
  const pollA = host.fetches.get('/api/comfyui/commands/poll').fetch(new Request(
    'http://127.0.0.1/api/comfyui/commands/poll',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId, connectionId: 'panel-a', timeoutMs: 1000 }),
    },
  ))
  const pollABody = await (await pollA).json()
  assert.equal(pollABody.editing, true)

  // Holder can still sync.
  const holderSync = await (await host.fetches.get('/api/comfyui/state').fetch(new Request(
    'http://127.0.0.1/api/comfyui/state',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sessionId,
        workflow: {
          nodes: [
            { id: 8, type: 'RandomNoise', widgets_values: [100, 'increment'] },
            { id: 6, type: 'CLIPTextEncode', widgets_values: ['holder graph'] },
          ],
          links: [],
        },
        prompt: {
          8: { class_type: 'RandomNoise', inputs: { noise_seed: 100 } },
          6: { class_type: 'CLIPTextEncode', inputs: { text: 'holder graph' } },
        },
        connectionId: 'panel-a',
        pushedAt: 2000,
      }),
    },
  ))).json()
  assert.equal(holderSync.accepted, true)
  assert.equal(holderSync.revision, 2)

  // Panel B opens and takes edit rights (new connection).
  const pollB = host.fetches.get('/api/comfyui/commands/poll').fetch(new Request(
    'http://127.0.0.1/api/comfyui/commands/poll',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId, connectionId: 'panel-b', timeoutMs: 1000 }),
    },
  ))
  const pollBBody = await (await pollB).json()
  assert.equal(pollBBody.editing, true)

  // Panel B syncs its graph.
  const bSync = await (await host.fetches.get('/api/comfyui/state').fetch(new Request(
    'http://127.0.0.1/api/comfyui/state',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sessionId,
        workflow: {
          nodes: [
            { id: 8, type: 'RandomNoise', widgets_values: [100, 'increment'] },
            { id: 6, type: 'CLIPTextEncode', widgets_values: ['editor B'] },
          ],
          links: [],
        },
        prompt: {
          8: { class_type: 'RandomNoise', inputs: { noise_seed: 100 } },
          6: { class_type: 'CLIPTextEncode', inputs: { text: 'editor B' } },
        },
        connectionId: 'panel-b',
        pushedAt: 3000,
      }),
    },
  ))).json()
  assert.equal(bSync.accepted, true)

  // A later snapshot from panel A (no longer the holder) must not replace B's mirror.
  const staleA = await (await host.fetches.get('/api/comfyui/state').fetch(new Request(
    'http://127.0.0.1/api/comfyui/state',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sessionId,
        workflow: {
          nodes: [
            { id: 8, type: 'RandomNoise', widgets_values: [100, 'increment'] },
            { id: 6, type: 'CLIPTextEncode', widgets_values: ['stale A overwrite'] },
          ],
          links: [],
        },
        prompt: {
          8: { class_type: 'RandomNoise', inputs: { noise_seed: 100 } },
          6: { class_type: 'CLIPTextEncode', inputs: { text: 'stale A overwrite' } },
        },
        connectionId: 'panel-a',
        pushedAt: 4000,
      }),
    },
  ))).json()
  assert.equal(staleA.accepted, false)
  assert.equal(staleA.reason, 'not_editor')
  const mirror = await (await host.fetches.get('/api/comfyui/state').fetch(new Request(
    `http://127.0.0.1/api/comfyui/state?sessionId=${sessionId}`,
  ))).json()
  assert.equal(mirror.revision, bSync.revision)

  // Two concurrent increment runs get consecutive seeds, not the same seed.
  promptIdToReturn = 'p-inc-1'
  const beforeInc = queuedBodies.length
  const run1P = scope.tools.get('comfyui_run').execute({}, execOf(sessionId)).then(result => {
    promptIdToReturn = 'p-inc-2'
    return parse(result)
  })
  const run2P = scope.tools.get('comfyui_run').execute({}, execOf(sessionId)).then(parse)
  const [run1, run2] = await Promise.all([run1P, run2P])
  assert.equal(run1.prompt_id, 'p-inc-1')
  assert.equal(run2.prompt_id, 'p-inc-2')
  const incSeeds = [run1.seeds['8'].value, run2.seeds['8'].value].sort((a, b) => a - b)
  assert.deepEqual(incSeeds, [101, 102])
  assert.equal(queuedBodies.length, beforeInc + 2)
  assert.equal(queuedBodies.at(-2).prompt['8'].inputs.noise_seed, 101)
  assert.equal(queuedBodies.at(-1).prompt['8'].inputs.noise_seed, 102)

  promptIdToReturn = 'p-inc-3'
  const originalQueued = queuedBodies.length
  const concurrent = await Promise.all([
    scope.tools.get('comfyui_run').execute({}, execOf(sessionId)).then(result => {
      promptIdToReturn = 'p-inc-4'
      return parse(result)
    }),
    scope.tools.get('comfyui_run').execute({}, execOf(sessionId)).then(parse),
  ])
  const seeds = concurrent.map(r => r.seeds['8'].value).sort((a, b) => a - b)
  assert.deepEqual(seeds, [103, 104])
  assert.equal(queuedBodies.length, originalQueued + 2)

  // expectedRevision + overrides: revision change during slow object_info → WORKFLOW_CHANGED
  const revBefore = (await (await host.fetches.get('/api/comfyui/state').fetch(new Request(
    `http://127.0.0.1/api/comfyui/state?sessionId=${sessionId}`,
  ))).json()).revision
  host.__comfyuiObjectInfoCache.testHoldMs = 80
  const beforeRaceQueue = queuedBodies.length
  const raceRun = scope.tools.get('comfyui_run').execute({
    expectedRevision: revBefore,
    overrides: { 6: { text: 'should not queue' } },
  }, execOf(sessionId))
  await delay(20)
  assert.equal((await host.fetches.get('/api/comfyui/state').fetch(new Request(
    'http://127.0.0.1/api/comfyui/state',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sessionId,
        workflow: {
          nodes: [
            { id: 8, type: 'RandomNoise', widgets_values: [100, 'increment'] },
            { id: 6, type: 'CLIPTextEncode', widgets_values: ['changed during object_info'] },
          ],
          links: [],
        },
        prompt: {
          8: { class_type: 'RandomNoise', inputs: { noise_seed: 100 } },
          6: { class_type: 'CLIPTextEncode', inputs: { text: 'changed during object_info' } },
        },
        connectionId: 'panel-b',
        pushedAt: Date.now(),
      }),
    },
  ))).status, 200)
  const raced = parse(await raceRun)
  assert.equal(raced.ok, false)
  assert.equal(raced.code, 'WORKFLOW_CHANGED')
  assert.equal(queuedBodies.length, beforeRaceQueue, 'revision mismatch must not POST /prompt')

  // Recovery advances increment seed; delayed older recovery does not roll back.
  const seedSession = 's-seed-recover'
  const seedScope = addAgent(host, seedSession)
  assert.equal((await host.fetches.get('/api/comfyui/state').fetch(new Request(
    'http://127.0.0.1/api/comfyui/state',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sessionId: seedSession,
        revision: 1,
        workflow: incrementWorkflow,
        prompt: incrementPrompt,
        clientId: 'seed-recover-client',
      }),
    },
  ))).status, 200)

  promptIdToReturn = 'p-seed-lost'
  dropPromptResponse = true
  const lostSeed = parse(await seedScope.tools.get('comfyui_run').execute({}, execOf(seedSession)))
  assert.equal(lostSeed.status, 'submission_unknown')
  const lostSubId = lostSeed.submissionId

  // A later successful run advances the cursor first.
  dropPromptResponse = false
  promptIdToReturn = 'p-seed-later'
  const later = parse(await seedScope.tools.get('comfyui_run').execute({}, execOf(seedSession)))
  assert.equal(later.prompt_id, 'p-seed-later')
  // Without recovery of the lost run, this is the first committed cursor (101).
  // The lost run computed 101 but did not commit; the later run also read 100→101.
  // After our fix: lost run stores seedSeq=1 with cursor 101; later run gets seedSeq=2
  // and commits 101 (or 102 if recovery already happened).
  // Sequence: lost computes 101 (seq1, not committed); later computes — if lost not
  // recovered, cursor still empty so later also gets 101 (seq2) and commits 101.
  // Then recover lost with seq1 < 2 → must not roll back.
  // Then next run should be 102.
  assert.equal(later.seeds['8'].value, 101)

  mockQueue.queue_pending = [[1, 'p-seed-lost', {}, {
    dsh_session_id: seedSession,
    dsh_submission_id: lostSubId,
  }, []]]
  const recoveredOld = parse(await seedScope.tools.get('comfyui_progress').execute({ submissionId: lostSubId }, execOf(seedSession)))
  assert.equal(recoveredOld.status, 'recovered')
  assert.equal(recoveredOld.prompt_id, 'p-seed-lost')

  promptIdToReturn = 'p-seed-next'
  const afterRecover = parse(await seedScope.tools.get('comfyui_run').execute({}, execOf(seedSession)))
  assert.equal(afterRecover.seeds['8'].value, 102, 'delayed recovery of older submission must not roll the cursor back')

  // Immediate recovery advances the cursor.
  promptIdToReturn = 'p-seed-immed'
  dropPromptResponse = true
  queueDroppedPrompt = true
  const immed = parse(await seedScope.tools.get('comfyui_run').execute({}, execOf(seedSession)))
  assert.equal(immed.status, 'recovered')
  assert.equal(immed.prompt_id, 'p-seed-immed')
  assert.equal(immed.seeds['8'].value, 103)
  dropPromptResponse = false
  queueDroppedPrompt = false
  promptIdToReturn = 'p-seed-after-immed'
  mockQueue.queue_pending = []
  const afterImmed = parse(await seedScope.tools.get('comfyui_run').execute({}, execOf(seedSession)))
  assert.equal(afterImmed.seeds['8'].value, 104, 'immediate recovery must advance the increment cursor')

  // Concurrent progress lookups share one recovery (same promptId, one claim).
  const raceSession = 's-single-flight'
  const raceScope = addAgent(host, raceSession)
  assert.equal((await host.fetches.get('/api/comfyui/state').fetch(new Request(
    'http://127.0.0.1/api/comfyui/state',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sessionId: raceSession,
        revision: 1,
        workflow: { nodes: [{ id: 1, type: 'EmptyImage' }], links: [] },
        prompt: { 1: { class_type: 'EmptyImage', inputs: { width: 8, height: 8, batch_size: 1, color: 0 } } },
        clientId: 'flight-client',
      }),
    },
  ))).status, 200)
  promptIdToReturn = 'p-flight'
  dropPromptResponse = true
  const flightUnknown = parse(await raceScope.tools.get('comfyui_run').execute({}, execOf(raceSession)))
  assert.equal(flightUnknown.status, 'submission_unknown')
  dropPromptResponse = false
  mockQueue.queue_pending = [[1, 'p-flight', {}, {
    dsh_session_id: raceSession,
    dsh_submission_id: flightUnknown.submissionId,
  }, []]]
  const [a, b] = await Promise.all([
    raceScope.tools.get('comfyui_progress').execute({ submissionId: flightUnknown.submissionId }, execOf(raceSession)).then(parse),
    raceScope.tools.get('comfyui_progress').execute({ submissionId: flightUnknown.submissionId }, execOf(raceSession)).then(parse),
  ])
  assert.equal(a.status, 'recovered')
  assert.equal(b.status, 'recovered')
  assert.equal(a.prompt_id, 'p-flight')
  assert.equal(b.prompt_id, 'p-flight')
  assert.equal(queuedBodies.filter(body => body?.extra_data?.dsh_submission_id === flightUnknown.submissionId).length, 1, 'must not resubmit')

  mockQueue.queue_pending = []
  mockQueue.queue_running = []
  promptIdToReturn = 'p1'
  dropPromptResponse = false
  if (host.__comfyuiObjectInfoCache) host.__comfyuiObjectInfoCache.testHoldMs = 0
}




{
  // Worker B smoke coverage: FRONTEND_NODE_INFO, complex comfyui_edit schema,
  // groups & node titles in comfyui_graph_read, objectInfoCache invalidation,
  // comfyui_library template enum, and interrupted run note.
  const bSession = 's-worker-b'
  const bScope = addAgent(host, bSession)
  assert.equal((await host.fetches.get('/api/comfyui/state').fetch(new Request(
    'http://127.0.0.1/api/comfyui/state',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sessionId: bSession,
        revision: 1,
        workflow: {
          nodes: [
            { id: 1, type: 'EmptyImage', title: 'Base Canvas', pos: [10, 20], size: [200, 120] },
          ],
          links: [],
          groups: [
            { id: 5, title: 'Stage 1', bounding: [0, 0, 260, 180], color: '#3f789e' },
          ],
        },
        prompt: { 1: { class_type: 'EmptyImage', inputs: { width: 8, height: 8, batch_size: 1, color: 0 } } },
        clientId: 'worker-b-client',
      }),
    },
  ))).status, 200)

  // 1. FRONTEND_NODE_INFO via comfyui_node_info (exact + search)
  const noteInfo = parse(await bScope.tools.get('comfyui_node_info').execute({ type: 'Note' }, execOf(bSession)))
  assert.equal(noteInfo.frontendOnly, true)
  assert.equal(noteInfo.input.required.text[0], 'STRING')
  const mdNoteInfo = parse(await bScope.tools.get('comfyui_node_info').execute({ type: 'MarkdownNote' }, execOf(bSession)))
  assert.equal(mdNoteInfo.frontendOnly, true)
  const noteSearch = parse(await bScope.tools.get('comfyui_node_info').execute({ search: 'note' }, execOf(bSession)))
  assert.ok(noteSearch.matches.includes('Note'))
  assert.ok(noteSearch.matches.includes('MarkdownNote'))

  // 2. comfyui_edit schema ops & properties + comfyui_library template enum
  const editOps = bScope.tools.get('comfyui_edit').parameters.properties.operations.items
  for (const op of ['set_title', 'set_mode', 'add_group', 'update_group', 'remove_group']) {
    assert.ok(editOps.properties.op.enum.includes(op), `comfyui_edit missing op ${op}`)
  }
  for (const prop of ['title', 'size', 'color', 'group', 'nodes', 'padding', 'mode']) {
    assert.ok(prop in editOps.properties, `comfyui_edit missing property ${prop}`)
  }
  assert.equal('fontSize' in editOps.properties, false)
  const librarySchema = bScope.tools.get('comfyui_library').parameters
  assert.ok(librarySchema.properties.action.enum.includes('template'))
  assert.ok(librarySchema.properties.action.enum.includes('templates'))
  assert.ok(!librarySchema.required.includes('id'))

  // 3. groups in comfyui_graph_read (semantic & layout) and node title in layout
  const semRead = parse(await bScope.tools.get('comfyui_graph_read').execute({}, execOf(bSession)))
  assert.deepEqual(semRead.groups, [{ id: 5, title: 'Stage 1', bounding: [0, 0, 260, 180], color: '#3f789e' }])
  const layRead = parse(await bScope.tools.get('comfyui_graph_read').execute({ layout: true }, execOf(bSession)))
  assert.equal(layRead.nodes[0].title, 'Base Canvas')
  assert.deepEqual(layRead.groups, [{ id: 5, title: 'Stage 1', bounding: [0, 0, 260, 180], color: '#3f789e' }])

  // 4. objectInfoCache invalidation on checkDependencies and upload
  host.__comfyuiObjectInfoCache.at = Date.now()
  host.__comfyuiObjectInfoCache.data = { EmptyImage: {} }
  await bScope.tools.get('comfyui_workflow_check').execute({}, execOf(bSession))
  assert.equal(host.__comfyuiObjectInfoCache.at, 0, 'checkDependencies should invalidate objectInfoCache')

  host.__comfyuiObjectInfoCache.at = Date.now()
  const uploadRes = await host.fetches.get('/api/comfyui/library').fetch(new Request(
    'http://127.0.0.1/api/comfyui/library?action=upload&file=sample.png',
    { method: 'POST', body: new Uint8Array([137, 80, 78, 71]) },
  ))
  assert.equal(uploadRes.status, 200)
  assert.equal(host.__comfyuiObjectInfoCache.at, 0, 'library upload should invalidate objectInfoCache')

  // 5. The history confirms an interruption but does not identify the caller.
  promptIdToReturn = 'p-interrupted'
  mockHistory['p-interrupted'] = {
    status: { status_str: 'error', messages: [['execution_interrupted', { node_id: '1' }]] },
    outputs: {},
  }
  const interruptedRun = parse(await bScope.tools.get('comfyui_run').execute({ wait: true, timeoutMs: 5000 }, execOf(bSession)))
  assert.equal(interruptedRun.prompt_id, 'p-interrupted')
  assert.equal(interruptedRun.cancelled, true)
  assert.equal(interruptedRun.interrupted, true)
  assert.equal('interruptedByUser' in interruptedRun, false)
  assert.doesNotMatch(interruptedRun.note, /top bar|user interrupted/i)
  assert.match(interruptedRun.note, /do not resubmit automatically/i)
  delete mockHistory['p-interrupted']
  promptIdToReturn = 'p1'
}

await new Promise(resolve => upstream.close(resolve))
const offline = parse(await s1Again.tools.get('comfyui_status').execute({}, execOf('s1')))
const offlineUpstream = diagnosticRow(offline, 'upstream')
assert.equal(offlineUpstream.ok, false)
assert.ok(offlineUpstream.detail.length > 0)
assert.ok(offlineUpstream.action, 'a failed upstream carries the next step')
assert.equal(diagnosticRow(offline, 'frontend').ok, true, 'an unknown frontend is not an error')
assert.equal(diagnosticRow(offline, 'supervisor').ok, false, 'nothing is serving and nothing is managed')

host.dispose()
host2.dispose()


console.log('host smoke test passed')

await new Promise(resolve => proxyServer.close(resolve))
