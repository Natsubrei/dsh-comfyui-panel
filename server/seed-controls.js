/**
 * Seed "control after generate" for a Host-queued run.
 *
 * This is pure prompt rewriting: the editor advances its own seed widgets after
 * queueing, but a run driven by `comfyui_run` never touches the editor, so the
 * Host applies the same control to a fresh prompt.
 */

/** @param {unknown} value */
function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

const SEED_CONTROLS = new Set(['fixed', 'randomize', 'increment', 'decrement'])

/**
 * Honour a node's "control after generate" when the Host queues the prompt.
 *
 * The control is a frontend behaviour: the editor rewrites the seed *after*
 * queueing, so the API prompt the panel hands us still carries one fixed seed.
 * Without this, a run driven by `comfyui_run` would quietly reproduce the last
 * image even though the workflow says "randomize".
 *
 * `increment` and `decrement` need one more thing the editor cannot give us:
 * after its own run the frontend advances the widget, so the next value is one
 * past the last seed *used*. The panel is canonical and keeps showing the old
 * number, so `cursor` remembers how far this session has walked past it; a seed
 * the user has edited since (the widget no longer matches what the walk started
 * from) becomes the new base.
 *
 * Returns a fresh prompt (the stored state is shared) plus the seeds used, so
 * the run result stays reproducible. A `cursor` is updated in place: pass a
 * copy when the run may still be rejected.
 *
 * @param {any} workflow
 * @param {any} prompt
 * @param {() => number} [random]
 * @param {Map<string, { from: number, used: number }> | null} [cursor]
 * @param {{ skipSeedNodes?: Set<string> } | null} [options]
 *   skipSeedNodes: node ids whose seed was set by a temporary override.
 */
export function applySeedControls(workflow, prompt, random = Math.random, cursor = null, options = null) {
  const skipSeedNodes = options?.skipSeedNodes instanceof Set ? options.skipSeedNodes : null
  const nodes = Array.isArray(workflow?.nodes) ? workflow.nodes : []
  const controlOf = new Map()
  for (const node of nodes) {
    if (!isObject(node) || !Array.isArray(node.widgets_values)) continue
    const control = node.widgets_values.find(value => typeof value === 'string' && SEED_CONTROLS.has(value))
    if (control !== undefined) controlOf.set(String(node.id), control)
  }
  if (controlOf.size === 0 && (skipSeedNodes === null || skipSeedNodes.size === 0)) return { prompt, seeds: {} }

  const next = {}
  const seeds = {}
  for (const [id, node] of Object.entries(isObject(prompt) ? prompt : {})) {
    if (!isObject(node) || !isObject(node.inputs)) {
      next[id] = node
      continue
    }
    // An explicit seed override wins over control-after-generate for this run.
    // It is temporary, so it must not move the seed cursor that later runs use.
    if (skipSeedNodes?.has(id)) {
      const field = ['noise_seed', 'seed'].find(name => Number.isInteger(node.inputs[name]))
      if (field !== undefined) {
        seeds[id] = { field, value: node.inputs[field], overridden: true }
      }
      next[id] = node
      continue
    }
    const control = controlOf.get(id)
    if (control === undefined || control === 'fixed') {
      next[id] = node
      continue
    }
    const field = ['noise_seed', 'seed'].find(name => Number.isInteger(node.inputs[name]))
    if (field === undefined) {
      next[id] = node
      continue
    }
    const current = node.inputs[field]
    let value
    if (control === 'randomize') value = Math.floor(random() * 2 ** 48)
    else {
      const previous = cursor?.get(id)
      const base = previous !== undefined && previous.from === current ? previous.used : current
      value = control === 'increment' ? base + 1 : Math.max(0, base - 1)
    }
    cursor?.set(id, { from: current, used: value })
    next[id] = { ...node, inputs: { ...node.inputs, [field]: value } }
    seeds[id] = { field, value }
  }
  return { prompt: next, seeds }
}
