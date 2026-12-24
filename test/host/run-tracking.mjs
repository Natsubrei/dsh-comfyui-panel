/**
 * Execution events, queue joins, ownership checks and Host-side run tracking.
 */
import assert from 'node:assert/strict'
import {
  addAgent, execOf, host, mock, parse, semantic, workflow,
} from './fixtures.mjs'
import { exec, s1, s2 } from './graph-sync.mjs'

export async function runRunTracking() {
  const sendEvent = event => host.fetches.get('/api/comfyui/events').fetch(new Request(
    'http://127.0.0.1/api/comfyui/events',
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: 's1', event }) },
  ))
  assert.equal((await sendEvent({ kind: 'execution_start', promptId: 'p1' })).status, 200)
  assert.equal((await sendEvent({ kind: 'executing', promptId: 'p1', node: '7' })).status, 200)
  assert.equal((await sendEvent({ kind: 'progress', promptId: 'p1', node: '7', value: 3, max: 12 })).status, 200)
  assert.equal((await sendEvent({ kind: 'not-a-real-event' })).status, 400)

  const progress = parse(await s1.tools.get('comfyui_progress').execute({ promptId: 'p1' }, exec))
  assert.equal(progress.run.status, 'completed', 'a late execution_start cannot reopen a completed run')
  assert.equal(progress.hostRun.status, 'completed')
  assert.equal(progress.run.value, null)
  assert.equal(progress.queue.pending, 0)
  const beforeSettledCancel = mock.interruptedBodies.length
  const settled = parse(await s1.tools.get('comfyui_cancel').execute({ promptId: 'p1' }, exec))
  assert.deepEqual(settled, { cancelled: false, promptId: 'p1', action: 'settled' })
  assert.equal(mock.interruptedBodies.length, beforeSettledCancel, 'a finished run is not interrupted')

  // A run that is still in the queue keeps the panel's step counters. The default
  // target is this session's latest submission, not a prompt another session owns.
  {
    mock.promptId = 'p-live'
    mock.queue.queue_running = [[4, 'p-live', {}, { client_id: '0f3c2b1a9d8e7f60', dsh_session_id: 's1' }, []]]
    try {
      const queued = parse(await s1.tools.get('comfyui_run').execute({}, exec))
      assert.equal(queued.prompt_id, 'p-live')
      assert.equal((await sendEvent({ kind: 'progress', promptId: 'p-live', node: '7', value: 3, max: 12 })).status, 200)
      const live = parse(await s1.tools.get('comfyui_progress').execute({}, exec))
      assert.equal(live.run.promptId, 'p-live')
      assert.equal(live.run.status, 'running')
      assert.equal(live.run.value, 3)
      assert.equal(live.run.max, 12)
      assert.equal(live.hasPanelEvents, true)
      assert.equal(live.hostRun.status, 'running')
      assert.equal(live.queue.pending, 0)
    } finally {
      mock.promptId = 'p1'
      mock.queue.queue_running = []
    }
  }

  // A Run-button submission uses ComfyUI's queue timestamp rather than a Tool's
  // submission ticket. It becomes the default even if the process reset its number.
  {
    mock.promptId = 'p-tool-before-panel-reset'
    mock.promptNumber = 50
    try {
      await s1.tools.get('comfyui_run').execute({}, exec)
      mock.queue.queue_running = [[1, 'p-panel-after-reset', {}, { client_id: '0f3c2b1a9d8e7f60', create_time: Date.now() + 1 }, []]]
      assert.equal((await sendEvent({ kind: 'execution_start', promptId: 'p-panel-after-reset' })).status, 200)
      const progress = parse(await s1.tools.get('comfyui_progress').execute({}, exec))
      assert.equal(progress.run.promptId, 'p-panel-after-reset')
      const before = mock.interruptedBodies.length
      const cancelled = parse(await s1.tools.get('comfyui_cancel').execute({}, exec))
      assert.equal(cancelled.promptId, 'p-panel-after-reset')
      assert.deepEqual(mock.interruptedBodies.slice(before), [{ prompt_id: 'p-panel-after-reset' }])
    } finally {
      mock.queue.queue_running = []
      mock.promptId = 'p1'
      mock.promptNumber = 1
    }
  }

  // A panel that attached after `execution_start` still has to show the run as
  // running rather than leave it "queued" until the success event lands. The
  // queue entry's socket is what lets this session claim a prompt it did not submit.
  {
    mock.queue.queue_pending = [[8, 'p2', {}, { client_id: '0f3c2b1a9d8e7f60' }, []]]
    try {
      assert.equal((await sendEvent({ kind: 'progress', promptId: 'p2', node: '9', value: 1, max: 4 })).status, 200)
      const joined = parse(await s1.tools.get('comfyui_progress').execute({ promptId: 'p2' }, exec))
      assert.equal(joined.run.status, 'running', 'a progress event proves the run started')
      assert.ok(Number.isFinite(joined.run.startedAt), 'the record counts from the first event it saw')
      assert.equal(joined.hostRun.status, 'queued')
    } finally {
      mock.queue.queue_pending = []
    }
  }

  {
    const synced = await host.fetches.get('/api/comfyui/state').fetch(new Request(
      'http://127.0.0.1/api/comfyui/state?sessionId=s2',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId: 's2', revision: 1, workflow, prompt: {}, semantic }),
      },
    ))
    assert.equal(synced.status, 200)
    const before = mock.interruptedBodies.length
    await assert.rejects(
      s2.tools.get('comfyui_progress').execute({ promptId: 'p1' }, execOf('s2')),
      /does not belong to this session/,
    )
    await assert.rejects(
      s2.tools.get('comfyui_cancel').execute({ promptId: 'p1' }, execOf('s2')),
      /does not belong to this session/,
    )
    await assert.rejects(
      s1.tools.get('comfyui_progress').execute({ promptId: 'p-foreign' }, exec),
      /does not belong to this session/,
    )
    assert.equal(mock.interruptedBodies.length, before, 'another session must not interrupt this session\'s run')
  }

  // A run the Host queued is tracked without the panel. comfyui_progress drives
  // the poller, so the answer is immediate; the second call sees the history and
  // the output file even though no panel is mounted to relay execution events.
  {
    const hostSession = 's-host-run'
    const synced = await host.fetches.get('/api/comfyui/state').fetch(new Request(
      `http://127.0.0.1/api/comfyui/state?sessionId=${hostSession}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          sessionId: hostSession,
          revision: 1,
          workflow,
          prompt: { 7: { class_type: 'KSampler', inputs: {} } },
          semantic,
        }),
      },
    ))
    assert.equal(synced.status, 200)
    const hostScope = addAgent(host, hostSession)
    const readRun = async (sessionId, page = {}) => {
      const response = await host.fetches.get('/api/comfyui/state').fetch(new Request(
        `http://127.0.0.1/api/comfyui/state?${new URLSearchParams({ sessionId, ...page })}`,
      ))
      assert.equal(response.status, 200)
      return (await response.json()).run
    }
    assert.equal(await readRun(hostSession), null, 'the latest run is empty before the first submission')
    mock.promptId = 'p-host'
    mock.promptNodeErrors = {
      5: { class_type: 'CheckpointLoaderSimple', dependent_outputs: ['9'], errors: [{ type: 'value_not_in_list' }] },
    }
    mock.queue.queue_running = [[1, 'p-host', [], { dsh_session_id: hostSession }, []]]
    try {
      const queued = parse(await hostScope.tools.get('comfyui_run').execute({}, execOf(hostSession)))
      assert.equal(queued.prompt_id, 'p-host')
      assert.equal(queued.queued, true)
      assert.deepEqual(queued.node_errors, mock.promptNodeErrors, 'an accepted prompt can skip invalid outputs')
      assert.equal((await readRun(hostSession)).status, 'queued')
      const running = parse(await hostScope.tools.get('comfyui_progress').execute({}, execOf(hostSession)))
      assert.equal(running.panelConnected, false)
      assert.equal(running.hostRun.promptId, 'p-host')
      assert.equal(running.hostRun.status, 'running', 'the Host reads the queue when no panel is there')
      assert.equal(running.run.status, 'running', 'the host record is the latest run without panel events')
      assert.equal((await readRun(hostSession)).status, 'running')

      mock.queue.queue_running = []
      mock.history['p-host'] = {
        status: { status_str: 'success', completed: true, messages: [] },
        outputs: { 7: { images: [
          { filename: 'dsh-run_0001_.png', subfolder: 'run #1', type: 'output' },
          { filename: 'preview.png', subfolder: '', type: 'temp' },
          { filename: 'metadata.txt', subfolder: '', type: 'output' },
        ] } },
      }
      const finished = parse(await hostScope.tools.get('comfyui_progress').execute({}, execOf(hostSession)))
      assert.equal(finished.hostRun.status, 'completed')
      assert.equal(finished.hostRun.outputs[7].images[0].filename, 'dsh-run_0001_.png')
      const historyReadsBefore = mock.historyReads.length
      const completed = await readRun(hostSession)
      assert.equal(completed.promptId, 'p-host')
      assert.equal(completed.status, 'completed')
      assert.equal(completed.observation, 'confirmed')
      assert.equal(completed.startedAt, running.run.startedAt)
      assert.deepEqual(completed.items.map(item => item.filename), ['dsh-run_0001_.png'])
      assert.equal(completed.items[0].kind, 'image')
      assert.equal(completed.nextOffset, null)
      const changed = await readRun(hostSession, { offset: '8', pageFor: 'older' })
      assert.equal(changed.offset, 0, 'a new run starts on its own first page')
      assert.deepEqual(changed.items, completed.items)
      assert.equal(mock.historyReads.length, historyReadsBefore, 'state polling reads the tracker without probing upstream')
      assert.notEqual((await readRun('s1'))?.promptId, 'p-host', 'the route reports only the named session’s run')

      mock.promptId = 'p-host-wait'
      mock.history['p-host-wait'] = mock.history['p-host']
      const waited = parse(await hostScope.tools.get('comfyui_run').execute({ wait: true }, execOf(hostSession)))
      assert.deepEqual(waited.node_errors, mock.promptNodeErrors, 'waiting retains partial validation errors')
      assert.equal(waited.status, 'completed')
      assert.equal('history' in waited, false, 'the wait result summarizes history')

      mock.promptId = 'p-host-error'
      mock.history['p-host-error'] = {
        status: { status_str: 'error', messages: [['execution_error', { node_id: '4:7', exception_message: 'Incompatible image shape' }]] },
        outputs: { 7: { images: [
          ...Array.from({ length: 5 }, (_, i) => ({ filename: `unsupported-${i}.txt`, type: 'output' })),
          ...Array.from({ length: 9 }, (_, i) => ({ filename: `image-${i}.png`, type: 'output' })),
        ] } },
      }
      const failedWait = parse(await hostScope.tools.get('comfyui_run').execute({ wait: true }, execOf(hostSession)))
      assert.equal(failedWait.status, 'error')
      assert.equal(failedWait.node, '4:7')
      assert.equal(failedWait.error, 'Incompatible image shape')
      assert.equal('history' in failedWait, false)
      const failed = await readRun(hostSession)
      assert.equal(failed.status, 'error')
      assert.equal(failed.node, '4:7')
      assert.equal(failed.error, 'Incompatible image shape')
      assert.deepEqual(failed.items.map(item => item.filename), Array.from({ length: 8 }, (_, i) => `image-${i}.png`))
      assert.equal(failed.nextOffset, 8)
      const last = await readRun(hostSession, { offset: '8', pageFor: failed.promptId })
      assert.deepEqual(last.items.map(item => item.filename), ['image-8.png'])
      assert.equal(last.previousOffset, 0)
      assert.equal(last.nextOffset, null)
    } finally {
      mock.promptId = 'p1'
      mock.promptNodeErrors = {}
      mock.queue.queue_running = []
      delete mock.history['p-host-wait']
      delete mock.history['p-host-error']
    }
  }

  // A run the panel's Queue button started reaches the Host only as events. The
  // event route starts the Host's own watch, so `hostRun` keeps moving to the
  // terminal state after the panel is gone.
  {
    const panelSession = 's-panel-run'
    const synced = await host.fetches.get('/api/comfyui/state').fetch(new Request(
      `http://127.0.0.1/api/comfyui/state?sessionId=${panelSession}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          sessionId: panelSession,
          revision: 1,
          workflow,
          prompt: { 7: { class_type: 'KSampler', inputs: {} } },
          semantic,
          clientId: 'aa11bb22cc33dd44',
        }),
      },
    ))
    assert.equal(synced.status, 200)
    const panelScope = addAgent(host, panelSession)
    mock.queue.queue_pending = [[1, 'p-panel', [], { dsh_session_id: panelSession, client_id: 'aa11bb22cc33dd44' }, []]]
    try {
      const evented = await host.fetches.get('/api/comfyui/events').fetch(new Request(
        'http://127.0.0.1/api/comfyui/events',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            sessionId: panelSession,
            event: { kind: 'execution_start', promptId: 'p-panel' },
          }),
        },
      ))
      assert.equal(evented.status, 200)
      const queued = parse(await panelScope.tools.get('comfyui_progress').execute({ promptId: 'p-panel' }, execOf(panelSession)))
      assert.equal(queued.panelConnected, false)
      assert.equal(queued.hostRun.promptId, 'p-panel')
      assert.equal(queued.hostRun.status, 'queued', 'the Host follows a run the panel started')

      mock.queue.queue_pending = []
      mock.queue.queue_running = [[2, 'p-panel', [], {}, []]]
      const running = parse(await panelScope.tools.get('comfyui_progress').execute({ promptId: 'p-panel' }, execOf(panelSession)))
      assert.equal(running.hostRun.status, 'running', 'the queue moves the record without the panel')

      mock.queue.queue_running = []
      mock.history['p-panel'] = {
        status: { status_str: 'success', completed: true, messages: [] },
        outputs: { 7: { images: [{ filename: 'panel-run_0001_.png', subfolder: '', type: 'output' }] } },
      }
      const finished = parse(await panelScope.tools.get('comfyui_progress').execute({ promptId: 'p-panel' }, execOf(panelSession)))
      assert.equal(finished.hostRun.status, 'completed')
      assert.equal(finished.hostRun.outputs[7].images[0].filename, 'panel-run_0001_.png')

      // `status` and `execution_cached` carry no live run, even when a prompt id
      // rides along, so they must not start a watch.
      const statused = await host.fetches.get('/api/comfyui/events').fetch(new Request(
        'http://127.0.0.1/api/comfyui/events',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId: panelSession, event: { kind: 'status', promptId: 'p-status-only' } }),
        },
      ))
      assert.equal(statused.status, 200)
      await assert.rejects(
        panelScope.tools.get('comfyui_progress').execute({ promptId: 'p-status-only' }, execOf(panelSession)),
        /does not belong to this session/,
        'a status event names no run to follow',
      )
    } finally {
      delete mock.history['p-panel']
      mock.queue.queue_pending = []
      mock.queue.queue_running = []
    }
  }
}
