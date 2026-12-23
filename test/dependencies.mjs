/**
 * Dependency decisions from workflow JSON and one upstream node lookup.
 */
import assert from 'node:assert/strict'
import { checkWorkflowDependencies, FRONTEND_NODE_INFO } from '../server/dependencies.js'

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

// FRONTEND_NODE_INFO covers Note and MarkdownNote
assert.equal(FRONTEND_NODE_INFO.Note.frontendOnly, true)
assert.equal(FRONTEND_NODE_INFO.MarkdownNote.frontendOnly, true)
assert.equal(FRONTEND_NODE_INFO.Note.input.required.text[0], 'STRING')
assert.equal(FRONTEND_NODE_INFO.MarkdownNote.input.required.text[0], 'STRING')

// Media loaders: LoadImage present, missing, suffix stripping, widgets_values_named, linked, LoadImageMask, LoadImageOutput remote
const loadImage = {
  python_module: 'nodes',
  input: { required: { image: [['photo.png', 'other.jpg'], { image_upload: true }] } },
  input_order: { required: ['image'] },
}
const loadImageMask = {
  python_module: 'nodes',
  input: { required: { image: [['mask.png'], { image_upload: true }], channel: [['alpha', 'red'], {}] } },
  input_order: { required: ['image', 'channel'] },
}
const loadImageOutput = {
  python_module: 'comfy_extras.nodes_load_3d',
  input: { required: { image: ['COMBO', { remote: { route: '/internal/files/output' } }] } },
}

const mediaPresent = await checkWorkflowDependencies({
  workflow: {
    nodes: [
      { id: 10, type: 'LoadImage', inputs: [], widgets_values: ['photo.png'] },
      { id: 11, type: 'LoadImage', inputs: [], widgets_values: ['photo.png [input]'] },
      { id: 12, type: 'LoadImage', inputs: [], widgets_values_named: { image: 'other.jpg' } },
      { id: 13, type: 'LoadImageMask', inputs: [], widgets_values: ['mask.png', 'alpha'] },
    ],
  },
  fetchNodeInfo: lookup({ LoadImage: loadImage, LoadImageMask: loadImageMask }),
})
assert.equal(mediaPresent.status, 'clear')
assert.deepEqual(mediaPresent.missingInputs, [])

// A top-level input listing proves neither presence nor absence in other directories.
const otherPaths = await checkWorkflowDependencies({
  workflow: { nodes: [
    { id: 14, type: 'LoadImage', widgets_values_named: { image: 'other.jpg [output]' } },
    { id: 15, type: 'LoadImageMask', widgets_values: ['missing.png [temp]', 'alpha'] },
    { id: 16, type: 'LoadImage', widgets_values: ['sub/photo.png [input]'] },
  ] },
  prompt: { 17: { class_type: 'LoadImage', inputs: { image: 'sub\\photo.png' } } },
  fetchNodeInfo: lookup({ LoadImage: loadImage, LoadImageMask: loadImageMask }),
})
assert.equal(otherPaths.status, 'unverified')
assert.deepEqual(otherPaths.missingInputs, [])
assert.deepEqual(otherPaths.unverified.map(item => item.nodeId), ['14', '15', '16', '17'])
assert.ok(otherPaths.unverified.every(item => item.reason === 'media_path_unverified'))

const mediaMissing = await checkWorkflowDependencies({
  workflow: {
    nodes: [
      { id: 20, type: 'LoadImage', inputs: [], widgets_values: ['missing.png [input]'] },
    ],
  },
  fetchNodeInfo: lookup({ LoadImage: loadImage }),
})
assert.equal(mediaMissing.status, 'missing')
assert.deepEqual(mediaMissing.missingInputs, [{
  nodeId: '20',
  type: 'LoadImage',
  input: 'image',
  value: 'missing.png',
  candidates: ['photo.png', 'other.jpg'],
}])

const mediaLinkedUi = await checkWorkflowDependencies({
  workflow: {
    nodes: [
      { id: 21, type: 'LoadImage', inputs: [{ name: 'image', link: 99 }], widgets_values: ['missing.png'] },
    ],
  },
  fetchNodeInfo: lookup({ LoadImage: loadImage }),
})
assert.equal(mediaLinkedUi.status, 'unverified')
assert.deepEqual(mediaLinkedUi.missingInputs, [])
assert.equal(mediaLinkedUi.unverified[0].reason, 'media_input_linked')

const mediaLinkedPrompt = await checkWorkflowDependencies({
  prompt: { 22: { class_type: 'LoadImage', inputs: { image: ['1', 0] } } },
  fetchNodeInfo: lookup({ LoadImage: loadImage }),
})
assert.equal(mediaLinkedPrompt.status, 'unverified')
assert.equal(mediaLinkedPrompt.unverified[0].reason, 'media_input_linked')

const mediaRemote = await checkWorkflowDependencies({
  workflow: {
    nodes: [{ id: 23, type: 'LoadImageOutput', inputs: [], widgets_values: ['out.png [output]'] }],
  },
  fetchNodeInfo: lookup({ LoadImageOutput: loadImageOutput }),
})
assert.equal(mediaRemote.status, 'unverified')
assert.deepEqual(mediaRemote.missingInputs, [])
assert.equal(mediaRemote.unverified[0].reason, 'media_options_unavailable')

console.log('dependency test passed')
