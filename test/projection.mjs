/**
 * Precise graph-query helpers: filters, BFS expansion, and widget shaping.
 */
import assert from 'node:assert/strict'
import { digestLine, layoutReport, projectFromWorkflow, projectGroups, projectValue, queryProjection } from '../server/projection.js'

const semantic = {
  nodes: [
    {
      id: 1,
      type: 'CheckpointLoaderSimple',
      widgets: { ckpt_name: 'model.safetensors' },
      inputs: {},
    },
    {
      id: 2,
      type: 'KSampler',
      title: 'Sampler',
      widgets: { steps: 20, cfg: 7, prompt: 'a'.repeat(300) },
      inputs: { model: '1:0', latent_image: '3:0' },
    },
    {
      id: 3,
      type: 'EmptyLatentImage',
      widgets: { width: 512, height: 512 },
      inputs: {},
    },
    {
      id: 4,
      type: 'SaveImage',
      widgets: { filename_prefix: 'ComfyUI' },
      inputs: { images: '2:0' },
    },
  ],
  linkCount: 3,
  selection: [2],
}

const workflow = {
  nodes: [
    { id: 1, type: 'CheckpointLoaderSimple', widgets_values: ['model.safetensors'] },
    { id: 2, type: 'KSampler', widgets_values: [20, 'fixed', 7, 'a'.repeat(300)] },
    { id: 3, type: 'EmptyLatentImage', widgets_values: [512, 512, 1] },
    { id: 4, type: 'SaveImage', widgets_values: ['ComfyUI'] },
  ],
  links: [
    [1, 1, 0, 2, 0, 'MODEL'],
    [2, 3, 0, 2, 1, 'LATENT'],
    [3, 2, 0, 4, 0, 'IMAGE'],
  ],
}

{
  const all = queryProjection(semantic, workflow, {})
  assert.equal(all.nodes.length, 4)
  assert.equal(all.matched, 4)
  assert.equal(all.truncated, false)
  assert.equal(all.linkCount, 3)
  assert.deepEqual(all.selection, [2])
  assert.equal(all.nodes[1].widgets.steps, 20)
  assert.equal(all.nodes[1].inputs.model, '1:0')
}

{
  const byType = queryProjection(semantic, workflow, { nodeTypes: ['KSampler'] })
  assert.deepEqual(byType.nodes.map(node => node.id), [2])
  assert.equal(byType.matched, 1)
}

{
  const byId = queryProjection(semantic, workflow, { nodeIds: [4], upstreamDepth: 1 })
  assert.deepEqual(byId.nodes.map(node => node.id), [2, 4])
  assert.equal(byId.matched, 2)
}

{
  const up2 = queryProjection(semantic, workflow, { nodeIds: [4], upstreamDepth: 2 })
  assert.deepEqual(up2.nodes.map(node => node.id), [1, 2, 3, 4])
}

{
  const down = queryProjection(semantic, workflow, { nodeIds: [1], downstreamDepth: 1 })
  assert.deepEqual(down.nodes.map(node => node.id), [1, 2])
}

{
  const search = queryProjection(semantic, workflow, { search: 'sampler' })
  assert.deepEqual(search.nodes.map(node => node.id), [2])
}

{
  const shaped = queryProjection(semantic, workflow, {
    nodeTypes: ['KSampler'],
    includeWidgets: true,
    includeConnections: true,
    fullWidgets: false,
  })
  assert.equal(shaped.nodes.length, 1)
  assert.ok(shaped.nodes[0].widgets.prompt.endsWith('…'))
  assert.equal(shaped.nodes[0].widgets.prompt.length, 241)
  assert.equal(shaped.nodes[0].inputs.model, '1:0')
}

{
  const full = queryProjection(semantic, workflow, {
    nodeIds: [2],
    fullWidgets: true,
  })
  assert.equal(full.nodes[0].widgets.prompt.length, 300)
  assert.ok(Array.isArray(full.nodes[0].widgetsValues))
  assert.equal(full.nodes[0].widgetsValues[3].length, 300)
}

{
  const slim = queryProjection(semantic, workflow, {
    nodeIds: [2],
    includeWidgets: false,
    includeConnections: false,
  })
  assert.equal(slim.nodes[0].id, 2)
  assert.equal('widgets' in slim.nodes[0], false)
  assert.equal('inputs' in slim.nodes[0], false)
}

{
  const limited = queryProjection(semantic, workflow, { limit: 2 })
  assert.equal(limited.nodes.length, 2)
  assert.equal(limited.matched, 4)
  assert.equal(limited.truncated, true)
  assert.deepEqual(limited.nodes.map(node => node.id), [1, 2])
}

{
  const long = 'x'.repeat(250)
  assert.equal(projectValue(long), `${'x'.repeat(240)}…`)
  assert.equal(projectValue(long, 0, { maxString: 1000 }), long)
}


{
  const legacy = queryProjection({
    nodes: [{ id: 1, type: 'A', widgets: {}, widgetsValues: [1, 'fixed'], inputs: {} }],
    linkCount: 0,
    selection: [],
  }, null, {})
  assert.deepEqual(legacy.nodes[0].widgetsValues, [1, 'fixed'])
  assert.deepEqual(legacy.nodes[0].widgets, {}, 'a default read keeps the empty widgets map from the workflow projection')
}

{
  const semantic = {
    nodes: [
      { id: 1, type: 'EmptyImage', widgets: { width: 512 }, inputs: {} },
      { id: 2, type: 'SaveImage', widgets: {}, inputs: {} },
    ],
    linkCount: 0,
    selection: [],
  }
  const invalid = queryProjection(semantic, null, { nodeIds: ['nope'] })
  assert.equal(invalid.matched, 0, 'an unusable nodeIds filter must not fall back to the whole graph')
  assert.deepEqual(invalid.nodes, [])
  const missing = queryProjection(semantic, null, { nodeIds: [99] })
  assert.equal(missing.matched, 0)
}

{
  const semantic = {
    nodes: [
      { id: 1, type: 'EmptyImage', widgets: {}, inputs: {} },
      { id: 2, type: 'SaveImage', widgets: {}, inputs: {} },
    ],
    linkCount: 0,
    selection: [],
  }
  const emptyTypes = queryProjection(semantic, null, { nodeTypes: [] })
  assert.equal(emptyTypes.matched, 0, 'an empty nodeTypes filter must not fall back to the whole graph')
  assert.deepEqual(emptyTypes.nodes, [])
  const unusableTypes = queryProjection(semantic, null, { nodeTypes: ['', 5] })
  assert.equal(unusableTypes.matched, 0, 'a nodeTypes array with no usable string must not fall back to the whole graph')
  assert.deepEqual(unusableTypes.nodes, [])
}

{
  const apart = layoutReport([
    { id: 1, pos: [0, 0], size: [100, 50] },
    { id: 2, pos: [500, 0], size: [100, 50] },
  ])
  assert.deepEqual(apart.overlaps, [])
  assert.deepEqual(apart.tight, [])
  assert.deepEqual(apart.missing, [])
  assert.deepEqual(apart.truncated, { overlaps: false, tight: false })

  const bad = layoutReport([
    { id: 1, pos: ['x', 0], size: [100, 50] },
    { id: 2, pos: [0, 0], size: [100] },
    { id: 3 },
    { id: 4, pos: [0, 0], size: [100, 50] },
  ])
  assert.deepEqual(bad.missing, [1, 2, 3], 'non-finite or absent pos/size go to missing')
  assert.deepEqual(bad.overlaps, [])

  const stacked = layoutReport(Array.from({ length: 25 }, (_, index) => ({
    id: index + 1, pos: [0, 0], size: [100, 50],
  })))
  assert.equal(stacked.overlaps.length, 200, 'overlap entries are capped at 200')
  assert.deepEqual(stacked.truncated, { overlaps: true, tight: false })

  const packed = layoutReport(Array.from({ length: 25 }, (_, index) => ({
    id: index + 1, pos: [index, 0], size: [0, 0],
  })))
  assert.equal(packed.overlaps.length, 0)
  assert.equal(packed.tight.length, 200, 'tight entries are capped at 200')
  assert.deepEqual(packed.truncated, { overlaps: false, tight: true })
}


{
  const wfWithGroups = {
    nodes: [{ id: 1, type: 'KSampler', widgets_values: [20] }],
    links: [],
    groups: [
      { id: 7, title: 'A'.repeat(150), bounding: [10, 20, 300, 200], color: '#3f789e' },
      { title: 'No ID', bounding: [0, 0, 100, 100] },
      ...Array.from({ length: 110 }, (_, i) => ({ id: 100 + i, title: `G${i}`, bounding: [0, 0, 10, 10], color: '#fff' })),
    ],
  }
  const groups = projectGroups(wfWithGroups)
  assert.equal(groups.length, 100, 'projectGroups caps at 100 groups')
  assert.deepEqual(groups[0], { id: 7, title: 'A'.repeat(120), bounding: [10, 20, 300, 200], color: '#3f789e' })
  assert.deepEqual(groups[1], { id: 1, title: 'No ID', bounding: [0, 0, 100, 100], color: null })

  const fromWf = projectFromWorkflow(wfWithGroups)
  assert.equal(fromWf.groups.length, 100)
  assert.equal(fromWf.groups[0].id, 7)

  const queriedWithGroups = queryProjection(fromWf, wfWithGroups, {})
  assert.equal(queriedWithGroups.groups.length, 100)
  assert.equal(queriedWithGroups.groups[0].id, 7)
}

{
  const state = { revision: 2, nodes: 3, links: 2, name: 'starter' }
  const cpuLine = digestLine(state, { connected: true, device: 'cpu' })
  assert.match(cpuLine, /device: cpu — generation is slow on CPU/)
  const cudaLine = digestLine(state, { connected: true, device: 'cuda' })
  assert.doesNotMatch(cudaLine, /device: cpu/)
}

console.log('projection query test passed')
