/** Session-owned media metadata and video-frame tools, with no ComfyUI or ffmpeg process. */
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { listRunOutputs } from '../../server/outputs.js'
import { mediaTool } from '../../server/media-tools.js'

export async function runMediaTool() {
const run = {
  outputs: {
    7: {
      images: [{ filename: 'clip.mp4', subfolder: 'demo', type: 'output' }],
      audio: [{ filename: 'voice.wav', subfolder: '', type: 'output' }],
    },
  },
}
const outputs = listRunOutputs(run)
const video = outputs.find(item => item.kind === 'video')
const audio = outputs.find(item => item.kind === 'audio')
assert.ok(video && audio)

const downloads = []
const probes = []
const frameCalls = []
const saves = []
let attachResult
let saveAttempts = 0
const services = {
  attachments: {
    async saveImage(input) {
      saveAttempts += 1
      if (attachResult === 'throw' && saveAttempts === 2) throw new Error('store refused')
      saves.push(input)
      return { attachmentId: `att-${saves.length}`, mediaType: input.mediaType }
    },
  },
  get(name) {
    return name === 'attachments' ? this.attachments : undefined
  },
}
let refusal = null
const tool = mediaTool('s1', {
  ownedRun: async (sessionId, promptId) => sessionId === 's1' && promptId === 'own' ? run : null,
  async downloadOutput(item) {
    downloads.push(item)
    return { bytes: new Uint8Array([1, 2, 3]), mediaType: 'video/mp4' }
  },
  ctx: services,
  imageRouteRefusal: async () => refusal,
  async probe(bytes, filename) {
    probes.push({ bytes, filename })
    return {
      kind: 'video', mediaType: 'video/mp4', size: bytes.byteLength, duration: 2,
      width: 640, height: 360, hasVideo: true, hasAudio: false,
    }
  },
  async frames(_bytes, _filename, options) {
    frameCalls.push(options)
    return {
      metadata: { kind: 'video', mediaType: 'video/mp4', size: 3, duration: 2, hasVideo: true, hasAudio: false },
      frames: Array.from({ length: options.count ?? options.times.length }, (_, index) => ({
        time: index + 0.5, mediaType: 'image/jpeg', bytes: new Uint8Array([255, 216, 255, index]),
      })),
    }
  },
})

const inspected = JSON.parse((await tool.execute({ action: 'inspect', promptId: 'own', outputId: video.id }, {})).text)
assert.equal(inspected.filename, 'clip.mp4')
assert.equal(inspected.outputId, video.id)
assert.equal(inspected.width, 640)
assert.equal(inspected.kind, 'video')
assert.deepEqual(probes.map(entry => entry.filename), ['clip.mp4'])
assert.equal('images' in inspected, false)

await assert.rejects(
  tool.execute({ action: 'inspect', promptId: 'foreign', outputId: video.id }, {}),
  /does not belong to this session/,
)
await assert.rejects(
  tool.execute({ action: 'inspect', promptId: 'own', outputId: 'unknown' }, {}),
  /No output with ID unknown belongs to this run/,
)
await assert.rejects(
  tool.execute({ action: 'frames', promptId: 'own', outputId: audio.id }, {}),
  /only available for video outputs/,
)
assert.equal(downloads.some(item => item === audio), false, 'non-video outputs do not reach frame extraction')

const extracted = await tool.execute({ action: 'frames', promptId: 'own', outputId: video.id }, {})
const frameReport = JSON.parse(extracted.text)
assert.deepEqual(frameCalls.at(-1), { count: 4 })
assert.equal(frameReport.attached, 4)
assert.equal(frameReport.frames.length, 4)
assert.deepEqual(extracted.images.map(item => item.attachment.attachmentId), ['att-1', 'att-2', 'att-3', 'att-4'])
assert.deepEqual(saves.map(input => input.mediaType), Array(4).fill('image/jpeg'))
assert.deepEqual(saves.map(input => input.name), ['frame-1.jpg', 'frame-2.jpg', 'frame-3.jpg', 'frame-4.jpg'])
assert.equal(tool.output.render({}, extracted).length, 5)
assert.equal(JSON.stringify(frameReport).includes('bytes'), false, 'raw frame bytes stay in the attachment service')

const byTime = JSON.parse((await tool.execute({
  action: 'frames', promptId: 'own', outputId: video.id, times: [0.25, 1.5],
}, {})).text)
assert.deepEqual(frameCalls.at(-1), { times: [0.25, 1.5] })
assert.deepEqual(byTime.frames.map(frame => frame.time), [0.5, 1.5])

refusal = 'model does not declare image input'
saves.length = 0
const frameCallsBeforeRefusal = frameCalls.length
const downloadsBeforeRefusal = downloads.length
const refused = await tool.execute({ action: 'frames', promptId: 'own', outputId: video.id }, {})
const refusedReport = JSON.parse(refused.text)
assert.equal(refusedReport.framesNote, refusal)
assert.equal(refusedReport.attached, 0)
assert.deepEqual(refusedReport.frames, [])
assert.equal(saves.length, 0)
assert.equal(frameCalls.length, frameCallsBeforeRefusal, 'route refusal avoids decoding frames')
assert.equal(downloads.length, downloadsBeforeRefusal, 'route refusal avoids downloading the video')
assert.equal('images' in refused, false)

refusal = null
attachResult = 'throw'
saves.length = 0
saveAttempts = 0
const partial = await tool.execute({ action: 'frames', promptId: 'own', outputId: video.id }, {})
const partialReport = JSON.parse(partial.text)
assert.equal(partialReport.attached, 3)
assert.deepEqual(partialReport.skippedFrames, [{ index: 1, reason: 'store refused' }])
assert.equal(partial.images.length, 3)
attachResult = undefined

const noService = mediaTool('s1', {
  ownedRun: async () => run,
  downloadOutput: async () => { throw new Error('must not download without an attachment service') },
  ctx: { get: () => undefined },
  imageRouteRefusal: async () => { throw new Error('must not resolve route without an attachment service') },
  probe: async () => ({ kind: 'video', mediaType: 'video/mp4', size: 1, hasVideo: true, hasAudio: false }),
  frames: async () => { throw new Error('must not extract frames without an attachment service') },
})
const noServiceValue = await noService.execute({ action: 'frames', promptId: 'own', outputId: video.id }, {})
const noServiceReport = JSON.parse(noServiceValue.text)
assert.equal(noServiceReport.attached, 0)
assert.deepEqual(noServiceReport.frames, [])
assert.match(noServiceReport.framesNote, /no attachment service/)
assert.match(noServiceReport.framesNote, /no frames were extracted/)
assert.equal('images' in noServiceValue, false)

const broken = mediaTool('s1', {
  ownedRun: async () => run,
  downloadOutput: async () => ({ reason: 'HTTP 404' }),
  ctx: services,
  imageRouteRefusal: async () => null,
})
await assert.rejects(
  broken.execute({ action: 'inspect', promptId: 'own', outputId: video.id }, {}),
  /Could not read clip\.mp4: HTTP 404/,
)
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await runMediaTool()
  console.log('media tool: ok')
}
