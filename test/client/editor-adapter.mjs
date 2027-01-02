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

// A workflow file carries the camera of the window that saved it. On a larger
// canvas that camera still contains every node, squeezed into a corner at the
// old scale; opening must fit the graph to the viewport it actually has.
{
  const { frameLoadedGraph, viewShowsAll, viewMatchesFit } = mod.__ops
  // Bounds 0..2418.72 x 0..822.64: the graph that was saved at 30% in a
  // 815x737 viewport and reopened in a 1239x820 one.
  const nodes = [{ pos: Float64Array.from([0, 0]), size: Float64Array.from([2418.72, 822.64]) }]
  const makeApp = (width, height) => {
    const ds = { scale: 0.30325924830492895, offset: Float64Array.from([134.37347822951028, 803.8131173296392]), min_scale: 0.1, max_scale: 10 }
    const app = {
      canvas: { ds, canvas: { clientWidth: width, clientHeight: height }, setDirty() {} },
      rootGraph: { _nodes: nodes },
      extensionManager: { command: { execute: async () => {} } },
    }
    return { app, ds }
  }
  const fitScale = (width, height) => Math.min(width / 2418.72, height / 822.64) * 0.9

  const stale = makeApp(1239, 820)
  assert.equal(viewShowsAll(stale.app), true, 'the saved camera still contains every node')
  assert.equal(viewMatchesFit(stale.app), false, 'but it is not the fit this viewport gets')
  assert.equal(await frameLoadedGraph(stale.app, { settleMs: 0 }), true)
  assert.equal(viewMatchesFit(stale.app), true, 'opening refits the stale saved camera')
  assert.ok(Math.abs(stale.ds.scale - fitScale(1239, 820)) < 1e-6, 'the camera matches this viewport, not the saved one')
  const centerX = (2418.72 / 2 + stale.ds.offset[0]) * stale.ds.scale
  const centerY = (822.64 / 2 + stale.ds.offset[1]) * stale.ds.scale
  assert.ok(Math.abs(centerX - 1239 / 2) < 0.01 && Math.abs(centerY - 820 / 2) < 0.01, 'and is centered')

  // The frontend restores the cached camera after the first fit. It still
  // contains every node, so only a fit comparison can see that the restore won.
  const restoreOnce = makeApp(1239, 820)
  let rewrites = 0
  restoreOnce.app.canvas.setDirty = () => {
    if (rewrites > 0) return
    rewrites += 1
    setTimeout(() => {
      restoreOnce.ds.scale = 0.30325924830492895
      restoreOnce.ds.offset = Float64Array.from([134.37347822951028, 803.8131173296392])
    }, 0)
  }
  assert.equal(await frameLoadedGraph(restoreOnce.app, { settleMs: 40 }), true)
  assert.equal(viewMatchesFit(restoreOnce.app), true, 'a stale camera restored after the fit is refitted')
  assert.ok(Math.abs(restoreOnce.ds.scale - fitScale(1239, 820)) < 1e-6)
}

// The workbench changes the iframe width when the assistant dock opens,
// closes, or is dragged. Until the user moves the camera, a resize refits; a
// pan or zoom the user made is their view and must survive a resize.
{
  const { keepFramed, fitCanvasByBounds, viewMatchesFit } = mod.__ops
  const nodes = [{ pos: Float64Array.from([0, 0]), size: Float64Array.from([2418.72, 822.64]) }]
  const makeApp = (width, height) => {
    const observers = []
    const element = {
      clientWidth: width,
      clientHeight: height,
      ownerDocument: {
        defaultView: {
          ResizeObserver: class {
            constructor(callback) { this.callback = callback; observers.push(this) }
            observe() {}
            disconnect() { this.disconnected = true }
          },
        },
      },
    }
    const ds = { scale: 1, offset: Float64Array.from([0, 0]), min_scale: 0.1, max_scale: 10 }
    const app = { canvas: { ds, canvas: element, setDirty() {} }, rootGraph: { _nodes: nodes } }
    fitCanvasByBounds(app)
    return { app, ds, element, observers }
  }

  const { app, ds, element, observers } = makeApp(815, 737)
  const watcher = keepFramed(app)
  assert.ok(watcher !== null, 'observes the canvas')
  element.clientWidth = 1239
  element.clientHeight = 820
  observers[0].callback([])
  assert.equal(viewMatchesFit(app), true, 'resizing to a wider canvas refits the graph')
  assert.ok(Math.abs(ds.scale - Math.min(1239 / 2418.72, 820 / 822.64) * 0.9) < 1e-6)

  // User pans the camera; the next resize keeps it.
  ds.offset = Float64Array.from([ds.offset[0] + 100, ds.offset[1]])
  const panned = { scale: ds.scale, offset: Float64Array.from(ds.offset) }
  element.clientWidth = 900
  observers[0].callback([])
  assert.equal(ds.scale, panned.scale, 'a user pan is not thrown away by a resize')
  assert.deepEqual(Array.from(ds.offset), Array.from(panned.offset))

  watcher.dispose()
  assert.equal(observers[0].disconnected, true)
  element.clientWidth = 1239
  observers[0].callback([])
  assert.equal(ds.scale, panned.scale, 'a disposed watcher stops refitting')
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
