/**
 * Workflow sync and the Host's session-scoped graph tools.
 *
 * Covers the restored-session projection, state sync receipts and revisions,
 * view state, workflow names, open tabs, layout reads and semantic coercion.
 */
import assert from 'node:assert/strict'
import {
  addAgent, diagnosticRow, execOf, host, mock, parse, restoredScope, semantic, workflow,
} from './fixtures.mjs'

/** @type {ReturnType<typeof addAgent>} */
export let s1
/** @type {ReturnType<typeof addAgent>} */
export let s2
export let exec

/** A restored session has tools and its projection before the panel ever opens. */
export async function runRestoredSession() {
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
}

export async function runGraphSync() {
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
  s1 = addAgent(host, 's1')
  s2 = addAgent(host, 's2')
  assert.ok(s1.tools.has('comfyui_edit'))
  assert.equal(s2.tools.size, 0, 'a session without a synced workflow must not see ComfyUI tools')
  assert.ok(s1.digest().includes('rev 1'), 'digest names the current revision')
  assert.ok(s1.digest().includes('"portrait"'), 'digest names the workflow')
  assert.ok(s1.digest().includes('selected 7'))
  assert.equal(s1.digest().includes('panel'), true)
  assert.ok(s1.digest().includes('2 tabs'), 'the digest names the tabs the graph does not show')

  exec = execOf('s1')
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
  mock.frontendVersion = '1.60.0'
  try {
    const mismatch = parse(await s1.tools.get('comfyui_status').execute({}, exec))
    const frontend = diagnosticRow(mismatch, 'frontend')
    assert.equal(frontend.ok, false)
    assert.match(frontend.detail, /1\.60\.0/)
    assert.match(frontend.action, /1\.61\.13/)
    assert.equal(diagnosticRow(mismatch, 'upstream').ok, true, 'the upstream still answers')
  } finally {
    mock.frontendVersion = '1.61.13'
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
}
