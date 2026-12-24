/**
 * Output-image collection, inline attachment delivery and its text fallbacks.
 */
import assert from 'node:assert/strict'
import { collectOutputImages, outputImageMediaType } from '../../index.js'
import {
  OUTPUT_IMAGES, fakeAttachments, fakeLlm, host, mock, savedImages,
} from './fixtures.mjs'
import { exec, s1 } from './graph-sync.mjs'

export async function runOutputs() {
  // The output-image collector is pure: only `type: 'output'` entries count, the
  // order is ComfyUI's, and no run carries more than four images.
  mock.history.p1.outputs = { 7: { images: OUTPUT_IMAGES } }
  assert.deepEqual(
    collectOutputImages(mock.history.p1).map(image => image.filename),
    ['dsh-run_0001_.png', 'dsh-run_0002_.png', 'dsh-run_0004_.png', 'dsh-run_0005_.png'],
    'only output images count, capped at four in report order',
  )
  assert.deepEqual(
    collectOutputImages({ outputs: { 1: { images: [{ filename: 'preview.png', subfolder: '', type: 'temp' }] } } }),
    [],
  )
  assert.equal(outputImageMediaType('frame.PNG', 'application/octet-stream'), 'image/png')
  assert.equal(outputImageMediaType('frame', 'image/jpeg'), 'image/jpeg')
  assert.equal(outputImageMediaType('frame', 'image/gif'), undefined)

  // The fake attachment store decodes nothing, but it is the same save contract
  // the Host uses: bytes + declared media type in, a durable ref out. The fake
  // model route declares image input; `comfyui_run` must prove that before it
  // puts an image block in a result.
  host.services.set('attachments', fakeAttachments)
  host.services.set('llm', fakeLlm)

  const runTool = s1.tools.get('comfyui_run')
  // ComfyUI keeps the submitted prompt graph in history, including the whole
  // canvas workflow in extra_pnginfo. A wait=true result must summarize it
  // instead of handing that payload to the model.
  mock.history.p1.prompt = [0, 'p1', { 7: { class_type: 'KSampler', inputs: {} } }, {
    extra_pnginfo: {
      workflow: {
        nodes: [{ id: 1, type: 'KSampler', widgets_values: [1, 'fixed', 20] }],
        links: [],
        padding: 'x'.repeat(4096),
      },
    },
  }]
  let waited
  try {
    const waitedValue = await runTool.execute({ wait: true, timeoutMs: 3000 }, exec)
    waited = JSON.parse(waitedValue.text)
    assert.equal(waited.status, 'completed')
    assert.equal('history' in waited, false, 'the raw history entry is not returned')
    assert.equal('prompt' in waited, false, 'the submitted prompt graph is not returned')
    assert.equal(waitedValue.text.includes('extra_pnginfo'), false)
    assert.equal(waitedValue.text.includes('KSampler'), false)
    assert.ok(waitedValue.text.length < 3000, 'the result does not carry the workflow payload')
    assert.deepEqual(waited.images, ['dsh-run_0001_.png', 'dsh-run_0002_.png', 'dsh-run_0004_.png', 'dsh-run_0005_.png'])
    assert.equal(waited.attachments, 'inline')
    assert.equal('imageNote' in waited, false)
    assert.equal('skippedImages' in waited, false)
    assert.equal(waitedValue.images.length, 4)
    assert.deepEqual(
      waitedValue.images.map(value => value.attachment.attachmentId),
      ['att-1', 'att-2', 'att-3', 'att-4'],
    )
    assert.equal(waitedValue.images[0].attachment.mediaType, 'image/png')
    assert.deepEqual(savedImages.map(input => input.name), waited.images)
    assert.deepEqual(mock.viewRequests.at(-1), { filename: 'dsh-run_0005_.png', subfolder: '', type: 'output' })
    const rendered = runTool.output.render({ wait: true }, waitedValue)
    assert.equal(rendered.length, 5)
    assert.equal(rendered[0].type, 'text')
    assert.match(rendered[0].text, /"attachments": "inline"/)
    assert.deepEqual(
      rendered.slice(1).map(block => block.attachment.attachmentId),
      ['att-1', 'att-2', 'att-3', 'att-4'],
    )
  } finally {
    delete mock.history.p1.prompt
  }

  // No attachment service: the run result survives as text, names its images,
  // and says the images did not come inline.
  {
    const attachments = host.services.get('attachments')
    host.services.delete('attachments')
    try {
      const degradedValue = await runTool.execute({ wait: true, timeoutMs: 3000 }, exec)
      const degraded = JSON.parse(degradedValue.text)
      assert.equal(degraded.attachments, 'unavailable')
      assert.deepEqual(degraded.images, waited.images)
      assert.match(degraded.imageNote, /no attachment service is mounted/)
      assert.equal('images' in degradedValue, false)
    } finally {
      host.services.set('attachments', attachments)
    }
  }

  // A text-only model route is the same text fallback: attaching an image block
  // there would make the next model request fail instead of losing only the image.
  {
    fakeLlm.inputModalities = ['text']
    try {
      const refusedValue = await runTool.execute({ wait: true, timeoutMs: 3000 }, exec)
      const refused = JSON.parse(refusedValue.text)
      assert.equal(refused.attachments, 'unavailable')
      assert.match(refused.imageNote, /does not declare image input/)
      assert.equal('images' in refusedValue, false)
    } finally {
      fakeLlm.inputModalities = ['text', 'image']
    }
  }

  // One image the attachment store refuses is skipped with its reason; the
  // others still arrive.
  {
    mock.history.p1.outputs = {
      7: {
        images: [
          { filename: 'dsh-good_0001_.png', subfolder: '', type: 'output' },
          { filename: 'broken.png', subfolder: '', type: 'output' },
        ],
      },
    }
    try {
      const partialValue = await runTool.execute({ wait: true, timeoutMs: 3000 }, exec)
      const partial = JSON.parse(partialValue.text)
      assert.equal(partial.attachments, 'inline')
      assert.deepEqual(partial.images, ['dsh-good_0001_.png', 'broken.png'])
      assert.equal(partialValue.images.length, 1)
      assert.equal(partial.skippedImages.length, 1)
      assert.equal(partial.skippedImages[0].filename, 'broken.png')
      assert.match(partial.skippedImages[0].reason, /refused it/)
    } finally {
      mock.history.p1.outputs = { 7: { images: OUTPUT_IMAGES } }
    }
  }
}
