/**
 * Graph doubles shared by the tests that drive editor operations: serialize()
 * keeps ids, widgets and links in the shape the Host consumes, and a node
 * records its own connections so an operation can assert the link it expected.
 */
export function makeGraph() {
  const nodes = new Map()
  const links = new Map()
  const graph = {
    links,
    get _nodes() { return [...nodes.values()] },
    setDirtyCanvas() {},
    getNodeById: id => nodes.get(id),
    add: node => { nodes.set(node.id, node) },
    remove: node => { nodes.delete(node.id) },
    serialize() {
      return {
        nodes: [...nodes.values()].map(node => ({
          id: node.id,
          type: node.type,
          widgets_values: (node.widgets ?? []).map(widget => widget.value),
        })),
        links: [...links.entries()].map(([id, link]) => [id, link.origin_id, link.origin_slot, link.target_id, link.target_slot]),
      }
    },
  }
  return { graph, nodes, links }
}

export function makeNode(graph, id, inputNames = [], widgets = []) {
  return {
    id,
    type: 'Test',
    inputs: inputNames.map(name => ({ name, link: null })),
    widgets,
    connect(fromSlot, target, toSlot) {
      const linkId = graph.links.size + 1
      const link = { origin_id: id, origin_slot: fromSlot, target_id: target.id, target_slot: toSlot }
      target.inputs[toSlot].link = linkId
      graph.links.set(linkId, link)
      return link
    },
  }
}
