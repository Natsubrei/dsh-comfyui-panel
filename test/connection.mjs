import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createConnection } from '../server/connection.js'

const original = new URL('http://127.0.0.1:8188/')
const entry = {}
let current = { upstream: original.origin, prefix: '/comfyui', extra: 123 }
let rejectWrite = false
let edits = 0
const editor = {
  async edit(target, change) {
    assert.equal(target, entry)
    edits++
    const candidate = change(current)
    if (rejectWrite) throw new Error('private profile path')
    current = candidate
  },
}
const ctx = { fiber: { entry }, get: key => key === 'configEditor' ? editor : undefined }
const connection = createConnection(ctx, original, false)
const { view, handle } = connection
assert.equal(view.address, original.origin)
assert.match(view.id, /^[a-f0-9]{64}$/u)
assert.equal(view.editable, true)
assert.equal(createConnection(ctx, new URL(view.address), false).view.id, view.id)
const secret = new URL('https://user:pass@host/private?secret=123#hidden')
const readonly = createConnection(ctx, secret, false)
assert.equal(readonly.view.address, secret.origin)
assert.equal(readonly.view.editable, false)
assert.equal(createConnection({ get() {} }, original, false).view.editable, false)
assert.equal(createConnection(ctx, original, true).view.editable, false)
assert.equal((await readonly.handle({ action: 'connect' })).status, 403)
for (const address of ['', null, {}, 'file:///etc', 'http://user:pass@host', 'https://host?a=b',
  'https://host#', 'https://host?', 'http://localhost:0', 'http://localhost\\test', 'http://localhost:65536']) {
  assert.deepEqual(await (await handle({ action: 'probe', address })).json(), { ok: false, error: 'invalid_address' })
}
for (const action of ['probe', 'connect']) {
  const remote = await handle({ action, address: 'https://localhost.example', trusted: 'true', expectedId: view.id })
  assert.deepEqual(await remote.json(), { ok: false, error: 'trust_required' })
}

let requests = 0
const server = createServer((req, res) => {
  requests++
  assert.equal(req.headers.authorization, undefined)
  assert.equal(req.headers.cookie, undefined)
  assert.equal(req.method, 'GET')
  if (req.url === '/redirect/system_stats') {
    res.writeHead(302, { location: '/ok/system_stats' })
    res.end()
  } else if (req.url === '/malformed/system_stats') res.end('<html>secret</html>')
  else if (req.url === '/wrong/system_stats') res.end('{}')
  else if (req.url === '/oversize/system_stats') res.end(' '.repeat(524288) + '{"system":{"comfyui_version":"1"}}')
  else {
    assert.equal(req.url, '/ok/system_stats')
    res.end(JSON.stringify({
      system: { comfyui_version: '0.47.0', comfyui_frontend_version: '1.61.13', argv: ['private'] },
      devices: [{ type: 'cuda', name: 'GPU' }],
    }))
  }
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
try {
  const bound = server.address()
  assert.ok(bound && typeof bound !== 'string')
  const origin = `http://127.0.0.1:${bound.port}`
  const connect = { action: 'connect', address: `${origin}/ok/`, expectedId: view.id }
  assert.equal((await handle({ ...connect, expectedId: 'stale' })).status, 409)
  assert.equal(requests, 0)
  for (const path of ['redirect', 'malformed', 'wrong', 'oversize']) {
    const response = await handle({ ...connect, address: `${origin}/${path}` })
    assert.equal(response.status, 502)
    assert.equal((await response.json()).error, path === 'redirect' ? 'unreachable' : 'invalid_response')
  }
  assert.equal(requests, 4, 'redirects must never be followed')
  const report = await (await handle({ ...connect, action: 'probe' })).json()
  assert.equal(report.backend, '0.47.0')
  assert.equal(report.frontend, '1.61.13')
  assert.equal(report.device, 'GPU')
  assert.ok(report.latencyMs >= 0)
  assert.ok(!JSON.stringify(report).includes('private'))
  assert.equal(edits, 0, 'failed checks and probes never touch the profile')
  rejectWrite = true
  assert.deepEqual(await (await handle(connect)).json(), { ok: false, error: 'save_failed' })
  assert.equal(current.upstream, original.origin)
  rejectWrite = false
  const pending = handle(connect)
  assert.deepEqual(await (await handle(connect)).json(), { ok: false, error: 'busy' })
  assert.equal((await (await pending).json()).id, report.id)
  assert.deepEqual(current, { upstream: `${origin}/ok`, prefix: '/comfyui', extra: 123, connectionBase: view.id })
  assert.deepEqual(await (await handle(connect)).json(), { ok: false, error: 'stale' })
  const next = createConnection(ctx, new URL(current.upstream), false)
  assert.equal(next.view.id, report.id)
  const same = { ...connect, expectedId: next.view.id }
  const before = edits
  assert.equal((await next.handle(same)).status, 200)
  assert.equal(edits, before, 'same address does not cause a restart')
} finally {
  server.closeAllConnections()
  await new Promise(resolve => server.close(resolve))
}
console.log('connection test passed')
