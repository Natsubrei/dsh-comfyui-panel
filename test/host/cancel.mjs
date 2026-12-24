/**
 * Cancel and queue-delete semantics, default run targeting and durable owner writes.
 */
import assert from 'node:assert/strict'
import { apply } from '../../index.js'
import {
  UPSTREAM_PORT, addAgent, createHost, createStorage, delay, execOf, host, mock, parse, semantic,
  storage, workflow,
} from './fixtures.mjs'
import { exec, s1 } from './graph-sync.mjs'
import { run } from './runs.mjs'

export async function runCancel() {
  // History already says success, but the prompt is still in the running queue, so
  // the interrupt is only a request until a later read confirms it.
  mock.queue.queue_running = [[1, run.prompt_id, [], {}, []]]
  let cancelled
  try {
    cancelled = parse(await s1.tools.get('comfyui_cancel').execute({ promptId: run.prompt_id }, exec))
  } finally {
    mock.queue.queue_running = []
  }
  assert.deepEqual(cancelled, { cancelled: false, promptId: run.prompt_id, action: 'interrupt_requested', pending: true })
  assert.equal(mock.interruptedBodies.at(-1)?.prompt_id, run.prompt_id)

  // A prompt still waiting in the queue is removed, not interrupted: interrupting
  // it would stop whatever is running instead. Removal counts only once the
  // prompt is gone from both the queue and history.
  {
    const before = mock.interruptedBodies.length
    mock.promptId = 'p-pending'
    try {
      const queued = parse(await s1.tools.get('comfyui_run').execute({}, exec))
      assert.equal(queued.prompt_id, 'p-pending')
      mock.queue.queue_pending = [[1, 'p-pending', [], {}, []]]
      const deleted = parse(await s1.tools.get('comfyui_cancel').execute({ promptId: 'p-pending' }, exec))
      assert.deepEqual(deleted, { cancelled: true, promptId: 'p-pending', action: 'deleted' })
      assert.deepEqual(mock.deletedQueueBodies.at(-1), { delete: ['p-pending'] })
      assert.equal(mock.interruptedBodies.length, before, 'a queued prompt must not be interrupted')
    } finally {
      mock.promptId = 'p1'
      mock.queue.queue_pending = []
    }
  }

  // A delete the queue does not actually apply cannot be reported as cancelled.
  {
    mock.promptId = 'p-stuck'
    mock.removeDeletedPrompts = false
    try {
      const queued = parse(await s1.tools.get('comfyui_run').execute({}, exec))
      assert.equal(queued.prompt_id, 'p-stuck')
      mock.queue.queue_pending = [[1, 'p-stuck', [], {}, []]]
      const stuck = parse(await s1.tools.get('comfyui_cancel').execute({ promptId: 'p-stuck' }, exec))
      assert.deepEqual(stuck, { cancelled: false, promptId: 'p-stuck', action: 'delete_unconfirmed' })
    } finally {
      mock.removeDeletedPrompts = true
      mock.promptId = 'p1'
      mock.queue.queue_pending = []
    }
  }

  // A running prompt is interrupted only once history records the interruption.
  // Asking again, after that, reports the run as already settled.
  {
    const before = mock.interruptedBodies.length
    mock.promptId = 'p-running'
    try {
      const queued = parse(await s1.tools.get('comfyui_run').execute({}, exec))
      assert.equal(queued.prompt_id, 'p-running')
      mock.queue.queue_running = [[1, 'p-running', [], {}, []]]
      mock.afterInterrupt = () => {
        mock.queue.queue_running = mock.queue.queue_running.filter(entry => entry[1] !== 'p-running')
        mock.history['p-running'] = {
          status: { status_str: 'error', messages: [['execution_interrupted', { node_id: '7' }]] },
          outputs: {},
        }
      }
      const interrupted = parse(await s1.tools.get('comfyui_cancel').execute({ promptId: 'p-running' }, exec))
      assert.deepEqual(interrupted, { cancelled: true, promptId: 'p-running', action: 'interrupted' })
      assert.equal(mock.interruptedBodies.length, before + 1)
      assert.equal(mock.interruptedBodies.at(-1)?.prompt_id, 'p-running')
      const again = parse(await s1.tools.get('comfyui_cancel').execute({ promptId: 'p-running' }, exec))
      assert.deepEqual(again, { cancelled: false, promptId: 'p-running', action: 'settled' })
      assert.equal(mock.interruptedBodies.length, before + 1, 'a settled run is not interrupted again')
    } finally {
      mock.afterInterrupt = null
      mock.promptId = 'p1'
      mock.queue.queue_running = []
      delete mock.history['p-running']
    }
  }

  // Without a prompt id, cancel targets the run this session's panel last
  // reported, which is the one the model just queued.
  {
    const sCancel = addAgent(host, 's-cancel')
    const synced = await host.fetches.get('/api/comfyui/state').fetch(new Request(
      'http://127.0.0.1/api/comfyui/state?sessionId=s-cancel',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          sessionId: 's-cancel',
          revision: 1,
          workflow,
          prompt: { 7: { class_type: 'KSampler', inputs: {} }, 4: { class_type: 'UNETLoader', inputs: {} } },
          semantic,
        }),
      },
    ))
    assert.equal(synced.status, 200)
    mock.promptId = 'p-cancel'
    const queued = parse(await sCancel.tools.get('comfyui_run').execute({}, execOf('s-cancel')))
    const evented = await host.fetches.get('/api/comfyui/events').fetch(new Request(
      'http://127.0.0.1/api/comfyui/events',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId: 's-cancel', event: { kind: 'execution_start', promptId: queued.prompt_id } }),
      },
    ))
    assert.equal(evented.status, 200)
    const before = mock.interruptedBodies.length
    const defaulted = parse(await sCancel.tools.get('comfyui_cancel').execute({}, execOf('s-cancel')))
    assert.deepEqual(defaulted, { cancelled: false, promptId: queued.prompt_id, action: 'absent' })
    assert.equal(mock.interruptedBodies.length, before, 'a prompt that is not running is not interrupted')
    mock.promptId = 'p1'
  }

  // A session that synced a workflow but never ran anything has no run to
  // cancel, and must not fall back to a global interrupt.
  {
    const sNoRun = addAgent(host, 's-no-run')
    const synced = await host.fetches.get('/api/comfyui/state').fetch(new Request(
      'http://127.0.0.1/api/comfyui/state?sessionId=s-no-run',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId: 's-no-run', revision: 1, workflow, prompt: {}, semantic }),
      },
    ))
    assert.equal(synced.status, 200)
    await assert.rejects(
      sNoRun.tools.get('comfyui_cancel').execute({}, execOf('s-no-run')),
      /No ComfyUI run to cancel/,
    )
  }

  // POST /prompt carries a process-local number and no create_time. After the
  // process restarts, that number goes backwards; the default progress and
  // cancel target must follow the new run.
  {
    mock.promptId = 'p-before-reset'
    mock.promptNumber = 40
    try {
      const first = parse(await s1.tools.get('comfyui_run').execute({}, exec))
      assert.equal(first.prompt_id, 'p-before-reset')
      mock.promptId = 'p-after-reset'
      mock.promptNumber = 1
      const second = parse(await s1.tools.get('comfyui_run').execute({}, exec))
      assert.equal(second.prompt_id, 'p-after-reset')
      assert.equal('durable' in second, false)
      const progress = parse(await s1.tools.get('comfyui_progress').execute({}, exec))
      assert.equal(progress.run.promptId, 'p-after-reset', 'a restarted queue number does not keep the old run as the default')
      const cancelled = parse(await s1.tools.get('comfyui_cancel').execute({}, exec))
      assert.equal(cancelled.promptId, 'p-after-reset')
      assert.equal(cancelled.action, 'absent')
    } finally {
      mock.promptId = 'p1'
      mock.promptNumber = 1
    }
  }

  // Deleting a queued prompt ends a waiting comfyui_run immediately, and the
  // cancellation is still there after a Host restart because the queue write
  // does not create a history entry.
  {
    mock.promptId = 'p-wait-cancel'
    mock.promptNumber = 6
    mock.queue.queue_pending = [[6, 'p-wait-cancel', [], {}, []]]
    const started = Date.now()
    const waiting = s1.tools.get('comfyui_run').execute({ wait: true, timeoutMs: 4000 }, exec)
    try {
      const deadline = Date.now() + 2000
      while (storage.state.run_owners.get('p-wait-cancel') === undefined) {
        if (Date.now() > deadline) break
        await delay(20)
      }
      mock.failRunOwnerPuts = 1
      const deleted = parse(await s1.tools.get('comfyui_cancel').execute({ promptId: 'p-wait-cancel' }, exec))
      assert.deepEqual(deleted, { cancelled: true, promptId: 'p-wait-cancel', action: 'deleted', durable: false })
      const finished = parse(await waiting)
      assert.equal(finished.prompt_id, 'p-wait-cancel')
      assert.equal(finished.cancelled, true)
      assert.equal('timedOut' in finished, false)
      assert.equal('history' in finished, false)
      assert.ok(Date.now() - started < 3000, 'a confirmed delete ends the wait before the timeout')
      assert.equal(mock.history['p-wait-cancel'], undefined, 'queue deletion does not write history')
      assert.equal(storage.state.run_owners.get('p-wait-cancel')?.status, undefined, 'the failed write did not persist the cancellation')
      const progress = parse(await s1.tools.get('comfyui_progress').execute({ promptId: 'p-wait-cancel' }, exec))
      assert.equal(progress.run.status, 'cancelled')
      assert.equal(storage.state.run_owners.get('p-wait-cancel')?.status, 'cancelled', 'the next query retries the cancellation write')
    } finally {
      mock.failRunOwnerPuts = 0
      mock.queue.queue_pending = []
      mock.promptId = 'p1'
      mock.promptNumber = 1
    }
  }

  {
    const revived = createHost(createStorage(storage.state))
    apply(revived, { upstream: `http://127.0.0.1:${UPSTREAM_PORT}`, prefix: '/comfyui' })
    const revivedScope = addAgent(revived, 's1')
    try {
      await delay(50)
      const posted = await revived.fetches.get('/api/comfyui/state').fetch(new Request(
        'http://127.0.0.1/api/comfyui/state?sessionId=s1',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId: 's1', revision: 1, workflow, prompt: {}, semantic, clientId: '0f3c2b1a9d8e7f60' }),
        },
      ))
      assert.equal(posted.status, 200)
      const progress = parse(await revivedScope.tools.get('comfyui_progress').execute({ promptId: 'p-wait-cancel' }, exec))
      assert.equal(progress.run.status, 'cancelled', 'a restarted Host still treats the deleted queue item as cancelled')
      assert.equal(progress.hostRun.status, 'cancelled')
      const again = parse(await revivedScope.tools.get('comfyui_cancel').execute({ promptId: 'p-wait-cancel' }, exec))
      assert.deepEqual(again, { cancelled: false, promptId: 'p-wait-cancel', action: 'settled' })

      storage.state.run_owners.set('p-stale', { sessionId: 's1' })
      const seen = () => mock.historyReads.filter(id => id === 'p-stale').length
      const before = seen()
      const evented = await revived.fetches.get('/api/comfyui/events').fetch(new Request(
        'http://127.0.0.1/api/comfyui/events',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId: 's1', event: { kind: 'execution_start', promptId: 'p-stale' } }),
        },
      ))
      assert.equal(evented.status, 200)
      const untouched = parse(await revivedScope.tools.get('comfyui_progress').execute({}, exec))
      assert.notEqual(untouched.run?.promptId, 'p-stale')
      await delay(2500)
      assert.equal(seen(), before, 'a persisted owner does not start a background watch from a socket event')
      const inspected = parse(await revivedScope.tools.get('comfyui_progress').execute({ promptId: 'p-stale' }, exec))
      assert.equal(inspected.run.promptId, 'p-stale')
      assert.ok(seen() > before, 'an explicit progress inspects the run')
    } finally {
      revived.dispose()
    }
  }

  // A durable owner put that fails still returns the queued prompt id. The same
  // session's next save retries and then the owner is on disk.
  {
    mock.failRunOwnerPuts = 2
    mock.promptId = 'p-undurable'
    try {
      const queued = parse(await s1.tools.get('comfyui_run').execute({ wait: true, timeoutMs: 3000 }, exec))
      assert.equal(queued.prompt_id, 'p-undurable')
      assert.equal(queued.queued, true)
      assert.equal(queued.durable, false)
      assert.equal('timedOut' in queued, false)
      assert.equal('cancelled' in queued, false)
      assert.equal(storage.state.run_owners.has('p-undurable'), false, 'the failed put does not land in the domain')
      const progress = parse(await s1.tools.get('comfyui_progress').execute({ promptId: 'p-undurable' }, exec))
      assert.equal(progress.run.promptId, 'p-undurable')
      assert.equal(storage.state.run_owners.get('p-undurable')?.sessionId, 's1', 'the same owner can retry the save')
    } finally {
      mock.failRunOwnerPuts = 0
      mock.promptId = 'p1'
    }
  }

  // Without a reported socket the Host falls back to its own client id.
  {
    const s3 = addAgent(host, 's3')
    const posted = await host.fetches.get('/api/comfyui/state').fetch(new Request(
      'http://127.0.0.1/api/comfyui/state?sessionId=s3',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId: 's3', revision: 1, workflow, prompt: {}, semantic }),
      },
    ))
    assert.equal(posted.status, 200)
    mock.promptId = 'p-s3'
    try {
      await s3.tools.get('comfyui_run').execute({}, execOf('s3'))
      assert.match(mock.queuedBodies.at(-1)?.client_id ?? '', /^dsh-comfyui-/)
    } finally {
      mock.promptId = 'p1'
    }
  }

  // The browser cancel route uses the same ownership check as the tool: a
  // foreign prompt is refused before any queue or interrupt request, an
  // unknown session is rejected, and this session's own prompt is cancelled
  // through the shared queue protocol.
  {
    const sOwner = addAgent(host, 's-cancel-route-owner')
    addAgent(host, 's-cancel-route-other')
    const synced = await host.fetches.get('/api/comfyui/state').fetch(new Request(
      'http://127.0.0.1/api/comfyui/state',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId: 's-cancel-route-owner', revision: 1, workflow, prompt: {}, semantic }),
      },
    ))
    assert.equal(synced.status, 200)
    const cancelRoute = host.fetches.get('/api/comfyui/cancel')
    assert.ok(cancelRoute !== undefined, 'the Host registers the cancel route')
    const postCancel = (sessionId, promptId) => cancelRoute.fetch(new Request('http://127.0.0.1/api/comfyui/cancel', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(promptId === undefined ? { sessionId } : { sessionId, promptId }),
    }))
    mock.promptId = 'p-route-own'
    try {
      const queued = parse(await sOwner.tools.get('comfyui_run').execute({}, execOf('s-cancel-route-owner')))
      assert.equal(queued.prompt_id, 'p-route-own')
      mock.queue.queue_pending = [[1, 'p-route-own', [], {}, []]]
      const interruptedBefore = mock.interruptedBodies.length
      const deletedBefore = mock.deletedQueueBodies.length

      const foreign = await postCancel('s-cancel-route-other', 'p-route-own')
      assert.equal(foreign.status, 404)
      assert.deepEqual(await foreign.json(), { ok: false, error: 'This ComfyUI prompt does not belong to this session.' })
      assert.equal(mock.interruptedBodies.length, interruptedBefore, 'a refused cancel does not interrupt')
      assert.equal(mock.deletedQueueBodies.length, deletedBefore, 'a refused cancel does not delete from the queue')

      const unknown = await postCancel('s-cancel-route-unknown', 'p-route-own')
      assert.equal(unknown.status, 400)
      assert.deepEqual(await unknown.json(), { ok: false, error: 'unknown session' })

      const own = await postCancel('s-cancel-route-owner', 'p-route-own')
      assert.equal(own.status, 200)
      assert.deepEqual(await own.json(), { ok: true, cancelled: true, promptId: 'p-route-own', action: 'deleted' })
      assert.deepEqual(mock.deletedQueueBodies.at(-1), { delete: ['p-route-own'] })
      assert.equal(mock.interruptedBodies.length, interruptedBefore, 'a queued prompt is deleted, not interrupted')
    } finally {
      mock.promptId = 'p1'
      mock.queue.queue_pending = []
    }
  }

  // The event route tells the browser whether this session owns the prompt:
  // the owning session may show it, another session must not.
  {
    const sEvent = addAgent(host, 's-event-owner')
    addAgent(host, 's-event-other')
    const synced = await host.fetches.get('/api/comfyui/state').fetch(new Request(
      'http://127.0.0.1/api/comfyui/state',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId: 's-event-owner', revision: 1, workflow, prompt: {}, semantic }),
      },
    ))
    assert.equal(synced.status, 200)
    mock.promptId = 'p-event-owned'
    try {
      const queued = parse(await sEvent.tools.get('comfyui_run').execute({}, execOf('s-event-owner')))
      assert.equal(queued.prompt_id, 'p-event-owned')
      const postEvent = (sessionId, event) => host.fetches.get('/api/comfyui/events').fetch(new Request(
        'http://127.0.0.1/api/comfyui/events',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId, event }),
        },
      ))
      const own = await postEvent('s-event-owner', { kind: 'execution_start', promptId: 'p-event-owned' })
      assert.equal(own.status, 200)
      assert.equal((await own.json()).owned, true, 'the owning session records its prompt')
      const foreign = await postEvent('s-event-other', { kind: 'execution_start', promptId: 'p-event-owned' })
      assert.equal(foreign.status, 200)
      assert.equal((await foreign.json()).owned, false, 'another session cannot record this prompt')
      const neutral = await postEvent('s-event-owner', { kind: 'status', queueRemaining: 0 })
      assert.equal((await neutral.json()).owned, true, 'an event without a prompt id has no foreign owner')
    } finally {
      mock.promptId = 'p1'
    }
  }
}
