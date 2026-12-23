/**
 * Upstream down: diagnostics, teardown and the check that every registered
 * route and tool was actually called.
 */
import assert from 'node:assert/strict'
import {
  diagnosticRow, execOf, host, invoked, parse, proxyServer, registered, upstream,
} from './fixtures.mjs'
import { host2, s1Again } from './restored-host.mjs'

export async function runOffline() {
  await new Promise(resolve => upstream.close(resolve))
  const offline = parse(await s1Again.tools.get('comfyui_status').execute({}, execOf('s1')))
  const offlineUpstream = diagnosticRow(offline, 'upstream')
  assert.equal(offlineUpstream.ok, false)
  assert.ok(offlineUpstream.detail.length > 0)
  assert.ok(offlineUpstream.action, 'a failed upstream carries the next step')
  assert.equal(diagnosticRow(offline, 'frontend').ok, true, 'an unknown frontend is not an error')
  assert.equal(diagnosticRow(offline, 'supervisor').ok, false, 'nothing is serving and nothing is managed')

  host.dispose()
  host2.dispose()

  await new Promise(resolve => proxyServer.close(resolve))

  const missing = [...registered].filter(name => !invoked.has(name))
  assert.deepEqual(missing, [], `Host smoke must call each registered route and tool. Missing ${missing.join(', ')}`)
  console.log('host smoke test passed')
}
