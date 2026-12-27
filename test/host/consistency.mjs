/**
 * Sync edit rights, submit serialization, revision rechecks, dependency checks
 * and recovery seed arithmetic.
 */
import assert from 'node:assert/strict'
import { apply } from '../../index.js'
import {
  UPSTREAM_PORT, addAgent, createHost, createStorage, delay, execOf, host, mock, parse, storage,
} from './fixtures.mjs'

export async function runConsistency() {
  // A restarted Host can name the latest owned run without the panel, and a
  // dependency check reports a missing class and a model that is not installed.
  {
    // ComfyUI keeps history only while its own process runs; the restart test
    // restores that entry for the new Host to read.
    mock.history['p-host-error'] = {
      status: { status_str: 'error', messages: [['execution_error', { node_id: '4:7', exception_message: 'Incompatible image shape' }]] },
      outputs: {},
    }
    const restarted = createHost(storage)
    apply(restarted, { upstream: `http://127.0.0.1:${UPSTREAM_PORT}`, prefix: '/comfyui' })
    const restored = await (await restarted.fetches.get('/api/comfyui/state').fetch(new Request(
      'http://127.0.0.1/api/comfyui/state?sessionId=s-host-run',
    ))).json()
    assert.equal(restored.runs[0]?.promptId, 'p-host-error')
    assert.equal(restored.run.promptId, 'p-host-error')
    assert.equal(restored.run.status, 'error')
    assert.equal(restored.run.node, '4:7')
    assert.equal(restored.run.observation, 'confirmed')
    restarted.dispose()
    delete mock.history['p-host-error']

    const dependencySession = 's-dependencies'
    const dependencyWorkflow = {
      nodes: [
        { id: 1, type: 'CheckpointLoaderSimple', inputs: [], widgets_values: ['missing.safetensors'] },
        { id: 2, type: 'NotInstalled', inputs: [] },
        { id: 3, type: 'Note', inputs: [] },
      ],
      links: [],
    }
    assert.equal((await host.fetches.get('/api/comfyui/state').fetch(new Request('http://127.0.0.1/api/comfyui/state', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: dependencySession, revision: 1, workflow: dependencyWorkflow }),
    }))).status, 200)
    const dependencyScope = addAgent(host, dependencySession)
    const dependencies = parse(await dependencyScope.tools.get('comfyui_workflow_check').execute({}, execOf(dependencySession)))
    assert.equal(dependencies.status, 'missing')
    assert.deepEqual(dependencies.missingNodes, [{ nodeId: '2', type: 'NotInstalled' }])
    assert.equal(dependencies.missingModels[0].input, 'ckpt_name')
    assert.equal(dependencies.missingModels[0].value, 'missing.safetensors')
    assert.equal(dependencies.missingNodes.some(node => node.type === 'Note'), false)
  }

  // ── Diagnostics: upstream down ────────────────────────────────────────────

  // The first-use failure this report exists for: the upstream row names it and
  // carries the next step, while an unknown frontend stays a warning, not an
  // error.
  // --- Sync edit rights, submit serialization, revision recheck, recovery seed ---
  {
    const sessionId = 's-consistency'
    const scope = addAgent(host, sessionId)
    const incrementWorkflow = {
      nodes: [
        { id: 8, type: 'RandomNoise', widgets_values: [100, 'increment'] },
        { id: 6, type: 'CLIPTextEncode', widgets_values: ['a cat'] },
      ],
      links: [],
    }
    const incrementPrompt = {
      8: { class_type: 'RandomNoise', inputs: { noise_seed: 100 } },
      6: { class_type: 'CLIPTextEncode', inputs: { text: 'a cat' } },
    }

    // Establish mirror before any holder exists (single-window startup).
    assert.equal((await host.fetches.get('/api/comfyui/state').fetch(new Request(
      'http://127.0.0.1/api/comfyui/state',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          revision: 1,
          workflow: incrementWorkflow,
          prompt: incrementPrompt,
          clientId: 'consistency-client',
          connectionId: 'panel-a',
          pushedAt: 1000,
        }),
      },
    ))).status, 200)

    // Panel A takes edit rights by polling.
    const pollA = host.fetches.get('/api/comfyui/commands/poll').fetch(new Request(
      'http://127.0.0.1/api/comfyui/commands/poll',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId, connectionId: 'panel-a', timeoutMs: 1000 }),
      },
    ))
    const pollABody = await (await pollA).json()
    assert.equal(pollABody.editing, true)

    // Holder can still sync.
    const holderSync = await (await host.fetches.get('/api/comfyui/state').fetch(new Request(
      'http://127.0.0.1/api/comfyui/state',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          workflow: {
            nodes: [
              { id: 8, type: 'RandomNoise', widgets_values: [100, 'increment'] },
              { id: 6, type: 'CLIPTextEncode', widgets_values: ['holder graph'] },
            ],
            links: [],
          },
          prompt: {
            8: { class_type: 'RandomNoise', inputs: { noise_seed: 100 } },
            6: { class_type: 'CLIPTextEncode', inputs: { text: 'holder graph' } },
          },
          connectionId: 'panel-a',
          pushedAt: 2000,
        }),
      },
    ))).json()
    assert.equal(holderSync.accepted, true)
    assert.equal(holderSync.revision, 2)

    // Panel B opens and takes edit rights (new connection).
    const pollB = host.fetches.get('/api/comfyui/commands/poll').fetch(new Request(
      'http://127.0.0.1/api/comfyui/commands/poll',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId, connectionId: 'panel-b', timeoutMs: 1000 }),
      },
    ))
    const pollBBody = await (await pollB).json()
    assert.equal(pollBBody.editing, true)

    // Panel B syncs its graph.
    const bSync = await (await host.fetches.get('/api/comfyui/state').fetch(new Request(
      'http://127.0.0.1/api/comfyui/state',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          workflow: {
            nodes: [
              { id: 8, type: 'RandomNoise', widgets_values: [100, 'increment'] },
              { id: 6, type: 'CLIPTextEncode', widgets_values: ['editor B'] },
            ],
            links: [],
          },
          prompt: {
            8: { class_type: 'RandomNoise', inputs: { noise_seed: 100 } },
            6: { class_type: 'CLIPTextEncode', inputs: { text: 'editor B' } },
          },
          connectionId: 'panel-b',
          pushedAt: 3000,
        }),
      },
    ))).json()
    assert.equal(bSync.accepted, true)

    // A later snapshot from panel A (no longer the holder) must not replace B's mirror.
    const staleA = await (await host.fetches.get('/api/comfyui/state').fetch(new Request(
      'http://127.0.0.1/api/comfyui/state',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          workflow: {
            nodes: [
              { id: 8, type: 'RandomNoise', widgets_values: [100, 'increment'] },
              { id: 6, type: 'CLIPTextEncode', widgets_values: ['stale A overwrite'] },
            ],
            links: [],
          },
          prompt: {
            8: { class_type: 'RandomNoise', inputs: { noise_seed: 100 } },
            6: { class_type: 'CLIPTextEncode', inputs: { text: 'stale A overwrite' } },
          },
          connectionId: 'panel-a',
          pushedAt: 4000,
        }),
      },
    ))).json()
    assert.equal(staleA.accepted, false)
    assert.equal(staleA.reason, 'not_editor')
    const mirror = await (await host.fetches.get('/api/comfyui/state').fetch(new Request(
      `http://127.0.0.1/api/comfyui/state?sessionId=${sessionId}`,
    ))).json()
    assert.equal(mirror.revision, bSync.revision)

    // Two concurrent increment runs get consecutive seeds, not the same seed.
    mock.promptId = 'p-inc-1'
    const beforeInc = mock.queuedBodies.length
    const run1P = scope.tools.get('comfyui_run').execute({}, execOf(sessionId)).then(result => {
      mock.promptId = 'p-inc-2'
      return parse(result)
    })
    const run2P = scope.tools.get('comfyui_run').execute({}, execOf(sessionId)).then(parse)
    const [run1, run2] = await Promise.all([run1P, run2P])
    assert.equal(run1.prompt_id, 'p-inc-1')
    assert.equal(run2.prompt_id, 'p-inc-2')
    const incSeeds = [run1.seeds['8'].value, run2.seeds['8'].value].sort((a, b) => a - b)
    assert.deepEqual(incSeeds, [101, 102])
    assert.equal(mock.queuedBodies.length, beforeInc + 2)
    assert.equal(mock.queuedBodies.at(-2).prompt['8'].inputs.noise_seed, 101)
    assert.equal(mock.queuedBodies.at(-1).prompt['8'].inputs.noise_seed, 102)

    mock.promptId = 'p-inc-3'
    const originalQueued = mock.queuedBodies.length
    const concurrent = await Promise.all([
      scope.tools.get('comfyui_run').execute({}, execOf(sessionId)).then(result => {
        mock.promptId = 'p-inc-4'
        return parse(result)
      }),
      scope.tools.get('comfyui_run').execute({}, execOf(sessionId)).then(parse),
    ])
    const seeds = concurrent.map(r => r.seeds['8'].value).sort((a, b) => a - b)
    assert.deepEqual(seeds, [103, 104])
    assert.equal(mock.queuedBodies.length, originalQueued + 2)

    // expectedRevision + overrides: revision change during slow object_info → WORKFLOW_CHANGED
    const revBefore = (await (await host.fetches.get('/api/comfyui/state').fetch(new Request(
      `http://127.0.0.1/api/comfyui/state?sessionId=${sessionId}`,
    ))).json()).revision
    host.__comfyuiObjectInfoCache.testHoldMs = 80
    const beforeRaceQueue = mock.queuedBodies.length
    const raceRun = scope.tools.get('comfyui_run').execute({
      expectedRevision: revBefore,
      overrides: { 6: { text: 'should not queue' } },
    }, execOf(sessionId))
    await delay(20)
    assert.equal((await host.fetches.get('/api/comfyui/state').fetch(new Request(
      'http://127.0.0.1/api/comfyui/state',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          workflow: {
            nodes: [
              { id: 8, type: 'RandomNoise', widgets_values: [100, 'increment'] },
              { id: 6, type: 'CLIPTextEncode', widgets_values: ['changed during object_info'] },
            ],
            links: [],
          },
          prompt: {
            8: { class_type: 'RandomNoise', inputs: { noise_seed: 100 } },
            6: { class_type: 'CLIPTextEncode', inputs: { text: 'changed during object_info' } },
          },
          connectionId: 'panel-b',
          pushedAt: Date.now(),
        }),
      },
    ))).status, 200)
    const raced = parse(await raceRun)
    assert.equal(raced.ok, false)
    assert.equal(raced.code, 'WORKFLOW_CHANGED')
    assert.equal(mock.queuedBodies.length, beforeRaceQueue, 'revision mismatch must not POST /prompt')

    // Recovery advances increment seed; delayed older recovery does not roll back.
    const seedSession = 's-seed-recover'
    const seedScope = addAgent(host, seedSession)
    assert.equal((await host.fetches.get('/api/comfyui/state').fetch(new Request(
      'http://127.0.0.1/api/comfyui/state',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          sessionId: seedSession,
          revision: 1,
          workflow: incrementWorkflow,
          prompt: incrementPrompt,
          clientId: 'seed-recover-client',
        }),
      },
    ))).status, 200)

    mock.promptId = 'p-seed-lost'
    mock.dropPromptResponse = true
    const lostSeed = parse(await seedScope.tools.get('comfyui_run').execute({}, execOf(seedSession)))
    assert.equal(lostSeed.status, 'submission_unknown')
    const lostSubId = lostSeed.submissionId

    // A later successful run advances the cursor first.
    mock.dropPromptResponse = false
    mock.promptId = 'p-seed-later'
    const later = parse(await seedScope.tools.get('comfyui_run').execute({}, execOf(seedSession)))
    assert.equal(later.prompt_id, 'p-seed-later')
    // Without recovery of the lost run, this is the first committed cursor (101).
    // The lost run computed 101 but did not commit; the later run also read 100→101.
    // After our fix: lost run stores seedSeq=1 with cursor 101; later run gets seedSeq=2
    // and commits 101 (or 102 if recovery already happened).
    // Sequence: lost computes 101 (seq1, not committed); later computes — if lost not
    // recovered, cursor still empty so later also gets 101 (seq2) and commits 101.
    // Then recover lost with seq1 < 2 → must not roll back.
    // Then next run should be 102.
    assert.equal(later.seeds['8'].value, 101)

    mock.queue.queue_pending = [[1, 'p-seed-lost', {}, {
      dsh_session_id: seedSession,
      dsh_submission_id: lostSubId,
    }, []]]
    const recoveredOld = parse(await seedScope.tools.get('comfyui_progress').execute({ submissionId: lostSubId }, execOf(seedSession)))
    assert.equal(recoveredOld.status, 'recovered')
    assert.equal(recoveredOld.prompt_id, 'p-seed-lost')

    mock.promptId = 'p-seed-next'
    const afterRecover = parse(await seedScope.tools.get('comfyui_run').execute({}, execOf(seedSession)))
    assert.equal(afterRecover.seeds['8'].value, 102, 'delayed recovery of older submission must not roll the cursor back')

    // Immediate recovery advances the cursor.
    mock.promptId = 'p-seed-immed'
    mock.dropPromptResponse = true
    mock.queueDroppedPrompt = true
    const immed = parse(await seedScope.tools.get('comfyui_run').execute({}, execOf(seedSession)))
    assert.equal(immed.status, 'recovered')
    assert.equal(immed.prompt_id, 'p-seed-immed')
    assert.equal(immed.seeds['8'].value, 103)
    mock.dropPromptResponse = false
    mock.queueDroppedPrompt = false
    mock.promptId = 'p-seed-after-immed'
    mock.queue.queue_pending = []
    const afterImmed = parse(await seedScope.tools.get('comfyui_run').execute({}, execOf(seedSession)))
    assert.equal(afterImmed.seeds['8'].value, 104, 'immediate recovery must advance the increment cursor')

    // Concurrent progress lookups share one recovery (same promptId, one claim).
    const raceSession = 's-single-flight'
    const raceScope = addAgent(host, raceSession)
    assert.equal((await host.fetches.get('/api/comfyui/state').fetch(new Request(
      'http://127.0.0.1/api/comfyui/state',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          sessionId: raceSession,
          revision: 1,
          workflow: { nodes: [{ id: 1, type: 'EmptyImage' }], links: [] },
          prompt: { 1: { class_type: 'EmptyImage', inputs: { width: 8, height: 8, batch_size: 1, color: 0 } } },
          clientId: 'flight-client',
        }),
      },
    ))).status, 200)
    mock.promptId = 'p-flight'
    mock.dropPromptResponse = true
    const flightUnknown = parse(await raceScope.tools.get('comfyui_run').execute({}, execOf(raceSession)))
    assert.equal(flightUnknown.status, 'submission_unknown')
    mock.dropPromptResponse = false
    mock.queue.queue_pending = [[1, 'p-flight', {}, {
      dsh_session_id: raceSession,
      dsh_submission_id: flightUnknown.submissionId,
    }, []]]
    const [a, b] = await Promise.all([
      raceScope.tools.get('comfyui_progress').execute({ submissionId: flightUnknown.submissionId }, execOf(raceSession)).then(parse),
      raceScope.tools.get('comfyui_progress').execute({ submissionId: flightUnknown.submissionId }, execOf(raceSession)).then(parse),
    ])
    assert.equal(a.status, 'recovered')
    assert.equal(b.status, 'recovered')
    assert.equal(a.prompt_id, 'p-flight')
    assert.equal(b.prompt_id, 'p-flight')
    assert.equal(mock.queuedBodies.filter(body => body?.extra_data?.dsh_submission_id === flightUnknown.submissionId).length, 1, 'must not resubmit')

    mock.queue.queue_pending = []
    mock.queue.queue_running = []
    mock.promptId = 'p1'
    mock.dropPromptResponse = false
    if (host.__comfyuiObjectInfoCache) host.__comfyuiObjectInfoCache.testHoldMs = 0
  }

  // Two windows poll before the first snapshot. A late sync from the losing
  // window cannot establish a mirror. New conversation keeps the editor socket.
  {
    const isolated = createHost(createStorage())
    let counter = 0
    isolated.services.set('sessionController', {
      async create() {
        const sessionId = 'desk-switch-' + ++counter
        addAgent(isolated, sessionId)
        return { sessionId }
      },
      async resolveAgent(id) { return { agent: isolated.agents.get(id) } },
    })
    apply(isolated, { upstream: 'http://127.0.0.1:' + UPSTREAM_PORT })
    const controller = new AbortController()
    const request = async (path, body = undefined) => {
      const route = isolated.fetches.get('/api/comfyui/' + path.split('?')[0])
      const response = await route.fetch(new Request('http://host/api/comfyui/' + path, body && {
        method: 'POST', body: JSON.stringify(body), signal: controller.signal,
      }))
      assert.equal(response.status, 200)
      return response.json()
    }
    const socket = '12345678abcdef00'
    const sync = (sessionId, connectionId = 'B') => request('state', {
      sessionId, connectionId, clientId: socket, workflow: { nodes: [], links: [] },
    })
    const event = (sessionId, promptId) => request('events', { sessionId, event: { kind: 'execution_start', promptId } })
    const previous = mock.queue.queue_running
    try {
      const { sessionId: first } = await request('desk')
      const poll = connectionId => request('commands/poll', { sessionId: first, connectionId, timeoutMs: 1000 })
      const a = poll('A')
      const b = poll('B')
      assert.equal((await a).editing, false)
      const refused = await sync(first, 'A')
      assert.equal(refused.accepted, false)
      assert.equal(refused.reason, 'not_editor')
      assert.equal(refused.revision, 0, 'view-only panels still need a readable receipt')
      assert.equal((await request('state?sessionId=' + first)).found, false)
      assert.equal((await sync(first)).accepted, true)
      assert.equal((await b).editing, true)
      mock.queue.queue_running = [[1, 'original', {}, { client_id: socket }, []]]
      assert.equal((await event(first, 'original')).owned, true)
      const { sessionId: second } = await request('desk', { action: 'new' })
      assert.notEqual(first, second)
      assert.equal((await sync(second)).accepted, true)
      await sync(first) // An old request completing after the switch.
      assert.equal((await event(second, 'original')).owned, false)
      mock.queue.queue_running = [[2, 'old-unclaimed', {}, { client_id: socket, create_time: 1 }, []]]
      assert.equal((await event(second, 'old-unclaimed')).owned, false)
      mock.queue.queue_running = [[3, 'new-manual', {}, { client_id: socket, create_time: Date.now() }, []]]
      assert.equal((await event(first, 'new-manual')).owned, false)
      assert.equal((await event(second, 'new-manual')).owned, true)
      const snapshot = await request('state?sessionId=' + second)
      assert.deepEqual(snapshot.runs.map(run => run.promptId), ['new-manual'])
    } finally {
      mock.queue.queue_running = previous
      controller.abort()
      isolated.dispose()
    }
  }

  // An unknown session must not be able to allocate progress or queue state.
  {
    const unknown = 's-never-synced'
    const events = await host.fetches.get('/api/comfyui/events').fetch(new Request(
      'http://127.0.0.1/api/comfyui/events',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId: unknown, event: { kind: 'status' } }),
      },
    ))
    assert.equal(events.status, 400)
    assert.deepEqual(await events.json(), { ok: false, error: 'unknown session' })
    const poll = await host.fetches.get('/api/comfyui/commands/poll').fetch(new Request(
      'http://127.0.0.1/api/comfyui/commands/poll',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId: unknown, connectionId: 'panel-unknown', timeoutMs: 1000 }),
      },
    ))
    assert.equal(poll.status, 400)
    assert.deepEqual(await poll.json(), { ok: false, error: 'unknown session' })
    const state = await (await host.fetches.get('/api/comfyui/state').fetch(new Request(
      `http://127.0.0.1/api/comfyui/state?sessionId=${unknown}`,
    ))).json()
    assert.equal(state.run, null, 'no progress bucket is created for the rejected session')
  }
}
