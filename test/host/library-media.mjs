/**
 * Library input media: listing images, video and audio, uploading supported
 * media with per-kind caps, and copying any supported session output to inputs.
 *
 * Pure in-memory checks: fake services, no ComfyUI server or real files.
 */
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { createLibrary, UPLOAD_TIMEOUT_MS } from '../../server/library.js'
import { MEDIA_EXTENSIONS, mediaFromFilename } from '../../server/media-types.js'
import { listRunOutputs } from '../../server/outputs.js'

const signal = AbortSignal.timeout(5_000)
const unused = async () => { throw new Error('Unexpected service call') }
const MB = 1024 * 1024

function services(overrides = {}) {
  return {
    fetchJson: unused,
    resolveKey: async () => undefined,
    checkDependencies: unused,
    listLocal: async () => ({ items: [] }),
    localGraph: unused,
    save: unused,
    ownedRun: async () => null,
    ...overrides,
  }
}

/** @param {any} overrides */
function makeLibrary(overrides) {
  return /** @type {any} */ (createLibrary(overrides))
}

/** @param {Record<string, any>} objectInfo */
function inputLibrary(objectInfo, overrides = {}) {
  const calls = []
  const lib = makeLibrary(services({
    fetchJson: async (path, timeout, init) => {
      calls.push({ path, timeout, init })
      if (path.startsWith('/object_info/')) {
        const node = path.slice('/object_info/'.length)
        if (!(node in objectInfo)) return { ok: false, status: 404, data: null }
        return { ok: true, status: 200, data: { [node]: objectInfo[node] } }
      }
      throw new Error(`Unexpected fetchJson path ${path}`)
    },
    ...overrides,
  }))
  return { lib, calls }
}

/** @param {(record: any) => any} resultFor */
function uploadLibrary(resultFor) {
  const calls = []
  const lib = makeLibrary(services({
    fetchJson: async (path, timeout, init) => {
      const form = init?.body
      const file = form?.get('image')
      const bytes = file instanceof Blob ? new Uint8Array(await file.arrayBuffer()) : undefined
      const record = {
        path,
        timeout,
        method: init?.method,
        imageName: file?.name,
        imageSize: file?.size,
        imageType: file?.type,
        imageBytes: bytes,
        type: form?.get('type'),
        overwrite: form?.get('overwrite'),
      }
      calls.push(record)
      return { ok: true, status: 200, data: resultFor(record) }
    },
  }))
  return { lib, calls }
}

/** @param {any} lib @param {string} name @param {any} file */
function upload(lib, name, file) {
  const request = {
    url: `http://host/api/comfyui/library?action=upload&file=${encodeURIComponent(name)}`,
    signal,
    async blob() { return file },
  }
  return lib.panel(/** @type {any} */ (request))
}

function panelRequest(args) {
  return new Request('http://host/api/comfyui/library', {
    method: 'POST',
    body: JSON.stringify({ sessionId: 's1', ...args }),
    signal,
  })
}

async function testInputs() {
  const imageNames = [
    'alpha.png', 'beta.jpg', 'gamma.jpeg', 'delta.webp', 'epsilon.gif', 'zeta.apng', 'eta.avif',
    'clip.mp4', 'song.mp3', 'notes.txt', 'sub/path.png', 'bad\\path.png', 'bad\u0001.png',
  ]
  const objectInfo = {
    LoadImage: { input: { required: { image: ['COMBO', { options: imageNames }] } } },
    LoadVideo: { input: { required: { file: [['clip.mp4', 'other.webm', 'still.png', 'nested/clip.mp4', 'ctrl\u0000.mp4', 'voice.mp3']] } } },
    LoadAudio: { input: { required: { audio: ['COMBO', { options: ['song.mp3', 'loop.wav', 'a.flac', 'clip.mp4', 'dir/song.mp3'] }] } } },
  }

  // Default kind stays image for old clients; items remain plain strings.
  {
    const { lib, calls } = inputLibrary(objectInfo)
    const result = await lib.execute('s1', { action: 'inputs' }, signal)
    assert.deepEqual(result, {
      kind: 'image',
      items: [
        'alpha.png', 'beta.jpg', 'gamma.jpeg', 'delta.webp', 'epsilon.gif', 'zeta.apng', 'eta.avif',
        'clip.mp4', 'song.mp3', 'notes.txt',
      ],
      total: 10,
      nextOffset: null,
    })
    assert.deepEqual(calls.map(call => call.path), ['/object_info/LoadImage'])
    assert.equal(calls[0].timeout, 15_000)
  }
  {
    const { lib, calls } = inputLibrary(objectInfo)
    const result = await lib.execute('s1', { action: 'inputs', kind: 'image' }, signal)
    assert.equal(result.kind, 'image')
    assert.equal(result.items.every(name => typeof name === 'string'), true)
    assert.deepEqual(calls.map(call => call.path), ['/object_info/LoadImage'])
  }
  // Video reads LoadVideo.required.file and accepts the [options] COMBO shape.
  {
    const { lib, calls } = inputLibrary(objectInfo)
    const result = await lib.execute('s1', { action: 'inputs', kind: 'video' }, signal)
    assert.deepEqual(result, {
      kind: 'video', items: ['clip.mp4', 'other.webm', 'still.png', 'voice.mp3'], total: 4, nextOffset: null,
    })
    assert.deepEqual(calls.map(call => call.path), ['/object_info/LoadVideo'])
  }
  // Audio reads LoadAudio.required.audio.
  {
    const { lib, calls } = inputLibrary(objectInfo)
    const result = await lib.execute('s1', { action: 'inputs', kind: 'audio' }, signal)
    assert.deepEqual(result, {
      kind: 'audio', items: ['song.mp3', 'loop.wav', 'a.flac', 'clip.mp4'], total: 4, nextOffset: null,
    })
    assert.deepEqual(calls.map(call => call.path), ['/object_info/LoadAudio'])
  }
  // LoadVideo falls back to required.video; LoadAudio falls back to required.file.
  {
    const fallback = {
      LoadVideo: { input: { required: { video: [['clip.mp4', 'a.mp3']] } } },
      LoadAudio: { input: { required: { file: [['song.mp3', 'a.mp4']] } } },
    }
    const video = await inputLibrary(fallback).lib.execute('s1', { action: 'inputs', kind: 'video' }, signal)
    assert.deepEqual(video, { kind: 'video', items: ['clip.mp4', 'a.mp3'], total: 2, nextOffset: null })
    const audio = await inputLibrary(fallback).lib.execute('s1', { action: 'inputs', kind: 'audio' }, signal)
    assert.deepEqual(audio, { kind: 'audio', items: ['song.mp3', 'a.mp4'], total: 2, nextOffset: null })
  }
  // Paging is 40 per page, with the same query and offset validation.
  {
    const names = Array.from({ length: 45 }, (_, index) => `img-${String(index).padStart(2, '0')}.png`)
    names.push('cat-one.png', 'CAT-two.png', 'dog.png')
    const paged = { LoadImage: { input: { required: { image: ['COMBO', { options: names }] } } } }
    const { lib } = inputLibrary(paged)
    const first = await lib.execute('s1', { action: 'inputs' }, signal)
    assert.equal(first.items.length, 40)
    assert.equal(first.total, 48)
    assert.equal(first.nextOffset, 40)
    assert.equal(first.items[0], 'img-00.png')
    const second = await lib.execute('s1', { action: 'inputs', offset: first.nextOffset }, signal)
    assert.equal(second.items.length, 8)
    assert.equal(second.total, 48)
    assert.equal(second.nextOffset, null)
    const filtered = await lib.execute('s1', { action: 'inputs', query: ' cat ', offset: 0 }, signal)
    assert.deepEqual(filtered.items, ['cat-one.png', 'CAT-two.png'])
    assert.equal(filtered.total, 2)
    assert.equal(filtered.nextOffset, null)
    const beyond = await lib.execute('s1', { action: 'inputs', offset: 40 }, signal)
    assert.equal(beyond.items.length, 8)
    for (const args of [
      { query: 'x'.repeat(121) },
      { query: 42 },
      { offset: -1 },
      { offset: 1.5 },
      { offset: '40' },
    ]) {
      await assert.rejects(lib.execute('s1', { action: 'inputs', ...args }, signal), /Invalid list query/u)
    }
  }
  // Invalid kind fails before touching ComfyUI.
  {
    const { lib, calls } = inputLibrary(objectInfo)
    for (const kind of ['text', 'model', null, 5, '']) {
      await assert.rejects(lib.execute('s1', { action: 'inputs', kind }, signal), /Invalid input kind/u)
    }
    assert.equal(calls.length, 0)
  }
  // Missing node or missing/unusable list gives a clear error naming the node.
  {
    /** @type {Array<[string, string, Record<string, any>]>} */
    const missing = [
      ['image', 'LoadImage', {}],
      ['video', 'LoadVideo', { LoadVideo: { input: { required: {} } } }],
      ['audio', 'LoadAudio', { LoadAudio: { input: { required: { audio: ['not-a-list'] } } } }],
    ]
    for (const [kind, node, info] of missing) {
      const { lib } = inputLibrary(info)
      await assert.rejects(
        lib.execute('s1', { action: 'inputs', kind }, signal),
        new RegExp(`ComfyUI ${node} node or input list unavailable`, 'u'),
      )
    }
  }
  // An empty list is valid, not unavailable.
  {
    const empty = { LoadVideo: { input: { required: { file: [[]] } } } }
    const result = await inputLibrary(empty).lib.execute('s1', { action: 'inputs', kind: 'video' }, signal)
    assert.deepEqual(result, { kind: 'video', items: [], total: 0, nextOffset: null })
  }
}

async function testUpload() {
  // Every supported extension uploads through /upload/image and reports its kind and media type.
  for (const [kind, extensions] of Object.entries(MEDIA_EXTENSIONS)) {
    for (const extension of extensions) {
      const name = `sample.${extension}`
      const file = new Blob([`bytes-${name}`], { type: 'application/octet-stream' })
      const { lib, calls } = uploadLibrary(record => ({ type: 'input', name: record.imageName, subfolder: '' }))
      const result = await upload(lib, name, file)
      assert.deepEqual(result, { input: name, kind, mediaType: mediaFromFilename(name).mediaType })
      assert.equal(calls.length, 1)
      assert.equal(calls[0].path, '/upload/image')
      assert.equal(calls[0].timeout, UPLOAD_TIMEOUT_MS)
      assert.equal(calls[0].method, 'POST')
      assert.equal(calls[0].type, 'input')
      assert.equal(calls[0].overwrite, 'false')
      assert.equal(calls[0].imageName, name)
      assert.equal(calls[0].imageSize, file.size)
      assert.equal(calls[0].imageType, 'application/octet-stream')
    }
  }
  // ComyUI may rename the stored input; the renamed safe media name is returned.
  {
    const { lib } = uploadLibrary(() => ({ type: 'input', name: 'renamed (1).mp4', subfolder: '' }))
    const result = await upload(lib, 'clip.mp4', new Blob(['x'], { type: 'video/mp4' }))
    assert.deepEqual(result, { input: 'renamed (1).mp4', kind: 'video', mediaType: 'video/mp4' })
  }
  // Per-kind limits: image 20 MB, video 100 MB, audio 50 MB.
  {
    /** @type {Array<[string, string, number, RegExp]>} */
    const caps = [
      ['image', 'png', 20, /PNG, JPG, JPEG, WEBP, GIF, APNG, AVIF/u],
      ['video', 'mp4', 100, /MP4, WEBM, MKV, MOV, AVI/u],
      ['audio', 'mp3', 50, /MP3, WAV, OGG, FLAC, M4A, AAC/u],
    ]
    for (const [kind, extension, cap, types] of caps) {
      const { lib, calls } = uploadLibrary(() => ({ type: 'input', name: `big.${extension}`, subfolder: '' }))
      await assert.rejects(
        upload(lib, `big.${extension}`, { size: cap * MB + 1 }),
        /** @type {(error: any) => boolean} */ (error => {
          assert.match(error.message, types)
          assert.match(error.message, new RegExp(`${cap} MB`, 'u'))
          assert.equal(error.message.includes('20 MB') && cap !== 20, false)
          assert.equal(error.message.includes('50 MB') && cap !== 50, false)
          assert.equal(error.message.includes('100 MB') && cap !== 100, false)
          return true
        }),
      )
      assert.equal(calls.length, 0, `${kind} oversize never reaches ComfyUI`)
    }
  }
  // Invalid extensions, path separators and control characters never leave the Host.
  {
    const badNames = ['notes.txt', 'noext', '', 'a/b.png', 'a\\b.png', 'a\u0000.png', 'a\n.mp4', 'a\u001f.mp3']
    for (const name of badNames) {
      const { lib, calls } = uploadLibrary(() => ({ type: 'input', name, subfolder: '' }))
      await assert.rejects(
        upload(lib, name, new Blob(['x'])),
        /** @type {(error: any) => boolean} */ (error => {
          assert.match(error.message, /PNG, JPG, JPEG, WEBP, GIF, APNG, AVIF/u)
          assert.match(error.message, /MP4, WEBM, MKV, MOV, AVI/u)
          assert.match(error.message, /MP3, WAV, OGG, FLAC, M4A, AAC/u)
          assert.match(error.message, /20 MB/u)
          assert.match(error.message, /100 MB/u)
          assert.match(error.message, /50 MB/u)
          return true
        }),
        `name ${JSON.stringify(name)} must be rejected`,
      )
      assert.equal(calls.length, 0)
    }
  }
  // ComfyUI's reply must be a top-level input with a safe media name of the same kind.
  {
    const replies = [
      { type: 'temp', name: 'a.png', subfolder: '' },
      { type: 'input', name: 'a.png', subfolder: 'sub' },
      { type: 'input', name: '../a.png', subfolder: '' },
      { type: 'input', name: 'a.txt', subfolder: '' },
      { type: 'input', name: 'a.mp4', subfolder: '' },
      {},
    ]
    for (const reply of replies) {
      const { lib } = uploadLibrary(() => reply)
      await assert.rejects(
        upload(lib, 'a.png', new Blob(['x'])),
        /Unexpected ComfyUI upload result/u,
        `reply ${JSON.stringify(reply)} must be rejected`,
      )
    }
  }
  // Upstream HTTP failures surface, including on upload.
  {
    const lib = makeLibrary(services({
      fetchJson: async () => ({ ok: false, status: 503, data: null }),
    }))
    await assert.rejects(upload(lib, 'a.png', new Blob(['x'])), /ComfyUI HTTP 503/u)
  }
}

async function testReuse() {
  const run = {
    outputs: {
      1: {
        images: [
          { filename: 'frame.png', subfolder: '', type: 'output' },
          { filename: 'clip.mp4', subfolder: '', type: 'output' },
          { filename: 'voice.mp3', subfolder: '', type: 'output' },
          { filename: 'preview.png', subfolder: '', type: 'temp' },
          { filename: 'nested.mp4', subfolder: 'batch', type: 'output' },
        ],
      },
    },
  }
  const items = listRunOutputs(run)
  const idOf = name => items.find(item => item.filename === name)?.id

  // downloadOutput handles video and audio outputs, then upload keeps the bytes and media type.
  for (const [filename, kind, mediaType] of [
    ['clip.mp4', 'video', 'video/mp4'],
    ['voice.mp3', 'audio', 'audio/mpeg'],
    ['frame.png', 'image', 'image/png'],
  ]) {
    const downloads = []
    const calls = []
    const wrapped = makeLibrary(services({
      fetchJson: async (path, timeout, init) => {
        const form = init?.body
        const file = form?.get('image')
        calls.push({
          path, timeout, method: init?.method, imageName: file?.name, imageType: file?.type,
          imageBytes: new Uint8Array(await file.arrayBuffer()),
          type: form?.get('type'), overwrite: form?.get('overwrite'),
        })
        return { ok: true, status: 200, data: { type: 'input', name: file.name, subfolder: '' } }
      },
      ownedRun: async (sessionId, promptId) => (sessionId === 's1' && promptId === 'p1' ? run : null),
      downloadOutput: async (item, receivedSignal) => {
        downloads.push({ filename: item.filename, subfolder: item.subfolder, kind: item.kind, mediaType: item.mediaType, signal: receivedSignal })
        return { bytes: new Uint8Array([1, 2, 3, 4]), mediaType: item.mediaType }
      },
      downloadOutputImage: unused,
    }))
    const result = await wrapped.execute('s1', { action: 'reuse', promptId: 'p1', outputId: idOf(filename) }, signal)
    assert.deepEqual(result, { input: filename, kind, mediaType })
    assert.deepEqual(downloads.map(download => [download.filename, download.kind]), [[filename, kind]])
    assert.equal(calls.at(-1).timeout, UPLOAD_TIMEOUT_MS)
    assert.equal(downloads[0].subfolder, '')
    assert.equal(downloads[0].signal, signal)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].imageName, filename)
    assert.equal(calls[0].imageType, mediaType)
    assert.deepEqual([...calls[0].imageBytes], [1, 2, 3, 4])
    assert.equal(calls[0].type, 'input')
    assert.equal(calls[0].overwrite, 'false')
  }
  // An empty mediaType from the downloader falls back to the filename's type.
  {
    const records = []
    const lib = makeLibrary(services({
      fetchJson: async (path, timeout, init) => {
        const file = init?.body?.get('image')
        records.push({ type: file?.type })
        return { ok: true, status: 200, data: { type: 'input', name: file.name, subfolder: '' } }
      },
      ownedRun: async () => run,
      downloadOutput: async () => ({ bytes: new Uint8Array([9]), mediaType: '' }),
    }))
    const result = await lib.execute('s1', { action: 'reuse', promptId: 'p1', outputId: idOf('voice.mp3') }, signal)
    assert.deepEqual(result, { input: 'voice.mp3', kind: 'audio', mediaType: 'audio/mpeg' })
    assert.equal(records[0].type, 'audio/mpeg')
  }
  // Outputs in a subfolder still reuse: the download keeps the original subfolder
  // and the upload uses the validated bare filename.
  {
    const downloads = []
    const uploads = []
    const lib = makeLibrary(services({
      fetchJson: async (path, timeout, init) => {
        const file = init?.body?.get('image')
        uploads.push({ imageName: file?.name, imageType: file?.type, type: init?.body?.get('type'), overwrite: init?.body?.get('overwrite') })
        return { ok: true, status: 200, data: { type: 'input', name: file.name, subfolder: '' } }
      },
      ownedRun: async () => run,
      downloadOutput: async (item, receivedSignal) => {
        downloads.push({ filename: item.filename, subfolder: item.subfolder, signal: receivedSignal })
        return { bytes: new Uint8Array([4, 3, 2, 1]), mediaType: item.mediaType }
      },
    }))
    const result = await lib.execute('s1', { action: 'reuse', promptId: 'p1', outputId: idOf('nested.mp4') }, signal)
    assert.deepEqual(result, { input: 'nested.mp4', kind: 'video', mediaType: 'video/mp4' })
    assert.deepEqual(downloads, [{ filename: 'nested.mp4', subfolder: 'batch', signal }])
    assert.deepEqual(uploads, [{ imageName: 'nested.mp4', imageType: 'video/mp4', type: 'input', overwrite: 'false' }])
  }
  // Ownership, output type and missing ids are all enforced without downloading.
  {
    /** @type {Array<[string, any]>} */
    const badRequests = [
      ['s2', { action: 'reuse', promptId: 'p1', outputId: idOf('clip.mp4') }],
      ['s1', { action: 'reuse', promptId: 'foreign', outputId: idOf('clip.mp4') }],
      ['s1', { action: 'reuse', outputId: idOf('clip.mp4') }],
      ['s1', { action: 'reuse', promptId: 'p1' }],
      ['s1', { action: 'reuse', promptId: 'p1', outputId: 'does-not-exist' }],
      ['s1', { action: 'reuse', promptId: 'p1', outputId: idOf('preview.png') }],
    ]
    for (const [sessionId, args] of badRequests) {
      const downloads = []
      const uploads = []
      const lib = makeLibrary(services({
        fetchJson: async () => { uploads.push(true); return { ok: true, status: 200, data: null } },
        ownedRun: async (receivedSession, promptId) => (receivedSession === 's1' && promptId === 'p1' ? run : null),
        downloadOutput: async item => { downloads.push(item.filename); return { bytes: new Uint8Array([1]), mediaType: 'video/mp4' } },
      }))
      await assert.rejects(
        lib.execute(sessionId, args, signal),
        /Select a saved output image, video or audio from this session/u,
        `must reject ${JSON.stringify(args)} for ${sessionId}`,
      )
      assert.equal(downloads.length, 0)
      assert.equal(uploads.length, 0)
    }
  }
  // A download failure is reported with its reason and never uploads.
  {
    let uploads = 0
    const lib = makeLibrary(services({
      fetchJson: async () => { uploads += 1; return { ok: true, status: 200, data: null } },
      ownedRun: async () => run,
      downloadOutput: async () => ({ reason: 'HTTP 404' }),
    }))
    await assert.rejects(
      lib.execute('s1', { action: 'reuse', promptId: 'p1', outputId: idOf('clip.mp4') }, signal),
      /HTTP 404/u,
    )
    assert.equal(uploads, 0)
  }
  // Legacy fallback: only downloadOutputImage is injected. Images still work.
  {
    let downloads = 0
    const records = []
    const lib = makeLibrary(services({
      fetchJson: async (path, timeout, init) => {
        const file = init?.body?.get('image')
        records.push({ name: file?.name, type: file?.type, bytes: new Uint8Array(await file.arrayBuffer()) })
        return { ok: true, status: 200, data: { type: 'input', name: file.name, subfolder: '' } }
      },
      ownedRun: async () => run,
      downloadOutputImage: async item => {
        downloads += 1
        assert.equal(item.filename, 'frame.png')
        return { bytes: new Uint8Array([7, 8]), mediaType: 'image/png' }
      },
    }))
    const result = await lib.execute('s1', { action: 'reuse', promptId: 'p1', outputId: idOf('frame.png') }, signal)
    assert.deepEqual(result, { input: 'frame.png', kind: 'image', mediaType: 'image/png' })
    assert.equal(downloads, 1)
    assert.deepEqual(records, [{ name: 'frame.png', type: 'image/png', bytes: new Uint8Array([7, 8]) }])
  }
  // Legacy fallback: video and audio give a clear error instead of calling the image downloader.
  {
    for (const [filename, kind] of [['clip.mp4', 'video'], ['voice.mp3', 'audio']]) {
      let downloads = 0
      const lib = makeLibrary(services({
        fetchJson: async () => { throw new Error('must not upload') },
        ownedRun: async () => run,
        downloadOutputImage: async () => {
          downloads += 1
          return { bytes: new Uint8Array([1]), mediaType: 'image/png' }
        },
      }))
      await assert.rejects(
        lib.execute('s1', { action: 'reuse', promptId: 'p1', outputId: idOf(filename) }, signal),
        new RegExp(`Downloading ${kind} outputs is unavailable on this server`, 'u'),
      )
      assert.equal(downloads, 0)
    }
  }
  // Legacy image download failure reason propagates.
  {
    const lib = makeLibrary(services({
      fetchJson: async () => { throw new Error('must not upload') },
      ownedRun: async () => run,
      downloadOutputImage: async () => ({ reason: 'could not read the image: HTTP 500' }),
    }))
    await assert.rejects(
      lib.execute('s1', { action: 'reuse', promptId: 'p1', outputId: idOf('frame.png') }, signal),
      /could not read the image: HTTP 500/u,
    )
  }
  // With no downloader injected at all, reuse refuses clearly.
  {
    const lib = makeLibrary(services({ ownedRun: async () => run }))
    await assert.rejects(
      lib.execute('s1', { action: 'reuse', promptId: 'p1', outputId: idOf('clip.mp4') }, signal),
      /Downloading saved outputs is unavailable on this server/u,
    )
  }
  // downloadOutput wins when both are injected; the legacy image function is not called for video.
  {
    let legacyCalls = 0
    const lib = makeLibrary(services({
      fetchJson: async (path, timeout, init) => {
        const file = init?.body?.get('image')
        return { ok: true, status: 200, data: { type: 'input', name: file.name, subfolder: '' } }
      },
      ownedRun: async () => run,
      downloadOutput: async item => ({ bytes: new Uint8Array([5]), mediaType: item.mediaType }),
      downloadOutputImage: async () => { legacyCalls += 1; return { bytes: new Uint8Array([5]), mediaType: 'image/png' } },
    }))
    const result = await lib.execute('s1', { action: 'reuse', promptId: 'p1', outputId: idOf('clip.mp4') }, signal)
    assert.deepEqual(result, { input: 'clip.mp4', kind: 'video', mediaType: 'video/mp4' })
    assert.equal(legacyCalls, 0)
  }
}

export async function runLibraryMedia() {
  await testInputs()
  await testUpload()
  await testReuse()
  // The panel's list action goes through the same execute path as the tool.
  {
    const { lib } = inputLibrary({ LoadImage: { input: { required: { image: [['a.png']] } } } })
    const result = await lib.panel(panelRequest({ action: 'inputs' }))
    assert.deepEqual(result, { kind: 'image', items: ['a.png'], total: 1, nextOffset: null })
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await runLibraryMedia()
  console.log('library media test passed')
}
