/**
 * The sync loop: the request body, the name rule, the generation guard and
 * the Host's revision in one place, driven here by a fake editor and a fake
 * `post`.
 */
import assert from 'node:assert/strict'
import { createSessionStore } from '../../server/session-store.js'
import { mod } from './harness.mjs'
// These source-level guards run before a client bundle is rebuilt, so the
// bridge's current source is checked directly rather than through `mod.__ops`.
import { createSync as createSyncSource } from '../../client/bridge/sync.js'

// The sync loop used to be a 127-line callback reachable only through a
// browser: the request body, the name rule, the generation guard and the
// Host's revision all met there and nothing covered them. `createSync` takes
// the editor adapter and the POST transport, so a fake editor and a fake
// `post` drive the same decisions here.
{
  const { createSync } = mod.__ops

  const makeState = (workflow = {
    nodes: [{ id: 1, type: 'Test' }],
    links: [],
    extra: { ds: { scale: 1, offset: [0, 0] } },
  }) => ({
    workflow,
    selection: [],
    name: null,
    tabs: [],
    clientId: '0123456789abcdef',
    prompt: { output: { 1: { class_type: 'Test' } } },
  })

  const makeSync = (state, responses = [], store = null) => {
    const calls = []
    const sync = createSync({
      sessionId: 'session-1',
      debounceMs: 0,
      editor: () => ({
        graph: () => ({ serialize: () => state.workflow }),
        serialize: () => state.workflow,
        selection: () => state.selection,
        name: () => state.name,
        tabs: () => state.tabs ?? [],
        clientId: () => state.clientId,
        project: () => ({ nodes: [], linkCount: 0, selection: state.selection }),
        toPrompt: () => Promise.resolve(state.prompt),
        activeTabId: () => state.activeTabId ?? null,
      }),
      post: async payload => {
        calls.push(payload)
        if (store) {
          const saved = store.sync(payload.sessionId, payload)
          assert.ok(saved.ok && saved.accepted)
          return { accepted: true, revision: saved.state.revision }
        }
        const next = responses.shift()
        if (next instanceof Error) throw next
        return next ?? { revision: payload.revision, name: state.name }
      },
      now: () => 1700000000000,
    })
    return { sync, calls }
  }

  // A quiet tick posts nothing. An unchanged graph and name must not bump the
  // revision, and the zoom/pan the frontend stamps into `extra.ds` is not an
  // edit: that is the difference between a panel that sits still and one that
  // grows the rev every 1.2 s.
  {
    const state = makeState()
    const { sync, calls } = makeSync(state)
    assert.equal((await sync.push(true)).posted, true)
    assert.equal(calls.length, 1)
    assert.equal((await sync.push(false)).posted, false)
    state.workflow.extra.ds.scale = 3
    assert.equal((await sync.push(false)).posted, false)
    assert.equal(calls.length, 1, 'an unchanged graph and name post nothing')
    state.selection = [1]
    assert.equal((await sync.push(false)).posted, true, 'a selection change is still a sync')
  }

  // A rename lives outside the graph JSON, so it needs its own post: this is
  // the regression where saving a workflow under a new name never reached the
  // Host. Only the change travels, and only once.
  {
    const state = makeState()
    const { sync, calls } = makeSync(state)
    await sync.push(true)
    state.name = 'portrait'
    const renamed = await sync.push(false)
    assert.equal(renamed.posted, true)
    assert.equal(calls.length, 2)
    assert.equal(calls[1].name, 'portrait')
    assert.equal(calls[1].file, 'portrait', 'every body names the file the editor holds')
    assert.equal(calls[0].file, null, 'a file-less editor reports null, which lets the Host drop a stale name')
    assert.deepEqual(calls[1].workflow, calls[0].workflow, 'the workflow itself did not change')
    assert.equal((await sync.push(false)).posted, false, 'a steady name is not sent again')
    assert.equal(calls.length, 2)
  }

  // The tab can also lose its file — a load into a temporary workflow, or the
  // user opening a new canvas. That is reported as `file: null` and no `name`:
  // the Host drops a name it took from a file and keeps one a tool gave the
  // session, which is the distinction the two fields exist for.
  {
    const state = makeState()
    const { sync, calls } = makeSync(state, [
      { revision: 1, name: 'portrait' },
      { revision: 2, name: 'portrait' },
    ])
    state.name = 'portrait'
    await sync.push(true)
    state.name = null
    const dropped = await sync.push(false)
    assert.equal(dropped.posted, true, 'losing the file is a change worth reporting')
    assert.equal(calls[1].file, null)
    assert.equal('name' in calls[1], false, 'no name travels for a canvas that has none')
  }

  // The tab list travels beside the graph, so a tab switch changes no node and
  // still has to post — otherwise the Host keeps a list from before the switch.
  {
    const state = makeState()
    state.tabs = [{ name: 'portrait', path: 'workflows/portrait.json', temporary: false, modified: false, active: true }]
    const { sync, calls } = makeSync(state)
    await sync.push(true)
    assert.equal(calls[0].tabs.length, 1)
    state.tabs = [
      { name: 'portrait', path: 'workflows/portrait.json', temporary: false, modified: false, active: false },
      { name: 'Unsaved Workflow', path: 'workflows/Unsaved Workflow.json', temporary: true, modified: false, active: true },
    ]
    const moved = await sync.push(false)
    assert.equal(moved.posted, true, 'a tab switch is worth a sync even when the graph is unchanged')
    assert.deepEqual(calls[1].tabs.map(tab => tab.name), ['portrait', 'Unsaved Workflow'])
    assert.deepEqual(calls[1].workflow, calls[0].workflow, 'the graph is still the same graph')
    assert.equal((await sync.push(false)).posted, false, 'an unchanged tab list is quiet again')
  }

  // `extra.ds` is the camera. It must never reach the Host or every zoom and
  // pan would look like a graph edit, and an `extra` it leaves empty must be
  // dropped rather than posted as `{}`.
  {
    const posted = async workflow => {
      const { sync, calls } = makeSync(makeState(workflow))
      await sync.push(true)
      return calls[0]
    }
    const kept = await posted({ nodes: [], links: [], extra: { ds: { scale: 2 }, marker: 'keep' } })
    assert.deepEqual(kept.workflow.extra, { marker: 'keep' })
    const onlyCamera = await posted({ nodes: [], links: [], extra: { ds: { scale: 2 } } })
    assert.equal('extra' in onlyCamera.workflow, false, 'an extra with only the camera is dropped')
    assert.deepEqual(
      Object.keys(kept).sort(),
      ['clientId', 'file', 'prompt', 'pushedAt', 'revision', 'semantic', 'sessionId', 'tabs', 'workflow'],
      'the state body keeps its exact fields; no name is added when it did not change',
    )
  }

  // Two pushes overlap while the first is still converting the graph. The
  // older snapshot must not post once a newer one started, or the Host would
  // store an older workflow under a higher revision. The older caller waits
  // for the newer one instead of reporting a miss the newer push is sending.
  {
    /** @type {((value: any) => void) | undefined} */
    let release
    let blocked = true
    let calls = 0
    const state = makeState()
    const sync = createSync({
      debounceMs: 0,
      sessionId: 'session-1',
      editor: () => ({
        graph: () => ({ serialize: () => state.workflow }),
        serialize: () => state.workflow,
        selection: () => state.selection,
        name: () => state.name,
        tabs: () => [],
        clientId: () => state.clientId,
        project: () => ({}),
        toPrompt: () => {
          if (!blocked) return Promise.resolve(state.prompt)
          blocked = false
          return new Promise(resolve => { release = resolve })
        },
      }),
      post: async payload => {
        calls += 1
        return { revision: payload.revision, name: null }
      },
      now: () => 1,
    })
    const older = sync.push(true)
    const newer = sync.push(true)
    release?.(state.prompt)
    assert.equal((await older).posted, true, 'the stale push waits for the snapshot that lands')
    assert.equal((await newer).posted, true)
    assert.equal(calls, 1, 'the superseded snapshot never posts')
  }

  {
    /** @type {((value: any) => void) | undefined} */
    let release
    const bodies = []
    const state = makeState()
    const sync = createSync({
      debounceMs: 0,
      sessionId: 'session-1',
      editor: () => ({
        graph: () => ({ serialize: () => state.workflow }),
        serialize: () => state.workflow,
        selection: () => state.selection,
        name: () => state.name,
        tabs: () => [],
        clientId: () => state.clientId,
        project: () => ({}),
        toPrompt: () => Promise.resolve(state.prompt),
      }),
      post: async payload => {
        bodies.push(payload)
        const mine = bodies.length
        if (mine === 1) await new Promise(resolve => { release = resolve })
        // The slow response claims a higher revision. Adopting it after the
        // newer push would move the page counter backwards.
        return { accepted: mine !== 1, revision: mine === 1 ? 99 : 4, name: null }
      },
      now: () => 5,
    })
    const older = sync.push(true)
    await new Promise(resolve => setImmediate(resolve))
    state.workflow = { nodes: [{ id: 2, type: 'Test' }], links: [], extra: { ds: { scale: 1, offset: [0, 0] } } }
    const newer = sync.push(true)
    await new Promise(resolve => setImmediate(resolve))
    release?.()
    const stale = await older
    assert.equal(stale.posted, true, 'the caller renders the newer push')
    assert.equal(stale.hostRevision, 4, 'the caller receives the revision that landed')
    assert.equal(stale.revision, 4)
    assert.equal((await newer).hostRevision, 4)
    assert.equal(bodies.length, 2)
    assert.ok(bodies[1].pushedAt > bodies[0].pushedAt, 'the later snapshot has the later stamp')
    assert.equal(bodies[1].workflow.nodes[0].id, 2)
    assert.equal(sync.snapshot().revision, 4, 'the late response does not move the counter backwards')
  }

  // Another panel's newer graph can win without replacing the local push.
  {
    const { sync, calls } = makeSync(makeState(), [
      { accepted: false, revision: 8, name: 'other panel' },
      { accepted: true, revision: 9, name: null },
    ])
    await assert.rejects(sync.push(true), /already received a newer workflow snapshot/)
    assert.equal(sync.snapshot().at, 0)
    assert.equal((await sync.push(false)).hostRevision, 9)
    assert.equal(calls.length, 2, 'the next tick retries the discarded snapshot')
  }

  // A new window can sync before its first poll takes edit rights. The Host
  // rejects that snapshot as not_editor, and an unchanged graph is not posted
  // again. Once a poll confirms this window is the editor, the owed graph is
  // posted even though it did not change. A view-only window does not retry.
  {
    const { sync, calls } = makeSync(makeState(), [
      { accepted: false, reason: 'not_editor', revision: 1, name: null },
      { accepted: true, revision: 2, name: null },
      { accepted: false, reason: 'not_editor', revision: 2, name: null },
      { accepted: false, reason: 'not_editor', revision: 2, name: null },
    ])
    const rejected = await sync.push(true)
    assert.equal(rejected.reason, 'not_editor')
    assert.equal(rejected.accepted, false)
    assert.equal(sync.snapshot().revision, 0, 'a view-only window cannot claim a sync')
    assert.equal(sync.owesHost(), true)
    assert.equal((await sync.push(false)).posted, false, 'an unchanged rejected graph is not reposted by a quiet tick')
    assert.equal(calls.length, 1)

    sync.setEditing(false)
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(calls.length, 1, 'a view-only confirmation does not repost')
    assert.equal(sync.owesHost(), true)

    sync.setEditing(true)
    await new Promise(resolve => setImmediate(resolve))
    await sync.settled()
    assert.equal(calls.length, 2, 'becoming the editor posts the owed unchanged graph')
    assert.equal(sync.owesHost(), false)
  }

  // The rejection can arrive after the poll already reported editing: true.
  {
    const { sync, calls } = makeSync(makeState(), [
      { accepted: false, reason: 'not_editor', revision: 1, name: null },
      { accepted: true, revision: 3, name: null },
    ])
    sync.setEditing(true)
    const rejected = await sync.push(true)
    assert.equal(rejected.reason, 'not_editor')
    await new Promise(resolve => setImmediate(resolve))
    await sync.settled()
    assert.equal(calls.length, 2, 'a late not_editor after editing was confirmed is retried once')
    assert.equal(sync.owesHost(), false)
  }

  // A confirmation can queue a catch-up just before switching sessions.
  {
    const { sync, calls } = makeSync(makeState(), [
      { accepted: false, reason: 'not_editor', revision: 1 },
    ])
    await sync.push(true)
    sync.setEditing(true)
    sync.reset()
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(calls.length, 1, 'reset retires the queued catch-up')
    assert.equal(sync.owesHost(), false)
  }

  // A catch-up that is rejected again must not spin while this window stays editor.
  {
    const { sync, calls } = makeSync(makeState(), [
      { accepted: false, reason: 'not_editor', revision: 1, name: null },
      { accepted: false, reason: 'not_editor', revision: 1, name: null },
    ])
    sync.setEditing(true)
    await sync.push(true)
    await new Promise(resolve => setImmediate(resolve))
    await sync.settled()
    await new Promise(resolve => setImmediate(resolve))
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(calls.length, 2, 'a rejected catch-up does not immediately retry again')
    assert.equal(sync.owesHost(), true)
  }

  // A quiet tick used to bump the generation, so a post already in flight threw
  // its response away and the bar stayed on syncing. The tick posts nothing and
  // must not cancel the push that is actually sending.
  {
    /** @type {((value: any) => void) | undefined} */
    let release
    let calls = 0
    const state = makeState()
    const sync = createSync({
      debounceMs: 0,
      sessionId: 'session-1',
      editor: () => ({
        graph: () => ({ serialize: () => state.workflow }),
        serialize: () => state.workflow,
        selection: () => state.selection,
        name: () => state.name,
        tabs: () => [],
        clientId: () => state.clientId,
        project: () => ({}),
        toPrompt: () => Promise.resolve(state.prompt),
      }),
      post: async payload => {
        calls += 1
        if (calls === 1) await new Promise(resolve => { release = resolve })
        return { revision: payload.revision, name: null }
      },
      now: () => 7,
    })
    const older = sync.push(true)
    await new Promise(resolve => setImmediate(resolve))
    const quiet = await sync.push(false)
    assert.equal(quiet.posted, false, 'a quiet tick does not take over an in-flight post')
    release?.()
    assert.equal((await older).posted, true)
    assert.equal(calls, 1)
    assert.equal(sync.snapshot().at, 7, 'the landed post still records its sync time')
  }

  // A tick can send a different graph while the edit's snapshot is still
  // converting. The bar follows the tick, and the edit has no revision receipt.
  {
    /** @type {((value: any) => void) | undefined} */
    let release
    let blocked = true
    const bodies = []
    const state = makeState()
    const sync = createSync({
      debounceMs: 0,
      sessionId: 'session-1',
      editor: () => ({
        graph: () => ({ serialize: () => state.workflow }),
        serialize: () => state.workflow,
        selection: () => state.selection,
        name: () => state.name,
        tabs: () => [],
        clientId: () => state.clientId,
        project: () => ({}),
        toPrompt: () => {
          if (!blocked) return Promise.resolve(state.prompt)
          blocked = false
          return new Promise(resolve => { release = resolve })
        },
      }),
      post: async payload => {
        bodies.push(payload)
        return { accepted: true, revision: payload.revision, name: null }
      },
      now: () => 1,
    })
    const older = sync.push(true)
    state.workflow = { nodes: [{ id: 2, type: 'Test' }], links: [], extra: { ds: { scale: 1, offset: [0, 0] } } }
    const newer = sync.push(false)
    release?.(state.prompt)
    const skipped = await older
    assert.equal(skipped.posted, true, 'the bar observes the push that lands')
    assert.equal(skipped.hostRevision, 1, 'the caller receives the revision of the push that landed')
    assert.equal(skipped.revision, 1)
    assert.equal((await newer).hostRevision, 1)
    assert.equal(bodies.length, 1, 'the superseded conversion does not post the old graph')
    assert.equal(bodies[0].workflow.nodes[0].id, 2)
  }

  // The winner's POST failed. Both callers see that failure, and the signature
  // is forgotten so the next tick retries instead of treating the graph as synced.
  {
    /** @type {((value: any) => void) | undefined} */
    let release
    let blocked = true
    const state = makeState()
    let posts = 0
    const sync = createSync({
      debounceMs: 0,
      sessionId: 'session-1',
      editor: () => ({
        graph: () => ({ serialize: () => state.workflow }),
        serialize: () => state.workflow,
        selection: () => state.selection,
        name: () => state.name,
        tabs: () => [],
        clientId: () => state.clientId,
        project: () => ({}),
        toPrompt: () => {
          if (!blocked) return Promise.resolve(state.prompt)
          blocked = false
          return new Promise(resolve => { release = resolve })
        },
      }),
      post: async payload => {
        posts += 1
        if (posts === 1) throw new Error('Could not send the workflow to the Host. HTTP 500')
        return { revision: payload.revision, name: null }
      },
      now: () => 1,
    })
    const older = sync.push(true)
    const newer = sync.push(true)
    release?.(state.prompt)
    const settled = await Promise.allSettled([older, newer])
    assert.equal(settled[0].status, 'rejected')
    assert.equal(settled[1].status, 'rejected')
    if (settled[0].status === 'rejected') assert.match(settled[0].reason?.message ?? '', /HTTP 500/)
    assert.equal(posts, 1, 'the superseded conversion does not post')
    assert.equal((await sync.push(false)).posted, true, 'the forgotten signature makes the next tick retry')
  }

  // The Host keeps the revision monotonic across page reloads, and the panel
  // has to adopt it: a page-local counter once showed rev 14 while the same
  // workflow read rev 49 from the model side.
  {
    const state = makeState()
    const { sync, calls } = makeSync(state, [
      { revision: 49, name: null },
      { accepted: true, revision: 49, name: null },
    ])
    const first = await sync.push(true)
    assert.equal(first.revision, 49)
    assert.equal(first.hostRevision, null, 'an older Host revision does not prove acceptance')
    assert.equal(sync.snapshot().revision, 49)
    const second = await sync.push(true)
    assert.equal(second.hostRevision, 49, 'a no-op sync keeps the acknowledged Host revision in the edit receipt')
    assert.equal(calls[1].revision, 50, 'the next body grows from the adopted number')
    assert.equal(second.revision, 49, 'the panel shows the Host revision, not the proposal')
    assert.equal(sync.snapshot().revision, 49)
  }

  // Exercise the Host's content comparison, including the next real edit.
  {
    const store = createSessionStore({ persist() {}, releaseCommands() {} })
    try {
      const state = makeState()
      const { sync } = makeSync(state, [], store)
      for (const expected of [1, 1, 1, 2]) {
        if (expected === 2) state.workflow.nodes[0].type = 'Changed'
        const result = await sync.push(true)
        assert.equal(store.get('session-1').revision, expected)
        assert.equal(result.revision, expected)
        assert.equal(result.hostRevision, expected)
        assert.equal(sync.snapshot().revision, expected)
      }
    } finally {
      await store.close()
    }
  }

  // A rejected POST is not a successful sync: it reports no sync time or
  // name, and the signature is forgotten so the next tick retries the same
  // graph instead of skipping it as unchanged.
  {
    const state = makeState()
    const { sync, calls } = makeSync(state, [
      new Error('Could not send the workflow to the Host. HTTP 500'),
      { revision: 3, name: null },
    ])
    await assert.rejects(sync.push(true), /HTTP 500/)
    assert.equal(sync.snapshot().at, 0, 'a rejected post claims no sync time')
    assert.equal(sync.snapshot().name, null, 'or a name it never got back')
    assert.equal(sync.snapshot().revision, 0, 'a failed post has no confirmed revision')
    assert.equal((await sync.push(false)).posted, true, 'the forgotten signature makes the next tick retry')
    assert.equal(calls.length, 2)
  }

  // Regression: a tabs-only change had written `lastTabsJson` before `post`
  // failed, so `lastJson` stayed equal and the next `push(false)` skipped the
  // retry forever. Both signatures must be forgotten together.
  {
    const state = makeState()
    const { sync, calls } = makeSync(state, [
      { revision: 1, name: null, accepted: true },
      new Error('Could not send the workflow to the Host. HTTP 500'),
      { revision: 2, name: null, accepted: true },
    ])
    await sync.push(true)
    state.tabs = [
      { name: 'portrait', path: 'workflows/portrait.json', temporary: false, modified: false, active: true },
      { name: 'Unsaved Workflow', path: 'workflows/Unsaved Workflow.json', temporary: true, modified: false, active: false },
    ]
    await assert.rejects(sync.push(false), /HTTP 500/)
    assert.equal(calls.length, 2)
    assert.equal((await sync.push(false)).posted, true, 'the next non-forced push resends tabs after a failed tabs-only post')
    assert.deepEqual(calls[2].tabs.map(tab => tab.name), ['portrait', 'Unsaved Workflow'], 'the Host receives the new tabs on retry')
    assert.deepEqual(calls[2].workflow, calls[0].workflow, 'only tabs changed')
    assert.equal((await sync.push(false)).posted, false, 'and a quiet tick after success stays quiet')
  }

  // Graph-change failures already forgot `lastJson`; keep that regression pinned.
  {
    const state = makeState()
    const { sync, calls } = makeSync(state, [
      { revision: 1, name: null, accepted: true },
      new Error('Could not send the workflow to the Host. HTTP 502'),
      { revision: 2, name: null, accepted: true },
    ])
    await sync.push(true)
    state.workflow = { ...state.workflow, nodes: [{ id: 1, type: 'Test' }, { id: 2, type: 'KSampler' }], links: [] }
    await assert.rejects(sync.push(false), /HTTP 502/)
    assert.equal((await sync.push(false)).posted, true, 'the next non-forced push resends after a failed graph change')
    assert.equal(calls[2].workflow.nodes.length, 2)
  }

  // A Host `stale` refusal is quiet: the panel stays ready and forgets both
  // signatures so the next tick retries instead of showing an error.
  {
    const state = makeState()
    const { sync, calls } = makeSync(state, [
      { revision: 1, name: null, accepted: true },
      { ok: true, accepted: false, reason: 'stale', revision: 9, name: null },
      { ok: true, accepted: true, revision: 10, name: null },
    ])
    await sync.push(true)
    state.tabs = [{ name: 'portrait', path: 'workflows/portrait.json', temporary: false, modified: false, active: true }]
    const refused = await sync.push(false)
    assert.equal(refused.posted, true)
    assert.equal(refused.accepted, false)
    assert.equal(refused.reason, 'stale')
    assert.equal(refused.hostRevision, null)
    assert.equal((await sync.push(false)).posted, true, 'a refused tabs update is retried')
    assert.deepEqual(calls[2].tabs.map(tab => tab.name), ['portrait'])
  }

  // The real Host refuses an out-of-order push as stale. The panel retries
  // with a fresh stamp once its clock moves past the stored one.
  {
    const store = createSessionStore({ persist() {}, releaseCommands() {} })
    try {
      const state = makeState()
      let clock = 1700000000000
      let posts = 0
      const sync = createSync({
        sessionId: 'session-1',
        debounceMs: 0,
        editor: () => ({
          graph: () => ({ serialize: () => state.workflow }),
          serialize: () => state.workflow,
          selection: () => state.selection,
          name: () => state.name,
          tabs: () => state.tabs ?? [],
          clientId: () => state.clientId,
          project: () => ({}),
          toPrompt: () => Promise.resolve(state.prompt),
        }),
        post: async payload => {
          posts += 1
          const saved = store.sync(payload.sessionId, payload)
          assert.ok(saved.ok)
          return {
            accepted: saved.accepted,
            ...(saved.reason ? { reason: saved.reason } : {}),
            revision: saved.state.revision,
            name: saved.state.name,
          }
        },
        now: () => clock,
      })
      const seeded = store.sync('session-1', {
        workflow: state.workflow,
        prompt: state.prompt,
        revision: 1,
        pushedAt: clock * 1000 + 5,
      })
      assert.ok(seeded.ok)
      assert.equal(seeded.accepted, true)
      const refused = await sync.push(true)
      assert.equal(posts, 1)
      assert.equal(refused.posted, true)
      assert.equal(refused.accepted, false)
      assert.equal(refused.reason, 'stale')
      assert.equal(refused.hostRevision, null)
      assert.equal(sync.snapshot().revision, 0, 'a refused push does not move the revision')
      clock += 1
      const retried = await sync.push(false)
      assert.equal(posts, 2)
      assert.equal(retried.posted, true)
      assert.equal(retried.hostRevision, store.get('session-1').revision)
    } finally {
      await store.close()
    }
  }

  // A resolved `null` (unparseable 2xx body in `main.js` `post`) or `{ ok: false }`
  // is not an accepted sync either: it must reject and retry on the next tick.
  {
    const state = makeState()
    state.tabs = [{ name: 'first', path: 'workflows/first.json', temporary: false, modified: false, active: true }]
    const calls = []
    const replies = [
      null,
      { ok: false, error: 'proxy rejected body' },
      { ok: true, accepted: true },
      { ok: true, accepted: true, revision: 3, name: null },
    ]
    const sync = createSync({
      sessionId: 'session-1',
      debounceMs: 0,
      editor: () => ({
        graph: () => ({ serialize: () => state.workflow }),
        serialize: () => state.workflow,
        selection: () => state.selection,
        name: () => state.name,
        tabs: () => state.tabs ?? [],
        clientId: () => state.clientId,
        project: () => ({}),
        toPrompt: () => Promise.resolve(state.prompt),
      }),
      post: async payload => {
        calls.push(payload)
        return replies.shift()
      },
      now: () => 1700000000000,
    })
    await assert.rejects(sync.push(true), /unreadable workflow sync response/)
    assert.equal(sync.snapshot().at, 0, 'an unreadable response claims no sync time')
    state.tabs = [{ name: 'second', path: 'workflows/second.json', temporary: false, modified: false, active: true }]
    await assert.rejects(sync.push(false), /proxy rejected body/)
    await assert.rejects(sync.push(false), /unreadable workflow sync response/)
    assert.equal(sync.snapshot().revision, 0)
    assert.equal((await sync.push(false)).posted, true, 'a non-accepted resolved body is retried on push(false)')
    assert.deepEqual(calls[3].tabs.map(tab => tab.name), ['second'])
    assert.equal(sync.snapshot().at > 0, true)
  }

  // `reset()` (session switch / iframe reload) invalidates in-flight work from
  // the old loop state: a failure landing after reset must not reject the new
  // epoch's callers, and must not clear signatures written after reset.
  {
    /** @type {((error: Error) => void) | undefined} */
    let failOld
    const state = makeState()
    let posts = 0
    const sync = createSync({
      debounceMs: 0,
      sessionId: 'session-1',
      editor: () => ({
        graph: () => ({ serialize: () => state.workflow }),
        serialize: () => state.workflow,
        selection: () => state.selection,
        name: () => state.name,
        tabs: () => state.tabs ?? [],
        clientId: () => state.clientId,
        project: () => ({}),
        toPrompt: () => Promise.resolve(state.prompt),
      }),
      post: async payload => {
        posts += 1
        if (posts === 1) return new Promise((resolve, reject) => { failOld = reject })
        return { accepted: true, revision: payload.revision, name: null }
      },
      now: () => 3,
    })
    const oldPush = sync.push(true)
    await new Promise(resolve => setImmediate(resolve))
    sync.reset()
    const fresh = sync.push(true)
    await new Promise(resolve => setImmediate(resolve))
    failOld?.(new Error('late network failure from previous session'))
    assert.deepEqual(await oldPush, { posted: false, ...sync.snapshot(), hostRevision: null }, 'an old-epoch failure after reset reports a quiet skip, not an error or in-flight view')
    assert.equal((await fresh).posted, true, 'the post-reset push still completes on its own')
  }

  // A Host name whose workflow file is not in userdata yet is retried with
  // backoff instead of being dropped forever after one `adoptName`, and the
  // pending name stops being offered as soon as the editor carries it.
  {
    const state = makeState()
    let clock = 1_700_000_000_000
    const responses = []
    const calls = []
    const sync = createSync({
      sessionId: 'session-1',
      debounceMs: 0,
      editor: () => ({
        graph: () => ({ serialize: () => state.workflow }),
        serialize: () => state.workflow,
        selection: () => state.selection,
        name: () => state.name,
        tabs: () => state.tabs ?? [],
        clientId: () => state.clientId,
        project: () => ({ nodes: [], linkCount: 0, selection: state.selection }),
        toPrompt: () => Promise.resolve(state.prompt),
        activeTabId: () => state.activeTabId ?? null,
      }),
      post: async payload => {
        calls.push(payload)
        const next = responses.shift()
        return next ?? { accepted: true, revision: payload.revision, name: state.name }
      },
      now: () => clock,
    })
    responses.push({ accepted: true, revision: 1, name: 'portrait' })
    const first = await sync.push(true)
    assert.equal(first.adoptName, 'portrait')

    // Inside the first 2s backoff window a quiet tick does not post.
    clock += 1200
    assert.equal((await sync.push(false)).posted, false, 'adopt retry waits for its backoff window')

    // After the backoff the unchanged graph posts again and offers the name.
    clock += 1300
    responses.push({ accepted: true, revision: 2, name: 'portrait' })
    const retried = await sync.push(false)
    assert.equal(retried.posted, true)
    assert.equal(retried.adoptName, 'portrait', 'the unbound Host name is offered again after the backoff')

    // Binding the name via `adopt()` clears the pending retry without
    // treating the panel's own label write as a user rename.
    sync.adopt('portrait')
    state.name = 'portrait'
    clock += 30_000
    assert.equal((await sync.push(false)).posted, false, 'an adopted name leaves no pending retry')
    assert.equal(calls.length, 2)
  }

  // Source guard: stripping `extra.ds` must not mutate the live editor
  // workflow, the posted payload must stay detached from later edits, and a
  // minimal/unknown frontend without optional methods or throwing projections
  // must still sync its raw workflow.
  {
    const state = {
      workflow: { nodes: [{ id: 1, type: 'Test' }], links: [], extra: { ds: { scale: 2 }, marker: 'keep' } },
      selection: [],
      name: 'portrait',
      tabs: [],
      clientId: 'c1',
      prompt: { output: { 1: { class_type: 'Test' } } },
    }
    const bodies = []
    const sync = createSyncSource({
      sessionId: 'session-1',
      debounceMs: 0,
      now: () => 1_700_000_000_000,
      editor: () => ({
        graph: () => ({ serialize: () => state.workflow }),
        serialize: () => state.workflow,
        selection: () => state.selection,
        name: () => state.name,
        tabs: () => state.tabs,
        clientId: () => state.clientId,
        project: () => { throw new Error('projection unavailable') },
        toPrompt: () => Promise.reject(new Error('prompt unavailable')),
        // activeTabId is intentionally absent, as on an older frontend.
      }),
      post: async payload => {
        bodies.push(payload)
        // A live edit while the POST is in flight must not alter the snapshot
        // that was captured for this request.
        state.workflow.nodes[0].type = 'Later'
        return { accepted: true, revision: payload.revision, name: state.name }
      },
    })
    const result = await sync.push(true)
    assert.equal(result.posted, true)
    assert.equal(bodies[0].workflow.extra.marker, 'keep')
    assert.equal('ds' in bodies[0].workflow.extra, false, 'camera metadata is not posted')
    assert.equal(bodies[0].prompt, null, 'a throwing toPrompt still syncs the workflow')
    assert.equal(bodies[0].semantic, null, 'a throwing project still syncs the workflow')
    assert.equal(bodies[0].workflow.nodes[0].type, 'Test', 'the posted workflow is a detached snapshot')
    assert.deepEqual(state.workflow.extra.ds, { scale: 2 }, 'normalization never deletes the live camera stamp')
  }

  // Source guard for the view-only contract: a held canvas is not serialized,
  // and a Host not_editor refusal is retried only after editing is confirmed.
  {
    let reads = 0
    let allowed = true
    let posts = 0
    const sync = createSyncSource({
      sessionId: 'session-1',
      debounceMs: 0,
      allow: () => allowed,
      now: () => 10,
      editor: () => ({
        graph: () => ({ serialize: () => ({ nodes: [], links: [] }) }),
        serialize: () => { reads += 1; return { nodes: [], links: [] } },
        selection: () => [],
        name: () => null,
        tabs: () => [],
        clientId: () => 'c1',
        project: () => ({ nodes: [], linkCount: 0, selection: [] }),
        toPrompt: () => Promise.resolve({ output: {} }),
      }),
      post: async payload => {
        posts += 1
        return { accepted: true, revision: payload.revision, name: null }
      },
    })
    allowed = false
    const held = await sync.push(false)
    assert.equal(held.held, true)
    assert.equal(reads, 0, 'a held canvas is not read or serialized')
    assert.equal(posts, 0)
    assert.equal((await sync.push(true)).held, true, 'forcing while held still posts nothing')
    allowed = true
    assert.equal((await sync.push(true)).posted, true)
    assert.ok(reads > 0)
    assert.equal(posts, 1)
  }
}
