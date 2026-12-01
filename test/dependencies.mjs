/**
 * Dependency decisions from workflow JSON and one upstream node lookup.
 */
import assert from 'node:assert/strict'
import { checkWorkflowDependencies } from '../dependencies.js'

const checkpoint = {
  python_module: 'nodes',
  input: { required: { ckpt_name: [['model.safetensors'], {}] } },
  input_order: { required: ['ckpt_name'] },
}

function lookup(classes, failures = new Set()) {
  return async type => {
    if (failures.has(type)) return { ok: false, status: 503, data: null, error: 'upstream unavailable' }
    const info = classes[type]
    return { ok: true, status: 200, data: info === undefined ? {} : { [type]: info } }
  }
}

const clear = await checkWorkflowDependencies({
  workflow: { nodes: [{ id: 1, type: 'CheckpointLoaderSimple', inputs: [], widgets_values: ['model.safetensors'] }] },
  fetchNodeInfo: lookup({ CheckpointLoaderSimple: checkpoint }),
})
assert.equal(clear.status, 'clear')

const missing = await checkWorkflowDependencies({
  workflow: {
    nodes: [
      { id: '4', type: 'CheckpointLoaderSimple', inputs: [], widgets_values: ['other.safetensors'] },
      { id: 9, type: 'NotInstalled', inputs: [] },
      { id: 3, type: 'Note', inputs: [] },
    ],
  },
  fetchNodeInfo: lookup({ CheckpointLoaderSimple: checkpoint }),
})
assert.equal(missing.status, 'missing')
assert.deepEqual(missing.missingNodes, [{ nodeId: '9', type: 'NotInstalled' }])
assert.equal(missing.missingModels[0].value, 'other.safetensors')
assert.deepEqual(missing.missingModels[0].candidates, ['model.safetensors'])

const linked = await checkWorkflowDependencies({
  prompt: { 2: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: ['1', 0] } } },
  fetchNodeInfo: lookup({ CheckpointLoaderSimple: checkpoint }),
})
assert.equal(linked.status, 'unverified')
assert.equal(linked.unverified[0].reason, 'model_input_linked')

const offline = await checkWorkflowDependencies({
  workflow: { nodes: [{ id: 1, type: 'KSampler', inputs: [] }] },
  fetchNodeInfo: lookup({}, new Set(['KSampler'])),
})
assert.equal(offline.status, 'unverified')
assert.equal(offline.unverified[0].reason, 'node_info_unavailable')

const subgraph = await checkWorkflowDependencies({
  workflow: {
    nodes: [{ id: 1, type: '11111111-1111-1111-1111-111111111111', inputs: [] }],
    definitions: { subgraphs: [] },
  },
  fetchNodeInfo: lookup({}),
})
assert.equal(subgraph.unverified[0].reason, 'subgraph_unexpanded')
assert.equal(subgraph.missingNodes.length, 0)

console.log('dependency test passed')
