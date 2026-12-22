/** Read-only dependency checks against one ComfyUI upstream. */

const VIRTUAL_NODES = new Set(['Note', 'MarkdownNote', 'Reroute', 'PrimitiveNode'])

/**
 * Frontend-only annotation nodes that exist on the LiteGraph canvas but are
 * not registered in ComfyUI's backend /object_info and do not enter the API prompt.
 */
export const FRONTEND_NODE_INFO = Object.freeze({
  Note: Object.freeze({
    frontendOnly: true,
    category: 'utils',
    description: 'Canvas-only plain text annotation note. Does not enter the API prompt. Add via comfyui_edit add_node with widgets: { text } and optional size: [width, height].',
    input: { required: { text: ['STRING', { multiline: true }] } },
    output: [],
    output_name: [],
  }),
  MarkdownNote: Object.freeze({
    frontendOnly: true,
    category: 'utils',
    description: 'Canvas-only Markdown annotation note. Does not enter the API prompt. Add via comfyui_edit add_node with widgets: { text } and optional size: [width, height].',
    input: { required: { text: ['STRING', { multiline: true }] } },
    output: [],
    output_name: [],
  }),
})
const SUBGRAPH_TYPE = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i
const MAX_CANDIDATES = 10
const MAX_CONCURRENT_PROBES = 8

// Model selectors and the legacy serialized widget order of built-in loaders.
// A loader can also have unrelated widgets (e.g. the UNet weight format).
const LOADERS = new Map([
  ['CheckpointLoaderSimple', { models: ['ckpt_name'], widgets: ['ckpt_name'] }],
  ['CheckpointLoader', { models: ['ckpt_name'], widgets: ['config_name', 'ckpt_name'] }],
  ['unCLIPCheckpointLoader', { models: ['ckpt_name'], widgets: ['ckpt_name'] }],
  ['ImageOnlyCheckpointLoader', { models: ['ckpt_name'], widgets: ['ckpt_name'] }],
  ['DiffusersLoader', { models: ['model_path'], widgets: ['model_path'] }],
  ['LoraLoader', { models: ['lora_name'], widgets: ['lora_name', 'strength_model', 'strength_clip'] }],
  ['LoraLoaderModelOnly', { models: ['lora_name'], widgets: ['lora_name', 'strength_model'] }],
  ['ControlNetLoader', { models: ['control_net_name'], widgets: ['control_net_name'] }],
  ['DiffControlNetLoader', { models: ['control_net_name'], widgets: ['control_net_name'] }],
  ['VAELoader', { models: ['vae_name'], widgets: ['vae_name'] }],
  ['UNETLoader', { models: ['unet_name'], widgets: ['unet_name', 'weight_dtype'] }],
  ['CLIPLoader', { models: ['clip_name'], widgets: ['clip_name', 'type', 'device'] }],
  ['DualCLIPLoader', { models: ['clip_name1', 'clip_name2'], widgets: ['clip_name1', 'clip_name2', 'type', 'device'] }],
  ['TripleCLIPLoader', { models: ['clip_name1', 'clip_name2', 'clip_name3'], widgets: ['clip_name1', 'clip_name2', 'clip_name3'] }],
  ['CLIPVisionLoader', { models: ['clip_name'], widgets: ['clip_name'] }],
  ['StyleModelLoader', { models: ['style_model_name'], widgets: ['style_model_name'] }],
  ['UpscaleModelLoader', { models: ['model_name'], widgets: ['model_name'] }],
])

// Built-in image loaders. Only static input-directory listings can prove a missing input.
const MEDIA_LOADERS = new Map([
  ['LoadImage', { inputs: ['image'] }],
  ['LoadImageMask', { inputs: ['image'] }],
  ['LoadImageOutput', { inputs: ['image'] }],
])

/** @typedef {{ nodeId: string, type: string }} NodeRef */
/** @typedef {NodeRef & { input: string, value: string, candidates: string[] }} MissingModel */
/** @typedef {NodeRef & { input: string, value: string, candidates: string[] }} MissingInput */
/** @typedef {Partial<NodeRef> & { input?: string, reason: string, detail?: string, status?: number }} Unverified */
/** @typedef {{ ok: boolean, status: number, data: unknown, error?: string }} NodeInfoResponse */
/** @typedef {{ status: 'clear' | 'missing' | 'unverified', missingNodes: NodeRef[], missingModels: MissingModel[], missingInputs: MissingInput[], unverified: Unverified[] }} DependencyReport */

/** @param {unknown} value @returns {value is Record<string, any>} */
function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** @param {unknown} value @returns {value is string} */
function isName(value) {
  return typeof value === 'string' && value.trim().length > 0
}

/** @param {unknown} value @returns {value is string | number} */
function isNodeId(value) {
  return Number.isSafeInteger(value) || isName(value)
}

/** @param {Record<string, any>} node */
function isInactive(node) {
  return node.mode === 2 || node.mode === 4 || node.isVirtualNode === true || VIRTUAL_NODES.has(node.type)
}

/** @param {unknown} spec @returns {string[] | undefined} */
function comboChoices(spec) {
  if (!Array.isArray(spec)) return undefined
  const [type, options] = spec
  if (options !== undefined && !isRecord(options)) return undefined
  if (options?.remote || options?.dynamic || options?.multiselect || options?.forceInput) return undefined
  const choices = type === 'COMBO' ? options?.options : type
  return Array.isArray(choices) && choices.every(value => typeof value === 'string') ? choices : undefined
}

/**
 * Recover legacy positional widget values only when the metadata agrees with
 * the known layout. A connected or replaced widget can shift the saved array.
 * @param {Record<string, any>} node
 * @param {Record<string, any>} info
 * @param {{ models: string[], widgets: string[] }} loader
 * @returns {Record<string, unknown> | undefined}
 */
function positionalWidgets(node, info, loader) {
  const values = node.widgets_values
  const slots = Array.isArray(node.inputs) ? node.inputs : []
  if (!Array.isArray(values) || slots.some(slot => slot?.link != null && loader.widgets.includes(slot.name))) return undefined

  const widgets = []
  for (const section of ['required', 'optional']) {
    const inputs = info.input?.[section] ?? {}
    if (!isRecord(inputs)) return undefined
    const names = info.input_order?.[section] ?? Object.keys(inputs)
    if (!Array.isArray(names) || names.length !== Object.keys(inputs).length || new Set(names).size !== names.length) return undefined
    for (const name of names) {
      const spec = Object.hasOwn(inputs, name) ? inputs[name] : undefined
      if (!Array.isArray(spec)) return undefined
      const [type, options] = spec
      if (type === 'MODEL' || type === 'CLIP') continue
      if (options?.control_after_generate || options?.defaultInput || options?.forceInput) return undefined
      const choices = comboChoices(spec)
      if (choices === undefined && type !== 'FLOAT' && type !== 'INT') return undefined
      widgets.push({ name, choices, optional: section === 'optional' })
    }
  }
  if (widgets.some(({ name }, index) => name !== loader.widgets[index])) return undefined
  if (!loader.models.every(input => widgets.some(widget => widget.name === input))) return undefined
  if (values.length > widgets.length || widgets.slice(values.length).some(widget => !widget.optional)) return undefined

  for (const [index, value] of values.entries()) {
    const { name, choices } = widgets[index]
    if (loader.models.includes(name)) continue
    if (choices === undefined ? !Number.isFinite(value) : !choices.includes(value)) return undefined
  }
  return Object.fromEntries(values.map((value, index) => [widgets[index].name, value]))
}

/** @param {Record<string, any>} workflow @returns {Map<string, Record<string, any>>} */
function subgraphDefinitions(workflow) {
  const definitions = new Map()
  const queue = [workflow]
  for (const graph of queue) {
    if (!Array.isArray(graph?.definitions?.subgraphs)) continue
    for (const definition of graph.definitions.subgraphs) {
      if (!isRecord(definition) || !isName(definition.id) || definitions.has(definition.id)) continue
      definitions.set(definition.id, definition)
      queue.push(definition)
    }
  }
  return definitions
}

/** @param {string} type @param {Map<string, Record<string, any>>} definitions */
function isSubgraph(type, definitions) {
  return definitions.has(type) || SUBGRAPH_TYPE.test(type) || /^workflow[/>]/.test(type)
}

/**
 * Prompt IDs are the subgraph instance path followed by the local node ID.
 * Check coverage without trying to resolve promoted widgets from workflow JSON.
 * @param {NodeRef} instance
 * @param {Map<string, Record<string, any>>} definitions
 * @param {Record<string, any>} prompt
 * @param {Set<string>} [ancestors]
 * @returns {boolean}
 */
function hasExpandedSubgraph({ nodeId, type }, definitions, prompt, ancestors = new Set()) {
  const definition = definitions.get(type)
  if (!Array.isArray(definition?.nodes) || ancestors.has(type)) return false
  const path = new Set(ancestors).add(type)
  return definition.nodes.every(node => {
    if (!isRecord(node) || !isNodeId(node.id) || !isName(node.type)) return false
    if (isInactive(node)) return true
    const childId = `${nodeId}:${node.id}`
    if (isSubgraph(node.type, definitions)) return hasExpandedSubgraph({ nodeId: childId, type: node.type }, definitions, prompt, path)
    return Object.hasOwn(prompt, childId) && isName(prompt[childId]?.class_type)
  })
}

/**
 * @param {string} type
 * @param {(type: string) => Promise<NodeInfoResponse>} fetchNodeInfo
 * @returns {Promise<{ kind: 'installed', info: Record<string, any> } | { kind: 'missing' } | ({ kind: 'unverified' } & Unverified)>}
 */
async function probeNode(type, fetchNodeInfo) {
  try {
    const response = await fetchNodeInfo(type)
    if (response.ok !== true) {
      return { kind: 'unverified', reason: 'node_info_unavailable', status: response.status, detail: response.error }
    }
    // The per-class endpoint returns HTTP 200 with an empty object for an
    // unregistered class. Other response shapes provide no evidence of absence.
    if (response.status === 200 && isRecord(response.data)) {
      if (Object.keys(response.data).length === 0) return { kind: 'missing' }
      if (Object.hasOwn(response.data, type) && isRecord(response.data[type])) return { kind: 'installed', info: response.data[type] }
    }
    return { kind: 'unverified', reason: 'node_info_invalid', status: response.status }
  } catch (error) {
    return { kind: 'unverified', reason: 'node_info_unavailable', detail: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * Check active nodes and literal model selectors in a workflow or compiled API prompt.
 * @param {{ workflow?: Record<string, any> | null, prompt?: Record<string, any> | null, fetchNodeInfo: (type: string) => Promise<NodeInfoResponse> }} options
 * @returns {Promise<DependencyReport>}
 */
export async function checkWorkflowDependencies({ workflow, prompt, fetchNodeInfo }) {
  const report = /** @type {DependencyReport} */ ({ status: 'clear', missingNodes: [], missingModels: [], missingInputs: [], unverified: [] })
  const rawNodes = Array.isArray(workflow?.nodes) ? workflow.nodes : null
  if (rawNodes === null && !isRecord(prompt)) {
    report.status = 'unverified'
    report.unverified.push({ reason: 'workflow_unavailable' })
    return report
  }

  const compiled = isRecord(prompt) ? prompt : {}
  const definitions = subgraphDefinitions(workflow)
  /** @type {Map<string, NodeRef & { node?: Record<string, any>, api?: Record<string, any> }>} */
  const nodes = new Map()
  const coveredIds = new Set()
  for (const node of rawNodes ?? []) {
    if (!isRecord(node) || !isNodeId(node.id) || !isName(node.type)) {
      report.unverified.push({ reason: 'workflow_node_invalid' })
      continue
    }
    const nodeId = String(node.id)
    if (isInactive(node)) {
      coveredIds.add(nodeId)
      continue
    }
    if (isSubgraph(node.type, definitions)) {
      coveredIds.add(nodeId)
      if (!hasExpandedSubgraph({ nodeId, type: node.type }, definitions, compiled)) {
        report.unverified.push({ nodeId, type: node.type, reason: 'subgraph_unexpanded' })
      }
      continue
    }
    nodes.set(nodeId, { nodeId, type: node.type, node })
  }
  for (const [nodeId, api] of Object.entries(compiled)) {
    if (coveredIds.has(nodeId)) continue
    if (isRecord(api) && isName(api.class_type)) {
      nodes.set(nodeId, { nodeId, type: api.class_type, api })
    } else if (!nodes.has(nodeId)) {
      report.unverified.push({ nodeId, reason: 'prompt_node_invalid' })
    }
  }

  const types = new Set([...nodes.values()].map(node => node.type))
  const pending = types.values()
  /** @type {Map<string, Awaited<ReturnType<typeof probeNode>>>} */
  const probes = new Map()
  await Promise.all(Array.from({ length: Math.min(MAX_CONCURRENT_PROBES, types.size) }, async () => {
    for (const type of pending) probes.set(type, await probeNode(type, fetchNodeInfo))
  }))
  for (const { nodeId, type, node, api } of nodes.values()) {
    const ref = { nodeId, type }
    const probe = probes.get(type)
    if (probe.kind === 'missing') {
      report.missingNodes.push(ref)
      continue
    }
    if (probe.kind === 'unverified') {
      const { reason, status, detail } = probe
      report.unverified.push({ ...ref, reason, ...(status !== undefined && { status }), ...(detail !== undefined && { detail }) })
      continue
    }

    const loader = LOADERS.get(type)
    const mediaLoader = loader ? undefined : MEDIA_LOADERS.get(type)
    if (!loader && !mediaLoader) continue
    const { info } = probe
    const module = info.python_module
    const coreModule = module == null || module === 'nodes' || (typeof module === 'string' && module.startsWith('comfy_extras.'))
    const named = node?.widgets_values_named ?? (isRecord(node?.widgets_values) ? node.widgets_values : undefined)
    const slots = Array.isArray(node?.inputs) ? node.inputs : []
    if (loader) {
      const values = api ? api.inputs : isRecord(named) ? named : positionalWidgets(node, info, loader)
      for (const input of loader.models) {
        const detail = { ...ref, input }
        const choices = coreModule ? comboChoices(info.input?.required?.[input] ?? info.input?.optional?.[input]) : undefined
        const value = isRecord(values) && Object.hasOwn(values, input) ? values[input] : undefined
        const linked = api
          ? Array.isArray(value) && value.length === 2 && isNodeId(value[0]) && Number.isSafeInteger(value[1])
          : slots.some(slot => slot?.link != null && (slot.name === input || slot.widget?.name === input))
        if (linked) {
          report.unverified.push({ ...detail, reason: 'model_input_linked' })
        } else if (choices === undefined) {
          report.unverified.push({ ...detail, reason: 'model_options_unavailable' })
        } else if (!isName(value)) {
          const reason = !api && values === undefined ? 'widget_layout_unverified' : 'model_value_unavailable'
          report.unverified.push({ ...detail, reason })
        } else if (!choices.includes(value)) {
          report.missingModels.push({ ...detail, value, candidates: choices.slice(0, MAX_CANDIDATES) })
        }
      }
    } else if (mediaLoader) {
      for (const input of mediaLoader.inputs) {
        const detail = { ...ref, input }
        const choices = coreModule ? comboChoices(info.input?.required?.[input] ?? info.input?.optional?.[input]) : undefined
        const rawValue = api
          ? (isRecord(api.inputs) && Object.hasOwn(api.inputs, input) ? api.inputs[input] : undefined)
          : isRecord(named) && Object.hasOwn(named, input)
            ? named[input]
            : (Array.isArray(node?.widgets_values) ? node.widgets_values[0] : undefined)
        const linked = api
          ? Array.isArray(rawValue) && rawValue.length === 2 && isNodeId(rawValue[0]) && Number.isSafeInteger(rawValue[1])
          : slots.some(slot => slot?.link != null && (slot.name === input || slot.widget?.name === input))
        if (linked) {
          report.unverified.push({ ...detail, reason: 'media_input_linked' })
        } else if (choices === undefined) {
          report.unverified.push({ ...detail, reason: 'media_options_unavailable' })
        } else if (!isName(rawValue)) {
          report.unverified.push({ ...detail, reason: 'media_value_unavailable' })
        } else {
          // LoadImage lists only files directly in input/. Other directories
          // can contain a different file with the same name.
          const value = rawValue.replace(/ \[input\]$/, '')
          if (type === 'LoadImageOutput' || /[\\/]|\[(?:input|output|temp)\]$/i.test(value)) {
            report.unverified.push({ ...detail, reason: 'media_path_unverified' })
          } else if (!choices.includes(value)) {
            report.missingInputs.push({ ...detail, value, candidates: choices.slice(0, MAX_CANDIDATES) })
          }
        }
      }
    }
  }
  if (report.missingNodes.length > 0 || report.missingModels.length > 0 || report.missingInputs.length > 0) report.status = 'missing'
  else if (report.unverified.length > 0) report.status = 'unverified'
  return report
}
