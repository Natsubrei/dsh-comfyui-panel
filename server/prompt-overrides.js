/**
 * Temporary scalar parameter overrides for `comfyui_run`, with optional
 * `/object_info` schema validation. Pure prompt helpers: the synced prompt is
 * never mutated.
 */

/** @param {unknown} value */
function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** @param {unknown} value */
function isScalar(value) {
  return value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
}

/**
 * Read a finite number option from an object_info input options object.
 * @param {unknown} value
 * @returns {number | null}
 */
function finiteOption(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/**
 * Normalize one ComfyUI `/object_info` input spec into a checkable shape.
 * Combo lists may be the type slot itself (`[['euler', …], {}]`) or
 * `['COMBO', { options: […] }]`. Link types (MODEL, CLIP, …) are not widgets.
 * @param {unknown} spec
 * @returns {{ kind: 'int', min: number | null, max: number | null }
 *   | { kind: 'float', min: number | null, max: number | null }
 *   | { kind: 'string' }
 *   | { kind: 'boolean' }
 *   | { kind: 'combo', choices: string[] }
 *   | { kind: 'link' }
 *   | { kind: 'unknown' }}
 */
export function describeObjectInfoInput(spec) {
  if (!Array.isArray(spec) || spec.length === 0) return { kind: 'unknown' }
  const type = spec[0]
  const options = spec.length > 1 && isObject(spec[1]) ? spec[1] : {}
  if (Array.isArray(type)) {
    if (!type.every(value => typeof value === 'string')) return { kind: 'unknown' }
    return { kind: 'combo', choices: type }
  }
  if (type === 'COMBO') {
    const choices = options.options
    if (!Array.isArray(choices) || !choices.every(value => typeof value === 'string')) {
      return { kind: 'combo', choices: [] }
    }
    return { kind: 'combo', choices }
  }
  if (type === 'INT') {
    return { kind: 'int', min: finiteOption(options.min), max: finiteOption(options.max) }
  }
  if (type === 'FLOAT') {
    return { kind: 'float', min: finiteOption(options.min), max: finiteOption(options.max) }
  }
  if (type === 'STRING') return { kind: 'string' }
  if (type === 'BOOLEAN') return { kind: 'boolean' }
  if (typeof type === 'string' && /^[A-Z][A-Z0-9_]*$/u.test(type)) return { kind: 'link' }
  return { kind: 'unknown' }
}

/**
 * Look up one input spec on a class in a full `/object_info` map.
 * @param {any} objectInfo
 * @param {string} classType
 * @param {string} field
 * @returns {unknown | null} the raw spec, or null when the class/field is absent.
 */
export function findObjectInfoInputSpec(objectInfo, classType, field) {
  if (!isObject(objectInfo) || typeof classType !== 'string' || classType.length === 0) return null
  if (typeof field !== 'string' || field.length === 0) return null
  const entry = objectInfo[classType]
  if (!isObject(entry) || !isObject(entry.input)) return null
  for (const section of ['required', 'optional']) {
    const inputs = entry.input[section]
    if (!isObject(inputs) || !Object.prototype.hasOwnProperty.call(inputs, field)) continue
    return inputs[field]
  }
  return null
}

/**
 * Extra checks once `/object_info` describes this widget.
 * Returns null when the value is acceptable or the spec is too incomplete to judge.
 * @param {unknown} value
 * @param {ReturnType<typeof describeObjectInfoInput>} desc
 * @returns {string | null}
 */
export function overrideSchemaReason(value, desc) {
  if (desc.kind === 'unknown') return null
  if (desc.kind === 'link') return 'only existing scalar widget inputs can be overridden'
  if (desc.kind === 'int') {
    if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) {
      return 'override value must be an integer'
    }
    if (desc.min !== null && value < desc.min) return `override value must be >= ${desc.min}`
    // Seed and similar fields publish max above Number.MAX_SAFE_INTEGER; only
    // enforce a max that JavaScript can compare safely.
    if (desc.max !== null && Number.isSafeInteger(desc.max) && value > desc.max) {
      return `override value must be <= ${desc.max}`
    }
    return null
  }
  if (desc.kind === 'float') {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return 'override value must be a finite number'
    }
    if (desc.min !== null && value < desc.min) return `override value must be >= ${desc.min}`
    if (desc.max !== null && value > desc.max) return `override value must be <= ${desc.max}`
    return null
  }
  if (desc.kind === 'string') {
    if (typeof value !== 'string') return 'override value must be a string'
    return null
  }
  if (desc.kind === 'boolean') {
    if (typeof value !== 'boolean') return 'override value must be a boolean'
    return null
  }
  if (desc.kind === 'combo') {
    if (typeof value !== 'string') return 'override value must be a string enum value'
    // An empty combo (no models installed yet, dynamic list) is incomplete:
    // keep the scalar string and let ComfyUI decide.
    if (desc.choices.length === 0) return null
    if (!desc.choices.includes(value)) {
      const preview = desc.choices.slice(0, 8).join(', ')
      const more = desc.choices.length > 8 ? `, … (${desc.choices.length} choices)` : ''
      return `override value must be one of: ${preview}${more}`
    }
    return null
  }
  return null
}

/**
 * Copy an API prompt so overrides and seed rewrites never mutate session state.
 * @param {any} prompt
 */
export function copyApiPrompt(prompt) {
  /** @type {Record<string, any>} */
  const next = {}
  for (const [id, node] of Object.entries(isObject(prompt) ? prompt : {})) {
    if (!isObject(node)) {
      next[id] = node
      continue
    }
    next[id] = {
      ...node,
      ...(isObject(node.inputs) ? { inputs: { ...node.inputs } } : {}),
    }
  }
  return next
}

/**
 * Apply temporary scalar parameter overrides to a copy of the synced API prompt.
 *
 * Always rejects missing nodes, unknown input names, linked/complex values, and
 * non-scalar overrides. When `objectInfo` is a full `/object_info` map, also
 * checks INT/FLOAT ranges and COMBO choices for inputs the schema describes.
 * If the class or field is missing from `objectInfo`, or the spec is incomplete
 * (unknown kind / empty combo), the scalar checks still apply and the value is
 * not rejected for schema reasons — ComfyUI remains the final authority.
 *
 * @param {any} prompt - the synced API prompt (not mutated).
 * @param {Record<string, Record<string, unknown>>} overrides - node id -> input name -> value.
 * @param {any} [objectInfo] - optional `/object_info` map; omit or null to skip schema checks.
 * @returns {{ ok: true, prompt: Record<string, any>, applied: Array<{ nodeId: string, field: string, from: unknown, to: unknown }>, validation: 'schema' | 'scalar' } | { ok: false, errors: Array<{ nodeId?: string, field?: string, reason: string }> }}
 */
export function applyPromptOverrides(prompt, overrides, objectInfo = null) {
  if (!isObject(overrides)) {
    return { ok: false, errors: [{ reason: 'overrides must be an object keyed by node id' }] }
  }
  /** @type {Array<{ nodeId?: string, field?: string, reason: string }>} */
  const errors = []
  /** @type {Array<{ nodeId: string, field: string, from: unknown, to: unknown }>} */
  const applied = []
  const next = copyApiPrompt(prompt)
  const useSchema = isObject(objectInfo)

  for (const [nodeId, fields] of Object.entries(overrides)) {
    if (!isObject(fields)) {
      errors.push({ nodeId, reason: 'override for a node must be an object of input names to scalar values' })
      continue
    }
    const node = next[nodeId]
    if (!isObject(node) || !isObject(node.inputs)) {
      errors.push({ nodeId, reason: 'node is not in the synced API prompt' })
      continue
    }
    for (const [field, value] of Object.entries(fields)) {
      if (!Object.prototype.hasOwnProperty.call(node.inputs, field)) {
        errors.push({ nodeId, field, reason: 'input does not exist on this node' })
        continue
      }
      const current = node.inputs[field]
      if (!isScalar(current)) {
        errors.push({ nodeId, field, reason: 'only existing scalar widget inputs can be overridden' })
        continue
      }
      if (!isScalar(value)) {
        errors.push({ nodeId, field, reason: 'override value must be a string, number, boolean, or null' })
        continue
      }
      if (useSchema) {
        const classType = typeof node.class_type === 'string' ? node.class_type : ''
        const spec = findObjectInfoInputSpec(objectInfo, classType, field)
        if (spec !== null) {
          const reason = overrideSchemaReason(value, describeObjectInfoInput(spec))
          if (reason !== null) {
            errors.push({ nodeId, field, reason })
            continue
          }
        }
      }
      applied.push({ nodeId, field, from: current, to: value })
      node.inputs[field] = value
    }
  }

  if (errors.length > 0) return { ok: false, errors }
  return { ok: true, prompt: next, applied, validation: useSchema ? 'schema' : 'scalar' }
}
