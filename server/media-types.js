/** One filename-based media table shared by output listing, inputs and previews. */

export const MEDIA_EXTENSIONS = Object.freeze({
  image: Object.freeze(['png', 'jpg', 'jpeg', 'webp', 'gif', 'apng', 'avif']),
  video: Object.freeze(['mp4', 'webm', 'mkv', 'mov', 'avi']),
  audio: Object.freeze(['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac']),
})

const MEDIA_BY_EXTENSION = new Map([
  ['png', ['image', 'image/png']],
  ['jpg', ['image', 'image/jpeg']],
  ['jpeg', ['image', 'image/jpeg']],
  ['webp', ['image', 'image/webp']],
  ['gif', ['image', 'image/gif']],
  ['apng', ['image', 'image/apng']],
  ['avif', ['image', 'image/avif']],
  ['mp4', ['video', 'video/mp4']],
  ['webm', ['video', 'video/webm']],
  ['mkv', ['video', 'video/x-matroska']],
  ['mov', ['video', 'video/quicktime']],
  ['avi', ['video', 'video/x-msvideo']],
  ['mp3', ['audio', 'audio/mpeg']],
  ['wav', ['audio', 'audio/wav']],
  ['ogg', ['audio', 'audio/ogg']],
  ['flac', ['audio', 'audio/flac']],
  ['m4a', ['audio', 'audio/mp4']],
  ['aac', ['audio', 'audio/aac']],
])

/** @param {unknown} filename */
export function mediaFromFilename(filename) {
  if (typeof filename !== 'string') return undefined
  const match = /\.([a-z0-9]+)$/iu.exec(filename)
  if (!match) return undefined
  const found = MEDIA_BY_EXTENSION.get(match[1].toLowerCase())
  return found ? { kind: found[0], mediaType: found[1] } : undefined
}

/** @param {unknown} filename
 * @param {'image' | 'video' | 'audio'} [kind] */
export function mediaKindMatches(filename, kind) {
  const media = mediaFromFilename(filename)
  return media !== undefined && (kind === undefined || media.kind === kind)
}

/** @param {unknown} kind */
export function isMediaKind(kind) {
  return kind === 'image' || kind === 'video' || kind === 'audio'
}
