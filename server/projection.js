/**
 * Semantic projection of a ComfyUI UI workflow.
 *
 * The raw UI workflow is a serialization format: widget values are positional
 * arrays, links are numeric rows, and nothing names an input's source. The
 * panel therefore sends a projection built from the live LiteGraph nodes, where
 * widget names, input names, and link endpoints are known. This module is the
 * Host-side contract for that payload plus a best-effort projection from the
 * raw workflow when an older panel did not send one.
 *
 * Two invariants keep the projection cheap for a model to read:
 *  - every value is JSON-safe, deduplicated, and bounded;
 *  - an input is written as `"<sourceNodeId>:<sourceSlot>"`, which is exactly
 *    the pair `comfyui_edit`'s `connect.from` expects.
 */

export const MAX_NODES = 600
const MAX_GROUPS = 100
const MAX_ENTRIES = 64
const MAX_STRING = 240
const MAX_DEPTH = 2
const MAX_LAYOUT_ENTRIES = 200

/** Bound for untruncated widget strings on a precise read (`fullWidgets`). */
const FULL_WIDGET_STRING = 100_000

/**
 * Bound one arbitrary widget value to JSON-safe data.
 * @param {unknown} value - a widget value.
 * @param {number} [depth] - nesting depth.
 * @param {{ maxString?: number }} [options] - `maxString` raises the string cap (precise read).
 */
export function projectValue(value, depth = 0, options = {}) {
  const maxString = Number.isFinite(options.maxString) ? options.maxString : MAX_STRING
  if (value === null || typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value)
  if (typeof value === 'string') return value.length > maxString ? `${value.slice(0, maxString)}…` : value
  if (depth >= MAX_DEPTH) return '…'
  if (Array.isArray(value)) return value.slice(0, MAX_ENTRIES).map(item => projectValue(item, depth + 1, options))
  if (typeof value === 'object') {
    const out = {}
    for (const [key, item] of Object.entries(value).slice(0, MAX_ENTRIES)) {
      if (key === '__proto__') continue
      out[key] = projectValue(item, depth + 1, options)
    }
    return out
  }
  return String(value)
}

/** Accept a widget map from the panel, dropping prototype keys and non-data values. */
function projectWidgets(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out = {}
  for (const [name, value] of Object.entries(raw).slice(0, MAX_ENTRIES)) {
    if (typeof name !== 'string' || name.length === 0 || name === '__proto__') continue
    if (value === undefined) continue
    out[name.slice(0, 120)] = projectValue(value)
  }
  return out
}

/**
 * Accept a node or selection id.
 *
 * A safe integer stays itself. A string is kept only when it is the canonical
 * base-10 spelling of a safe integer (`String(id) === value`). `"9"` stays.
 * `"09"` parses as 9 but is not that spelling, and neither are `"9.0"` and
 * `" 9"`. A rejected id drops that node only.
 * @param {unknown} value - a node id or a selection entry.
 * @returns {number | null} the integer, or null when the value is not one.
 */
function coerceId(value) {
  if (typeof value === 'number') return Number.isSafeInteger(value) ? value : null
  if (typeof value !== 'string') return null
  const id = Number(value)
  if (!Number.isSafeInteger(id) || String(id) !== value) return null
  return id
}

/** Accept the `name -> "id:slot"` input map, keeping only well-formed references. */
function projectInputs(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out = {}
  for (const [name, source] of Object.entries(raw).slice(0, MAX_ENTRIES)) {
    if (typeof name !== 'string' || typeof source !== 'string') continue
    if (name === '__proto__') continue
    if (!/^\d+:\d+$/.test(source)) continue
    out[name.slice(0, 120)] = source
  }
  return out
}

/**
 * Validate and bound a projection produced by the panel.
 * @param raw - the `semantic` field of a `/api/comfyui/state` body.
 * @returns the projection, or null when the payload is not a projection.
 */
export function sanitizeSemantic(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null
  if (!Array.isArray(raw.nodes)) return null
  const nodes = []
  for (const node of raw.nodes.slice(0, MAX_NODES)) {
    if (node === null || typeof node !== 'object') continue
    const id = coerceId(node.id)
    if (id === null || typeof node.type !== 'string') continue
    const projected = {
      id,
      type: node.type.slice(0, 120),
      widgets: projectWidgets(node.widgets),
      inputs: projectInputs(node.inputs),
    }
    if (typeof node.title === 'string' && node.title.length > 0 && node.title !== node.type) {
      projected.title = node.title.slice(0, 120)
    }
    if (node.mode === 'mute' || node.mode === 'bypass') projected.mode = node.mode
    nodes.push(projected)
  }
  nodes.sort((left, right) => left.id - right.id)
  return {
    nodes,
    linkCount: Number.isInteger(raw.linkCount) ? raw.linkCount : null,
    selection: Array.isArray(raw.selection)
      ? [...new Set(raw.selection.map(coerceId).filter(id => id !== null))].slice(0, 64)
      : [],
  }
}

/**
 * Project the raw UI workflow when no live projection is available (an older
 * panel, or a record persisted before projections existed). Widgets are
 * positional arrays here because only the editor knows their names.
 * @param workflow - the UI workflow JSON.
 * @returns a projection with `projectedFrom: 'workflow'`.
 */
/**
 * Project canvas groups from a UI workflow JSON.
 * @param {any} workflow - the UI workflow JSON.
 * @returns {{ id: number, title: string, bounding: number[] | null, color: string | null }[]}
 */
export function projectGroups(workflow) {
  const sourceGroups = Array.isArray(workflow?.groups) ? workflow.groups : []
  const groups = []
  for (let index = 0; index < Math.min(sourceGroups.length, MAX_GROUPS); index += 1) {
    const group = sourceGroups[index]
    if (group === null || typeof group !== 'object') continue
    const id = coerceId(group.id) ?? index
    const title = typeof group.title === 'string' ? group.title.slice(0, 120) : ''
    const bounding = Array.isArray(group.bounding)
      && group.bounding.length >= 4
      && group.bounding.slice(0, 4).every(n => typeof n === 'number' && Number.isFinite(n))
      ? group.bounding.slice(0, 4)
      : null
    const color = typeof group.color === 'string' && group.color.length > 0 ? group.color.slice(0, 64) : null
    groups.push({ id, title, bounding, color })
  }
  return groups
}

export function projectFromWorkflow(workflow) {
  const sourceNodes = Array.isArray(workflow?.nodes) ? workflow.nodes : []
  const rows = Array.isArray(workflow?.links) ? workflow.links : []
  const links = new Map()
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 5) continue
    links.set(row[0], { originId: row[1], originSlot: row[2] })
  }
  const nodes = []
  for (const node of sourceNodes.slice(0, MAX_NODES)) {
    if (node === null || typeof node !== 'object') continue
    const id = coerceId(node.id)
    if (id === null || typeof node.type !== 'string') continue
    const inputs = {}
    for (const input of Array.isArray(node.inputs) ? node.inputs : []) {
      if (input === null || typeof input !== 'object' || input.link === null || input.link === undefined) continue
      const link = links.get(input.link)
      if (link === undefined || input.name === '__proto__') continue
      inputs[String(input.name)] = `${link.originId}:${link.originSlot}`
    }
    const projected = { id, type: node.type.slice(0, 120) }
    if (typeof node.title === 'string' && node.title.length > 0 && node.title !== node.type) {
      projected.title = node.title.slice(0, 120)
    }
    if (Array.isArray(node.widgets_values)) projected.widgetsValues = projectValue(node.widgets_values)
    projected.widgets = {}
    projected.inputs = inputs
    nodes.push(projected)
  }
  nodes.sort((left, right) => left.id - right.id)
  return { nodes, groups: projectGroups(workflow), linkCount: rows.length, selection: [] }
}

/**
 * The one-line runtime-context digest for a session desktop.
 * @param state - the session's stored state.
 * @param {{connected?: boolean, run?: any, device?: string | null}} [options] - what the Host knows beyond the stored graph.
 * @returns one short line, or '' when there is nothing to say.
 */
export function digestLine(state, { connected = false, run = null, device = null } = {}) {
  if (state === undefined || state === null) return ''
  const parts = [
    `rev ${state.revision}`,
    `${state.nodes} node${state.nodes === 1 ? '' : 's'}`,
    `${state.links} link${state.links === 1 ? '' : 's'}`,
  ]
  // The name is what the panel bar and the saved-slot list agree on, so it
  // belongs in the one line that tells the model which workflow it is editing.
  if (typeof state.name === 'string' && state.name.length > 0) parts.splice(1, 0, `"${state.name}"`)
  const selection = state.semantic?.selection ?? []
  if (selection.length > 0) parts.push(`selected ${selection.slice(0, 8).join(', ')}`)
  // One tab is the normal case and needs no words; more than one means the
  // editor is holding a workflow the model cannot see in the graph alone, so
  // the line names the one whose graph was synced.
  const tabs = Array.isArray(state.tabs) ? state.tabs : []
  if (tabs.length > 1) {
    const active = tabs.find(tab => tab.active === true)
    parts.push(active !== undefined && typeof active.name === 'string' && active.name.length > 0
      ? `${tabs.length} tabs, on "${active.name}"`
      : `${tabs.length} tabs`)
  }
  if (run?.status === 'running') {
    const progress = run.max > 0 ? ` ${run.value ?? '?'}/${run.max}` : ''
    parts.push(`running${progress}`)
  } else if (run?.status === 'queued') {
    parts.push('queued')
  } else if (run?.status === 'error') {
    parts.push('last run failed')
  }
  if (device === 'cpu') {
    parts.push('device: cpu — generation is slow on CPU; warn the user of expected time before running heavy samplers')
  }
  parts.push(connected ? 'panel open' : 'panel closed')
  return `ComfyUI: ${parts.join(' · ')}.`
}

/**
 * Drop view-only canvas state from a UI workflow.
 *
 * The ComfyUI frontend writes `extra.ds` (zoom and pan offset) into every
 * serialization while "save and restore canvas position" is enabled, so
 * scrolling the canvas, zooming, or resizing the panel would otherwise look
 * like a graph edit and bump the revision the model reads.
 * @param workflow - a UI workflow object.
 * @returns the same object when it carries no view state, else a shallow copy.
 */
export function stripViewState(workflow) {
  if (workflow === null || typeof workflow !== 'object') return workflow
  const extra = workflow.extra
  if (extra === null || typeof extra !== 'object' || Array.isArray(extra)) return workflow
  if (!Object.prototype.hasOwnProperty.call(extra, 'ds')) return workflow
  const { ds: viewState, ...rest } = extra
  // An emptied `extra` must disappear entirely: `{}` and a missing key are
  // different signatures, so keeping it would still look like an edit.
  if (Object.keys(rest).length === 0) {
    const { extra: _extra, ...graph } = workflow
    return graph
  }
  return { ...workflow, extra: rest }
}

/**
 * Stable signature of the normalized UI workflow only.
 *
 * Edit protection compares this string. Selection and the API prompt stay out:
 * selecting a node is not a graph edit, and the prompt is a derived view of the
 * same canvas the UI workflow already describes.
 * @param {unknown} workflow - a UI workflow object, possibly carrying view state.
 * @returns {string} JSON of the view-stripped workflow, or `"null"` when absent.
 */
export function graphSignatureOf(workflow) {
  if (workflow === null || typeof workflow !== 'object' || Array.isArray(workflow)) return 'null'
  return JSON.stringify(stripViewState(workflow))
}

/**
 * Pairs of nodes whose canvas boxes overlap, plus pairs closer than `gap`.
 *
 * A workflow that reads correctly has no overlapping boxes: the model cannot
 * see the canvas, and a `pos` list that "looks fine" in JSON hides the fact
 * that two boxes share pixels. Measuring it here means every reader of
 * `comfyui_graph_read layout=true` gets the verdict instead of recomputing it.
 * @param nodes - projected nodes carrying `pos` and `size`.
 * @param [options] - `gap` is the distance below which a pair counts as tight.
 * Lists are capped at 200 entries each; `truncated` reports which list hit the cap.
 * @returns `{ overlaps, tight, missing, truncated: { overlaps: boolean, tight: boolean } }`,
 *   each list holding `{ a, b }` id pairs (missing holds bare ids).
 */
export function layoutReport(nodes, { gap = 16 } = {}) {
  const boxes = []
  const missing = []
  for (const node of Array.isArray(nodes) ? nodes : []) {
    const id = node?.id
    const pos = node?.pos
    const size = node?.size
    if (!Array.isArray(pos) || !Array.isArray(size) || pos.length < 2 || size.length < 2) {
      missing.push(id)
      continue
    }
    const [x, y] = pos.map(Number)
    const [w, h] = size.map(Number)
    if (![x, y, w, h].every(Number.isFinite)) {
      missing.push(id)
      continue
    }
    boxes.push({ id, x, y, w, h })
  }
  const overlaps = []
  const tight = []
  let overlapsTruncated = false
  let tightTruncated = false
  pairs: for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i]
      const b = boxes[j]
      const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
      const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
      if (overlapX > 0 && overlapY > 0) {
        if (overlaps.length < MAX_LAYOUT_ENTRIES) {
          overlaps.push({ a: a.id, b: b.id, x: Math.round(overlapX), y: Math.round(overlapY) })
        } else {
          overlapsTruncated = true
        }
      } else {
        // Chebyshev separation: how many pixels of clearance the pair keeps.
        const distanceX = Math.max(a.x - (b.x + b.w), b.x - (a.x + a.w))
        const distanceY = Math.max(a.y - (b.y + b.h), b.y - (a.y + a.h))
        const clearance = Math.max(distanceX, distanceY)
        if (clearance <= gap) {
          if (tight.length < MAX_LAYOUT_ENTRIES) {
            tight.push({ a: a.id, b: b.id, gap: Math.round(clearance) })
          } else {
            tightTruncated = true
          }
        }
      }
      if (overlapsTruncated && tightTruncated) break pairs
    }
  }
  return { overlaps, tight, missing, truncated: { overlaps: overlapsTruncated, tight: tightTruncated } }
}

/**
 * @typedef {{
 *   nodeIds?: Iterable<unknown>,
 *   nodeTypes?: Iterable<unknown>,
 *   search?: unknown,
 *   upstreamDepth?: unknown,
 *   downstreamDepth?: unknown,
 *   fullWidgets?: unknown,
 *   limit?: unknown,
 *   includeWidgets?: unknown,
 *   includeConnections?: unknown,
 * }} GraphQuery
 */

/**
 * Filter a projection for a precise `comfyui_graph_read`.
 *
 * Builds a temporary id→node Map and adjacency lists for BFS; nothing is
 * indexed across calls. Seed filters (`nodeIds`, `nodeTypes`, `search`) pick
 * starting nodes; `upstreamDepth` / `downstreamDepth` expand along links.
 * `includeWidgets` / `includeConnections` shape each returned node;
 * `fullWidgets` raises the string cap and attaches raw `widgetsValues` from
 * the UI workflow when present.
 *
 * @param {{ nodes?: any[], groups?: any[], linkCount?: number | null, selection?: number[] } | null | undefined} semantic
 * @param {any} [workflow] - the UI workflow, used only for untruncated widgetsValues.
 * @param {GraphQuery} [query]
 * @returns {{ nodes: any[], groups: { id: number, title: string, bounding: number[] | null, color: string | null }[], matched: number, truncated: boolean, linkCount: number | null, selection: number[] }}
 */
export function queryProjection(semantic, workflow = null, query = {}) {
  const source = Array.isArray(semantic?.nodes) ? semantic.nodes : []
  /** @type {Map<number, any>} */
  const byId = new Map()
  for (const node of source) {
    const id = coerceId(node?.id)
    if (id === null) continue
    byId.set(id, node)
  }

  /** @type {Map<number, Set<number>>} */
  const upstreamOf = new Map()
  /** @type {Map<number, Set<number>>} */
  const downstreamOf = new Map()
  const link = (from, to) => {
    if (!byId.has(from) || !byId.has(to)) return
    if (!upstreamOf.has(to)) upstreamOf.set(to, new Set())
    upstreamOf.get(to).add(from)
    if (!downstreamOf.has(from)) downstreamOf.set(from, new Set())
    downstreamOf.get(from).add(to)
  }
  for (const node of byId.values()) {
    const inputs = node?.inputs
    if (inputs === null || typeof inputs !== 'object' || Array.isArray(inputs)) continue
    for (const source of Object.values(inputs)) {
      if (typeof source !== 'string') continue
      const match = /^(\d+):(\d+)$/.exec(source)
      if (match === null) continue
      link(Number(match[1]), node.id)
    }
  }
  // UI link rows fill gaps when a projection omitted an input name.
  const rows = Array.isArray(workflow?.links) ? workflow.links : []
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 5) continue
    const originId = coerceId(row[1])
    const targetId = coerceId(row[3])
    if (originId === null || targetId === null) continue
    link(originId, targetId)
  }

  const nodeIdFilter = parseIdSet(query.nodeIds)
  const typeFilter = parseStringSet(query.nodeTypes)
  const search = typeof query.search === 'string' ? query.search.trim().toLowerCase() : ''
  const hasSeedFilter = nodeIdFilter !== null || typeFilter !== null || search.length > 0

  /** @type {number[]} */
  let seeds = []
  for (const node of byId.values()) {
    if (nodeIdFilter !== null && !nodeIdFilter.has(node.id)) continue
    if (typeFilter !== null && !typeFilter.has(node.type)) continue
    if (search.length > 0 && !nodeMatchesSearch(node, search)) continue
    seeds.push(node.id)
  }
  if (!hasSeedFilter) seeds = [...byId.keys()]

  const upstreamDepth = parseDepth(query.upstreamDepth)
  const downstreamDepth = parseDepth(query.downstreamDepth)
  /** @type {Set<number>} */
  const selected = new Set(seeds)
  if (upstreamDepth > 0) expandBfs(selected, seeds, upstreamOf, upstreamDepth)
  if (downstreamDepth > 0) expandBfs(selected, seeds, downstreamOf, downstreamDepth)

  const matched = selected.size
  const limit = parseLimit(query.limit, matched)
  const ordered = [...selected].sort((a, b) => a - b).slice(0, limit)
  const includeWidgets = query.includeWidgets !== false
  const includeConnections = query.includeConnections !== false
  const fullWidgets = query.fullWidgets === true
  const valueOptions = fullWidgets ? { maxString: FULL_WIDGET_STRING } : {}
  /** @type {Map<number, any>} */
  const workflowById = new Map()
  if (fullWidgets && Array.isArray(workflow?.nodes)) {
    for (const node of workflow.nodes) {
      const id = coerceId(node?.id)
      if (id !== null) workflowById.set(id, node)
    }
  }

  const nodes = ordered.map(id => {
    const node = byId.get(id)
    /** @type {Record<string, unknown>} */
    const out = { id: node.id, type: node.type }
    if (typeof node.title === 'string' && node.title.length > 0) out.title = node.title
    if (node.mode === 'mute' || node.mode === 'bypass') out.mode = node.mode
    if (includeWidgets) {
      const named = node.widgets !== null && typeof node.widgets === 'object' && !Array.isArray(node.widgets)
        ? node.widgets
        : null
      // Workflow projections keep an empty widgets map beside positional
      // widgetsValues; prefer the positional array so a legacy read still sees it.
      if (Array.isArray(node.widgetsValues)) {
        out.widgetsValues = projectValue(node.widgetsValues, 0, valueOptions)
      }
      // Keep an empty widgets map when the projection had one, so a default
      // read without filters stays the same shape as before precise query.
      if (named !== null) {
        out.widgets = projectValue(named, 0, valueOptions)
      }
      if (fullWidgets) {
        const raw = workflowById.get(id)
        if (Array.isArray(raw?.widgets_values)) {
          out.widgetsValues = projectValue(raw.widgets_values, 0, valueOptions)
        }
      }
    }
    if (includeConnections && node.inputs !== null && typeof node.inputs === 'object' && !Array.isArray(node.inputs)) {
      out.inputs = { ...node.inputs }
    }
    return out
  })

  return {
    nodes,
    groups: Array.isArray(semantic?.groups) ? semantic.groups : projectGroups(workflow),
    matched,
    truncated: matched > nodes.length,
    linkCount: Number.isInteger(semantic?.linkCount) ? semantic.linkCount : null,
    selection: Array.isArray(semantic?.selection) ? semantic.selection : [],
  }
}

/** @param {unknown} value */
function parseIdSet(value) {
  if (value === undefined || value === null || !Array.isArray(value)) return null
  // A provided nodeIds list is a filter even when every entry is unusable.
  // Treating that as "no filter" would return the whole graph.
  const ids = new Set()
  for (const entry of value) {
    const id = coerceId(entry)
    if (id !== null) ids.add(id)
  }
  return ids
}

/** @param {unknown} value */
function parseStringSet(value) {
  if (value === undefined || value === null || !Array.isArray(value)) return null
  // A provided nodeTypes list is a filter even when every entry is unusable.
  // Treating that as "no filter" would return the whole graph.
  const names = new Set()
  for (const entry of value) {
    if (typeof entry === 'string' && entry.length > 0) names.add(entry)
  }
  return names
}

/** @param {unknown} value */
function parseDepth(value) {
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(number) || number <= 0) return 0
  return Math.min(32, Math.floor(number))
}

/** @param {unknown} value @param {number} matched */
function parseLimit(value, matched) {
  if (value === undefined || value === null) return Math.min(matched, MAX_NODES)
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(number) || number < 1) return Math.min(matched, MAX_NODES)
  return Math.min(MAX_NODES, Math.floor(number), matched)
}

/**
 * @param {Set<number>} selected
 * @param {number[]} seeds
 * @param {Map<number, Set<number>>} adjacency
 * @param {number} maxDepth
 */
function expandBfs(selected, seeds, adjacency, maxDepth) {
  /** @type {{ id: number, depth: number }[]} */
  const queue = seeds.map(id => ({ id, depth: 0 }))
  const seen = new Set(seeds)
  while (queue.length > 0) {
    const { id, depth } = queue.shift()
    if (depth >= maxDepth) continue
    for (const next of adjacency.get(id) ?? []) {
      if (seen.has(next)) continue
      seen.add(next)
      selected.add(next)
      queue.push({ id: next, depth: depth + 1 })
    }
  }
}

/** @param {any} node @param {string} search */
function nodeMatchesSearch(node, search) {
  if (typeof node.type === 'string' && node.type.toLowerCase().includes(search)) return true
  if (typeof node.title === 'string' && node.title.toLowerCase().includes(search)) return true
  const widgets = node.widgets
  if (widgets !== null && typeof widgets === 'object' && !Array.isArray(widgets)) {
    for (const [name, value] of Object.entries(widgets)) {
      if (name.toLowerCase().includes(search)) return true
      if (valueMatchesSearch(value, search)) return true
    }
  }
  if (Array.isArray(node.widgetsValues) && valueMatchesSearch(node.widgetsValues, search)) return true
  return false
}

/** @param {unknown} value @param {string} search */
function valueMatchesSearch(value, search) {
  if (typeof value === 'string') return value.toLowerCase().includes(search)
  if (typeof value === 'number' || typeof value === 'boolean') return String(value).toLowerCase().includes(search)
  if (Array.isArray(value)) return value.some(item => valueMatchesSearch(item, search))
  if (value !== null && typeof value === 'object') {
    return Object.entries(value).some(([key, item]) => (
      key.toLowerCase().includes(search) || valueMatchesSearch(item, search)
    ))
  }
  return false
}

