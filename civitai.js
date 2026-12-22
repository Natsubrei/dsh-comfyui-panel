import { createHash } from 'node:crypto'
import { MAX_WORKFLOW_BYTES } from './workflow-file.js'

const TYPES = ['ComfyWorkflows', 'Workflows']
export const SORTS = ['Most Downloaded', 'Highest Rated', 'Newest']
const ORIGIN = 'https://civitai.com'
const PAGE_SIZE = 48
const ADULT_NSFW_MASK = 4 | 8 | 16 | 32
const ADULT_TAG_RE = /nsfw|uncensored|nude|lewd|porn|hentai|erotic/i
const ADULT_NAME_RE = /nsfw|uncensored|nude|lewd|porn|hentai|erotic|无码|成人/i
const R2_DELIVERY_HOST = /^civitai-delivery-worker-prod\.[0-9a-f]+\.r2\.cloudflarestorage\.com$/i

export class CivitaiAccessError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message)
    this.name = 'CivitaiAccessError'
    this.code = 'civitai_access'
  }
}

/** @param {any} model */
function isWorkflowType(model) {
  return TYPES.includes(model?.type)
}

/** @param {any} model */
function isSafeModel(model) {
  if (!model || model.nsfw === true) return false
  if (!Number.isInteger(model.nsfwLevel) || (model.nsfwLevel & ADULT_NSFW_MASK) !== 0) return false
  if (Array.isArray(model.tags) && model.tags.some(t => ADULT_TAG_RE.test(String(t)))) return false
  if (ADULT_NAME_RE.test(String(model.name || ''))) return false
  return true
}

/** @param {any} version */
function isSafeDownload(version) {
  const model = version?.model
  if (!isWorkflowType(model) || model.nsfw !== false) return false
  if (Number.isInteger(version.nsfwLevel) && (version.nsfwLevel & ADULT_NSFW_MASK) !== 0) return false
  if (Number.isInteger(model.nsfwLevel) && (model.nsfwLevel & ADULT_NSFW_MASK) !== 0) return false
  if (Array.isArray(model.tags) && model.tags.some(t => ADULT_TAG_RE.test(String(t)))) return false
  if (ADULT_NAME_RE.test(String(model.name || ''))) return false
  return true
}

/** @param {string} hostname */
function isAllowedDownloadHost(hostname) {
  return hostname === 'civitai.com' || hostname === 'b2.civitai.com' || R2_DELIVERY_HOST.test(hostname)
}

/** @param {any} version */
function primaryFile(version) {
  if (!Array.isArray(version?.files)) return null
  const file = version.files.find(item => item?.primary === true) ?? version.files[0]
  return typeof file?.name === 'string' && /\.(json|zip)$/iu.test(file.name) ? file : null
}

/** Bound actual bytes too, including responses with compression or no Content-Length.
 * @param {Response} response @returns {Promise<Buffer>} */
async function readBytes(response) {
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > MAX_WORKFLOW_BYTES) {
    await response.body?.cancel()
    if ([401, 403].includes(response.status)) throw new CivitaiAccessError('Civitai requires access. Configure CIVITAI_API_KEY in DSH or download from the source and select a local file.')
    if (!response.ok) throw new Error(`Civitai HTTP ${response.status}`)
    throw new Error('Empty response or file larger than 12 MB')
  }
  const chunks = []
  let total = 0
  for await (const chunk of response.body) {
    total += chunk.byteLength
    if (total > MAX_WORKFLOW_BYTES) throw new Error('Civitai response exceeds 12 MB')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, total)
}

/** @param {URL} url @param {AbortSignal} signal */
async function metadata(url, signal) {
  const bytes = await readBytes(await fetch(url, { signal, redirect: 'error' }))
  try { return JSON.parse(bytes.toString()) } catch { throw new Error('Invalid Civitai response') }
}

/** Civitai descriptions contain HTML. Keep only bounded text for React text nodes.
 * @param {unknown} value */
function descriptionText(value) {
  if (typeof value !== 'string') return ''
  const entities = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' }
  const text = value.slice(0, 32768)
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/giu, '')
    .replace(/<\/?(?:br|p|li|div|h[1-6])\b[^<>]*>/giu, '\n')
    .replace(/<[^<>]*>/gu, '')
    .replace(/&(amp|quot|apos|lt|gt|nbsp|#\d{1,7}|#x[\da-f]{1,6});/giu, (_, key) => {
      if (!key.startsWith('#')) return entities[key.toLowerCase()]
      const code = Number(key.slice(1).replace(/^x/iu, '0x'))
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    })
    .replace(/[^\S\n]+/gu, ' ').replace(/ *\n[ \n]*/gu, '\n').trim()
  return text.length > 4096 ? `${text.slice(0, 4096)}…` : text
}

/** Only return display metadata. In particular, never follow a server-provided nextPage or download URL.
 * @param {{query?: string, cursor?: string, sort?: string}} options @param {AbortSignal} signal
 * @param {boolean} [withDescription] - only the panel needs author prose. */
export async function searchCivitai({ query = '', cursor = '', sort = SORTS[0] }, signal, withDescription = false) {
  if (typeof query !== 'string' || query.length > 120 || typeof cursor !== 'string' || cursor.length > 512 || !SORTS.includes(sort)) throw new Error('Invalid Civitai search')
  const url = new URL('/api/v1/models', ORIGIN)
  for (const type of TYPES) url.searchParams.append('types', type)
  url.searchParams.set('nsfw', 'false')
  url.searchParams.set('limit', String(PAGE_SIZE))
  url.searchParams.set('sort', sort)
  if (query.trim()) url.searchParams.set('query', query.trim())
  if (cursor) url.searchParams.set('cursor', cursor)
  const data = await metadata(url, AbortSignal.any([signal, AbortSignal.timeout(15_000)]))
  if (!Array.isArray(data?.items)) throw new Error('Invalid Civitai results')
  const items = []
  let hidden = 0
  for (const model of data.items.slice(0, PAGE_SIZE)) {
    const version = model?.modelVersions?.[0]
    if (!isWorkflowType(model) || !Number.isSafeInteger(model.id) || !Number.isSafeInteger(version?.id)) continue
    if (!isSafeModel(model)) {
      hidden += 1
      continue
    }
    const file = primaryFile(version)
    const cover = Array.isArray(version.images) && version.images.find(image => image?.type === 'image' && image.nsfwLevel === 1
      && typeof image.url === 'string' && image.url.length < 2048 && /^https:\/\/image\.civitai\.com\/[\w-]+\/[\w-]+\/original=true\//u.test(image.url))
    items.push({
      ...(withDescription && { description: descriptionText(model.description) || descriptionText(version.description) }),
      ...(cover && { thumbnail: cover.url.replace('/original=true/', '/width=320/') }),
      name: String(model.name).slice(0, 160), author: String(model.creator?.username ?? '').slice(0, 80),
      base: String(version.baseModel ?? '').slice(0, 80), versionId: version.id,
      url: `${ORIGIN}/models/${model.id}?modelVersionId=${version.id}`,
      downloads: Number(model.stats?.downloadCount) || 0,
      format: file?.name.split('.').pop().toUpperCase() ?? null,
      sizeKB: Number(file?.sizeKB) || 0,
    })
  }
  const next = String(data.metadata?.nextCursor ?? '')
  return { items, nextCursor: next && next !== cursor && next.length <= 512 ? next : null, hidden }
}

/** Resolve credentials only for a verified workflow and only on the first request.
 * @param {number} versionId @param {() => Promise<string | undefined>} resolveKey @param {AbortSignal} signal */
export async function downloadCivitai(versionId, resolveKey, signal) {
  if (!Number.isSafeInteger(versionId) || versionId <= 0) throw new Error('Expected a Civitai workflow versionId')
  signal = AbortSignal.any([signal, AbortSignal.timeout(25_000)])
  const version = await metadata(new URL(`/api/v1/model-versions/${versionId}`, ORIGIN), signal)
  const file = primaryFile(version)
  if (version?.id !== versionId || !isSafeDownload(version) || !file) throw new Error('Expected a public Civitai workflow with a JSON or ZIP file')
  if (file.sizeKB * 1024 > MAX_WORKFLOW_BYTES) throw new Error('Workflow file exceeds 12 MB')
  const key = await resolveKey()
  if (key && !/^[!-~]+$/u.test(key)) throw new Error('Invalid CIVITAI_API_KEY in DSH')
  let url = new URL(`/api/download/models/${versionId}`, ORIGIN)
  for (let hop = 0; hop < 4; hop++) {
    const headers = !hop && key ? { Authorization: `Bearer ${key}` } : {}
    const response = await fetch(url, { signal, headers, redirect: 'manual' })
    if (![301, 302, 303, 307, 308].includes(response.status)) {
      const bytes = await readBytes(response)
      const hash = file.hashes?.SHA256
      if (hash && createHash('sha256').update(bytes).digest('hex') !== String(hash).toLowerCase()) throw new Error('Civitai file checksum mismatch')
      return { name: file.name, bytes }
    }
    await response.body?.cancel()
    const location = response.headers.get('location')
    if (!location || !URL.canParse(location, url)) throw new Error('Invalid Civitai redirect')
    url = new URL(location, url)
    if (url.protocol !== 'https:' || url.port || url.username || url.password || !isAllowedDownloadHost(url.hostname)) throw new Error('Unsupported Civitai download host')
  }
  throw new Error('Too many Civitai redirects')
}
