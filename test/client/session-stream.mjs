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

// Steering lines must read as steering, not as queued lines, and queued rows
// must carry their queue item id so the dock can edit, steer or remove them.
{
  const { dockView } = mod.__ops
  const history = { turn: null, rows: [], truncated: false, live: '', observed: new Set() }
  const view = dockView(history, {
    cursor: 1,
    running: true,
    queue: [
      { id: 'q1', placement: 'queued', rpcId: 'rpc-1', content: [{ type: 'text', text: 'waiting' }] },
      { id: 's1', placement: 'steering', rpcId: 'rpc-2', content: [{ type: 'text', text: 'interrupt' }] },
      { id: 'c1', placement: 'context', rpcId: 'rpc-3', content: [{ type: 'text', text: 'hidden' }] },
    ],
  }, false)
  assert.deepEqual(
    view.queue.map(row => [row.text, row.status, row.messageId]),
    [['waiting', 'queued', 'q1'], ['interrupt', 'steering', 's1']],
    'steering shows as steering, never as queued; context rows stay hidden',
  )
}

// Reasoning and injected context are rows of their own, the way DSH shows them:
// reasoning settles into a collapsible row before its text, and a non-user
// source becomes a labelled context row (session references read as recall).
{
  const { dockRowsFromRecords } = mod.__ops
  const rows = dockRowsFromRecords([
    { type: 'event', event: { type: 'user/message', seq: 1, data: {
      role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'go' }],
    } } },
    { type: 'event', event: { type: 'user/message', seq: 2, data: {
      role: 'user', source: { kind: 'session-reference', references: [{ label: 'docs/spec.md' }] },
      content: [{ type: 'text', text: 'recalled notes' }],
    } } },
    { type: 'event', event: { type: 'assistant/message', seq: 3, data: { message: {
      role: 'assistant', source: { kind: 'model' },
      content: [
        { type: 'reasoning', text: '<signature>sig</signature>\nplan the edit\nmore' },
        { type: 'text', text: 'Done.' },
      ],
    } } } },
    { type: 'event', event: { type: 'assistant/message', seq: 4, data: { message: {
      role: 'assistant', source: { kind: 'model' },
      content: [{ type: 'reasoning', text: 'only thinking' }],
    } } } },
  ])
  assert.deepEqual(rows.map(row => [row.id, row.role, row.text]), [
    ['1', 'user', 'go'],
    ['2', 'context', 'recalled notes'],
    ['3-reasoning', 'reasoning', 'plan the edit\nmore'],
    ['3', 'assistant', 'Done.'],
    ['4', 'reasoning', 'only thinking'],
  ], 'reasoning precedes its message, keeps no signature preamble, and stands alone when there is no text')
  assert.equal(rows[1].recall, true, 'a session reference reads as recall')
  assert.equal(rows[1].label, 'docs/spec.md', 'the producer label names the reference')
}

// Live reasoning streams ahead of the text, so the dock can show a Think row
// while the answer has not started yet.
{
  const { watchDesk } = mod.__ops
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
  const controller = new AbortController()
  const views = []
  try {
    watchDesk('ses-live', {
      lookup: () => ({
        follow(_request, signal) {
          return (async function* () {
            yield {
              type: 'snapshot', cursor: 2, hasMore: false,
              records: [{ type: 'event', event: { type: 'user/message', seq: 2, data: {
                role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'think' }],
              } } }],
              assistantStream: {
                revision: 1,
                activeAttempt: {
                  attemptId: 'a1', turn: 1, step: 1, startedAfterSeq: 2, nextIndex: 0,
                  stream: [{ type: 'reasoning-chunks', texts: ['Plan', 'ning'] }],
                },
              },
            }
            await hang(signal)
          })()
        },
      }),
      load: async () => { throw new Error('healthy follow must not poll') },
      identify: async () => null,
      publish: view => { views.push(view) },
      adopt: () => {},
      retryMs: 1000,
    }, controller.signal)
    await until(() => views.some(view => view.liveReasoning === 'Planning'))
    assert.equal(views.at(-1).liveReasoning, 'Planning', 'the stream snapshot carries the live reasoning text')
  } finally {
    controller.abort()
  }
}

// A truncated journal pages older records by the window first seq, the way
// DSH's loadOlder does, and merges them in front of the rows already shown.
{
  const { watchDesk } = mod.__ops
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
  const rec = (seq, text) => ({ type: 'event', event: { type: 'user/message', seq, data: {
    role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }],
  } } })
  const controller = new AbortController()
  const views = []
  const pageCalls = []
  try {
    const handle = watchDesk('ses-page', {
      lookup: () => ({
        follow(_request, signal) {
          return (async function* () {
            yield { type: 'snapshot', cursor: 11, hasMore: true, records: [rec(10, 'newer one'), rec(11, 'newer two')] }
            await hang(signal)
          })()
        },
        async page(request) {
          pageCalls.push(request)
          return { records: [rec(8, 'older one'), rec(9, 'older two')], hasMore: false }
        },
      }),
      load: async () => { throw new Error('a live journal must not poll the Host route') },
      identify: async () => null,
      publish: view => { views.push(view) },
      adopt: () => {},
      retryMs: 1000,
    }, controller.signal)
    await until(() => views.at(-1)?.truncated === true)
    assert.equal(await handle.loadOlder(), true)
    assert.deepEqual(pageCalls, [{
      address: { kind: 'session', sessionId: 'ses-page' },
      throughSeq: 10,
      beforeSeq: 10,
      maxMessages: 500,
      turnWindow: { minMessages: 50, minTurns: 2 },
    }], 'the older page is requested before the window first seq with the DSH window and its paging bound')
    const last = views.at(-1)
    assert.deepEqual(last.rows.map(row => row.text), ['older one', 'older two', 'newer one', 'newer two'])
    assert.equal(last.truncated, false, 'the oldest page ends the older link')
    assert.equal(await handle.loadOlder(), false, 'nothing is requested once older history is exhausted')
    assert.equal(pageCalls.length, 1)
  } finally {
    controller.abort()
  }
}

// Without a native journal the Host transcript route pages the same way, and a
// later poll of the newest window keeps the older rows already loaded.
{
  const { watchDesk } = mod.__ops
  const until = async predicate => {
    const start = Date.now()
    while (!predicate()) {
      if (Date.now() - start > 1000) throw new Error('timed out waiting for a desk view')
      await new Promise(resolve => setTimeout(resolve, 5))
    }
  }
  const controller = new AbortController()
  const views = []
  const loads = []
  const windows = []
  try {
    const handle = watchDesk('ses-http', {
      lookup: () => ({}),
      load: async (_signal, beforeSeq, window) => {
        loads.push(beforeSeq)
        windows.push(window)
        if (beforeSeq === undefined) {
          return {
            ok: true, sessionId: 'ses-http', cursor: 12, turn: null, state: null,
            rows: [{ id: '12', role: 'user', text: 'newest' }], truncated: true, baseSeq: 12,
          }
        }
        return {
          ok: true, sessionId: 'ses-http', cursor: 12, turn: null, state: null,
          rows: [{ id: '8', role: 'user', text: 'oldest' }], truncated: false, baseSeq: 8,
        }
      },
      publish: view => { views.push(view) },
      adopt: () => {},
      retryMs: 5000,
    }, controller.signal)
    await until(() => views.at(-1)?.truncated === true)
    assert.equal(await handle.loadOlder(), true)
    assert.deepEqual(loads, [undefined, 12], 'the Host route is asked before the window first seq')
    let last = views.at(-1)
    assert.deepEqual(last.rows.map(row => row.text), ['oldest', 'newest'])
    assert.equal(last.truncated, false)
    await handle.refresh()
    last = views.at(-1)
    assert.deepEqual(last.rows.map(row => row.text), ['oldest', 'newest'], 'a newest-window poll never drops loaded history')
    assert.equal(last.truncated, false, 'older history being exhausted stays exhausted')
    assert.deepEqual(loads, [undefined, 12, undefined], 'a later poll asks only for the newest rows')
    assert.deepEqual(windows, [undefined, undefined, { maxMessages: 40 }], 'a later poll uses the light newest window')
  } finally {
    controller.abort()
  }
}

// An older Host rejects follow fields it does not declare: the dock drops
// assistantStream first, then the turn window, and still opens the journal.
// Its `page` has no `turnWindow` either, and still pages by `throughSeq`.
{
  const { watchDesk } = mod.__ops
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
  const rec = (seq, text) => ({ type: 'event', event: { type: 'user/message', seq, data: {
    role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }],
  } } })
  const controller = new AbortController()
  const views = []
  const requests = []
  const pageCalls = []
  try {
    const handle = watchDesk('ses-old', {
      lookup: () => ({
        follow(request, signal) {
          requests.push(request)
          if ('assistantStream' in request || 'turnWindow' in request) {
            throw Object.assign(new Error('args fields do not match the descriptor'), { code: 'gateway/arguments-invalid' })
          }
          return (async function* () {
            yield { type: 'snapshot', cursor: 11, hasMore: true, records: [rec(10, 'newer one'), rec(11, 'newer two')] }
            await hang(signal)
          })()
        },
        async page(request) {
          pageCalls.push(request)
          if ('turnWindow' in request) {
            throw Object.assign(new Error('args fields do not match the descriptor'), { code: 'gateway/arguments-invalid' })
          }
          return { records: [rec(8, 'older one')], hasMore: false }
        },
      }),
      load: async () => { throw new Error('a live journal must not poll the Host route') },
      identify: async () => null,
      publish: view => { views.push(view) },
      adopt: () => {},
      retryMs: 1000,
    }, controller.signal)
    await until(() => views.at(-1)?.truncated === true)
    assert.deepEqual(requests, [
      { address: { kind: 'session', sessionId: 'ses-old' }, maxMessages: 500, turnWindow: { minMessages: 50, minTurns: 2 }, assistantStream: true },
      { address: { kind: 'session', sessionId: 'ses-old' }, maxMessages: 500, turnWindow: { minMessages: 50, minTurns: 2 } },
      { address: { kind: 'session', sessionId: 'ses-old' }, maxMessages: 500 },
    ], 'each rejected follow field is dropped once and remembered')
    assert.equal(await handle.loadOlder(), true)
    assert.deepEqual(pageCalls, [
      { address: { kind: 'session', sessionId: 'ses-old' }, throughSeq: 10, beforeSeq: 10, maxMessages: 500 },
    ], 'an older page asks with throughSeq and reuses the window the Host already accepted')
    const last = views.at(-1)
    assert.deepEqual(last.rows.map(row => row.text), ['older one', 'newer one', 'newer two'])
    assert.equal(last.truncated, false)
  } finally {
    controller.abort()
  }
}

// A reconnect snapshot only carries the newest window; the rows the reader
// paged in stay in front of it and an exhausted older link stays exhausted.
{
  const { watchDesk } = mod.__ops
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
  const rec = (seq, text) => ({ type: 'event', event: { type: 'user/message', seq, data: {
    role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }],
  } } })
  const controller = new AbortController()
  const views = []
  let follows = 0
  /** @type {(value?: any) => void} */
  let dropStream = () => {}
  const drop = new Promise(resolve => { dropStream = resolve })
  try {
    const handle = watchDesk('ses-reconnect', {
      lookup: () => ({
        follow(_request, signal) {
          follows += 1
          const call = follows
          return (async function* () {
            yield { type: 'snapshot', cursor: 11, hasMore: true, records: [rec(10, 'newer one'), rec(11, 'newer two')] }
            if (call === 1) {
              await drop
              throw new Error('the journal stream dropped')
            }
            await hang(signal)
          })()
        },
        async page() {
          return { records: [rec(8, 'older one'), rec(9, 'older two')], hasMore: false }
        },
      }),
      load: async () => ({ ok: false }),
      identify: async () => null,
      publish: view => { views.push(view) },
      adopt: () => {},
      retryMs: 10,
    }, controller.signal)
    await until(() => views.at(-1)?.truncated === true)
    assert.equal(await handle.loadOlder(), true)
    const older = views.at(-1)
    assert.deepEqual(older.rows.map(row => row.text), ['older one', 'older two', 'newer one', 'newer two'])
    assert.equal(older.truncated, false)
    const base = views.length
    dropStream()
    await until(() => follows >= 2 && views.length >= base + 2)
    const last = views.at(-1)
    assert.deepEqual(last.rows.map(row => row.text), ['older one', 'older two', 'newer one', 'newer two'], 'a reconnect window keeps the paged-in older rows')
    assert.equal(last.truncated, false, 'an exhausted older link stays exhausted after a reconnect')
    assert.equal(await handle.loadOlder(), false)
  } finally {
    controller.abort()
  }
}


// Image attachments on tool rows are read through `session.attachment` and
// turned into `data:` URLs. Fallback polling rebuilds `row.images` every 2s;
// identical content must reuse cached data URLs, new images fetch only the new
// one, manual retry re-reads only failed entries, and the cache stays bounded.
{
  const { loadDockImages, dockImagesKey } = mod.__ops
  const attachment = id => ({ type: 'image', attachmentId: id, mediaType: 'image/png', bytes: 4, width: 8, height: 8 })
  const reply = (id, extra = {}) => ({
    ok: true,
    value: { data: Buffer.from('png-' + id).toString('base64'), attachment: { ...attachment(id), ...extra } },
  })

  // Same attachment content in freshly allocated objects keys identically.
  assert.equal(dockImagesKey([attachment('a'), attachment('b')]), dockImagesKey([attachment('a'), attachment('b')]))
  assert.notEqual(dockImagesKey([attachment('a')]), dockImagesKey([attachment('b')]))
  assert.notEqual(dockImagesKey([attachment('a')]), dockImagesKey([attachment('a'), attachment('b')]))

  {
    /** @type {Map<string, string>} */
    const cache = new Map()
    const fetched = []
    const fetchAttachment = async item => {
      fetched.push(item.attachmentId)
      if (item.attachmentId === 'bad') throw new Error('attachment store unavailable')
      return reply(item.attachmentId)
    }

    // 1. Identical content, different array/object references: no second RPC.
    const first = await loadDockImages({
      images: [attachment('a'), attachment('b')], sessionId: 'ses-1', fetchAttachment, cache,
    })
    assert.deepEqual(fetched, ['a', 'b'])
    assert.ok(first.every(src => src.startsWith('data:image/png;base64,')))
    const second = await loadDockImages({
      images: [attachment('a'), attachment('b')].map(item => ({ ...item })),
      sessionId: 'ses-1', fetchAttachment, cache,
    })
    assert.deepEqual(second, first, 'cached URLs are returned verbatim')
    assert.deepEqual(fetched, ['a', 'b'], 'unchanged content from a new poll triggers zero fetches')

    // 2. One new image added: only that image is fetched.
    await loadDockImages({
      images: [attachment('a'), attachment('b'), attachment('c')], sessionId: 'ses-1', fetchAttachment, cache,
    })
    assert.deepEqual(fetched, ['a', 'b', 'c'], 'adding one image fetches only the new image')

    // 3. Failures are not cached; a retry fetches only the failed item and once
    // it succeeds subsequent renders reuse its cached URL too.
    const withBad = await loadDockImages({
      images: [attachment('a'), attachment('bad')], sessionId: 'ses-1', fetchAttachment, cache,
    })
    assert.deepEqual(withBad[0], first[0])
    assert.equal(withBad[1], '')
    assert.deepEqual(fetched, ['a', 'b', 'c', 'bad'], 'retry of a failed item does not re-fetch successful ones')
    const failed = await loadDockImages({
      images: [attachment('a'), attachment('bad')], sessionId: 'ses-1', fetchAttachment, cache,
    })
    assert.deepEqual(failed[0], first[0])
    assert.equal(failed[1], '')
    assert.deepEqual(fetched, ['a', 'b', 'c', 'bad', 'bad'], 'a failed item is read again on retry')
    // Also: non-image or empty payloads are treated as failures and not cached.
    const invalid = await loadDockImages({
      images: [attachment('svg')], sessionId: 'ses-1', cache,
      fetchAttachment: async () => ({ ok: true, value: { data: 'PHN2Zz4=', attachment: { mediaType: 'image/svg+xml' } } }),
    })
    assert.deepEqual(invalid, [''])

    // 4. Session id namespaces cache keys: another session re-reads.
    await loadDockImages({ images: [attachment('a')], sessionId: 'ses-2', fetchAttachment, cache })
    assert.deepEqual(fetched, ['a', 'b', 'c', 'bad', 'bad', 'a'], 'same attachment id in a different session is read for that session')
  }

  // 5. Bounded cache: oldest entries are evicted once the limit is exceeded.
  {
    /** @type {Map<string, string>} */
    const cache = new Map()
    const fetched = []
    const fetchAttachment = async item => {
      fetched.push(item.attachmentId)
      return reply(item.attachmentId)
    }
    const maxEntries = 3
    await loadDockImages({ images: [attachment('0'), attachment('1'), attachment('2')], sessionId: 'ses-1', fetchAttachment, cache, maxEntries })
    assert.equal(cache.size, 3)
    await loadDockImages({ images: [attachment('3')], sessionId: 'ses-1', fetchAttachment, cache, maxEntries })
    assert.equal(cache.size, 3, 'cache never exceeds maxEntries')
    assert.deepEqual([...cache.keys()], ['ses-1\u0000' + '1', 'ses-1\u0000' + '2', 'ses-1\u0000' + '3'], 'the oldest entry is evicted')
    // `0` was evicted, so asking for it again fetches it (and evicts `1`).
    await loadDockImages({ images: [attachment('0')], sessionId: 'ses-1', fetchAttachment, cache, maxEntries })
    assert.deepEqual(fetched, ['0', '1', '2', '3', '0'])
    assert.equal(cache.size, 3)
  }
}

// Fallback HTTP polling that returns the same rows (freshly parsed objects)
// every 2s must not replace `view.rows` (or the row objects inside it), so the
// memoized `TranscriptRow` and its `DockImages` effect stay idle.
{
  const { watchDesk } = mod.__ops
  const controller = new AbortController()
  const views = []
  const row = () => ({
    id: 't1', role: 'tool', text: 'comfyui_run', name: 'comfyui_run', status: 'done', result: '{"images":1}',
    images: [{ type: 'image', attachmentId: 'img-1', mediaType: 'image/png', bytes: 10, width: 4, height: 4 }],
  })
  try {
    watchDesk('ses-a', {
      lookup: () => ({}),
      load: async () => ({
        ok: true, sessionId: 'ses-a', cursor: 5, turn: null, rows: [row()],
        state: { cursor: 5, running: false, queue: [] },
      }),
      publish: view => { views.push(view) },
      adopt: () => {},
      retryMs: 25,
    }, controller.signal)
    const start = Date.now()
    while (views.length < 3) {
      if (Date.now() - start > 1500) throw new Error('timed out waiting for poll views')
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    assert.ok(views.length >= 3, 'several HTTP polls published')
    assert.equal(views[2].rows, views[1].rows, 'unchanged polled rows keep the same array reference')
    assert.equal(views[2].rows[0], views[1].rows[0], 'unchanged row objects keep their identity for React.memo')
  } finally {
    controller.abort()
  }
}
