import assert from 'node:assert/strict'
import { listRunOutputs } from '../server/outputs.js'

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
])
assert.deepEqual(listRunOutputs(structuredClone(history)), items)
assert.deepEqual(listRunOutputs({ outputs: { 9: { videos: [savedVideo] } } }), [items[3]])
for (const empty of [null, undefined, {}, { outputs: null }, { outputs: [] }, { outputs: 12 }]) {
  assert.deepEqual(listRunOutputs(empty), [])
}

// The caller can take overlapping pages without changing any output's ID.
const manyImages = Array.from({ length: 80 }, (_, index) => ({ ...savedImage, filename: `frame-${index}.png` }))
const many = { outputs: { 1: { images: manyImages } } }
const first = listRunOutputs(many).slice(0, 51)
const later = listRunOutputs(many).slice(50, 100)
assert.equal(first.at(-1)?.id, later[0].id)
assert.equal(later.at(-1)?.filename, 'frame-79.png')

console.log('outputs: ok')
