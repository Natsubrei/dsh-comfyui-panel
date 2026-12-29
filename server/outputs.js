import { createHash } from 'node:crypto'
import { mediaFromFilename } from './media-types.js'

/**
 * The MIME type one saved output filename stands for, if any. This is the one
 * list that decides both which history entries are shown and which filenames
 * the Outputs page may delete.
 * @param {unknown} filename - a bare filename or path from a history descriptor.
 * @returns {string | undefined} the media type, or undefined for non-media names.
 */
export function outputMediaType(filename) {
  return typeof filename === 'string' ? mediaFromFilename(filename)?.mediaType : undefined
}

/**
 * The media kind one saved output filename stands for.
 * @param {unknown} filename - a bare filename from a history descriptor.
 * @returns {'image' | 'video' | 'audio' | undefined} the media kind.
 */
export function outputMediaKind(filename) {
  if (typeof filename !== 'string') return undefined
  const kind = mediaFromFilename(filename)?.kind
  return /** @type {'image' | 'video' | 'audio' | undefined} */ (kind)
}

/**
 * Whether a filename is an output image, excluding video and audio formats.
 * @param {unknown} filename
 */
export function isOutputImage(filename) {
  return outputMediaKind(filename) === 'image'
}

/** @typedef {{ id: string, filename: string, subfolder: string, type: 'output' | 'temp', kind: 'image' | 'video' | 'audio', mediaType: string }} RunOutput */

/** History fields that can carry saved output media. */
const OUTPUT_MEDIA_FIELDS = ['images', 'gifs', 'videos', 'audio', 'audios', 'audio_files']

/**
 * List image, video, and audio descriptors from one history entry in first-seen
 * order. ComfyUI SaveVideo uses `images`; Video Helper Suite uses `gifs` and may
 * report an encoding preset as `format`; audio nodes use `audio`, `audios`, or
 * `audio_files`. Filenames decide both the media kind and the MIME type.
 * @param {{ outputs?: unknown } | null | undefined} history - history entry or tracked run.
 * @returns {RunOutput[]}
 */
export function listRunOutputs(history) {
  const outputs = history?.outputs
  if (!outputs || typeof outputs !== 'object' || Array.isArray(outputs)) return []
  /** @type {RunOutput[]} */
  const items = []
  const seen = new Set()
  for (const output of Object.values(outputs)) {
    for (const field of OUTPUT_MEDIA_FIELDS) {
      const descriptors = output?.[field]
      if (!Array.isArray(descriptors)) continue
      for (const descriptor of descriptors) {
        const { filename, type } = descriptor ?? {}
        if (type !== 'output' && type !== 'temp') continue
        if (typeof filename !== 'string') continue
        const media = mediaFromFilename(filename)
        if (!media) continue
        const kind = /** @type {'image' | 'video' | 'audio'} */ (media.kind)
        const subfolder = typeof descriptor.subfolder === 'string' ? descriptor.subfolder : ''
        const key = JSON.stringify([type, subfolder, filename])
        if (seen.has(key)) continue
        seen.add(key)
        items.push({
          id: createHash('sha256').update(key).digest('base64url'),
          filename,
          subfolder,
          type,
          kind,
          mediaType: media.mediaType,
        })
      }
    }
  }
  return items
}
