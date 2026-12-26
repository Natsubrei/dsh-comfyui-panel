/**
 * Sync scheduling: snapshot retries while toPrompt runs, debounced ordinary
 * pushes, force, settled(), and holding the canvas for a session switch.
 */
import assert from 'node:assert/strict'
import { mod } from './harness.mjs'

// Snapshot consistency: if the graph changes while toPrompt runs, capture retries.
{
  const { createSync } = mod.__ops
  let serializeCount = 0
  let promptCount = 0
  const workflows = [
    { nodes: [{ id: 1, type: 'A' }], links: [] },
    { nodes: [{ id: 1, type: 'A' }], links: [] },
    { nodes: [{ id: 1, type: 'B' }], links: [] },
    { nodes: [{ id: 1, type: 'B' }], links: [] },
  ]
  const calls = []
  const sync = createSync({
    sessionId: 'session-1',
    debounceMs: 0,
    snapshotRetries: 3,
    editor: () => ({
      graph: () => ({ serialize: () => workflows[Math.min(serializeCount, workflows.length - 1)] }),
      serialize: () => {
        const value = workflows[Math.min(serializeCount, workflows.length - 1)]
        serializeCount += 1
        return value
      },
      selection: () => [],
      name: () => null,
      tabs: () => [],
      clientId: () => 'c1',
      activeTabId: () => 'tab-a',
      project: () => ({ nodes: [], linkCount: 0, selection: [] }),
      toPrompt: async () => {
        promptCount += 1
        // First conversion happens while the graph is still flipping.
        return { output: { 1: { class_type: promptCount === 1 ? 'A' : 'B' } } }
      },
    }),
    post: async payload => {
      calls.push(payload)
      return { revision: payload.revision, accepted: true }
    },
    now: () => 1,
  })
  const result = await sync.push(true)
  assert.equal(result.posted, true)
  assert.ok(result.snapshotAttempts >= 2, 'a mid-capture change must retry')
  assert.equal(calls[0].workflow.nodes[0].type, 'B')
  assert.equal(calls[0].prompt[1].class_type, 'B', 'prompt matches the stable graph')
}

// Even when the final graph returns to the previous signature, retry on the
// next ordinary tick. A changing tab is just as unsafe as a changing widget.
for (const moving of ['graph', 'tab']) {
  let changes = 0
  let movingNow = false
  let posting = 0
  const calls = []
  const serialize = () => ({ nodes: [{ id: 1, type: 'A', widgets_values: [moving === 'graph' ? changes % 3 : 0] }] })
  const sync = mod.__ops.createSync({
    sessionId: 'unstable', debounceMs: 0, now: () => 10 + changes,
    editor: () => ({
      graph: () => ({ serialize }), serialize, selection: () => [], name: () => null,
      tabs: () => [], activeTabId: () => moving === 'tab' ? String(changes) : 'fixed',
      clientId: () => 'c1', project: () => null,
      toPrompt: async () => {
        if (movingNow) changes++
        return { output: { 1: { inputs: { value: serialize().nodes[0].widgets_values[0] } } } }
      },
    }),
    onPost: () => { posting++ },
    post: async body => { calls.push(body); return { accepted: true, revision: 1 } },
  })
  await sync.push(true)
  const before = sync.snapshot()
  movingNow = true
  const unstable = await sync.push(true)
  assert.equal(changes, 3)
  assert.equal(unstable.posted, false)
  assert.equal(unstable.hostRevision, null)
  assert.deepEqual(sync.snapshot(), before)
  assert.equal(posting, 1)
  assert.equal(calls.length, 1, `no mixed snapshot after repeated ${moving} changes`)
  movingNow = false
  assert.equal((await sync.push(false)).posted, true)
  assert.equal(calls.length, 2)
  assert.equal((await sync.push(false)).posted, false)
}

// Debounced ordinary changes coalesce; force bypasses the wait.
{
  const { createSync } = mod.__ops
  const clock = { at: 1_000, timers: /** @type {{ fn: () => void, at: number }[]} */ ([]) }
  const state = {
    workflow: { nodes: [{ id: 1, type: 'Test' }], links: [] },
    selection: [],
    name: null,
    tabs: [],
    clientId: 'c1',
    prompt: { output: { 1: { class_type: 'Test' } } },
  }
  const calls = []
  const sync = createSync({
    sessionId: 'session-1',
    debounceMs: 400,
    now: () => clock.at,
    setTimer: (fn, ms) => {
      const handle = { fn, at: clock.at + ms }
      clock.timers.push(handle)
      return handle
    },
    clearTimer: handle => {
      const index = clock.timers.indexOf(handle)
      if (index !== -1) clock.timers.splice(index, 1)
    },
    editor: () => ({
      graph: () => ({ serialize: () => state.workflow }),
      serialize: () => state.workflow,
      selection: () => state.selection,
      name: () => state.name,
      tabs: () => state.tabs,
      clientId: () => state.clientId,
      activeTabId: () => null,
      project: () => ({ nodes: [], linkCount: 0, selection: [] }),
      toPrompt: () => Promise.resolve(state.prompt),
    }),
    post: async payload => {
      calls.push(payload)
      return { revision: payload.revision, accepted: true }
    },
  })
  await sync.push(true)
  assert.equal(calls.length, 1)
  state.workflow = { nodes: [{ id: 1, type: 'Test' }, { id: 2, type: 'X' }], links: [] }
  const pending = sync.push(false)
  assert.equal(calls.length, 1, 'debounce has not fired yet')
  assert.equal(clock.timers.length, 1)
  state.workflow = { nodes: [{ id: 1, type: 'Test' }, { id: 2, type: 'Y' }], links: [] }
  const pending2 = sync.push(false)
  assert.equal(clock.timers.length, 1, 'a later change resets the same debounce slot')
  clock.at = clock.timers[0].at
  const timer = clock.timers.shift()
  timer.fn()
  await pending
  await pending2
  assert.equal(calls.length, 2, 'one coalesced post after debounce')
  assert.equal(calls[1].workflow.nodes[1].type, 'Y')
  state.workflow = { nodes: [{ id: 1, type: 'Forced' }], links: [] }
  const forced = sync.push(true)
  assert.equal(clock.timers.length, 0, 'force clears debounce')
  await forced
  assert.equal(calls.length, 3)
  assert.equal(calls[2].workflow.nodes[0].type, 'Forced')

  state.workflow.nodes[0].type = 'Before switch'
  const first = sync.push(false)
  const second = sync.push(false)
  const waiting = sync.settled()
  const staleTimer = clock.timers[0]
  sync.reset()
  assert.equal(clock.timers.length, 0, 'reset cancels the pending debounce')
  state.workflow.nodes[0].type = 'After switch'
  staleTimer.fn()
  for (const result of await Promise.all([first, second, waiting])) assert.equal(result.posted, false)
  assert.equal(calls.length, 3, 'no old session post reads the new canvas')
  assert.equal((await sync.push(true)).posted, true, 'the reset loop can sync a reloaded iframe')
  assert.equal(calls[3].workflow.nodes[0].type, 'After switch')
}

// Reset while prompt conversion is suspended. The old view must never be
// read again, even to check whether it needs a second capture.
{
  /** @type {((value: any) => void) | undefined} */
  let release
  let retired = false
  let posts = 0
  const serialize = () => {
    assert.equal(retired, false, 'the old editor was read after reset')
    return { nodes: [] }
  }
  const sync = mod.__ops.createSync({
    sessionId: 'old', now: Date.now,
    editor: () => ({
      graph: () => ({ serialize }), serialize, selection: () => [], name: () => null,
      tabs: () => [], clientId: () => null, project: () => null,
      toPrompt: () => new Promise(resolve => { release = resolve }),
    }),
    post: async () => { posts++; return { accepted: true, revision: 1 } },
  })
  const inFlight = sync.push(true)
  sync.reset()
  retired = true
  assert.ok(release)
  release({ output: {} })
  assert.equal((await inFlight).posted, false)
  assert.equal(posts, 0)
}

// A debounced change must not post after the canvas is held for a session switch,
// and settled() must wait for that debounce instead of the previous push.
{
  const { createSync } = mod.__ops
  const clock = { at: 1_000, timers: /** @type {{ fn: () => void, at: number }[]} */ ([]) }
  let allowed = true
  const state = {
    workflow: { nodes: [{ id: 1, type: 'Test' }], links: [] },
    selection: [],
    name: null,
    tabs: [],
    clientId: 'c1',
    prompt: { output: { 1: { class_type: 'Test' } } },
  }
  const calls = []
  const sync = createSync({
    sessionId: 'session-1',
    debounceMs: 400,
    allow: () => allowed,
    now: () => clock.at,
    setTimer: (fn, ms) => {
      const handle = { fn, at: clock.at + ms }
      clock.timers.push(handle)
      return handle
    },
    clearTimer: handle => {
      const index = clock.timers.indexOf(handle)
      if (index !== -1) clock.timers.splice(index, 1)
    },
    editor: () => ({
      graph: () => ({ serialize: () => state.workflow }),
      serialize: () => state.workflow,
      selection: () => state.selection,
      name: () => state.name,
      tabs: () => state.tabs,
      clientId: () => state.clientId,
      activeTabId: () => null,
      project: () => ({ nodes: [], linkCount: 0, selection: [] }),
      toPrompt: () => Promise.resolve(state.prompt),
    }),
    post: async payload => {
      calls.push(payload)
      return { revision: payload.revision, accepted: true }
    },
  })
  await sync.push(true)
  assert.equal(calls.length, 1)
  state.workflow = { nodes: [{ id: 1, type: 'Test' }, { id: 2, type: 'Edited' }], links: [] }
  const pending = sync.push(false)
  assert.equal(clock.timers.length, 1)
  let settledDone = false
  const waiting = sync.settled().then(() => { settledDone = true })
  await Promise.resolve()
  assert.equal(settledDone, false, 'settled waits for the debounced post')
  allowed = false
  const held = await sync.push(false)
  assert.equal(held.held, true)
  assert.equal(clock.timers.length, 0, 'holding the canvas cancels the debounce')
  const debounced = await pending
  assert.equal(debounced.held, true)
  await waiting
  assert.equal(calls.length, 1, 'a held canvas does not receive the debounced post')
}
