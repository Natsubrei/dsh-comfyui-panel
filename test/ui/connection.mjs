/** Run with `node test/ui/connection.mjs` and a DSH CLI with configEditor on PATH. */
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { startThrowawayHost } from '../../scripts/throwaway-host.mjs'

const servers = []
async function upstream(label) {
  const server = createServer((req, res) => {
    if (req.url === '/system_stats') {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ system: { comfyui_version: '0.50.0' }, devices: [{ name: label, type: 'cpu' }] }))
    } else if (req.url === '/') res.end(label)
    else res.writeHead(404).end()
  })
  servers.push(server)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  return `http://127.0.0.1:${address.port}`
}

async function exercise(a, b, profile) {
  const host = await startThrowawayHost({ profile, config: { upstream: a, prefix: '/comfyui', supervise: { enabled: false, args: ['keep-me'] } } })
  try {
    const patch = () => readFile(join(host.root, 'dsh', 'profiles', 'web', 'cordis.patch.yml'), 'utf8')
    const request = (path, body, id) => fetch(host.origin + path, {
      headers: { cookie: `${host.cookie.name}=${host.cookie.value}`, origin: host.origin,
        'content-type': 'application/json', ...(id ? { 'x-comfyui-server': id } : {}) },
      method: body ? 'POST' : 'GET', body: JSON.stringify(body), signal: AbortSignal.timeout(15000),
    })
    const service = async (body, status = 200) => {
      const res = await request('/api/comfyui/service', body)
      const text = await res.text()
      assert.equal(res.status, status, text.slice(0, 1000))
      return JSON.parse(text)
    }
    async function active(address, label) {
      const { connection, diagnostics } = await service()
      assert.equal(connection.address, address)
      assert.equal(connection.editable, true)
      assert.equal(diagnostics.storage, 'storage')
      assert.equal(await (await request(`${connection.prefix}/`)).text(), label)
      const desk = await request('/api/comfyui/desk', undefined, connection.id)
      assert.equal(desk.headers.get('x-comfyui-server'), connection.id)
      assert.equal(desk.headers.get('x-comfyui-prefix'), connection.prefix)
      const data = await desk.json()
      assert.ok(data.ok && data.sessionId, JSON.stringify(data))
      return { ...connection, session: data.sessionId }
    }
    const original = await active(a, 'A')
    const before = await patch()
    const change = { action: 'connect', address: b, trusted: true, expectedId: original.id }
    const probe = await service({ ...change, action: 'probe' })
    assert.equal(probe.device, 'B')
    assert.equal(probe.backend, '0.50.0')
    assert.ok(probe.latencyMs >= 0)
    assert.equal((await service({ ...change, address: `${b}/invalid` }, 502)).error, 'invalid_response')
    assert.equal(await patch(), before)
    assert.deepEqual(await active(a, 'A'), original)
    if (!profile) {
      assert.equal((await service(change, 500)).error, 'save_failed')
      assert.equal(await patch(), before)
      assert.deepEqual(await active(a, 'A'), original)
      return
    }
    assert.equal((await service(change)).id, probe.id)
    const next = await active(b, 'B')
    assert.equal(next.id, probe.id)
    assert.notEqual(next.session, original.session)
    assert.notEqual(next.prefix, original.prefix)
    const saved = await patch()
    for (const value of [b, 'keep-me', original.id]) assert.ok(saved.includes(value), value)
    assert.ok(saved.lastIndexOf('keep-me') > saved.indexOf('keep-me'), 'the new override retains supervision settings')
    const stale = await request('/api/comfyui/state', { sessionId: original.session }, original.id)
    assert.equal(stale.status, 409)
    assert.equal(stale.headers.get('x-comfyui-stale'), '1')
    assert.equal((await service(change, 409)).error, 'stale')
    assert.equal(await patch(), saved)
    assert.equal((await service({ ...change, address: a, expectedId: next.id })).id, original.id)
    assert.deepEqual(await active(a, 'A'), original)
    assert.ok((await patch()).includes('keep-me'))
  } finally {
    await host.close()
  }
}

try {
  const a = await upstream('A')
  const b = await upstream('B')
  await exercise(a, b, true)
  await exercise(a, b, false)
  console.log('connection switch test passed')
} finally {
  for (const server of servers) server.close()
}
