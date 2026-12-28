/** Camera fit, framing, and selection flash for the live canvas. */
export const FIT_COMMAND = 'Comfy.Canvas.FitView'

/** Visible graph rect for the live camera; `screen = (graph + offset) * scale`. */
export function visibleRect(canvas) {
  const ds = canvas?.ds
  const element = canvas?.canvas
  const width = element?.clientWidth ?? 0
  const height = element?.clientHeight ?? 0
  if (ds === null || ds === undefined || width <= 0 || height <= 0) return null
  const scale = Number(ds.scale) > 0 ? Number(ds.scale) : 1
  const offsetX = Number(ds.offset?.[0])
  const offsetY = Number(ds.offset?.[1])
  if (!Number.isFinite(offsetX) || !Number.isFinite(offsetY)) return null
  return {
    width,
    height,
    scale,
    left: -offsetX,
    top: -offsetY,
    right: width / scale - offsetX,
    bottom: height / scale - offsetY,
  }
}
export function nodeBounds(graph) {
  const nodes = Array.isArray(graph?._nodes) ? graph._nodes : []
  const at = (pair, index) => (pair !== null && pair !== undefined ? Number(pair[index]) : Number.NaN)
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const node of nodes) {
    const x = at(node?.pos, 0)
    const y = at(node?.pos, 1)
    const w = at(node?.size, 0)
    const h = at(node?.size, 1)
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) continue
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    maxX = Math.max(maxX, x + w)
    maxY = Math.max(maxY, y + h)
  }
  if (!Number.isFinite(minX) || maxX <= minX || maxY <= minY) return null
  return { minX, minY, maxX, maxY }
}
export function viewShowsAll(app) {
  const view = visibleRect(app?.canvas)
  const bounds = nodeBounds(app?.rootGraph ?? app?.graph)
  if (view === null || bounds === null) return false
  const margin = (view.right - view.left) * 0.02
  return bounds.minX >= view.left + margin && bounds.maxX <= view.right - margin
    && bounds.minY >= view.top + margin && bounds.maxY <= view.bottom - margin
}
/**
 * Frame the graph the way ComfyUI itself does: run its `FitView` command,
 * which is the exact code path behind the editor's own zoom-to-fit button
 * and therefore respects its margins, sidebars, and selection rules. The
 * bounding-box fallback uses the same camera semantics
 * (`screen = (graph + offset) * scale`) for frontends without commands.
 */
export async function fitCanvas(app) {
  // FitView toasts "Empty canvas" when the graph has no nodes. A load of
  // an empty workflow must not show a toast the user did not ask for.
  if (nodeBounds(app?.rootGraph ?? app?.graph) === null) return false
  const command = app?.extensionManager?.command
  if (typeof command?.execute === 'function') {
    try {
      await command.execute(FIT_COMMAND)
      return true
    } catch {
      // Fall through to the local fit.
    }
  }
  return fitCanvasByBounds(app)
}
export function fitCanvasByBounds(app) {
  const canvas = app?.canvas
  const ds = canvas?.ds
  const view = visibleRect(canvas)
  const bounds = nodeBounds(app?.rootGraph ?? app?.graph)
  if (ds === null || ds === undefined || view === null || bounds === null) return false
  const graphWidth = bounds.maxX - bounds.minX
  const graphHeight = bounds.maxY - bounds.minY
  const scale = Math.min(view.width / graphWidth, view.height / graphHeight) * 0.9
  ds.scale = Math.max(ds.min_scale ?? 0.1, Math.min(ds.max_scale ?? 10, scale))
  const centerX = (bounds.minX + bounds.maxX) / 2
  const centerY = (bounds.minY + bounds.maxY) / 2
  ds.offset = [
    view.width / (2 * ds.scale) - centerX,
    view.height / (2 * ds.scale) - centerY,
  ]
  canvas.setDirty?.(true, true)
  return true
}
export const FRAME_SETTLE_MS = 700

/**
 * Frame every node, and stop a FitView animation that would undo it.
 *
 * FitView frames the selection when one exists and then animates for about
 * 350ms. A selected node is left near 250% with the rest of the graph
 * off-screen. Writing the bounds camera afterwards both shows every node
 * and aborts that animation: litegraph drops it when the scale or offset
 * changes underneath.
 * @param {any} app - the editor's `comfyAPI.app.app`.
 * @returns {Promise<boolean>} whether the bounds camera was applied.
 */
export async function frameGraphNow(app) {
  await fitCanvas(app)
  return fitCanvasByBounds(app)
}
/**
 * Frame a loaded graph so the next screenshot shows every node.
 *
 * The frontend can write a cached camera after `loadGraphData` returns,
 * once the canvas is visible. The first fit lands immediately; two later
 * checks repeat it if that restore won.
 * @param {any} app - the editor's `comfyAPI.app.app`.
 * @param {{settleMs?: number}} [options] - `settleMs` is the gap between checks. Tests pass a short gap; the panel uses {@link FRAME_SETTLE_MS}.
 * @returns {Promise<boolean>} whether the view contains every node.
 */
export async function frameLoadedGraph(app, options = {}) {
  const settleMs = Number.isFinite(options.settleMs) ? options.settleMs : FRAME_SETTLE_MS
  const graph = () => app?.rootGraph ?? app?.graph
  if (nodeBounds(graph()) === null) return false
  if (!viewShowsAll(app)) await frameGraphNow(app)
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await new Promise(resolve => setTimeout(resolve, settleMs))
    if (nodeBounds(graph()) === null) return false
    if (viewShowsAll(app)) return true
    await frameGraphNow(app)
  }
  return viewShowsAll(app)
}
const FLASH_MS = 1600
/** Keep one overlay handler per canvas so overlapping flashes merge instead of stacking. */
const ACTIVE_FLASHES = new WeakMap()

/**
 * Outline the nodes a model edit touched for a moment. The highlight is a
 * canvas overlay, not `node.color`, because node colors serialize and
 * would turn a cosmetic flash into a workflow revision.
 *
 * ComfyUI calls `onDrawForeground(ctx, visibleArea)`: the second argument is
 * the visible rectangle, not the graph. The graph being painted is
 * `canvas.graph`, so the overlay reads nodes from there and forwards the
 * original arguments to any previous handler. Repeated calls extend the
 * shared deadline and union their ids, and expiry restores the previous
 * handler only if it is still ours.
 */
export function flashNodes(app, ids) {
  const canvas = app?.canvas
  if (canvas === null || canvas === undefined || typeof canvas.setDirty !== 'function') return
  const targets = new Set()
  for (const id of ids ?? []) {
    const value = Number(id)
    if (Number.isFinite(value)) targets.add(value)
  }
  if (targets.size === 0) return
  let state = ACTIVE_FLASHES.get(canvas)
  if (state === undefined || canvas.onDrawForeground !== state.draw) {
    const previous = canvas.onDrawForeground
    const next = { ids: new Set(), until: 0, previous, draw: null }
    next.draw = function drawEditHighlight(ctx, visibleArea) {
      if (typeof next.previous === 'function') next.previous.call(this, ctx, visibleArea)
      if (Date.now() > next.until) {
        if (canvas.onDrawForeground === next.draw) canvas.onDrawForeground = next.previous
        if (ACTIVE_FLASHES.get(canvas) === next) ACTIVE_FLASHES.delete(canvas)
        return
      }
      const graph = this?.graph ?? app?.graph ?? app?.rootGraph
      if (app?.rootGraph && graph !== app.rootGraph) return
      const scale = Number(this?.ds?.scale ?? canvas.ds?.scale) > 0
        ? Number(this?.ds?.scale ?? canvas.ds?.scale)
        : 1
      ctx.save()
      ctx.strokeStyle = 'rgba(96, 165, 250, .95)'
      ctx.lineWidth = 3 / scale
      for (const node of Array.isArray(graph?._nodes) ? graph._nodes : []) {
        if (!next.ids.has(Number(node.id))) continue
        const x = Number(node.pos?.[0])
        const y = Number(node.pos?.[1])
        const w = Number(node.size?.[0])
        const h = Number(node.size?.[1])
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) continue
        const pad = 5 / scale
        ctx.strokeRect(x - pad, y - pad, w + pad * 2, h + pad * 2)
      }
      ctx.restore()
      if (typeof this?.setDirty === 'function') this.setDirty(true, false)
      else canvas.setDirty(true, false)
    }
    ACTIVE_FLASHES.set(canvas, next)
    state = next
    canvas.onDrawForeground = next.draw
  }
  for (const id of targets) state.ids.add(id)
  state.until = Date.now() + FLASH_MS
  canvas.setDirty(true, true)
}

/**
 * Center an existing review target on screen and flash it briefly.
 *
 * Only locates nodes in the root graph while it is the graph being shown, so
 * a node inside an open subgraph or a node deleted from the canvas cannot be
 * mistaken for the review target. The camera is replaced in place without
 * touching selection, workflow data, or node colors.
 * @param {any} app - the editor's `comfyAPI.app.app`.
 * @param {number|string} id - the target node id.
 * @returns {boolean} whether the target exists and the camera moved to it.
 */
export function locateReviewNode(app, id) {
  if (app === null || app === undefined || app.isGraphReady === false) return false
  const canvas = app.canvas
  if (canvas === null || canvas === undefined) return false
  const rootGraph = app.rootGraph ?? app.graph
  if (rootGraph === null || rootGraph === undefined) return false
  if (app.rootGraph && app.graph && app.graph !== app.rootGraph) return false
  const shownGraph = canvas.graph ?? app.graph ?? rootGraph
  if (shownGraph !== rootGraph) return false
  if (typeof id !== 'number' && typeof id !== 'string') return false
  if (typeof id === 'string' && id.trim() === '') return false
  const targetId = Number(id)
  if (!Number.isFinite(targetId)) return false
  const nodes = Array.isArray(shownGraph._nodes) ? shownGraph._nodes : []
  const node = nodes.find(candidate => Number(candidate?.id) === targetId)
  if (node === undefined) return false
  const bounds = nodeBounds({ _nodes: [node] })
  const view = visibleRect(canvas)
  if (!bounds || !view) return false
  const ds = canvas.ds
  const w = bounds.maxX - bounds.minX
  const h = bounds.maxY - bounds.minY
  const fit = Math.min(view.width / w, view.height / h) * 0.9
  const scale = Math.max(ds.min_scale ?? 0.1, Math.min(ds.max_scale ?? 10, fit, 1))
  if (!Number.isFinite(scale) || scale <= 0) return false
  const centerX = bounds.minX + w / 2
  const centerY = bounds.minY + h / 2
  ds.scale = scale
  ds.offset = [
    view.width / (2 * scale) - centerX,
    view.height / (2 * scale) - centerY,
  ]
  canvas.setDirty?.(true, true)
  flashNodes(app, new Set([targetId]))
  return true
}
