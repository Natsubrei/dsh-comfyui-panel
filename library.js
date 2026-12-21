import { downloadCivitai, searchCivitai } from './civitai.js'
import { MAX_WORKFLOW_BYTES, readWorkflows, validateWorkflow } from './workflow-file.js'
import { listRunOutputs } from './outputs.js'
import { TEMPLATES, buildTemplate, pickCheckpoint } from './templates.js'

// ComfyUI's /models lists every folder_paths key. These three are not model
// categories. Names added by custom nodes stay available.
const NON_MODEL_FOLDERS = new Set(['configs', 'custom_nodes', 'datasets'])

/** @param {string} name */
function inputName(name) {
  return typeof name === 'string' && !/[\\/\u0000-\u001f]/u.test(name) && /\.(png|jpe?g|webp)$/iu.test(name)
}

/** @param {unknown} spec */
function comboList(spec) {
  if (!Array.isArray(spec)) return []
  const names = spec[0] === 'COMBO' ? spec[1]?.options : spec[0]
  return Array.isArray(names) ? names.filter(name => typeof name === 'string') : []
}

/** @param {string[]} names @param {{query?: string, offset?: number}} options */
function page(names, { query = '', offset = 0 }) {
  if (typeof query !== 'string' || query.length > 120 || !Number.isSafeInteger(offset) || offset < 0) throw new Error('Invalid list query')
  const needle = query.trim().toLowerCase()
  const matches = names.filter(name => typeof name === 'string' && name.toLowerCase().includes(needle))
  return { items: matches.slice(offset, offset + 40), total: matches.length, nextOffset: matches.length > offset + 40 ? offset + 40 : null }
}

/** Shared operations for the authenticated panel and the session-scoped tool.
 * The panel may supply a browser file. The tool receives summaries, never raw remote graphs.
 * @param {{
 *   fetchJson: (path: string, timeout: number, init?: RequestInit) => Promise<{ok: boolean, status: number, data: any}>,
 *   resolveKey: () => Promise<string | undefined>,
 *   checkDependencies: (graph: { workflow: any }, signal: AbortSignal) => Promise<import('./dependencies.js').DependencyReport>,
 *   listLocal: () => Promise<{items: object[], warning?: string}>,
 *   localGraph: (name: string) => Promise<any>,
 *   save: (name: string, workflow: any, signal: AbortSignal) => Promise<{name: string}>,
 *   ownedRun: (sessionId: string, promptId: string) => Promise<{outputs?: unknown} | null>,
 *   downloadOutputImage: (item: import('./outputs.js').RunOutput, signal: AbortSignal) => Promise<{reason: string} | {bytes: Uint8Array, mediaType: string}>
 * }} services */
export function createLibrary({ fetchJson, resolveKey, checkDependencies, listLocal, localGraph, save, ownedRun, downloadOutputImage }) {
  /** @param {string} path @param {AbortSignal} signal @param {RequestInit} [init] */
  async function upstream(path, signal, init = {}) {
    const response = await fetchJson(path, 15_000, { ...init, signal })
    if (!response.ok) throw new Error(`ComfyUI HTTP ${response.status}`)
    return response.data
  }

  /** @param {AbortSignal} signal @returns {Promise<string[]>} */
  async function listCheckpoints(signal) {
    try {
      const models = await upstream('/models/checkpoints', signal)
      if (Array.isArray(models)) return models.filter(name => typeof name === 'string')
    } catch { /* Fall back to CheckpointLoaderSimple node metadata. */ }
    try {
      const data = await upstream('/object_info/CheckpointLoaderSimple', signal)
      return comboList(data?.CheckpointLoaderSimple?.input?.required?.ckpt_name)
    } catch {
      return []
    }
  }

  /** @param {AbortSignal} signal @returns {Promise<string[]>} */
  async function listInputs(signal) {
    try {
      const data = await upstream('/object_info/LoadImage', signal)
      return comboList(data?.LoadImage?.input?.required?.image).filter(inputName)
    } catch {
      return []
    }
  }

  /** @param {string} name @param {Blob} file @param {AbortSignal} signal */
  async function upload(name, file, signal) {
    if (!inputName(name) || file.size > 20 * 1024 * 1024) throw new Error('Choose a PNG, JPEG or WebP up to 20 MB')
    const form = new FormData()
    form.set('image', file, name)
    form.set('type', 'input')
    form.set('overwrite', 'false')
    const result = await upstream('/upload/image', signal, { method: 'POST', body: form })
    if (result?.type !== 'input' || !inputName(result.name) || result.subfolder) throw new Error('Unexpected ComfyUI upload result')
    return { input: result.name }
  }

  /** @param {string} sessionId @param {Record<string, any>} args @param {AbortSignal} signal */
  async function execute(sessionId, args, signal) {
    switch (args.action) {
      case 'search': return searchCivitai(args, signal)
      case 'templates': return { templates: TEMPLATES }
      case 'template': {
        if (args.id === undefined) return { templates: TEMPLATES }
        const meta = TEMPLATES.find(item => item.id === args.id)
        if (!meta) throw new Error(`Unknown starter template: ${String(args.id)}`)
        const checkpoint = typeof args.checkpoint === 'string' && args.checkpoint.trim()
          ? args.checkpoint.trim()
          : pickCheckpoint(await listCheckpoints(signal))
        const image = meta.needsImage
          ? (typeof args.image === 'string' && args.image.trim() ? args.image.trim() : (await listInputs(signal))[0] ?? null)
          : null
        const built = buildTemplate(meta.id, { checkpoint, image, cpu: Boolean(args.cpu) })
        const checked = await preview(built.workflow, signal)
        return {
          template: meta,
          workflow: built.workflow,
          dependencies: checked.dependencies,
          missingCheckpoint: built.missingCheckpoint,
          missingInput: built.missingInput,
          cpuAdjusted: built.cpuAdjusted,
        }
      }
      case 'inputs': {
        const data = await upstream('/object_info/LoadImage', signal)
        const spec = data?.LoadImage?.input?.required?.image
        const names = spec?.[0] === 'COMBO' ? spec[1]?.options : spec?.[0]
        if (!Array.isArray(names)) throw new Error('LoadImage input list unavailable')
        return page(names.filter(inputName), args)
      }
      case 'models': {
        const folders = await upstream('/models', signal)
        if (!Array.isArray(folders)) throw new Error('Model folders unavailable')
        const categories = folders.filter(name => typeof name === 'string' && /^[\w -]+$/u.test(name) && !NON_MODEL_FOLDERS.has(name))
        const folder = args.folder ?? (categories.includes('checkpoints') ? 'checkpoints' : categories[0])
        if (!categories.includes(folder)) throw new Error('Unknown ComfyUI model folder')
        const models = await upstream(`/models/${encodeURIComponent(folder)}`, signal)
        if (!Array.isArray(models)) throw new Error('Model list unavailable')
        return { categories, folder, ...page(models, args) }
      }
      case 'reuse': {
        const run = typeof args.promptId === 'string' && await ownedRun(sessionId, args.promptId)
        const item = listRunOutputs(run).find(file => file.id === args.outputId && file.type === 'output' && inputName(file.filename))
        if (!item) throw new Error('Select a saved PNG, JPEG or WebP from this session')
        const image = await downloadOutputImage(item, signal)
        if ('reason' in image) throw new Error(image.reason)
        return upload(item.filename, new Blob([Uint8Array.from(image.bytes)], { type: image.mediaType }), signal)
      }
      case 'inspect': {
        const { bytes, name } = await downloadCivitai(args.versionId, resolveKey, signal)
        const files = await readWorkflows(bytes, name, signal)
        const index = args.entry ?? 0
        if (!Number.isInteger(index) || !files[index]) throw new Error('Choose a valid zero-based workflow entry')
        const { workflow } = files[index]
        const result = await preview(workflow, signal)
        const saved = args.saveAs === undefined ? undefined : await save(args.saveAs, workflow, signal)
        return { entries: files.map(file => file.name), entry: index, ...result, saved }
      }
      default: throw new Error('Unknown library action')
    }
  }

  /** @param {any} workflow @param {AbortSignal} signal */
  async function preview(workflow, signal) {
    validateWorkflow(workflow)
    const dependencies = await checkDependencies({ workflow }, signal)
    signal.throwIfAborted()
    return { nodes: workflow.nodes.length, links: workflow.links?.length ?? 0, dependencies }
  }

  /** @param {Request} request */
  async function panel(request) {
    const { signal } = request
    const params = new URL(request.url).searchParams
    if (params.has('file')) {
      const file = await request.blob()
      const name = params.get('file')
      if (params.get('action') === 'upload') return upload(name, file, signal)
      if (file.size > MAX_WORKFLOW_BYTES) throw new Error('Workflow file exceeds 12 MB')
      return { files: await readWorkflows(Buffer.from(await file.arrayBuffer()), name, signal) }
    }
    const body = await request.text()
    if (body.length > MAX_WORKFLOW_BYTES + 1024) throw new Error('Library request too large')
    const args = JSON.parse(body)
    const sessionId = args?.sessionId
    if (typeof sessionId !== 'string' || !sessionId) throw new Error('sessionId is required')
    switch (args.action) {
      case 'search': return searchCivitai(args, signal, true)
      case 'local': return listLocal()
      case 'download': {
        const file = await downloadCivitai(args.versionId, resolveKey, signal)
        return { files: await readWorkflows(file.bytes, file.name, signal) }
      }
      case 'preview': {
        const workflow = args.workflow ?? await localGraph(args.name)
        return { workflow, ...await preview(workflow, signal) }
      }
      case 'save': return save(args.name, args.workflow, signal)
      default: return execute(sessionId, args, signal)
    }
  }
  return { panel, execute }
}
