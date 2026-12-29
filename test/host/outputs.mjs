/**
 * Output-image collection, inline attachment delivery and its text fallbacks.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { collectOutputImages, outputImageMediaType } from '../../index.js'
import { createExecution } from '../../server/execution.js'
import {
  MAX_OUTPUT_AUDIO_BYTES, MAX_OUTPUT_IMAGE_BYTES, MAX_OUTPUT_VIDEO_BYTES,
} from '../../server/execution-outputs.js'
import {
  OUTPUT_IMAGES, PNG_BYTES, fakeAttachments, fakeLlm, host, mock, savedImages,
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

  // Pure video/audio runs keep images empty, list the media, and say the
  // attachment service has nothing to attach instead of calling it unavailable.
  {
    const savedBefore = savedImages.length
    mock.history.p1.outputs = {
      7: {
        videos: [{ filename: 'clip_0001.mp4', subfolder: '', type: 'output' }],
        audios: [{ filename: 'voice_0001.mp3', subfolder: '', type: 'output' }],
      },
    }
    const value = await runTool.execute({ wait: true, timeoutMs: 3000 }, exec)
    const reply = JSON.parse(value.text)
    assert.deepEqual(reply.images, [])
    assert.deepEqual(reply.media.map(({ id, ...item }) => item), [
      { filename: 'clip_0001.mp4', kind: 'video', mediaType: 'video/mp4', subfolder: '' },
      { filename: 'voice_0001.mp3', kind: 'audio', mediaType: 'audio/mpeg', subfolder: '' },
    ])
    assert.ok(reply.media.every(item => typeof item.id === 'string' && item.id.length > 0))
    assert.equal(reply.attachments, 'none')
    assert.match(reply.mediaNote, /plugin web page/u)
    assert.match(reply.mediaNote, /comfyui_outputs mode=save/u)
    assert.equal('imageNote' in reply, false)
    assert.equal('skippedImages' in reply, false)
    assert.equal('images' in value, false)
    assert.equal(savedImages.length, savedBefore)
  }

  // A video output node listed before four image outputs must not consume an
  // image slot: the wait result still attaches all four images, as it did before
  // audio and video outputs were collected into the unified media report.
  {
    const imageFiles = ['frame_0001.png', 'frame_0002.png', 'frame_0003.png', 'frame_0004.png']
    mock.history.p1.outputs = {
      7: { videos: [{ filename: 'clip_0001.mp4', subfolder: '', type: 'output' }] },
      8: { images: imageFiles.map(filename => ({ filename, subfolder: '', type: 'output' })) },
    }
    const savedBefore = savedImages.length
    try {
      const value = await runTool.execute({ wait: true, timeoutMs: 3000 }, exec)
      const reply = JSON.parse(value.text)
      assert.deepEqual(reply.images, imageFiles)
      assert.equal(value.images.length, 4)
      assert.deepEqual(savedImages.slice(savedBefore).map(input => input.name), imageFiles)
      assert.equal(reply.attachments, 'inline')
      assert.deepEqual(reply.media.map(item => item.filename), ['clip_0001.mp4', ...imageFiles.slice(0, 3)])
      assert.match(reply.mediaNote, /1 video or audio output/u)
      assert.equal('imageNote' in reply, false)
      assert.equal('skippedImages' in reply, false)
    } finally {
      mock.history.p1.outputs = { 7: { images: OUTPUT_IMAGES } }
    }
  }

  const mixedOutputs = {
    7: {
      images: [
        { filename: 'frame_0001.png', subfolder: '', type: 'output' },
        { filename: 'frame_0002.png', subfolder: 'batch', type: 'output' },
        { filename: 'preview_0001.png', subfolder: '', type: 'temp' },
      ],
      videos: [{ filename: 'clip_0001.mp4', subfolder: '', type: 'output' }],
      audios: [{ filename: 'voice_0001.mp3', subfolder: '', type: 'output' }],
    },
  }
  const workspace = mkdtempSync(join(tmpdir(), 'dsh-comfyui-media-test-'))
  try {
    const run = /** @type {{ promptId: string, status: string, outputs: Record<string, any> }} */ ({
      promptId: 'media',
      status: 'completed',
      outputs: mixedOutputs,
    })
    const views = []
    const mediaTool = createExecution({
      store: { runOwner: () => 'media-session', saveRunOwner: () => true, runCancelled: () => false },
      tracker: { watch() {}, snapshot: () => run, refresh: () => run },
      sessionStore: { mergeRun() {}, runFor: () => run, executionFor: () => null },
      fetchJson: async () => ({ ok: true, data: {} }),
      fetchBytes: async (path, _signal, cap) => {
        const query = new URL(path, 'http://media').searchParams
        views.push({ filename: query.get('filename'), subfolder: query.get('subfolder'), type: query.get('type'), cap })
        return { ok: true, status: 200, bytes: PNG_BYTES, mediaType: 'image/png' }
      },
      sessionDirectory: () => workspace,
      ctx: { get: name => name === 'attachments' ? fakeAttachments : name === 'llm' ? fakeLlm : undefined },
    }).outputsTool('media-session')

    const metadata = JSON.parse((await mediaTool.execute({ promptId: 'media', mode: 'metadata' }, exec)).text)
    assert.deepEqual(metadata.items.map(item => [item.filename, item.kind, item.mediaType]), [
      ['frame_0001.png', 'image', 'image/png'],
      ['frame_0002.png', 'image', 'image/png'],
      ['clip_0001.mp4', 'video', 'video/mp4'],
      ['voice_0001.mp3', 'audio', 'audio/mpeg'],
    ])
    assert.equal(metadata.total, 4)

    // Default attach keeps old image behavior: only static PNG/JPEG/WebP images
    // reach the attachment service, never video or audio.
    const savedBefore = savedImages.length
    const value = await mediaTool.execute({ promptId: 'media' }, exec)
    const attached = JSON.parse(value.text)
    assert.equal(attached.attached, 2)
    assert.deepEqual(savedImages.slice(savedBefore).map(input => input.name), ['frame_0001.png', 'frame_0002.png'])
    assert.deepEqual(value.images.map(image => image.attachment.mediaType), ['image/png', 'image/png'])
    assert.deepEqual(attached.skippedImages, [])
    assert.deepEqual(views.map(request => request.filename), ['frame_0001.png', 'frame_0002.png'])
    assert.ok(views.every(request => request.cap === MAX_OUTPUT_IMAGE_BYTES))

    // Explicit attach of video or audio is refused instead of silently skipped.
    const videoId = metadata.items.find(item => item.kind === 'video').id
    const viewsBeforeReject = views.length
    await assert.rejects(
      mediaTool.execute({ promptId: 'media', mode: 'attach', outputIds: [videoId] }, exec),
      /Attach supports PNG, JPEG, and WebP/u,
    )
    assert.equal(views.length, viewsBeforeReject)

    // Default save picks the first four output media of any kind and writes each
    // real file into a fresh directory inside the session workspace.
    const savedReply = JSON.parse((await mediaTool.execute({ promptId: 'media', mode: 'save' }, exec)).text)
    assert.deepEqual(
      savedReply.saved.map(file => [file.filename, file.kind, file.mediaType]),
      [
        ['frame_0001.png', 'image', 'image/png'],
        ['frame_0002.png', 'image', 'image/png'],
        ['clip_0001.mp4', 'video', 'video/mp4'],
        ['voice_0001.mp3', 'audio', 'audio/mpeg'],
      ],
    )
    for (const file of savedReply.saved) {
      assert.ok(file.path.startsWith(join(workspace, 'comfyui-')))
      assert.equal(file.bytes, PNG_BYTES.length)
      assert.deepEqual(readFileSync(file.path), PNG_BYTES)
    }
    assert.ok(savedReply.saved.some(file => file.filename === 'clip_0001.mp4' && file.path.endsWith('.mp4')))
    assert.deepEqual(savedReply.skippedImages, [])
    assert.deepEqual(savedReply.skippedOutputs, [])

    // Explicit outputIds can save any supported media, including video and audio.
    const explicitIds = metadata.items.filter(item => item.kind !== 'image').map(item => item.id)
    const explicitReply = JSON.parse((await mediaTool.execute({
      promptId: 'media', mode: 'save', outputIds: explicitIds,
    }, exec)).text)
    assert.deepEqual(
      explicitReply.saved.map(file => [file.filename, file.kind, file.mediaType]),
      [
        ['clip_0001.mp4', 'video', 'video/mp4'],
        ['voice_0001.mp3', 'audio', 'audio/mpeg'],
      ],
    )

    // An mp4-only run saved without outputIds writes the video for real.
    run.outputs = {
      7: { videos: [{ filename: 'clip_only_0001.mp4', subfolder: '', type: 'output' }] },
    }
    const mp4Reply = JSON.parse((await mediaTool.execute({ promptId: 'media', mode: 'save' }, exec)).text)
    assert.equal(mp4Reply.saved.length, 1)
    assert.equal(mp4Reply.saved[0].filename, 'clip_only_0001.mp4')
    assert.equal(mp4Reply.saved[0].kind, 'video')
    assert.equal(mp4Reply.saved[0].mediaType, 'video/mp4')
    assert.ok(mp4Reply.saved[0].path.endsWith('.mp4'))
    assert.deepEqual(readFileSync(mp4Reply.saved[0].path), PNG_BYTES)
    assert.deepEqual(mp4Reply.skippedOutputs, [])
  } finally {
    rmSync(workspace, { recursive: true, force: true })
  }

  // Byte caps follow the actual media kind; a failed download is reported as
  // skipped and never claimed as saved. Traversal-style names stay a basename.
  {
    const capWorkspace = mkdtempSync(join(tmpdir(), 'dsh-comfyui-media-cap-test-'))
    try {
      const caps = []
      const run = {
        status: 'completed',
        promptId: 'cap',
        outputs: {
          1: {
            images: [{ filename: 'pic.png', subfolder: '', type: 'output' }],
            videos: [{ filename: 'clip.mp4', subfolder: '', type: 'output' }],
            audios: [{ filename: 'voice_big.mp3', subfolder: '', type: 'output' }],
          },
        },
      }
      const api = createExecution({
        store: { runOwner: () => 'cap-session', saveRunOwner: () => true, runCancelled: () => false },
        tracker: { watch() {}, snapshot: () => run, refresh: () => run },
        sessionStore: { mergeRun() {}, runFor: () => run, executionFor: () => null },
        fetchJson: async () => ({ ok: true, data: {} }),
        fetchBytes: async (path, _signal, cap) => {
          const filename = new URL(path, 'http://cap').searchParams.get('filename')
          caps.push({ filename, cap })
          if (filename === 'voice_big.mp3') return { ok: false, status: 200, error: 'the file is larger than the 50 MB cap' }
          return {
            ok: true,
            status: 200,
            bytes: new Uint8Array([1, 2, 3]),
            mediaType: filename.endsWith('.png') ? 'image/png' : 'application/octet-stream',
          }
        },
        sessionDirectory: () => capWorkspace,
        ctx: { get: () => undefined },
      })
      const tool = api.outputsTool('cap-session')
      const reply = JSON.parse((await tool.execute({ promptId: 'cap', mode: 'save' }, {})).text)
      assert.equal(MAX_OUTPUT_IMAGE_BYTES, 20 * 1024 * 1024)
      assert.equal(MAX_OUTPUT_VIDEO_BYTES, 100 * 1024 * 1024)
      assert.equal(MAX_OUTPUT_AUDIO_BYTES, 50 * 1024 * 1024)
      assert.deepEqual(caps, [
        { filename: 'pic.png', cap: MAX_OUTPUT_IMAGE_BYTES },
        { filename: 'clip.mp4', cap: MAX_OUTPUT_VIDEO_BYTES },
        { filename: 'voice_big.mp3', cap: MAX_OUTPUT_AUDIO_BYTES },
      ])
      assert.deepEqual(reply.saved.map(file => [file.filename, file.kind, file.mediaType]), [
        ['pic.png', 'image', 'image/png'],
        ['clip.mp4', 'video', 'video/mp4'],
      ])
      assert.deepEqual(reply.skippedOutputs, [
        { filename: 'voice_big.mp3', reason: 'the file is larger than the 50 MB cap' },
      ])
      assert.deepEqual(reply.skippedImages, reply.skippedOutputs)
      for (const file of reply.saved) {
        assert.ok(file.path.startsWith(join(capWorkspace, 'comfyui-')))
        assert.deepEqual(readFileSync(file.path), Buffer.from([1, 2, 3]))
      }
      assert.equal(readdirSync(capWorkspace).length, 1)

      const unsafeRun = {
        status: 'completed',
        promptId: 'unsafe',
        outputs: { 1: { images: [{ filename: '../../escape evil.png', subfolder: '', type: 'output' }] } },
      }
      const unsafeApi = createExecution({
        store: { runOwner: () => 'unsafe-session', saveRunOwner: () => true, runCancelled: () => false },
        tracker: { watch() {}, snapshot: () => unsafeRun, refresh: () => unsafeRun },
        sessionStore: { mergeRun() {}, runFor: () => unsafeRun, executionFor: () => null },
        fetchJson: async () => ({ ok: true, data: {} }),
        fetchBytes: async () => ({ ok: true, status: 200, bytes: new Uint8Array([4, 5]), mediaType: 'image/png' }),
        sessionDirectory: () => capWorkspace,
        ctx: { get: () => undefined },
      })
      const unsafeReply = JSON.parse((await unsafeApi.outputsTool('unsafe-session').execute({
        promptId: 'unsafe', mode: 'save',
      }, {})).text)
      assert.equal(unsafeReply.saved.length, 1)
      assert.ok(unsafeReply.saved[0].path.startsWith(join(capWorkspace, 'comfyui-')))
      assert.equal(unsafeReply.saved[0].path.includes('..'), false)
      assert.ok(unsafeReply.saved[0].path.endsWith('escape_evil.png'))
      assert.deepEqual(readFileSync(unsafeReply.saved[0].path), Buffer.from([4, 5]))
    } finally {
      rmSync(capWorkspace, { recursive: true, force: true })
    }
  }

  mock.history.p1.outputs = { 7: { images: OUTPUT_IMAGES } }
}
