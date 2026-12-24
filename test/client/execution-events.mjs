/**
 * The editor event relay: mapping the frontend's bus payloads to Host events,
 * forwarding them, and the iframe client id the Host queues for.
 */
import assert from 'node:assert/strict'
import { mod } from './harness.mjs'

// The panel reads execution events from the editor's own event bus, so the
// mapping from that bus's payloads (which differ per kind) to the Host's event
// shape lives here and nowhere else.
{
  const { mapApiEvent } = mod.__ops
  assert.deepEqual(
    mapApiEvent('status', { exec_info: { queue_remaining: 3 } }),
    { kind: 'status', queueRemaining: 3 },
  )
  assert.deepEqual(
    mapApiEvent('executing', '9'),
    { kind: 'executing', promptId: null, node: '9' },
    'executing carries only the node id, not the message body',
  )
  assert.deepEqual(
    mapApiEvent('progress', { prompt_id: 'p1', node: '9', value: 3, max: 20 }),
    { kind: 'progress', promptId: 'p1', node: '9', value: 3, max: 20 },
  )
  assert.deepEqual(
    mapApiEvent('execution_error', { prompt_id: 'p1', node_id: 9, exception_message: 'out of memory' }),
    { kind: 'execution_error', promptId: 'p1', node: '9', error: 'out of memory' },
  )
  assert.deepEqual(
    mapApiEvent('execution_error', { prompt_id: 'p1', exception_type: 'OOM' }),
    { kind: 'execution_error', promptId: 'p1', node: null, error: 'OOM' },
    'an error without a message still says what kind it was',
  )
  assert.deepEqual(
    mapApiEvent('execution_start', { prompt_id: 'p1' }),
    { kind: 'execution_start', promptId: 'p1' },
  )
  assert.deepEqual(
    mapApiEvent('progress_state', {
      prompt_id: 'p1',
      nodes: { 9: { value: 4, max: 8, state: 'running' } },
    }),
    { kind: 'progress_state', promptId: 'p1', node: '9', value: 4, max: 8 },
    'the per-node progress state reduces to the running node',
  )
  assert.equal(mapApiEvent('progress_state', { nodes: {} }), null, 'an empty progress state has nothing to show')
  assert.deepEqual(
    mapApiEvent('executed', { prompt_id: 'p1', node: '9', output: { images: [{ filename: 'a.png' }, { filename: 'b.png' }] } }),
    { kind: 'executed', promptId: 'p1', node: '9', files: ['a.png', 'b.png'] },
    'output file names ride along for the bar tooltip',
  )
  assert.equal(mapApiEvent('logs', { message: 'x' }), null, 'kinds the Host does not record are dropped')
  assert.equal(mapApiEvent('b_preview', null), null)
}

// The relay is the only path a run's events take into the Host, so it has to
// subscribe to each recorded kind, feed both sinks, and detach cleanly when the
// iframe reloads.
{
  const { relayEditorEvents } = mod.__ops
  const handlers = new Map()
  const api = {
    addEventListener(kind, listener) {
      const list = handlers.get(kind)
      if (list === undefined) handlers.set(kind, [listener])
      else list.push(listener)
    },
    removeEventListener(kind, listener) {
      const list = handlers.get(kind) ?? []
      const index = list.indexOf(listener)
      if (index !== -1) list.splice(index, 1)
    },
  }
  const applied = []
  const posted = []
  const dispose = relayEditorEvents(api, {
    applyEvent: event => applied.push(event),
    postEvent: event => posted.push(event),
  })

  for (const kind of [
    'status', 'execution_start', 'execution_cached', 'executing', 'progress',
    'executed', 'execution_success', 'execution_error', 'execution_interrupted',
  ]) {
    assert.equal(handlers.get(kind)?.length, 1, `subscribed to ${kind}`)
  }
  assert.equal(handlers.has('logs'), false, 'kinds the Host does not record are not subscribed')
  assert.equal(handlers.get('progress_state')?.length, 1, 'the bar reads progress_state without forwarding it')
  assert.equal(handlers.get('b_preview')?.length, 1, 'the bar reads bare previews')
  assert.equal(handlers.get('b_preview_with_metadata')?.length, 1, 'and previews with metadata')

  handlers.get('progress')[0]({ detail: { prompt_id: 'p1', node: '9', value: 2, max: 8 } })
  assert.deepEqual(applied, [{ kind: 'progress', promptId: 'p1', node: '9', value: 2, max: 8 }], 'the bar sees the event')
  assert.deepEqual(posted, applied, 'the Host sees the same event')

  applied.length = 0
  handlers.get('progress_state')[0]({
    detail: { prompt_id: 'p1', nodes: { 9: { value: 4, max: 8, state: 'running' }, 10: { value: 8, max: 8, state: 'finished' } } },
  })
  assert.deepEqual(applied, [{ kind: 'progress_state', promptId: 'p1', node: '9', value: 4, max: 8 }], 'the bar sees the running node')
  assert.equal(posted.some(event => event.kind === 'progress_state'), false, 'progress_state is not a Host event')

  const previewBlob = new Blob(['preview'], { type: 'image/png' })
  applied.length = 0
  handlers.get('b_preview')[0]({ detail: previewBlob })
  assert.equal(applied.length, 1)
  assert.equal(applied[0].kind, 'preview')
  assert.equal(applied[0].preview.blob, previewBlob)
  assert.equal(posted.some(event => event.kind === 'preview'), false, 'a preview Blob never reaches the Host')

  applied.length = 0
  handlers.get('status')[0]({ detail: { exec_info: { queue_remaining: 0 } } })
  assert.deepEqual(applied, [{ kind: 'status', queueRemaining: 0 }])

  dispose()
  assert.equal(handlers.get('progress').length, 0, 'disposing removes every listener')
  assert.equal(handlers.get('b_preview').length, 0, 'including the preview listeners')
}

// When postEvent answers asynchronously, the Host decides ownership: an event
// that belongs to another session sharing the iframe must never reach the bar.
{
  const { relayEditorEvents } = mod.__ops
  const handlers = new Map()
  const api = {
    addEventListener(kind, listener) {
      handlers.set(kind, listener)
    },
    removeEventListener(kind) {
      handlers.delete(kind)
    },
  }
  const applied = []
  const answers = []
  const dispose = relayEditorEvents(api, {
    applyEvent: event => applied.push(event),
    postEvent: () => new Promise(resolve => { answers.push(resolve) }),
  })
  const settle = () => new Promise(resolve => setTimeout(resolve, 0))

  handlers.get('progress')({ detail: { prompt_id: 'p-owned', node: '9', value: 1, max: 4 } })
  assert.equal(applied.length, 0, 'the bar waits for the Host ownership answer')
  assert.equal(answers.length, 1)
  answers[0](false)
  await settle()
  assert.equal(applied.length, 0, 'an event from another session is not applied')

  handlers.get('progress')({ detail: { prompt_id: 'p-owned', node: '9', value: 2, max: 4 } })
  answers[1](true)
  await settle()
  assert.deepEqual(
    applied,
    [{ kind: 'progress', promptId: 'p-owned', node: '9', value: 2, max: 4 }],
    'a confirmed event is applied exactly once',
  )

  handlers.get('progress_state')({ detail: { prompt_id: 'p-owned', nodes: { 9: { value: 4, max: 8, state: 'running' } } } })
  assert.equal(applied.length, 2, 'local progress_state still follows the synchronous path')
  dispose()
}

// Only a cancel reply that actually stopped the run (or is waiting for its
// terminal event) may arm the fallback; a refusal must show the failure.
{
  const { cancelRequested } = mod.__ops
  assert.equal(cancelRequested({ ok: true, cancelled: true, promptId: 'p1', action: 'deleted' }), true)
  assert.equal(cancelRequested({ ok: true, cancelled: true, promptId: 'p1', action: 'interrupted' }), true)
  assert.equal(cancelRequested({ ok: true, cancelled: false, promptId: 'p1', action: 'interrupt_requested', pending: true }), true)
  assert.equal(cancelRequested({ ok: true, cancelled: false, promptId: 'p1', action: 'settled' }), true)
  assert.equal(cancelRequested({ ok: true, cancelled: false, promptId: 'p1', action: 'absent' }), false)
  assert.equal(cancelRequested({ ok: true, cancelled: false, promptId: 'p1', action: 'delete_unconfirmed' }), false)
  assert.equal(cancelRequested({ ok: false, error: 'unknown session' }), false)
  assert.equal(cancelRequested(null), false, 'a reply without a readable body fails closed')
}

{
  const { offerRelayEvent } = mod.__ops
  const box = { pending: null }
  assert.equal(offerRelayEvent(box, { kind: 'progress', value: 1 }), null)
  assert.equal(offerRelayEvent(box, { kind: 'progress', value: 2 }), null, 'a newer progress replaces the one still waiting')
  assert.equal(box.pending.value, 2)
  const displaced = offerRelayEvent(box, { kind: 'execution_success', promptId: 'p1' })
  assert.equal(displaced.kind, 'progress')
  const kept = offerRelayEvent(box, { kind: 'status', queueRemaining: 0 })
  assert.equal(kept.kind, 'execution_success', 'status does not swallow the terminal event')
  assert.equal(box.pending.kind, 'status')
}

// The Host has to queue as the iframe's socket, or ComfyUI sends the run's
// events to nobody the UI is listening to.
{
  const { frontendClientId } = mod.__ops
  assert.equal(frontendClientId({ name: '0f3c2b1a9d8e7f60' }), '0f3c2b1a9d8e7f60')
  assert.equal(
    frontendClientId({ name: '', sessionStorage: { getItem: () => 'abcdef0123456789' } }),
    'abcdef0123456789',
    "falls back to the id ComfyUI's api kept in sessionStorage",
  )
  assert.equal(
    frontendClientId(null, { api: { clientId: 'abcdef0123456789' } }),
    'abcdef0123456789',
    "the editor's own api is the authoritative source",
  )
  assert.equal(
    frontendClientId({ name: '0f3c2b1a9d8e7f60' }, { api: { clientId: 'not a socket id' } }),
    '0f3c2b1a9d8e7f60',
    'an unusable api id falls through to the window rather than winning',
  )
  assert.equal(frontendClientId({ name: 'not a socket id' }), null)
  assert.equal(frontendClientId(null), null)
  assert.equal(
    frontendClientId({ name: '', sessionStorage: { getItem() { throw new Error('blocked') } } }),
    null,
    'a blocked storage must not throw into the sync loop',
  )
}
