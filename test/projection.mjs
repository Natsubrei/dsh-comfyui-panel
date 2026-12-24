/**
 * Precise graph-query helpers: filters, BFS expansion, and widget shaping.
 */
import assert from 'node:assert/strict'
import {
  digestLine, graphSignatureOf, layoutReport, projectFromWorkflow, projectGroups,
  projectValue, queryProjection, sanitizeSemantic, stripViewState,
} from '../server/projection.js'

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

{
  // sanitizeSemantic: non-objects, arrays, and missing/non-array nodes are rejected.
  for (const bad of [null, undefined, 'graph', 42, true, [], ['nodes'], {}, { nodes: null }, { nodes: {} }, { nodes: 'x' }]) {
    assert.equal(sanitizeSemantic(bad), null, `expected null for ${JSON.stringify(bad) ?? String(bad)}`)
  }
}

{
  // sanitizeSemantic: coerces canonical ids, sorts by id, bounds strings/widgets/inputs, dedupes selection.
  const longType = 'T'.repeat(150)
  const longTitle = 'Title'.repeat(40)
  const clean = sanitizeSemantic({
    nodes: [
      { id: 5, type: longType, title: longTitle, mode: 'mute', widgets: { steps: 20, note: 'x'.repeat(250) }, inputs: { model: '1:0' } },
      { id: 1, type: 'KSampler', title: 'KSampler', mode: 'always', widgets: { nested: { a: [1, 'ok'] } }, inputs: {} },
      { id: '2', type: 'EmptyLatentImage', title: '', mode: 'bypass', widgets: null, inputs: [] },
      // Nodes below are dropped: non-object, non-canonical/unsafe ids, or non-string type.
      null,
      'not-a-node',
      { id: '02', type: 'BadLeadingZero' },
      { id: '2.0', type: 'BadFloatString' },
      { id: ' 3', type: 'BadSpace' },
      { id: '', type: 'BadEmpty' },
      { id: 1.5, type: 'BadFraction' },
      { id: Number.MAX_SAFE_INTEGER + 1, type: 'BadUnsafeInt' },
      { id: 7, widgets: {} },
    ],
    linkCount: 4,
    selection: [5, '2', 5, '02', '1', null, -1.5, ...Array.from({ length: 70 }, (_, i) => 100 + i)],
    extraTopLevel: 'ignored',
  })
  assert.notEqual(clean, null)
  assert.deepEqual(clean.nodes.map(node => node.id), [1, 2, 5], 'canonical numeric and string ids survive and sort by numeric id')
  assert.equal('extraTopLevel' in clean, false)

  const [n1, n2, n5] = clean.nodes
  assert.deepEqual(n1, {
    id: 1,
    type: 'KSampler',
    widgets: { nested: { a: [1, 'ok'] } },
    inputs: {},
  }, 'title equal to type and unknown mode are omitted; nested values are kept')
  const protoClean = sanitizeSemantic({
    nodes: [{
      id: 1,
      type: 'T',
      widgets: JSON.parse('{"__proto__":"bad","keep":1,"empty-ok":2}'),
      inputs: JSON.parse('{"__proto__":"9:9","ok":"2:0","bad":"x:y"}'),
    }],
  })
  assert.deepEqual(Object.keys(protoClean.nodes[0].widgets), ['keep', 'empty-ok'], 'own __proto__ widget key is dropped')
  assert.deepEqual(Object.keys(protoClean.nodes[0].inputs), ['ok'], 'own __proto__ and malformed input refs are dropped')
  assert.deepEqual(n2, {
    id: 2,
    type: 'EmptyLatentImage',
    mode: 'bypass',
    widgets: {},
    inputs: {},
  }, 'empty title and non-object widgets/inputs are normalized to omissions/empty maps; bypass mode is kept')
  assert.equal(n5.type.length, 120)
  assert.equal(n5.title, longTitle.slice(0, 120))
  assert.equal(n5.mode, 'mute')
  assert.equal(n5.widgets.steps, 20)
  assert.equal(n5.widgets.note.length, 241)
  assert.equal(Object.hasOwn(n5.widgets, '__proto__'), false)
  assert.deepEqual(n5.inputs, { model: '1:0' })

  const entryCheck = sanitizeSemantic({
    nodes: [{
      id: 1,
      type: 'Big',
      widgets: Object.fromEntries(Array.from({ length: 70 }, (_, index) => [`w${index}`, index])),
      inputs: Object.fromEntries([
        ['model', '3:0'], ['in0', '0:1'],
        ...Array.from({ length: 70 }, (_, index) => [`in${index + 1}`, `${index + 1}:1`]),
      ]),
    }],
    linkCount: 1.5,
    selection: Array.from({ length: 70 }, (_, i) => i),
  })
  assert.equal(Object.keys(entryCheck.nodes[0].widgets).length, 64, 'widgets cap at 64 entries')
  assert.equal(Object.keys(entryCheck.nodes[0].inputs).length, 64, 'inputs cap at 64 entries')
  assert.deepEqual(Object.keys(entryCheck.nodes[0].inputs).slice(0, 3), ['model', 'in0', 'in1'])

  // projectInputs slices the first 64 source entries before dropping malformed values.
  const slicedFirst = sanitizeSemantic({
    nodes: [{
      id: 1, type: 'T', widgets: {},
      inputs: Object.fromEntries([
        ['bad', '3'], ['neg', '-1:0'],
        ...Array.from({ length: 70 }, (_, index) => [`in${index}`, `${index}:1`]),
      ]),
    }],
  })
  assert.equal(Object.keys(slicedFirst.nodes[0].inputs).length, 62, 'inputs slices 64 entries first, then filters invalid refs')
  assert.equal(entryCheck.linkCount, null, 'non-integer linkCount becomes null')
  assert.equal(entryCheck.selection.length, 64, 'selection caps at 64 entries')
  assert.deepEqual(entryCheck.selection.slice(0, 4), [0, 1, 2, 3])
  assert.equal(sanitizeSemantic({ nodes: [] }).linkCount, null)
  assert.deepEqual(sanitizeSemantic({ nodes: [], selection: 'none' }).selection, [])
}

{
  // sanitizeSemantic: nodes beyond MAX_NODES (600) are cut off before filtering.
  const capped = sanitizeSemantic({
    nodes: Array.from({ length: 605 }, (_, index) => ({ id: 605 - index, type: 'N' })),
  })
  assert.equal(capped.nodes.length, 600)
  assert.equal(capped.nodes[0].id, 6, 'the first 600 source entries are kept (ids 605..6) and sorted ascending')
  assert.equal(capped.nodes.at(-1).id, 605)
}

{
  // stripViewState: removes only extra.ds, drops an emptied extra, never mutates the input.
  assert.equal(stripViewState(null), null)
  assert.equal(stripViewState(undefined), undefined)
  assert.equal(stripViewState('wf'), 'wf')
  const arrayWf = [{ extra: { ds: { scale: 1 } } }]
  assert.equal(stripViewState(arrayWf), arrayWf, 'arrays pass through untouched')

  const plain = { nodes: [{ id: 1 }], links: [] }
  assert.equal(stripViewState(plain), plain, 'same reference when workflow has no extra')
  const nonObjExtra = { nodes: [], extra: 'view' }
  assert.equal(stripViewState(nonObjExtra), nonObjExtra, 'same reference when extra is not an object')
  const arrayExtra = { nodes: [], extra: [{ ds: 1 }] }
  assert.equal(stripViewState(arrayExtra), arrayExtra, 'same reference when extra is an array')
  const noDs = { nodes: [], extra: { other: 1 } }
  assert.equal(stripViewState(noDs), noDs, 'same reference when extra has no own ds')
  const inheritedDs = Object.create({ ds: { scale: 2 } })
  const inheritedWf = { nodes: [], extra: inheritedDs }
  assert.equal(stripViewState(inheritedWf), inheritedWf, 'inherited ds is not an own view-state key')

  const onlyDs = { nodes: [{ id: 1, type: 'KSampler' }], links: [[1, 1, 0, 2, 0, 'X']], extra: { ds: { scale: 0.5, offset: [10, 20] } } }
  const snapshot = structuredClone(onlyDs)
  const strippedOnly = stripViewState(onlyDs)
  assert.notEqual(strippedOnly, onlyDs)
  assert.equal('extra' in strippedOnly, false, 'an extra left empty after removing ds is dropped entirely')
  assert.deepEqual(strippedOnly, { nodes: onlyDs.nodes, links: onlyDs.links })
  assert.equal(strippedOnly.nodes, onlyDs.nodes, 'stripViewState is a shallow copy and shares node arrays')
  assert.deepEqual(onlyDs, snapshot, 'the input workflow and its extra.ds are not mutated')

  const mixedExtra = { nodes: [{ id: 1 }], links: [], extra: { ds: { scale: 2 }, workflowNote: { keep: true } } }
  const mixedSnapshot = structuredClone(mixedExtra)
  const strippedMixed = stripViewState(mixedExtra)
  assert.notEqual(strippedMixed, mixedExtra)
  assert.deepEqual(strippedMixed.extra, { workflowNote: { keep: true } }, 'other extra keys survive when ds is stripped')
  assert.deepEqual(strippedMixed.nodes, mixedExtra.nodes)
  assert.deepEqual(mixedExtra, mixedSnapshot, 'mixed extra input is not mutated')
}

{
  // graphSignatureOf: only view-stripped extra.ds is ignored; graph edits and array order matter.
  assert.equal(graphSignatureOf(null), 'null')
  assert.equal(graphSignatureOf(undefined), 'null')
  assert.equal(graphSignatureOf([]), 'null')
  assert.equal(graphSignatureOf('wf'), 'null')

  const base = {
    nodes: [
      { id: 1, type: 'CheckpointLoaderSimple', widgets_values: ['model.safetensors'], pos: [10, 20] },
      { id: 2, type: 'KSampler', widgets_values: [20, 7], pos: [300, 20] },
    ],
    links: [[1, 1, 0, 2, 0, 'MODEL']],
  }
  const baseSig = graphSignatureOf(base)
  assert.equal(typeof baseSig, 'string')
  assert.equal(
    graphSignatureOf({ ...base, extra: { ds: { scale: 1.5, offset: [-240, 310] } } }),
    baseSig,
    'pan/zoom in extra.ds does not change the signature',
  )
  assert.equal(graphSignatureOf({ ...base, extra: { ds: {} } }), baseSig)
  assert.notEqual(
    graphSignatureOf({ ...base, extra: { ds: { scale: 1 }, version: 1 } }),
    baseSig,
    'other extra keys are not stripped',
  )
  assert.notEqual(
    graphSignatureOf({ ...base, nodes: [{ ...base.nodes[0], pos: [11, 20] }, base.nodes[1]] }),
    baseSig,
    'node pos is serialized graph state and does change the signature',
  )
  assert.notEqual(
    graphSignatureOf({ ...base, nodes: [base.nodes[0], { ...base.nodes[1], widgets_values: [30, 7] }] }),
    baseSig,
    'changing a widget value changes the signature',
  )
  assert.notEqual(
    graphSignatureOf({ ...base, nodes: [...base.nodes, { id: 3, type: 'SaveImage' }] }),
    baseSig,
    'adding a node changes the signature',
  )
  assert.notEqual(
    graphSignatureOf({ ...base, nodes: [base.nodes[0]] }),
    baseSig,
    'removing a node changes the signature',
  )
  assert.notEqual(
    graphSignatureOf({ ...base, links: [[2, 2, 0, 1, 0, 'LATENT']] }),
    baseSig,
    'changing links changes the signature',
  )
  assert.notEqual(
    graphSignatureOf({ ...base, nodes: [base.nodes[1], base.nodes[0]] }),
    baseSig,
    'graphSignatureOf uses JSON.stringify without sorting nodes, so node array order affects it',
  )
}

console.log('projection query test passed')
