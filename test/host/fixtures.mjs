/**
 * Shared fixtures for the Host smoke test (test/host-smoke.mjs).
 *
 * One mock ComfyUI upstream, one Host stand-in wired to the real plugin entry,
 * and the fake storage, attachments and LLM services every feature module
 * drives. The feature modules under test/host/ import these live bindings;
 * test/host-smoke.mjs owns the run order. No browser or real ComfyUI starts.
 */
import assert from 'node:assert/strict'
import http from 'node:http'
import { apply } from '../../index.js'
import { createUserdata } from '../userdata.mjs'

/**
 * Ports come as a contiguous block of five so several checkouts can run the
 * suite at once: `DSH_COMFYUI_TEST_PORT=19188 npm test`. The default block is
 * the historical one.
 */
const PORT_BASE = Number(process.env.DSH_COMFYUI_TEST_PORT ?? 18188)
if (!Number.isSafeInteger(PORT_BASE) || PORT_BASE < 1024 || PORT_BASE > 65531) {
  throw new Error(`DSH_COMFYUI_TEST_PORT must leave five free ports (1024-65531), got ${String(process.env.DSH_COMFYUI_TEST_PORT)}`)
}
export const UPSTREAM_PORT = PORT_BASE
export const PROXY_PORT = PORT_BASE + 1
export const PANEL_SERVICE_PORT = PORT_BASE + 2
export const SUPERVISOR_PORT = PORT_BASE + 3
export const ATTACHED_PORT = PORT_BASE + 4

export const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

export const owner = { principal: { kind: 'owner' }, signal: new AbortController().signal }

// Hosts restart and tools are registered per session. One call in any instance
// covers that handler, even if another instance registers it again later.
/** @type {Set<string>} */
export const registered = new Set()
/** @type {Set<string>} */
export const invoked = new Set()

/** One Host stand-in: routes, tools, agents, and a shared storage medium. */
export function createHost(storage, services = new Map()) {
  const routes = new Map()
  const fetches = new Map()
  const handlers = new Map()
  const agents = new Map()
  const turns = new Map()
  const disposers = []
  const host = {
    routes,
    fetches,
    agents,
    /** Per-session lastTurn that the stubbed agents service projects, like the real registry. */
    turns,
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
      fetch: {
        register(route) {
          const { path } = route
          assert.equal(route.requestBody, 'buffered', `${path} must set requestBody: 'buffered', including GET`)
          registered.add(path)
          fetches.set(path, {
            ...route,
            fetch(request, ...args) {
              assert.equal(new URL(request.url).pathname, path)
              invoked.add(path)
              return route.fetch(request, ...args)
            },
          })
          return async () => {}
        },
      },
    },
    on(event, handler) {
      const list = handlers.get(event) ?? []
      list.push(handler)
      handlers.set(event, list)
      return () => {}
    },
    get(name) {
      if (name === 'agents') {
        return {
          get: id => agents.get(id),
          list: () => [...agents.values()],
          turnBoundaryOf: session => ({ lastTurn: turns.get(session?.id) ?? 0 }),
        }
      }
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
        registered.add(tool.name)
        tools.set(tool.name, {
          ...tool,
          execute(...args) {
            invoked.add(tool.name)
            return tool.execute(...args)
          },
        })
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

export function addAgent(host, sessionId) {
  const scope = agentScope(sessionId)
  const agent = { id: sessionId, session: { id: sessionId }, ctx: scope.ctx }
  host.agents.set(sessionId, agent)
  host.emit('agent/created', { agent })
  return scope
}

/** Storage medium shared across Host instances, like the JSON backend file. */
export function createStorage(state = { sessions: new Map(), workflows: new Map(), settings: new Map(), desk: new Map(), run_owners: new Map() }) {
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
            if (name === 'run_owners' && mock.failRunOwnerPuts > 0) {
              mock.failRunOwnerPuts -= 1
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

export const execOf = sessionId => ({
  agent: {
    session: { id: sessionId },
    options: { provider: 'mock-llm', model: 'mock-vision' },
  },
  signal: new AbortController().signal,
})
export const parse = value => JSON.parse(value.text)
/** The diagnostics row for one layer, or undefined when the report has no such row. */
export const diagnosticRow = (report, layer) => report.diagnostics.find(row => row.layer === layer)

// ── Mock ComfyUI upstream ─────────────────────────────────────────────────

/** Mutable knobs and recorded requests for the mock ComfyUI upstream. */
export const mock = {
  /** Bodies the proxy forwarded to /prompt, newest last. */
  queuedBodies: [],
  /** Bodies the proxy forwarded to /interrupt, newest last. */
  interruptedBodies: [],
  /** Bodies the proxy forwarded to a queue delete, newest last. */
  deletedQueueBodies: [],
  /** Cookie headers the proxy forwarded, newest last. */
  upstreamCookies: [],
  /** Authorization headers the proxy forwarded, newest last. */
  upstreamAuthorizations: [],
  /** What the mock reports from /queue; the tracker test scripts a run here. */
  queue: { queue_running: [], queue_pending: [] },
  /** When false, a queue delete is acknowledged but the prompt stays queued. */
  removeDeletedPrompts: true,
  /** Optional hook invoked after a successful /interrupt, before the response ends. */
  afterInterrupt: null,
  /** What the mock reports from /history/{id}; the tracker test adds the settled run. */
  history: {
    p1: { status: { status_str: 'success', completed: true, messages: [] }, outputs: {} },
  },
  /** The prompt id the next /prompt call returns. */
  promptId: 'p1',
  /** When true, /prompt accepts the body then drops the connection so the Host sees a lost response. */
  dropPromptResponse: false,
  /** When true with dropPromptResponse, put the dropped prompt on the queue for immediate recovery. */
  queueDroppedPrompt: false,
  /** When > 0, /object_info waits this many ms before responding (once). */
  slowObjectInfoMs: 0,
  /** Queue number the next /prompt call returns. ComfyUI does not send create_time here. */
  promptNumber: 1,
  /** Partial validation errors the upstream includes in an accepted response. */
  promptNodeErrors: {},
  /** How many durable run-owner puts should fail before succeeding again. */
  failRunOwnerPuts: 0,
  /** Prompt ids read from /history, in order. */
  historyReads: [],
  /** The frontend version the mock /system_stats reports; one test changes it. */
  frontendVersion: '1.61.13',
  /** Query parameters the mock received on /view, newest last. */
  viewRequests: [],
}

/** A real 1x1 PNG, so the attachment stand-in receives decodable bytes. */
export const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)
export const mockUserdata = createUserdata()
export const { files: userdataFiles, writes: userdataWrites } = mockUserdata
/** The workflow file seeded at `workflows/a.json`. */
export const SEEDED_WORKFLOW = {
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

export const upstream = http.createServer((req, res) => {
  mock.upstreamCookies.push(req.headers.cookie ?? '')
  mock.upstreamAuthorizations.push(req.headers.authorization ?? '')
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
          { name: 'comfyui-frontend-package', installed: mock.frontendVersion, required: '1.61.13' },
        ],
      },
    }))
    return
  }
  if (req.url.startsWith('/view')) {
    const url = new URL(req.url, 'http://127.0.0.1')
    mock.viewRequests.push(Object.fromEntries(url.searchParams))
    res.writeHead(200, { 'content-type': 'image/png', 'content-length': PNG_BYTES.length })
    res.end(PNG_BYTES)
    return
  }
  if (req.url === '/prompt' && req.method === 'POST') {
    const chunks = []
    req.on('data', chunk => chunks.push(chunk))
    req.on('end', () => {
      try {
        mock.queuedBodies.push(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        mock.queuedBodies.push(null)
      }
      if (mock.dropPromptResponse) {
        mock.dropPromptResponse = false
        if (mock.queueDroppedPrompt) {
          mock.queueDroppedPrompt = false
          const body = mock.queuedBodies.at(-1)
          const promptId = mock.promptId
          if (body && typeof body === 'object') {
            mock.queue.queue_pending = [[1, promptId, body.prompt ?? {}, body.extra_data ?? {}, []]]
          }
        }
        res.destroy()
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ prompt_id: mock.promptId, number: mock.promptNumber, node_errors: mock.promptNodeErrors }))
    })
    return
  }
  if (req.url === '/interrupt' && req.method === 'POST') {
    const chunks = []
    req.on('data', chunk => chunks.push(chunk))
    req.on('end', () => {
      try {
        mock.interruptedBodies.push(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        mock.interruptedBodies.push(null)
      }
      mock.afterInterrupt?.(mock.interruptedBodies.at(-1))
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('{}')
    })
    return
  }
  if (requestPath.startsWith('/assets/')) {
    const status = requestPath === '/assets/missing-abc123.js' ? 404
      : requestPath === '/assets/error-abc123.js' ? 500
        : requestPath === '/assets/partial-abc123.js' ? 206
          : 200
    const type = requestPath === '/assets/fallback-abc123.js' ? 'text/html'
      : requestPath.endsWith('.json') ? 'application/json' : 'text/javascript'
    const cache = requestPath === '/assets/private-abc123.js' ? 'private, no-cache' : 'no-store'
    res.writeHead(status, { 'content-type': type, 'cache-control': cache })
    res.end('')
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
    if (mock.slowObjectInfoMs > 0) {
      const wait = mock.slowObjectInfoMs
      mock.slowObjectInfoMs = 0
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
      mock.deletedQueueBodies.push(body)
      if (mock.removeDeletedPrompts && Array.isArray(body?.delete)) {
        const ids = new Set(body.delete)
        const keep = entry => !Array.isArray(entry) || !ids.has(entry[1])
        // ComfyUI's queue delete drops a waiting prompt only. A running prompt
        // stays, and the delete does not write history.
        mock.queue.queue_pending = mock.queue.queue_pending.filter(keep)
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('{}')
    })
    return
  }
  if (req.url === '/queue') {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(mock.queue))
    return
  }
  if (req.url.startsWith('/history/')) {
    const promptId = decodeURIComponent(req.url.slice('/history/'.length))
    mock.historyReads.push(promptId)
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(mock.history[promptId] === undefined ? {} : { [promptId]: mock.history[promptId] }))
    return
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
  res.end('<!doctype html><title>mock comfy</title><div id="ok">mock</div>')
})

await new Promise(resolve => { upstream.listen(UPSTREAM_PORT, '127.0.0.1', () => { resolve(undefined) }) })

// ── Host stand-in wired to the plugin entry ───────────────────────────────

export const storage = createStorage()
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

export const host = createHost(storage)
export const restoredScope = addAgent(host, 's-restored')
apply(host, { upstream: `http://127.0.0.1:${UPSTREAM_PORT}`, prefix: '/comfyui' })
await delay(50)

export const proxy = host.routes.get('/comfyui')
export const upgrade = host.routes.get('upgrade:/comfyui/ws')
/** The peer handed to the next proxied request; the proxy test swaps it per case. */
export const proxyPeer = { current: /** @type {typeof owner | undefined} */ (undefined) }
export const proxyServer = http.createServer((req, res) => proxy.handler(req, res, proxyPeer.current))
await new Promise(resolve => { proxyServer.listen(PROXY_PORT, '127.0.0.1', () => { resolve(undefined) }) })

/** The UI graph most session tests sync; it is not shared mutable state. */
export const workflow = {
  nodes: [
    { id: 7, type: 'KSampler', title: 'Sampler', pos: [420, 40], size: [315, 262], inputs: [{ name: 'model', link: 1 }], outputs: [{ name: 'LATENT' }] },
    { id: 4, type: 'UNETLoader', title: 'UNETLoader', pos: [0, 40], size: [340, 82], inputs: [], outputs: [{ name: 'MODEL' }] },
  ],
  links: [[1, 4, 0, 7, 0, 'MODEL']],
}
export const semantic = {
  nodes: [
    { id: 7, type: 'KSampler', title: 'Sampler', widgets: { steps: 12, cfg: 2.5, sampler_name: 'euler' }, inputs: { model: '4:0' } },
    { id: 4, type: 'UNETLoader', widgets: { unet_name: 'qwen.safetensors' }, inputs: {} },
  ],
  linkCount: 1,
  selection: [7],
}

/** Output images the mock reports, in ComfyUI order. */
export const OUTPUT_IMAGES = [
  { filename: 'dsh-run_0001_.png', subfolder: '', type: 'output' },
  { filename: 'dsh-run_0002_.png', subfolder: 'batch', type: 'output' },
  { filename: 'dsh-run_0003_.png', subfolder: '', type: 'temp' },
  { filename: 'dsh-run_0004_.png', subfolder: '', type: 'output' },
  { filename: 'dsh-run_0005_.png', subfolder: '', type: 'output' },
  { filename: 'dsh-run_0006_.png', subfolder: '', type: 'output' },
]

// ── Attachment and model stand-ins ────────────────────────────────────────

export const savedImages = []
export const fakeAttachments = {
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
export const fakeLlm = {
  inputModalities: ['text', 'image'],
  async resolveModelInfo() { return { inputModalities: fakeLlm.inputModalities } },
}
