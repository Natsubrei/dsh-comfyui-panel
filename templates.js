/** Pure starter workflow templates built exclusively from built-in ComfyUI nodes. */

const SKIP_CHECKPOINT_RE = /flux|sd3|wan|hunyuan|video|inpaint|refiner|vae/i
const XL_CHECKPOINT_RE = /(?:sd)?xl|pony|illustrious|noobai/i
const DEFAULT_CHECKPOINT = 'v1-5-pruned-emaonly.safetensors'
const DEFAULT_IMAGE = 'example.png'

/** @typedef {{ id: 'txt2img' | 'img2img' | 'hires', title: string, titleEn: string, summary: string, summaryEn: string, needsImage: boolean }} TemplateMeta */

/** @type {readonly TemplateMeta[]} */
export const TEMPLATES = Object.freeze([
  Object.freeze({
    id: 'txt2img',
    title: '文生图基础',
    titleEn: 'Basic Text-to-Image',
    summary: '用文本提示词直接生成一张图，适合第一次上手。',
    summaryEn: 'Generate an image directly from a text prompt. Best for getting started.',
    needsImage: false,
  }),
  Object.freeze({
    id: 'img2img',
    title: '图生图风格化',
    titleEn: 'Image-to-Image Stylize',
    summary: '以已有图片为底图进行重绘与风格转换。',
    summaryEn: 'Restyle or remix an existing input image with a text prompt.',
    needsImage: true,
  }),
  Object.freeze({
    id: 'hires',
    title: '高清二次精修',
    titleEn: 'HiRes Refine',
    summary: '先生成基础构图，再放大潜空间进行二次细节精修。',
    summaryEn: 'Generate a base image, upscale the latent, and run a second refinement pass.',
    needsImage: false,
  }),
])

/** @param {string} name */
function isXlCheckpoint(name) {
  return XL_CHECKPOINT_RE.test(name)
}

/**
 * Pick the first standard SD1.5/SDXL-style checkpoint from available filenames.
 * @param {readonly unknown[] | null | undefined} names
 * @returns {{ name: string, isXl: boolean } | null}
 */
export function pickCheckpoint(names) {
  if (!Array.isArray(names)) return null
  for (const raw of names) {
    if (typeof raw !== 'string') continue
    const name = raw.trim()
    if (!name || SKIP_CHECKPOINT_RE.test(name)) continue
    return { name, isXl: isXlCheckpoint(name) }
  }
  return null
}

/**
 * Minimal graph builder that keeps node inputs, outputs, and top-level links in sync.
 */
function createGraphBuilder() {
  /** @type {any[]} */
  const nodes = []
  /** @type {[number, number, number, number, number, string][]} */
  const links = []
  let nextNodeId = 1
  let nextLinkId = 1

  /**
   * @param {{
   *   type: string,
   *   title?: string,
   *   pos: [number, number],
   *   size: [number, number],
   *   inputs?: { name: string, type: string }[],
   *   outputs?: { name: string, type: string }[],
   *   widgets_values?: unknown[]
   * }} spec
   */
  function addNode(spec) {
    const id = nextNodeId++
    const node = {
      id,
      type: spec.type,
      pos: spec.pos,
      size: spec.size,
      flags: {},
      order: id - 1,
      mode: 0,
      inputs: (spec.inputs ?? []).map(input => ({ name: input.name, type: input.type, link: null })),
      outputs: (spec.outputs ?? []).map(output => ({ name: output.name, type: output.type, links: [], slot_index: 0 })),
      properties: { 'Node name for S&R': spec.type },
      ...(spec.title ? { title: spec.title } : {}),
      ...(spec.widgets_values !== undefined ? { widgets_values: spec.widgets_values } : {}),
    }
    node.outputs.forEach((output, index) => { output.slot_index = index })
    nodes.push(node)
    return node
  }

  /**
   * @param {any} fromNode
   * @param {number} fromSlot
   * @param {any} toNode
   * @param {number} toSlot
   * @param {string} type
   */
  function connect(fromNode, fromSlot, toNode, toSlot, type) {
    const linkId = nextLinkId++
    links.push([linkId, fromNode.id, fromSlot, toNode.id, toSlot, type])
    fromNode.outputs[fromSlot].links.push(linkId)
    toNode.inputs[toSlot].link = linkId
    return linkId
  }

  function build() {
    return {
      last_node_id: nextNodeId - 1,
      last_link_id: nextLinkId - 1,
      nodes,
      links,
      groups: [],
      config: {},
      extra: {},
      version: 0.4,
    }
  }

  return { addNode, connect, build }
}

/**
 * Resolve checkpoint argument into normalized name, XL flag, and missing status.
 * @param {string | { name?: unknown, isXl?: unknown } | null | undefined} checkpoint
 */
function resolveCheckpoint(checkpoint) {
  if (typeof checkpoint === 'string' && checkpoint.trim()) {
    const name = checkpoint.trim()
    return { name, isXl: isXlCheckpoint(name), missingCheckpoint: false }
  }
  if (checkpoint && typeof checkpoint === 'object' && typeof checkpoint.name === 'string' && checkpoint.name.trim()) {
    const name = checkpoint.name.trim()
    const isXl = typeof checkpoint.isXl === 'boolean' ? checkpoint.isXl : isXlCheckpoint(name)
    return { name, isXl, missingCheckpoint: false }
  }
  return { name: DEFAULT_CHECKPOINT, isXl: false, missingCheckpoint: true }
}

/**
 * Build one beginner starter workflow in ComfyUI UI format.
 * @param {string} id
 * @param {{ checkpoint?: string | { name: string, isXl?: boolean } | null, image?: string | null, cpu?: boolean }} [options]
 * @returns {{ id: 'txt2img' | 'img2img' | 'hires', workflow: any, missingCheckpoint: boolean, missingInput: boolean, cpuAdjusted: boolean }}
 */
export function buildTemplate(id, options = {}) {
  if (id !== 'txt2img' && id !== 'img2img' && id !== 'hires') {
    throw new Error(`Unknown starter template: ${String(id)}`)
  }
  const { name: ckptName, isXl, missingCheckpoint } = resolveCheckpoint(options.checkpoint)
  const cpuAdjusted = Boolean(options.cpu)
  const steps = cpuAdjusted ? 10 : 20
  const dim = isXl ? 1024 : 512
  const g = createGraphBuilder()

  const ckpt = g.addNode({
    type: 'CheckpointLoaderSimple',
    pos: [40, 120],
    size: [320, 98],
    outputs: [
      { name: 'MODEL', type: 'MODEL' },
      { name: 'CLIP', type: 'CLIP' },
      { name: 'VAE', type: 'VAE' },
    ],
    widgets_values: [ckptName],
  })

  const positive = g.addNode({
    type: 'CLIPTextEncode',
    title: 'Positive Prompt',
    pos: [420, 40],
    size: [380, 140],
    inputs: [{ name: 'clip', type: 'CLIP' }],
    outputs: [{ name: 'CONDITIONING', type: 'CONDITIONING' }],
    widgets_values: [
      id === 'img2img'
        ? 'watercolor illustration, vibrant colors, crisp details, masterpiece'
        : 'a cozy sunlit studio desk with a small potted plant, warm cinematic lighting, high detail',
    ],
  })

  const negative = g.addNode({
    type: 'CLIPTextEncode',
    title: 'Negative Prompt',
    pos: [420, 220],
    size: [380, 120],
    inputs: [{ name: 'clip', type: 'CLIP' }],
    outputs: [{ name: 'CONDITIONING', type: 'CONDITIONING' }],
    widgets_values: ['blurry, low quality, watermark, text, deformed'],
  })

  g.connect(ckpt, 1, positive, 0, 'CLIP')
  g.connect(ckpt, 1, negative, 0, 'CLIP')

  if (id === 'txt2img') {
    const latent = g.addNode({
      type: 'EmptyLatentImage',
      pos: [420, 380],
      size: [315, 106],
      outputs: [{ name: 'LATENT', type: 'LATENT' }],
      widgets_values: [dim, dim, 1],
    })
    const sampler = g.addNode({
      type: 'KSampler',
      pos: [860, 100],
      size: [315, 262],
      inputs: [
        { name: 'model', type: 'MODEL' },
        { name: 'positive', type: 'CONDITIONING' },
        { name: 'negative', type: 'CONDITIONING' },
        { name: 'latent_image', type: 'LATENT' },
      ],
      outputs: [{ name: 'LATENT', type: 'LATENT' }],
      widgets_values: [42, 'randomize', steps, 7, 'euler', 'normal', 1],
    })
    const decode = g.addNode({
      type: 'VAEDecode',
      pos: [1230, 120],
      size: [210, 46],
      inputs: [
        { name: 'samples', type: 'LATENT' },
        { name: 'vae', type: 'VAE' },
      ],
      outputs: [{ name: 'IMAGE', type: 'IMAGE' }],
    })
    const save = g.addNode({
      type: 'SaveImage',
      pos: [1500, 120],
      size: [315, 270],
      inputs: [{ name: 'images', type: 'IMAGE' }],
      widgets_values: ['starter_txt2img'],
    })

    g.connect(ckpt, 0, sampler, 0, 'MODEL')
    g.connect(positive, 0, sampler, 1, 'CONDITIONING')
    g.connect(negative, 0, sampler, 2, 'CONDITIONING')
    g.connect(latent, 0, sampler, 3, 'LATENT')
    g.connect(sampler, 0, decode, 0, 'LATENT')
    g.connect(ckpt, 2, decode, 1, 'VAE')
    g.connect(decode, 0, save, 0, 'IMAGE')

    return { id, workflow: g.build(), missingCheckpoint, missingInput: false, cpuAdjusted }
  }

  if (id === 'img2img') {
    const hasImage = typeof options.image === 'string' && options.image.trim().length > 0
    const imageName = hasImage ? options.image.trim() : DEFAULT_IMAGE
    const loadImage = g.addNode({
      type: 'LoadImage',
      pos: [40, 320],
      size: [320, 314],
      outputs: [
        { name: 'IMAGE', type: 'IMAGE' },
        { name: 'MASK', type: 'MASK' },
      ],
      widgets_values: [imageName, 'image'],
    })
    const encode = g.addNode({
      type: 'VAEEncode',
      pos: [420, 380],
      size: [210, 46],
      inputs: [
        { name: 'pixels', type: 'IMAGE' },
        { name: 'vae', type: 'VAE' },
      ],
      outputs: [{ name: 'LATENT', type: 'LATENT' }],
    })
    const sampler = g.addNode({
      type: 'KSampler',
      pos: [860, 100],
      size: [315, 262],
      inputs: [
        { name: 'model', type: 'MODEL' },
        { name: 'positive', type: 'CONDITIONING' },
        { name: 'negative', type: 'CONDITIONING' },
        { name: 'latent_image', type: 'LATENT' },
      ],
      outputs: [{ name: 'LATENT', type: 'LATENT' }],
      widgets_values: [42, 'randomize', steps, 7, 'euler', 'normal', 0.65],
    })
    const decode = g.addNode({
      type: 'VAEDecode',
      pos: [1230, 120],
      size: [210, 46],
      inputs: [
        { name: 'samples', type: 'LATENT' },
        { name: 'vae', type: 'VAE' },
      ],
      outputs: [{ name: 'IMAGE', type: 'IMAGE' }],
    })
    const save = g.addNode({
      type: 'SaveImage',
      pos: [1500, 120],
      size: [315, 270],
      inputs: [{ name: 'images', type: 'IMAGE' }],
      widgets_values: ['starter_img2img'],
    })

    g.connect(loadImage, 0, encode, 0, 'IMAGE')
    g.connect(ckpt, 2, encode, 1, 'VAE')
    g.connect(ckpt, 0, sampler, 0, 'MODEL')
    g.connect(positive, 0, sampler, 1, 'CONDITIONING')
    g.connect(negative, 0, sampler, 2, 'CONDITIONING')
    g.connect(encode, 0, sampler, 3, 'LATENT')
    g.connect(sampler, 0, decode, 0, 'LATENT')
    g.connect(ckpt, 2, decode, 1, 'VAE')
    g.connect(decode, 0, save, 0, 'IMAGE')

    return { id, workflow: g.build(), missingCheckpoint, missingInput: !hasImage, cpuAdjusted }
  }

  // id === 'hires'
  const refineSteps = cpuAdjusted ? 8 : 12
  const latent = g.addNode({
    type: 'EmptyLatentImage',
    pos: [420, 380],
    size: [315, 106],
    outputs: [{ name: 'LATENT', type: 'LATENT' }],
    widgets_values: [dim, dim, 1],
  })
  const baseSampler = g.addNode({
    type: 'KSampler',
    title: 'KSampler (Base)',
    pos: [860, 100],
    size: [315, 262],
    inputs: [
      { name: 'model', type: 'MODEL' },
      { name: 'positive', type: 'CONDITIONING' },
      { name: 'negative', type: 'CONDITIONING' },
      { name: 'latent_image', type: 'LATENT' },
    ],
    outputs: [{ name: 'LATENT', type: 'LATENT' }],
    widgets_values: [42, 'randomize', steps, 7, 'euler', 'normal', 1],
  })
  const upscale = g.addNode({
    type: 'LatentUpscaleBy',
    pos: [1230, 260],
    size: [260, 82],
    inputs: [{ name: 'samples', type: 'LATENT' }],
    outputs: [{ name: 'LATENT', type: 'LATENT' }],
    widgets_values: ['nearest-exact', 1.5],
  })
  const refineSampler = g.addNode({
    type: 'KSampler',
    title: 'KSampler (Refine)',
    pos: [1540, 100],
    size: [315, 262],
    inputs: [
      { name: 'model', type: 'MODEL' },
      { name: 'positive', type: 'CONDITIONING' },
      { name: 'negative', type: 'CONDITIONING' },
      { name: 'latent_image', type: 'LATENT' },
    ],
    outputs: [{ name: 'LATENT', type: 'LATENT' }],
    widgets_values: [42, 'randomize', refineSteps, 7, 'euler', 'normal', 0.45],
  })
  const decode = g.addNode({
    type: 'VAEDecode',
    pos: [1910, 120],
    size: [210, 46],
    inputs: [
      { name: 'samples', type: 'LATENT' },
      { name: 'vae', type: 'VAE' },
    ],
    outputs: [{ name: 'IMAGE', type: 'IMAGE' }],
  })
  const save = g.addNode({
    type: 'SaveImage',
    pos: [2180, 120],
    size: [315, 270],
    inputs: [{ name: 'images', type: 'IMAGE' }],
    widgets_values: ['starter_hires'],
  })

  g.connect(ckpt, 0, baseSampler, 0, 'MODEL')
  g.connect(positive, 0, baseSampler, 1, 'CONDITIONING')
  g.connect(negative, 0, baseSampler, 2, 'CONDITIONING')
  g.connect(latent, 0, baseSampler, 3, 'LATENT')
  g.connect(baseSampler, 0, upscale, 0, 'LATENT')
  g.connect(ckpt, 0, refineSampler, 0, 'MODEL')
  g.connect(positive, 0, refineSampler, 1, 'CONDITIONING')
  g.connect(negative, 0, refineSampler, 2, 'CONDITIONING')
  g.connect(upscale, 0, refineSampler, 3, 'LATENT')
  g.connect(refineSampler, 0, decode, 0, 'LATENT')
  g.connect(ckpt, 2, decode, 1, 'VAE')
  g.connect(decode, 0, save, 0, 'IMAGE')

  return { id, workflow: g.build(), missingCheckpoint, missingInput: false, cpuAdjusted }
}
