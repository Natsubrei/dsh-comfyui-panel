import { createHash } from 'node:crypto'
import { fromBufferPromise } from 'yauzl'

export const MAX_WORKFLOW_BYTES = 12_000_000
const TYPES = ['ComfyWorkflows', 'Workflows']
export const SORTS = ['Most Downloaded', 'Highest Rated', 'Newest']
const ORIGIN = 'https://civitai.com'
const PAGE_SIZE = 12

/** @param {any} model */
function isWorkflow(model) {
  return TYPES.includes(model?.type) && model.nsfw === false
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
    if ([401, 403].includes(response.status)) throw new Error('Civitai requires access. Configure CIVITAI_API_KEY in DSH or download from the source and select a local file.')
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

/** Only return display metadata. In particular, never follow a server-provided nextPage or download URL.
 * @param {{query?: string, cursor?: string, sort?: string}} options @param {AbortSignal} signal */
export async function searchCivitai({ query = '', cursor = '', sort = SORTS[0] }, signal) {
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
  for (const model of data.items.slice(0, PAGE_SIZE)) {
    const version = model?.modelVersions?.[0]
    if (!isWorkflow(model) || !Number.isSafeInteger(model.id) || !Number.isSafeInteger(version?.id)) continue
    const file = primaryFile(version)
    items.push({
      name: String(model.name).slice(0, 160), author: String(model.creator?.username ?? '').slice(0, 80),
      base: String(version.baseModel ?? '').slice(0, 80), versionId: version.id,
      url: `${ORIGIN}/models/${model.id}?modelVersionId=${version.id}`,
      downloads: Number(model.stats?.downloadCount) || 0, likes: Number(model.stats?.thumbsUpCount) || 0,
      format: file?.name.split('.').pop().toUpperCase() ?? null,
      sizeKB: Number(file?.sizeKB) || 0,
    })
  }
  const next = String(data.metadata?.nextCursor ?? '')
  return { items, nextCursor: next && next !== cursor && next.length <= 512 ? next : null }
}

/** Resolve credentials only for a verified workflow and only on the first request.
 * @param {number} versionId @param {() => Promise<string | undefined>} resolveKey @param {AbortSignal} signal */
export async function downloadCivitai(versionId, resolveKey, signal) {
  if (!Number.isSafeInteger(versionId) || versionId <= 0) throw new Error('Expected a Civitai workflow versionId')
  signal = AbortSignal.any([signal, AbortSignal.timeout(25_000)])
  const version = await metadata(new URL(`/api/v1/model-versions/${versionId}`, ORIGIN), signal)
  const file = primaryFile(version)
  if (version?.id !== versionId || !isWorkflow(version.model) || !file) throw new Error('Expected a public Civitai workflow with a JSON or ZIP file')
  if (file.sizeKB * 1024 > MAX_WORKFLOW_BYTES) throw new Error('Workflow file exceeds 12 MB')
  const key = await resolveKey()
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
    if (url.protocol !== 'https:' || url.port || url.username || url.password || !['civitai.com', 'b2.civitai.com'].includes(url.hostname)) throw new Error('Unsupported Civitai download host')
  }
  throw new Error('Too many Civitai redirects')
}

/** @param {any} graph */
export function validateWorkflow(graph) {
  if (!Array.isArray(graph?.nodes) || graph.nodes.length > 5000 || !graph.nodes.every(node =>
    node && (Number.isSafeInteger(node.id) || typeof node.id === 'string') && typeof node.type === 'string' && node.type.trim() && node.type.length <= 256)) {
    throw new Error('Expected ComfyUI UI workflow JSON with at most 5000 nodes')
  }
  if (new Set(graph.nodes.map(node => node.type)).size > 256) throw new Error('Too many node types')
  return graph
}

/** Read workflow candidates in memory only. Never extract paths, load code or execute a graph.
 * @param {Buffer} bytes @param {string} name @param {AbortSignal} signal */
export async function readWorkflows(bytes, name, signal) {
  if (bytes.length > MAX_WORKFLOW_BYTES) throw new Error('Workflow file exceeds 12 MB')
  const parse = data => validateWorkflow(JSON.parse(data.toString('utf8').replace(/^\uFEFF/u, '')))
  if (!bytes.subarray(0, 2).equals(Buffer.from('PK'))) {
    try { return [{ name, workflow: parse(bytes) }] } catch { throw new Error('Expected a ComfyUI UI workflow JSON or ZIP') }
  }
  const zip = await fromBufferPromise(bytes, { lazyEntries: true })
  const items = []
  let remaining = MAX_WORKFLOW_BYTES
  try {
    if (zip.entryCount > 256) throw new Error('Too many ZIP entries')
    for await (const entry of zip.eachEntry()) {
      signal.throwIfAborted()
      if (!/\.json$/iu.test(entry.fileName) || entry.fileName.startsWith('__MACOSX/')) continue
      if (entry.uncompressedSize > remaining || items.length >= 32) throw new Error('ZIP exceeds 12 MB of JSON or 32 workflows')
      const stream = await zip.openReadStreamPromise(entry)
      const chunks = []
      for await (const chunk of stream) {
        signal.throwIfAborted()
        remaining -= chunk.length
        if (remaining < 0) throw new Error('ZIP exceeds 12 MB of JSON')
        chunks.push(chunk)
      }
      try { items.push({ name: entry.fileName, workflow: parse(Buffer.concat(chunks)) }) } catch { /* Config or API prompt. */ }
    }
  } finally { zip.close() }
  if (!items.length) throw new Error('ZIP contains no ComfyUI UI workflow JSON')
  return items
}
