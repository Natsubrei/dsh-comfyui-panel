/** Compare actual, detached snapshots. The projection supplies named widgets,
 * the serialized graph supplies positions, groups and exact link endpoints. */
function byId(items) {
  const map = new Map()
  for (const [index, item] of (items ?? []).entries()) {
    if (item && Number.isSafeInteger(Number(item.id ?? index))) map.set(Number(item.id ?? index), item)
  }
  return map
}

function allIds(a, b) {
  return [...new Set([...a.keys(), ...b.keys()])].sort((left, right) => left - right)
}

function groupId(group) {
  if (group === null || typeof group !== 'object' || group.id === null || group.id === undefined || group.id === '') return null
  const id = Number(group.id)
  return Number.isSafeInteger(id) ? id : null
}

function indexGroups(items) {
  return (items ?? []).map((group, index) => ({
    group: group && typeof group === 'object' ? group : {},
    index,
    id: groupId(group),
  }))
}

function groupFingerprint(group) {
  return JSON.stringify([group.title ?? '', group.bounding ?? null, group.color ?? null])
}

// Match explicit ids first, then identical anonymous groups (so reordering is
// quiet), and finally a unique non-empty title. Never pair by list position.
function groupPairs(before, after) {
  const pairs = []
  const removed = []
  const added = []
  const oldById = new Map()
  const newById = new Map()
  const oldAnonymous = []
  const newAnonymous = []
  for (const entry of before) {
    if (entry.id === null) oldAnonymous.push(entry)
    else oldById.set(entry.id, entry)
  }
  for (const entry of after) {
    if (entry.id === null) newAnonymous.push(entry)
    else newById.set(entry.id, entry)
  }
  for (const id of [...new Set([...oldById.keys(), ...newById.keys()])].sort((left, right) => left - right)) {
    const was = oldById.get(id)
    const now = newById.get(id)
    if (was && now) pairs.push({ before: was, after: now })
    else if (was) removed.push(was)
    else added.push(now)
  }
  const pool = new Map()
  for (const entry of newAnonymous) {
    const key = groupFingerprint(entry.group)
    const list = pool.get(key) ?? []
    list.push(entry)
    pool.set(key, list)
  }
  const oldLeft = []
  for (const entry of oldAnonymous) {
    const list = pool.get(groupFingerprint(entry.group))
    if (list?.length) pairs.push({ before: entry, after: list.shift() })
    else oldLeft.push(entry)
  }
  const newLeft = [...pool.values()].flat().sort((left, right) => left.index - right.index)
  const oldByTitle = new Map()
  const newByTitle = new Map()
  for (const entry of oldAnonymous) {
    if (typeof entry.group.title !== 'string' || entry.group.title.length === 0) continue
    oldByTitle.set(entry.group.title, [...(oldByTitle.get(entry.group.title) ?? []), entry])
  }
  for (const entry of newAnonymous) {
    if (typeof entry.group.title !== 'string' || entry.group.title.length === 0) continue
    newByTitle.set(entry.group.title, [...(newByTitle.get(entry.group.title) ?? []), entry])
  }
  const usedOld = new Set()
  const usedNew = new Set()
  for (const [title, oldEntries] of oldByTitle) {
    const newEntries = newByTitle.get(title)
    if (oldEntries.length !== 1 || newEntries?.length !== 1
      || !oldLeft.includes(oldEntries[0]) || !newLeft.includes(newEntries[0])) continue
    pairs.push({ before: oldEntries[0], after: newEntries[0] })
    usedOld.add(oldEntries[0])
    usedNew.add(newEntries[0])
  }
  for (const entry of oldLeft) if (!usedOld.has(entry)) removed.push(entry)
  for (const entry of newLeft) if (!usedNew.has(entry)) added.push(entry)
  return { pairs, removed, added }
}

function normalize({ workflow, project }) {
  const projected = byId(project?.nodes)
  const nodes = byId(workflow.nodes)
  const connections = new Map()
  for (const [id, node] of nodes) {
    const live = projected.get(id)
    const mode = node.mode ?? live?.mode ?? 0
    const inputs = new Map()
    for (const [name, source] of Object.entries(live?.inputs ?? {})) {
      if (typeof source === 'string') inputs.set(name, '#' + source.replace(/^#/, ''))
    }
    for (const input of node.inputs ?? []) {
      if (input?.link === null) inputs.delete(input.name)
    }
    connections.set(id, inputs)
    nodes.set(id, {
      type: node.type, label: node.title || live?.title || node.type,
      widgets: { ...node.widgets_values_named, ...live?.widgets },
      mode: ({ 0: 'always', 2: 'mute', 4: 'bypass' })[mode] ?? String(mode),
      pos: node.pos, size: node.size, inputs: node.inputs,
    })
  }
  // ComfyUI serializes legacy tuples or named rows. Compare by destination
  // input, so reconnecting the same endpoints under a fresh link id is quiet.
  for (const link of workflow.links ?? []) {
    if (!link) continue
    const [, origin, output, target, slot] = Array.isArray(link) ? link
      : [link.id, link.origin_id, link.origin_slot, link.target_id, link.target_slot]
    const name = nodes.get(Number(target))?.inputs?.[slot]?.name
    if (name && origin != null && output != null) connections.get(Number(target)).set(name, `#${origin}:${output}`)
  }
  return { nodes, connections, groups: indexGroups(workflow.groups) }
}

export function reviewDiff(before, after) {
  const old = normalize(before)
  const next = normalize(after)
  const changes = []
  function compare(base, kind, from, to, field = undefined) {
    if (from === to || JSON.stringify(from) === JSON.stringify(to)) return
    changes.push({ ...base, kind, ...(field !== undefined && { field }),
      ...(from !== undefined && { from }), ...(to !== undefined && { to }) })
  }
  for (const id of allIds(old.nodes, next.nodes)) {
    const was = old.nodes.get(id)
    const now = next.nodes.get(id)
    const replaced = was && now && was.type !== now.type
    if (!now || replaced) changes.push({ kind: 'remove', id, label: was.label, locate: false })
    if (!was || replaced) changes.push({ kind: 'add', id, label: now.label, locate: true })
    if (!was || !now || replaced) continue
    const base = { id, label: now.label, locate: true }
    for (const field of new Set([...Object.keys(was.widgets), ...Object.keys(now.widgets)])) {
      compare(base, 'widget', Object.hasOwn(was.widgets, field) ? was.widgets[field] : undefined,
        Object.hasOwn(now.widgets, field) ? now.widgets[field] : undefined, field)
    }
    const previous = old.connections.get(id)
    const current = next.connections.get(id)
    for (const field of new Set([...previous.keys(), ...current.keys()])) {
      compare(base, current.has(field) ? 'connect' : 'disconnect', previous.get(field), current.get(field), field)
    }
    compare(base, 'title', was.label, now.label)
    compare(base, 'mode', was.mode, now.mode)
    compare(base, 'position', was.pos, now.pos)
    compare(base, 'size', was.size, now.size)
  }
  const groups = groupPairs(old.groups, next.groups)
  /** @type {Array<{order: number, tie: number, pair?: {before: any, after: any}, removed?: any, added?: any}>} */
  const events = [
    ...groups.pairs.map((pair) => ({ order: pair.before.index, tie: 1, pair })),
    ...groups.removed.map((entry) => ({ order: entry.index, tie: 0, removed: entry })),
    ...groups.added.map((entry) => ({ order: entry.index, tie: 2, added: entry })),
  ].sort((left, right) => left.order - right.order || left.tie - right.tie)
  for (const event of events) {
    if (event.pair) {
      const { before: was, after: now } = event.pair
      const base = { id: now.id ?? now.index, label: now.group.title ?? '', locate: false }
      for (const field of ['title', 'bounding', 'color']) compare(base, 'groupUpdate', was.group[field], now.group[field], field)
    } else if (event.removed) {
      const entry = event.removed
      changes.push({ kind: 'groupRemove', id: entry.id ?? entry.index, label: entry.group.title ?? '', locate: false })
    } else {
      const entry = event.added
      changes.push({ kind: 'groupAdd', id: entry.id ?? entry.index, label: entry.group.title ?? '', locate: false })
    }
  }
  return changes
}
