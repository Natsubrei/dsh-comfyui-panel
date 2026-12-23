/**
 * A disposed agent must not leave its panel waiting or leak queued edits.
 */
import assert from 'node:assert/strict'
import { delay, host, parse } from './fixtures.mjs'
import { exec, s1 } from './graph-sync.mjs'

export async function runSessionLifecycle() {
  // A disposed agent must not leave its panel waiting: DSH fires this event on
  // clear and compaction too, and the same session id comes back with a fresh
  // agent. The queued edit and the tool call end together, or a later poll would
  // hand the old edit to an editor the model no longer believes it touched.
  {
    const quiet = await host.fetches.get('/api/comfyui/commands/poll').fetch(new Request(
      'http://127.0.0.1/api/comfyui/commands/poll',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: 's1', connectionId: 'panel-pr2', timeoutMs: 1000 }) },
    ))
    assert.equal((await quiet.json()).command, null)
    // `panelConnected` still holds for its 15 s window, so this edit is queued
    // with no waiter to take it.
    const abandoned = s1.tools.get('comfyui_edit').execute({ operations: [{ op: 'remove_node', id: 7 }] }, exec)
    await delay(50)
    assert.equal(parse(await s1.tools.get('comfyui_status').execute({}, exec)).panelConnected, true)
    host.emit('agent/disposed', { agent: host.agents.get('s1') })
    await assert.rejects(abandoned, /session closed/)
    const after = parse(await s1.tools.get('comfyui_status').execute({}, exec))
    assert.equal(after.panelConnected, false, 'a disposed session has no panel')
    assert.equal(after.progress.run, null, 'its run record went with it')
    await assert.rejects(
      s1.tools.get('comfyui_edit').execute({ operations: [{ op: 'remove_node', id: 7 }] }, exec),
      /editor is closed/,
    )
    const revived = await host.fetches.get('/api/comfyui/commands/poll').fetch(new Request(
      'http://127.0.0.1/api/comfyui/commands/poll',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: 's1', connectionId: 'panel-pr2', timeoutMs: 1000 }) },
    ))
    assert.equal((await revived.json()).command, null, 'the abandoned edit must not reach the next agent')
  }
}
