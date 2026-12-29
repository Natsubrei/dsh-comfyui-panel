import assert from 'node:assert/strict'
import { mock } from 'node:test'
import { pollOutputs } from '../client/output-poll.js'
import { createExecution } from '../server/execution.js'
import { isOutputImage, listRunOutputs, outputMediaKind, outputMediaType } from '../server/outputs.js'
import { collectOutputImages, collectOutputMedia, historyReport, outputPage } from '../server/execution-outputs.js'

const savedImage = { filename: 'frame.PNG', subfolder: 'demo', type: 'output' }
// SaveVideo returns images and animated, including metadata on current ComfyUI.
const savedVideo = {
  filename: 'clip_00001_.mp4', subfolder: 'demo', type: 'output',
  metadata: { kind: 'video', width: 64, height: 64, duration: 1, fps: 4, frame_count: 4 },
}
// VHS reports the actual file under gifs. format can be an encoder preset.
const vhsPreview = {
  filename: 'motion_00001.webm', subfolder: '', type: 'temp',
  format: 'video/webm', frame_rate: 8, workflow: 'motion_00001.png', fullpath: '/tmp/motion_00001.webm',
}
const history = {
  outputs: {
    1: { images: [savedImage, { ...savedImage, type: 'temp' }, { ...savedImage, subfolder: 'other' }] },
    3: { images: [savedVideo], animated: [true] },
    4: { gifs: [
      vhsPreview,
      { ...savedVideo, format: 'video/h264-mp4' },
      { filename: 'animated.gif', subfolder: '', type: 'output', format: 'image/gif' },
    ] },
    5: { videos: [{ filename: 'wide.mkv', type: 'output' }] },
    6: { images: [
      savedImage,
      null,
      { filename: '', type: 'output' },
      { filename: 'no-type.png' },
      { filename: 'input.png', type: 'input' },
      { filename: 'tensor.safetensors', type: 'output' },
      { filename: 'fake.svg', type: 'output', format: 'image/png' },
    ], audio: [{ filename: 'audio.mp4', type: 'output' }] },
    7: { images: savedImage },
    8: null,
    9: {
      audios: [{ filename: 'voice_00001_.mp3', subfolder: '', type: 'output' }],
      audio_files: [{ filename: 'song_00001_.wav', subfolder: 'audio', type: 'temp' }],
    },
  },
}

const items = listRunOutputs(history)
const ids = items.map(item => item.id)
assert.ok(ids.every(id => typeof id === 'string' && id.length > 0))
assert.equal(new Set(ids).size, items.length)
assert.deepEqual(items.map(({ id, ...item }) => item), [
  { filename: 'frame.PNG', subfolder: 'demo', type: 'output', kind: 'image', mediaType: 'image/png' },
  { filename: 'frame.PNG', subfolder: 'demo', type: 'temp', kind: 'image', mediaType: 'image/png' },
  { filename: 'frame.PNG', subfolder: 'other', type: 'output', kind: 'image', mediaType: 'image/png' },
  { filename: 'clip_00001_.mp4', subfolder: 'demo', type: 'output', kind: 'video', mediaType: 'video/mp4' },
  { filename: 'motion_00001.webm', subfolder: '', type: 'temp', kind: 'video', mediaType: 'video/webm' },
  { filename: 'animated.gif', subfolder: '', type: 'output', kind: 'image', mediaType: 'image/gif' },
  { filename: 'wide.mkv', subfolder: '', type: 'output', kind: 'video', mediaType: 'video/x-matroska' },
  { filename: 'audio.mp4', subfolder: '', type: 'output', kind: 'video', mediaType: 'video/mp4' },
  { filename: 'voice_00001_.mp3', subfolder: '', type: 'output', kind: 'audio', mediaType: 'audio/mpeg' },
  { filename: 'song_00001_.wav', subfolder: 'audio', type: 'temp', kind: 'audio', mediaType: 'audio/wav' },
])
assert.deepEqual(listRunOutputs(structuredClone(history)), items)
assert.deepEqual(listRunOutputs({ outputs: { 9: { videos: [savedVideo] } } }), [items[3]])
for (const empty of [null, undefined, {}, { outputs: null }, { outputs: [] }, { outputs: 12 }]) {
  assert.deepEqual(listRunOutputs(empty), [])
}

// Media helpers keep old image-type behavior while recognizing audio and video.
assert.equal(outputMediaType('frame.PNG'), 'image/png')
assert.equal(outputMediaType('clip.mp4'), 'video/mp4')
assert.equal(outputMediaType('voice.mp3'), 'audio/mpeg')
assert.equal(outputMediaType('notes.txt'), undefined)
assert.equal(outputMediaKind('voice.flac'), 'audio')
assert.equal(isOutputImage('frame.webp'), true)
assert.equal(isOutputImage('clip.mp4'), false)

// Output collection is capped at four across every media kind; images stay image-only.
const mixedHistory = {
  outputs: {
    1: { images: [savedImage] },
    2: { images: [{ filename: 'clip.mp4', subfolder: '', type: 'output' }] },
    3: { audios: [{ filename: 'voice.mp3', subfolder: '', type: 'output' }] },
    4: { images: [{ filename: 'last.png', subfolder: '', type: 'output' }] },
  },
}
assert.deepEqual(collectOutputMedia(mixedHistory).map(item => item.filename), ['frame.PNG', 'clip.mp4', 'voice.mp3', 'last.png'])
assert.deepEqual(collectOutputImages(mixedHistory), [
  { filename: 'frame.PNG', subfolder: 'demo' },
  { filename: 'last.png', subfolder: '' },
])
const mixedReport = historyReport(mixedHistory)
assert.deepEqual(mixedReport.images, ['frame.PNG', 'last.png'])
assert.deepEqual(mixedReport.media, [
  { filename: 'frame.PNG', kind: 'image', mediaType: 'image/png', subfolder: 'demo' },
  { filename: 'clip.mp4', kind: 'video', mediaType: 'video/mp4', subfolder: '' },
  { filename: 'voice.mp3', kind: 'audio', mediaType: 'audio/mpeg', subfolder: '' },
  { filename: 'last.png', kind: 'image', mediaType: 'image/png', subfolder: '' },
])
const mixedPage = outputPage(mixedHistory, 0)
assert.equal(mixedPage.total, 4)
assert.deepEqual(mixedPage.items.map(item => item.kind), ['image', 'video', 'audio', 'image'])

// The caller can take overlapping pages without changing any output's ID.
const manyImages = Array.from({ length: 80 }, (_, index) => ({ ...savedImage, filename: `frame-${index}.png` }))
const many = { outputs: { 1: { images: manyImages } } }
const first = listRunOutputs(many).slice(0, 51)
const later = listRunOutputs(many).slice(50, 100)
assert.equal(first.at(-1)?.id, later[0].id)
assert.equal(later.at(-1)?.filename, 'frame-79.png')

// Exercise the tool itself so a second, unpaged copy cannot slip into its text.
for (const size of [8, 256, 1000]) {
  const images = Array.from({ length: size }, (_, i) => ({ filename: `batch_${i}.png`, subfolder: '', type: 'output' }))
  const run = { status: 'completed', promptId: 'p', outputs: { 7: { images } } }
  const api = createExecution({
    store: { runOwner: () => 's', saveRunOwner: () => true, runCancelled: () => false },
    tracker: { watch() {}, snapshot: () => run, refresh: () => run },
    sessionStore: { mergeRun() {}, runFor: () => run, executionFor: () => null },
    fetchJson: async () => ({ ok: true, data: { p: { prompt: [0, 'p', {}, {}] } } }),
  })
  const tool = api.outputsTool('s')
  const args = { mode: 'metadata', promptId: 'p' }
  const { text } = await tool.execute(args, {})
  const page = JSON.parse(text)
  assert.equal(page.total, size)
  assert.equal(page.items.length, 8)
  assert.equal(page.nextOffset, size === 8 ? null : 8)
  assert.equal('outputs' in page, false)
  assert.ok(Buffer.byteLength(text) < 2000)
  if (size > 8) {
    const next = JSON.parse((await tool.execute({ ...args, offset: page.nextOffset }, {})).text)
    assert.equal(next.items[0].filename, 'batch_8.png')
    const selected = JSON.parse((await tool.execute({ ...args, outputIds: [next.items[0].id] }, {})).text)
    assert.deepEqual(selected.items.map(item => item.filename), ['batch_8.png'])
    assert.equal('outputs' in selected, false)
  }
}

mock.timers.enable({ apis: ['Date', 'setTimeout'] })
try {
  let reads = 0
  let fail = false
  let extra = {}
  const api = createExecution({
    sessionStore: { executionFor: () => null },
    fetchJson: async path => {
      reads++
      if (fail) throw new Error('offline')
      if (path === '/queue') return { ok: true, data: { queue_running: [], queue_pending: [] } }
      const id = path.split('/').pop()
      return { ok: true, data: { [id]: { prompt: [0, id, {}, extra] } } }
    },
  })
  const read = (refresh = false) => api.readExecutionMeta('s', 'p', 'completed', refresh)
  assert.deepEqual(await Promise.all([read(), read(), read()]), [null, null, null])
  await read()
  assert.equal(reads, 1, 'concurrent and later reads share a confirmed empty result')
  extra = { dsh_seeds: { 7: 42 } }
  const expected = { seeds: { 7: 42 } }
  assert.deepEqual(await api.readExecutionMeta('other', 'p', 'completed'), expected)
  assert.equal(await read(), null)
  assert.deepEqual(await read(true), expected)
  assert.deepEqual(await read(), expected)
  assert.equal(reads, 3)
  mock.timers.tick(60_001)
  await read()
  assert.equal(reads, 4)
  api.clearExecutionMeta()
  fail = true
  assert.equal(await read(), null)
  fail = false
  assert.deepEqual(await read(), expected, 'failed requests do not poison the cache')
  const before = reads
  assert.equal(await api.readExecutionMeta('s', 'deleted', 'cancelled'), null)
  assert.equal(reads, before)
  for (let i = 0; i < 2; i++) await api.readExecutionMeta('s', 'live', 'running')
  assert.equal(reads, before + 2)
  for (let i = 0; i < 256; i++) await api.readExecutionMeta('s', `p${i}`, 'completed')
  await read()
  assert.equal(reads, before + 259, 'oldest entry is evicted')

  const page = Object.assign(new EventTarget(), { hidden: true })
  const signals = []
  const stop = pollOutputs(async signal => {
    signals.push(signal)
    return signals.length === 1 ? 'running' : signals.length === 2 ? 'success' : 'completed'
  }, page)
  assert.equal(signals.length, 0)
  function visibility(hidden) {
    page.hidden = hidden
    page.dispatchEvent(new Event('visibilitychange'))
  }
  visibility(false)
  await Promise.resolve()
  mock.timers.tick(2000)
  await Promise.resolve()
  assert.equal(signals.length, 2)
  mock.timers.tick(2000)
  await Promise.resolve()
  assert.equal(signals.length, 3, 'editor success still needs Host history')
  mock.timers.tick(9999)
  assert.equal(signals.length, 3)
  mock.timers.tick(1)
  visibility(true)
  assert.equal(signals[3].aborted, true)
  await Promise.resolve()
  mock.timers.tick(30_000)
  assert.equal(signals.length, 4)
  visibility(false)
  await Promise.resolve()
  stop()
  visibility(false)
  mock.timers.tick(30_000)
  assert.equal(signals.length, 5, 'no timer or listener after cleanup')
} finally {
  mock.timers.reset()
}

console.log('outputs: ok')
