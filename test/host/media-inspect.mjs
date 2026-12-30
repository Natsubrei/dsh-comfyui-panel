/**
 * Media inspection and video frame extraction against the host's
 * ffprobe/ffmpeg. Fixtures are generated on the fly with ffmpeg's lavfi
 * sources, so the test is self-contained and repeatable.
 */
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { MediaInspectError, extractVideoFrames, probeMedia } from '../../server/media-inspect.js'

const execFileAsync = promisify(execFile)
const FFMPEG = process.env.MEDIA_TEST_FFMPEG ?? 'ffmpeg'
const FFPROBE = process.env.MEDIA_TEST_FFPROBE ?? 'ffprobe'
const jpeg = start => start[0] === 0xff && start[1] === 0xd8 && start[2] === 0xff

/** @param {string[]} args */
async function ffmpeg(args) {
  await execFileAsync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { maxBuffer: 16 * 1024 * 1024 })
}

/** @returns {Promise<{ video: string[], audio: string[] }>} */
async function pickEncoders() {
  const { stdout } = await execFileAsync(FFMPEG, ['-hide_banner', '-encoders'])
  const has = name => new RegExp(`(^|\\s)${name}(\\s|$)`, 'mu').test(stdout)
  const video = has('libx264')
    ? ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p']
    : has('mpeg4')
      ? ['-c:v', 'mpeg4', '-q:v', '4', '-pix_fmt', 'yuv420p']
      : undefined
  const audio = has('aac') ? ['-c:a', 'aac', '-b:a', '64k'] : undefined
  if (video === undefined) throw new Error('ffmpeg has neither libx264 nor mpeg4; cannot generate a test video')
  return { video, audio: audio ?? [] }
}

/** @param {string} out @param {string} size @param {number} seconds @param {{ video: string[], audio: string[] }} codecs */
async function makeVideo(out, size, seconds, codecs) {
  const args = [
    '-f', 'lavfi', '-i', `testsrc=size=${size}:rate=25`,
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100',
    '-t', String(seconds),
    ...codecs.video, ...codecs.audio,
    '-shortest', out,
  ]
  await ffmpeg(args)
}

/** @param {Uint8Array} bytes @returns {{ width: number, height: number }} */
function jpegSize(bytes) {
  let offset = 2
  while (offset + 3 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1
      continue
    }
    const marker = bytes[offset + 1]
    if (marker === 0xff) {
      offset += 1
      continue
    }
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return {
        height: (bytes[offset + 5] << 8) | bytes[offset + 6],
        width: (bytes[offset + 7] << 8) | bytes[offset + 8],
      }
    }
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2
      continue
    }
    const length = (bytes[offset + 2] << 8) | bytes[offset + 3]
    offset += 2 + length
  }
  throw new Error('no JPEG SOF marker found')
}

/** @param {() => Promise<unknown>} run @param {string} code @returns {Promise<MediaInspectError>} */
async function rejectsWith(run, code) {
  /** @type {unknown} */
  let caught
  try {
    await run()
  } catch (error) {
    caught = error
  }
  assert.ok(caught instanceof MediaInspectError, `expected a MediaInspectError, got ${String(caught)}`)
  assert.equal(caught.code, code)
  return caught
}

/** Short single-line label for optional binary failures in test logs. */
function availabilityReason(error) {
  const text = error instanceof Error ? error.message : String(error)
  return text.split(/\r?\n/u)[0].slice(0, 200)
}

/**
 * Exercise the behavior that does not require optional host binaries. The
 * product reports a stable missing-tool error before trying to decode media,
 * so placeholder bytes are enough to cover that path.
 * @param {string} scratch
 */
async function runWithoutMediaTools(scratch) {
  const bytes = new Uint8Array([1, 2, 3, 4])
  const expectClean = async context => {
    const leftovers = (await readdir(scratch)).filter(name => name.startsWith('dsh-comfyui-media-'))
    assert.deepEqual(leftovers, [], `temp media directory leaked after ${context}`)
  }

  await rejectsWith(() => probeMedia(/** @type {any} */ (null), 'x.png'), 'ERR_MEDIA_INPUT')
  await rejectsWith(() => probeMedia(new Uint8Array(0), 'x.png'), 'ERR_MEDIA_INPUT')
  await rejectsWith(() => probeMedia(bytes, 'clip.mp4', { timeoutMs: 0 }), 'ERR_MEDIA_OPTIONS')
  await rejectsWith(() => probeMedia(bytes, 'clip.mp4', { ffprobePath: '' }), 'ERR_MEDIA_OPTIONS')
  await rejectsWith(() => extractVideoFrames(bytes, 'clip.mp4', { count: 1.5 }), 'ERR_MEDIA_OPTIONS')
  await rejectsWith(() => extractVideoFrames(bytes, 'clip.mp4', { times: [] }), 'ERR_MEDIA_OPTIONS')

  const missingProbe = await rejectsWith(
    () => probeMedia(bytes, 'clip.mp4', { ffprobePath: '/nonexistent/ffprobe' }),
    'ERR_MEDIA_TOOL_MISSING',
  )
  assert.ok(missingProbe.message.includes('ComfyUI'))
  assert.ok(missingProbe.message.includes('ffprobe'))
  assert.ok(missingProbe.message.includes('ffmpeg'))
  assert.ok(missingProbe.message.startsWith('ffprobe is not available on the ComfyUI host'))
  await expectClean('missing ffprobe without media tools')
}

export async function runMediaInspect() {
  // Keep all temporary directories for this test under one private parent so
  // leftover `dsh-comfyui-media-*` directories are easy to detect.
  const fixtures = await mkdtemp(join(tmpdir(), 'dsh-media-inspect-fixtures-'))
  const scratch = await mkdtemp(join(tmpdir(), 'dsh-media-inspect-scratch-'))
  const previousTmp = process.env.TMPDIR
  process.env.TMPDIR = scratch
  try {
    let codecs
    try {
      codecs = await pickEncoders()
      await execFileAsync(FFPROBE, ['-version'], { timeout: 10_000 })
    } catch (error) {
      console.log(`media inspect: ffmpeg/ffprobe unavailable, skipping integration checks (${availabilityReason(error)})`)
      await runWithoutMediaTools(scratch)
      return
    }
    const mp4Path = join(fixtures, 'clip.mp4')
    const widePath = join(fixtures, 'wide.mp4')
    const pngPath = join(fixtures, 'still.png')
    const wavPath = join(fixtures, 'tone.wav')
    await makeVideo(mp4Path, '320x240', 2, codecs)
    await makeVideo(widePath, '1600x400', 1, codecs)
    await ffmpeg(['-f', 'lavfi', '-i', 'testsrc=size=160x90:rate=1', '-frames:v', '1', pngPath])
    await ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100', '-t', '1', '-c:a', 'pcm_s16le', wavPath])
    const mp4 = await readFile(mp4Path)
    const wide = await readFile(widePath)
    const png = await readFile(pngPath)
    const wav = await readFile(wavPath)

    const leftovers = async () => (await readdir(scratch)).filter(name => name.startsWith('dsh-comfyui-media-'))
    const expectClean = async context => assert.deepEqual(await leftovers(), [], `temp media directory leaked after ${context}`)

    // --- probeMedia: video ---
    {
      const info = await probeMedia(mp4, 'clip.mp4')
      assert.equal(info.kind, 'video')
      assert.equal(info.mediaType, 'video/mp4')
      assert.equal(info.size, mp4.byteLength)
      assert.equal(info.width, 320)
      assert.equal(info.height, 240)
      assert.equal(info.fps, 25)
      assert.equal(info.hasVideo, true)
      assert.equal(info.hasAudio, true)
      assert.equal(info.videoCodec, codecs.video[1] === 'libx264' ? 'h264' : codecs.video[1])
      if (codecs.audio.length > 0) assert.equal(info.audioCodec, 'aac')
      assert.ok(info.duration !== undefined && Math.abs(info.duration - 2) < 0.15, `duration ${info.duration}`)
      assert.ok(info.bitRate !== undefined && info.bitRate > 0)
      if (info.videoCodec === 'h264') assert.equal(info.frameCount, 50)
      assert.deepEqual(JSON.parse(JSON.stringify(info)), info)
      assert.ok(!JSON.stringify(info).includes(scratch), 'probe output must not leak the temp path')
      await expectClean('probeMedia video')
    }

    // --- probeMedia: image, audio, and a hostile filename ---
    {
      const image = await probeMedia(png, 'still.png')
      assert.equal(image.kind, 'image')
      assert.equal(image.mediaType, 'image/png')
      assert.equal(image.width, 160)
      assert.equal(image.height, 90)
      assert.equal(image.hasVideo, true)
      assert.equal(image.hasAudio, false)
      assert.equal(image.duration, undefined)
      assert.equal(image.fps, undefined)
      await expectClean('probeMedia image')

      const audio = await probeMedia(wav, 'tone.wav')
      assert.equal(audio.kind, 'audio')
      assert.equal(audio.mediaType, 'audio/wav')
      assert.equal(audio.hasVideo, false)
      assert.equal(audio.hasAudio, true)
      assert.equal(audio.audioCodec, 'pcm_s16le')
      assert.equal(audio.width, undefined)
      assert.ok(audio.duration !== undefined && Math.abs(audio.duration - 1) < 0.1)
      await expectClean('probeMedia audio')

      // A path-like filename only contributes its basename extension; nothing is
      // written relative to the caller's directories.
      const traversal = await probeMedia(png, '../../outside/evil.PNG')
      assert.equal(traversal.kind, 'image')
      await expectClean('probeMedia traversal filename')
    }

    // --- probeMedia: invalid input and options ---
    {
      const garbage = new Uint8Array(64).fill(7)
      const invalid = await rejectsWith(() => probeMedia(garbage, 'broken.mp4'), 'ERR_MEDIA_INVALID')
      assert.ok(invalid.message.toLowerCase().includes('ffprobe'))
      assert.ok(!invalid.message.includes(scratch), 'error message must not leak the temp path')
      assert.ok(invalid.message.length < 600, 'error message must stay short')
      await expectClean('invalid media')

      await rejectsWith(() => probeMedia(/** @type {any} */ (null), 'x.png'), 'ERR_MEDIA_INPUT')
      await rejectsWith(() => probeMedia(new Uint8Array(0), 'x.png'), 'ERR_MEDIA_INPUT')
      await rejectsWith(() => probeMedia(/** @type {any} */ ('not-bytes'), 'x.png'), 'ERR_MEDIA_INPUT')
      await rejectsWith(() => probeMedia(mp4, 'clip.mp4', /** @type {any} */ (42)), 'ERR_MEDIA_OPTIONS')
      await rejectsWith(() => probeMedia(mp4, 'clip.mp4', { timeoutMs: 0 }), 'ERR_MEDIA_OPTIONS')
      await rejectsWith(() => probeMedia(mp4, 'clip.mp4', { ffprobePath: '' }), 'ERR_MEDIA_OPTIONS')
      await expectClean('invalid input/options')
    }

    // --- missing binary: distinguishable code and a readable hint ---
    {
      const missingProbe = await rejectsWith(
        () => probeMedia(mp4, 'clip.mp4', { ffprobePath: '/nonexistent/ffprobe' }),
        'ERR_MEDIA_TOOL_MISSING',
      )
      assert.ok(missingProbe.message.includes('ComfyUI'))
      assert.ok(missingProbe.message.includes('ffprobe'))
      assert.ok(missingProbe.message.includes('ffmpeg'))
      assert.ok(!missingProbe.message.includes(scratch))
      await expectClean('missing ffprobe')

      const missingFrame = await rejectsWith(
        () => extractVideoFrames(mp4, 'clip.mp4', { ffmpegPath: '/nonexistent/ffmpeg', times: [0.5] }),
        'ERR_MEDIA_TOOL_MISSING',
      )
      assert.ok(missingFrame.message.includes('ffmpeg'))
      assert.ok(missingFrame.message.includes('ComfyUI'))
      await expectClean('missing ffmpeg')

      // A timeout is surfaced as its own error code and leaves no process or
      // temp directory behind.
      const timedOut = await rejectsWith(() => probeMedia(mp4, 'clip.mp4', { timeoutMs: 1 }), 'ERR_MEDIA_TIMEOUT')
      assert.ok(timedOut.message.includes('timed out'))
      await expectClean('ffprobe timeout')

      // After all those failures, normal calls still work.
      const recovered = await probeMedia(mp4, 'clip.mp4', { ffprobePath: FFPROBE })
      assert.equal(recovered.kind, 'video')
      await expectClean('recovery probe')
    }

    // --- extractVideoFrames: default count, ordering, JPEG magic and dims ---
    const probed = await probeMedia(mp4, 'clip.mp4')
    {
      const result = await extractVideoFrames(mp4, 'clip.mp4')
      assert.deepEqual(result.metadata, probed)
      assert.equal(result.frames.length, 4)
      for (let index = 0; index < result.frames.length; index += 1) {
        const frame = result.frames[index]
        assert.equal(frame.mediaType, 'image/jpeg')
        assert.ok(frame.bytes instanceof Uint8Array)
        assert.ok(frame.bytes.byteLength > 100)
        assert.ok(jpeg(frame.bytes), 'frame must start with the JPEG magic bytes')
        const dims = jpegSize(frame.bytes)
        assert.equal(dims.width, 320)
        assert.equal(dims.height, 240)
        if (index > 0) assert.ok(frame.time > result.frames[index - 1].time)
        assert.ok(frame.time >= 0 && frame.time <= probed.duration)
      }
      assert.ok(result.frames.at(0).time >= 0.1 && result.frames.at(0).time <= 0.55)
      await expectClean('default frame extraction')
    }

    // --- extractVideoFrames: explicit times, clamping, order, times wins over count ---
    {
      const result = await extractVideoFrames(mp4, 'clip.mp4', { times: [1.5, 0.25], count: 1 })
      assert.equal(result.frames.length, 2)
      assert.deepEqual(result.frames.map(frame => frame.time), [1.5, 0.25])
      for (const frame of result.frames) assert.ok(jpeg(frame.bytes))

      const clamped = await extractVideoFrames(mp4, 'clip.mp4', { times: [99, 0] })
      assert.ok(clamped.metadata.duration !== undefined)
      const latest = Math.floor((clamped.metadata.duration - 0.05) * 1000 + 1e-6) / 1000
      assert.deepEqual(clamped.frames.map(frame => frame.time), [latest, 0])
      assert.ok(clamped.frames[0].time < clamped.metadata.duration)
      await expectClean('explicit times')

      // count is clamped into 1..4 instead of producing more than four frames.
      const many = await extractVideoFrames(mp4, 'clip.mp4', { count: 99 })
      assert.equal(many.frames.length, 4)
      const single = await extractVideoFrames(mp4, 'clip.mp4', { count: 1 })
      assert.equal(single.frames.length, 1)
      await expectClean('count clamping')

      await rejectsWith(() => extractVideoFrames(mp4, 'clip.mp4', { count: 1.5 }), 'ERR_MEDIA_OPTIONS')
      await rejectsWith(() => extractVideoFrames(mp4, 'clip.mp4', { times: [] }), 'ERR_MEDIA_OPTIONS')
      await rejectsWith(() => extractVideoFrames(mp4, 'clip.mp4', { times: [0, 1, 2, 3, 4] }), 'ERR_MEDIA_OPTIONS')
      await rejectsWith(() => extractVideoFrames(mp4, 'clip.mp4', { times: [-0.5] }), 'ERR_MEDIA_OPTIONS')
      await rejectsWith(() => extractVideoFrames(mp4, 'clip.mp4', { times: /** @type {any} */ (['0.5']) }), 'ERR_MEDIA_OPTIONS')
      await rejectsWith(() => extractVideoFrames(mp4, 'clip.mp4', { times: [Number.NaN] }), 'ERR_MEDIA_OPTIONS')
      await expectClean('invalid frame options')
    }

    // --- extractVideoFrames: non-video inputs ---
    {
      await rejectsWith(() => extractVideoFrames(png, 'still.png'), 'ERR_MEDIA_NOT_VIDEO')
      await rejectsWith(() => extractVideoFrames(wav, 'tone.wav'), 'ERR_MEDIA_NOT_VIDEO')
      await expectClean('non-video extraction')
    }

    // --- extractVideoFrames: scaling down to at most 1280 px wide ---
    {
      const result = await extractVideoFrames(wide, 'wide.mp4', { times: [0.5] })
      assert.equal(result.metadata.width, 1600)
      assert.equal(result.frames.length, 1)
      const dims = jpegSize(result.frames[0].bytes)
      assert.ok(dims.width <= 1280, `frame width ${dims.width} exceeds 1280`)
      assert.equal(dims.width, 1280)
      assert.equal(dims.height, 320)
      await expectClean('scaled frame')
    }

    // --- probeMedia: a 1-second silent video has no audio stream ---
    {
      const silentPath = join(fixtures, 'silent.mp4')
      await ffmpeg(['-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=25', '-t', '1', ...codecs.video, silentPath])
      const silent = await readFile(silentPath)
      const info = await probeMedia(silent, 'silent.mp4')
      assert.equal(info.kind, 'video')
      assert.equal(info.hasAudio, false)
      assert.equal(info.audioCodec, undefined)
      assert.ok(info.hasVideo)
      await expectClean('silent video probe')
    }
  } finally {
    if (previousTmp === undefined) delete process.env.TMPDIR
    else process.env.TMPDIR = previousTmp
    await rm(fixtures, { recursive: true, force: true })
    await rm(scratch, { recursive: true, force: true })
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await runMediaInspect()
  console.log('media inspect test passed')
}
