/**
 * Workflow edits and copies: loading a clean graph, recording panel edits as a
 * draft, batch results when callbacks fail, and copying library workflows.
 */
import assert from 'node:assert/strict'
import { mod } from './harness.mjs'
import { makeGraph, makeNode } from './graph-fixtures.mjs'

// Loading a saved workflow goes through the frontend's own `loadGraphData`,
// cleaning the old graph and ignoring the camera the saved file may carry.
{
  const { applyWorkflowGraph } = mod.__ops
  const calls = []
  const graph = {
    _nodes: [1, 2, 3],
    links: new Map([[1, {}], [2, {}]]),
    setDirtyCanvas() { calls.push('dirty') },
  }
  const app = {
    isGraphReady: true,
    async loadGraphData(workflow, clean, restore, owner) {
      calls.push({ nodes: workflow.nodes.length, clean, restore, owner })
      app.rootGraphOrUndefined = graph
    },
  }
  const value = await applyWorkflowGraph(app, { nodes: [1, 2, 3], links: [] })
  assert.deepEqual(value, { nodes: 3, links: 2 })
  assert.deepEqual(calls[0], { nodes: 3, clean: true, restore: false, owner: null })
  assert.equal(calls[1], 'dirty')
  // The fourth argument is the tab the graph belongs to. Passing the store's
  // workflow keeps the graph in that file's tab; null asks the frontend for a
  // temporary one, the tab that then reports itself as "Unsaved Workflow".
  const owner = { path: 'workflows/portrait.json' }
  await applyWorkflowGraph(app, { nodes: [1], links: [] }, owner)
  assert.equal(calls[2].owner, owner, 'the workflow the caller named owns the loaded graph')
  await assert.rejects(applyWorkflowGraph(app, { links: [] }), /not a ComfyUI UI workflow/)
  await assert.rejects(applyWorkflowGraph({}, { nodes: [] }), /cannot load a workflow/)
}

{
  const { applyEdits } = mod.__ops
  const { graph, nodes } = makeGraph()
  const widget = { name: 'steps', value: 12 }
  const node = makeNode(graph, 7, [], [widget])
  nodes.set(7, node)
  const app = { rootGraph: graph }
  await assert.rejects(
    applyEdits(app, [{ op: 'set_widget', id: 7, name: 'steps', value: 6 }], {
      liteGraph: {},
      sync: async () => null,
    }),
    error => {
      assert.ok(error instanceof Error && 'receipt' in error)
      assert.deepEqual(error.receipt, {
        applied: 1, nodes: 1, links: 0, operations: [{ op: 'set_widget', id: 7, name: 'steps', value: 6 }],
        failed: null, revision: null, syncError: 'The Host did not confirm the updated graph. Check the editor before retrying the edit',
        state: 'sync_unconfirmed',
      })
      return true
    },
  )
  assert.equal(widget.value, 6, 'the canvas keeps the edit the Host missed')
  const landed = await applyEdits(app, [{ op: 'set_widget', id: 7, name: 'steps', value: 8 }], {
    liteGraph: {},
    sync: async () => 42,
  })
  assert.equal(landed.applied, 1)
  assert.equal(landed.revision, 42)
  assert.equal(landed.state, 'completed')
  assert.equal(widget.value, 8)
}

// A panel edit has no mouse or key event for ComfyUI's change tracker, so the
// edit records itself: the tab then reports the draft a later open must keep.
{
  const { applyEdits } = mod.__ops
  const { graph, nodes } = makeGraph()
  const widget = { name: 'color', value: 0 }
  nodes.set(4, makeNode(graph, 4, [], [widget]))
  const tab = { path: 'workflows/v5-test-wf.json', isModified: false, activeState: { color: 0 } }
  let captures = 0
  tab.changeTracker = {
    captureCanvasState() {
      captures += 1
      tab.activeState = { color: widget.value }
      tab.isModified = true
    },
  }
  const app = { rootGraph: graph, extensionManager: { workflow: { activeWorkflow: tab } } }
  await applyEdits(app, [{ op: 'set_widget', id: 4, name: 'color', value: 255 }], { liteGraph: {}, sync: async () => 1 })
  assert.equal(captures, 1, 'the edit is recorded in the active tab history')
  assert.equal(tab.isModified, true)
  assert.deepEqual(tab.activeState, { color: 255 })

  await assert.rejects(applyEdits(app, [{ op: 'set_widget', id: 99, name: 'color', value: 1 }], { liteGraph: {}, sync: async () => 2 }))
  assert.equal(captures, 1, 'a batch that changed nothing records nothing')

  let checked = 0
  tab.changeTracker = { checkState() { checked += 1 } }
  await applyEdits(app, [{ op: 'set_widget', id: 4, name: 'color', value: 128 }], { liteGraph: {}, sync: async () => 3 })
  assert.equal(checked, 1, 'an older frontend records the edit through checkState')

  tab.changeTracker = { captureCanvasState() { throw new Error('tracker busy') } }
  const kept = await applyEdits(app, [{ op: 'set_widget', id: 4, name: 'color', value: 64 }], { liteGraph: {}, sync: async () => 4 })
  assert.equal(kept.revision, 4, 'a refused capture does not fail the edit')
}

// A partial batch mirrors completed edits and changes from a failing callback.
{
  const { applyEdits } = mod.__ops
  const { graph, nodes } = makeGraph()
  const existing = makeNode(graph, 7, [], [{ name: 'steps', value: 12 }])
  const brokenWidget = { name: 'steps', value: 2, callback: () => { throw new Error('initial widget callback failed') } }
  const added = makeNode(graph, 8, [], [brokenWidget])
  nodes.set(7, existing)
  const operations = [
    { op: 'set_widget', id: 7, name: 'steps', value: 6 },
    { op: 'add_node', id: 8, type: 'Test', widgets: { steps: 8 } },
    { op: 'remove_node', id: 7 },
  ]
  let synced = 0
  await assert.rejects(applyEdits({ rootGraph: graph }, operations, {
    liteGraph: { createNode: () => added },
    sync: async () => {
      synced += 1
      assert.equal(nodes.get(7).widgets[0].value, 6)
      assert.equal(nodes.get(8).widgets[0].value, 8)
      return 43
    },
  }), error => {
    assert.ok(error instanceof Error && 'receipt' in error)
    assert.deepEqual(error.receipt, {
      applied: 1, nodes: 2, links: 0, operations: [operations[0]],
      failed: { index: 1, op: 'add_node', error: 'initial widget callback failed' }, revision: 43, syncError: null,
      state: 'partial',
    })
    return true
  })
  assert.equal(synced, 1)
}

// A first edit can mutate the graph before throwing. Its failure and a failed
// sync must both survive the reply even though no operation completed.
{
  const { applyEdits } = mod.__ops
  const { graph, nodes } = makeGraph()
  const widget = { name: 'steps', value: 2, callback: () => { throw new Error('widget callback failed') } }
  nodes.set(7, makeNode(graph, 7, [], [widget]))
  let synced = 0
  await assert.rejects(applyEdits({ rootGraph: graph }, [{ op: 'set_widget', id: 7, name: 'steps', value: 6 }], {
    liteGraph: {},
    sync: async () => {
      synced += 1
      throw new Error('HTTP 500')
    },
  }), error => {
    assert.ok(error instanceof Error && 'receipt' in error)
    assert.deepEqual(error.receipt, {
      applied: 0, nodes: 1, links: 0, operations: [],
      failed: { index: 0, op: 'set_widget', error: 'widget callback failed' }, revision: null,
      syncError: 'The Host did not confirm the updated graph. Check the editor before retrying the edit (HTTP 500)',
      state: 'sync_unconfirmed',
    })
    return true
  })
  assert.equal(synced, 1)
  assert.equal(widget.value, 6)
}

// The first edit lands, a rejected connection is not a success, and a failed
// sync still reports that the canvas may already differ from the Host.
{
  const { applyEdits } = mod.__ops
  const { graph, nodes } = makeGraph()
  const widget = { name: 'steps', value: 12 }
  const source = makeNode(graph, 5)
  const target = makeNode(graph, 7, ['positive'], [widget])
  nodes.set(5, source)
  nodes.set(7, target)
  source.connect = () => null
  await assert.rejects(applyEdits({ rootGraph: graph }, [
    { op: 'set_widget', id: 7, name: 'steps', value: 6 },
    { op: 'connect', from: { id: 5, output: 0 }, to: { id: 7, input: 'positive' } },
    { op: 'remove_node', id: 7 },
  ], {
    liteGraph: {},
    sync: async () => { throw new Error('HTTP 500') },
  }), error => {
    assert.ok(error instanceof Error && 'receipt' in error)
    assert.equal(widget.value, 6, 'the completed edit stays on the canvas')
    assert.equal(target.inputs[0].link, null, 'a rejected connection is not left as success')
    assert.equal(nodes.has(7), true, 'operations after the failure do not run')
    assert.deepEqual(error.receipt, {
      applied: 1, nodes: 2, links: 0,
      operations: [{ op: 'set_widget', id: 7, name: 'steps', value: 6 }],
      failed: { index: 1, op: 'connect', error: 'ComfyUI did not connect 5:0 to 7.positive' },
      revision: null,
      syncError: 'The Host did not confirm the updated graph. Check the editor before retrying the edit (HTTP 500)',
      state: 'sync_unconfirmed',
    })
    return true
  })
}
