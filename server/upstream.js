import { MAX_OUTPUT_IMAGE_BYTES, OUTPUT_IMAGE_TIMEOUT_MS } from './execution-outputs.js'

/** @param {URL} upstream */
export function createUpstream(upstream) {
  const basePath = upstream.pathname.replace(/\/+$/, '')
  function targetUrl(path) {
    const target = new URL(upstream.href)
    const queryIndex = path.indexOf('?')
    target.pathname = basePath + (queryIndex === -1 ? path : path.slice(0, queryIndex))
    target.search = queryIndex === -1 ? '' : path.slice(queryIndex)
    return target
  }

  /**
   * Request one path on the ComfyUI upstream and decode its JSON body.
   * @param path - path below the upstream root, e.g. `/system_stats`; it may carry a query string.
   * @param timeoutMs - abort budget in milliseconds.
   * @param init - extra fetch options.
   * @returns {Promise<{ok: boolean, status: number, data: any, error?: string}>} the outcome; `error` is set only on a transport failure.
   */
  async function fetchJson(path, timeoutMs, init = {}) {
    const target = targetUrl(path)
    const deadline = AbortSignal.timeout(timeoutMs)
    const signal = init.signal == null ? deadline : AbortSignal.any([deadline, init.signal])
    const response = await fetch(target, { ...init, signal })
    const text = await response.text()
    let data
    try {
      data = text.length === 0 ? null : JSON.parse(text)
    } catch {
      data = text
    }
    return { ok: response.ok, status: response.status, data }
  }

  /**
   * Request one binary path (with its query) from the ComfyUI upstream.
   * @param path - path and query below the upstream root, e.g. `/view?filename=a.png`.
   * @param {AbortSignal} [signal] - caller cancellation in addition to the fetch budget.
   * @returns {Promise<{ok: boolean, status: number, bytes?: Uint8Array, mediaType?: string, error?: string}>} the outcome; `error` is set when the body was refused.
   */
  async function fetchBytes(path, signal, maxBytes = MAX_OUTPUT_IMAGE_BYTES) {
    const target = targetUrl(path)
    const budget = AbortSignal.timeout(OUTPUT_IMAGE_TIMEOUT_MS)
    const response = await fetch(target, { signal: signal === undefined ? budget : AbortSignal.any([signal, budget]) })
    if (!response.ok) return { ok: false, status: response.status, error: `HTTP ${response.status}` }
    const declared = Number(response.headers.get('content-length') ?? '')
    if (Number.isFinite(declared) && declared > maxBytes) {
      return { ok: false, status: response.status, error: `the file is larger than the ${maxBytes / (1024 * 1024)} MB cap` }
    }
    const reader = response.body?.getReader()
    if (reader === undefined) return { ok: false, status: response.status, error: 'the image response had no body' }
    /** @type {Uint8Array[]} */
    const chunks = []
    let total = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => {})
        return { ok: false, status: response.status, error: `the file is larger than the ${maxBytes / (1024 * 1024)} MB cap` }
      }
      chunks.push(value)
    }
    const bytes = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
      bytes.set(chunk, offset)
      offset += chunk.byteLength
    }
    const mediaType = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
    return { ok: true, status: response.status, bytes, mediaType }
  }

  return { fetchJson, fetchBytes }
}
