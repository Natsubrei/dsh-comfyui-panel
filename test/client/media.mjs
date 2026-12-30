/**
 * Media rules shared by the panel UI and the Host: extension classification,
 * upload acceptance, canvas node targets and the media tile markup for all
 * three kinds (image, video, audio).
 */
import assert from 'node:assert/strict'
import { mod } from './harness.mjs'
import { MEDIA_EXTENSIONS as SERVER_EXTENSIONS, mediaFromFilename } from '../../server/media-types.js'
import {
  MEDIA_EXTENSIONS, MEDIA_KINDS, MEDIA_LIMITS, UPLOAD_EXTENSIONS,
  deletableMediaName, mediaAccept, mediaKindFromName, mediaLimit, mediaNodeTarget, resolveMediaKind,
  uploadKindMatches,
} from '../../client/media-rules.js'
import { createPageControls, releaseMediaElement } from '../../client/pages/controls.js'
import { canSwitchInputKind, createLibraryPage } from '../../client/pages/library.js'
import { createHookRunner, elementNodes, nodeText } from '../ui/hooks.mjs'

const { en, zh } = mod.__ops
const text = key => en[key] ?? key

// --- Client and Host extension tables stay in sync ---
assert.deepEqual([...MEDIA_KINDS], ['image', 'video', 'audio'])
for (const kind of MEDIA_KINDS) {
  assert.deepEqual(
    [...MEDIA_EXTENSIONS[kind]].sort(),
    [...SERVER_EXTENSIONS[kind]].sort(),
    `${kind} extensions must match server/media-types.js`,
  )
  for (const extension of SERVER_EXTENSIONS[kind]) {
    const name = `sample.${extension}`
    assert.equal(mediaKindFromName(name), kind, name)
    assert.equal(mediaKindFromName(name.toUpperCase()), kind, name.toUpperCase())
    assert.equal(mediaFromFilename(name)?.kind, kind, name)
    assert.equal(deletableMediaName(name, 'input'), true, `input delete ${name}`)
    assert.equal(deletableMediaName(name, 'output'), true, `output delete ${name}`)
  }
}
assert.equal(mediaKindFromName('notes.txt'), undefined)
assert.equal(mediaKindFromName('no-extension'), undefined)
assert.equal(mediaKindFromName('sample.png.exe'), undefined)
assert.equal(mediaKindFromName(null), undefined)

// Existing filename safety is unchanged.
for (const bad of ['../sample.png', 'dir/sample.mp4', 'dir\\sample.mp3', '.hidden.png', 'a\nb.wav', 'x'.repeat(252) + '.png', '']) {
  assert.equal(deletableMediaName(bad, 'input'), false, bad)
  assert.equal(deletableMediaName(bad, 'output'), false, bad)
}
assert.equal(deletableMediaName('sample.txt', 'input'), false)
assert.equal(deletableMediaName(null, 'output'), false)

// --- Upload rules are per kind ---
assert.equal(uploadKindMatches('photo.png', 'image'), true)
assert.equal(uploadKindMatches('photo.JPG', 'image'), true)
assert.equal(uploadKindMatches('anim.gif', 'image'), false)
assert.equal(uploadKindMatches('clip.mp4', 'video'), true)
assert.equal(uploadKindMatches('clip.mkv', 'video'), true)
assert.equal(uploadKindMatches('clip.mp4', 'image'), false)
assert.equal(uploadKindMatches('voice.flac', 'audio'), true)
assert.equal(uploadKindMatches('voice.aac', 'audio'), true)
assert.equal(uploadKindMatches('voice.mp3', 'video'), false)
assert.equal(uploadKindMatches('clip.mp4', 'other'), false)
assert.equal(mediaLimit('image'), 20 * 1024 * 1024)
assert.equal(mediaLimit('video'), 100 * 1024 * 1024)
assert.equal(mediaLimit('audio'), 50 * 1024 * 1024)
assert.deepEqual(MEDIA_LIMITS, { image: 20 * 1024 * 1024, video: 100 * 1024 * 1024, audio: 50 * 1024 * 1024 })
assert.ok(mediaAccept('image').includes('.webp'))
assert.ok(mediaAccept('video').includes('.mkv'))
assert.ok(mediaAccept('audio').includes('.aac'))
for (const extension of UPLOAD_EXTENSIONS.video) assert.ok(mediaAccept('video').includes(`.${extension}`))

// --- Kind resolution falls back to the filename, then image ---
assert.equal(resolveMediaKind(undefined, 'clip.mp4'), 'video')
assert.equal(resolveMediaKind(undefined, 'voice.mp3'), 'audio')
assert.equal(resolveMediaKind(undefined, 'photo.png'), 'image')
assert.equal(resolveMediaKind('bogus', 'voice.mp3'), 'audio')
assert.equal(resolveMediaKind('video', 'photo.png'), 'video')
assert.equal(resolveMediaKind(undefined, 'notes.txt'), 'image')

// --- Canvas node mapping: type and widget key per kind ---
assert.deepEqual(mediaNodeTarget('image'), { type: 'LoadImage', widget: 'image' })
assert.deepEqual(mediaNodeTarget('video'), { type: 'LoadVideo', widget: 'file' })
assert.deepEqual(mediaNodeTarget('audio'), { type: 'LoadAudio', widget: 'audio' })
assert.throws(() => mediaNodeTarget('bogus'), /Unsupported media kind/)

// --- Locale keys exist in both dictionaries and mention every size limit ---
const newKeys = [
  'addMedia', 'copyingImage', 'copyingVideo', 'copyingAudio', 'mediaImage', 'mediaAudio',
  'mediaNodeMissing', 'mediaOpen', 'mediaPlaybackFailed', 'mediaAudioStage',
  'inputKindLabel', 'inputKindImage', 'inputKindVideo', 'inputKindAudio',
  'uploadImage', 'uploadVideo', 'uploadAudio', 'uploadHintImage', 'uploadHintVideo', 'uploadHintAudio',
  'imageFormat', 'videoFormat', 'audioFormat', 'emptyInputImage', 'emptyInputVideo', 'emptyInputAudio',
  'emptyInputImageTitle', 'emptyInputVideoTitle', 'emptyInputAudioTitle',
]
for (const key of newKeys) {
  assert.ok(typeof en[key] === 'string' && en[key].length > 0, `en.${key}`)
  assert.ok(typeof zh[key] === 'string' && zh[key].length > 0, `zh.${key}`)
}
assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort())
for (const limits of [en.fileLimit, zh.fileLimit]) {
  assert.match(limits, /20 MB/)
  assert.match(limits, /100 MB/)
  assert.match(limits, /50 MB/)
}

// --- Tiles distinguish kinds without autoplaying or nesting controls ---
const runner = createHookRunner()
const icon = name => ({ type: 'svg', props: { 'data-icon': name }, children: [] })
const { mediaTile } = createPageControls({ React: runner.React, icon })
const previews = []
const tile = props => mediaTile({ t: text, onPreview: value => previews.push(value), ...props })

const imagePreview = tile({ name: 'photo.png', url: '/view?filename=photo.png' })
const imageNodes = elementNodes(imagePreview)
const image = imageNodes.find(node => node.type === 'img')
assert.ok(image)
assert.equal(image.props.src, '/view?filename=photo.png&preview=webp')
imageNodes.find(node => node.type === 'button').props.onClick()
assert.deepEqual(previews.at(-1), { src: '/view?filename=photo.png', name: 'photo.png', kind: 'image' })

const video = tile({ name: 'clip.mp4', url: '/view?filename=clip.mp4', kind: 'video' })
const videoNodes = elementNodes(video)
const thumbnail = videoNodes.find(node => node.type === 'video')
assert.ok(thumbnail, 'video tile renders a video thumbnail')
assert.equal(thumbnail.props.muted, true)
assert.equal(thumbnail.props.playsInline, true)
assert.equal(thumbnail.props.preload, 'metadata')
assert.equal(thumbnail.props.controls, undefined)
assert.equal(thumbnail.props.autoPlay, undefined)
assert.equal(thumbnail.props.tabIndex, -1)
assert.equal(videoNodes.some(node => node.type === 'audio'), false)
assert.ok(nodeText(video).includes('clip.mp4'))
for (const card of [video, tile({ name: 'clip.mp4', url: '/output', output: true })]) {
  assert.equal(nodeText(card).match(/Video · MP4/g)?.length, 1, 'the video thumbnail already includes its fallback badge')
  assert.ok(elementNodes(card).some(node => node.props.className === 'dsh-comfyui-media-thumb-icon'))
}
const videoButton = videoNodes.find(node => node.type === 'button')
assert.equal(videoButton.props['aria-haspopup'], 'dialog')
assert.equal(videoButton.props.disabled, undefined)
videoButton.props.onClick()
assert.deepEqual(previews.at(-1), { src: '/view?filename=clip.mp4', name: 'clip.mp4', kind: 'video' })

const audio = tile({ name: 'voice.mp3', url: '/view?filename=voice.mp3', kind: 'audio' })
const audioNodes = elementNodes(audio)
assert.equal(audioNodes.some(node => node.type === 'video' || node.type === 'audio' || node.type === 'img'), false)
assert.ok(nodeText(audio).includes('voice.mp3'))
assert.ok(nodeText(audio).includes('Audio'))
const audioButton = audioNodes.find(node => node.type === 'button')
audioButton.props.onClick()
assert.deepEqual(previews.at(-1), { src: '/view?filename=voice.mp3', name: 'voice.mp3', kind: 'audio' })
assert.equal(audioButton.props['aria-label'], 'Preview · voice.mp3')

const outputAudio = tile({ name: 'voice.mp3', url: '/view?filename=voice.mp3', kind: 'audio', output: true })
const outputNodes = elementNodes(outputAudio)
const link = outputNodes.find(node => node.type === 'a')
assert.equal(link.props.href, '/view?filename=voice.mp3')
assert.equal(link.props.download, 'voice.mp3')
const zoom = outputNodes.find(node => node.type === 'button')
assert.ok(zoom, 'output audio exposes the preview action')
zoom.props.onClick()
assert.deepEqual(previews.at(-1), { src: '/view?filename=voice.mp3', name: 'voice.mp3', kind: 'audio' })

// --- Closing a preview pauses and releases the media element ---
const calls = []
const fakeMedia = {
  pause() { calls.push('pause') },
  removeAttribute(name) { calls.push(`remove:${name}`) },
  load() { calls.push('load') },
}
releaseMediaElement(fakeMedia)
assert.deepEqual(calls, ['pause', 'remove:src', 'load'])
assert.doesNotThrow(() => releaseMediaElement(null))
assert.doesNotThrow(() => releaseMediaElement({ pause() { throw new Error('denied') } }))

// --- A kind switch cannot abort an in-flight upload ---
assert.equal(canSwitchInputKind('video', 'image', false), true)
assert.equal(canSwitchInputKind('video', 'image', 'clip.mp4'), false)
assert.equal(canSwitchInputKind('image', 'image', false), false)
{
  const pageRunner = createHookRunner()
  const pageIcon = name => ({ type: 'svg', props: { 'data-icon': name }, children: [] })
  const pageControls = createPageControls({ React: pageRunner.React, icon: pageIcon })
  const { LibraryPage } = createLibraryPage({
    React: pageRunner.React, icon: pageIcon, controls: pageControls, copyText: async () => true,
  })
  const requests = []
  let releaseUpload
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).includes('action=upload')) {
      requests.push({ action: 'upload' })
      return new Promise(resolve => {
        releaseUpload = () => resolve(Response.json({ input: 'new.png', kind: 'image', mediaType: 'image/png' }))
      })
    }
    const args = JSON.parse(init.body)
    requests.push(args)
    if (args.action === 'inputs') {
      return Response.json({ kind: args.kind ?? 'image', items: ['existing.png'], total: 1, nextOffset: null })
    }
    return Response.json({})
  }
  const pageProps = {
    page: 'inputs', t: text, sessionId: 's1', start: null, serverReady: true,
    onOpen() {}, onSaved() {}, readCanvas() {}, addMedia() {}, canvasName: '', onDraft() {},
    discovery: null, canDelete: false,
  }
  try {
    let tree = pageRunner.render(LibraryPage, pageProps)
    await pageRunner.flush()
    assert.deepEqual(requests.map(request => request.action), ['inputs'])
    const fileInput = elementNodes(tree).find(node => node.type === 'input' && node.props.type === 'file')
    assert.ok(fileInput, 'input page exposes the upload picker')
    fileInput.props.onChange({
      target: { files: [{ name: 'new.png', size: 4, type: 'image/png' }], value: '' },
    })
    await pageRunner.flush()
    assert.deepEqual(requests.map(request => request.action), ['inputs', 'upload'])

    tree = pageRunner.render(LibraryPage, pageProps)
    const uploadingNodes = elementNodes(tree)
    const imageTab = uploadingNodes.find(node => node.type === 'button' && node.props['data-kind'] === 'image')
    const videoTab = uploadingNodes.find(node => node.type === 'button' && node.props['data-kind'] === 'video')
    assert.equal(imageTab.props['aria-pressed'], 'true')
    assert.equal(videoTab.props.disabled, true, 'kind tabs are disabled while the upload runs')
    videoTab.props.onClick()
    await pageRunner.flush()
    assert.equal(requests.length, 2, 'a blocked tab click does not start a search or abort the upload')

    assert.equal(typeof releaseUpload, 'function')
    const release = /** @type {() => void} */ (releaseUpload)
    release()
    await pageRunner.flush()
    tree = pageRunner.render(LibraryPage, pageProps)
    assert.match(nodeText(tree), /new\.png/u)
    const videoAfterUpload = elementNodes(tree)
      .find(node => node.type === 'button' && node.props['data-kind'] === 'video')
    assert.equal(videoAfterUpload.props.disabled, false)
    videoAfterUpload.props.onClick()
    await pageRunner.flush()
    assert.deepEqual(requests.at(-1), {
      sessionId: 's1', action: 'inputs', kind: 'video', query: '', offset: 0,
    })
  } finally {
    globalThis.fetch = originalFetch
    pageRunner.unmount()
  }
}

console.log('media client tests passed')
