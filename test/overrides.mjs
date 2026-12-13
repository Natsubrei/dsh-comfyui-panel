/**
 * Temporary scalar overrides for comfyui_run, and how they meet seed control.
 */
import assert from 'node:assert/strict'
import { applyPromptOverrides, applySeedControls, copyApiPrompt, executionFromHistory, executionFromQueue } from '../execution.js'

{
  const prompt = {
    12: { class_type: 'KSampler', inputs: { seed: 1, steps: 20, cfg: 7, sampler_name: 'euler' } },
    6: { class_type: 'CLIPTextEncode', inputs: { text: 'a cat', clip: ['3', 0] } },
  }
  const ok = applyPromptOverrides(prompt, {
    12: { steps: 25, cfg: 5.5 },
    6: { text: 'A mountain landscape at sunrise' },
  })
  assert.equal(ok.ok, true)
  assert.equal(ok.prompt[12].inputs.steps, 25)
  assert.equal(ok.prompt[12].inputs.cfg, 5.5)
  assert.equal(ok.prompt[6].inputs.text, 'A mountain landscape at sunrise')
  assert.equal(prompt[12].inputs.steps, 20, 'the synced prompt must not be mutated')
  assert.equal(ok.prompt[6].inputs.clip[0], '3', 'linked inputs stay linked')
  assert.deepEqual(ok.applied.map(item => `${item.nodeId}.${item.field}`).sort(), ['12.cfg', '12.steps', '6.text'])
}

{
  const prompt = {
    1: { class_type: 'KSampler', inputs: { seed: 1, steps: 20 } },
    2: { class_type: 'CLIPTextEncode', inputs: { text: 'hi', clip: ['3', 0] } },
  }
  const missing = applyPromptOverrides(prompt, { 99: { steps: 1 } })
  assert.equal(missing.ok, false)
  assert.equal(missing.errors[0].nodeId, '99')

  const unknown = applyPromptOverrides(prompt, { 1: { denoise: 0.5 } })
  assert.equal(unknown.ok, false)
  assert.match(unknown.errors[0].reason, /does not exist/)

  const linked = applyPromptOverrides(prompt, { 2: { clip: 'x' } })
  assert.equal(linked.ok, false)
  assert.match(linked.errors[0].reason, /scalar/)

  const complex = applyPromptOverrides(prompt, { 1: { steps: { n: 1 } } })
  assert.equal(complex.ok, false)
  assert.match(complex.errors[0].reason, /string, number, boolean, or null/)

  const badShape = applyPromptOverrides(prompt, null)
  assert.equal(badShape.ok, false)

  const empty = applyPromptOverrides(prompt, {})
  assert.equal(empty.ok, true)
  assert.deepEqual(empty.applied, [])
  assert.deepEqual(empty.prompt[1].inputs, prompt[1].inputs)
}

{
  // Explicit seed override wins over randomize/increment and leaves the cursor alone.
  const workflow = {
    nodes: [
      { id: 7, type: 'KSampler', widgets_values: [42, 'randomize', 8] },
      { id: 8, type: 'RandomNoise', widgets_values: [5, 'increment'] },
    ],
  }
  const stored = {
    7: { class_type: 'KSampler', inputs: { seed: 42, steps: 8 } },
    8: { class_type: 'RandomNoise', inputs: { noise_seed: 5 } },
  }
  const overridden = applyPromptOverrides(stored, {
    7: { seed: 999 },
    8: { noise_seed: 100 },
  })
  assert.equal(overridden.ok, true)
  const skipSeedNodes = new Set(['7', '8'])
  const originalSeedFrom = new Map([['7', 42], ['8', 5]])
  const cursor = new Map()
  const first = applySeedControls(workflow, overridden.prompt, () => 0.5, cursor, { skipSeedNodes, originalSeedFrom })
  assert.equal(first.prompt[7].inputs.seed, 999, 'override beats randomize')
  assert.equal(first.prompt[8].inputs.noise_seed, 100, 'override beats increment')
  assert.equal(first.seeds[7].overridden, true)
  assert.equal(first.seeds[8].value, 100)
  assert.equal(cursor.has('7'), false, 'a temporary seed override does not write the cursor')
  assert.equal(cursor.has('8'), false, 'a temporary seed override does not write the cursor')

  // A later run without overrides continues from the canvas seed, not the override.
  const second = applySeedControls(workflow, stored, () => 0.5, cursor)
  assert.equal(second.seeds[8].value, 6)
}

{
  const prompt = { 1: { class_type: 'X', inputs: { n: 1 } } }
  const copy = copyApiPrompt(prompt)
  copy[1].inputs.n = 2
  assert.equal(prompt[1].inputs.n, 1)
}

{
  const overrides = [{ nodeId: '12', field: 'steps', from: 20, to: 25 }]
  const history = {
    'p-1': { prompt: [0, 'p-1', {}, { dsh_session_id: 's1', dsh_overrides: overrides, dsh_seeds: { 12: { field: 'seed', value: 9 } } }] },
  }
  assert.deepEqual(executionFromHistory(history, 'p-1')?.overrides, overrides)
  assert.equal(executionFromHistory(history, 'missing'), null)
  const queue = {
    queue_running: [],
    queue_pending: [[1, 'p-2', {}, { dsh_overrides: overrides }]],
  }
  assert.deepEqual(executionFromQueue(queue, 'p-2')?.overrides, overrides)
  assert.equal(executionFromQueue(queue, 'p-1'), null)
}

console.log('overrides test passed')

