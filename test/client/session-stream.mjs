/**
 * The right column's session stream: follow, stale samples, re-subscribing and
 * adopting another session, driven against simulated observeState and load.
 */
import assert from 'node:assert/strict'
import { mod } from './harness.mjs'

// The right column's session stream. follow and observeState are simulated;
// the Host route is the contract test. A stale remote sample must not hide a
// newer transcript, and a healthy follow must not re-read that transcript.
{
  const { watchDesk } = mod.__ops
  const queued = (text, id = 'q1') => ({
    id, placement: 'queued', rpcId: 'rpc-' + id, content: [{ type: 'text', text }],
  })
  const hang = signal => new Promise(resolve => {
    if (signal.aborted) resolve(undefined)
    else signal.addEventListener('abort', () => resolve(undefined), { once: true })
  })
  const until = async predicate => {
    const start = Date.now()
    while (!predicate()) {
      if (Date.now() - start > 1000) throw new Error('timed out waiting for a desk view')
      await new Promise(resolve => setTimeout(resolve, 5))
    }
  }
  const snapshot = {
    type: 'snapshot', cursor: 2, hasMore: false,
    records: [{
      type: 'event',
      event: {
        type: 'user/message', seq: 2,
        data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'hello' }] },
      },
    }],
  }

  {
    const controller = new AbortController()
    const views = []
    /** @type {(value?: any) => void} */
    let releaseStale = () => {}
    const stale = new Promise(resolve => { releaseStale = resolve })
    /** @type {(value?: any) => void} */
    let markWaiting = () => {}
    const waiting = new Promise(resolve => { markWaiting = resolve })
    try {
      watchDesk('ses-a', {
        lookup: () => ({
          observeState(_request, signal) {
            return (async function* () {
              markWaiting()
              await stale
              yield { cursor: 10, running: true, queue: [] }
              await hang(signal)
            })()
          },
        }),
        load: async () => ({
          ok: true, sessionId: 'ses-a', cursor: 12, turn: null,
          rows: [{ id: '12', role: 'assistant', text: 'idle now' }],
          state: { cursor: 12, running: false, queue: [queued('next')] },
        }),
        publish: view => { views.push(view) },
        adopt: () => {},
        retryMs: 1000,
      }, controller.signal)
      await waiting
      await until(() => views.some(view => view.running === false && view.queue.some(row => row.text === 'next')))
      const before = views.length
      releaseStale()
      await until(() => views.length > before)
      const last = views.at(-1)
      assert.equal(last.running, false, 'cursor 12 idle wins over a later cursor 10 running sample')
      assert.equal(last.queue[0].text, 'next')
      assert.equal(last.rows.at(-1).text, 'idle now')
    } finally {
      controller.abort()
    }
  }

  {
    const controller = new AbortController()
    const views = []
    /** @type {(value?: any) => void} */
    let releaseHttp = () => {}
    const httpGate = new Promise(resolve => { releaseHttp = resolve })
    /** @type {(value?: any) => void} */
    let markHttp = () => {}
    const httpWaiting = new Promise(resolve => { markHttp = resolve })
    /** @type {(value?: any) => void} */
    let releaseRemote = () => {}
    const remoteGate = new Promise(resolve => { releaseRemote = resolve })
    try {
      watchDesk('ses-a', {
        lookup: () => ({
          observeState(_request, signal) {
            return (async function* () {
              yield { cursor: 12, running: true, queue: [] }
              await remoteGate
              yield { cursor: 12, running: true, queue: [queued('from-remote', 'qr')] }
              await hang(signal)
            })()
          },
        }),
        load: async () => {
          markHttp()
          await httpGate
          return {
            ok: true, sessionId: 'ses-a', rows: [], cursor: 12, turn: null,
            state: { cursor: 12, running: false, queue: [queued('from-http', 'qh')] },
          }
        },
        publish: view => { views.push(view) },
        adopt: () => {},
        retryMs: 1000,
      }, controller.signal)
      await until(() => views.some(view => view.running === true && view.queue.length === 0))
      await httpWaiting
      releaseHttp()
      await until(() => views.at(-1)?.running === false && views.at(-1)?.queue[0]?.text === 'from-http')
      releaseRemote()
      await until(() => views.at(-1)?.running === true && views.at(-1)?.queue[0]?.text === 'from-remote')
    } finally {
      controller.abort()
    }
  }

  {
    const controller = new AbortController()
    const views = []
    let loads = 0
    let adopted = null
    /** @type {(value?: any) => void} */
    let releaseSwitch = () => {}
    const switched = new Promise(resolve => { releaseSwitch = resolve })
    try {
      watchDesk('ses-a', {
        lookup: () => ({
          follow(_request, signal) {
            return (async function* () {
              yield snapshot
              await hang(signal)
            })()
          },
          observeState(_request, signal) {
            return (async function* () {
              yield { cursor: 2, running: true, queue: [] }
              await hang(signal)
            })()
          },
        }),
        load: async () => {
          loads += 1
          return { ok: true, sessionId: 'ses-a', rows: [], cursor: 2, state: null }
        },
        identify: async () => {
          await switched
          return 'ses-b'
        },
        publish: view => { views.push(view) },
        adopt: id => { adopted = id },
        retryMs: 15,
      }, controller.signal)
      await until(() => views.some(view => view.running === true && view.rows.some(row => row.text === 'hello')))
      assert.equal(loads, 0, 'a healthy follow does not read the transcript')
      releaseSwitch()
      await until(() => adopted === 'ses-b')
      assert.equal(loads, 0, 'a switched id does not read the transcript')
    } finally {
      controller.abort()
    }
  }

  {
    const controller = new AbortController()
    const views = []
    let adopted = null
    try {
      watchDesk('ses-a', {
        lookup: () => ({}),
        load: async () => ({
          ok: true, sessionId: 'ses-b', cursor: 1,
          rows: [{ id: '1', role: 'user', text: 'other window' }],
          state: { cursor: 1, running: false, queue: [] },
        }),
        publish: view => { views.push(view) },
        adopt: id => { adopted = id },
        retryMs: 1000,
      }, controller.signal)
      await until(() => adopted === 'ses-b')
      assert.equal(views.length, 0, 'a transcript for another session is not shown')
    } finally {
      controller.abort()
    }
  }

  {
    const controller = new AbortController()
    let adopted = null
    let declined = 0
    let allow = false
    try {
      watchDesk('ses-a', {
        lookup: () => ({
          follow(_request, signal) {
            return (async function* () {
              yield snapshot
              await hang(signal)
            })()
          },
        }),
        load: async () => { throw new Error('transcript must stay unread') },
        identify: async () => 'ses-b',
        publish: () => {},
        adopt: () => {
          if (!allow) { declined += 1; return false }
          adopted = 'ses-b'
          return true
        },
        retryMs: 15,
      }, controller.signal)
      await until(() => declined >= 1)
      assert.equal(adopted, null, 'a declined adopt leaves the subscription on this session')
      allow = true
      await until(() => adopted === 'ses-b')
    } finally {
      controller.abort()
    }
  }
}
