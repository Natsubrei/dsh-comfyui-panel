/**
 * One session's stored workflow, through `createSessionStore`. The command
 * channel is the real one: release has to drop a parked edit, and a fake
 * would only restate the callback.
 */
import assert from 'node:assert/strict'
import { createCommandChannel } from '../server/commands.js'
import { createSessionStore } from '../server/session-store.js'

const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

{
  const written = []
  const channels = createCommandChannel()
  const store = createSessionStore({
    logger: { warn() {} },
    releaseCommands: sessionId => channels.release(sessionId),
    persist: (sessionId, state) => { written.push({ sessionId, revision: state.revision }) },
  })
  const graph = { nodes: [{ id: 1, type: 'KSampler' }], links: [] }
  assert.equal(store.get('s-store'), undefined, 'an unknown session has no record')
  const synced = store.sync('s-store', {
    revision: 3,
    name: 'lifecycle',
    workflow: { ...graph, extra: { ds: { scale: 0.5, offset: [12, 34] } } },
    prompt: { 1: { class_type: 'KSampler', inputs: {} } },
    semantic: { nodes: [], linkCount: 0, selection: [] },
    clientId: '0f3c2b1a9d8e7f60',
  })
  assert.equal(synced.ok, true)
  const state = store.get('s-store')
  assert.equal(state.revision, 3)
  assert.equal(state.name, 'lifecycle')
  assert.equal(state.clientId, '0f3c2b1a9d8e7f60')
  assert.equal('ds' in (state.workflow.extra ?? {}), false, 'view state is stripped before the comparison')
  assert.equal(state.semantic, null, 'an empty projection over a non-empty graph is dropped')
  assert.equal(written.length, 0, 'persistence is debounced, not immediate')
  const resync = { revision: 9, workflow: graph, prompt: { 1: { class_type: 'KSampler', inputs: {} } }, semantic: { nodes: [], linkCount: 0, selection: [] } }
  const idle = store.sync('s-store', resync)
  assert.equal(idle.ok && idle.state.revision, 3, 'an idle re-sync keeps the revision')
  const grew = store.sync('s-store', { revision: 9, workflow: { nodes: [{ id: 1, type: 'KSampler' }, { id: 2, type: 'UNETLoader' }], links: [] } })
  assert.equal(grew.ok && grew.state.revision, 9, 'an edit moves the revision forward')
  store.rename('s-store', 'renamed')
  assert.equal(store.get('s-store').name, 'renamed')
  assert.equal(store.get('s-store').revision, 9, 'the name is metadata, not a graph edit')
  assert.deepEqual(store.sync('s-store', { workflow: null }), { ok: false, error: 'workflow must be an object' })
  assert.deepEqual(
    store.sync('s-store', { workflow: { nodes: [] }, name: '' }),
    { ok: false, error: 'name must be 1-80 characters without control characters' },
  )
  assert.equal(store.get('s-store').name, 'renamed', 'a refused sync does not consume the name')

  store.noteSubmission('s-store', 'p7', { at: 10, number: 1 })
  store.recordEvent('s-store', {
    kind: 'execution_start', promptId: 'p7', node: null, value: null, max: null, queueRemaining: null, error: null, at: Date.now(),
  })
  assert.equal(store.latestRun('s-store').run.status, 'running')
  assert.equal(store.runFor('s-store', 'p7').status, 'running')
  assert.equal(store.runFor('s-store', 'p-missing'), null)
  store.mergeRun('s-store', {
    promptId: 'p-host', status: 'queued', startedAt: null, updatedAt: Date.now(), node: null, value: null, max: null, error: null, outputs: null,
  })
  assert.equal(store.latestRun('s-store').run.promptId, 'p7', 'a panel-reported run stays the visible one')
  assert.equal(store.runFor('s-store', 'p-host').status, 'queued')
  store.mergeRun('s-store', {
    promptId: 'p-host', status: 'completed', startedAt: null, updatedAt: Date.now(), node: null, value: null, max: null, error: null, outputs: { 7: { images: [{ filename: 'p-host.png' }] } },
  })
  assert.equal(store.latestRun('s-store').run.promptId, 'p7')
  assert.equal(store.runFor('s-store', 'p-host').outputs[7].images[0].filename, 'p-host.png')
  assert.equal(store.runFor('s-store', 'p7').outputs, undefined, 'a panel run is not given host outputs')
  store.mergeRun('s-store', {
    promptId: 'p7', status: 'lost', startedAt: Date.now(), updatedAt: Date.now(), node: null, value: null, max: null, error: null,
  })
  assert.equal(store.latestRun('s-store').run.status, 'lost', 'stale editor progress does not hide a lost run')
  store.recordEvent('s-store', {
    kind: 'execution_success', promptId: 'p7', node: null, value: null, max: null, queueRemaining: null, error: null, at: Date.now(),
  })
  assert.equal(store.latestRun('s-store').run.status, 'success', 'an observed terminal event settles the display')
  const cursor = store.seedCursor('s-store')
  cursor.set('8', { from: 5, used: 6 })
  const seq1 = store.allocateSeedCommitSeq('s-store')
  assert.equal(store.commitSeedCursor('s-store', cursor, seq1), true)
  assert.equal(store.seedCursor('s-store').get('8').used, 6)
  const older = new Map([['8', { from: 5, used: 99 }]])
  assert.equal(store.commitSeedCursor('s-store', older, seq1 - 1), false, 'a lower seq must not roll the cursor back')
  assert.equal(store.seedCursor('s-store').get('8').used, 6)
  const seq2 = store.allocateSeedCommitSeq('s-store')
  const newer = new Map([['8', { from: 5, used: 7 }]])
  assert.equal(store.commitSeedCursor('s-store', newer, seq2), true)
  assert.equal(store.seedCursor('s-store').get('8').used, 7)
  store.trackTools('s-store', () => {})
  assert.equal(store.hasTools('s-store'), true)

  const parked = channels.ask('s-store', { id: 'cmd-1', operations: [] }, { timeoutMs: 5000, what: 'edit' })
  assert.equal((await channels.poll('s-store', { timeoutMs: 1000 })).body.command.id, 'cmd-1')
  store.release('s-store')
  const unknown = await parked
  assert.equal(unknown.state, 'unknown')
  assert.equal(unknown.retryable, false)
  assert.match(unknown.error ?? '', /result is unknown/)
  assert.ok(store.get('s-store'), 'the canvas survives: a resumed agent still reads it')
  assert.equal(store.latestRun('s-store').run, null, 'the run record goes with the agent')
  assert.equal(store.runFor('s-store', 'p-host'), null, 'a tracked run goes with the agent too')
  assert.equal(store.seedCursor('s-store').get('8').used, 7, 'the seed walk survives so a resumed agent does not repeat seeds')
  const resumedCursor = store.seedCursor('s-store')
  resumedCursor.set('8', { from: 5, used: 8 })
  assert.equal(store.commitSeedCursor('s-store', resumedCursor, store.allocateSeedCommitSeq('s-store')), true)
  assert.equal(store.seedCursor('s-store').get('8').used, 8)
  assert.equal(store.hasTools('s-store'), false)
  assert.equal(channels.connected('s-store'), false)

  await delay(1600)
  assert.deepEqual(written.at(-1), { sessionId: 's-store', revision: 9 }, 'the debounced write carries the latest revision')
  store.close()
}

{
  const written = []
  const store = createSessionStore({
    logger: { warn() {} },
    releaseCommands: () => {},
    persist: async (sessionId, state) => { written.push({ sessionId, revision: state.revision }) },
  })
  const graph = { nodes: [{ id: 1, type: 'KSampler' }], links: [] }
  store.sync('s-close', { revision: 1, workflow: graph })
  store.sync('s-close', { revision: 2, workflow: { nodes: [{ id: 1, type: 'KSampler' }, { id: 2, type: 'UNETLoader' }], links: [] } })
  assert.equal(written.length, 0, 'the write is still debounced before close')
  await store.close()
  assert.deepEqual(written, [{ sessionId: 's-close', revision: 2 }], 'close flushes the debounced write with the latest revision')
}

{
  const warnings = []
  const store = createSessionStore({
    logger: { warn(message) { warnings.push(String(message)) } },
    releaseCommands: () => {},
    persist: async () => { throw new Error('disk full') },
  })
  store.sync('s-close-fail', { revision: 1, workflow: { nodes: [{ id: 1, type: 'KSampler' }], links: [] } })
  await store.close()
  assert.ok(warnings.some(message => message.includes('could not be saved on close')), 'a failed close write is logged, not thrown')
}

{
  const store = createSessionStore({
    logger: { warn() {} },
    releaseCommands: () => {},
    persist: () => {},
    maxSessions: 2,
    isPinned: sessionId => sessionId === 'desk',
  })
  const graph = { nodes: [{ id: 1, type: 'KSampler' }], links: [] }
  store.sync('desk', { revision: 1, workflow: graph })
  store.sync('active', { revision: 1, workflow: graph })
  store.trackTools('active', () => {})
  store.sync('old', { revision: 1, workflow: graph })
  store.noteSubmission('old', 'p-old', { at: 1, number: 1 })
  const oldCursor = store.seedCursor('old')
  oldCursor.set('8', { from: 1, used: 2 })
  store.commitSeedCursor('old', oldCursor, store.allocateSeedCommitSeq('old'))
  await delay(1600)
  store.sync('fresh', { revision: 1, workflow: graph })
  assert.ok(store.get('desk'), 'the pinned desk session is kept')
  assert.ok(store.get('active'), 'a session with tools is kept')
  assert.equal(store.get('old'), undefined, 'the oldest idle session is dropped past the limit')
  assert.ok(store.get('fresh'), 'the session that just synced is kept')
  assert.equal(store.latestRun('old').run, null, 'the evicted session run record is dropped')
  assert.equal(store.seedCursor('old').size, 0, 'the evicted session seed walk is dropped')
  assert.equal(store.hasTools('active'), true)
  await store.close()
}

{
  const store = createSessionStore({
    logger: { warn() {} },
    releaseCommands: () => {},
    persist: () => {},
  })
  const graph = { nodes: [{ id: 1, type: 'KSampler' }], links: [] }
  store.sync('s-file', { revision: 1, file: 'emoji', workflow: graph })
  assert.equal(store.get('s-file').name, 'emoji')
  assert.equal(store.get('s-file').nameSource, 'file')
  store.sync('s-file', { revision: 2, file: null, workflow: { nodes: [{ id: 2, type: 'UNETLoader' }], links: [] } })
  assert.equal(store.get('s-file').name, null, 'the name goes when the editor holds no file')
  store.sync('s-file', { revision: 3, file: null, workflow: graph })
  store.rename('s-file', 'slot')
  store.sync('s-file', { revision: 4, file: null, workflow: graph })
  assert.equal(store.get('s-file').name, 'slot', 'a name a tool gave the canvas survives a file-less editor')
  assert.equal(store.get('s-file').nameSource, 'tool')
  assert.deepEqual(
    store.sync('s-file', { workflow: graph, file: '' }),
    { ok: false, error: 'file must be 1-80 characters without control characters' },
  )
  store.close()
}

{
  const store = createSessionStore({
    logger: { warn() {} },
    releaseCommands: () => {},
    persist: () => {},
  })
  const older = { nodes: [{ id: 1, type: 'KSampler' }], links: [] }
  const newer = { nodes: [{ id: 2, type: 'SaveImage' }], links: [] }
  const longName = 'n'.repeat(81)
  assert.equal(store.sync('s-race', { revision: 1, pushedAt: 100, workflow: older, file: 'short' }).ok, true)
  assert.equal(store.sync('s-race', { revision: 2, pushedAt: 200, workflow: newer }).ok, true)
  const late = store.sync('s-race', { revision: 3, pushedAt: 100, workflow: older })
  assert.ok(late.ok)
  assert.equal(late.accepted, false)
  assert.equal(late.state.workflow.nodes[0].id, 2, 'a slower push does not replace the newer graph')
  const renamed = store.sync('s-race', {
    revision: 4,
    pushedAt: 300,
    file: longName,
    name: longName,
    workflow: { nodes: [{ id: 3, type: 'VAEDecode' }], links: [] },
  })
  assert.equal(renamed.ok, true, 'a long editor file name does not refuse the graph')
  assert.equal(renamed.state.workflow.nodes[0].id, 3)
  assert.equal(renamed.state.name, 'short')
  store.close()
}

{
  const store = createSessionStore({
    logger: { warn() {} },
    releaseCommands: () => {},
    persist: () => {},
  })
  const queued = promptId => ({
    promptId, status: 'queued', startedAt: null, updatedAt: 1, node: null, value: null, max: null, error: null, outputs: null,
  })
  store.noteSubmission('s-order', 'first', { at: 10, number: 1 })
  store.mergeRun('s-order', queued('first'))
  store.noteSubmission('s-order', 'front', { at: 10, number: -4 })
  store.mergeRun('s-order', queued('front'))
  assert.equal(store.latestRun('s-order').run.promptId, 'front', 'a later |number| is a newer submission')
  store.noteSubmission('s-order', 'older', { at: 50, number: 2 })
  store.mergeRun('s-order', queued('older'))
  assert.equal(store.latestRun('s-order').run.promptId, 'front', 'an earlier queue number does not take the default')
  store.noteSubmission('s-order', 'by-time', { at: 1, number: 9, createdAt: 100 })
  store.mergeRun('s-order', queued('by-time'))
  assert.equal(store.latestRun('s-order').run.promptId, 'by-time')
  store.noteSubmission('s-order', 'by-time-later', { at: 1, number: 1, createdAt: 200 })
  store.mergeRun('s-order', queued('by-time-later'))
  assert.equal(store.latestRun('s-order').run.promptId, 'by-time-later', 'create_time orders submissions when both are known')
  store.noteSubmission('s-order', 'by-time-earlier', { at: 99, number: 20, createdAt: 50 })
  store.mergeRun('s-order', queued('by-time-earlier'))
  assert.equal(store.latestRun('s-order').run.promptId, 'by-time-later', 'an earlier create_time does not replace it')
  store.recordEvent('s-order', {
    kind: 'execution_success', promptId: 'by-time-later', node: null, value: 1, max: 1, queueRemaining: null, error: null, at: 5,
  })
  store.recordEvent('s-order', {
    kind: 'execution_start', promptId: 'by-time-later', node: '1', value: null, max: null, queueRemaining: null, error: null, at: 6,
  })
  assert.equal(store.runFor('s-order', 'by-time-later').status, 'success', 'a late execution_start does not reopen a panel success')
  store.recordEvent('s-order', {
    kind: 'progress', promptId: 'front', node: '9', value: 3, max: 9, queueRemaining: null, error: null, at: 7,
  })
  assert.equal(store.runFor('s-order', 'front').value, 3)
  store.mergeRun('s-order', { ...queued('front'), status: 'completed', outputs: { 1: { images: [{ filename: 'front.png' }] } } })
  assert.equal(store.runFor('s-order', 'front').status, 'completed', 'a settled host record overrides panel progress')
  assert.equal(store.runFor('s-order', 'front').value, null)
  store.recordEvent('s-order', {
    kind: 'execution_start', promptId: 'front', node: null, value: null, max: null, queueRemaining: null, error: null, at: 8,
  })
  assert.equal(store.runFor('s-order', 'front').status, 'completed', 'a late execution_start cannot reopen a completed host run')
  store.close()
}

{
  const store = createSessionStore({
    logger: { warn() {} },
    releaseCommands: () => {},
    persist: () => {},
  })
  const queued = promptId => ({
    promptId, status: 'queued', startedAt: null, updatedAt: 1, node: null, value: null, max: null, error: null, outputs: null,
  })
  const first = store.beginSubmission()
  const second = store.beginSubmission()
  store.noteSubmission('s-race', 'second', { at: 20, number: 4 }, second)
  store.mergeRun('s-race', queued('second'))
  store.noteSubmission('s-race', 'first', { at: 10, number: 2 }, first)
  store.mergeRun('s-race', queued('first'))
  assert.equal(store.latestRun('s-race').run.promptId, 'second', 'an earlier queue number that returns later does not become the default')
  const early = store.beginSubmission()
  store.noteSubmission('s-race', 'old-process', { at: 30, number: 9 }, early)
  store.mergeRun('s-race', queued('old-process'))
  assert.equal(store.latestRun('s-race').run.promptId, 'old-process')
  const delayed = store.beginSubmission()
  const restarted = store.beginSubmission()
  store.noteSubmission('s-race', 'reset', { at: 5000, number: 1 }, restarted)
  store.mergeRun('s-race', queued('reset'))
  assert.equal(store.latestRun('s-race').run.promptId, 'reset', 'a restarted process does not lose to the previous high queue number')
  store.noteSubmission('s-race', 'delayed', { at: 40, number: 10 }, delayed)
  store.mergeRun('s-race', queued('delayed'))
  assert.equal(store.latestRun('s-race').run.promptId, 'reset', 'an old process response cannot change the current generation')
  store.noteSubmission('s-race', 'ancient', { at: 9000, number: 80, createdAt: 100 })
  store.mergeRun('s-race', queued('ancient'))
  assert.equal(store.latestRun('s-race').run.promptId, 'reset', 'an older create_time stays behind the new process')
  store.close()
}

{
  const store = createSessionStore({ releaseCommands() {}, persist() {} })
  const queued = promptId => ({
    promptId, status: 'queued', startedAt: null, updatedAt: 0, node: null, value: null, max: null, error: null,
  })
  const submit = (id, order, ticket) => {
    store.noteSubmission('desk', id, order, ticket)
    store.mergeRun('desk', queued(id))
  }
  submit('previous-tool-run', { at: 1000, number: 40 }, store.beginSubmission())
  submit('new-panel-run', { at: 5010, number: 1, createdAt: 5000 })
  assert.equal(store.latestRun('desk').run?.promptId, 'new-panel-run', 'a panel run after a restart becomes the default')
  submit('delayed-panel-event', { at: 6000, number: 39, createdAt: 900 })
  assert.equal(store.latestRun('desk').run?.promptId, 'new-panel-run', 'a delayed event for an older submission does not become the default')
  store.close()
}


{
  const written = []
  const channels = createCommandChannel()
  const store = createSessionStore({
    logger: { warn() {} },
    releaseCommands: sessionId => channels.release(sessionId),
    persist: (sessionId, state) => { written.push({ sessionId, revision: state.revision }) },
  })
  const workflow = { nodes: [{ id: 1, type: 'KSampler' }], links: [] }
  const synced = store.sync('s-edit', {
    revision: 1,
    workflow: { ...workflow, extra: { ds: { scale: 1 } } },
    prompt: { 1: { class_type: 'KSampler', inputs: {} } },
    semantic: { nodes: [{ id: 1 }], linkCount: 0, selection: [1] },
    tabs: [{ name: 'portrait', path: 'workflows/portrait.json', temporary: false, modified: false, active: true }],
  })
  assert.equal(synced.ok, true)
  const state = store.get('s-edit')
  assert.equal(state.activeTabId, 'workflows/portrait.json')
  assert.equal(state.graphSignature, JSON.stringify(workflow), 'graphSignature ignores view state, prompt and selection')
  await store.close()
}

// A socket id shared between distinct windows or sessions with no known
// handover is ambiguous, regardless of which mirror synced most recently.
{
  const store = createSessionStore({ persist() {}, releaseCommands() {} })
  const body = { workflow: { nodes: [] }, clientId: '12345678abcdef00', connectionId: 'one' }
  store.sync('a', body)
  store.sync('b', { ...body, connectionId: 'two' })
  assert.equal(store.isPanelClient('b', body.clientId, 100, 200), false)
  store.sync('b', body)
  assert.equal(store.isPanelClient('b', body.clientId), false)
  assert.equal(store.isPanelClient('b', body.clientId, 100, 99), false)
  assert.equal(store.isPanelClient('b', body.clientId, 100, 200), true)
  await store.close()
}
console.log('session store test passed')
