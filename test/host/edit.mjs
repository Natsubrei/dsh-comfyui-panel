/**
 * The edit command channel: node info, edit receipts, expectedRevision, status
 * and body caps, and the screenshot round trip.
 */
import assert from 'node:assert/strict'
import { readFileSync, rmSync, statSync } from 'node:fs'
import { basename, dirname } from 'node:path'
import {
  delay, diagnosticRow, execOf, host, parse, restoredScope,
} from './fixtures.mjs'
import { exec, s1 } from './graph-sync.mjs'

export async function runEdit() {
  const nodeInfo = parse(await s1.tools.get('comfyui_node_info').execute({ type: 'KSampler' }, exec))
  assert.ok(nodeInfo.input.required.model)
  const searched = parse(await s1.tools.get('comfyui_node_info').execute({ search: 'ksam' }, exec))
  assert.ok(searched.matches.includes('KSampler'))

  // The edit needs this session's panel; the restored session has none.
  await assert.rejects(
    restoredScope.tools.get('comfyui_edit').execute({ operations: [{ op: 'remove_node', id: 1 }] }, execOf('s-restored')),
    /editor is closed/,
  )

  // Simulate the open panel: keep a long-poll pending, enqueue an edit, answer it.
  const pollPromise = host.fetches.get('/api/comfyui/commands/poll').fetch(new Request(
    'http://127.0.0.1/api/comfyui/commands/poll',
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: 's1', timeoutMs: 3000 }) },
  ))
  await delay(30)
  assert.equal(parse(await s1.tools.get('comfyui_status').execute({}, exec)).panelConnected, true)

  // A parked poll is the healthy first-run state: every layer reports ok.
  const healthy = parse(await s1.tools.get('comfyui_status').execute({}, exec))
  assert.equal(healthy.diagnostics.length, 7)
  for (const row of healthy.diagnostics) assert.equal(row.ok, true, `${row.layer} should be ok`)
  assert.equal(diagnosticRow(healthy, 'panel').ok, true)
  assert.equal(diagnosticRow(healthy, 'commandChannel').ok, true)
  assert.match(diagnosticRow(healthy, 'frontend').detail, /verified frontend 1\.61\.13/)
  assert.equal(healthy.diagnostics.some(row => row.warn === true), false, 'a fully healthy report has no warnings')
  const editPromise = s1.tools.get('comfyui_edit').execute({ operations: [{ op: 'set_widget', id: 7, name: 'steps', value: 6 }] }, exec)
  const polled = await (await pollPromise).json()
  assert.equal(polled.command.operations[0].op, 'set_widget')
  const answered = await host.fetches.get('/api/comfyui/commands/result').fetch(new Request(
    'http://127.0.0.1/api/comfyui/commands/result',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: 's1', id: polled.command.id, ok: true, value: { applied: 1, nodes: 2, links: 1 } }),
    },
  ))
  assert.equal((await answered.json()).accepted, true)
  const edited = parse(await editPromise)
  assert.equal(edited.applied, 1)
  assert.equal(edited.sessionId, 's1')
  assert.equal(edited.ok, true)
  assert.equal(edited.failed, null)
  assert.equal(edited.revision, null)
  assert.equal(edited.syncError, null)
  // The panel's end-of-edit counters ride along, so a batch that dropped every
  // link shows up in the tool result instead of the next status read.
  assert.equal(edited.nodes, 2)
  assert.equal(edited.links, 1)

  // A rejected batch can still have changed the graph. Keep its receipt in the tool response.
  {
    const operations = [
      { op: 'set_widget', id: 7, name: 'steps', value: 6 },
      { op: 'remove_node', id: 99 },
    ]
    const edit = s1.tools.get('comfyui_edit').execute({ operations }, exec)
    const { command } = await (await host.fetches.get('/api/comfyui/commands/poll').fetch(new Request(
      'http://127.0.0.1/api/comfyui/commands/poll',
      { method: 'POST', body: JSON.stringify({ sessionId: 's1', timeoutMs: 3000 }) },
    ))).json()
    const value = {
      applied: 1, nodes: 2, links: 1, operations: [operations[0]],
      failed: { index: 1, op: 'remove_node', error: 'Node 99 not found' }, revision: 42, syncError: null,
    }
    const error = 'Edit at index 1 failed: Node 99 not found'
    const response = await host.fetches.get('/api/comfyui/commands/result').fetch(new Request(
      'http://127.0.0.1/api/comfyui/commands/result',
      { method: 'POST', body: JSON.stringify({ sessionId: 's1', id: command.id, ok: false, value, error }) },
    ))
    assert.equal((await response.json()).accepted, true)
    assert.deepEqual(parse(await edit), {
      id: command.id, sessionId: 's1', ok: false, applied: 1, failed: value.failed,
      nodes: 2, links: 1, revision: 42, syncError: null, error, result: value,
    })
  }

  // Sync can fail after the canvas moved. The tool keeps that receipt instead of
  // throwing the sync away, so the caller can see the canvas may already differ.
  {
    const operations = [
      { op: 'set_widget', id: 7, name: 'steps', value: 6 },
      { op: 'remove_node', id: 99 },
    ]
    const edit = s1.tools.get('comfyui_edit').execute({ operations }, exec)
    const { command } = await (await host.fetches.get('/api/comfyui/commands/poll').fetch(new Request(
      'http://127.0.0.1/api/comfyui/commands/poll',
      { method: 'POST', body: JSON.stringify({ sessionId: 's1', timeoutMs: 3000 }) },
    ))).json()
    const syncError = 'The Host did not confirm the updated graph. Check the editor before retrying the edit (HTTP 500)'
    const value = {
      applied: 1, nodes: 2, links: 1, operations: [operations[0]],
      failed: { index: 1, op: 'remove_node', error: 'Node 99 not found' }, revision: null, syncError,
    }
    const error = `Edit at index 1 failed: Node 99 not found. ${syncError}`
    const response = await host.fetches.get('/api/comfyui/commands/result').fetch(new Request(
      'http://127.0.0.1/api/comfyui/commands/result',
      { method: 'POST', body: JSON.stringify({ sessionId: 's1', id: command.id, ok: false, value, error }) },
    ))
    assert.equal((await response.json()).accepted, true)
    assert.deepEqual(parse(await edit), {
      id: command.id, sessionId: 's1', ok: false, applied: 1, failed: value.failed,
      nodes: 2, links: 1, revision: null, syncError, error, result: value,
    })
  }

  // --- PR2: expectedRevision and edit target stamping ---
  {
    const before = parse(await s1.tools.get('comfyui_graph_read').execute({}, exec))
    // Start the poll first so the Host records edit rights before the tool stamps the command.
    const pollPromise = host.fetches.get('/api/comfyui/commands/poll').fetch(new Request(
      'http://127.0.0.1/api/comfyui/commands/poll',
      { method: 'POST', body: JSON.stringify({ sessionId: 's1', timeoutMs: 3000, connectionId: 'panel-pr2' }) },
    ))
    await delay(30)
    assert.equal(parse(await s1.tools.get('comfyui_status').execute({}, exec)).panelConnected, true)
    const edit = s1.tools.get('comfyui_edit').execute({ operations: [{ op: 'set_widget', id: 7, name: 'steps', value: 6 }] }, exec)
    const polled = await (await pollPromise).json()
    assert.equal(typeof polled.command.targetGraphSignature, 'string')
    assert.ok('targetTabId' in polled.command)
    assert.equal(polled.command.targetConnectionId, 'panel-pr2')
    assert.equal(polled.command.atomic, false)
    await host.fetches.get('/api/comfyui/commands/result').fetch(new Request(
      'http://127.0.0.1/api/comfyui/commands/result',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          sessionId: 's1',
          connectionId: 'panel-pr2',
          id: polled.command.id,
          ok: true,
          value: { applied: 1, nodes: 2, links: 1, revision: before.revision, state: 'completed' },
        }),
      },
    ))
    const edited = parse(await edit)
    assert.equal(edited.ok, true)
    assert.equal(edited.state, 'completed')

    const stale = parse(await s1.tools.get('comfyui_edit').execute({
      expectedRevision: before.revision - 1,
      operations: [{ op: 'set_widget', id: 7, name: 'steps', value: 9 }],
    }, exec))
    assert.equal(stale.ok, false)
    assert.equal(stale.code, 'WORKFLOW_CHANGED')
    assert.equal(stale.retryable, false)
    assert.equal(stale.expectedRevision, before.revision - 1)
    assert.equal(stale.revision, before.revision)

    // Only an omitted expectedRevision disables the check. A malformed value
    // must be refused instead of silently becoming "no expected revision".
    for (const bad of [String(before.revision), before.revision + 0.5, null]) {
      await assert.rejects(
        s1.tools.get('comfyui_edit').execute({
          expectedRevision: bad,
          operations: [{ op: 'set_widget', id: 7, name: 'steps', value: 9 }],
        }, exec),
        /expectedRevision must be a non-negative integer/,
      )
    }

    const claimPoll = host.fetches.get('/api/comfyui/commands/poll').fetch(new Request(
      'http://127.0.0.1/api/comfyui/commands/poll',
      { method: 'POST', body: JSON.stringify({ sessionId: 's1', timeoutMs: 3000, connectionId: 'panel-pr2' }) },
    ))
    await delay(30)
    const fresh = s1.tools.get('comfyui_edit').execute({
      expectedRevision: before.revision,
      atomic: true,
      operations: [{ op: 'set_widget', id: 7, name: 'steps', value: 9 }],
    }, exec)
    const claimed = await (await claimPoll).json()
    assert.equal(claimed.command.atomic, true)
    await host.fetches.get('/api/comfyui/commands/result').fetch(new Request(
      'http://127.0.0.1/api/comfyui/commands/result',
      {
        method: 'POST',
        body: JSON.stringify({
          sessionId: 's1',
          connectionId: 'panel-pr2',
          id: claimed.command.id,
          ok: false,
          error: 'The active graph changed after it was read.',
          value: { ok: false, code: 'WORKFLOW_CHANGED', message: 'The active graph changed after it was read.', retryable: false },
        }),
      },
    ))
    assert.deepEqual(parse(await fresh), {
      ok: false,
      code: 'WORKFLOW_CHANGED',
      message: 'The active graph changed after it was read.',
      retryable: false,
    })
  }

  // Edits are stamped with the assistant turn from the Host session projection.
  {
    const editInTurn = async (turn, extra = {}) => {
      host.turns.set('s1', turn)
      const pendingPoll = host.fetches.get('/api/comfyui/commands/poll').fetch(new Request(
        'http://127.0.0.1/api/comfyui/commands/poll',
        { method: 'POST', body: JSON.stringify({ sessionId: 's1', connectionId: 'panel-pr2', timeoutMs: 3000 }) },
      ))
      await delay(30)
      const pending = s1.tools.get('comfyui_edit').execute({
        operations: [{ op: 'set_widget', id: 7, name: 'steps', value: 6 }],
        ...extra,
      }, exec)
      const { command } = await (await pendingPoll).json()
      await host.fetches.get('/api/comfyui/commands/result').fetch(new Request(
        'http://127.0.0.1/api/comfyui/commands/result',
        {
          method: 'POST',
          body: JSON.stringify({
            sessionId: 's1', connectionId: 'panel-pr2', id: command.id, ok: true,
            value: { applied: 1, nodes: 2, links: 1, revision: null, state: 'completed' },
          }),
        },
      ))
      await pending
      return command
    }

    const first = await editInTurn(3, { turnId: 'spoofed' })
    assert.equal(first.turnId, '3', 'a model-supplied turnId never overrides the Host turn')
    const sameTurn = await editInTurn(3)
    assert.equal(sameTurn.turnId, first.turnId, 'edits in one assistant turn share one turnId')
    const nextTurn = await editInTurn(4)
    assert.notEqual(nextTurn.turnId, sameTurn.turnId, 'the next assistant turn gets a new turnId')
    const noTurn = await editInTurn(0)
    assert.equal('turnId' in noTurn, false, 'without a projected turn the field is omitted')

    // An older DSH has no turnBoundaryOf; editing still works and falls back to the command id.
    const originalGet = host.get
    host.get = name => name === 'agents'
      ? { get: id => host.agents.get(id), list: () => [...host.agents.values()] }
      : originalGet.call(host, name)
    try {
      const oldDsh = await editInTurn(5)
      assert.equal('turnId' in oldDsh, false, 'an old DSH omits turnId instead of failing the edit')
    } finally {
      host.get = originalGet
      host.turns.set('s1', 0)
    }
  }

  // The status route is GET-only. DSH rejects a GET whose route does not ask
  // for a buffered body, so the registration must match the other GET routes.
  {
    const route = host.fetches.get('/api/comfyui/commands/status')
    assert.equal(route.requestBody, 'buffered', 'GET status must use a buffered body so DSH can dispatch it')
    const missing = await route.fetch(new Request('http://127.0.0.1/api/comfyui/commands/status'))
    assert.equal(missing.status, 400)
    assert.equal((await missing.json()).error, 'sessionId or id is required')
    const listed = await route.fetch(new Request('http://127.0.0.1/api/comfyui/commands/status?sessionId=s1'))
    assert.equal(listed.status, 200)
    assert.equal((await listed.json()).ok, true)
  }

  // Both command routes cap the body like the state, event and service bridges
  // do. A route without a cap reads whatever a client sends into memory, and the
  // poll is the one a panel can hit every few seconds.
  {
    const polled = await host.fetches.get('/api/comfyui/commands/poll').fetch(new Request(
      'http://127.0.0.1/api/comfyui/commands/poll',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: 's1', pad: 'x'.repeat(100_000) }) },
    ))
    assert.equal(polled.status, 413)
    assert.equal((await polled.json()).error, 'command payload is too large')
    const answered = await host.fetches.get('/api/comfyui/commands/result').fetch(new Request(
      'http://127.0.0.1/api/comfyui/commands/result',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: 's1', id: 'big', pad: 'x'.repeat(1_000_000) }) },
    ))
    assert.equal(answered.status, 413)
    assert.equal((await answered.json()).error, 'command result is too large')
  }

  // A screenshot takes the same command channel: the panel serializes its canvas,
  // the Host keeps the bytes and hands back a path.
  {
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
    const pollShot = host.fetches.get('/api/comfyui/commands/poll').fetch(new Request(
      'http://127.0.0.1/api/comfyui/commands/poll',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: 's1', connectionId: 'panel-pr2', timeoutMs: 3000 }) },
    ))
    await delay(30)
    const shotPromise = s1.tools.get('comfyui_screenshot').execute({}, exec)
    const shotCommand = (await (await pollShot).json()).command
    assert.equal(shotCommand.kind, 'screenshot', 'a screenshot is not an edit: it carries no operations')
    await host.fetches.get('/api/comfyui/commands/result').fetch(new Request(
      'http://127.0.0.1/api/comfyui/commands/result',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          sessionId: 's1',
          id: shotCommand.id,
          ok: true,
          value: { dataUrl: `data:image/png;base64,${png.toString('base64')}`, width: 800, height: 600 },
        }),
      },
    ))
    const shot = parse(await shotPromise)
    assert.equal(shot.bytes, png.byteLength)
    assert.equal(shot.width, 800)
    assert.equal(shot.height, 600)
    assert.deepEqual(readFileSync(shot.path), png, 'the written file must be the panel bytes')
    assert.match(basename(shot.path), /^panel-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.png$/u)
    assert.match(basename(dirname(shot.path)), /^dsh-comfyui-.{6}$/u)
    if (process.platform !== 'win32') {
      assert.equal(statSync(dirname(shot.path)).mode & 0o777, 0o700, 'the screenshot directory is private')
      assert.equal(statSync(shot.path).mode & 0o777, 0o600, 'the screenshot file is private')
    }
    rmSync(shot.path, { force: true })
  }

  // A panel that answers a screenshot without pixels is an error, not an empty file.
  {
    const pollBad = host.fetches.get('/api/comfyui/commands/poll').fetch(new Request(
      'http://127.0.0.1/api/comfyui/commands/poll',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: 's1', connectionId: 'panel-pr2', timeoutMs: 3000 }) },
    ))
    await delay(30)
    const badPromise = s1.tools.get('comfyui_screenshot').execute({}, exec)
    const badCommand = (await (await pollBad).json()).command
    await host.fetches.get('/api/comfyui/commands/result').fetch(new Request(
      'http://127.0.0.1/api/comfyui/commands/result',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId: 's1', id: badCommand.id, ok: true, value: { kind: 'screenshot' } }),
      },
    ))
    await assert.rejects(badPromise, /did not return a PNG/)
  }
}
