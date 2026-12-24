/**
 * ComfyUI proxy admission, cookie/header hygiene and the fixed prefix.
 */
import assert from 'node:assert/strict'
import { apply, redactCookieHeader, redactRawHeaderPairs } from '../../index.js'
import { createProxy } from '../../server/proxy.js'
import {
  PROXY_PORT, UPSTREAM_PORT, createHost, createStorage, host, mock, owner, proxy, proxyPeer, upgrade,
} from './fixtures.mjs'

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
}
