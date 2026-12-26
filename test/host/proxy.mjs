/**
 * ComfyUI proxy admission, cookie/header hygiene and the fixed prefix.
 */
import assert from 'node:assert/strict'
import http from 'node:http'
import { apply, redactCookieHeader, redactRawHeaderPairs } from '../../index.js'
import { createProxy } from '../../server/proxy.js'
import {
  PROXY_PORT, UPSTREAM_PORT, createHost, createStorage, host, mock, owner, proxy, proxyPeer, upgrade,
} from './fixtures.mjs'

function portOf(server) {
  const address = server.address()
  if (address === null || typeof address === 'string') {
    throw new Error('the server must listen on a TCP port')
  }
  return address.port
}

async function listen(server, hostname) {
  const sockets = new Set()
  server.on('connection', socket => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  const started = await new Promise((resolve, reject) => {
    const onError = error => {
      if (hostname === '::1' && ['EADDRNOTAVAIL', 'EAFNOSUPPORT', 'EPROTONOSUPPORT'].includes(error.code)) resolve(false)
      else reject(error)
    }
    server.once('error', onError)
    server.listen(0, hostname, () => {
      server.off('error', onError)
      resolve(true)
    })
  })
  if (!started) return null
  return {
    port: portOf(server),
    async close() {
      for (const socket of sockets) socket.destroy()
      await new Promise(resolve => server.close(() => resolve(undefined)))
    },
  }
}

function upgradeStatus(port, path) {
  return new Promise((resolve, reject) => {
    const request = http.request({
      host: '127.0.0.1',
      port,
      path,
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
        'Sec-WebSocket-Version': '13',
      },
    })
    request.setTimeout(3000, () => request.destroy(new Error('websocket proxy timed out')))
    request.on('upgrade', (response, socket) => {
      socket.destroy()
      resolve(response.statusCode)
    })
    request.on('response', response => {
      response.resume()
      resolve(response.statusCode)
    })
    request.on('error', reject)
    request.end()
  })
}

async function withIPv6Proxy(upstream, run) {
  const { proxyHttp, proxyWebSocket } = createProxy({
    ctx: { logger: { warn() {} } },
    config: {},
    upstream,
    prefix: '/comfyui',
  })
  const server = http.createServer((req, res) => proxyHttp(req, res, owner))
  server.on('upgrade', (req, socket, head) => proxyWebSocket(req, socket, head, owner))
  const proxy = await listen(server, '127.0.0.1')
  assert.ok(proxy !== null, 'the IPv6 fixture proxy must listen')
  try {
    await run(proxy.port)
  } finally {
    await proxy.close()
  }
}

async function runIPv6Proxy() {
  const hosts = []
  const upstream = http.createServer((req, res) => {
    hosts.push(req.headers.host)
    res.end(`ipv6 ${req.url}`)
  })
  upstream.on('upgrade', (req, socket) => {
    hosts.push(req.headers.host)
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n')
  })
  const started = await listen(upstream, '::1')
  if (started === null) {
    console.log('proxy ipv6: skipped (IPv6 loopback is unavailable)')
    return
  }
  try {
    await withIPv6Proxy(new URL(`http://[::1]:${started.port}`), async proxyPort => {
      const page = await fetch(`http://127.0.0.1:${proxyPort}/comfyui/ipv6`)
      assert.equal(page.status, 200)
      assert.equal(await page.text(), 'ipv6 /ipv6')
      assert.equal(hosts.at(-1), `[::1]:${started.port}`, 'HTTP Host keeps IPv6 brackets')
      assert.equal(await upgradeStatus(proxyPort, '/comfyui/ws'), 101)
      assert.equal(hosts.at(-1), `[::1]:${started.port}`, 'WS Host keeps IPv6 brackets')
    })
  } finally {
    await started.close()
  }
}

export async function runProxy() {
  assert.equal(proxy.auth, 'required')
  assert.equal(upgrade.auth, 'required')
  const denied = await fetch(`http://127.0.0.1:${PROXY_PORT}/comfyui/`)
  assert.equal(denied.status, 401)
  host.connection.admit = () => ({ peer: owner })
  const legacyPage = await fetch(`http://127.0.0.1:${PROXY_PORT}/comfyui/`)
  assert.equal(legacyPage.status, 200)
  for (const peer of [{ ...owner, signal: AbortSignal.abort() }, { ...owner, principal: { kind: 'guest' } }]) {
    proxyPeer.current = peer
    assert.equal((await fetch(`http://127.0.0.1:${PROXY_PORT}/comfyui/`)).status, 401)
    let reply = ''
    upgrade.handler({}, { end(value) { reply = value } }, Buffer.alloc(0), peer)
    assert.match(reply, /^HTTP\/1\.1 401/)
  }
  host.connection.admit = () => ({ rejection: 401 })
  proxyPeer.current = owner
  const page = await fetch(`http://127.0.0.1:${PROXY_PORT}/comfyui/`)
  assert.equal(page.status, 200)
  assert.match(await page.text(), /mock comfy/)

  const redirect = await fetch(`http://127.0.0.1:${PROXY_PORT}/comfyui`, { redirect: 'manual' })
  assert.equal(redirect.status, 308)
  assert.equal(redirect.headers.get('location'), '/comfyui/')
  const queryRedirect = await fetch(`http://127.0.0.1:${PROXY_PORT}/comfyui?x=1&y=2`, { redirect: 'manual' })
  assert.equal(queryRedirect.status, 308)
  assert.equal(queryRedirect.headers.get('location'), '/comfyui/?x=1&y=2')

  // An upstream mounted under a base path keeps both its mount and the panel
  // prefix out of the browser's next request path.
  {
    const { rewriteLocation } = createProxy({
      ctx: {},
      config: {},
      upstream: new URL('http://127.0.0.1:1/base'),
      prefix: '/comfyui',
    })
    const target = new URL('http://127.0.0.1:1/base/system_stats')
    const cases = [
      ['http://127.0.0.1:1/base/login', '/comfyui/login'],
      ['/base/login?next=/x', '/comfyui/login?next=/x'],
      ['login', '/comfyui/login'],
      ['/login', '/comfyui/login'],
      ['http://127.0.0.1:1/other', '/comfyui/other'],
      ['/base', '/comfyui/'],
    ]
    for (const [location, expected] of cases) {
      const headers = { location }
      rewriteLocation(headers, target)
      assert.equal(headers.location, expected, location)
      assert.equal(headers.location.includes('/base/base'), false, location)
    }
    const external = { location: 'https://elsewhere.invalid/base/login' }
    rewriteLocation(external, target)
    assert.equal(external.location, 'https://elsewhere.invalid/base/login', 'a foreign redirect is left alone')
  }

  const asset = await fetch(`http://127.0.0.1:${PROXY_PORT}/comfyui/assets/app-abc123.js`)
  assert.equal(asset.status, 200)
  assert.equal(asset.headers.get('cache-control'), 'public, max-age=31536000, immutable')
  const viteAsset = await fetch(`http://127.0.0.1:${PROXY_PORT}/comfyui/assets/app-BX3k9a2f.js`)
  assert.equal(viteAsset.status, 200)
  assert.equal(viteAsset.headers.get('cache-control'), 'public, max-age=31536000, immutable')
  for (const name of [
    'nodeDefs-CHR5NLJX.js', // all-uppercase base64url hash
    'parser-qz5qaooa.js', // all-lowercase base64url hash
    'CloudWorkspaceAccountView--YfNLjBD.js', // hash starting with "-"
  ]) {
    const response = await fetch(`http://127.0.0.1:${PROXY_PORT}/comfyui/assets/${name}`)
    assert.equal(response.status, 200, name)
    assert.equal(response.headers.get('cache-control'), 'public, max-age=31536000, immutable', name)
  }
  const head = await fetch(`http://127.0.0.1:${PROXY_PORT}/comfyui/assets/app-BX3k9a2f.js`, { method: 'HEAD' })
  assert.equal(head.status, 200)
  assert.equal(head.headers.get('cache-control'), 'public, max-age=31536000, immutable')
  for (const { path, status } of [
    { path: 'assets/missing-abc123.js', status: 404 },
    { path: 'assets/error-abc123.js', status: 500 },
    { path: 'assets/fallback-abc123.js', status: 200 },
    { path: 'assets/app.js', status: 200 },
    { path: 'assets/app-settings.js', status: 200 },
    { path: 'assets/app-12345678.js', status: 200 },
    { path: 'assets/plain-name-v12345.js', status: 200 },
    { path: 'assets/config.json', status: 200 },
    { path: 'assets/config-abc123.json', status: 200 },
    { path: 'assets/partial-abc123.js', status: 206 },
  ]) {
    const response = await fetch(`http://127.0.0.1:${PROXY_PORT}/comfyui/${path}`)
    assert.equal(response.status, status, path)
    assert.equal(response.headers.get('cache-control'), 'no-store', `${path} keeps the upstream caching policy`)
  }
  const restricted = await fetch(`http://127.0.0.1:${PROXY_PORT}/comfyui/assets/private-abc123.js`)
  assert.equal(restricted.status, 200)
  assert.equal(restricted.headers.get('cache-control'), 'private, no-cache', 'an explicit upstream policy is kept')

  // DSH admission cookies stay on the DSH origin. ComfyUI's own cookies still cross.
  mock.upstreamCookies.length = 0
  const forwarded = await fetch(`http://127.0.0.1:${PROXY_PORT}/comfyui/`, {
    headers: { cookie: 'dsh-auth-abc=secret; comfy_session=keep; dsh-auth=also' },
  })
  assert.equal(forwarded.status, 200)
  assert.equal(mock.upstreamCookies.at(-1), 'comfy_session=keep')
  mock.upstreamCookies.length = 0
  const stripped = await fetch(`http://127.0.0.1:${PROXY_PORT}/comfyui/`, {
    headers: { cookie: 'dsh-auth-abc=secret' },
  })
  assert.equal(stripped.status, 200)
  assert.equal(mock.upstreamCookies.at(-1), '')
  assert.equal(redactCookieHeader('dsh-auth-abc=secret; theme=dark'), 'theme=dark')
  assert.deepEqual(
    redactRawHeaderPairs(['Cookie', 'dsh-auth-abc=secret', 'Origin', 'http://dsh', 'X-Trace', '1']),
    ['X-Trace', '1'],
  )
  assert.deepEqual(
    redactRawHeaderPairs(['Authorization', 'Bearer dsh-secret', 'X-Trace', '1']),
    ['X-Trace', '1'],
    'Authorization is stripped by default',
  )
  assert.deepEqual(
    redactRawHeaderPairs(['Authorization', 'Bearer keep', 'X-Trace', '1'], { forwardAuthorization: true }),
    ['Authorization', 'Bearer keep', 'X-Trace', '1'],
    'forwardAuthorization keeps Authorization',
  )
  assert.deepEqual(
    redactRawHeaderPairs(['Proxy-Authorization', 'Basic proxy-secret', 'X-Trace', '1'], { forwardAuthorization: true }),
    ['X-Trace', '1'],
    'Proxy-Authorization is never forwarded',
  )

  mock.upstreamAuthorizations.length = 0
  const authStripped = await fetch(`http://127.0.0.1:${PROXY_PORT}/comfyui/`, {
    headers: { authorization: 'Bearer dsh-secret' },
  })
  assert.equal(authStripped.status, 200)
  assert.equal(mock.upstreamAuthorizations.at(-1), '', 'default Host does not forward Authorization')

  assert.throws(
    () => apply(createHost(createStorage()), { upstream: `http://127.0.0.1:${UPSTREAM_PORT}`, prefix: '/other' }),
    /prefix is fixed/,
  )

  await runIPv6Proxy()
}
