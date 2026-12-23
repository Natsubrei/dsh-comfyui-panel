import { createHash } from 'node:crypto'
import { extname } from 'node:path'

const MEDIA_TYPES = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.gif', 'image/gif'],
  ['.apng', 'image/apng'],
  ['.avif', 'image/avif'],
  ['.mp4', 'video/mp4'],
  ['.webm', 'video/webm'],
  ['.mkv', 'video/x-matroska'],
  ['.mov', 'video/quicktime'],
  ['.avi', 'video/x-msvideo'],
])

/**
 * The MIME type one saved output filename stands for, if any. This is the one
 * list that decides both which history entries are shown and which filenames
 * the Outputs page may delete.
 * @param {unknown} filename - a bare filename or path from a history descriptor.
 * @returns {string | undefined} the media type, or undefined for non-media names.
 */
export function outputMediaType(filename) {
  return typeof filename === 'string' ? MEDIA_TYPES.get(extname(filename).toLowerCase()) : undefined
}

/** @typedef {{ id: string, filename: string, subfolder: string, type: 'output' | 'temp', kind: 'image' | 'video', mediaType: string }} RunOutput */

/**
 * List image and video descriptors from one history entry in first-seen order.
 * ComfyUI SaveVideo uses `images`. Video Helper Suite uses `gifs` and may
 * report an encoding preset as `format`, so use the filename for the MIME type.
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
    for (const field of ['images', 'gifs', 'videos']) {
      const descriptors = output?.[field]
      if (!Array.isArray(descriptors)) continue
      for (const descriptor of descriptors) {
        const { filename, type } = descriptor ?? {}
        if (type !== 'output' && type !== 'temp') continue
        if (typeof filename !== 'string') continue
        const mediaType = outputMediaType(filename)
        if (!mediaType) continue
        const subfolder = typeof descriptor.subfolder === 'string' ? descriptor.subfolder : ''
        const key = JSON.stringify([type, subfolder, filename])
        if (seen.has(key)) continue
        seen.add(key)
        items.push({
          id: createHash('sha256').update(key).digest('base64url'),
          filename,
          subfolder,
          type,
          kind: mediaType.startsWith('video/') ? 'video' : 'image',
          mediaType,
        })
      }
    }
  }
  return items
}
