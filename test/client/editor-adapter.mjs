/**
 * Editor adapter helpers: graph projection, framing the loaded graph, the edit
 * toast, the service poll interval, and the panel's app lookup.
 */
import assert from 'node:assert/strict'
import { mod } from './harness.mjs'

// LiteGraph 0.4x keeps live node ids and link origins as strings. The Host
// accepts the canonical spelling too, but the contract is numeric: a
// non-canonical id ("09") would be dropped and the model would fall back to
// positional widgets, so the projection still normalizes to numbers.
{
  const { projectGraph } = mod.__ops
  const app = {
    rootGraph: {
      _nodes: [
        { id: '9', type: 'SaveImage', widgets: [{ name: 'filename_prefix', value: 'ComfyUI' }], inputs: [{ name: 'images', link: 7 }] },
        { id: '65', type: 'VAEDecode', widgets: [], inputs: [] },
      ],
      links: new Map([[7, { origin_id: '65', origin_slot: 0 }]]),
    },
    canvas: { selected_nodes: { 9: {} } },
  }
  const projection = projectGraph(app)
  assert.deepEqual(projection.nodes.map(node => node.id), [9, 65])
  assert.equal(projection.nodes[0].inputs.images, '65:0')
  assert.deepEqual(projection.selection, [9])
  assert.equal(projection.linkCount, 1)
}

// Framing goes through ComfyUI's own FitView command, because that is the
// code path behind the editor's zoom-to-fit button; the bounding-box fallback
// must at least center the node under the real camera semantics
// (`screen = (graph + offset) * scale`).
{
  const { fitCanvas, viewShowsAll } = mod.__ops
  const makeApp = (ds, size = { clientWidth: 719, clientHeight: 869 }) => ({
    canvas: { ds, canvas: size, setDirty() {} },
    rootGraph: { _nodes: [{ pos: Float64Array.from([1000, 1200]), size: Float64Array.from([300, 400]) }] },
  })

  let executed = null
  const commandApp = makeApp({ scale: 1, offset: Float64Array.from([0, 0]), min_scale: 0.1, max_scale: 10 })
  commandApp.extensionManager = { command: { execute: async id => { executed = id } } }
  assert.equal(await fitCanvas(commandApp), true)
  assert.equal(executed, 'Comfy.Canvas.FitView', 'the official command is preferred')

  const ds = { scale: 1, offset: Float64Array.from([0, 0]), min_scale: 0.1, max_scale: 10 }
  const app = makeApp(ds)
  assert.equal(await fitCanvas(app), true)
  const screenX = (1000 + ds.offset[0]) * ds.scale
  const screenY = (1200 + ds.offset[1]) * ds.scale
  assert.ok(screenX > 0 && screenX < 719, 'node lands inside the viewport horizontally')
  assert.ok(screenY > 0 && screenY < 869, 'and vertically')
  assert.equal(viewShowsAll(app), true, 'after fitting, the view contains every node')

  let emptyExecuted = false
  const empty = makeApp({ scale: 1, offset: Float64Array.from([0, 0]) })
  empty.rootGraph = { _nodes: [] }
  empty.extensionManager = { command: { execute: async () => { emptyExecuted = true } } }
  assert.equal(await fitCanvas(empty), false, 'an empty graph is not framed')
  assert.equal(emptyExecuted, false, 'FitView would toast Empty canvas')

  commandApp.extensionManager.command.execute = async () => { throw new Error('command unavailable') }
  assert.equal(await fitCanvas(commandApp), true, 'a failing command falls back instead of throwing')

  const unlaid = { scale: 1, offset: Float64Array.from([0, 0]), min_scale: 0.1, max_scale: 10 }
  assert.equal(await fitCanvas(makeApp(unlaid, { clientWidth: 0, clientHeight: 0 })), false, 'retry until laid out')
}

// FitView frames the selection and animates. A load that trusts that one
// command leaves the canvas at a high zoom on part of one node, and the
// frontend can write that camera back after the command returns. The load
// frame has to show every node and put it back if the restore wins.
{
  const { frameLoadedGraph, viewShowsAll } = mod.__ops
  const node = { pos: Float64Array.from([1000, 1200]), size: Float64Array.from([300, 400]) }
  const makeZoomed = () => {
    const ds = { scale: 2.52, offset: Float64Array.from([0, 0]), min_scale: 0.1, max_scale: 10 }
    const app = {
      canvas: { ds, canvas: { clientWidth: 719, clientHeight: 869 }, setDirty() {} },
      rootGraph: { _nodes: [node, { pos: Float64Array.from([1800, 2000]), size: Float64Array.from([300, 200]) }] },
      extensionManager: { command: { execute: async () => { ds.scale = 2.52; ds.offset = Float64Array.from([0, 0]) } } },
    }
    return { app, ds }
  }

  const zoomed = makeZoomed()
  assert.equal(viewShowsAll(zoomed.app), false, '252% on the origin does not contain the nodes')
  assert.equal(await frameLoadedGraph(zoomed.app, { settleMs: 0 }), true)
  assert.equal(viewShowsAll(zoomed.app), true, 'the bounds fit shows every node, not the selection')
  assert.ok(zoomed.ds.scale < 2.52, 'the selection zoom does not stick')

  const restored = makeZoomed()
  let wrecks = 0
  restored.app.canvas.setDirty = () => {
    if (wrecks > 0) return
    wrecks += 1
    setTimeout(() => {
      restored.ds.scale = 2.52
      restored.ds.offset = Float64Array.from([0, 0])
    }, 0)
  }
  assert.equal(await frameLoadedGraph(restored.app, { settleMs: 40 }), true)
  assert.equal(viewShowsAll(restored.app), true, 'a camera restored after the fit is framed again')
  assert.ok(restored.ds.scale < 2.52)

  const empty = makeZoomed()
  empty.app.rootGraph = { _nodes: [] }
  let emptyExecuted = false
  empty.app.extensionManager.command.execute = async () => { emptyExecuted = true }
  assert.equal(await frameLoadedGraph(empty.app, { settleMs: 0 }), false)
  assert.equal(emptyExecuted, false, 'an empty graph never reaches FitView')
}

// The edit toast is the only place a user learns what the model changed, so
// each operation has to render as a concrete, short sentence.
{
  const { describeOperation } = mod.__ops
  assert.equal(describeOperation({ op: 'set_widget', id: 7, name: 'steps', value: 6 }), '#7.steps=6')
  assert.equal(describeOperation({ op: 'add_node', type: 'KSampler' }, { id: 13, type: 'KSampler' }), '+KSampler #13')
  assert.equal(describeOperation({ op: 'remove_node', id: 9 }), '-9')
  assert.equal(describeOperation({ op: 'move_node', id: 7 }, { pos: [300, 120] }), '#7 @300,120')
  assert.equal(
    describeOperation({ op: 'connect', from: { id: 4, output: 0 }, to: { id: 7, input: 'model' } }),
    '#4:0→#7.model',
  )
  assert.equal(describeOperation({ op: 'disconnect', to: { id: 7, input: 'model' } }), '#7.model ×')
}

// The service poll is the one place the panel pays for a transition it cannot
// observe: fast while a start is in flight or the probe disagrees, slower once
// the server runs — but not so slow that a server stopped outside the panel
// keeps its badge for half a minute.
{
  const { servicePollMs } = mod.__ops
  assert.equal(servicePollMs(null), 5000, 'an unread status polls at the default pace')
  assert.equal(servicePollMs({ state: 'starting', health: false }), 1000, 'a start is worth watching closely')
  assert.equal(servicePollMs({ state: 'restarting', health: false }), 1000)
  assert.equal(servicePollMs({ state: 'running', health: true }), 10000)
  assert.equal(servicePollMs({ state: 'running', health: false }), 5000, 'a probe that disagrees stays fast')
  assert.equal(servicePollMs({ state: 'stopped', health: false }), 5000)
}

// A frontend whose graph does not exist yet must read as "still booting", not
// as a bridge error: reading `rootGraph` early makes ComfyUI log an error.
{
  const { panelApp } = mod.__ops
  const ready = { isGraphReady: true }
  assert.equal(panelApp({ comfyAPI: { app: { app: ready } } }), ready)
  assert.equal(panelApp({ comfyAPI: { app: { app: { isGraphReady: false } } } }), null)
  const legacy = {}
  assert.equal(panelApp({ comfyAPI: { app: { app: legacy } } }), legacy, 'an older frontend has no readiness flag')
  assert.equal(panelApp(null), null)
  assert.equal(panelApp({}), null)
}
