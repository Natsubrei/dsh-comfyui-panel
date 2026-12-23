/**
 * The editor operations the Host's `comfyui_edit` tool forwards: connect,
 * disconnect, widget coercion, node add/remove/move, and the canvas screenshot.
 *
 * The regression it guards: connect/disconnect used to require `id` even
 * though the tool schema documented only add/remove/set_widget, so a caller
 * passing `to.id` got "Node undefined not found".
 */
import assert from 'node:assert/strict'
import { mod } from './harness.mjs'
import { makeGraph, makeNode } from './graph-fixtures.mjs'

const { applyOperation, coerceWidgetValue } = mod.__ops

const run = (graph, operation, LiteGraph = { createNode: () => null }) => applyOperation({ graph, LiteGraph, app: {}, operation })

// connect names the target either way.
{
  const { graph, nodes, links } = makeGraph()
  nodes.set(5, makeNode(graph, 5))
  nodes.set(7, makeNode(graph, 7, ['positive', 'negative']))
  const byTo = run(graph, { op: 'connect', from: { id: 5, output: 0 }, to: { id: 7, input: 'positive' } })
  assert.equal(byTo.slot, 0)
  assert.deepEqual(links.get(1), { origin_id: 5, origin_slot: 0, target_id: 7, target_slot: 0 })
  const byId = run(graph, { op: 'connect', id: 7, from: { id: 5, output: 1 }, to: { id: 7, input: 'negative' } })
  assert.equal(byId.slot, 1)
  assert.deepEqual(links.get(2), { origin_id: 5, origin_slot: 1, target_id: 7, target_slot: 1 })
}

// A frontend can reject a connection, redirect it, or return success without creating a link.
{
  const { graph, nodes, links } = makeGraph()
  const source = makeNode(graph, 5)
  const target = makeNode(graph, 7, ['positive', 'negative'])
  nodes.set(5, source)
  nodes.set(7, target)
  const operation = { op: 'connect', from: { id: 5, output: 0 }, to: { id: 7, input: 'positive' } }
  const connect = source.connect
  for (const rejected of [() => null, () => true, (output, node) => connect(output, node, 1)]) {
    source.connect = rejected
    assert.throws(() => run(graph, operation), /did not connect 5:0 to 7\.positive/)
  }
  assert.equal(target.inputs[0].link, null)
  assert.equal(links.size, 1, 'the redirected link exists on a different input')
  source.connect = undefined
  assert.throws(() => run(graph, operation), /cannot connect outputs/)
}

// A missing target explains which field it wanted.
{
  const { graph } = makeGraph()
  assert.throws(
    () => run(graph, { op: 'connect', from: { id: 5, output: 0 }, to: { input: 'positive' } }),
    /needs "id" or "to\.id"/,
  )
}

// disconnect resolves the same target, and an unknown input still names it.
{
  const { graph, nodes } = makeGraph()
  const target = makeNode(graph, 7, ['positive'])
  target.disconnectInput = slot => { target.disconnected = slot }
  nodes.set(7, target)
  run(graph, { op: 'disconnect', to: { id: 7, input: 'positive' } })
  assert.equal(target.disconnected, 0)
  target.inputs[0].link = 1
  assert.throws(() => run(graph, { op: 'disconnect', to: { id: 7, input: 'positive' } }), /did not disconnect/)
  assert.throws(
    () => run(graph, { op: 'disconnect', id: 7, to: { id: 7, input: 'nope' } }),
    /has no input "nope"/,
  )
}

// set_widget coerces to the existing widget's type.
{
  const { graph, nodes } = makeGraph()
  nodes.set(7, makeNode(graph, 7, [], [
    { name: 'steps', value: 12 },
    { name: 'cfg', value: 1 },
    { name: 'enabled', value: true },
    { name: 'label', value: 'x' },
  ]))
  const node = nodes.get(7)
  run(graph, { op: 'set_widget', id: 7, name: 'steps', value: '6' })
  run(graph, { op: 'set_widget', id: 7, name: 'cfg', value: 2.5 })
  run(graph, { op: 'set_widget', id: 7, name: 'enabled', value: 'true' })
  assert.deepEqual(node.widgets.map(widget => widget.value), [6, 2.5, true, 'x'])
  assert.equal(coerceWidgetValue({ value: 1 }, 'nope'), 'nope')
  assert.throws(() => run(graph, { op: 'set_widget', id: 7, name: 'absent', value: 1 }), /has no widget "absent"/)
}

// add_node rejects a class the editor does not know.
assert.throws(() => run(makeGraph().graph, { op: 'add_node', type: 'NoSuchNode' }), /Unknown node type/)

// Validate every initial widget before adding the node or running any widget callbacks.
{
  const { graph, nodes } = makeGraph()
  const widget = { name: 'steps', value: 12, callback: () => assert.fail('invalid add invoked a callback') }
  const node = makeNode(graph, 7, [], [widget])
  assert.throws(() => run(graph, {
    op: 'add_node', type: 'Test', id: 7, widgets: { steps: 6, absent: 8 },
  }, { createNode: () => node }), /has no widget "absent"/)
  assert.equal(nodes.size, 0)
  assert.equal(widget.value, 12)
}

// Graph-level refusals also fail the edit, even when the graph methods return without throwing.
{
  const { graph, nodes } = makeGraph()
  const node = makeNode(graph, 7)
  graph.add = () => {}
  assert.throws(() => run(graph, { op: 'add_node', type: 'Test', id: 7 }, { createNode: () => node }), /did not add node 7/)
  nodes.set(7, node)
  const widget = { name: 'steps', value: 0, callback: () => assert.fail('a detached node ran its widget callback') }
  const duplicate = makeNode(graph, 7, [], [widget])
  assert.throws(() => run(graph, { op: 'add_node', type: 'Test', id: 7, widgets: { steps: 6 } }, {
    createNode: () => duplicate,
  }), /did not add node 7/)
  assert.equal(nodes.get(7), node)
  assert.equal(widget.value, 0)
  graph.remove = () => {}
  assert.throws(() => run(graph, { op: 'remove_node', id: 7 }), /did not remove node 7/)
}

// move_node changes `pos` and nothing else. Repositioning used to mean
// remove+add, which silently dropped every link and widget value on the node.
{
  const { graph, nodes } = makeGraph()
  const node = makeNode(graph, 7, ['positive'], [{ name: 'steps', value: 12 }])
  node.pos = [0, 0]
  nodes.set(7, node)
  const moved = run(graph, { op: 'move_node', id: 7, pos: [300, '120'] })
  assert.deepEqual(node.pos, [300, 120])
  assert.deepEqual(moved.pos, [300, 120])
  assert.equal(node.inputs[0].link, null, 'moving must not touch links')
  assert.equal(node.widgets[0].value, 12, 'moving must not touch widgets')
  assert.throws(() => run(graph, { op: 'move_node', id: 7, pos: [1] }), /needs "pos"/)
  assert.throws(() => run(graph, { op: 'move_node', id: 7, pos: ['a', 2] }), /needs "pos"/)
  assert.throws(() => run(graph, { op: 'move_node', id: 99, pos: [1, 2] }), /Node 99 not found/)
}

// A screenshot serializes the editor canvas; a canvas that cannot produce PNG
// bytes is an error rather than an empty picture.
{
  const { captureGraph } = mod.__ops
  const canvas = { width: 800, height: 600, toDataURL: () => 'data:image/png;base64,iVBORw0KGgo=' }
  const shot = captureGraph({ canvas: { canvas } })
  assert.equal(shot.kind, 'screenshot')
  assert.equal(shot.width, 800)
  assert.equal(shot.height, 600)
  assert.match(shot.dataUrl, /^data:image\/png;base64,/)
  assert.throws(() => captureGraph({}), /canvas is not ready/)
  assert.throws(() => captureGraph({ canvas: { canvas: { width: 1, height: 1, toDataURL: () => '' } } }), /refused to serialize/)

  const big = `data:image/png;base64,${'A'.repeat(1_200_000)}`
  const previousDocument = globalThis.document
  globalThis.document = /** @type {any} */ ({
    createElement() {
      return {
        width: 0,
        height: 0,
        getContext: () => ({ drawImage() {} }),
        toDataURL: () => 'data:image/png;base64,shrunk',
      }
    },
  })
  try {
    const shrunk = captureGraph({ canvas: { canvas: { width: 2000, height: 1000, toDataURL: () => big } } })
    assert.equal(shrunk.dataUrl, 'data:image/png;base64,shrunk')
    assert.equal(shrunk.width, 1000, 'the reported size is the image that was sent')
    assert.equal(shrunk.height, 500)
  } finally {
    if (previousDocument === undefined) delete globalThis.document
    else globalThis.document = previousDocument
  }
  assert.throws(
    () => captureGraph({ canvas: { canvas: { width: 4, height: 4, toDataURL: () => big } } }),
    /too large for the command channel/,
  )
}
