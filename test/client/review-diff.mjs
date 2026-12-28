/**
 * Review diff: node/widget/title/mode/layout/connection/group changes between
 * two editor snapshots. Added/removed nodes stay one entry, rewires one row.
 */
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { reviewDiff } from '../../client/editor/review-diff.js'
import { projectGraph } from '../../client/editor/graph-ops.js'

const node = (id, type, title, inputs = []) => ({
  id, type, title, pos: [id * 10, 20], size: [160, 100], mode: 0, inputs,
})
const projectNode = (id, type, widgets = {}, inputs = {}) => ({
  id, type, widgets, inputs,
})
const projectNodes = ids => ({
  nodes: ids.map(id => projectNode(id, 'Test')),
})

// Added/removed nodes emit one concise entry with no widget/layout/connection noise.
{
  const base = node(1, 'LoadImage', 'Source')
  const added = {
    id: 2, type: 'KSampler', title: 'Sampler', pos: [300, 40], size: [300, 200], mode: 2,
    inputs: [{ name: 'model', link: null }], widgets_values_named: { steps: 20 },
  }
  const before = {
    workflow: { nodes: [base], links: [], groups: [] },
    project: { nodes: [projectNode(1, 'LoadImage', { image: 'a.png' })], selection: [1] },
  }
  const after = {
    workflow: { nodes: [base, added], links: [], groups: [] },
    project: {
      nodes: [
        projectNode(1, 'LoadImage', { image: 'a.png' }),
        projectNode(2, 'KSampler', { steps: 20 }),
      ],
      selection: [2],
    },
  }
  assert.deepEqual(reviewDiff(before, after), [
    { kind: 'add', id: 2, label: 'Sampler', locate: true },
  ])
  assert.deepEqual(reviewDiff(after, before), [
    { kind: 'remove', id: 2, label: 'Sampler', locate: false },
  ])
}

// Widgets compare full project values (long prompt strings) and leave unchanged fields alone.
// Title, mode, position and size are separate real-value entries.
{
  const longA = `prompt-a-${'a'.repeat(500)}`
  const longB = `prompt-b-${'b'.repeat(500)}`
  const beforeWorkflow = node(1, 'KSampler', undefined)
  beforeWorkflow.pos = [10, 10]
  beforeWorkflow.size = [200, 100]
  beforeWorkflow.mode = 0
  const afterWorkflow = { ...beforeWorkflow, title: 'Sampler', pos: [15, 25], size: [260, 120], mode: 2 }
  const before = {
    workflow: { nodes: [beforeWorkflow], links: [], groups: [] },
    project: {
      nodes: [projectNode(1, 'KSampler', { steps: 20, cfg: 7, prompt: longA })],
    },
  }
  const after = {
    workflow: { nodes: [afterWorkflow], links: [], groups: [] },
    project: {
      nodes: [{ ...projectNode(1, 'KSampler', { steps: 30, cfg: 7, prompt: longB }), title: 'Sampler', mode: 'mute' }],
    },
  }
  assert.deepEqual(reviewDiff(before, after), [
    { kind: 'widget', id: 1, label: 'Sampler', field: 'steps', from: 20, to: 30, locate: true },
    { kind: 'widget', id: 1, label: 'Sampler', field: 'prompt', from: longA, to: longB, locate: true },
    { kind: 'title', id: 1, label: 'Sampler', from: 'KSampler', to: 'Sampler', locate: true },
    { kind: 'mode', id: 1, label: 'Sampler', from: 'always', to: 'mute', locate: true },
    { kind: 'position', id: 1, label: 'Sampler', from: [10, 10], to: [15, 25], locate: true },
    { kind: 'size', id: 1, label: 'Sampler', from: [200, 100], to: [260, 120], locate: true },
  ])
}

// Connections: rewire merges into one connect, missing inputs disconnect,
// new links connect, both serialized link formats work with an empty
// (cross-iframe Map) project, and removed nodes do not generate their own rows.
{
  const beforeWorkflow = {
    nodes: [
      node(1, 'LoadImage', 'Image'),
      node(2, 'CLIPTextEncode', 'Positive'),
      node(3, 'CLIPTextEncode', 'Negative'),
      node(4, 'KSampler', 'Sampler', [
        { name: 'positive', link: 10 },
        { name: 'negative', link: 11 },
        { name: 'latent_image', link: null },
        { name: 'model', link: 13 },
      ]),
      node(5, 'EmptyLatentImage', 'Latent'),
      node(6, 'VAEDecode', 'Decode', [{ name: 'samples', link: 12 }]),
      node(7, 'CLIPTextEncode', 'Alternate'),
      node(8, 'LoadImage', 'Removed Source'),
    ],
    links: [
      [10, 2, 0, 4, 0, 'CONDITIONING'],
      [11, 3, 0, 4, 1, 'CONDITIONING'],
      [12, 1, 0, 6, 0, 'IMAGE'],
      [13, 8, 0, 4, 3, 'MODEL'],
    ],
    groups: [],
  }
  const afterWorkflow = {
    nodes: [
      node(1, 'LoadImage', 'Image'),
      node(2, 'CLIPTextEncode', 'Positive'),
      node(3, 'CLIPTextEncode', 'Negative'),
      node(4, 'KSampler', 'Sampler', [
        { name: 'positive', link: 14 },
        { name: 'negative', link: null },
        { name: 'latent_image', link: 15 },
        { name: 'model', link: null },
      ]),
      node(7, 'CLIPTextEncode', 'Alternate'),
    ],
    links: [
      { id: 14, origin_id: 7, origin_slot: 0, target_id: 4, target_slot: 0, type: 'CONDITIONING' },
      { id: 15, origin_id: 1, origin_slot: 0, target_id: 4, target_slot: 2, type: 'LATENT' },
    ],
    groups: [],
  }
  const before = {
    workflow: beforeWorkflow,
    project: { ...projectNodes([1, 2, 3, 4, 5, 6, 7, 8]), selection: [4] },
  }
  const after = {
    workflow: afterWorkflow,
    project: { ...projectNodes([1, 2, 3, 4, 7]), selection: [4] },
  }
  assert.deepEqual(reviewDiff(before, after), [
    { kind: 'connect', id: 4, label: 'Sampler', field: 'positive', from: '#2:0', to: '#7:0', locate: true },
    { kind: 'disconnect', id: 4, label: 'Sampler', field: 'negative', from: '#3:0', locate: true },
    { kind: 'disconnect', id: 4, label: 'Sampler', field: 'model', from: '#8:0', locate: true },
    { kind: 'connect', id: 4, label: 'Sampler', field: 'latent_image', to: '#1:0', locate: true },
    { kind: 'remove', id: 5, label: 'Latent', locate: false },
    { kind: 'remove', id: 6, label: 'Decode', locate: false },
    { kind: 'remove', id: 8, label: 'Removed Source', locate: false },
  ])
}

// Project the editor iframe's Map, and fall back to serialized links if the projection is incomplete.
{
  const projectFrom = (links, linkId) => {
    const graph = {
      links,
      _nodes: [
        { id: 5, type: 'LoadImage', inputs: [], widgets: [] },
        { id: 6, type: 'CLIPTextEncode', inputs: [], widgets: [] },
        { id: 10, type: 'KSampler', inputs: [{ name: 'positive', link: linkId }], widgets: [] },
      ],
    }
    return projectGraph({ rootGraph: graph, canvas: { selected_nodes: {} } }, true)
  }
  const graphLink = (entries) => vm.runInNewContext(`new Map(${JSON.stringify(entries)})`)
  const beforeProject = projectFrom(graphLink([
    [1, { origin_id: 5, origin_slot: 1, target_id: 10, target_slot: 0, type: 'CONDITIONING' }],
  ]), 1)
  const afterProject = projectFrom(graphLink([
    [2, { origin_id: 6, origin_slot: 2, target_id: 10, target_slot: 0, type: 'CONDITIONING' }],
  ]), 2)
  assert.deepEqual({ ...beforeProject.nodes.find(item => item.id === 10).inputs }, { positive: '5:1' })
  afterProject.nodes.find(item => item.id === 10).inputs = {}
  const node10 = inputs => ({
    id: 10, type: 'KSampler', title: 'Sampler', pos: [0, 0], size: [100, 80], mode: 0, inputs,
  })
  const side = (inputs, links, project) => ({
    workflow: {
      nodes: [
        { id: 5, type: 'LoadImage', title: 'Image', pos: [0, 0], size: [100, 80], mode: 0, inputs: [] },
        { id: 6, type: 'CLIPTextEncode', title: 'Alternate', pos: [0, 0], size: [100, 80], mode: 0, inputs: [] },
        node10(inputs),
      ],
      links,
      groups: [],
    },
    project,
  })
  const before = side([{ name: 'positive', link: 1 }], [[1, 5, 1, 10, 0, 'CONDITIONING']], beforeProject)
  const after = side([{ name: 'positive', link: 2 }], [
    { id: 2, origin_id: 6, origin_slot: 2, target_id: 10, target_slot: 0, type: 'CONDITIONING' },
  ], afterProject)
  assert.deepEqual(reviewDiff(before, after), [
    { kind: 'connect', id: 10, label: 'Sampler', field: 'positive', from: '#5:1', to: '#6:2', locate: true },
  ])
}

// Project inputs fill a name when the serialized node has no inputs array.
{
  const workflowNode = {
    id: 2, type: 'KSampler', title: 'Sampler', pos: [0, 0], size: [100, 80], mode: 0,
  }
  const project = inputs => ({
    nodes: [{ id: 2, type: 'KSampler', title: 'Sampler', widgets: {}, inputs }],
  })
  const before = { workflow: { nodes: [workflowNode], links: [] }, project: project({ prompt: '#4:0' }) }
  const after = { workflow: { nodes: [workflowNode], links: [] }, project: project({ prompt: '#8:1' }) }
  assert.deepEqual(reviewDiff(before, after), [
    { kind: 'connect', id: 2, label: 'Sampler', field: 'prompt', from: '#4:0', to: '#8:1', locate: true },
  ])
}

// A connection into an existing node from a newly added node stays visible.
{
  const target = inputs => ({
    id: 1, type: 'KSampler', title: 'Sampler', pos: [0, 0], size: [100, 80], mode: 0, inputs,
  })
  const loader = {
    id: 2, type: 'CheckpointLoaderSimple', title: 'Loader', pos: [0, 120], size: [100, 80], mode: 0, inputs: [],
    widgets_values_named: { ckpt_name: 'model.safetensors' },
  }
  const before = {
    workflow: { nodes: [target([{ name: 'model', link: null }])], links: [], groups: [] },
    project: { nodes: [projectNode(1, 'KSampler')], selection: [] },
  }
  const after = {
    workflow: {
      nodes: [target([{ name: 'model', link: 1 }]), loader],
      links: [[1, 2, 0, 1, 0, 'MODEL']],
      groups: [],
    },
    project: {
      nodes: [projectNode(1, 'KSampler'), projectNode(2, 'CheckpointLoaderSimple', { ckpt_name: 'model.safetensors' })],
      selection: [],
    },
  }
  assert.deepEqual(reviewDiff(before, after), [
    { kind: 'connect', id: 1, label: 'Sampler', field: 'model', to: '#2:0', locate: true },
    { kind: 'add', id: 2, label: 'Loader', locate: true },
  ])
}

// Named workflow widget values are a fallback when project widgets have no entries.
{
  const workflowNode = text => ({
    id: 1, type: 'Note', title: 'Note', pos: [0, 0], size: [100, 80], mode: 0, inputs: [],
    widgets_values_named: { text },
  })
  const project = { nodes: [projectNode(1, 'Note', {}, {})] }
  const before = { workflow: { nodes: [workflowNode('old')], links: [], groups: [] }, project }
  const after = { workflow: { nodes: [workflowNode('new')], links: [], groups: [] }, project }
  assert.deepEqual(reviewDiff(before, after), [
    { kind: 'widget', id: 1, label: 'Note', field: 'text', from: 'old', to: 'new', locate: true },
  ])
}

// Selection and viewport fields alone produce no changes.
{
  const workflowNode = {
    id: 1, type: 'KSampler', pos: [0, 0], size: [100, 80], mode: 0, inputs: [],
  }
  const before = {
    workflow: { nodes: [workflowNode], links: [], groups: [], extra: { ds: { scale: 1, offset: [0, 0] } } },
    project: { ...projectNodes([1]), selection: [1] },
  }
  const after = {
    workflow: { nodes: [workflowNode], links: [], groups: [], extra: { ds: { scale: 2, offset: [40, 50] } } },
    project: { ...projectNodes([1]), selection: [1, 2] },
  }
  assert.deepEqual(reviewDiff(before, after), [])
}

// Groups: add/remove/update use numeric ids, group titles and non-locating rows.
{
  const workflowNode = {
    id: 1, type: 'KSampler', title: 'Sampler', pos: [0, 0], size: [100, 80], mode: 0, inputs: [],
  }
  const make = (groups) => ({
    workflow: { nodes: [workflowNode], links: [], groups },
    project: { ...projectNodes([1]), selection: [] },
  })
  const before = make([
    { id: 1, title: 'Old', bounding: [0, 0, 100, 100], color: '#111111' },
    { id: 2, title: 'Stage', bounding: [10, 10, 200, 200], color: '#222222' },
  ])
  const after = make([
    { id: 2, title: 'Stage 2', bounding: [20, 30, 240, 260], color: '#333333' },
    { id: 3, title: 'New', bounding: [0, 0, 50, 50], color: '#444444' },
  ])
  assert.deepEqual(reviewDiff(before, after), [
    { kind: 'groupRemove', id: 1, label: 'Old', locate: false },
    { kind: 'groupUpdate', id: 2, label: 'Stage 2', field: 'title', from: 'Stage', to: 'Stage 2', locate: false },
    { kind: 'groupUpdate', id: 2, label: 'Stage 2', field: 'bounding', from: [10, 10, 200, 200], to: [20, 30, 240, 260], locate: false },
    { kind: 'groupUpdate', id: 2, label: 'Stage 2', field: 'color', from: '#222222', to: '#333333', locate: false },
    { kind: 'groupAdd', id: 3, label: 'New', locate: false },
  ])

  // Id-less groups match by content, then by a unique title, never by index.
  const one = (title, bounding, color = '#111111') => ({ title, bounding, color })
  const anonymous = make([one('A', [0, 0, 10, 10]), one('B', [20, 20, 10, 10])])
  assert.deepEqual(reviewDiff(anonymous, make([one('B', [20, 20, 10, 10]), one('A', [0, 0, 10, 10])])), [])
  assert.deepEqual(reviewDiff(make([one('Draft', [0, 0, 10, 10])]), make([one('Draft 2', [0, 0, 10, 10])])), [
    { kind: 'groupRemove', id: 0, label: 'Draft', locate: false },
    { kind: 'groupAdd', id: 0, label: 'Draft 2', locate: false },
  ])
  assert.deepEqual(reviewDiff(make([one('Draft', [0, 0, 10, 10])]), make([one('Draft', [5, 5, 20, 20])])), [
    { kind: 'groupUpdate', id: 0, label: 'Draft', field: 'bounding', from: [0, 0, 10, 10], to: [5, 5, 20, 20], locate: false },
  ])
  assert.deepEqual(
    reviewDiff(make([one('Same', [0, 0, 10, 10]), one('Same', [20, 20, 10, 10])]),
      make([one('Same', [0, 0, 10, 10]), one('Same', [30, 30, 10, 10])])),
    [
      { kind: 'groupRemove', id: 1, label: 'Same', locate: false },
      { kind: 'groupAdd', id: 1, label: 'Same', locate: false },
    ],
  )
}
