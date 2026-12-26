/**
 * The desk session: current binding, first open, chat, transcript and New.
 */
import assert from 'node:assert/strict'
import { host, storage } from './fixtures.mjs'

export async function runDesk() {
  const deskPrompts = []
  const deskRenames = []
  const deskArchives = []
  let deskCreated = 0
  let deskHasMore = false
  const deskEventsRequests = []
  /** @type {any[]} */
  let deskQueue = []
  /** @type {any[]} */
  let deskRecords = [{
    type: 'event',
    event: {
      type: 'assistant/message',
      seq: 9,
      data: {
        message: {
          role: 'assistant',
          source: { kind: 'model' },
          content: [{ type: 'text', text: 'Steps are 20.' }],
        },
      },
    },
  }]
  /** @type {(sessionId: string) => void | Promise<void>} */
  let beforeDeskResume = () => {}
  const sessionController = {
    async create() {
      deskCreated += 1
      return { sessionId: deskCreated === 1 ? 'desk-session' : `desk-session-${deskCreated}` }
    },
    async resolveAgent(sessionId) {
      await beforeDeskResume(sessionId)
      return { agent: { id: sessionId } }
    },
    async rename(request) {
      deskRenames.push(request)
      return { title: request.title, seq: 1 }
    },
    async events(request) {
      deskEventsRequests.push(request)
      return {
        hasMore: deskHasMore,
        records: deskRecords,
      }
    },
    async state() {
      return { cursor: 9, running: false, queue: deskQueue }
    },
    async prompt(request) {
      deskPrompts.push(request)
      return { accepted: true }
    },
  }
  host.services.set('sessionController', sessionController)

  const readDesk = () => host.fetches.get('/api/comfyui/desk').fetch(new Request('http://127.0.0.1/api/comfyui/desk'))
  const currentDesk = () => host.fetches.get('/api/comfyui/desk').fetch(new Request('http://127.0.0.1/api/comfyui/desk?current=1'))
  const readDeskTranscript = () => host.fetches.get('/api/comfyui/desk/transcript').fetch(new Request('http://127.0.0.1/api/comfyui/desk/transcript'))
  const newDesk = () => host.fetches.get('/api/comfyui/desk').fetch(new Request('http://127.0.0.1/api/comfyui/desk', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'new' }),
  }))

  assert.deepEqual(await (await currentDesk()).json(), { ok: true, sessionId: null, current: true })
  assert.equal(deskCreated, 0, 'reading the current binding does not create a desk')

  // Concurrent first opens, including the transcript route, share one session.
  const firstDeskReads = await Promise.all([readDesk(), readDesk(), readDeskTranscript()])
  assert.equal(deskCreated, 1)
  for (const response of firstDeskReads) {
    assert.equal(response.status, 200)
    assert.equal((await response.json()).sessionId, 'desk-session')
  }
  const deskEmpty = await host.fetches.get('/api/comfyui/desk/chat').fetch(new Request('http://127.0.0.1/api/comfyui/desk/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: '   ' }),
  }))
  assert.equal(deskEmpty.status, 400)
  const deskSent = await host.fetches.get('/api/comfyui/desk/chat').fetch(new Request('http://127.0.0.1/api/comfyui/desk/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: 'set steps to 20' }),
  }))
  const deskSentBody = await deskSent.json()
  assert.equal(deskSent.status, 200)
  assert.equal(deskSentBody.ok, true)
  assert.equal(deskSentBody.sessionId, 'desk-session')
  assert.equal(deskPrompts.length, 1)
  assert.equal(deskPrompts[0].sessionId, 'desk-session')
  assert.equal(deskPrompts[0].content[0].text, 'set steps to 20')
  assert.equal(deskPrompts[0].mode, 'queue', 'a chat without a mode queues behind the running turn')
  const steerSent = await host.fetches.get('/api/comfyui/desk/chat').fetch(new Request('http://127.0.0.1/api/comfyui/desk/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: 'change that now', mode: 'steer' }),
  }))
  assert.equal(steerSent.status, 200)
  assert.equal(deskPrompts.length, 2)
  assert.equal(deskPrompts[1].mode, 'steer', 'an explicit steer reaches the session as a steer')
  const badMode = await host.fetches.get('/api/comfyui/desk/chat').fetch(new Request('http://127.0.0.1/api/comfyui/desk/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: 'bad mode', mode: 'now' }),
  }))
  assert.equal(badMode.status, 400)
  assert.equal(deskPrompts.length, 2, 'an unknown mode never reaches the session')
  assert.equal(storage.state.desk.get('session').sessionId, 'desk-session')
  assert.deepEqual(deskRenames, [{ sessionId: 'desk-session', title: 'ComfyUI' }])
  const transcript = await readDeskTranscript()
  const transcriptBody = await transcript.json()
  assert.equal(transcript.status, 200)
  assert.deepEqual(transcriptBody.rows, [{ id: '9', role: 'assistant', text: 'Steps are 20.' }])
  assert.equal(transcriptBody.truncated, false)
  assert.equal(transcriptBody.baseSeq, 9, 'the response names the window first seq for paging')
  assert.deepEqual(deskEventsRequests.at(-1), {
    address: { kind: 'session', sessionId: 'desk-session' },
    maxMessages: 500,
    turnWindow: { minMessages: 50, minTurns: 2 },
  }, 'the transcript asks for the same first-page window DSH uses')
  const olderTranscript = await host.fetches.get('/api/comfyui/desk/transcript').fetch(
    new Request('http://127.0.0.1/api/comfyui/desk/transcript?beforeSeq=9'),
  )
  assert.equal(olderTranscript.status, 200)
  await olderTranscript.json()
  assert.equal(deskEventsRequests.at(-1).beforeSeq, 9, 'load older pages before the window first seq')
  assert.equal(deskEventsRequests.at(-1).maxMessages, 500)
  for (const bad of ['abc', '-1', '1.5', '', '1e21']) {
    const response = await host.fetches.get('/api/comfyui/desk/transcript').fetch(
      new Request('http://127.0.0.1/api/comfyui/desk/transcript?beforeSeq=' + bad),
    )
    assert.equal(response.status, 400, `beforeSeq=${JSON.stringify(bad)} is rejected`)
    assert.deepEqual(await response.json(), { ok: false, error: 'beforeSeq must be a non-negative integer' })
  }
  // A lighter poll window drops the turn window (it no longer fits under 50
  // messages) and still pages before the window first seq.
  const polledTranscript = await host.fetches.get('/api/comfyui/desk/transcript').fetch(
    new Request('http://127.0.0.1/api/comfyui/desk/transcript?maxMessages=40'),
  )
  assert.equal(polledTranscript.status, 200)
  await polledTranscript.json()
  assert.deepEqual(deskEventsRequests.at(-1), {
    address: { kind: 'session', sessionId: 'desk-session' },
    maxMessages: 40,
  }, 'a light poll window asks for 40 messages and no turn window')
  const wideTranscript = await host.fetches.get('/api/comfyui/desk/transcript').fetch(
    new Request('http://127.0.0.1/api/comfyui/desk/transcript?maxMessages=60&beforeSeq=9'),
  )
  assert.equal(wideTranscript.status, 200)
  await wideTranscript.json()
  assert.deepEqual(deskEventsRequests.at(-1), {
    address: { kind: 'session', sessionId: 'desk-session' },
    maxMessages: 60,
    turnWindow: { minMessages: 50, minTurns: 2 },
    beforeSeq: 9,
  }, 'a poll window of 50 or more still keeps whole DSH turns')
  for (const bad of ['abc', '0', '-1', '1.5', '', '1e21']) {
    const response = await host.fetches.get('/api/comfyui/desk/transcript').fetch(
      new Request('http://127.0.0.1/api/comfyui/desk/transcript?maxMessages=' + bad),
    )
    assert.equal(response.status, 400, `maxMessages=${JSON.stringify(bad)} is rejected`)
    assert.deepEqual(await response.json(), { ok: false, error: 'maxMessages must be a positive integer' })
  }
  // A Host before 0.2.2 has only `page`: it needs `throughSeq` (the log end
  // for the newest window, the paged seq for an older page), and before 0.1.7
  // rejects `turnWindow`. The route retries without it once.
  {
    const pageRequests = []
    let rejectWindow = true
    host.services.set('sessionController', {
      ...sessionController,
      events: undefined,
      async page(request) {
        pageRequests.push(request)
        if (rejectWindow && 'turnWindow' in request) {
          throw Object.assign(new Error('args fields do not match the descriptor'), { code: 'gateway/arguments-invalid' })
        }
        return { hasMore: false, records: deskRecords, cursor: 9 }
      },
    })
    const body = await (await readDeskTranscript()).json()
    assert.equal(body.ok, true)
    assert.deepEqual(pageRequests, [
      { address: { kind: 'session', sessionId: 'desk-session' }, maxMessages: 500, turnWindow: { minMessages: 50, minTurns: 2 }, throughSeq: 9 },
      { address: { kind: 'session', sessionId: 'desk-session' }, maxMessages: 500, throughSeq: 9 },
    ], 'the log end bounds the newest page and a rejected turn window is dropped')
    rejectWindow = false
    pageRequests.length = 0
    await (await host.fetches.get('/api/comfyui/desk/transcript').fetch(
      new Request('http://127.0.0.1/api/comfyui/desk/transcript?beforeSeq=7'),
    )).json()
    assert.deepEqual(pageRequests, [{
      address: { kind: 'session', sessionId: 'desk-session' },
      maxMessages: 500,
      turnWindow: { minMessages: 50, minTurns: 2 },
      beforeSeq: 7,
      throughSeq: 7,
    }], 'an older page is bounded by its own first seq')
    host.services.set('sessionController', sessionController)
  }
  deskRecords = [
    { type: 'event', event: { type: 'user/message', seq: 1, data: {
      role: 'user', source: { kind: 'user', rpcId: 'rpc-row' },
      content: [{ type: 'text', text: 'shown' }],
    } } },
    { type: 'event', event: { type: 'agent/inbox/spliced', seq: 2, data: {
      inserted: [{ source: { kind: 'user', rpcId: 'rpc-spliced' } }],
    } } },
  ]
  deskQueue = [
    { id: 'q-row', rpcId: 'rpc-row', placement: 'queued', content: [{ type: 'text', text: 'shown' }] },
    { id: 'q-spliced', rpcId: 'rpc-spliced', placement: 'queued', content: [{ type: 'text', text: 'admitted' }] },
    { id: 'q-new', rpcId: 'rpc-new', placement: 'queued', content: [{ type: 'text', text: 'still queued' }] },
  ]
  const queuedBody = await (await readDeskTranscript()).json()
  assert.deepEqual(queuedBody.rows, [{ id: '1', role: 'user', text: 'shown', rpcId: 'rpc-row' }])
  assert.deepEqual(queuedBody.state.queue.map(item => item.id), ['q-new'], 'admitted rpcIds are dropped from the queued view')
  deskQueue = []
  deskHasMore = true
  const transcriptMore = await (await readDeskTranscript()).json()
  assert.equal(transcriptMore.truncated, true)
  deskHasMore = false
  const deskUnknown = await host.fetches.get('/api/comfyui/desk').fetch(new Request('http://127.0.0.1/api/comfyui/desk', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'other' }),
  }))
  assert.equal(deskUnknown.status, 400)
  const workspaceRegistry = {
    archivedSessionIds: [],
    async archiveSession(sessionId, options) {
      deskArchives.push([sessionId, options])
      if (!this.archivedSessionIds.includes(sessionId)) this.archivedSessionIds.push(sessionId)
    },
  }
  host.services.set('workspaceRegistry', workspaceRegistry)
  workspaceRegistry.archivedSessionIds.push('desk-session')
  const deskArchived = await (await readDesk()).json()
  assert.equal(deskArchived.sessionId, 'desk-session-2')
  assert.equal(storage.state.desk.get('session').sessionId, 'desk-session-2')
  workspaceRegistry.archivedSessionIds.length = 0

  // Keep the existing session when a replacement cannot start its agent, and
  // archive the orphan session that New just created.
  beforeDeskResume = sessionId => {
    if (sessionId === 'desk-session-3') throw new Error('desk agent could not start')
  }
  const deskFailed = await newDesk()
  assert.equal(deskFailed.status, 502)
  assert.match((await deskFailed.json()).error, /desk agent could not start/)
  assert.equal(storage.state.desk.get('session').sessionId, 'desk-session-2')
  assert.equal((await (await readDesk()).json()).sessionId, 'desk-session-2')
  assert.deepEqual(deskArchives, [['desk-session-3', { stopActivity: true }]])
  assert.ok(workspaceRegistry.archivedSessionIds.includes('desk-session-3'), 'the failed fresh session is archived')
  assert.ok(!workspaceRegistry.archivedSessionIds.includes('desk-session-2'), 'the previous desk session stays unarchived')

  // A transcript requested during New follows the switch to the resumed session.
  /** @type {() => void} */
  let deskResumeStarted
  /** @type {() => void} */
  let finishDeskResume
  const deskResuming = new Promise(resolve => { deskResumeStarted = () => resolve(undefined) })
  const deskResumeGate = new Promise(resolve => { finishDeskResume = () => resolve(undefined) })
  beforeDeskResume = sessionId => {
    if (sessionId !== 'desk-session-4') return
    deskResumeStarted()
    return deskResumeGate
  }
  const deskSwitch = newDesk()
  await deskResuming
  const deskDuringSwitch = readDeskTranscript()
  await new Promise(resolve => setImmediate(resolve))
  const deskBeforeSwitch = storage.state.desk.get('session').sessionId
  assert.equal((await (await currentDesk()).json()).sessionId, 'desk-session-2', 'a pending New keeps the current binding')
  finishDeskResume()
  const [deskNew, deskSwitchedTranscript] = await Promise.all([deskSwitch, deskDuringSwitch])
  assert.equal(deskBeforeSwitch, 'desk-session-2')
  assert.equal(deskNew.status, 200)
  assert.equal((await deskNew.json()).sessionId, 'desk-session-4')
  assert.equal((await deskSwitchedTranscript.json()).sessionId, 'desk-session-4')
  assert.equal(storage.state.desk.get('session').sessionId, 'desk-session-4')
  beforeDeskResume = () => assert.fail('reading the current binding must not resume the agent')
  assert.equal((await (await currentDesk()).json()).sessionId, 'desk-session-4')
  beforeDeskResume = () => {}
}
