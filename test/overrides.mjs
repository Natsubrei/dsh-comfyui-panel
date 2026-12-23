/**
 * Temporary scalar overrides for comfyui_run, and how they meet seed control.
 * Schema checks use an optional `/object_info` map.
 */
import assert from 'node:assert/strict'
import {
  applyPromptOverrides,
  applySeedControls,
  copyApiPrompt,
  describeObjectInfoInput,
  executionFromHistory,
  executionFromQueue,
  findObjectInfoInputSpec,
  overrideSchemaReason,
} from '../server/execution.js'

const OBJECT_INFO = {
  KSampler: {
    input: {
      required: {
        seed: ['INT', { min: 0, max: 0xffff_ffff }],
        steps: ['INT', { min: 1, max: 10000 }],
        cfg: ['FLOAT', { min: 0, max: 100 }],
        sampler_name: [['euler', 'heun', 'dpmpp_2m'], {}],
        denoise: ['FLOAT', { min: 0, max: 1 }],
      },
    },
  },
  EmptyImage: {
    input: {
      required: {
        width: ['INT', { min: 1, max: 16384 }],
        height: ['INT', { min: 1, max: 16384 }],
        batch_size: ['INT', { min: 1, max: 4096 }],
        color: ['INT', { min: 0, max: 16777215 }],
      },
    },
  },
  CheckpointLoaderSimple: {
    input: {
      required: {
        ckpt_name: [['model.safetensors', 'other.safetensors'], {}],
      },
    },
  },
  CLIPTextEncode: {
    input: {
      required: {
        text: ['STRING', { multiline: true }],
        clip: ['CLIP', {}],
      },
    },
  },
  DynamicLoader: {
    input: {
      required: {
        // Empty combo: incomplete definition — scalar string must still pass.
        name: [[], {}],
      },
    },
  },
}

{
  const prompt = {
    12: { class_type: 'KSampler', inputs: { seed: 1, steps: 20, cfg: 7, sampler_name: 'euler' } },
    6: { class_type: 'CLIPTextEncode', inputs: { text: 'a cat', clip: ['3', 0] } },
  }
  const ok = applyPromptOverrides(prompt, {
    12: { steps: 25, cfg: 5.5 },
    6: { text: 'A mountain landscape at sunrise' },
  }, OBJECT_INFO)
  assert.equal(ok.ok, true)
  assert.equal(ok.validation, 'schema')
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
  const missing = applyPromptOverrides(prompt, { 99: { steps: 1 } }, OBJECT_INFO)
  assert.equal(missing.ok, false)
  assert.equal(missing.errors[0].nodeId, '99')

  const unknown = applyPromptOverrides(prompt, { 1: { denoise: 0.5 } }, OBJECT_INFO)
  assert.equal(unknown.ok, false)
  assert.match(unknown.errors[0].reason, /does not exist/)

  const linked = applyPromptOverrides(prompt, { 2: { clip: 'x' } }, OBJECT_INFO)
  assert.equal(linked.ok, false)
  assert.match(linked.errors[0].reason, /scalar/)

  const complex = applyPromptOverrides(prompt, { 1: { steps: { n: 1 } } }, OBJECT_INFO)
  assert.equal(complex.ok, false)
  assert.match(complex.errors[0].reason, /string, number, boolean, or null/)

  const badShape = applyPromptOverrides(prompt, null)
  assert.equal(badShape.ok, false)

  const empty = applyPromptOverrides(prompt, {}, OBJECT_INFO)
  assert.equal(empty.ok, true)
  assert.deepEqual(empty.applied, [])
  assert.deepEqual(empty.prompt[1].inputs, prompt[1].inputs)
}

{
  // Schema rejects string-as-number, out-of-range, non-integer seed, bad enums.
  const prompt = {
    12: { class_type: 'KSampler', inputs: { seed: 1, steps: 20, cfg: 7, sampler_name: 'euler' } },
    5: { class_type: 'EmptyImage', inputs: { width: 512, height: 512, batch_size: 1, color: 0 } },
    4: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'model.safetensors' } },
  }
  const stepsStr = applyPromptOverrides(prompt, { 12: { steps: 'abc' } }, OBJECT_INFO)
  assert.equal(stepsStr.ok, false)
  assert.equal(stepsStr.errors[0].field, 'steps')
  assert.match(stepsStr.errors[0].reason, /integer/)

  const cfgLow = applyPromptOverrides(prompt, { 12: { cfg: -100 } }, OBJECT_INFO)
  assert.equal(cfgLow.ok, false)
  assert.equal(cfgLow.errors[0].field, 'cfg')
  assert.match(cfgLow.errors[0].reason, />= 0/)

  const seedFloat = applyPromptOverrides(prompt, { 12: { seed: 1.5 } }, OBJECT_INFO)
  assert.equal(seedFloat.ok, false)
  assert.equal(seedFloat.errors[0].field, 'seed')
  assert.match(seedFloat.errors[0].reason, /integer/)

  const widthNeg = applyPromptOverrides(prompt, { 5: { width: -512 } }, OBJECT_INFO)
  assert.equal(widthNeg.ok, false)
  assert.equal(widthNeg.errors[0].field, 'width')
  assert.match(widthNeg.errors[0].reason, />= 1/)

  const badSampler = applyPromptOverrides(prompt, { 12: { sampler_name: 'not_a_sampler' } }, OBJECT_INFO)
  assert.equal(badSampler.ok, false)
  assert.equal(badSampler.errors[0].field, 'sampler_name')
  assert.match(badSampler.errors[0].reason, /one of/)

  const badCkpt = applyPromptOverrides(prompt, { 4: { ckpt_name: 'missing.safetensors' } }, OBJECT_INFO)
  assert.equal(badCkpt.ok, false)
  assert.equal(badCkpt.errors[0].field, 'ckpt_name')
  assert.match(badCkpt.errors[0].reason, /one of/)

  const legal = applyPromptOverrides(prompt, {
    12: { steps: 30, cfg: 4.5, sampler_name: 'heun', seed: 42 },
    5: { width: 768 },
    4: { ckpt_name: 'other.safetensors' },
  }, OBJECT_INFO)
  assert.equal(legal.ok, true)
  assert.equal(legal.prompt[12].inputs.steps, 30)
  assert.equal(legal.prompt[12].inputs.sampler_name, 'heun')
  assert.equal(legal.prompt[4].inputs.ckpt_name, 'other.safetensors')
}

{
  // Without objectInfo, keep scalar-only behaviour (string steps still accepted).
  const prompt = {
    12: { class_type: 'KSampler', inputs: { seed: 1, steps: 20, cfg: 7 } },
  }
  const loose = applyPromptOverrides(prompt, { 12: { steps: 'abc', cfg: -100, seed: 1.5 } })
  assert.equal(loose.ok, true)
  assert.equal(loose.validation, 'scalar')
  assert.equal(loose.prompt[12].inputs.steps, 'abc')
  assert.equal(loose.prompt[12].inputs.cfg, -100)
  assert.equal(loose.prompt[12].inputs.seed, 1.5)
}

{
  // Class absent from objectInfo: scalar checks only for that node.
  const prompt = {
    9: { class_type: 'CustomMystery', inputs: { strength: 0.5 } },
  }
  const ok = applyPromptOverrides(prompt, { 9: { strength: -999 } }, OBJECT_INFO)
  assert.equal(ok.ok, true)
  assert.equal(ok.prompt[9].inputs.strength, -999)
}

{
  // Empty combo choices are incomplete — do not reject a scalar string.
  const prompt = {
    1: { class_type: 'DynamicLoader', inputs: { name: 'anything.safetensors' } },
  }
  const ok = applyPromptOverrides(prompt, { 1: { name: 'still-unknown.bin' } }, OBJECT_INFO)
  assert.equal(ok.ok, true)
  assert.equal(ok.prompt[1].inputs.name, 'still-unknown.bin')
}

{
  assert.deepEqual(describeObjectInfoInput(['INT', { min: 1, max: 10 }]), { kind: 'int', min: 1, max: 10 })
  assert.equal(describeObjectInfoInput(['MODEL', {}]).kind, 'link')
  assert.equal(overrideSchemaReason(3, { kind: 'int', min: 1, max: 10 }), null)
  assert.match(overrideSchemaReason(0, { kind: 'int', min: 1, max: 10 }) ?? '', />= 1/)
  assert.equal(findObjectInfoInputSpec(OBJECT_INFO, 'KSampler', 'steps')?.[0], 'INT')
  assert.equal(findObjectInfoInputSpec(OBJECT_INFO, 'KSampler', 'missing'), null)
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
  }, OBJECT_INFO)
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
