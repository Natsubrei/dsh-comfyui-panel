/**
 * Review node locating: a review target is centered at a readable zoom and
 * briefly flashed without changing selection, workflow state, or node colors.
 * The overlay must also match ComfyUI's real `onDrawForeground(ctx,
 * visibleArea)` callback and survive repeated flash calls.
 */
import assert from 'node:assert/strict'
import { flashNodes, locateReviewNode } from '../../client/editor/layout.js'

const VIEW = { clientWidth: 800, clientHeight: 600 }

function makeCtx() {
  return {
    strokes: [],
    save() { this.saved = (this.saved ?? 0) + 1 },
    restore() { this.restored = (this.restored ?? 0) + 1 },
    strokeRect(x, y, w, h) { this.strokes.push([x, y, w, h]) },
  }
}

/**
 * @param {{ nodes?: any[], ds?: any, canvasElement?: {clientWidth: number, clientHeight: number}, graph?: any }} [options]
 */
function makeApp({ nodes = [], ds, canvasElement = VIEW, graph = null } = {}) {
  const rootGraph = graph ?? { _nodes: nodes }
  const state = ds ?? { scale: 0.2, offset: [25, 35], min_scale: 0.1, max_scale: 10 }
  const canvas = {
    ds: state,
    canvas: canvasElement,
    graph: rootGraph,
    selected_nodes: { 99: { id: 99 } },
    dirty: [],
    setDirty(fg, bg) { this.dirty.push([fg, bg]) },
  }
  return { app: { rootGraph, graph: rootGraph, canvas, isGraphReady: true }, rootGraph, canvas, ds: state }
}

function withClock(start, run) {
  const original = Date.now
  let now = start
  Date.now = () => now
  try {
    run({ advance: ms => { now += ms }, now: () => now })
  } finally {
    Date.now = original
  }
}

function screenCenter(ds, node) {
  return [
    (Number(node.pos[0]) + Number(node.size[0]) / 2 + ds.offset[0]) * ds.scale,
    (Number(node.pos[1]) + Number(node.size[1]) / 2 + ds.offset[1]) * ds.scale,
  ]
}

// A target node in the root graph is centered and zoomed to a readable scale.
// Selection, workflow serialization, and node colors stay untouched.
{
  const target = { id: 7, pos: [1000, 1200], size: [300, 400], color: '#ff0000', bgcolor: '#00ff00' }
  const other = { id: 8, pos: [0, 0], size: [100, 100] }
  const { app, canvas, ds, rootGraph } = makeApp({ nodes: [target, other] })
  let serialized = 0
  rootGraph.serialize = () => { serialized += 1; return {} }
  const selection = canvas.selected_nodes
  let previousArgs = /** @type {any[] | null} */ (null)
  let previousThis = null
  const previous = function (ctx, area) {
    previousThis = this
    previousArgs = [ctx, area]
  }
  canvas.onDrawForeground = previous

  assert.equal(locateReviewNode(app, 7), true, 'the existing node is located')
  assert.ok(ds.scale > 0.5 && ds.scale <= 1, `small target gets a readable capped zoom, got ${ds.scale}`)
  const [cx, cy] = screenCenter(ds, target)
  assert.ok(Math.abs(cx - VIEW.clientWidth / 2) < 1e-6, 'node is horizontally centered')
  assert.ok(Math.abs(cy - VIEW.clientHeight / 2) < 1e-6, 'node is vertically centered')
  const left = (target.pos[0] + ds.offset[0]) * ds.scale
  const top = (target.pos[1] + ds.offset[1]) * ds.scale
  assert.ok(left >= 0 && top >= 0, 'the whole node stays inside the viewport')
  assert.ok(left + target.size[0] * ds.scale <= VIEW.clientWidth + 1e-6)
  assert.ok(top + target.size[1] * ds.scale <= VIEW.clientHeight + 1e-6)
  assert.equal(canvas.selected_nodes, selection, 'selection object is not replaced')
  assert.deepEqual(Object.keys(canvas.selected_nodes), ['99'], 'selection is unchanged')
  assert.equal(serialized, 0, 'workflow data is never serialized or rewritten')
  assert.equal(target.color, '#ff0000', 'node color is unchanged')
  assert.equal(target.bgcolor, '#00ff00', 'node background color is unchanged')
  assert.equal(target.selected, undefined, 'node selection flag is not set')
  assert.ok(canvas.dirty.length > 0, 'the camera change marks the canvas dirty')

  // ComfyUI's real callback: `this` is the canvas, the second argument is the
  // visible rectangle, and the currently drawn graph is `this.graph`.
  const ctx = makeCtx()
  const visibleArea = { x: 0, y: 0, w: VIEW.clientWidth, h: VIEW.clientHeight }
  canvas.onDrawForeground.call(canvas, ctx, visibleArea)
  assert.equal(previousThis, canvas, 'the previous handler runs with the canvas receiver')
  assert.ok(previousArgs !== null)
  assert.equal(previousArgs[0], ctx)
  assert.equal(previousArgs[1], visibleArea, 'the previous handler receives visibleArea, not the graph')
  assert.equal(ctx.strokes.length, 1, 'only the target node is outlined')
  const pad = 5 / ds.scale
  assert.deepEqual(ctx.strokes[0], [1000 - pad, 1200 - pad, 300 + pad * 2, 400 + pad * 2])
  assert.equal(ctx.saved, 1)
  assert.equal(ctx.restored, 1)
}

// A small node does not zoom past 100%, and a huge node still fits or honors
// the canvas scale limits while remaining centered.
{
  const small = { id: 1, pos: [50, 60], size: [20, 20] }
  const first = makeApp({ nodes: [small] })
  assert.equal(locateReviewNode(first.app, 1), true)
  assert.equal(first.ds.scale, 1, 'tiny nodes stay at a readable maximum zoom')
  assert.deepEqual(screenCenter(first.ds, small), [VIEW.clientWidth / 2, VIEW.clientHeight / 2])

  const huge = { id: 2, pos: [-2000, -1000], size: [4000, 3000] }
  const second = makeApp({ nodes: [huge], ds: { scale: 1, offset: [0, 0], min_scale: 0.5, max_scale: 10 } })
  assert.equal(locateReviewNode(second.app, 2), true)
  assert.equal(second.ds.scale, 0.5, 'the canvas minimum scale is respected')
  assert.deepEqual(screenCenter(second.ds, huge), [VIEW.clientWidth / 2, VIEW.clientHeight / 2])

  const bounded = makeApp({ nodes: [huge], ds: { scale: 1, offset: [0, 0], min_scale: 0.1, max_scale: 0.25 } })
  assert.equal(locateReviewNode(bounded.app, 3), false, 'deleted or missing target is rejected')

  const third = { id: 4, pos: [100, 100], size: [300, 400] }
  const capped = makeApp({ nodes: [third], ds: { scale: 1, offset: [0, 0], min_scale: 0.1, max_scale: 0.25 } })
  assert.equal(locateReviewNode(capped.app, 4), true)
  assert.equal(capped.ds.scale, 0.25, 'the canvas maximum scale is respected')
  assert.deepEqual(screenCenter(capped.ds, third), [VIEW.clientWidth / 2, VIEW.clientHeight / 2])
}

// Without a real target, canvas, root graph, or layout, nothing moves and no
// overlay is installed. A node in an open subgraph is never mislocated.
{
  const target = { id: 7, pos: [1000, 1200], size: [300, 400] }
  const { app, canvas, ds, rootGraph } = makeApp({ nodes: [target] })
  const untouched = () => {
    assert.equal(ds.scale, 0.2)
    assert.deepEqual(ds.offset, [25, 35])
    assert.equal(canvas.onDrawForeground, undefined)
    assert.equal(canvas.dirty.length, 0)
  }
  assert.equal(locateReviewNode(null, 7), false)
  assert.equal(locateReviewNode(undefined, 7), false)
  assert.equal(locateReviewNode({}, 7), false)
  untouched()
  assert.equal(locateReviewNode(app, 404), false, 'missing node is rejected')
  assert.equal(locateReviewNode(app, undefined), false)
  assert.equal(locateReviewNode(app, null), false)
  assert.equal(locateReviewNode(app, ''), false)
  assert.equal(locateReviewNode(app, 'not-a-number'), false)
  untouched()

  const noCanvas = makeApp({ nodes: [target] })
  noCanvas.app.canvas = null
  assert.equal(locateReviewNode(noCanvas.app, 7), false, 'no canvas is rejected')

  const noLayout = makeApp({ nodes: [target], canvasElement: { clientWidth: 0, clientHeight: 0 } })
  assert.equal(locateReviewNode(noLayout.app, 7), false, 'hidden or unlaid-out canvas is rejected')
  assert.equal(noLayout.ds.scale, 0.2)
  assert.deepEqual(noLayout.ds.offset, [25, 35])

  const notReady = makeApp({ nodes: [target] })
  notReady.app.isGraphReady = false
  assert.equal(locateReviewNode(notReady.app, 7), false, 'an unready app is rejected')
  assert.equal(notReady.ds.scale, 0.2)

  const subgraph = { _nodes: [target] }
  const inSubgraph = makeApp({ nodes: [] })
  inSubgraph.canvas.graph = subgraph
  inSubgraph.app.graph = subgraph
  assert.equal(locateReviewNode(inSubgraph.app, 7), false, 'a non-root graph is never mislocated')
  assert.equal(inSubgraph.ds.scale, 0.2)
  assert.deepEqual(inSubgraph.ds.offset, [25, 35])
  assert.equal(inSubgraph.canvas.onDrawForeground, undefined)

  // Only app.graph exists and points at a subgraph while rootGraph is the root.
  const otherRoot = { _nodes: [target] }
  const oldApi = {
    rootGraph: otherRoot,
    graph: subgraph,
    canvas: { ds: { scale: 1, offset: [0, 0] }, canvas: VIEW, selected_nodes: {}, setDirty() {} },
  }
  assert.equal(locateReviewNode(oldApi, 7), false, 'a divergent app.graph is not treated as the root')
  assert.equal(oldApi.canvas.ds.scale, 1)

  // A node removed from the graph after a successful locate stops locating.
  const removable = makeApp({ nodes: [target] })
  assert.equal(locateReviewNode(removable.app, 7), true)
  removable.rootGraph._nodes.length = 0
  const scaleBefore = removable.ds.scale
  const offsetBefore = [...removable.ds.offset]
  assert.equal(locateReviewNode(removable.app, 7), false, 'a deleted node is not located')
  assert.equal(removable.ds.scale, scaleBefore)
  assert.deepEqual(removable.ds.offset, offsetBefore)
  const ctx = makeCtx()
  removable.canvas.onDrawForeground.call(removable.canvas, ctx, { x: 0, y: 0, w: 800, h: 600 })
  assert.equal(ctx.strokes.length, 0, 'a deleted node is not highlighted either')
  assert.equal(rootGraph._nodes.length, 1)
}

// String ids (LiteGraph keeps live node ids as strings) resolve to the same node.
{
  const node = { id: '12', pos: [300, 400], size: [200, 100] }
  const { app, ds } = makeApp({ nodes: [node] })
  assert.equal(locateReviewNode(app, '12'), true)
  assert.deepEqual(screenCenter(ds, node), [VIEW.clientWidth / 2, VIEW.clientHeight / 2])
}

// Repeated flashes share one overlay: the first expiry must not erase the
// second highlight, previous foreground handlers receive the real arguments,
// and the original handler is restored exactly once at the end.
{
  withClock(1000, clock => {
    const one = { id: 1, pos: [10, 20], size: [100, 60] }
    const two = { id: 2, pos: [300, 400], size: [120, 80] }
    const { app, canvas, rootGraph } = makeApp({ nodes: [one, two] })
    let previousCalls = 0
    let previousArea = null
    const original = function (ctx, area) {
      previousCalls += 1
      previousArea = area
    }
    canvas.onDrawForeground = original
    const area = { x: 0, y: 0, w: 800, h: 600 }
    const draw = () => {
      const ctx = makeCtx()
      canvas.onDrawForeground.call(canvas, ctx, area)
      return ctx
    }

    flashNodes(app, new Set([1]))
    const handler = canvas.onDrawForeground
    assert.notEqual(handler, original)
    clock.advance(1000)
    flashNodes(app, new Set([2]))
    assert.equal(canvas.onDrawForeground, handler, 'a second flash reuses the existing overlay')
    assert.equal(draw().strokes.length, 2, 'both node ids are outlined on one draw')

    // At 2700ms the first call's 1600ms deadline has passed, but the shared
    // deadline from the second call is 3600ms.
    clock.advance(700)
    assert.equal(draw().strokes.length, 2, 'the first call does not clear the second highlight')
    assert.equal(canvas.onDrawForeground, handler, 'the shared overlay is still installed')
    assert.equal(previousCalls, 2)
    assert.equal(previousArea, area, 'the previous handler keeps receiving visibleArea')

    clock.advance(1000)
    assert.equal(Date.now(), 3700)
    const expired = draw()
    assert.equal(expired.strokes.length, 0, 'highlight stops after the shared deadline')
    assert.equal(canvas.onDrawForeground, original, 'the original handler is restored')
    assert.equal(previousCalls, 3)
    assert.equal(rootGraph._nodes.length, 2)

    // A fresh flash after expiry works and restores again.
    flashNodes(app, new Set([1]))
    assert.notEqual(canvas.onDrawForeground, original)
    assert.equal(draw().strokes.length, 1)
    clock.advance(2000)
    assert.equal(draw().strokes.length, 0)
    assert.equal(canvas.onDrawForeground, original)

    // An external handler installed during a flash is wrapped, not lost.
    let externalCalls = 0
    const external = function () { externalCalls += 1 }
    flashNodes(app, new Set([2]))
    canvas.onDrawForeground = external
    clock.advance(2000)
    flashNodes(app, new Set([1]))
    const wrapped = canvas.onDrawForeground
    assert.notEqual(wrapped, external)
    assert.equal(draw().strokes.length, 1)
    assert.equal(externalCalls, 1)
    clock.advance(2000)
    assert.equal(draw().strokes.length, 0)
    assert.equal(canvas.onDrawForeground, external, 'the newer external handler is restored')

    // An expired wrapper still referenced elsewhere must not overwrite a
    // handler installed after it.
    flashNodes(app, new Set([1]))
    const stale = canvas.onDrawForeground
    const replacement = function () {}
    canvas.onDrawForeground = replacement
    clock.advance(2000)
    stale.call(canvas, makeCtx(), area)
    assert.equal(canvas.onDrawForeground, replacement, 'an expired wrapper never clobbers a newer handler')
  })
}

// A flash without ids or without a canvas is a no-op.
{
  const node = { id: 1, pos: [0, 0], size: [10, 10] }
  const { app, canvas } = makeApp({ nodes: [node] })
  flashNodes(app, new Set())
  flashNodes(app, undefined)
  flashNodes({ canvas: null }, new Set([1]))
  assert.equal(canvas.onDrawForeground, undefined)
  assert.equal(canvas.dirty.length, 0)
}

console.log('review locate test passed')
