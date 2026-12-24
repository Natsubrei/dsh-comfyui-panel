/**
 * The command channel, through its own interface. No Host and no panel.
 */
import assert from 'node:assert/strict'
import { createCommandChannel, takeCommand } from '../server/commands.js'

{
  const now = Date.now()
  const queue = [{ id: 'stale', at: now - 120_000 }, { id: 'fresh', at: now - 5_000 }]
  assert.equal(takeCommand(queue, now).id, 'fresh', 'the expired command is skipped, not returned after it')
  assert.equal(queue.length, 0, 'skipping discards it: a later poll must not revive it')
  assert.equal(takeCommand([{ id: 'stale', at: now - 61_000 }], now), null)
  assert.equal(takeCommand([], now), null)
}

{
  const channels = createCommandChannel()
  const operations = [{ op: 'remove_node', id: 1 }]
  const awaited = channels.ask('s-cmd', { id: 'cmd-2', operations }, { timeoutMs: 5000, what: 'edit' })
  const polled = await channels.poll('s-cmd', { timeoutMs: 1000, connectionId: 'panel-a' })
  assert.equal(polled.status, 200)
  assert.equal(polled.body.command?.id, 'cmd-2')
  assert.deepEqual(polled.body.command?.operations, operations)
  assert.equal(channels.connected('s-cmd'), true)
  assert.deepEqual(
    channels.answer('cmd-2', { ok: true, value: { nodes: 2, links: 1 } }, { sessionId: 's-cmd', connectionId: 'panel-a' }),
    { accepted: true, late: false, state: 'completed' },
  )
  assert.deepEqual(await awaited, {
    ok: true,
    value: { nodes: 2, links: 1 },
    error: null,
    state: 'completed',
    retryable: false,
  })
  assert.deepEqual(
    channels.answer('cmd-2', { ok: true }, { sessionId: 's-cmd' }),
    { accepted: true, late: true, state: 'completed' },
    'a second receipt is accepted as late but does not re-open the waiter',
  )

  const expired = channels.ask('s-cmd', { id: 'cmd-3', at: Date.now() }, { timeoutMs: 20, what: 'screenshot' })
  await assert.rejects(expired, /did not answer the screenshot in time/)
  assert.equal(
    (await channels.poll('s-cmd', { timeoutMs: 1000 })).body.command,
    null,
    'an expired command is never handed to a later poll',
  )

  const waiting = channels.poll('s-gone', { timeoutMs: 5000 })
  channels.release('s-gone')
  assert.deepEqual(await waiting, { body: { ok: true, command: null, editing: false }, status: 200 })
  assert.equal(channels.connected('s-gone'), false)
}

{
  const channels = createCommandChannel()
  const controller = new AbortController()
  controller.abort()
  const dead = await channels.poll('s-abort', { timeoutMs: 5000, signal: controller.signal })
  assert.equal(dead.status, 499)
  const awaited = channels.ask('s-abort', { id: 'cmd-live', operations: [] }, { timeoutMs: 5000, what: 'edit' })
  const polled = await channels.poll('s-abort', { timeoutMs: 1000 })
  assert.equal(polled.body.command?.id, 'cmd-live', 'an already-aborted poll must not take the next command')
  assert.equal(channels.answer('cmd-live', { ok: true, value: { applied: 1 } }).accepted, true)
  await awaited
}

{
  const channels = createCommandChannel()
  const awaited = channels.ask('s-queued', { id: 'cmd-queued', operations: [] }, { timeoutMs: 5000, what: 'edit' })
  const controller = new AbortController()
  controller.abort()
  const dead = await channels.poll('s-queued', { timeoutMs: 1000, signal: controller.signal })
  assert.equal(dead.status, 499)
  assert.equal(dead.body.command, undefined, 'an aborted poll must not be handed a command that was already queued')
  const live = await channels.poll('s-queued', { timeoutMs: 1000 })
  assert.equal(live.body.command?.id, 'cmd-queued')
  assert.equal(channels.answer('cmd-queued', { ok: true, value: { applied: 1 } }).accepted, true)
  await awaited
}

{
  const channels = createCommandChannel()
  const controller = new AbortController()
  const options = { timeoutMs: 5000, what: 'edit', signal: controller.signal }
  const queued = channels.ask('s', { id: 'queued' }, options)
  controller.abort()
  await assert.rejects(queued, { name: 'AbortError' })
  await assert.rejects(channels.ask('s', { id: 'pre-aborted' }, options), /before it reached ComfyUI/)
  const poll = channels.poll('s')
  const next = channels.ask('s', { id: 'next' }, { timeoutMs: 5000, what: 'edit' })
  assert.equal((await poll).body.command?.id, 'next', 'an aborted command cannot reach a later poll')
  channels.answer('next', { ok: true })
  await next
}

{
  const channels = createCommandChannel()
  const controller = new AbortController()
  const poll = channels.poll('s')
  const claimed = channels.ask('s', { id: 'claimed' }, { timeoutMs: 5000, what: 'edit', signal: controller.signal })
  assert.equal((await poll).body.command?.id, 'claimed')
  controller.abort()
  const unknown = await claimed
  assert.equal(unknown.state, 'unknown')
  assert.equal(unknown.retryable, false)
  assert.match(unknown.error ?? '', /result is unknown/)
  assert.deepEqual(
    channels.answer('claimed', { ok: true, value: { applied: 1 } }, { sessionId: 's' }),
    { accepted: true, late: true, state: 'completed' },
    'a late receipt after unknown replaces the cache with the real result',
  )
  assert.equal(channels.status({ id: 'claimed' }).commands[0]?.state, 'completed')

  const queued = channels.ask('s', { id: 'queued' }, { timeoutMs: 5000, what: 'edit' })
  const inFlight = channels.ask('other', { id: 'in-flight' }, { timeoutMs: 5000, what: 'edit' })
  await channels.poll('other', { connectionId: 'panel-b' })
  const parked = channels.poll('other')
  channels.close()
  await assert.rejects(queued, /plugin was unloaded/)
  const closedClaimed = await inFlight
  assert.equal(closedClaimed.state, 'unknown')
  assert.equal(closedClaimed.retryable, false)
  assert.deepEqual(await parked, { body: { ok: true, command: null, editing: false }, status: 200 })
  assert.equal((await channels.poll('s')).status, 503)
  assert.equal(channels.connected('other'), false)
  await assert.rejects(channels.ask('s', { id: 'after-close' }, { timeoutMs: 5000, what: 'edit' }), /plugin was unloaded/)
}

{
  const channels = createCommandChannel({ receiptCacheMax: 2, receiptTtlMs: 60_000 })
  const first = channels.ask('s-late', { id: 'late-1', operations: [] }, { timeoutMs: 30, what: 'edit' })
  assert.equal((await channels.poll('s-late', { connectionId: 'panel-c' })).body.command?.id, 'late-1')
  const timedOut = await first
  assert.equal(timedOut.state, 'unknown')
  assert.equal(timedOut.retryable, false)
  assert.deepEqual(
    channels.answer('late-1', { ok: true, value: { applied: 3 } }, { sessionId: 's-late', connectionId: 'panel-c' }),
    { accepted: true, late: true, state: 'completed' },
  )
  assert.equal(channels.status({ sessionId: 's-late', id: 'late-1' }).commands[0]?.result?.value?.applied, 3)

  assert.deepEqual(
    channels.answer('late-1', { ok: true }, { sessionId: 's-other', connectionId: 'panel-c' }),
    { accepted: false, late: true, state: 'completed' },
    'a receipt from another session is rejected',
  )
  assert.deepEqual(
    channels.answer('late-1', { ok: true }, { sessionId: 's-late', connectionId: 'panel-other' }),
    { accepted: false, late: true, state: 'completed' },
    'a receipt from another connection is rejected',
  )
}

{
  const channels = createCommandChannel({ receiptCacheMax: 2 })
  for (const id of ['a', 'b', 'c']) {
    const ask = channels.ask('s-cache', { id, operations: [] }, { timeoutMs: 5000, what: 'edit' })
    await channels.poll('s-cache', { connectionId: 'panel-d' })
    assert.equal(channels.answer(id, { ok: true, value: { id } }, { sessionId: 's-cache', connectionId: 'panel-d' }).accepted, true)
    await ask
  }
  const listed = channels.status({ sessionId: 's-cache' }).commands.map(command => command.id)
  assert.deepEqual(listed, ['b', 'c'], 'the receipt cache drops the oldest entries first')
}


{
  const channels = createCommandChannel()
  const first = channels.poll('s-edit-rights', { timeoutMs: 5000, connectionId: 'panel-old' })
  const second = channels.poll('s-edit-rights', { timeoutMs: 5000, connectionId: 'panel-new' })
  assert.deepEqual(await first, { body: { ok: true, command: null, editing: false }, status: 200 })
  assert.equal(channels.editingConnection('s-edit-rights'), 'panel-new')
  const ask = channels.ask('s-edit-rights', { id: 'only-new', operations: [{ op: 'remove_node', id: 1 }] }, { timeoutMs: 5000, what: 'edit' })
  assert.equal((await second).body.command?.id, 'only-new', 'only the editing connection receives the command')
  assert.equal(channels.answer('only-new', { ok: true, value: { applied: 1 } }, { sessionId: 's-edit-rights', connectionId: 'panel-new' }).accepted, true)
  await ask

  const parkedNew = channels.poll('s-edit-rights', { timeoutMs: 1500, connectionId: 'panel-new' })
  const returningOld = channels.poll('s-edit-rights', { timeoutMs: 1000, connectionId: 'panel-old' })
  assert.deepEqual(await returningOld, { body: { ok: true, command: null, editing: false }, status: 200 })
  assert.equal(channels.editingConnection('s-edit-rights'), 'panel-new', 'a window that already lost edit rights does not take them back by polling')
  const queued = channels.ask('s-edit-rights', { id: 'for-new', operations: [] }, { timeoutMs: 5000, what: 'edit' })
  assert.equal((await parkedNew).body.command?.id, 'for-new', 'the editing connection still receives the command')
  channels.answer('for-new', { ok: true, value: { applied: 0 } }, { sessionId: 's-edit-rights', connectionId: 'panel-new' })
  await queued
}

{
  // A parked poll reports the rights at settlement, after the other window took them.
  const channels = createCommandChannel()
  const parkedA = channels.poll('s-takeover', { timeoutMs: 5000, connectionId: 'panel-a' })
  const polledB = await channels.poll('s-takeover', { timeoutMs: 1000, connectionId: 'panel-b' })
  assert.equal(polledB.body.editing, true)
  assert.deepEqual(await parkedA, { body: { ok: true, command: null, editing: false }, status: 200 })
  assert.equal(channels.editingConnection('s-takeover'), 'panel-b')
}

{
  const channels = createCommandChannel({ queueIdleMs: 1000 })
  await channels.poll('s-idle', { timeoutMs: 1000 })
  assert.equal(channels.connected('s-idle'), true)
  await new Promise(resolve => setTimeout(resolve, 100))
  const next = channels.poll('s-fresh', { timeoutMs: 1000 })
  assert.equal(channels.connected('s-idle'), false, 'an idle empty queue state is dropped when another session polls')
  channels.release('s-fresh')
  await next
}

{
  const channels = createCommandChannel()
  await channels.poll('s-anon', { timeoutMs: 1000, connectionId: 'panel-live' })
  const ask = channels.ask('s-anon', { id: 'held', operations: [] }, { timeoutMs: 4000, what: 'edit' })
  const anonymous = await channels.poll('s-anon', { timeoutMs: 1000 })
  assert.equal(anonymous.body.command, null, 'an anonymous poll does not take a command while a named connection holds edit rights')
  const owner = channels.poll('s-anon', { timeoutMs: 1000, connectionId: 'panel-live' })
  assert.equal((await owner).body.command?.id, 'held')
  channels.answer('held', { ok: true, value: {} }, { sessionId: 's-anon', connectionId: 'panel-live' })
  await ask
}

{
  const channels = createCommandChannel()
  const abort = new AbortController()
  const holder = channels.poll('s-gone', { timeoutMs: 5000, connectionId: 'panel-closing', signal: abort.signal })
  await channels.poll('s-gone', { timeoutMs: 1000, connectionId: 'panel-other' })
  assert.equal(channels.editingConnection('s-gone'), 'panel-other')
  // panel-other is new, so it takes rights. Close it, then the earlier window can take over.
  const otherAbort = new AbortController()
  const other = channels.poll('s-gone', { timeoutMs: 5000, connectionId: 'panel-other', signal: otherAbort.signal })
  otherAbort.abort()
  assert.equal((await other).status, 499)
  const resumed = channels.poll('s-gone', { timeoutMs: 1000, connectionId: 'panel-closing' })
  assert.equal(channels.editingConnection('s-gone'), 'panel-closing', 'a previous window takes edit rights after the holder disconnects')
  abort.abort()
  await holder
  await resumed
}
console.log('commands test passed')
