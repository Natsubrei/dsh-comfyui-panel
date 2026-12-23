/**
 * Node-definition refresh before a workflow load: ordering, abort, a missing
 * method, failures and the timeout.
 */
import assert from 'node:assert/strict'
import { mod } from './harness.mjs'

// --- refreshNodeDefs ordering & resilience ---
{
  const { refreshNodeDefs, applyWorkflowGraph } = mod.__ops

  // refreshNodeDefs runs before loadGraphData in applyWorkflowGraph.
  const order = []
  const app = {
    graph: { _nodes: [{ id: 1 }], links: new Map(), setDirtyCanvas() {} },
    async reloadNodeDefs() { order.push('reloadNodeDefs') },
    async loadGraphData() { order.push('loadGraphData') },
  }
  await applyWorkflowGraph(app, { nodes: [{ id: 1, type: 'Test' }], links: [] }, null)
  assert.deepEqual(order, ['reloadNodeDefs', 'loadGraphData'])

  const controller = new AbortController()
  app.reloadNodeDefs = async () => { controller.abort() }
  await assert.rejects(applyWorkflowGraph(app, { nodes: [] }, null, controller.signal), { name: 'AbortError' })
  assert.deepEqual(order, ['reloadNodeDefs', 'loadGraphData'], 'an aborted refresh must never load a graph')

  // Tolerates missing method.
  await refreshNodeDefs({})

  // Tolerates error/rejection without throwing.
  await refreshNodeDefs({
    async reloadNodeDefs() { throw new Error('defs endpoint down') },
  })

  // Tolerates hanging reloadNodeDefs via timeout without blocking.
  const start = Date.now()
  await refreshNodeDefs({
    reloadNodeDefs() { return new Promise(() => {}) },
  }, 25)
  assert.ok(Date.now() - start < 500, 'refreshNodeDefs should resolve after timeoutMs')
}
