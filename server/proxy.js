/**
 * ComfyUI HTTP and WebSocket proxy, plus credential redaction for upstream.
 */
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import tls from 'node:tls'

const DSH_AUTH_COOKIE = /^dsh-auth(?:-|$)/iu

/**
 * Remove DSH admission cookies from one Cookie header value.
 * @param {string | undefined} value - the raw Cookie header.
 * @returns {string} the header with those cookies removed; empty when none remain.
 */
export function redactCookieHeader(value) {
  if (typeof value !== 'string' || value.length === 0) return ''
  return value.split(';').map(part => part.trim()).filter(part => {
    if (part.length === 0) return false
    const name = part.split('=')[0].trim()
    return !DSH_AUTH_COOKIE.test(name)
  }).join('; ')
}

/**
 * Copy request headers for the upstream, without DSH admission cookies.
 * Authorization is dropped unless `forwardAuthorization` is set, so a DSH
 * bearer is not sent to ComfyUI by default. ComfyUI session cookies still cross.
 * @param {import('node:http').IncomingHttpHeaders} headers - the browser's headers.
 * @param {{ forwardAuthorization?: boolean }} [options]
 * @returns {import('node:http').OutgoingHttpHeaders} headers safe to forward.
 */
function redactUpstreamHeaders(headers, options = {}) {
  /** @type {import('node:http').OutgoingHttpHeaders} */
  const out = { ...headers }
  const cookie = out.cookie
  if (typeof cookie === 'string') {
    const next = redactCookieHeader(cookie)
    if (next.length === 0) delete out.cookie
    else out.cookie = next
  } else if (Array.isArray(cookie)) {
    const next = cookie.map(part => redactCookieHeader(part)).filter(part => part.length > 0)
    if (next.length === 0) delete out.cookie
    else out.cookie = next
  }
  if (options.forwardAuthorization !== true) {
    delete out.authorization
    delete out.Authorization
  }
  // Hop-by-hop: a proxy credential is for the proxy, not for ComfyUI.
  delete out['proxy-authorization']
  delete out['Proxy-Authorization']
  return out
}

/**
 * Copy a WebSocket handshake's raw headers, without DSH admission cookies.
 * Host, Origin, and Referer are dropped here; the caller sets Host itself.
 * Authorization is dropped unless `forwardAuthorization` is set.
 * @param {string[]} rawHeaders - Node's `rawHeaders` pairs.
 * @param {{ forwardAuthorization?: boolean }} [options]
 * @returns {string[]} pairs safe to forward.
 */
export function redactRawHeaderPairs(rawHeaders, options = {}) {
  /** @type {string[]} */
  const pairs = []
  for (let index = 0; index < rawHeaders.length; index += 2) {
    const name = rawHeaders[index]
    const value = rawHeaders[index + 1]
    const lower = name.toLowerCase()
    if (lower === 'host' || lower === 'origin' || lower === 'referer') continue
    if (lower === 'authorization' && options.forwardAuthorization !== true) continue
    if (lower === 'proxy-authorization') continue
    if (lower === 'cookie') {
      const next = redactCookieHeader(value)
      if (next.length === 0) continue
      pairs.push(name, next)
      continue
    }
    pairs.push(name, value)
  }
  return pairs
}

function filterResponseHeaders(headers) {
  const out = {}
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined) continue
    if (HOP_BY_HOP.has(name.toLowerCase())) continue
    out[name] = value
  }
  return out
}

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
])

function pathOf(requestUrl) {
  const index = requestUrl.indexOf('?')
  return index === -1 ? requestUrl : requestUrl.slice(0, index)
}

const CACHEABLE_ASSET_EXTENSIONS = new Set([
  '.js', '.mjs', '.cjs', '.css', '.woff', '.woff2', '.ttf', '.otf', '.eot',
  '.wasm',
])

function hasContentHash(pathname) {
  const name = pathname.slice(pathname.lastIndexOf('/') + 1)
  const dot = name.lastIndexOf('.')
  if (dot === -1 || !CACHEABLE_ASSET_EXTENSIONS.has(name.slice(dot).toLowerCase())) return false
  // Match hex digests or Vite/Rolldown's eight-character base64url suffix
  // (which may start with "-"). Avoid ordinary lowercase words like "settings"
  // and all-digit dates.
  const hash = /-([\w-]{8}|[a-fA-F0-9]{6,64})$/u.exec(name.slice(0, dot))?.[1]
  if (!hash) return false
  if (/^[a-fA-F0-9]+$/u.test(hash)) return /[a-fA-F]/u.test(hash)
  return !/^[a-z]+$/u.test(hash)
}

/**
 * Build the panel proxy handlers bound to one Host apply() lifetime.
 * @param {{ ctx: any, config: { forwardAuthorization?: boolean }, upstream: URL, prefix: string }} deps
 */
export function createProxy({ ctx, config, upstream, prefix }) {
  const basePath = upstream.pathname.replace(/\/+$/, '')
  const assetsPath = `${basePath}/assets/`
  const sockets = new Set()
  ctx.effect?.(() => () => {
    for (const socket of sockets) socket.destroy()
  }, 'dsh-comfyui: close editor sockets on reconnect')
  // Keep IPv6 brackets in the Host header, but strip them for socket APIs.
  const hostname = upstream.hostname.replace(/^\[|\]$/gu, '')
  // RFC 6066 excludes IP literals from SNI. An empty servername disables it.
  const servername = net.isIP(hostname) === 0 ? hostname : ''

  function isAdmitted(request, peer) {
    try {
      // Only older carriers need a separate admission. Never retry a rejected Peer.
      const admitted = peer === undefined ? ctx.connection.admit(request).peer : peer
      return admitted?.principal?.kind === 'owner' && admitted.signal?.aborted === false
    } catch {
      return false
    }
  }
  
  function refuse(request, response, peer) {
    if (isAdmitted(request, peer)) return false
    response.writeHead(401, { 'content-type': 'text/plain; charset=utf-8' })
    response.end('dsh-comfyui: not authenticated\n')
    return true
  }
  
  function proxyHttp(req, res, peer) {
    if (refuse(req, res, peer)) return
    const pathname = pathOf(req.url)
    if (pathname === prefix) {
      // Keep the query string verbatim: `/comfyui?x=1` becomes `/comfyui/?x=1`,
      // not `/comfyui/x=1`.
      res.writeHead(308, { location: `${prefix}/${req.url.slice(prefix.length)}` })
      res.end()
      return
    }
    const target = targetUrl(req.url)
    const transport = target.protocol === 'https:' ? https : http
    const headers = redactUpstreamHeaders(req.headers, { forwardAuthorization: config.forwardAuthorization })
    headers.host = target.host
    delete headers['proxy-connection']
    delete headers.connection
    delete headers['keep-alive']
    // ComfyUI rejects POSTs whose Origin netloc differs from Host when the Host
    // is loopback (server.py origin_only_middleware). The browser talks to the
    // DSH origin, so the upstream must not see that Origin at all.
    delete headers.origin
    delete headers.referer
    const upstreamRequest = transport.request({
      protocol: target.protocol,
      hostname,
      port: target.port || (target.protocol === 'https:' ? 443 : 80),
      method: req.method,
      path: `${target.pathname}${target.search}`,
      headers,
      ...(target.protocol === 'https:' ? { servername } : {}),
    }, upstreamResponse => {
      const headersOut = filterResponseHeaders(upstreamResponse.headers)
      rewriteLocation(headersOut, target)
      const statusCode = upstreamResponse.statusCode ?? 502
      if (req.method === 'GET' || req.method === 'HEAD') allowAssetCaching(headersOut, target, statusCode)
      res.writeHead(statusCode, headersOut)
      upstreamResponse.pipe(res)
    })
    upstreamRequest.on('error', error => {
      if (res.headersSent) {
        res.destroy(error)
        return
      }
      res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' })
      res.end(`dsh-comfyui: ComfyUI upstream is not reachable at ${upstream.origin}\n${error.message}\n`)
    })
    res.on('close', () => upstreamRequest.destroy())
    req.pipe(upstreamRequest)
  }
  
  // ── WebSocket proxy ─────────────────────────────────────────────────────
  
  function proxyWebSocket(req, socket, head, peer) {
    if (!isAdmitted(req, peer)) {
      socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
      return
    }
    const target = targetUrl(req.url)
    const port = target.port || (target.protocol === 'https:' ? 443 : 80)
    const upstreamSocket = target.protocol === 'https:'
      ? tls.connect({ host: hostname, port: Number(port), servername })
      : net.connect({ host: hostname, port: Number(port) })
  
    const fail = (error) => {
      if (!socket.destroyed) {
        socket.end(`HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
        socket.destroy()
      }
      upstreamSocket.destroy()
      ctx.logger?.warn(`dsh-comfyui: websocket upstream failed: ${error.message}`)
    }
    upstreamSocket.once('error', fail)
    sockets.add(socket)
    socket.once('close', () => {
      sockets.delete(socket)
      upstreamSocket.destroy()
    })
    socket.once('error', () => upstreamSocket.destroy())
  
    upstreamSocket.once(target.protocol === 'https:' ? 'secureConnect' : 'connect', () => {
      const lines = [`GET ${target.pathname}${target.search} HTTP/1.1`]
      const pairs = redactRawHeaderPairs(req.rawHeaders, { forwardAuthorization: config.forwardAuthorization })
      for (let index = 0; index < pairs.length; index += 2) {
        lines.push(`${pairs[index]}: ${pairs[index + 1]}`)
      }
      lines.push(`Host: ${target.host}`)
      lines.push('', '')
      upstreamSocket.write(lines.join('\r\n'))
      if (head.length > 0) upstreamSocket.write(head)
      upstreamSocket.pipe(socket)
      socket.pipe(upstreamSocket)
    })
  }

  function targetUrl(requestUrl) {
    const suffix = requestUrl.startsWith(prefix) ? requestUrl.slice(prefix.length) || '/' : '/'
    const queryIndex = suffix.indexOf('?')
    const pathname = queryIndex === -1 ? suffix : suffix.slice(0, queryIndex)
    const search = queryIndex === -1 ? '' : suffix.slice(queryIndex)
    const target = new URL(upstream.href)
    target.pathname = `${basePath}${pathname.startsWith('/') ? pathname : `/${pathname}`}` || '/'
    target.search = search
    return target
  }
  
  function rewriteLocation(headers, target) {
    if (typeof headers.location !== 'string') return
    try {
      const location = new URL(headers.location, target)
      if (location.origin !== target.origin) return
      // The browser only knows the panel prefix. An upstream mounted at `/base`
      // answers with `/base/...`; strip that mount before adding the prefix, or
      // the next request would turn into `/base/base/...`.
      let pathname = location.pathname
      if (basePath !== '' && (pathname === basePath || pathname.startsWith(`${basePath}/`))) {
        pathname = pathname.slice(basePath.length) || '/'
      }
      headers.location = `${prefix}${pathname}${location.search}${location.hash}`
    } catch {
      // A relative or malformed Location is forwarded as-is.
    }
  }
  
  /**
   * The ComfyUI frontend serves hashed bundles under /assets/ with
   * `Cache-Control: no-store`, which makes every panel open re-download them.
   * Only successful responses for explicitly content-hashed assets are safe to
   * cache forever; errors, unversioned names, and non-assets keep the upstream
   * policy.
   */
  function allowAssetCaching(headers, target, statusCode) {
    if (statusCode !== 200) return
    if (!target.pathname.startsWith(assetsPath)) return
    if (!hasContentHash(target.pathname)) return
    // A missing bundle can fall back to the frontend's HTML entry point.
    if (/^text\/html\b/iu.test(headers['content-type'])) return
    // Replace ComfyUI's no-store for hashed bundles, but keep an upstream
    // response that explicitly restricts sharing or revalidation.
    if (/\b(?:private|no-cache)\b/iu.test(String(headers['cache-control'] ?? ''))) return
    headers['cache-control'] = 'public, max-age=31536000, immutable'
  }
  

  return { proxyHttp, proxyWebSocket, isAdmitted, refuse, targetUrl, rewriteLocation, allowAssetCaching }
}
