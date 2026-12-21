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

const NODE_MODES = { always: 0, mute: 2, bypass: 4 }
const GROUP_COLOR = /^#[0-9a-f]{3,8}$/i

function parsePos(value) {
  if (!Array.isArray(value) || value.length < 2) return null
  const x = Number(value[0])
  const y = Number(value[1])
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null
  return [x, y]
}

function parseSize(value) {
  if (!Array.isArray(value) || value.length < 2) return null
  const w = Number(value[0])
  const h = Number(value[1])
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null
  return [w, h]
}

function applyNodeSize(node, size) {
  let [w, h] = size
  if (typeof node.computeSize === 'function') {
    const min = node.computeSize()
    if (Array.isArray(min) && min.length >= 2) {
      const minW = Number(min[0])
      const minH = Number(min[1])
      if (Number.isFinite(minW)) w = Math.max(w, minW)
      if (Number.isFinite(minH)) h = Math.max(h, minH)
    }
  }
  const next = [w, h]
  if (typeof node.setSize === 'function') node.setSize(next)
  else node.size = next
  return Array.isArray(node.size) ? [Number(node.size[0]), Number(node.size[1])] : next
}

function graphGroups(graph) {
  if (Array.isArray(graph?.groups)) return graph.groups
  if (Array.isArray(graph?._groups)) return graph._groups
  return []
}

function findGroup(graph, groupId) {
  if (groupId === null || groupId === undefined) return undefined
  const groups = graphGroups(graph)
  const numeric = Number(groupId)
  return groups.find(group =>
    group != null && (group.id === groupId || (Number.isFinite(numeric) && Number(group.id) === numeric))
  )
}

function groupBounding(group) {
  const raw = group?.bounding ?? group?._bounding
  if (raw != null && typeof raw.length === 'number' && raw.length >= 4) {
    return [Number(raw[0]), Number(raw[1]), Number(raw[2]), Number(raw[3])]
  }
  const pos = Array.isArray(group?.pos) ? group.pos : [0, 0]
  const size = Array.isArray(group?.size) ? group.size : [0, 0]
  return [Number(pos[0]) || 0, Number(pos[1]) || 0, Number(size[0]) || 0, Number(size[1]) || 0]
}

function resolveGroupNodes(graph, ids) {
  if (!Array.isArray(ids) || ids.length === 0) {
    throw new Error('Group "nodes" must be a non-empty array of node ids')
  }
  const resolved = []
  for (const id of ids) {
    const node = findNode(graph, id)
    if (node === undefined || node === null) {
      throw new Error(`Group node ${id} not found`)
    }
    resolved.push(node)
  }
  return resolved
}

function fitGroupToNodes(group, nodeObjs, padding = 20) {
  const pad = Number.isFinite(Number(padding)) && Number(padding) >= 0 ? Number(padding) : 20
  if (typeof group.resizeTo === 'function') {
    group.resizeTo(nodeObjs, pad)
    return
  }
  const titleHeight = 30
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const node of nodeObjs) {
    const x = Number(node.pos?.[0] ?? 0)
    const y = Number(node.pos?.[1] ?? 0)
    const w = Number(node.size?.[0] ?? 200)
    const h = Number(node.size?.[1] ?? 100)
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (x + w > maxX) maxX = x + w
    if (y + h > maxY) maxY = y + h
  }
  group.pos = [minX - pad, minY - pad - titleHeight]
  group.size = [(maxX - minX) + pad * 2, (maxY - minY) + pad * 2 + titleHeight]
}

function parseGroupColor(value) {
  if (typeof value !== 'string' || !GROUP_COLOR.test(value.trim())) {
    throw new Error(`Invalid group color "${value}"; expected hex color like #3f789e`)
  }
  return value.trim()
}

function parseGroupFontSize(value) {
  const fontSize = Number(value)
  if (!Number.isFinite(fontSize) || fontSize <= 0) {
    throw new Error(`Invalid group fontSize "${value}"`)
  }
  return fontSize
}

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
    case 'set_title':
      return `#${result?.id ?? operation.id} "${result?.title ?? operation.title ?? ''}"`
    case 'set_mode':
      return `#${result?.id ?? operation.id} ${result?.mode ?? operation.mode ?? '?'}`
    case 'connect':
      return `#${operation.from?.id}:${operation.from?.output}→#${operation.to?.id}.${operation.to?.input}`
    case 'disconnect':
      return `#${operation.to?.id}.${operation.to?.input} ×`
    case 'move_node': {
      const parts = []
      if (Array.isArray(result?.pos)) parts.push(`@${result.pos[0]},${result.pos[1]}`)
      if (Array.isArray(result?.size)) parts.push(`${result.size[0]}×${result.size[1]}`)
      if (parts.length === 0) parts.push('@undefined,undefined')
      return `#${operation.id} ${parts.join(' ')}`
    }
    case 'add_group':
      return `+group "${result?.title ?? operation.title ?? ''}" #${result?.group ?? '?'}`
    case 'update_group':
      return `~group #${result?.group ?? operation.group ?? '?'}`
    case 'remove_group':
      return `-group #${result?.group ?? operation.group ?? '?'}`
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
    let requestedSize = null
    if (operation.size !== undefined) {
      requestedSize = parseSize(operation.size)
      if (requestedSize === null) {
        throw new Error(`Node ${node.id} (${operation.type}) needs "size": [width, height] with positive numbers`)
      }
    }
    if (typeof operation.title === 'string' && operation.title.trim().length > 0) {
      node.title = operation.title.trim()
    }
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
    if (requestedSize !== null) applyNodeSize(node, requestedSize)
    graph.setDirtyCanvas?.(true, true)
    return { op, id: node.id, type: node.type, title: node.title }
  }
  if (op === 'add_group') {
    if (typeof LiteGraph?.LGraphGroup !== 'function') {
      throw new Error('This ComfyUI frontend does not support LiteGraph.LGraphGroup')
    }
    const title = typeof operation.title === 'string' && operation.title.trim().length > 0
      ? operation.title.trim()
      : 'Group'
    let nodeObjs = null
    let parsedPos = null
    let parsedSize = null
    if (operation.nodes !== undefined) {
      nodeObjs = resolveGroupNodes(graph, operation.nodes)
    } else {
      parsedPos = parsePos(operation.pos)
      parsedSize = parseSize(operation.size)
      if (parsedPos === null || parsedSize === null) {
        throw new Error('add_group needs "nodes" or both "pos": [x, y] and "size": [width, height]')
      }
    }
    const color = operation.color !== undefined ? parseGroupColor(operation.color) : null
    const fontSize = operation.fontSize !== undefined ? parseGroupFontSize(operation.fontSize) : null
    const group = new LiteGraph.LGraphGroup(title)
    if (nodeObjs !== null) {
      fitGroupToNodes(group, nodeObjs, operation.padding ?? 20)
    } else {
      group.pos = parsedPos
      group.size = parsedSize
    }
    if (color !== null) group.color = color
    if (fontSize !== null) group.font_size = fontSize
    graph.add(group)
    if (!graphGroups(graph).includes(group)) {
      throw new Error(`ComfyUI did not add group "${group.title}"`)
    }
    graph.setDirtyCanvas?.(true, true)
    return {
      op: 'add_group',
      group: group.id,
      title: group.title,
      bounding: groupBounding(group),
      nodes: nodeObjs !== null ? nodeObjs.map(item => item.id) : [],
    }
  }
  if (op === 'update_group') {
    const group = findGroup(graph, operation.group)
    if (group === undefined || group === null) {
      throw new Error(`Group ${operation.group} not found`)
    }
    let nextTitle = null
    if (operation.title !== undefined) {
      if (typeof operation.title !== 'string' || operation.title.trim().length === 0) {
        throw new Error(`Group ${group.id} needs a non-empty "title" string`)
      }
      nextTitle = operation.title.trim()
    }
    const nodeObjs = operation.nodes !== undefined ? resolveGroupNodes(graph, operation.nodes) : null
    let parsedPos = null
    if (operation.pos !== undefined) {
      parsedPos = parsePos(operation.pos)
      if (parsedPos === null) throw new Error(`Group ${group.id} needs "pos": [x, y]`)
    }
    let parsedSize = null
    if (operation.size !== undefined) {
      parsedSize = parseSize(operation.size)
      if (parsedSize === null) throw new Error(`Group ${group.id} needs "size": [width, height] with positive numbers`)
    }
    const color = operation.color !== undefined ? parseGroupColor(operation.color) : null
    const fontSize = operation.fontSize !== undefined ? parseGroupFontSize(operation.fontSize) : null
    if (nextTitle !== null) group.title = nextTitle
    if (nodeObjs !== null) fitGroupToNodes(group, nodeObjs, operation.padding ?? 20)
    if (parsedPos !== null) group.pos = parsedPos
    if (parsedSize !== null) group.size = parsedSize
    if (color !== null) group.color = color
    if (fontSize !== null) group.font_size = fontSize
    graph.setDirtyCanvas?.(true, true)
    return {
      op: 'update_group',
      group: group.id,
      title: group.title,
      bounding: groupBounding(group),
    }
  }
  if (op === 'remove_group') {
    const group = findGroup(graph, operation.group)
    if (group === undefined || group === null) {
      throw new Error(`Group ${operation.group} not found`)
    }
    graph.remove(group)
    if (graphGroups(graph).includes(group)) {
      throw new Error(`ComfyUI did not remove group ${operation.group}`)
    }
    graph.setDirtyCanvas?.(true, true)
    return { op: 'remove_group', group: operation.group }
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
  if (op === 'set_title') {
    if (typeof operation.title !== 'string' || operation.title.trim().length === 0) {
      throw new Error(`Node ${node.id} needs a non-empty "title" string`)
    }
    node.title = operation.title.trim()
    graph.setDirtyCanvas?.(true, true)
    return { op: 'set_title', id: node.id, title: node.title }
  }
  if (op === 'set_mode') {
    if (typeof operation.mode !== 'string' || !Object.hasOwn(NODE_MODES, operation.mode)) {
      throw new Error(`Node ${node.id} has invalid mode "${operation.mode}"; expected "always", "mute", or "bypass"`)
    }
    node.mode = NODE_MODES[operation.mode]
    graph.setDirtyCanvas?.(true, true)
    return { op: 'set_mode', id: node.id, mode: operation.mode }
  }
  if (op === 'move_node') {
    // Repositioning/resizing changes only `pos` and/or `size`: doing it
    // with remove+add would drop every link and widget value the node holds.
    const hasPos = operation.pos !== undefined
    const hasSize = operation.size !== undefined
    if (!hasPos && !hasSize) {
      throw new Error(`Node ${operation.id} needs "pos": [x, y] or "size": [width, height]`)
    }
    let parsedPos = null
    if (hasPos) {
      parsedPos = parsePos(operation.pos)
      if (parsedPos === null) {
        throw new Error(`Node ${operation.id} needs "pos": [x, y]`)
      }
    }
    let parsedSize = null
    if (hasSize) {
      parsedSize = parseSize(operation.size)
      if (parsedSize === null) {
        throw new Error(`Node ${operation.id} needs "pos": [x, y] or valid "size": [width, height]`)
      }
    }
    if (parsedPos !== null) node.pos = parsedPos
    let appliedSize = null
    if (parsedSize !== null) appliedSize = applyNodeSize(node, parsedSize)
    graph.setDirtyCanvas?.(true, true)
    const result = { op, id: node.id }
    if (parsedPos !== null) result.pos = node.pos
    if (appliedSize !== null) result.size = appliedSize
    return result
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
