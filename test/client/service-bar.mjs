/**
 * The service bar's fixed command pair: the bar label, its tone, and which of
 * start/stop is live for each service snapshot.
 */
import assert from 'node:assert/strict'
import { en, zh } from './harness.mjs'
import { plan, matrix, off, running, stopped, starting, external, failed } from './service-fixtures.mjs'

// Both dictionaries carry the same keys, so a missing translation cannot ship.
assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort())

// The bar offers a fixed pair of commands; only their availability changes.
// That rule used to live inline in JSX and could only be checked by eye.

// Unknown service: both commands are there, inert, and say why.
{
  const result = plan(null, { status: 'loading' })
  assert.equal(result.label, en.barUnknown)
  assert.deepEqual(matrix(result), off)
  assert.equal(result.actions[0].title, en.barUnknown)
}

// Stopped with a directory: Start is live, Stop has nothing to do.
{
  const result = plan(stopped)
  assert.equal(result.label, en.barStopped)
  assert.equal(result.tone, 'idle')
  assert.deepEqual(matrix(result), [['start', false], ['stop', true]])
  assert.equal(result.actions[1].title, en.serverStopped)
}

// Stopped without a directory: Start explains itself instead of firing.
{
  const result = plan(stopped, { dir: '  ' })
  assert.deepEqual(matrix(result), off)
  assert.equal(result.actions[0].title, en.serverPick)
}

// Starting: Stop is live (it cancels the boot), Start waits for the outcome.
{
  const result = plan(starting, { status: 'loading' })
  assert.equal(result.label, en.barStarting)
  assert.deepEqual(matrix(result), [['start', true], ['stop', false]])
  assert.equal(result.actions[0].title, en.serverStarting)
}

// A failed start leaves Start available for another try and nothing to stop.
{
  const result = plan(failed)
  assert.equal(result.label, en.barFailed)
  assert.equal(result.tone, 'error')
  assert.deepEqual(matrix(result), [['start', false], ['stop', true]])
  assert.equal(result.actions[1].title, en.serverStopped)
}

// Running and owned: Stop is live, Start says it is already up.
{
  const result = plan(running)
  assert.equal(result.label, en.barRunning)
  assert.equal(result.tone, 'ok')
  assert.deepEqual(matrix(result), [['start', true], ['stop', false]])
  assert.equal(result.actions[0].title, en.serverAlreadyRunning)
  assert.equal(result.chipTitle, en.serverRunning.replace('{{pid}}', '2808'))
}

// A request in flight greys both, so a double click cannot race the host.
{
  const result = plan(running, { busy: true })
  assert.deepEqual(matrix(result), off)
  assert.equal(result.actions[0].title, en.serverBusy)
}

// A healthy server the plugin does not own: both stay visible, both inert.
{
  const result = plan(external)
  assert.equal(result.label, en.barExternal)
  assert.deepEqual(matrix(result), off)
  assert.equal(result.actions[0].title, en.serverNotOwned)
  assert.equal(result.actions[1].title, en.serverNotOwned)
}

{
  const outside = plan({ health: true, owned: false, state: 'external', pid: 4242 })
  assert.equal(outside.label, en.barExternal)
  assert.deepEqual(matrix(outside), off)
  assert.equal(outside.actions[1].title, en.serverNotOwned)
  const deadOutside = plan({ health: false, owned: false, state: 'external', pid: 4242 })
  assert.equal(deadOutside.label, en.barStopped)
  assert.equal(deadOutside.actions[1].title, en.serverStopped, 'a dead external process is not running')
}

// A healthy server says so while the editor is still booting: that phase is
// the stage overlay's job, and "running · connecting" read as if the server
// were the thing still connecting.
{
  const loading = plan(running, { status: 'loading' })
  assert.equal(loading.tone, 'ok')
  assert.equal(loading.label, en.barRunning)
}

// A bridge that is actually broken is worth a red label, because every tool
// that needs the editor will fail.
{
  const failedBridge = plan(running, { status: 'error' })
  assert.equal(failedBridge.tone, 'error')
  assert.equal(failedBridge.label, `${en.barRunning} · ${en.error}`)
}
