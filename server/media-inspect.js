/**
 * Media inspection and video frame extraction backed by the ffprobe/ffmpeg
 * binaries installed on the ComfyUI host. No ComfyUI, browser, or DSH runtime
 * is involved: callers hand in raw bytes and get back stable JSON metadata and
 * JPEG frames.
 */
import { spawn } from 'node:child_process'
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mediaFromFilename } from './media-types.js'

const TEMP_PREFIX = 'dsh-comfyui-media-'
const DEFAULT_TIMEOUT_MS = 15_000
const MAX_TIMEOUT_MS = 600_000
const DEFAULT_MAX_INPUT_BYTES = 256 * 1024 * 1024
const DEFAULT_MAX_FRAME_BYTES = 16 * 1024 * 1024
const PROBE_OUTPUT_LIMIT = 2 * 1024 * 1024
const STDERR_SNIPPET_BYTES = 8 * 1024
const ERROR_DETAIL_MAX = 300
const DEFAULT_FRAME_COUNT = 4
const MAX_FRAMES = 4
const MAX_FRAME_WIDTH = 1280
const FRAME_QUALITY = '3'
/** Earliest and latest fractions of the timeline used when picking frame times. */
const FIRST_FRAME_FRACTION = 0.10
const LAST_FRAME_FRACTION = 0.85

/** Error raised by probeMedia/extractVideoFrames. `code` is stable for callers. */
export class MediaInspectError extends Error {
  /**
   * @param {string} code - ERR_MEDIA_* code, see the exports below.
   * @param {string} message - short, user-facing explanation.
   * @param {Error} [cause]
   */
  constructor(code, message, cause) {
    super(message, cause === undefined ? undefined : { cause })
    this.name = 'MediaInspectError'
    this.code = code
  }
}

/**
 * @typedef {object} MediaProbe
 * @property {'image' | 'video' | 'audio'} kind
 * @property {string} mediaType
 * @property {number} size
 * @property {number} [width]
 * @property {number} [height]
 * @property {number} [duration] - seconds, rounded to milliseconds.
 * @property {number} [fps] - average frame rate, falling back to r_frame_rate.
 * @property {string} [videoCodec]
 * @property {string} [audioCodec]
 * @property {boolean} hasVideo
 * @property {boolean} hasAudio
 * @property {number} [frameCount]
 * @property {number} [bitRate] - bits per second.
 */

/**
 * @typedef {object} VideoFrame
 * @property {number} time - seconds from the start of the video.
 * @property {'image/jpeg'} mediaType
 * @property {Uint8Array} bytes - JPEG bytes, independent of the temporary file.
 */

/**
 * @typedef {object} ProbeOptions
 * @property {string} [ffprobePath]
 * @property {string} [ffmpegPath]
 * @property {number} [timeoutMs]
 * @property {number} [maxBytes]
 */

/**
 * @typedef {object} FrameOptions
 * @property {string} [ffprobePath]
 * @property {string} [ffmpegPath]
 * @property {number} [timeoutMs]
 * @property {number} [maxBytes]
 * @property {number} [count] - frames to spread over the video, clamped to 1-4.
 * @property {number[]} [times] - explicit times in seconds (1-4 entries); wins over count.
 * @property {number} [maxFrameBytes]
 */

/**
 * @typedef {object} ResolvedBaseOptions
 * @property {string} ffprobePath
 * @property {string} ffmpegPath
 * @property {number} timeoutMs
 * @property {number} maxBytes
 */

/**
 * @typedef {object} ResolvedFrameOptions
 * @property {string} ffprobePath
 * @property {string} ffmpegPath
 * @property {number} timeoutMs
 * @property {number} maxBytes
 * @property {number} count
 * @property {number[] | undefined} times
 * @property {number} maxFrameBytes
 */

/**
 * @typedef {object} ProcessRequest
 * @property {string} command
 * @property {string[]} args
 * @property {number} timeoutMs
 * @property {number} maxStdoutBytes
 * @property {string} tool - 'ffprobe' or 'ffmpeg', used in error messages.
 * @property {string} [context] - short phrase describing what the tool is doing.
 */

/** @param {string} message */
function optionsError(message) {
  return new MediaInspectError('ERR_MEDIA_OPTIONS', message)
}

/** @param {unknown} options @returns {Record<string, unknown>} */
function readOptionsObject(options) {
  if (options === undefined || options === null) return {}
  if (typeof options !== 'object' || Array.isArray(options)) throw optionsError('options must be a plain object.')
  return /** @type {Record<string, unknown>} */ (options)
}

/** @param {unknown} value @param {string} name @param {string} fallback */
function binaryPathOption(value, name, fallback) {
  if (value === undefined) return fallback
  if (typeof value !== 'string' || value.trim() === '' || value.includes('\0')) {
    throw optionsError(`${name} must be a non-empty path or command name.`)
  }
  return value
}

/** @param {unknown} value */
function timeoutOption(value) {
  if (value === undefined) return DEFAULT_TIMEOUT_MS
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw optionsError('timeoutMs must be a positive, finite number of milliseconds.')
  }
  return Math.min(MAX_TIMEOUT_MS, Math.max(1, Math.floor(value)))
}

/** @param {unknown} value @param {string} name @param {number} fallback */
function byteLimitOption(value, name, fallback) {
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 1) {
    throw optionsError(`${name} must be a positive, finite number of bytes.`)
  }
  return Math.floor(value)
}

/** @param {unknown} value */
function countOption(value) {
  if (value === undefined) return DEFAULT_FRAME_COUNT
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw optionsError(`count must be an integer between 1 and ${MAX_FRAMES}.`)
  }
  return Math.min(MAX_FRAMES, Math.max(1, value))
}

/** @param {unknown} value @returns {number[] | undefined} */
function timesOption(value) {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_FRAMES) {
    throw optionsError(`times must be an array of 1 to ${MAX_FRAMES} numbers of seconds.`)
  }
  return value.map(entry => {
    if (typeof entry !== 'number' || !Number.isFinite(entry) || entry < 0) {
      throw optionsError('Each entry in times must be a finite, non-negative number of seconds.')
    }
    return entry
  })
}

/** @param {unknown} options */
function resolveProbeOptions(options) {
  const source = readOptionsObject(options)
  /** @type {ResolvedBaseOptions} */
  const config = {
    ffprobePath: binaryPathOption(source.ffprobePath, 'ffprobePath', 'ffprobe'),
    ffmpegPath: binaryPathOption(source.ffmpegPath, 'ffmpegPath', 'ffmpeg'),
    timeoutMs: timeoutOption(source.timeoutMs),
    maxBytes: byteLimitOption(source.maxBytes, 'maxBytes', DEFAULT_MAX_INPUT_BYTES),
  }
  return config
}

/** @param {unknown} options @returns {ResolvedFrameOptions} */
function resolveFrameOptions(options) {
  const source = readOptionsObject(options)
  const base = resolveProbeOptions(source)
  return {
    ffprobePath: base.ffprobePath,
    ffmpegPath: base.ffmpegPath,
    timeoutMs: base.timeoutMs,
    maxBytes: base.maxBytes,
    count: countOption(source.count),
    times: timesOption(source.times),
    maxFrameBytes: byteLimitOption(source.maxFrameBytes, 'maxFrameBytes', DEFAULT_MAX_FRAME_BYTES),
  }
}

/** @param {unknown} bytes @param {number} maxBytes */
function requireMediaBytes(bytes, maxBytes) {
  if (!(bytes instanceof Uint8Array)) {
    throw new MediaInspectError('ERR_MEDIA_INPUT', 'Media bytes must be a Uint8Array or Buffer.')
  }
  if (bytes.byteLength === 0) {
    throw new MediaInspectError('ERR_MEDIA_INPUT', 'Media bytes must not be empty.')
  }
  if (bytes.byteLength > maxBytes) {
    throw new MediaInspectError('ERR_MEDIA_INPUT', `Media payload is too large (${bytes.byteLength} bytes, limit ${maxBytes} bytes).`)
  }
  return bytes
}

/**
 * Pick a whitelisted temporary extension from the basename of `filename`.
 * The name is never used as a path: unknown names fall back to `.bin` and
 * ffprobe still detects the actual content.
 * @param {unknown} filename
 */
function safeExtension(filename) {
  if (typeof filename !== 'string') return '.bin'
  const base = filename.split(/[\\/]/u).pop() ?? ''
  if (!mediaFromFilename(base)) return '.bin'
  const match = /\.([a-z0-9]+)$/iu.exec(base)
  return match ? `.${match[1].toLowerCase()}` : '.bin'
}

/**
 * Write the bytes into a private temp directory, run `work`, and always remove
 * the directory. A cleanup failure only surfaces when the work itself succeeded.
 * @template T
 * @param {Uint8Array} bytes
 * @param {unknown} filename
 * @param {(file: string, dir: string) => Promise<T>} work
 * @returns {Promise<T>}
 */
async function withTempMedia(bytes, filename, work) {
  const dir = await mkdtemp(join(tmpdir(), TEMP_PREFIX))
  let failure
  try {
    await chmod(dir, 0o700).catch(() => {})
    const file = join(dir, `input${safeExtension(filename)}`)
    await writeFile(file, bytes, { mode: 0o600, flag: 'wx' })
    return await work(file, dir)
  } catch (error) {
    failure = error
    throw error
  } finally {
    try {
      await rm(dir, { recursive: true, force: true })
    } catch (cleanupError) {
      if (failure === undefined) throw cleanupError
    }
  }
}

/**
 * @param {unknown} error
 * @param {string} tool
 * @param {string} label
 * @param {string} command
 */
function toolStartError(error, tool, label, command) {
  const cause = error instanceof Error ? error : new Error(String(error))
  const code = /** @type {{ code?: string }} */ (cause).code
  if (code === 'ENOENT' || code === 'EACCES' || code === 'EPERM' || code === 'ENOTDIR') {
    return new MediaInspectError(
      'ERR_MEDIA_TOOL_MISSING',
      `${tool} is not available on the ComfyUI host (${code} while running "${command}"). `
        + 'Install ffmpeg, which provides ffmpeg and ffprobe, on the ComfyUI host; '
        + 'media inspection cannot be replaced with browser metadata.',
      cause,
    )
  }
  return new MediaInspectError('ERR_MEDIA_TOOL_FAILED', `Could not start ${label}: ${cause.message}`, cause)
}

/**
 * Run one binary without a shell, wait until it is gone, and cap its output.
 * On timeout or output overflow the child is killed and the promise only
 * settles after the process has closed (or after a short safety timer).
 * @param {ProcessRequest} request
 * @returns {Promise<{ code: number | null, signal: NodeJS.Signals | null, stdout: Buffer, stderr: string }>}
 */
function runProcess({ command, args, timeoutMs, maxStdoutBytes, tool, context }) {
  const label = context === undefined ? tool : `${tool} (${context})`
  return new Promise((resolve, reject) => {
    /** @type {import('node:child_process').ChildProcess} */
    let child
    try {
      child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], shell: false, windowsHide: true })
    } catch (error) {
      reject(toolStartError(error, tool, label, command))
      return
    }
    /** @type {Buffer[]} */
    const stdoutChunks = []
    let stdoutBytes = 0
    let stderr = ''
    /** @type {'timeout' | 'limit' | undefined} */
    let stopReason
    let settled = false
    /** @type {NodeJS.Timeout | undefined} */
    let timeoutTimer
    /** @type {NodeJS.Timeout | undefined} */
    let killTimer

    const clearTimers = () => {
      if (timeoutTimer !== undefined) clearTimeout(timeoutTimer)
      if (killTimer !== undefined) clearTimeout(killTimer)
      timeoutTimer = undefined
      killTimer = undefined
    }

    /** @param {Error} error */
    const fail = error => {
      if (settled) return
      settled = true
      clearTimers()
      reject(error)
    }

    const failureFor = reason => reason === 'timeout'
      ? new MediaInspectError('ERR_MEDIA_TIMEOUT', `${label} timed out after ${timeoutMs} ms.`)
      : new MediaInspectError('ERR_MEDIA_OUTPUT_LIMIT', `${label} produced more than ${maxStdoutBytes} bytes of output.`)

    /** @param {'timeout' | 'limit'} reason */
    const stop = reason => {
      if (settled || stopReason !== undefined) return
      stopReason = reason
      try {
        child.kill('SIGKILL')
      } catch {
        // The process already exited; the close event still settles the promise.
      }
      // The child has been sent SIGKILL; never leave the caller hanging if the
      // close event somehow does not arrive.
      killTimer = setTimeout(() => fail(failureFor(reason)), 1000)
    }

    timeoutTimer = setTimeout(() => stop('timeout'), timeoutMs)

    child.stdout?.on('data', chunk => {
      if (settled) return
      stdoutBytes += chunk.length
      if (stdoutBytes > maxStdoutBytes) {
        stop('limit')
        return
      }
      stdoutChunks.push(chunk)
    })
    child.stderr?.on('data', chunk => {
      if (stderr.length < STDERR_SNIPPET_BYTES) stderr += chunk.toString('utf8')
    })
    child.on('error', error => {
      fail(toolStartError(error, tool, label, command))
    })
    child.on('close', (code, signal) => {
      if (settled) return
      if (stopReason !== undefined) {
        fail(failureFor(stopReason))
        return
      }
      settled = true
      clearTimers()
      resolve({
        code,
        signal,
        stdout: Buffer.concat(stdoutChunks),
        stderr: stderr.slice(0, STDERR_SNIPPET_BYTES),
      })
    })
  })
}

/**
 * Keep only a short, single-line stderr excerpt with the temporary path removed.
 * @param {string} stderr
 * @param {string} file
 * @param {string} dir
 */
function describeFailure(stderr, file, dir) {
  let text = typeof stderr === 'string' ? stderr : ''
  text = text.split(file).join('input').split(dir).join('.')
  text = text.replace(/[\u0000-\u001f\u007f]+/gu, ' ').replace(/\s+/gu, ' ').trim()
  if (text.length > ERROR_DETAIL_MAX) text = `${text.slice(0, ERROR_DETAIL_MAX)}...`
  return text
}

/** @param {unknown} value @returns {number | undefined} */
function finiteNumber(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return undefined
}

/** @param {unknown} value @returns {number | undefined} */
function ratioNumber(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined
  const text = String(value)
  if (text.includes('/')) {
    const [numeratorText, denominatorText] = text.split('/')
    const numerator = Number(numeratorText)
    const denominator = Number(denominatorText)
    if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0) return undefined
    const result = numerator / denominator
    return Number.isFinite(result) && result > 0 ? result : undefined
  }
  const result = Number(text)
  return Number.isFinite(result) && result > 0 ? result : undefined
}

/** @param {number} value @param {number} digits */
function roundTo(value, digits) {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

/** @param {unknown} value @returns {number | undefined} */
function positiveInteger(value) {
  const parsed = finiteNumber(value)
  if (parsed === undefined || parsed <= 0) return undefined
  const rounded = Math.round(parsed)
  return Math.abs(parsed - rounded) < 1e-6 && rounded > 0 ? rounded : undefined
}

/** @param {unknown[]} candidates @returns {number | undefined} */
function firstPositive(candidates) {
  for (const candidate of candidates) {
    const value = finiteNumber(candidate)
    if (value !== undefined && value > 0) return value
  }
  return undefined
}

/** @param {any} stream @returns {number | undefined} */
function streamFps(stream) {
  if (!stream || typeof stream !== 'object') return undefined
  return ratioNumber(stream.avg_frame_rate) ?? ratioNumber(stream.r_frame_rate)
}

/** @param {any} stream */
function isAttachedPicture(stream) {
  return stream?.disposition?.attached_pic === 1
}

/** @param {string[]} formatNames @param {string} majorBrand */
function isStillImageFormat(formatNames, majorBrand) {
  if (formatNames.some(name => name === 'image2' || name === 'image2pipe' || name === 'gif' || name === 'apng' || name.endsWith('_pipe'))) return true
  return majorBrand === 'avif' || majorBrand === 'avis' || majorBrand === 'heic' || majorBrand === 'mif1'
}

/**
 * @param {'image' | 'video' | 'audio'} kind
 * @param {string[]} formatNames
 * @param {string} majorBrand
 * @param {any} videoStream
 * @param {any} audioStream
 */
function mediaTypeFor(kind, formatNames, majorBrand, videoStream, audioStream) {
  if (kind === 'image') {
    if (majorBrand.startsWith('avif') || majorBrand.startsWith('avis')) return 'image/avif'
    const codec = String(videoStream?.codec_name ?? '').toLowerCase()
    if (codec === 'png') return 'image/png'
    if (codec === 'apng') return 'image/apng'
    if (codec === 'mjpeg' || codec === 'jpeg' || codec === 'jpegls') return 'image/jpeg'
    if (codec === 'webp') return 'image/webp'
    if (codec === 'gif') return 'image/gif'
    if (codec === 'bmp') return 'image/bmp'
    if (codec === 'tiff') return 'image/tiff'
    return 'application/octet-stream'
  }
  if (kind === 'video') {
    if (formatNames.includes('webm')) return 'video/webm'
    if (formatNames.includes('matroska')) return 'video/x-matroska'
    if (formatNames.includes('avi')) return 'video/x-msvideo'
    if (formatNames.includes('mpeg') || formatNames.includes('mpegvideo')) return 'video/mpeg'
    if (formatNames.includes('flv')) return 'video/x-flv'
    if (formatNames.includes('mov') || formatNames.includes('mp4')) {
      return majorBrand.startsWith('qt') ? 'video/quicktime' : 'video/mp4'
    }
    if (formatNames.includes('ogg')) return 'video/ogg'
    return 'application/octet-stream'
  }
  const codec = String(audioStream?.codec_name ?? '').toLowerCase()
  if (formatNames.includes('wav')) return 'audio/wav'
  if (formatNames.includes('flac') || codec === 'flac') return 'audio/flac'
  if (formatNames.includes('mp3') || codec === 'mp3') return 'audio/mpeg'
  if (formatNames.includes('ogg')) return 'audio/ogg'
  if (formatNames.includes('webm')) return 'audio/webm'
  if (formatNames.includes('mov') || formatNames.includes('mp4') || formatNames.includes('m4a')) return 'audio/mp4'
  if (codec === 'aac') return 'audio/aac'
  if (codec === 'opus') return 'audio/opus'
  return 'application/octet-stream'
}

/**
 * Turn ffprobe JSON into the stable MediaProbe shape plus the stream index of
 * the real video stream (used for `-map`).
 * @param {any} parsed
 * @param {number} size
 */
function summarizeProbe(parsed, size) {
  const format = parsed.format && typeof parsed.format === 'object' ? parsed.format : {}
  const streams = Array.isArray(parsed.streams) ? parsed.streams : []
  const videoStream = streams.find(stream => stream?.codec_type === 'video' && !isAttachedPicture(stream))
  const audioStream = streams.find(stream => stream?.codec_type === 'audio')
  if (videoStream === undefined && audioStream === undefined) {
    throw new MediaInspectError('ERR_MEDIA_INVALID', 'The input contains no audio or video stream that ffprobe can read.')
  }
  const formatNames = String(format.format_name ?? '').toLowerCase().split(',').map(name => name.trim()).filter(Boolean)
  const majorBrand = String(format.tags?.major_brand ?? '').trim().toLowerCase()
  const kind = videoStream !== undefined
    ? (audioStream === undefined && isStillImageFormat(formatNames, majorBrand) ? 'image' : 'video')
    : 'audio'
  const mediaType = mediaTypeFor(kind, formatNames, majorBrand, videoStream, audioStream)

  const hasVideo = videoStream !== undefined
  const hasAudio = audioStream !== undefined
  const fps = kind === 'video' ? streamFps(videoStream) : undefined
  const frameCount = kind === 'video' ? positiveInteger(videoStream?.nb_frames) : undefined
  let duration = firstPositive([format.duration, videoStream?.duration, audioStream?.duration])
  if (duration === undefined && fps !== undefined && frameCount !== undefined) duration = frameCount / fps
  if (kind === 'image') duration = undefined

  /** @type {MediaProbe} */
  const info = { kind, mediaType, size, hasVideo, hasAudio }
  const width = finiteNumber(videoStream?.width)
  const height = finiteNumber(videoStream?.height)
  if (width !== undefined && width > 0) info.width = Math.trunc(width)
  if (height !== undefined && height > 0) info.height = Math.trunc(height)
  if (duration !== undefined) info.duration = roundTo(duration, 3)
  if (fps !== undefined) info.fps = roundTo(fps, 3)
  if (kind === 'video' && typeof videoStream?.codec_name === 'string' && videoStream.codec_name !== '') {
    info.videoCodec = videoStream.codec_name
  }
  if (typeof audioStream?.codec_name === 'string' && audioStream.codec_name !== '') {
    info.audioCodec = audioStream.codec_name
  }
  if (frameCount !== undefined) info.frameCount = frameCount
  const bitRate = firstPositive([format.bit_rate, videoStream?.bit_rate, audioStream?.bit_rate])
  if (bitRate !== undefined) info.bitRate = Math.round(bitRate)
  return { info, videoStreamIndex: videoStream === undefined ? -1 : streams.indexOf(videoStream) }
}

/**
 * Probe one file on disk. Shared by probeMedia and extractVideoFrames so a
 * single temp file serves both steps.
 * @param {string} file
 * @param {string} dir
 * @param {ResolvedBaseOptions} config
 * @param {number} size
 */
async function probeFile(file, dir, config, size) {
  const args = ['-v', 'error', '-hide_banner', '-print_format', 'json', '-show_format', '-show_streams', file]
  const result = await runProcess({
    command: config.ffprobePath,
    args,
    timeoutMs: config.timeoutMs,
    maxStdoutBytes: PROBE_OUTPUT_LIMIT,
    tool: 'ffprobe',
  })
  if (result.code !== 0) {
    const detail = describeFailure(result.stderr, file, dir)
    throw new MediaInspectError(
      'ERR_MEDIA_INVALID',
      `ffprobe could not recognize the media content${detail === '' ? '' : `: ${detail}`}. `
        + 'The bytes may not be a supported image, audio, or video file.',
    )
  }
  /** @type {any} */
  let parsed
  try {
    parsed = JSON.parse(result.stdout.toString('utf8'))
  } catch {
    throw new MediaInspectError('ERR_MEDIA_INVALID', 'ffprobe returned output that is not valid JSON.')
  }
  if (!parsed || typeof parsed !== 'object' || !parsed.format || !Array.isArray(parsed.streams)) {
    throw new MediaInspectError('ERR_MEDIA_INVALID', 'ffprobe returned no format or stream information.')
  }
  return summarizeProbe(parsed, size)
}

/** @param {number} duration */
function maxSeekTime(duration) {
  const margin = Math.min(0.05, duration * 0.05)
  return Math.max(0, Math.floor((duration - margin) * 1000 + 1e-6) / 1000)
}

/** @param {number} value */
function roundMs(value) {
  return Math.round(value * 1000) / 1000
}

/** @param {number[]} times @param {number} duration */
function clampFrameTimes(times, duration) {
  const latest = maxSeekTime(duration)
  return times.map(time => Math.min(latest, Math.max(0, roundMs(time))))
}

/** @param {number} duration @param {number} count */
function pickFrameTimes(duration, count) {
  const latest = maxSeekTime(duration)
  const times = []
  for (let index = 0; index < count; index += 1) {
    // Midpoints of `count` equal slices of [10%, 85%]: evenly spread, strictly
    // increasing, and never on the first/last frames.
    const fraction = FIRST_FRAME_FRACTION
      + ((LAST_FRAME_FRACTION - FIRST_FRAME_FRACTION) * (index + 0.5)) / count
    times.push(Math.min(latest, Math.max(0, roundMs(duration * fraction))))
  }
  return times
}

/** @param {number | undefined} width */
function frameScaleFilter(width) {
  if (width !== undefined && width > MAX_FRAME_WIDTH) return `scale=${MAX_FRAME_WIDTH}:-2`
  if (width !== undefined) return 'scale=trunc(iw/2)*2:trunc(ih/2)*2'
  return `scale=w='min(${MAX_FRAME_WIDTH},iw)':h=-2`
}

/**
 * Extract one JPEG frame at an exact timeline position through a stdout pipe.
 * @param {string} file
 * @param {string} dir
 * @param {number} videoStreamIndex
 * @param {string} scaleFilter
 * @param {number} time
 * @param {ResolvedFrameOptions} config
 * @returns {Promise<VideoFrame>}
 */
async function extractFrame(file, dir, videoStreamIndex, scaleFilter, time, config) {
  const args = [
    '-hide_banner', '-loglevel', 'error', '-nostdin',
    '-ss', String(time),
    '-i', file,
    '-map', `0:${videoStreamIndex}`,
    '-frames:v', '1',
    '-vf', scaleFilter,
    '-q:v', FRAME_QUALITY,
    '-f', 'image2pipe',
    '-vcodec', 'mjpeg',
    'pipe:1',
  ]
  const result = await runProcess({
    command: config.ffmpegPath,
    args,
    timeoutMs: config.timeoutMs,
    maxStdoutBytes: config.maxFrameBytes,
    tool: 'ffmpeg',
    context: `frame at ${time}s`,
  })
  if (result.code !== 0) {
    const detail = describeFailure(result.stderr, file, dir)
    throw new MediaInspectError(
      'ERR_MEDIA_FRAME_FAILED',
      `ffmpeg could not extract a frame at ${time}s${detail === '' ? '' : `: ${detail}`}.`,
    )
  }
  const bytes = result.stdout
  if (bytes.length < 3 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
    throw new MediaInspectError('ERR_MEDIA_FRAME_FAILED', `ffmpeg did not produce a JPEG frame at ${time}s.`)
  }
  return { time, mediaType: 'image/jpeg', bytes: new Uint8Array(bytes) }
}

/**
 * Inspect raw media bytes with ffprobe and return a stable, JSON-serializable
 * summary. `filename` only selects a whitelisted temporary extension.
 *
 * @param {Uint8Array} bytes - non-empty image, audio, or video bytes.
 * @param {unknown} [filename] - hint used only for the temporary file extension.
 * @param {ProbeOptions} [options]
 * @returns {Promise<MediaProbe>}
 */
export async function probeMedia(bytes, filename, options = {}) {
  const config = resolveProbeOptions(options)
  requireMediaBytes(bytes, config.maxBytes)
  return await withTempMedia(bytes, filename, async (file, dir) => {
    const probed = await probeFile(file, dir, config, bytes.byteLength)
    return probed.info
  })
}

/**
 * Extract JPEG frames from raw video bytes. Without `options.times` the frames
 * are spread evenly between 10% and 85% of the timeline; explicit times are
 * clamped to the video and kept in caller order.
 *
 * @param {Uint8Array} bytes - video bytes with a video stream and a usable duration.
 * @param {unknown} [filename] - hint used only for the temporary file extension.
 * @param {FrameOptions} [options]
 * @returns {Promise<{ metadata: MediaProbe, frames: VideoFrame[] }>}
 */
export async function extractVideoFrames(bytes, filename, options = {}) {
  const config = resolveFrameOptions(options)
  requireMediaBytes(bytes, config.maxBytes)
  return await withTempMedia(bytes, filename, async (file, dir) => {
    const { info: metadata, videoStreamIndex } = await probeFile(file, dir, config, bytes.byteLength)
    if (metadata.kind !== 'video' || !metadata.hasVideo || videoStreamIndex < 0) {
      throw new MediaInspectError(
        'ERR_MEDIA_NOT_VIDEO',
        `Expected a video with a video stream, but the input was detected as ${metadata.kind}.`,
      )
    }
    const duration = metadata.duration
    if (duration === undefined || !Number.isFinite(duration) || duration <= 0) {
      throw new MediaInspectError(
        'ERR_MEDIA_NO_DURATION',
        'The video has no usable duration, so frames cannot be placed on its timeline.',
      )
    }
    const times = config.times !== undefined
      ? clampFrameTimes(config.times, duration)
      : pickFrameTimes(duration, config.count)
    const scaleFilter = frameScaleFilter(metadata.width)
    /** @type {VideoFrame[]} */
    const frames = []
    for (const time of times) {
      frames.push(await extractFrame(file, dir, videoStreamIndex, scaleFilter, time, config))
    }
    return { metadata, frames }
  })
}
