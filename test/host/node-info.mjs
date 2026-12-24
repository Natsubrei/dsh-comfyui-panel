/**
 * FRONTEND_NODE_INFO, edit schema, groups, objectInfoCache invalidation and the
 * interrupted-run note.
 */
import assert from 'node:assert/strict'
import { addAgent, execOf, host, mock, parse } from './fixtures.mjs'

export async function runNodeInfo() {
  {
    // Worker B smoke coverage: FRONTEND_NODE_INFO, complex comfyui_edit schema,
    // groups & node titles in comfyui_graph_read, objectInfoCache invalidation,
    // and interrupted run note.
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

    // Prototype-chain keys and non-object entries in /object_info must not fake a hit.
    for (const type of ['__proto__', 'constructor', 'toString']) {
      await assert.rejects(
        bScope.tools.get('comfyui_node_info').execute({ type }, execOf(bSession)),
        /Unknown node type/,
      )
    }
    host.__comfyuiObjectInfoCache.at = Date.now()
    host.__comfyuiObjectInfoCache.data = {
      NullEntry: null,
      ArrayEntry: [],
      StringEntry: 'not a node',
      RealNode: { category: 'testing', input: { required: {} }, output: ['INT'] },
    }
    try {
      for (const type of ['NullEntry', 'ArrayEntry', 'StringEntry']) {
        await assert.rejects(
          bScope.tools.get('comfyui_node_info').execute({ type }, execOf(bSession)),
          /Unknown node type/,
        )
      }
      const realInfo = parse(await bScope.tools.get('comfyui_node_info').execute({ type: 'RealNode' }, execOf(bSession)))
      assert.equal(realInfo.type, 'RealNode')
      assert.equal(realInfo.category, 'testing')
      assert.deepEqual(realInfo.output, ['INT'])
    } finally {
      host.__comfyuiObjectInfoCache.at = 0
      host.__comfyuiObjectInfoCache.data = null
    }
    const ksamplerInfo = parse(await bScope.tools.get('comfyui_node_info').execute({ type: 'KSampler' }, execOf(bSession)))
    assert.equal(ksamplerInfo.type, 'KSampler')
    assert.equal(ksamplerInfo.category, 'sampling')
    assert.deepEqual(ksamplerInfo.output, ['LATENT'])
    assert.equal(ksamplerInfo.input.required.steps[0], 'INT')

    // 2. comfyui_edit schema ops & properties
    const editOps = bScope.tools.get('comfyui_edit').parameters.properties.operations.items
    for (const op of ['set_title', 'set_mode', 'add_group', 'update_group', 'remove_group']) {
      assert.ok(editOps.properties.op.enum.includes(op), `comfyui_edit missing op ${op}`)
    }
    for (const prop of ['title', 'size', 'color', 'group', 'nodes', 'padding', 'mode']) {
      assert.ok(prop in editOps.properties, `comfyui_edit missing property ${prop}`)
    }
    assert.equal('fontSize' in editOps.properties, false)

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
    mock.promptId = 'p-interrupted'
    mock.history['p-interrupted'] = {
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
    delete mock.history['p-interrupted']
    mock.promptId = 'p1'
  }

  // The layout read stops at the same node cap as the semantic read, and says
  // which lists it truncated instead of emitting a full O(n²) pair report.
  {
    const layoutSession = 's-layout-cap'
    const layoutScope = addAgent(host, layoutSession)
    const nodes = Array.from({ length: 601 }, (_, index) => ({
      id: index + 1, type: 'EmptyImage', pos: [index * 1000, 0], size: [100, 50],
    }))
    assert.equal((await host.fetches.get('/api/comfyui/state').fetch(new Request(
      'http://127.0.0.1/api/comfyui/state',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId: layoutSession, revision: 1, workflow: { nodes, links: [] }, prompt: null }),
      },
    ))).status, 200)
    const layout = parse(await layoutScope.tools.get('comfyui_graph_read').execute({ layout: true }, execOf(layoutSession)))
    assert.equal(layout.nodes.length, 600, 'layout nodes are capped at MAX_NODES')
    assert.equal(layout.matched, 601)
    assert.deepEqual(layout.truncated, { nodes: true, overlaps: false, tight: false })
  }
}
