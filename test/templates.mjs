/**
 * Starter workflow templates and library template action.
 */
import assert from 'node:assert/strict'
import { TEMPLATES, buildTemplate, pickCheckpoint } from '../templates.js'
import { validateWorkflow } from '../workflow-file.js'
import { createLibrary } from '../library.js'
import { CivitaiAccessError } from '../civitai.js'

const BUILTIN_TYPES = new Set([
  'CheckpointLoaderSimple',
  'CLIPTextEncode',
  'EmptyLatentImage',
  'LoadImage',
  'VAEEncode',
  'KSampler',
  'LatentUpscaleBy',
  'VAEDecode',
  'SaveImage',
])

/** Verify every link references existing nodes, slots, and matching types. */
function assertGraphIntegrity(workflow) {
  validateWorkflow(workflow)
  assert.equal(workflow.version, 0.4)
  assert.ok(Array.isArray(workflow.nodes) && workflow.nodes.length > 0)
  assert.ok(Array.isArray(workflow.links) && workflow.links.length > 0)
  const byId = new Map(workflow.nodes.map(node => [node.id, node]))
  assert.equal(workflow.last_node_id, Math.max(...workflow.nodes.map(n => n.id)))
  assert.equal(workflow.last_link_id, Math.max(...workflow.links.map(l => l[0])))
  for (const node of workflow.nodes) {
    assert.ok(BUILTIN_TYPES.has(node.type), `unexpected node type ${node.type}`)
    assert.ok(Array.isArray(node.pos) && node.pos.length === 2)
    assert.ok(Array.isArray(node.size) && node.size.length === 2)
  }
  for (const [linkId, fromId, fromSlot, toId, toSlot, type] of workflow.links) {
    const from = byId.get(fromId)
    const to = byId.get(toId)
    assert.ok(from, `missing from node ${fromId}`)
    assert.ok(to, `missing to node ${toId}`)
    const out = from.outputs[fromSlot]
    const inp = to.inputs[toSlot]
    assert.ok(out, `missing output slot ${fromSlot} on ${from.type}`)
    assert.ok(inp, `missing input slot ${toSlot} on ${to.type}`)
    assert.equal(out.type, type)
    assert.equal(inp.type, type)
    assert.ok(out.links.includes(linkId), `output ${from.type}[${fromSlot}] missing link ${linkId}`)
    assert.equal(inp.link, linkId, `input ${to.type}[${toSlot}] link mismatch`)
  }
}

// 1. Template metadata
assert.deepEqual(TEMPLATES.map(t => t.id), ['txt2img', 'img2img', 'hires'])

// 2. pickCheckpoint selection rules
assert.equal(pickCheckpoint([]), null)
assert.equal(pickCheckpoint(['flux1-dev.safetensors', 'sd3_medium.safetensors', 'wan2.1_video.safetensors', 'ae_vae.safetensors', 'sdxl_refiner.safetensors']), null)
assert.deepEqual(
  pickCheckpoint(['flux1-schnell.safetensors', 'v1-5-pruned-emaonly.safetensors', 'sd_xl_base_1.0.safetensors']),
  { name: 'v1-5-pruned-emaonly.safetensors', isXl: false },
)
assert.deepEqual(
  pickCheckpoint(['sd3.5_large.safetensors', 'sd_xl_base_1.0.safetensors']),
  { name: 'sd_xl_base_1.0.safetensors', isXl: true },
)

// 3. All 3 templates pass validateWorkflow and link/slot integrity
for (const meta of TEMPLATES) {
  const built = buildTemplate(meta.id, {
    checkpoint: { name: 'v1-5-pruned-emaonly.safetensors', isXl: false },
    image: 'photo.png',
    cpu: false,
  })
  assert.equal(built.id, meta.id)
  assert.equal(built.missingCheckpoint, false)
  assert.equal(built.missingInput, false)
  assert.equal(built.cpuAdjusted, false)
  assertGraphIntegrity(built.workflow)
}

// 4. SDXL 1024 vs SD1.5 512, CPU steps adjustment, missing checkpoint/input flags
const sd15 = buildTemplate('txt2img', { checkpoint: { name: 'dreamshaper_8.safetensors', isXl: false }, cpu: false })
const latent15 = sd15.workflow.nodes.find(n => n.type === 'EmptyLatentImage')
const sampler15 = sd15.workflow.nodes.find(n => n.type === 'KSampler')
assert.deepEqual(latent15.widgets_values, [512, 512, 1])
assert.equal(sampler15.widgets_values[2], 20)

const sdxlCpu = buildTemplate('txt2img', { checkpoint: { name: 'sd_xl_base_1.0.safetensors', isXl: true }, cpu: true })
const latentXl = sdxlCpu.workflow.nodes.find(n => n.type === 'EmptyLatentImage')
const samplerXl = sdxlCpu.workflow.nodes.find(n => n.type === 'KSampler')
assert.deepEqual(latentXl.widgets_values, [1024, 1024, 1])
assert.equal(samplerXl.widgets_values[2], 10)
assert.equal(sdxlCpu.cpuAdjusted, true)

const noCkpt = buildTemplate('txt2img', { checkpoint: null })
assert.equal(noCkpt.missingCheckpoint, true)
assert.equal(noCkpt.missingInput, false)
assertGraphIntegrity(noCkpt.workflow)

const noImg = buildTemplate('img2img', { checkpoint: 'v1-5-pruned-emaonly.safetensors', image: null })
assert.equal(noImg.missingCheckpoint, false)
assert.equal(noImg.missingInput, true)
assertGraphIntegrity(noImg.workflow)

assert.throws(() => buildTemplate('unknown'), /Unknown starter template/)

// 5. library.execute({ action: 'templates' }) and { action: 'template', id: 'txt2img' }
const signal = AbortSignal.timeout(8_000)
const library = createLibrary({
  async fetchJson(path) {
    if (path === '/models/checkpoints') return { ok: true, status: 200, data: ['flux1-dev.safetensors', 'sd_xl_base_1.0.safetensors'] }
    if (path === '/object_info/LoadImage') return { ok: true, status: 200, data: { LoadImage: { input: { required: { image: [['cat.png']] } } } } }
    return { ok: false, status: 404, data: null }
  },
  resolveKey: async () => undefined,
  checkDependencies: async () => ({ status: 'clear', missingNodes: [], missingModels: [], missingInputs: [], unverified: [] }),
  listLocal: async () => ({ items: [] }),
  localGraph: async () => ({ nodes: [], links: [] }),
  save: async name => ({ name }),
  ownedRun: async () => null,
  downloadOutputImage: async () => ({ reason: 'unused' }),
})

/** @type {any} */ const listResult = await library.execute('sess-1', { action: 'templates' }, signal)
assert.deepEqual(listResult.templates.map(t => t.id), ['txt2img', 'img2img', 'hires'])

/** @type {any} */ const tplResult = await library.execute('sess-1', { action: 'template', id: 'txt2img', cpu: true }, signal)
assert.equal(tplResult.template.id, 'txt2img')
assert.equal(tplResult.missingCheckpoint, false)
assert.equal(tplResult.missingInput, false)
assert.equal(tplResult.cpuAdjusted, true)
assert.equal(tplResult.dependencies.status, 'clear')
assertGraphIntegrity(tplResult.workflow)
assert.equal(tplResult.workflow.nodes.find(n => n.type === 'CheckpointLoaderSimple').widgets_values[0], 'sd_xl_base_1.0.safetensors')
assert.deepEqual(tplResult.workflow.nodes.find(n => n.type === 'EmptyLatentImage').widgets_values, [1024, 1024, 1])
assert.equal(tplResult.workflow.nodes.find(n => n.type === 'KSampler').widgets_values[2], 10)

/** @type {any} */ const imgResult = await library.execute('sess-1', { action: 'template', id: 'img2img' }, signal)
assert.equal(imgResult.missingInput, false)
assert.equal(imgResult.workflow.nodes.find(n => n.type === 'LoadImage').widgets_values[0], 'cat.png')

// 6. library.execute with empty checkpoints reports missingCheckpoint: true
const emptyLibrary = createLibrary({
  async fetchJson(path) {
    if (path === '/models/checkpoints') return { ok: true, status: 200, data: [] }
    return { ok: false, status: 404, data: null }
  },
  resolveKey: async () => undefined,
  checkDependencies: async () => ({ status: 'missing', missingNodes: [], missingModels: [{ nodeId: '1', type: 'CheckpointLoaderSimple', input: 'ckpt_name', value: 'v1-5-pruned-emaonly.safetensors', candidates: [] }], missingInputs: [], unverified: [] }),
  listLocal: async () => ({ items: [] }),
  localGraph: async () => ({ nodes: [], links: [] }),
  save: async name => ({ name }),
  ownedRun: async () => null,
  downloadOutputImage: async () => ({ reason: 'unused' }),
})
/** @type {any} */ const emptyResult = await emptyLibrary.execute('sess-1', { action: 'template', id: 'txt2img' }, signal)
assert.equal(emptyResult.missingCheckpoint, true)
assert.equal(emptyResult.dependencies.status, 'missing')

// 7. library.execute preserves error.code === 'civitai_access' when Civitai returns 401
const realFetch = globalThis.fetch
try {
  globalThis.fetch = async () => new Response('unauthorized', { status: 401 })
  await assert.rejects(library.execute('sess-1', { action: 'search', query: 'flux' }, signal), error => {
    assert.ok(error instanceof CivitaiAccessError)
    assert.equal(error.code, 'civitai_access')
    return true
  })
} finally {
  globalThis.fetch = realFetch
}

console.log('templates test passed')
