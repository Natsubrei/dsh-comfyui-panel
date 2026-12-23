/**
 * Editor operations for node title, size and mode, groups, their descriptions,
 * and atomic rollback of titles and groups.
 */
import assert from 'node:assert/strict'
import { mod } from './harness.mjs'

// --- New applyOperation ops (title, size, mode, groups), describeOperation, and atomic rollback ---
{
  const { applyOperation, describeOperation, applyEdits, EditBatchError } = mod.__ops

  let nextGroupId = 1
  class FakeGroup {
    constructor(title) {
      this.id = nextGroupId++
      this.title = title
      this.pos = [0, 0]
      this.size = [100, 100]
      this.color = '#3f789e'
      this.resizeCalls = []
    }
    resizeTo(nodes, padding) {
      this.resizeCalls.push({ ids: nodes.map(n => n.id), padding })
      this.pos = [10 - padding, 20 - padding]
      this.size = [300 + padding * 2, 160 + padding * 2]
    }
  }

  function makeRichGraph() {
    const nodes = new Map()
    const links = new Map()
    const groups = []
    const graph = {
      links,
      groups,
      get _nodes() { return [...nodes.values()] },
      get _groups() { return groups },
      setDirtyCanvas() {},
      getNodeById: id => nodes.get(id),
      add(item) {
        if (item instanceof FakeGroup) {
          groups.push(item)
        } else {
          nodes.set(item.id, item)
        }
      },
      remove(item) {
        if (item instanceof FakeGroup) {
          const idx = groups.indexOf(item)
          if (idx !== -1) groups.splice(idx, 1)
        } else {
          nodes.delete(item.id)
        }
      },
      serialize() {
        return {
          nodes: [...nodes.values()].map(n => ({
            id: n.id,
            type: n.type,
            title: n.title,
            mode: n.mode ?? 0,
            pos: [...(n.pos ?? [0, 0])],
            size: [...(n.size ?? [200, 100])],
            widgets_values: (n.widgets ?? []).map(w => w.value),
          })),
          links: [...links.entries()].map(([id, l]) => [id, l.origin_id, l.origin_slot, l.target_id, l.target_slot]),
          groups: groups.map(g => ({
            id: g.id,
            title: g.title,
            bounding: [g.pos[0], g.pos[1], g.size[0], g.size[1]],
            color: g.color,
          })),
        }
      },
      configure(data) {
        nodes.clear()
        links.clear()
        groups.length = 0
        for (const n of data.nodes ?? []) {
          nodes.set(n.id, {
            id: n.id,
            type: n.type,
            title: n.title,
            mode: n.mode ?? 0,
            pos: [...(n.pos ?? [0, 0])],
            size: [...(n.size ?? [200, 100])],
            inputs: [],
            widgets: [],
          })
        }
        for (const g of data.groups ?? []) {
          const group = new FakeGroup(g.title)
          group.id = g.id
          group.pos = [g.bounding[0], g.bounding[1]]
          group.size = [g.bounding[2], g.bounding[3]]
          group.color = g.color
          groups.push(group)
        }
      },
    }
    return { graph, nodes, groups }
  }

  const LiteGraph = {
    LGraphGroup: FakeGroup,
    createNode(type) {
      return {
        id: 100,
        type,
        title: type,
        mode: 0,
        pos: [0, 0],
        size: [200, 100],
        inputs: [],
        widgets: [],
        setSize(next) { this.size = [next[0], next[1]] },
      }
    },
  }

  const { graph, nodes, groups } = makeRichGraph()

  // add_node with title and size
  const added = applyOperation({
    graph,
    LiteGraph,
    app: {},
    operation: { op: 'add_node', id: 10, type: 'MarkdownNote', pos: [40, 60], size: [360, 220], title: 'Guide Note' },
  })
  assert.equal(added.title, 'Guide Note')
  assert.equal(nodes.get(10).title, 'Guide Note')
  assert.deepEqual(nodes.get(10).size, [360, 220])

  // set_title
  const titled = applyOperation({
    graph,
    LiteGraph,
    app: {},
    operation: { op: 'set_title', id: 10, title: 'Prompt Guide' },
  })
  assert.deepEqual(titled, { op: 'set_title', id: 10, title: 'Prompt Guide' })
  assert.equal(nodes.get(10).title, 'Prompt Guide')
  assert.equal(describeOperation({ op: 'set_title', id: 10, title: 'Prompt Guide' }, titled), '#10 "Prompt Guide"')

  // set_mode
  const muted = applyOperation({ graph, LiteGraph, app: {}, operation: { op: 'set_mode', id: 10, mode: 'mute' } })
  assert.equal(nodes.get(10).mode, 2)
  assert.equal(describeOperation({ op: 'set_mode', id: 10, mode: 'mute' }, muted), '#10 mute')
  applyOperation({ graph, LiteGraph, app: {}, operation: { op: 'set_mode', id: 10, mode: 'bypass' } })
  assert.equal(nodes.get(10).mode, 4)
  applyOperation({ graph, LiteGraph, app: {}, operation: { op: 'set_mode', id: 10, mode: 'always' } })
  assert.equal(nodes.get(10).mode, 0)

  // move_node with size only
  const resized = applyOperation({ graph, LiteGraph, app: {}, operation: { op: 'move_node', id: 10, size: [420, 260] } })
  assert.deepEqual(nodes.get(10).pos, [40, 60], 'pos stays unchanged when only size is passed')
  assert.deepEqual(nodes.get(10).size, [420, 260])
  assert.equal(describeOperation({ op: 'move_node', id: 10, size: [420, 260] }, resized), '#10 420×260')

  // add_group with pos + size
  const g1 = applyOperation({
    graph,
    LiteGraph,
    app: {},
    operation: { op: 'add_group', title: 'Stage 1', pos: [0, 0], size: [500, 350], color: '#3f789e' },
  })
  assert.equal(g1.title, 'Stage 1')
  assert.deepEqual(g1.bounding, [0, 0, 500, 350])
  assert.equal(describeOperation({ op: 'add_group', title: 'Stage 1' }, g1), `+group "Stage 1" #${g1.group}`)

  // add_group with nodes + resizeTo
  const g2 = applyOperation({
    graph,
    LiteGraph,
    app: {},
    operation: { op: 'add_group', title: 'Notes', nodes: [10], padding: 25 },
  })
  assert.deepEqual(g2.nodes, [10])
  const g2Obj = groups.find(g => g.id === g2.group)
  assert.deepEqual(g2Obj.resizeCalls, [{ ids: [10], padding: 25 }])

  // update_group
  const updatedGroup = applyOperation({
    graph,
    LiteGraph,
    app: {},
    operation: { op: 'update_group', group: g1.group, title: 'Stage 1 Renamed', color: '#44aa66' },
  })
  assert.equal(updatedGroup.title, 'Stage 1 Renamed')
  assert.equal(describeOperation({ op: 'update_group', group: g1.group }, updatedGroup), `~group #${g1.group}`)

  for (const operation of [
    { op: 'add_group', title: 'Invalid', nodes: [10] },
    { op: 'update_group', group: g1.group, title: 'Invalid' },
  ]) {
    const before = graph.serialize()
    const edit = extra => applyOperation({ graph, LiteGraph, app: {}, operation: { ...operation, ...extra } })
    assert.throws(() => edit({ fontSize: 30 }), /fontSize/)
    for (const color of ['red', '#12345', '#1234567', '#12zzzz']) assert.throws(() => edit({ color }), /Invalid group color/)
    assert.deepEqual(graph.serialize(), before, 'invalid style must not partially change the group')
  }
  for (const color of ['#F00', '#abcD', '#44aa66', '#44aa66ff']) {
    applyOperation({ graph, LiteGraph, app: {}, operation: { op: 'update_group', group: g1.group, color } })
    assert.equal(groups.find(group => group.id === g1.group).color, color)
  }

  // remove_group leaves nodes intact
  const removedGroup = applyOperation({
    graph,
    LiteGraph,
    app: {},
    operation: { op: 'remove_group', group: g2.group },
  })
  assert.equal(removedGroup.group, g2.group)
  assert.equal(groups.some(g => g.id === g2.group), false)
  assert.ok(nodes.has(10), 'removing a group must leave its nodes intact')
  assert.equal(describeOperation({ op: 'remove_group', group: g2.group }, removedGroup), `-group #${g2.group}`)

  // Atomic rollback of groups and titles via applyEdits
  const appForAtomic = {
    graph,
    async loadGraphData(snapshot) { graph.configure(snapshot) },
  }
  const titleBefore = nodes.get(10).title
  const groupCountBefore = groups.length
  let atomicErr = null
  try {
    await applyEdits(appForAtomic, [
      { op: 'set_title', id: 10, title: 'Transient Title' },
      { op: 'add_group', title: 'Transient Group', pos: [10, 10], size: [200, 150] },
      { op: 'set_title', id: 99999, title: 'Does Not Exist' },
    ], {
      liteGraph: LiteGraph,
      sync: async () => 42,
      atomic: true,
    })
  } catch (err) {
    atomicErr = err
  }
  assert.ok(atomicErr instanceof EditBatchError, 'atomic failure should throw EditBatchError')
  assert.equal(atomicErr.receipt.state, 'rolled_back')
  assert.equal(nodes.get(10).title, titleBefore, 'node title should be rolled back')
  assert.equal(groups.length, groupCountBefore, 'added group should be rolled back')
}
