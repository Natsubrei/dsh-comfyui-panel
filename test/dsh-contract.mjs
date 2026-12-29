#!/usr/bin/env node
/**
 * Contract test against the real Harness runtime.
 *
 * `host-smoke.mjs` fakes the Host, so it cannot catch an invalid Fetch route,
 * a tool schema the registry rejects, or a digest registered outside the
 * agent's scope. This test mounts the plugin next to the real Cordis context,
 * `ToolRuntime`, `SystemPrompt`, and `HostConnectionService`, then drives the
 * public routes and tools the panel and model use.
 *
 * Set DSH_ROOT to a built checkout or the directory of an installed
 * @deepseek-ai/dsh CLI. No profile or model provider is loaded.
 * Named workflows use an in-memory ComfyUI userdata mock on a random port,
 * so this file never touches a ComfyUI process on the machine.
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createUserdata } from './userdata.mjs'

const here = import.meta.dirname
const root = resolve(process.env.DSH_ROOT ?? join(here, '..', '..', 'deepseek-harness'))

const requireDSH = createRequire(join(root, 'package.json'))
const manifest = existsSync(join(root, 'package.json')) ? requireDSH('./package.json') : null
const cli = manifest?.name === '@deepseek-ai/dsh'
assert.ok(cli || existsSync(join(root, 'packages/core/tools/lib/index.js')),
  `Set DSH_ROOT to an installed @deepseek-ai/dsh or built checkout, got ${root}`)
const ENTRIES = cli ? {
  cordis: 'cordis',
  scope: 'dsh-scope',
  systemPrompt: 'dsh-system-prompt',
  tools: 'dsh-tools',
  executor: 'dsh-tool-executor-native',
  connection: 'dsh-client-connection',
} : {
  cordis: 'vendor/cordis/lib/index.js',
  scope: 'packages/core/scope/lib/index.js',
  systemPrompt: 'packages/core/system-prompt/lib/index.js',
  tools: 'packages/core/tools/lib/index.js',
  executor: 'packages/core/tool-executor-native/lib/index.js',
  connection: 'packages/client/connection/lib/index.js',
}

const load = async entry => {
  const file = cli ? requireDSH.resolve(`@deepseek-ai/${entry}`) : join(root, entry)
  return import(pathToFileURL(file).href)
}

console.log('Testing DSH', root, cli ? manifest.version : 'checkout')

const { Context } = await load(ENTRIES.cordis)
const { createScope } = await load(ENTRIES.scope)
const { default: SystemPrompt, renderContextSnapshot } = await load(ENTRIES.systemPrompt)
const { default: ToolRuntime } = await load(ENTRIES.tools)
const { HostConnectionService, ConnectionAuthentication } = await load(ENTRIES.connection)
const { apply, inject } = await import(pathToFileURL(join(here, '..', 'index.js')).href)

// Exercise the shipped browser bundle under Cordis, without a browser or a
// profile. DSH 0.3 publishes SlotCore separately from the Web shell.
async function checkSidebar() {
  const { mod } = await import('./client/harness.mjs')
  const client = new Context()
  /** @type {any} */
  let core
  if (cli && manifest.version.startsWith('0.3.')) {
    window.__ModuleLoader__.load = module => { core = new (module.factory(requireDSH).SlotCore)() }
    await load('dsh-client-ui-slots/client')
    core.register({ name: 'root', children: { 'sidebar.panellist': { kind: 'list' }, main: { kind: 'keyed' } } }, () => null)
  }
  const entries = new Map()
  client.provide('locale', { bind: () => key => key, register: () => () => {} })
  client.provide('slots', {
    inject: (_name, fn) => fn(),
    register(options, component) {
      assert.equal(typeof component, 'function')
      const dispose = core?.register(options, component)
      entries.set(options.name, options)
      return () => { dispose?.(); entries.delete(options.name) }
    },
  })
  const fiber = client.plugin(Object.assign(inner => mod.apply(inner), { inject: ['slots', 'locale'] }))
  await fiber.await()
  assert.equal(entries.get('sidebar.panellist')?.id, 'comfyui')
  assert.equal(entries.get('main')?.key, 'comfyui')
  if (core) assert.equal(core.entriesOfSlot('sidebar.panellist').length, 1)
  await fiber.dispose()
  assert.equal(entries.size, 0)
  if (core) assert.equal(core.entriesOfSlot('sidebar.panellist').length, 0)
  delete globalThis.window
}

const SESSION_ID = 'contract-session'
const WORKFLOW = {
  last_node_id: 2,
  last_link_id: 1,
  nodes: [
    {
      id: 1,
      type: 'CheckpointLoaderSimple',
      pos: [0, 0],
      size: [320, 100],
      flags: {},
      order: 0,
      mode: 0,
      inputs: [],
      outputs: [{ name: 'MODEL', type: 'MODEL', links: [1] }],
      properties: {},
      widgets_values: ['model.safetensors'],
    },
    {
      id: 2,
      type: 'KSampler',
      pos: [400, 0],
      size: [320, 250],
      flags: {},
      order: 1,
      mode: 0,
      inputs: [{ name: 'model', type: 'MODEL', link: 1 }],
      outputs: [],
      properties: {},
      widgets_values: [42, 'fixed', 6, 1, 'euler', 'normal', 1],
    },
  ],
  links: [[1, 1, 0, 2, 0, 'MODEL']],
  groups: [],
  config: {},
  extra: {},
  version: 0.4,
}

/** A one-node UI workflow, distinct from the two-node session graph. */
const IMPORT_WORKFLOW = {
  last_node_id: 1,
  last_link_id: 0,
  nodes: [
    {
      id: 1,
      type: 'KSampler',
      pos: [0, 0],
      size: [320, 250],
      flags: {},
      order: 0,
      mode: 0,
      inputs: [],
      outputs: [],
      properties: {},
      widgets_values: [42, 'fixed', 6, 1, 'euler', 'normal', 1],
    },
  ],
  links: [],
  groups: [],
  config: {},
  extra: {},
  version: 0.4,
}

// ── A real Host, with the few facilities a test Host cannot provide ─────────

const ctx = new Context()

if (SystemPrompt.inject?.includes('sessionProjections')) {
  const { SessionDataService } = await load('dsh-session-data')
  const { SessionProjectionRegistry } = await load('dsh-session-projection')
  await ctx.plugin(SessionDataService).await()
  await ctx.plugin(SessionProjectionRegistry).await()
}
await ctx.plugin(SystemPrompt, {}).await()
await ctx.plugin(ToolRuntime).await()

// DSH 0.1 has built-in dispatch, 0.2 an executor and 0.3 a root registry.
const singleCall = cli && manifest.version.startsWith('0.1.')
const schemas = (owner = undefined) => ctx.tools.schemas ? ctx.tools.schemas(owner) : ctx.tools.getAll(owner)
let executorFiber
if (!singleCall) {
  const executorModule = await load(ctx.tools.setRoot ? 'dsh-tool-registry-native' : ENTRIES.executor)
  executorFiber = ctx.plugin(Object.assign(
    inner => { executorModule.apply(inner) },
    { inject: executorModule.inject },
  ))
  await executorFiber.await()
}

const connectionFiber = ctx.plugin(inner => {
  if (ConnectionAuthentication) {
    new ConnectionAuthentication(inner)
    inner.inject(['connection.authentication'], child => { new HostConnectionService(child, []) })
  } else {
    new HostConnectionService(inner, [], {})
  }
})
await connectionFiber.await()
assert.ok(ctx.connection !== undefined, 'HostConnectionService should provide `connection`')

ctx.provide('webServer', {
  register: () => () => {},
  registerUpgrade: () => () => {},
})

/** sessionId -> tableName -> Map. Mirrors the domain KV surface the store uses. */
const tables = new Map([
  ['sessions', new Map()],
  ['workflows', new Map()],
  ['settings', new Map()],
  ['desk', new Map()],
  ['run_owners', new Map()],
])
/** @type {any} */
let openedSpec
ctx.provide('storageDomain', {
  async open(spec) {
    openedSpec = spec
    return {
      table(name) {
        const table = tables.get(name)
        if (table === undefined) throw new Error(`unknown table ${JSON.stringify(name)}`)
        return {
          get: key => table.get(key),
          entries: () => [...table.entries()],
          get size() { return table.size },
          async put(key, value) { table.set(key, value) },
          async delete(key) { table.delete(key) },
        }
      },
      async close() {},
    }
  },
})

// The agent stand-in carries a real scope: the plugin registers tools through
// `agent.ctx`, and `ToolRuntime` resolves that same key back to the scope.
const agent = { id: SESSION_ID }
/** @type {any} */
let scope
const scopeFiber = ctx.plugin(Object.assign(
  inner => { scope = createScope(inner, agent) },
  { inject: ['tools', 'systemPrompt'] },
))
await scopeFiber.await()
agent.ctx = scope.ctx
ctx.provide('agents', { get: id => (id === SESSION_ID ? agent : undefined) })

const userdata = createUserdata()
const server = createServer((req, res) => {
  if (!userdata.handle(req, res, new URL(req.url, 'http://localhost'))) res.writeHead(404).end()
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
server.unref()
const address = server.address()
assert.ok(address && typeof address !== 'string')
const pluginFiber = ctx.plugin(Object.assign(inner => apply(inner, {
  upstream: `http://127.0.0.1:${address.port}`,
  prefix: '/comfyui',
}), { inject }))
await pluginFiber.await()

const shared = ctx.connection.createSharedFetchHandler('/api')
const post = (path, body) => shared.fetch(new Request(`http://host${path}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
}), ctx.connection.browserPeer)

/**
 * Run one tool through the real native executor.
 * @param {string} name - registered tool name.
 * @param {Record<string, unknown>} args - tool arguments.
 * @param {string} callId - correlation id for the batch.
 * @param {AbortSignal} [signal] - cancellation or the default test budget.
 * @returns {Promise<any>} the canonical execution result.
 */
async function callTool(name, args, callId, signal = AbortSignal.timeout(5000)) {
  const result = singleCall ? await ctx.tools.execute({ name, arguments: args, callId, agent, signal }) : (await ctx.tools.execute({
    calls: [{ type: 'tool-call', id: callId, name, arguments: JSON.stringify(args) }],
    signal,
    agent,
  })).results[0]?.result
  assert.ok(result !== undefined, `${name} should settle`)
  if (result.isError) {
    const text = result.content.map(part => part.text ?? '').join('')
    throw new Error(`${name} failed: ${text}`)
  }
  return result
}

/** @param {any} result - a successful native tool result. */
function toolJson(result) {
  return JSON.parse(result.content.find(part => part.type === 'text')?.text)
}

let tempDir
let workflowDir
try {
  await checkSidebar()
  // ── Routes are accepted by the real Connection service ───────────────────
  // Reaching this point means every `connection.fetch.register` path is a
  // valid exact route under `/api`; the previous ad-hoc invalid path failed
  // exactly here, at install time.

  // ── Panel → Host workflow sync ───────────────────────────────────────────
  const synced = await post('/api/comfyui/state', {
    sessionId: SESSION_ID,
    revision: 7,
    workflow: WORKFLOW,
    prompt: { '1': { class_type: 'CheckpointLoaderSimple', inputs: {} } },
  })
  assert.equal(synced.status, 200, 'state POST should be routed')
  const syncBody = await synced.json()
  assert.equal(syncBody.ok, true)
  assert.equal(syncBody.nodes, 2)
  assert.equal(syncBody.links, 1)

  const readBack = await shared.fetch(new Request(
    `http://host/api/comfyui/state?sessionId=${SESSION_ID}`,
  ), ctx.connection.browserPeer)
  const readBody = await readBack.json()
  assert.equal(readBody.found, true)
  assert.equal(readBody.nodes, 2)

  // ── Tools are accepted by the real registry and scoped to the session ────
  const expected = [
    'comfyui_cancel',
    'comfyui_edit',
    'comfyui_graph_read',
    'comfyui_library',
    'comfyui_media',
    'comfyui_node_info',
    'comfyui_outputs',
    'comfyui_progress',
    'comfyui_run',
    'comfyui_screenshot',
    'comfyui_status',
    'comfyui_workflow_check',
    'comfyui_workflow_close',
    'comfyui_workflow_export',
    'comfyui_workflow_import',
    'comfyui_workflow_list',
    'comfyui_workflow_load',
    'comfyui_workflow_save',
    'comfyui_workflow_switch',
  ]
  assert.deepEqual(schemas(agent).map(tool => tool.name).sort(), expected)
  const definitions = Object.fromEntries(schemas(agent).map(tool => [tool.name, tool]))
  assert.equal(definitions.comfyui_workflow_load?.parameters?.properties?.source, undefined)
  assert.equal(definitions.comfyui_workflow_save?.parameters?.properties?.overwrite?.type, 'boolean')
  assert.equal(definitions.comfyui_workflow_import?.parameters?.properties?.overwrite?.type, 'boolean')
  assert.deepEqual(schemas().map(tool => tool.name), [],
    'ComfyUI tools must not leak into the global registry')
  const outsider = { id: 'someone-else' }
  assert.deepEqual(schemas(outsider).map(tool => tool.name), [],
    'ComfyUI tools must not leak into another session')

  const graphResult = await callTool('comfyui_graph_read', {}, 'contract-graph-read')
  const graphText = graphResult.content.find(part => part.type === 'text')?.text
  assert.equal(typeof graphText, 'string', 'comfyui_graph_read should return text')
  const graph = JSON.parse(graphText)
  assert.equal(graph.nodes.length, 2)
  assert.equal(graph.projectedFrom, 'workflow')
  assert.deepEqual(graph.nodes.map(node => node.type), ['CheckpointLoaderSimple', 'KSampler'])

  // The workflow file tools resolve paths against the session workspace. The
  // agent object is mutable and the tool executor reads
  // `exec.agent.session.header.cwd`, so the test can give it a temp one.
  workflowDir = await mkdtemp(join(tmpdir(), 'dsh-comfyui-workflows-'))
  agent.session = { id: SESSION_ID, header: { cwd: workflowDir } }

  // Exercise both directions through the real tool executor and panel routes.
  const savedWorkflow = toolJson(await callTool('comfyui_workflow_save', { name: 'contract' }, 'contract-workflow-save'))
  assert.equal(savedWorkflow.saved, 'contract')
  assert.equal(savedWorkflow.replaced, false)
  assert.equal(tables.get('workflows').size, 0)
  await assert.rejects(callTool('comfyui_workflow_save', { name: 'contract' }, 'contract-workflow-save-exists'), /already exists/i)
  const replacedWorkflow = toolJson(await callTool(
    'comfyui_workflow_save', { name: 'contract', overwrite: true }, 'contract-workflow-save-overwrite',
  ))
  assert.equal(replacedWorkflow.replaced, true)

  const libraryResponse = await post('/api/comfyui/library', { action: 'local', sessionId: SESSION_ID })
  assert.equal(libraryResponse.status, 200)
  const libraryBody = await libraryResponse.json()
  assert.deepEqual(libraryBody.items, [{ name: 'contract' }])
  assert.equal('legacy' in libraryBody, false)
  assert.equal('legacyWarning' in libraryBody, false)
  const previewResponse = await post('/api/comfyui/library', {
    action: 'preview', sessionId: SESSION_ID, name: 'contract',
  })
  assert.equal(previewResponse.status, 200)
  const previewBody = await previewResponse.json()
  assert.equal(previewBody.source, undefined)
  assert.deepEqual(previewBody.workflow, WORKFLOW)
  await assert.rejects(callTool('comfyui_library', { action: 'inspect', versionId: -1 }, 'contract-library'), /versionId/)

  // Historical DSH workflow rows may remain in storage, but the panel API no
  // longer lists or reads them. The model tool must not gain action "legacy".
  const legacyRecord = {
    name: 'kept',
    workflow: IMPORT_WORKFLOW,
    revision: 3,
    nodes: 1,
    links: 0,
    sourceSessionId: 'retired',
    createdAt: 5,
    updatedAt: 9,
  }
  tables.get('workflows').set('kept', legacyRecord)
  const legacyList = await post('/api/comfyui/library', { action: 'local', sessionId: SESSION_ID })
  assert.equal(legacyList.status, 200)
  const legacyListBody = await legacyList.json()
  assert.equal('legacy' in legacyListBody, false)
  assert.equal('legacyWarning' in legacyListBody, false)
  assert.ok(legacyListBody.items.some(item => item.name === 'contract'))
  const legacyRead = await post('/api/comfyui/library', {
    action: 'legacy', sessionId: SESSION_ID, name: 'kept', workflow: { nodes: [] },
  })
  assert.equal(legacyRead.status, 400)
  assert.match((await legacyRead.json()).error, /Unknown library action/u)
  assert.equal(tables.get('workflows').get('kept'), legacyRecord)
  assert.equal(tables.get('workflows').size, 1)
  assert.equal(definitions.comfyui_library?.parameters?.properties?.action?.enum?.includes('legacy'), false)
  await assert.rejects(callTool('comfyui_library', { action: 'legacy', name: 'kept' }, 'contract-library-legacy-tool'))
  assert.equal(tables.get('workflows').get('kept'), legacyRecord)

  // ── Workflow files: export and import write real files in the workspace ──
  const exportPath = join(workflowDir, 'contract.json')
  const exportedResult = await callTool(
    'comfyui_workflow_export',
    { name: 'contract', path: exportPath },
    'contract-workflow-export',
  )
  const exported = JSON.parse(exportedResult.content.find(part => part.type === 'text')?.text)
  assert.equal(exported.path, exportPath)
  const exportedFile = JSON.parse(await readFile(exported.path, 'utf8'))
  assert.equal(exportedFile.nodes.length, 2)

  const importPath = join(workflowDir, 'imported.json')
  await writeFile(importPath, `${JSON.stringify(IMPORT_WORKFLOW, null, 2)}\n`)
  const imported = toolJson(await callTool(
    'comfyui_workflow_import',
    { path: importPath, name: 'imported' },
    'contract-workflow-import',
  ))
  assert.equal(imported.imported, 'imported')
  assert.equal(imported.nodes, 1)
  assert.equal(imported.links, 0)
  assert.equal(imported.replaced, false)
  await assert.rejects(
    callTool('comfyui_workflow_import', { path: importPath, name: 'imported' }, 'contract-workflow-import-exists'),
    /already exists/i,
  )
  const reimported = toolJson(await callTool(
    'comfyui_workflow_import', { path: importPath, name: 'imported', overwrite: true }, 'contract-workflow-import-overwrite',
  ))
  assert.equal(reimported.replaced, true)

  const panelSave = await post('/api/comfyui/library', {
    action: 'save', sessionId: SESSION_ID, name: 'from-panel', workflow: IMPORT_WORKFLOW,
  })
  assert.equal(panelSave.status, 200)
  assert.deepEqual(await panelSave.json(), { name: 'from-panel', replaced: false })
  const sharedWorkflows = toolJson(await callTool('comfyui_workflow_list', {}, 'contract-workflow-list-panel'))
  assert.equal(sharedWorkflows.current, 'contract')
  assert.equal(sharedWorkflows.count, 3)
  assert.ok(sharedWorkflows.workflows.some(workflow => workflow.name === 'from-panel'))
  const migrated = await post('/api/comfyui/library', {
    action: 'save', sessionId: SESSION_ID, name: 'kept-copy', workflow: IMPORT_WORKFLOW,
  })
  assert.equal(migrated.status, 200)
  assert.deepEqual(await migrated.json(), { name: 'kept-copy', replaced: false })
  assert.equal(tables.get('workflows').get('kept'), legacyRecord)
  assert.equal(tables.get('workflows').size, 1)

  // ── Load: the panel's long-poll takes the command and answers it ─────────
  // Start the poll first so `panelConnected` sees a waiter; the load tool then
  // queues the command for that same poll. The result route releases it. The
  // yielded turn lets the poll's body parse settle before the tool checks.
  const pollPending = post('/api/comfyui/commands/poll', { sessionId: SESSION_ID, timeoutMs: 1000 })
  await new Promise(resolve => setTimeout(resolve, 0))
  const loadPending = callTool('comfyui_workflow_load', { name: 'imported' }, 'contract-workflow-load')
  const polled = await pollPending
  assert.equal(polled.status, 200, 'command poll should be routed')
  const polledBody = await polled.json()
  assert.equal(polledBody.ok, true)
  const command = polledBody.command
  assert.ok(command !== null && typeof command === 'object', 'the poll should take the load command')
  assert.equal(command.kind, 'workflow')
  assert.deepEqual(command.workflow, IMPORT_WORKFLOW)
  assert.equal(command.name, 'imported', 'the load names the workflow, so the panel can open its own tab')

  const answered = await post('/api/comfyui/commands/result', {
    sessionId: SESSION_ID,
    id: command.id,
    ok: true,
    value: { applied: 1, nodes: 1, links: 0, operations: [{ op: 'load_workflow' }] },
  })
  assert.equal(answered.status, 200, 'command result should be routed')
  assert.equal((await answered.json()).accepted, true)

  const loaded = toolJson(await loadPending)
  assert.equal(loaded.name, 'imported')
  assert.equal(loaded.nodes, 1)
  assert.equal(loaded.source, undefined)

  // ── Switch: the same channel, with a tab label instead of a graph ────────
  const switchPending = post('/api/comfyui/commands/poll', { sessionId: SESSION_ID, timeoutMs: 1000 })
  await new Promise(resolve => setTimeout(resolve, 0))
  const switchTool = callTool('comfyui_workflow_switch', { name: 'imported' }, 'contract-workflow-switch')
  const switchPolled = await (await switchPending).json()
  assert.equal(switchPolled.command.kind, 'switch-tab')
  assert.equal(switchPolled.command.name, 'imported')
  const switchAnswered = await post('/api/comfyui/commands/result', {
    sessionId: SESSION_ID,
    id: switchPolled.command.id,
    ok: true,
    value: { switched: 'imported', path: 'workflows/imported.json', nodes: 1, links: 0 },
  })
  assert.equal((await switchAnswered.json()).accepted, true)
  const switchedResult = await switchTool
  const switched = JSON.parse(switchedResult.content.find(part => part.type === 'text')?.text)
  assert.equal(switched.name, 'imported')

  // Closing is destructive: without the user's consent the tool refuses before
  // any command reaches the panel.
  await assert.rejects(
    callTool('comfyui_workflow_close', { name: 'imported' }, 'contract-workflow-close-unconfirmed'),
    /confirm/,
  )

  const controller = new AbortController()
  const cancelledEdit = callTool('comfyui_edit', { operations: [{ op: 'remove_node', id: 1 }] }, 'contract-edit-abort', controller.signal)
  const cancelled = assert.rejects(cancelledEdit, /abort|cancel/i)
  await new Promise(resolve => setImmediate(resolve))
  controller.abort()
  await cancelled
  const afterCancellation = await post('/api/comfyui/commands/poll', { sessionId: SESSION_ID, timeoutMs: 1000 })
  assert.equal((await afterCancellation.json()).command, null, 'DSH tool cancellation retracts a queued edit')

  await assert.rejects(
    callTool('comfyui_outputs', { promptId: 'unowned', mode: 'metadata' }, 'contract-outputs-unowned'),
    /session/i,
  )

  // ── The digest lands in the agent's runtime context, not the global one ──
  const assembly = await ctx.systemPrompt.assemble({ scope: agent })
  const snapshot = renderContextSnapshot(assembly)
  assert.match(snapshot, /ComfyUI: rev \d+ · "imported" · 2 nodes · 1 link/)
  const globalSnapshot = renderContextSnapshot(await ctx.systemPrompt.assemble())
  assert.doesNotMatch(globalSnapshot, /ComfyUI: rev/)

  // ── Panel-managed service settings persist through the real domain spec ──
  tempDir = await mkdtemp(join(tmpdir(), 'dsh-comfyui-contract-'))
  await writeFile(join(tempDir, 'main.py'), '# test fixture\n')
  const saved = await post('/api/comfyui/service', {
    action: 'save',
    settings: { cwd: tempDir, autoStart: false },
  })
  const savedBody = await saved.json()
  assert.equal(saved.status, 200)
  assert.equal(savedBody.ok, true)
  assert.equal(savedBody.settings.cwd, tempDir)
  assert.equal(savedBody.health, false, 'the userdata mock does not answer /system_stats')

  assert.equal(openedSpec?.name, 'dsh_comfyui')
  assert.equal(openedSpec?.version, 1)
  const stored = tables.get('settings').get('service')
  assert.equal(stored.cwd, tempDir)
  assert.equal(stored.autoStart, false)
  assert.ok(Number.isSafeInteger(stored.updatedAt) && stored.updatedAt > 0)

  const deskEmpty = await post('/api/comfyui/desk/chat', { message: '' })
  assert.equal(deskEmpty.status, 400)
  // This host does not mount the session service. The routes must still exist
  // and refuse before they invent a session.
  const deskMissing = await shared.fetch(new Request('http://host/api/comfyui/desk'), ctx.connection.browserPeer)
  const deskMissingBody = await deskMissing.json()
  assert.equal(deskMissing.status, 502)
  assert.equal(deskMissingBody.ok, false)
  assert.match(deskMissingBody.error, /No session service is available/)
  const deskUnsent = await post('/api/comfyui/desk/chat', { message: 'set steps to 20' })
  const deskUnsentBody = await deskUnsent.json()
  assert.equal(deskUnsent.status, 502)
  assert.match(deskUnsentBody.error, /No session service is available/)
  const deskNew = await post('/api/comfyui/desk', { action: 'new' })
  const deskNewBody = await deskNew.json()
  assert.equal(deskNew.status, 502)
  assert.match(deskNewBody.error, /No session service is available/)
  const deskUnknown = await post('/api/comfyui/desk', { action: 'other' })
  assert.equal(deskUnknown.status, 400)
  const deskNoTranscript = await shared.fetch(new Request('http://host/api/comfyui/desk/transcript'), ctx.connection.browserPeer)
  const deskNoTranscriptBody = await deskNoTranscript.json()
  assert.equal(deskNoTranscript.status, 502)
  assert.match(deskNoTranscriptBody.error, /No session service is available/)

  // The read-only binding. Native follow is simulated in client-ops; this is
  // the real route, and it must not create or resume a session to answer.
  const currentBefore = await shared.fetch(new Request('http://host/api/comfyui/desk?current=1'), ctx.connection.browserPeer)
  assert.equal(currentBefore.status, 200)
  assert.deepEqual(await currentBefore.json(), { ok: true, sessionId: null, current: true })

  const deskCalls = []
  let deskRunning = false
  // Keep the final submission in memory. On npm releases dispatch through
  // the real controller's public methods, with no provider or model calls.
  const commands = {
    async create() {
      deskCalls.push('create')
      return { sessionId: 'contract-desk' }
    },
    async prompt(request) {
      deskCalls.push(request)
      return { accepted: true }
    },
  }
  const sessionApi = cli ? (await load('dsh-api-session-controller')).SessionController.prototype : commands
  const receiver = { commands, ctx: {} }
  ctx.provide('sessionController', {
    create: sessionApi.create.bind(receiver),
    prompt: sessionApi.prompt.bind(receiver),
    async resolveAgent(sessionId) {
      deskCalls.push('resolve')
      return { agent: { id: sessionId } }
    },
    async rename() {
      return { title: 'ComfyUI', seq: 1 }
    },
    async events() {
      return { hasMore: false, cursor: 12, records: [] }
    },
    async state() {
      return {
        cursor: 12,
        running: deskRunning,
        queue: [
          {
            id: 'msg-1', rpcId: 'rpc-1', placement: 'queued',
            content: [{ type: 'text', text: 'queued line' }, { type: 'image' }],
          },
          { id: 'ctx-1', placement: 'context', content: [{ type: 'text', text: 'hidden' }] },
        ],
      }
    },
  })
  const deskOpened = await shared.fetch(new Request('http://host/api/comfyui/desk'), ctx.connection.browserPeer)
  const deskOpenedBody = await deskOpened.json()
  assert.equal(deskOpened.status, 200)
  assert.equal(deskOpenedBody.sessionId, 'contract-desk')
  assert.ok(deskCalls.includes('create'))
  const message = await post('/api/comfyui/desk/chat', {
    sessionId: 'contract-desk', requestId: 'contract-message', message: 'set steps to 20',
  })
  assert.equal(message.status, 200)
  assert.deepEqual(deskCalls.at(-1), {
    sessionId: 'contract-desk', requestId: 'contract-message', mode: 'queue',
    content: [{ type: 'text', text: 'set steps to 20' }],
  })
  const resumesAfterOpen = deskCalls.filter(call => call === 'resolve').length
  assert.ok(resumesAfterOpen >= 1)
  const currentBound = await shared.fetch(new Request('http://host/api/comfyui/desk?current=1'), ctx.connection.browserPeer)
  assert.deepEqual(await currentBound.json(), { ok: true, sessionId: 'contract-desk', current: true })
  assert.equal(deskCalls.filter(call => call === 'resolve').length, resumesAfterOpen, 'current=1 must not resume the agent')
  const deskState = await shared.fetch(new Request('http://host/api/comfyui/desk/transcript'), ctx.connection.browserPeer)
  const deskStateBody = await deskState.json()
  assert.equal(deskState.status, 200)
  assert.equal(deskStateBody.sessionId, 'contract-desk')
  assert.equal(deskStateBody.state.cursor, 12)
  assert.equal(deskStateBody.state.running, false)
  assert.deepEqual(deskStateBody.state.queue, [{
    id: 'msg-1', rpcId: 'rpc-1', placement: 'queued', content: [{ type: 'text', text: 'queued line' }],
  }])
  deskRunning = true
  const deskRunningBody = await (await shared.fetch(new Request('http://host/api/comfyui/desk/transcript'), ctx.connection.browserPeer)).json()
  assert.equal(deskRunningBody.state.running, true)
  assert.equal(deskRunningBody.state.cursor, 12)

  const statusResponse = await shared.fetch(new Request(
    'http://host/api/comfyui/service',
  ), ctx.connection.browserPeer)
  const statusBody = await statusResponse.json()
  assert.equal(statusBody.ok, true)
  assert.equal(statusBody.settings.cwd, tempDir)
  assert.equal(statusBody.health, false)

  const claimPoll = post('/api/comfyui/commands/poll', { sessionId: SESSION_ID, timeoutMs: 1000 })
  await new Promise(resolve => setImmediate(resolve))
  const claimedEdit = callTool('comfyui_edit', { operations: [{ op: 'remove_node', id: 1 }] }, 'contract-edit-unload')
  const claimed = (await (await claimPoll).json()).command
  assert.ok(claimed?.id)
  const parked = post('/api/comfyui/commands/poll', { sessionId: SESSION_ID, timeoutMs: 25000 })
  await new Promise(resolve => setImmediate(resolve))
  await pluginFiber.dispose()
  const unloaded = toolJson(await claimedEdit)
  assert.equal(unloaded.id, claimed.id)
  assert.equal(unloaded.sessionId, SESSION_ID)
  assert.equal(unloaded.ok, false)
  assert.equal(unloaded.state, 'unknown')
  assert.equal(unloaded.retryable, false)
  assert.match(unloaded.error, /unloaded after the panel took the command/)
  assert.equal((await (await parked).json()).command, null, 'unload releases delivered fetches')
  assert.deepEqual(schemas(agent).map(tool => tool.name), [])

  // The temp fixture must not be handed to a real supervisor by accident.
  assert.ok(tempDir.startsWith(resolve(tmpdir()) + sep))
  console.log('dsh contract test passed')
} finally {
  server.closeAllConnections()
  await new Promise(resolve => server.close(resolve))
  if (workflowDir !== undefined) await rm(workflowDir, { recursive: true, force: true })
  if (tempDir !== undefined) await rm(tempDir, { recursive: true, force: true })
  await Promise.resolve(pluginFiber.dispose()).catch(() => {})
  await scopeFiber.dispose().catch(() => {})
  await connectionFiber.dispose().catch(() => {})
  await executorFiber?.dispose().catch(() => {})
}
