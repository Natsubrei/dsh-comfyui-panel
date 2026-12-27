import { createHash } from 'node:crypto'
import { installedFrontendVersion } from './service.js'

/** @param {URL} url */
const addressOf = url => url.origin + url.pathname.replace(/\/+$/u, '')
/** @param {URL} url */
const idOf = url => createHash('sha256').update(addressOf(url)).digest('hex')
/** @param {URL} url */
const sensitive = url => !!(url.username || url.password || /[?#]/u.test(url.href))

/** @param {unknown} value */
function parseAddress(value) {
  if (typeof value !== 'string' || value.length > 2048 || !/^https?:\/\/[^/]/iu.test(value)
    || /[\\\s?#]/u.test(value) || !URL.canParse(value)) return null
  const url = new URL(value)
  return sensitive(url) || url.port === '0' ? null : url
}

/** @param {string} code @param {number} [status] */
const failure = (code, status = 400) => Response.json({ ok: false, error: code }, { status })

/** @param {URL} url */
async function probe(url) {
  const start = performance.now()
  const response = await fetch(`${addressOf(url)}/system_stats`, {
    redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(5000),
  })
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    return null
  }
  // Limit decoded bytes even when the upstream streams a compressed body.
  const reader = response.body.getReader()
  const chunks = []
  let size = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > 512 * 1024) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  const data = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  const backend = data?.system?.comfyui_version
  if (typeof backend !== 'string' || !backend.trim() || backend.length > 80) return null
  const device = data.devices?.[0]?.name ?? data.devices?.[0]?.type
  return {
    ok: true, id: idOf(url), backend, frontend: installedFrontendVersion(data)?.slice(0, 80) ?? null,
    device: typeof device === 'string' ? device.slice(0, 160) : null,
    latencyMs: Math.round(performance.now() - start),
  }
}

/** @param {any} ctx @param {URL} upstream @param {boolean} configured */
export function createConnection(ctx, upstream, configured) {
  const entry = ctx.fiber?.entry
  const editor = ctx.get('configEditor')
  const view = {
    address: sensitive(upstream) ? upstream.origin : addressOf(upstream),
    editable: !configured && !sensitive(upstream) && !!entry && typeof editor?.edit === 'function',
    id: idOf(upstream),
  }
  let saving = false

  /** @param {any} body */
  async function handle(body) {
    const save = body?.action === 'connect'
    if (!save && body?.action !== 'probe') return failure('invalid_action')
    if (save && !view.editable) return failure('read_only', 403)
    if (save && body.expectedId !== view.id) return failure('stale', 409)
    if (save && saving) return failure('busy', 409)
    const url = parseAddress(body.address)
    if (!url) return failure('invalid_address')
    if (!['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname) && body.trusted !== true) {
      return failure('trust_required', 403)
    }
    if (save) saving = true
    try {
      const result = await probe(url).catch(error => error instanceof SyntaxError ? null : undefined)
      if (result === undefined) return failure('unreachable', 502)
      if (result === null) return failure('invalid_response', 502)
      if (!save || result.id === view.id) return Response.json(result)
      // Check again under the editor's write lock. Another tab may have saved during the probe.
      let stale = false
      try {
        await editor.edit(entry, current => {
          const previous = parseAddress(current.upstream ?? 'http://127.0.0.1:8188')
          if (!previous || idOf(previous) !== view.id || current.supervise?.enabled || current.forwardAuthorization) {
            stale = true
            throw new Error('Connection settings changed')
          }
          return { ...current, upstream: addressOf(url), connectionBase: current.connectionBase ?? view.id }
        })
      } catch {
        return stale ? failure('stale', 409) : failure('save_failed', 500)
      }
      return Response.json(result)
    } finally {
      if (save) saving = false
    }
  }
  return { view, handle }
}
