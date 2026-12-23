/**
 * Edit protection and atomic batches: target signatures, atomic rollback,
 * sync-unconfirmed results, and a refused snapshot before any edit.
 */
import assert from 'node:assert/strict'
import { mod } from './harness.mjs'
import { makeGraph, makeNode } from './graph-fixtures.mjs'

// --- PR2: edit protection and atomic batches ---
{
  const { applyEdits, liveGraphSignature, assertEditTarget, WorkflowChangedError } = mod.__ops
  const { graph, nodes } = makeGraph()
  const widget = { name: 'steps', value: 12 }
  nodes.set(7, makeNode(graph, 7, [], [widget]))
  const activeWorkflow = { path: 'workflows/a.json', changeTracker: { captureCanvasState() {} } }
  const app = {
    rootGraph: graph,
    loadGraphData: async (workflow) => {
      nodes.clear()
      for (const node of workflow.nodes ?? []) {
        const w = { name: 'steps', value: Array.isArray(node.widgets_values) ? node.widgets_values[0] : 12 }
        nodes.set(node.id, makeNode(graph, node.id, [], [w]))
      }
    },
    extensionManager: {
      workflow: {
        activeWorkflow,
        openWorkflows: [activeWorkflow],
        isActive: workflow => workflow === activeWorkflow,
      },
    },
  }

  const ok = await applyEdits(app, [{ op: 'set_widget', id: 7, name: 'steps', value: 6 }], {
    liteGraph: {},
    sync: async () => 9,
  })
  assert.equal(ok.state, 'completed')
  assert.equal(nodes.get(7).widgets[0].value, 6)

  const signature = liveGraphSignature(app)
  assert.throws(
    () => assertEditTarget(app, { targetGraphSignature: signature + '-stale' }, 'panel-a'),
    error => error instanceof WorkflowChangedError,
  )
  assert.throws(
    () => assertEditTarget(app, { targetConnectionId: 'other' }, 'panel-a'),
    error => error instanceof WorkflowChangedError,
  )
  assert.throws(
    () => assertEditTarget(app, { targetTabId: 'workflows/other.json' }, 'panel-a'),
    error => error instanceof WorkflowChangedError,
  )
  assertEditTarget(app, {
    targetGraphSignature: signature,
    targetConnectionId: 'panel-a',
    targetTabId: 'workflows/a.json',
  }, 'panel-a')
}

{
  const { applyEdits } = mod.__ops
  const { graph, nodes } = makeGraph()
  const widget = { name: 'steps', value: 12 }
  nodes.set(7, makeNode(graph, 7, [], [widget]))
  const app = {
    rootGraph: graph,
    loadGraphData: async (workflow) => {
      nodes.clear()
      graph.links.clear()
      for (const node of workflow.nodes ?? []) {
        const values = Array.isArray(node.widgets_values) ? node.widgets_values : [12]
        nodes.set(node.id, makeNode(graph, node.id, [], [{ name: 'steps', value: values[0] }]))
      }
    },
    extensionManager: { workflow: { activeWorkflow: { path: 'workflows/a.json', changeTracker: { captureCanvasState() {} } } } },
  }

  await assert.rejects(applyEdits(app, [
    { op: 'set_widget', id: 7, name: 'steps', value: 3 },
    { op: 'remove_node', id: 99 },
  ], {
    liteGraph: {},
    atomic: true,
    sync: async () => 11,
  }), error => {
    assert.ok(error instanceof Error && 'receipt' in error)
    const receipt = /** @type {{ state: string, applied: number }} */ (error.receipt)
    assert.equal(receipt.state, 'rolled_back')
    assert.equal(receipt.applied, 0)
    assert.equal(nodes.get(7).widgets[0].value, 12, 'atomic failure restores the pre-batch widget')
    assert.equal(nodes.has(7), true)
    return true
  })

  await assert.rejects(applyEdits(app, [{ op: 'set_widget', id: 7, name: 'steps', value: 8 }], {
    liteGraph: {},
    atomic: true,
    sync: async () => { throw new Error('HTTP 500') },
  }), error => {
    assert.ok(error instanceof Error && 'receipt' in error)
    const receipt = /** @type {{ state: string }} */ (error.receipt)
    assert.equal(receipt.state, 'sync_unconfirmed')
    assert.equal(nodes.get(7).widgets[0].value, 8, 'sync failure must not roll the canvas back')
    return true
  })
}

{
  const { applyEdits } = mod.__ops
  const { graph, nodes } = makeGraph()
  const widget = { name: 'steps', value: 12 }
  nodes.set(7, makeNode(graph, 7, [], [widget]))
  const app = {
    rootGraph: graph,
    loadGraphData: async () => { throw new Error('cannot restore') },
    extensionManager: { workflow: { activeWorkflow: { path: 'workflows/a.json', changeTracker: { captureCanvasState() {} } } } },
  }
  await assert.rejects(applyEdits(app, [
    { op: 'set_widget', id: 7, name: 'steps', value: 4 },
    { op: 'remove_node', id: 99 },
  ], {
    liteGraph: {},
    atomic: true,
    sync: async () => 12,
  }), error => {
    assert.ok(error instanceof Error && 'receipt' in error)
    const receipt = /** @type {{ state: string }} */ (error.receipt)
    assert.equal(receipt.state, 'rollback_failed')
    assert.equal(nodes.get(7).widgets[0].value, 4, 'a failed restore leaves the partial edit')
    return true
  })
}

{
  // atomic: true must refuse before any edit when a snapshot cannot be taken.
  const { applyEdits, AtomicSnapshotUnavailableError } = mod.__ops
  const { graph, nodes } = makeGraph()
  const widget = { name: 'steps', value: 12 }
  nodes.set(7, makeNode(graph, 7, [], [widget]))
  let serializeCalls = 0
  graph.serialize = () => {
    serializeCalls += 1
    throw new Error('serialize exploded')
  }
  const app = {
    rootGraph: graph,
    extensionManager: { workflow: { activeWorkflow: { path: 'workflows/a.json', changeTracker: { captureCanvasState() {} } } } },
  }
  await assert.rejects(applyEdits(app, [{ op: 'set_widget', id: 7, name: 'steps', value: 99 }], {
    liteGraph: {},
    atomic: true,
    sync: async () => 1,
  }), error => {
    const err = /** @type {{ code?: string, retryable?: boolean, message?: string }} */ (error)
    assert.ok(error instanceof AtomicSnapshotUnavailableError || err.code === 'ATOMIC_SNAPSHOT_UNAVAILABLE')
    assert.equal(err.code, 'ATOMIC_SNAPSHOT_UNAVAILABLE')
    assert.equal(err.retryable, false)
    assert.match(String(err.message), /nothing was changed|snapshot/i)
    return true
  })
  assert.equal(serializeCalls, 1)
  assert.equal(nodes.get(7).widgets[0].value, 12, 'atomic snapshot failure must not start editing')

  // Missing serialize is also a refused atomic batch.
  delete graph.serialize
  await assert.rejects(applyEdits(app, [{ op: 'set_widget', id: 7, name: 'steps', value: 88 }], {
    liteGraph: {},
    atomic: true,
    sync: async () => 1,
  }), error => /** @type {{ code?: string }} */ (error).code === 'ATOMIC_SNAPSHOT_UNAVAILABLE')
  assert.equal(nodes.get(7).widgets[0].value, 12)

  // Non-atomic keeps editing even when serialize would fail (it is not called).
  graph.serialize = () => { throw new Error('should not be called') }
  const ok = await applyEdits(app, [{ op: 'set_widget', id: 7, name: 'steps', value: 5 }], {
    liteGraph: {},
    atomic: false,
    sync: async () => 2,
  })
  assert.equal(ok.state, 'completed')
  assert.equal(nodes.get(7).widgets[0].value, 5)
}
