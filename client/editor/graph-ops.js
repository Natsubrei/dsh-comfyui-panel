/** LiteGraph edit operations and read-only graph projection. */
export function findNode(graph, id) {
  if (typeof graph.getNodeById === 'function') return graph.getNodeById(id)
  // Node ids may be strings (see projectGraph); compare numerically.
  const wanted = Number(id)
  return graph._nodes_by_id?.[id]
    ?? graph._nodes_by_id?.[wanted]
    ?? (Array.isArray(graph._nodes) ? graph._nodes.find(node => Number(node.id) === wanted) : undefined)
}
export function coerceWidgetValue(widget, value) {
  if (widget === undefined) return value
  if (typeof widget.value === 'number') {
    const number = typeof value === 'number' ? value : Number(value)
    if (Number.isFinite(number)) return number
  }
  if (typeof widget.value === 'boolean') return value === true || value === 'true'
  if (typeof widget.value === 'string') return String(value)
  return value
}
export const MAX_VALUE_STRING = 240
export const MAX_PROJECTED_ENTRIES = 64

/** Bound one widget value to JSON-safe data the Host can store and a model can read. */
export function projectValue(value, depth = 0) {
  if (value === null || typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value)
  if (typeof value === 'string') return value.length > MAX_VALUE_STRING ? `${value.slice(0, MAX_VALUE_STRING)}…` : value
  if (depth >= 2) return '…'
  if (Array.isArray(value)) return value.slice(0, MAX_PROJECTED_ENTRIES).map(item => projectValue(item, depth + 1))
  if (typeof value === 'object') {
    const out = Object.create(null)
    for (const [key, item] of Object.entries(value).slice(0, MAX_PROJECTED_ENTRIES)) {
      if (key === '__proto__') continue
      out[key] = projectValue(item, depth + 1)
    }
    return out
  }
  return String(value)
}
export function describeOperation(operation, result) {
  switch (operation?.op) {
    case 'add_node':
      return `+${result?.type ?? operation.type ?? '?'} #${result?.id ?? '?'}`
    case 'remove_node':
      return `-${operation.id}`
    case 'set_widget':
      return `#${operation.id}.${operation.name}=${JSON.stringify(operation.value)}`
    case 'connect':
      return `#${operation.from?.id}:${operation.from?.output}→#${operation.to?.id}.${operation.to?.input}`
    case 'disconnect':
      return `#${operation.to?.id}.${operation.to?.input} ×`
    case 'move_node': {
      const [x, y] = Array.isArray(result?.pos) ? result.pos : []
      return `#${operation.id} @${x},${y}`
    }
    default:
      return String(operation?.op ?? '?')
  }
}
/**
 * Build the semantic projection from the live LiteGraph nodes, where widget
 * and input names are known. An input becomes `"<sourceNodeId>:<slot>"`,
 * matching what comfyui_edit's connect.from expects.
 */
export function projectGraph(app) {
  const graph = app.rootGraph ?? app.graph
  const nodes = Array.isArray(graph?._nodes) ? graph._nodes : []
  const links = graph?.links instanceof Map ? graph.links : new Map(Object.entries(graph?.links ?? {}))
  const linkOf = id => links.get(id) ?? links.get(String(id))
  const projected = []
  for (const node of nodes) {
    if (node === null || typeof node !== 'object') continue
    // LiteGraph 0.4x keeps node ids and link endpoints as strings while the
    // serialized workflow writes numbers. The panel posts numbers. The Host
    // also accepts the canonical spelling (`"9"`) and drops any other spelling.
    const id = Number(node.id)
    if (!Number.isSafeInteger(id) || typeof node.type !== 'string') continue
    const widgets = Object.create(null)
    for (const widget of Array.isArray(node.widgets) ? node.widgets : []) {
      if (widget === null || typeof widget !== 'object' || widget.value === undefined) continue
      const name = typeof widget.name === 'string' && widget.name.length > 0 ? widget.name : null
      if (name === null || name === '__proto__') continue
      widgets[name] = projectValue(widget.value)
    }
    const inputs = Object.create(null)
    for (const input of Array.isArray(node.inputs) ? node.inputs : []) {
      if (input === null || typeof input !== 'object') continue
      if (input.link === null || input.link === undefined) continue
      const link = linkOf(input.link)
      if (link === null || typeof link !== 'object') continue
      const originId = Number(link.origin_id)
      const originSlot = Number(link.origin_slot)
      if (!Number.isSafeInteger(originId) || !Number.isSafeInteger(originSlot)) continue
      inputs[String(input.name)] = `${originId}:${originSlot}`
    }
    const entry = { id, type: node.type, widgets, inputs }
    if (typeof node.title === 'string' && node.title.length > 0 && node.title !== node.type) entry.title = node.title
    if (node.mode === 2) entry.mode = 'mute'
    else if (node.mode === 4) entry.mode = 'bypass'
    projected.push(entry)
  }
  projected.sort((left, right) => left.id - right.id)
  const selected = Object.keys(app.canvas?.selected_nodes ?? {})
    .map(Number)
    .filter(Number.isInteger)
  return {
    nodes: projected,
    linkCount: links.size,
    selection: selected,
  }
}
export function applyOperation({ graph, LiteGraph, app, operation }) {
  const op = operation?.op
  if (op === 'add_node') {
    const node = LiteGraph.createNode(operation.type)
    if (node === undefined || node === null) throw new Error(`Unknown node type "${operation.type}"`)
    if (Array.isArray(operation.pos)) node.pos = operation.pos
    if (Number.isInteger(operation.id)) node.id = operation.id
    const widgets = Object.entries(operation.widgets ?? {})
    const requireWidget = name => {
      const widget = node.widgets?.find(candidate => candidate.name === name)
      if (widget === undefined) throw new Error(`Node ${node.id} (${operation.type}) has no widget "${name}"`)
      return widget
    }
    for (const [name] of widgets) requireWidget(name)
    graph.add(node)
    if (findNode(graph, node.id) !== node) throw new Error(`ComfyUI did not add node ${node.id} (${operation.type})`)
    for (const [name, value] of widgets) {
      const widget = requireWidget(name)
      widget.value = coerceWidgetValue(widget, value)
      widget.callback?.(widget.value, app?.canvas, node)
    }
    graph.setDirtyCanvas?.(true, true)
    return { op, id: node.id, type: node.type }
  }
  // connect/disconnect name their target either as `id` or as `to.id`; both
  // spellings reach the same node, so a caller that only reads the shape of
  // `to` still lands on the right slot.
  const linking = op === 'connect' || op === 'disconnect'
  const targetId = linking && !Number.isInteger(operation.id) ? operation.to?.id : operation.id
  const node = findNode(graph, targetId)
  if (node === undefined || node === null) {
    throw new Error(linking
      ? `Target node ${targetId ?? '(missing)'} not found; ${op} needs "id" or "to.id"`
      : `Node ${operation.id} not found`)
  }
  if (op === 'move_node') {
    // Repositioning is the one edit that changes nothing but `pos`: doing it
    // with remove+add would drop every link and widget value the node holds.
    const pos = operation.pos
    if (!Array.isArray(pos) || pos.length < 2 || !Number.isFinite(Number(pos[0])) || !Number.isFinite(Number(pos[1]))) {
      throw new Error(`Node ${operation.id} needs "pos": [x, y]`)
    }
    node.pos = [Number(pos[0]), Number(pos[1])]
    graph.setDirtyCanvas?.(true, true)
    return { op, id: node.id, pos: node.pos }
  }
  if (op === 'remove_node') {
    graph.remove(node)
    if (findNode(graph, node.id) != null) throw new Error(`ComfyUI did not remove node ${node.id}`)
    graph.setDirtyCanvas?.(true, true)
    return { op, id: operation.id }
  }
  if (op === 'set_widget') {
    const widget = node.widgets?.find(candidate => candidate.name === operation.name)
    if (widget === undefined) throw new Error(`Node ${operation.id} has no widget "${operation.name}"`)
    widget.value = coerceWidgetValue(widget, operation.value)
    widget.callback?.(widget.value, app?.canvas, node)
    return { op, id: operation.id, name: operation.name, value: widget.value }
  }
  if (op === 'connect' || op === 'disconnect') {
    const inputs = node.inputs ?? []
    const slot = inputs.findIndex(input => input.name === operation.to?.input)
    if (slot === -1) throw new Error(`Node ${node.id} has no input "${operation.to?.input}"`)
    if (op === 'connect') {
      const source = findNode(graph, operation.from?.id)
      if (source === undefined || source === null) throw new Error(`Source node ${operation.from?.id} not found`)
      const output = operation.from?.output ?? 0
      if (typeof source.connect !== 'function') throw new Error(`Source node ${source.id} cannot connect outputs`)
      const accepted = source.connect(output, node, slot)
      const connectedSlot = node.inputs?.findIndex(input => input.name === operation.to?.input)
      const linkId = node.inputs?.[connectedSlot]?.link
      const links = graph.links
      const link = linkId == null ? undefined : links?.get?.(linkId) ?? links?.get?.(String(linkId)) ?? links?.[linkId]
      if (!accepted || link == null
        || String(link.origin_id) !== String(source.id) || link.origin_slot !== output
        || String(link.target_id) !== String(node.id) || link.target_slot !== connectedSlot) {
        throw new Error(`ComfyUI did not connect ${source.id}:${output} to ${node.id}.${operation.to?.input}`)
      }
      return { op, from: operation.from, to: { id: node.id, input: operation.to?.input }, slot: connectedSlot }
    }
    if (typeof node.disconnectInput === 'function') node.disconnectInput(slot)
    else if (inputs[slot]?.link !== null && inputs[slot]?.link !== undefined) graph.removeLink(inputs[slot].link)
    if (node.inputs?.find(input => input.name === operation.to?.input)?.link != null) {
      throw new Error(`ComfyUI did not disconnect ${node.id}.${operation.to?.input}`)
    }
    graph.setDirtyCanvas?.(true, true)
    return { op, id: node.id, input: operation.to?.input }
  }
  throw new Error(`Unknown operation "${op}"`)
}
