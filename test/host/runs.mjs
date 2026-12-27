/**
 * Queuing runs: canvas values, temporary overrides and lost-response recovery.
 */
import assert from 'node:assert/strict'
import { apply } from '../../index.js'
import { UPSTREAM_PORT, addAgent, createHost, createStorage, delay, execOf, host, mock, parse, storage } from './fixtures.mjs'
import { exec, s1 } from './graph-sync.mjs'

export let run

export async function runRuns() {
  run = parse(await s1.tools.get('comfyui_run').execute({}, exec))
  assert.equal(run.prompt_id, 'p1')
  // Execution events only reach the client that queued the prompt, so a run the
  // model starts has to use the panel's socket or it is invisible in the UI.
  assert.equal(mock.queuedBodies.at(-1)?.client_id, '0f3c2b1a9d8e7f60')

  // SaveImage writes every extra_pnginfo key into a PNG text chunk, so the run
  // carries the UI workflow (not the API prompt) and the output PNG restores the
  // graph when dragged back into ComfyUI.
  const runBody = mock.queuedBodies.at(-1)
  assert.ok(Array.isArray(runBody?.extra_data?.extra_pnginfo?.workflow?.nodes), 'the run carries the UI workflow')
  assert.ok(runBody.extra_data.extra_pnginfo.workflow.nodes.length > 0)
  assert.equal(runBody.extra_data.dsh_session_id, 's1')
  assert.equal(typeof runBody.extra_data.dsh_submission_id, 'string')
  assert.ok(runBody.extra_data.dsh_submission_id.length > 0, 'each queued prompt carries a Host submission id')
  assert.equal('prompt' in runBody.extra_data.extra_pnginfo, false, 'the API prompt stays out of the PNG metadata')
  assert.equal(storage.state.run_owners.get(run.prompt_id)?.sessionId, 's1', 'an accepted run is owned by the session that queued it')

  // --- PR7: temporary overrides and expectedRevision on comfyui_run ---
  {
    const sessionId = 's-overrides'
    const scope = addAgent(host, sessionId)
    const overrideWorkflow = {
      nodes: [
        { id: 12, type: 'KSampler', widgets_values: [1, 'fixed', 20, 7] },
        { id: 6, type: 'CLIPTextEncode', widgets_values: ['a cat'] },
      ],
      links: [],
    }
    const overridePrompt = {
      12: { class_type: 'KSampler', inputs: { seed: 1, steps: 20, cfg: 7 } },
      6: { class_type: 'CLIPTextEncode', inputs: { text: 'a cat' } },
    }
    assert.equal((await host.fetches.get('/api/comfyui/state').fetch(new Request(
      'http://127.0.0.1/api/comfyui/state',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          revision: 1,
          workflow: overrideWorkflow,
          prompt: overridePrompt,
          clientId: 'override-client',
        }),
      },
    ))).status, 200)
    const graph = parse(await scope.tools.get('comfyui_graph_read').execute({ full: true }, execOf(sessionId)))
    const beforeQueue = mock.queuedBodies.length

    const stale = parse(await scope.tools.get('comfyui_run').execute({
      expectedRevision: graph.revision - 1,
    }, execOf(sessionId)))
    assert.equal(stale.ok, false)
    assert.equal(stale.code, 'WORKFLOW_CHANGED')
    assert.equal(stale.retryable, false)
    assert.equal(mock.queuedBodies.length, beforeQueue, 'a revision mismatch must not POST /prompt')

    const invalid = parse(await scope.tools.get('comfyui_run').execute({
      overrides: { '999': { steps: 1 } },
    }, execOf(sessionId)))
    assert.equal(invalid.ok, false)
    assert.equal(invalid.code, 'INVALID_OVERRIDES')
    assert.equal(mock.queuedBodies.length, beforeQueue)

    const badSchema = parse(await scope.tools.get('comfyui_run').execute({
      overrides: { 12: { steps: 'abc', cfg: -100, seed: 1.5, sampler_name: 'not_a_sampler' } },
    }, execOf(sessionId)))
    assert.equal(badSchema.ok, false)
    assert.equal(badSchema.code, 'INVALID_OVERRIDES')
    assert.ok(badSchema.errors.some(item => item.field === 'steps'))
    assert.ok(badSchema.errors.some(item => item.field === 'cfg'))
    assert.ok(badSchema.errors.some(item => item.field === 'seed'))
    assert.ok(badSchema.errors.some(item => item.field === 'sampler_name'))
    assert.equal(mock.queuedBodies.length, beforeQueue, 'schema-invalid overrides must not POST /prompt')

    mock.promptId = 'p-override'
    const overridden = parse(await scope.tools.get('comfyui_run').execute({
      expectedRevision: graph.revision,
      overrides: {
        12: { steps: 25, cfg: 5.5 },
        6: { text: 'A mountain landscape at sunrise' },
      },
    }, execOf(sessionId)))
    assert.equal(overridden.prompt_id, 'p-override')
    assert.ok(Array.isArray(overridden.overrides) && overridden.overrides.length === 3)
    assert.match(overridden.overrideNote ?? '', /PNG/)
    const queued = mock.queuedBodies.at(-1)
    assert.equal(queued.prompt['12'].inputs.steps, 25)
    assert.equal(queued.prompt['12'].inputs.cfg, 5.5)
    assert.equal(queued.prompt['6'].inputs.text, 'A mountain landscape at sunrise')
    assert.deepEqual(queued.extra_data.dsh_overrides?.map(item => `${item.nodeId}.${item.field}`).sort(), ['12.cfg', '12.steps', '6.text'])
    assert.equal(typeof queued.extra_data.dsh_submission_id, 'string')
    assert.ok(queued.extra_data.dsh_submission_id.length > 0)
    assert.ok(Array.isArray(queued.extra_data.extra_pnginfo.workflow.nodes), 'PNG still carries the canvas workflow')
    assert.equal('dsh_overrides' in (queued.extra_data.extra_pnginfo ?? {}), false, 'overrides stay out of PNG chunks')

    const stateAfter = await (await host.fetches.get('/api/comfyui/state').fetch(new Request(
      `http://127.0.0.1/api/comfyui/state?sessionId=${sessionId}&promptId=${overridden.prompt_id}`,
    ))).json()
    assert.ok(Array.isArray(stateAfter.run?.overrides) && stateAfter.run.overrides.length === 3)

    // Omitting overrides keeps the previous behaviour: canvas values go through.
    mock.promptId = 'p-override-plain'
    const plain = parse(await scope.tools.get('comfyui_run').execute({}, execOf(sessionId)))
    assert.equal(plain.prompt_id, 'p-override-plain')
    assert.equal(plain.overrides, undefined)
    assert.equal(mock.queuedBodies.at(-1).prompt['12'].inputs.steps, 20)
    mock.promptId = 'p1'
  }


  // --- submission_unknown recovery via comfyui_progress(submissionId) ---
  {
    const sessionId = 's-sub-resolve'
    const scope = addAgent(host, sessionId)
    assert.equal((await host.fetches.get('/api/comfyui/state').fetch(new Request(
      'http://127.0.0.1/api/comfyui/state',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          revision: 1,
          workflow: { nodes: [{ id: 1, type: 'EmptyImage' }], links: [] },
          prompt: { 1: { class_type: 'EmptyImage', inputs: { width: 8, height: 8, batch_size: 1, color: 0 } } },
          clientId: 'sub-resolve-client',
        }),
      },
    ))).status, 200)

    mock.promptId = 'p-lost-then-found'
    mock.dropPromptResponse = true
    const beforeQueue = mock.queuedBodies.length
    const unknown = parse(await scope.tools.get('comfyui_run').execute({}, execOf(sessionId)))
    assert.equal(unknown.status, 'submission_unknown')
    assert.equal(unknown.retryable, false)
    assert.equal(typeof unknown.submissionId, 'string')
    assert.match(unknown.action ?? '', /submissionId/)
    assert.equal(mock.queuedBodies.length, beforeQueue + 1)
    const lostBody = mock.queuedBodies.at(-1)
    assert.equal(lostBody.extra_data.dsh_submission_id, unknown.submissionId)

    mock.queue.queue_pending = []
    mock.queue.queue_running = []
    const still = parse(await scope.tools.get('comfyui_progress').execute({ submissionId: unknown.submissionId }, execOf(sessionId)))
    assert.equal(still.status, 'submission_unknown')
    assert.equal(still.submissionId, unknown.submissionId)

    mock.queue.queue_pending = [[1, 'p-lost-then-found', {}, {
      dsh_session_id: sessionId,
      dsh_submission_id: unknown.submissionId,
      create_time: Date.now(),
    }, []]]
    const recovered = parse(await scope.tools.get('comfyui_progress').execute({ submissionId: unknown.submissionId }, execOf(sessionId)))
    assert.equal(recovered.status, 'recovered')
    assert.equal(recovered.prompt_id, 'p-lost-then-found')
    assert.equal(recovered.recovered, true)
    assert.equal(recovered.submissionId, unknown.submissionId)
    assert.equal(storage.state.run_owners.get('p-lost-then-found')?.sessionId, sessionId)

    // Same submissionId within TTL returns recovered again without re-claiming.
    mock.queue.queue_pending = []
    const again = parse(await scope.tools.get('comfyui_progress').execute({ submissionId: unknown.submissionId }, execOf(sessionId)))
    assert.equal(again.status, 'recovered')
    assert.equal(again.prompt_id, 'p-lost-then-found')
    assert.equal(again.submissionId, unknown.submissionId)

    mock.promptId = 'p-cross-lost'
    mock.dropPromptResponse = true
    const unknown2 = parse(await scope.tools.get('comfyui_run').execute({}, execOf(sessionId)))
    assert.equal(unknown2.status, 'submission_unknown')
    const other = addAgent(host, 's-sub-other')
    assert.equal((await host.fetches.get('/api/comfyui/state').fetch(new Request(
      'http://127.0.0.1/api/comfyui/state',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          sessionId: 's-sub-other',
          revision: 1,
          workflow: { nodes: [], links: [] },
          prompt: { 1: { class_type: 'EmptyImage', inputs: { width: 8, height: 8, batch_size: 1, color: 0 } } },
        }),
      },
    ))).status, 200)
    // Syncing registers tools for the new agent.
    host.emit('agent/created', { agent: host.agents.get('s-sub-other') })
    const leaked = parse(await other.tools.get('comfyui_progress').execute({ submissionId: unknown2.submissionId }, execOf('s-sub-other')))
    assert.equal(leaked.status, 'expired')
    assert.equal(leaked.sessionId, 's-sub-other')
    assert.equal('prompt_id' in leaked, false, 'foreign session must not learn the prompt id')

    mock.queue.queue_pending = [[2, 'p-cross-lost', {}, {
      dsh_session_id: sessionId,
      dsh_submission_id: unknown2.submissionId,
    }, []]]
    const ownerRecovered = parse(await scope.tools.get('comfyui_progress').execute({ submissionId: unknown2.submissionId }, execOf(sessionId)))
    assert.equal(ownerRecovered.status, 'recovered')
    assert.equal(ownerRecovered.prompt_id, 'p-cross-lost')

    // Successful runs must not push an unresolved intent out of the pending map.
    mock.promptId = 'p-keep-unknown'
    mock.dropPromptResponse = true
    const unknownKeep = parse(await scope.tools.get('comfyui_run').execute({}, execOf(sessionId)))
    assert.equal(unknownKeep.status, 'submission_unknown')
    mock.dropPromptResponse = false
    for (let i = 0; i < 8; i++) {
      mock.promptId = `p-success-${i}`
      const ok = parse(await scope.tools.get('comfyui_run').execute({}, execOf(sessionId)))
      assert.equal(ok.prompt_id, `p-success-${i}`)
    }
    mock.queue.queue_pending = [[3, 'p-keep-unknown', {}, {
      dsh_session_id: sessionId,
      dsh_submission_id: unknownKeep.submissionId,
    }, []]]
    const kept = parse(await scope.tools.get('comfyui_progress').execute({ submissionId: unknownKeep.submissionId }, execOf(sessionId)))
    assert.equal(kept.status, 'recovered')
    assert.equal(kept.prompt_id, 'p-keep-unknown')

    // agent/disposed (clear/compaction) must not drop pending intents for this session id.
    mock.promptId = 'p-dispose-lost'
    mock.dropPromptResponse = true
    const unknown3 = parse(await scope.tools.get('comfyui_run').execute({}, execOf(sessionId)))
    assert.equal(unknown3.status, 'submission_unknown')
    host.emit('agent/disposed', { agent: host.agents.get(sessionId) })
    // A new agent for the same session id re-registers tools after sync.
    const revived = addAgent(host, sessionId)
    assert.equal((await host.fetches.get('/api/comfyui/state').fetch(new Request(
      'http://127.0.0.1/api/comfyui/state',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          revision: 2,
          workflow: { nodes: [{ id: 1, type: 'EmptyImage' }], links: [] },
          prompt: { 1: { class_type: 'EmptyImage', inputs: { width: 8, height: 8, batch_size: 1, color: 0 } } },
          clientId: 'sub-resolve-revived',
        }),
      },
    ))).status, 200)
    host.emit('agent/created', { agent: host.agents.get(sessionId) })
    mock.queue.queue_pending = [[4, 'p-dispose-lost', {}, {
      dsh_session_id: sessionId,
      dsh_submission_id: unknown3.submissionId,
    }, []]]
    const afterDispose = parse(await revived.tools.get('comfyui_progress').execute({ submissionId: unknown3.submissionId }, execOf(sessionId)))
    assert.equal(afterDispose.status, 'recovered')
    assert.equal(afterDispose.prompt_id, 'p-dispose-lost')

    mock.queue.queue_pending = []
    mock.queue.queue_running = []
    mock.promptId = 'p1'
    mock.dropPromptResponse = false
  }

  // --- exec.signal aborts while waiting to submit or checking overrides ---
  {
    const sessionId = 's-run-abort'
    // A separate Host keeps this session out of the shared Host's persistent
    // session set, which stays under the storage record cap.
    const abortHost = createHost(createStorage())
    apply(abortHost, { upstream: `http://127.0.0.1:${UPSTREAM_PORT}`, prefix: '/comfyui' })
    try {
      await delay(50)
      const scope = addAgent(abortHost, sessionId)
      const abortWorkflow = {
        nodes: [{ id: 12, type: 'KSampler', widgets_values: [1, 'fixed', 20, 7] }],
        links: [],
      }
      const abortPrompt = {
        12: { class_type: 'KSampler', inputs: { seed: 1, steps: 20, cfg: 7 } },
      }
      assert.equal((await abortHost.fetches.get('/api/comfyui/state').fetch(new Request(
        'http://127.0.0.1/api/comfyui/state',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            sessionId,
            revision: 1,
            workflow: abortWorkflow,
            prompt: abortPrompt,
            clientId: 'abort-client',
          }),
        },
      ))).status, 200)

      // Abort during the /object_info schema check must not POST /prompt.
      abortHost.__comfyuiObjectInfoCache.testHoldMs = 80
      const checkAbort = new AbortController()
      const beforeCheck = mock.queuedBodies.length
      const checking = scope.tools.get('comfyui_run').execute({
        overrides: { 12: { steps: 25 } },
      }, { ...execOf(sessionId), signal: checkAbort.signal })
      await delay(20)
      checkAbort.abort()
      await assert.rejects(checking, /comfyui_run was cancelled/)
      assert.equal(mock.queuedBodies.length, beforeCheck, 'a cancelled override check must not POST /prompt')

      // Abort while waiting behind another run's session submit gate must not POST /prompt.
      abortHost.__comfyuiObjectInfoCache.testHoldMs = 80
      const beforeGate = mock.queuedBodies.length
      mock.promptId = 'p-abort-gate-first'
      const first = scope.tools.get('comfyui_run').execute({
        overrides: { 12: { steps: 25 } },
      }, execOf(sessionId)).then(parse)
      await delay(20)
      const gateAbort = new AbortController()
      const waiting = scope.tools.get('comfyui_run').execute({}, {
        ...execOf(sessionId),
        signal: gateAbort.signal,
      })
      await delay(10)
      gateAbort.abort()
      const firstResult = await first
      assert.equal(firstResult.prompt_id, 'p-abort-gate-first')
      await assert.rejects(waiting, /comfyui_run was cancelled/)
      assert.equal(mock.queuedBodies.length, beforeGate + 1, 'only the uncancelled run may POST /prompt')
      assert.equal(mock.queuedBodies.at(-1).prompt['12'].inputs.steps, 25)
    } finally {
      abortHost.dispose()
      mock.promptId = 'p1'
    }
  }
}
