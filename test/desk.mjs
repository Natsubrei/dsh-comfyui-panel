/**
 * The desk session seam. Creating a session, reusing it, and sending a line
 * into it are the whole interface. The Host services are fakes.
 */
import assert from 'node:assert/strict'
import { DeskSessionMissing, ensureDeskSession, sendDeskMessage, transcriptRows, transcriptSnapshot, transcriptTurn } from '../server/desk.js'
import { createDockHistory, dockRowsFromRecords } from '../client/assistant/history.js'

{
  const calls = []
  const id = await ensureDeskSession({
    read: async () => null,
    save: async sessionId => { calls.push(['save', sessionId]) },
    create: async () => { calls.push(['create']); return 'ses-1' },
    resume: async sessionId => { calls.push(['resume', sessionId]) },
  })
  assert.equal(id, 'ses-1')
  assert.deepEqual(calls, [
    ['create'],
    ['resume', 'ses-1'],
    ['save', 'ses-1'],
  ])
}

{
  const calls = []
  const id = await ensureDeskSession({
    read: async () => 'ses-kept',
    save: async sessionId => { calls.push(['save', sessionId]) },
    create: async () => { calls.push(['create']); return 'ses-new' },
    resume: async sessionId => { calls.push(['resume', sessionId]) },
  })
  assert.equal(id, 'ses-kept')
  assert.deepEqual(calls, [['resume', 'ses-kept']])
}

{
  const calls = []
  const id = await ensureDeskSession({
    read: async () => 'ses-gone',
    save: async sessionId => { calls.push(['save', sessionId]) },
    create: async () => { calls.push(['create']); return 'ses-2' },
    resume: async sessionId => {
      calls.push(['resume', sessionId])
      if (sessionId === 'ses-gone') throw new DeskSessionMissing()
    },
  })
  assert.equal(id, 'ses-2')
  assert.deepEqual(calls, [
    ['resume', 'ses-gone'],
    ['create'],
    ['resume', 'ses-2'],
    ['save', 'ses-2'],
  ])
}

{
  await assert.rejects(
    () => ensureDeskSession({
      read: async () => 'ses-busy',
      save: async () => { throw new Error('should not save') },
      create: async () => { throw new Error('should not create') },
      resume: async () => { throw new Error('the agent is busy') },
    }),
    /agent is busy/,
  )
}

{
  // A freshly created session whose agent fails to start is discarded once,
  // and the original resume error is rethrown unchanged.
  const resumeError = new Error('fresh resume failed')
  const discarded = []
  const saved = []
  await assert.rejects(
    () => ensureDeskSession({
      read: async () => null,
      save: async sessionId => { saved.push(sessionId) },
      create: async () => 'ses-fresh',
      resume: async () => { throw resumeError },
      discard: async sessionId => { discarded.push(sessionId) },
    }),
    error => error === resumeError,
  )
  assert.deepEqual(discarded, ['ses-fresh'])
  assert.deepEqual(saved, [], 'a session that failed to resume is never saved')
}

{
  // Resume succeeded but persisting the binding failed: discard the new id.
  const saveError = new Error('desk binding write failed')
  const discarded = []
  const calls = []
  await assert.rejects(
    () => ensureDeskSession({
      read: async () => null,
      save: async sessionId => { calls.push(['save', sessionId]); throw saveError },
      create: async () => { calls.push(['create']); return 'ses-unsaved' },
      resume: async sessionId => { calls.push(['resume', sessionId]) },
      discard: async sessionId => { discarded.push(sessionId) },
    }),
    error => error === saveError,
  )
  assert.deepEqual(calls, [['create'], ['resume', 'ses-unsaved'], ['save', 'ses-unsaved']])
  assert.deepEqual(discarded, ['ses-unsaved'])
}

{
  // A stored session failing with an ordinary error is never discarded or replaced.
  const busyError = new Error('stored session is busy')
  const discarded = []
  const created = []
  await assert.rejects(
    () => ensureDeskSession({
      read: async () => 'ses-stored',
      save: async () => assert.fail('a stored session is not re-saved'),
      create: async () => { created.push('create'); return 'ses-should-not-exist' },
      resume: async () => { throw busyError },
      discard: async sessionId => { discarded.push(sessionId) },
    }),
    error => error === busyError,
  )
  assert.deepEqual(discarded, [])
  assert.deepEqual(created, [])
}

{
  // A failing discard never masks the original failure, on either resume or save.
  const resumeError = new Error('resume blew up')
  const discardError = new Error('archive blew up')
  await assert.rejects(
    () => ensureDeskSession({
      read: async () => null,
      save: async () => assert.fail('save must not run'),
      create: async () => 'ses-resume-fail',
      resume: async () => { throw resumeError },
      discard: async () => { throw discardError },
    }),
    error => error === resumeError,
  )
  const saveError = new Error('save blew up')
  await assert.rejects(
    () => ensureDeskSession({
      read: async () => null,
      save: async () => { throw saveError },
      create: async () => 'ses-save-fail',
      resume: async () => {},
      discard: () => { throw discardError },
    }),
    error => error === saveError,
  )
}

{
  // Only the new session is discarded after a stored DeskSessionMissing; success and create failures never discard.
  const discarded = []
  const saveError = new Error('save after replacement failed')
  await assert.rejects(
    () => ensureDeskSession({
      read: async () => 'ses-gone',
      save: async () => { throw saveError },
      create: async () => 'ses-replacement',
      resume: async sessionId => { if (sessionId === 'ses-gone') throw new DeskSessionMissing() },
      discard: async sessionId => { discarded.push(sessionId) },
    }),
    error => error === saveError,
  )
  assert.deepEqual(discarded, ['ses-replacement'], 'only the freshly created id is discarded, not the missing stored id')

  const kept = await ensureDeskSession({
    read: async () => null,
    save: async () => {},
    create: async () => 'ses-ok',
    resume: async () => {},
    discard: async sessionId => { discarded.push(sessionId) },
  })
  assert.equal(kept, 'ses-ok')
  assert.deepEqual(discarded, ['ses-replacement'], 'a successful creation does not discard')

  const reused = await ensureDeskSession({
    read: async () => 'ses-existing',
    save: async () => assert.fail('reused sessions are not saved'),
    create: async () => assert.fail('reused sessions are not created'),
    resume: async () => {},
    discard: async sessionId => { discarded.push(sessionId) },
  })
  assert.equal(reused, 'ses-existing')
  assert.deepEqual(discarded, ['ses-replacement'], 'a reused stored session does not discard')

  const createError = new Error('create failed before an id existed')
  await assert.rejects(
    () => ensureDeskSession({
      read: async () => null,
      save: async () => {},
      create: async () => { throw createError },
      resume: async () => assert.fail('resume must not run without a session id'),
      discard: async sessionId => { discarded.push(sessionId) },
    }),
    error => error === createError,
  )
  assert.deepEqual(discarded, ['ses-replacement'], 'create() failing has no new session id to discard')
}

{
  const sent = []
  const turn = await sendDeskMessage('  set steps to 20  ', {
    sessionId: async () => 'ses-1',
    prompt: async (sessionId, text) => { sent.push([sessionId, text]) },
  })
  assert.equal(turn.ok, true)
  assert.equal(turn.sessionId, 'ses-1')
  assert.deepEqual(sent, [['ses-1', 'set steps to 20']])
}

{
  const turn = await sendDeskMessage('   ', {
    sessionId: async () => 'ses-1',
    prompt: async () => { throw new Error('should not send') },
  })
  assert.equal(turn.ok, false)
  assert.equal(turn.status, 400)
}

{
  const turn = await sendDeskMessage('hello', {
    sessionId: async () => 'ses-1',
    prompt: async () => { throw new Error('the session is gone') },
  })
  assert.equal(turn.ok, false)
  assert.equal(turn.status, 502)
  assert.match(turn.error, /session is gone/)
}

{
  const records = [
    // The stored form: the user message is the event data itself.
    { type: 'event', event: { type: 'user/message', seq: 1, data: {
      role: 'user',
      source: { kind: 'user' },
      content: [{ type: 'text', text: 'set steps to 20' }],
    } } },
    // Injected context is not the human speaking.
    { type: 'event', event: { type: 'user/message', seq: 2, data: {
      role: 'user',
      source: { kind: 'agent' },
      content: [{ type: 'text', text: 'AGENTS.md contents' }],
    } } },
    { type: 'event', event: { type: 'tool/call', seq: 3, data: { name: 'comfyui_edit', arguments: '{}' } } },
    { type: 'event', event: { type: 'assistant/message', seq: 4, data: { message: {
      role: 'assistant',
      source: { kind: 'model' },
      content: [{ type: 'reasoning', text: 'skip me' }, { type: 'text', text: 'Done.' }],
    } } } },
  ]
  assert.deepEqual(transcriptRows(records), [
    { id: '1', role: 'user', text: 'set steps to 20' },
    { id: '2', role: 'context', text: 'AGENTS.md contents', label: 'agent' },
    { id: '3', role: 'tool', name: 'comfyui_edit', text: 'comfyui_edit', status: 'running' },
    { id: '4-reasoning', role: 'reasoning', text: 'skip me' },
    { id: '4', role: 'assistant', text: 'Done.' },
  ])
  assert.deepEqual(transcriptRows([]), [])
  assert.deepEqual(transcriptRows([{ type: 'event', event: { type: 'step/start', seq: 1, data: {} } }]), [])
}

{
  // The Host and the dock fold the same durable records into the same rows:
  // context labels, reasoning signatures, tools and timings must not drift
  // between the two copies of the fold rules.
  const records = [
    { type: 'event', event: { type: 'turn/start', seq: 1, time: 1000, data: { turn: 1 } } },
    { type: 'event', event: { type: 'user/message', seq: 2, time: 1100, data: {
      role: 'user', source: { kind: 'user', rpcId: 'rpc-1' },
      content: [{ type: 'text', text: 'set steps to 20' }],
    } } },
    { type: 'event', event: { type: 'user/message', seq: 3, time: 1150, data: {
      role: 'user', source: { kind: 'agent' }, content: [{ type: 'text', text: 'AGENTS.md contents' }],
    } } },
    { type: 'event', event: { type: 'user/message', seq: 4, time: 1160, data: {
      role: 'user', source: { kind: 'session-reference', references: [{ label: 'docs/spec.md' }] },
      content: [{ type: 'text', text: 'recalled notes' }],
    } } },
    { type: 'event', event: { type: 'tool/call', seq: 5, time: 1200, data: {
      callId: 'call-1', name: 'comfyui_run', arguments: '{"wait":true}',
    } } },
    { type: 'event', event: { type: 'tool/result', seq: 6, time: 2400, data: {
      toolCallId: 'call-1', message: { role: 'tool', content: [{ type: 'text', text: 'prompt_id p1' }] },
    } } },
    { type: 'event', event: { type: 'assistant/message', seq: 7, time: 2500, data: {
      message: {
        role: 'assistant', source: { kind: 'model' },
        content: [
          { type: 'reasoning', text: '<signature>sig</signature>\nPlan the edit' },
          { type: 'text', text: 'Done.' },
        ],
      },
      usage: { outputTokens: 12 },
    } } },
    { type: 'event', event: { type: 'turn/end', seq: 8, time: 2600, data: { turn: 1, outcome: { kind: 'completed' } } } },
  ]
  assert.deepEqual(dockRowsFromRecords(records), transcriptRows(records), 'the dock and the Host fold the same rows')
  assert.deepEqual(transcriptRows(records).map(row => [row.id, row.role]), [
    ['2', 'user'],
    ['3', 'context'],
    ['4', 'context'],
    ['5', 'tool'],
    ['7-reasoning', 'reasoning'],
    ['7', 'assistant'],
  ])
}


{
  // A call and its result are one card: the result paints onto the row the
  // call opened, so a finished edit reads as one line, not two.
  const records = [
    { type: 'event', event: { type: 'tool/call', seq: 5, time: 1000, data: {
      callId: 'call-1', name: 'comfyui_run', arguments: '{"wait":true}',
    } } },
    { type: 'event', event: { type: 'tool/result', seq: 6, time: 2600, data: {
      toolCallId: 'call-1', isError: false,
      message: { role: 'tool', content: [{ type: 'text', text: 'prompt_id p1' }] },
    } } },
  ]
  assert.deepEqual(transcriptRows(records), [{
    id: '5', role: 'tool', name: 'comfyui_run', text: 'comfyui_run',
    status: 'done', callId: 'call-1', at: 1000, args: '{"wait":true}', result: 'prompt_id p1', durationMs: 1600,
  }])
}

{
  // An attached output image stays on the tool card. Text-only blocks do not
  // invent one, and a fifth image is past the cap the run tools already use.
  const image = index => ({
    type: 'image',
    attachment: { attachmentId: 'a' + index, mediaType: 'image/png', bytes: 8, width: 1, height: 1, name: 'out.png' },
  })
  const records = [
    { type: 'event', event: { type: 'tool/call', seq: 1, data: { callId: 'call-img', name: 'comfyui_outputs', arguments: '{"mode":"attach"}' } } },
    { type: 'event', event: { type: 'tool/result', seq: 2, data: {
      toolCallId: 'call-img',
      message: { content: [
        { type: 'text', text: 'saved' },
        image(1), image(2), image(3), image(4), image(5),
        { type: 'image', attachment: { mediaType: 'image/png' } },
      ] },
    } } },
  ]
  const [row] = transcriptRows(records)
  assert.equal(row.images.length, 4)
  assert.equal(row.images[0].attachmentId, 'a1')
  assert.equal(row.images[3].name, 'out.png')
  assert.equal(row.result, 'saved')
}

{
  // A failed call says so, and an empty argument payload is dropped rather
  // than shown as "{}".
  const records = [
    { type: 'event', event: { type: 'tool/call', seq: 7, data: { callId: 'c2', name: 'comfyui_edit', arguments: '{}' } } },
    { type: 'event', event: { type: 'tool/result', seq: 8, data: {
      toolCallId: 'c2', isError: true, message: { content: [{ type: 'text', text: 'node 9 not found' }] } } } },
  ]
  const [row] = transcriptRows(records)
  assert.equal(row.status, 'error')
  assert.equal(row.result, 'node 9 not found')
  assert.equal(row.args, undefined)
}

{
  // Time and output tokens ride along with a reply. The transcript keeps
  // every row the shell hands it; the page window is the request's job.
  const assistant = { type: 'event', event: { type: 'assistant/message', seq: 9, time: 1700, data: {
    message: { role: 'assistant', source: { kind: 'model' }, content: [{ type: 'text', text: 'Done.' }] },
    usage: { outputTokens: 42 },
  } } }
  assert.deepEqual(transcriptRows([assistant]), [{ id: '9', role: 'assistant', text: 'Done.', at: 1700, tokens: 42 }])
  const many = Array.from({ length: 45 }, (_, index) => ({
    type: 'event',
    event: { type: 'user/message', seq: index + 1, data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'm' + (index + 1) }] } },
  }))
  const trimmed = transcriptRows(many)
  assert.equal(trimmed.length, 45)
  assert.equal(trimmed[0].id, '1')
  assert.equal(trimmed.at(-1).id, '45')
}

{
  // A failed or cancelled turn is a note, not an open reply. A later boundary
  // wins, and a clean ending leaves no note while still closing the turn.
  const records = [
    { type: 'event', event: { type: 'turn/start', seq: 1, data: { turn: 1 } } },
    { type: 'event', event: { type: 'user/message', seq: 2, data: {
      role: 'user', source: { kind: 'user', rpcId: 'req-1' },
      content: [{ type: 'text', text: 'set steps to 20' }],
    } } },
    { type: 'event', event: { type: 'turn/end', seq: 3, data: {
      turn: 1, reason: { kind: 'error', error: { message: 'the model refused' } },
    } } },
    { type: 'event', event: { type: 'turn/start', seq: 4, data: { turn: 2 } } },
    { type: 'event', event: { type: 'turn/end', seq: 5, data: { turn: 2, reason: { kind: 'aborted' } } } },
    { type: 'event', event: { type: 'turn/start', seq: 6, data: { turn: 3 } } },
    { type: 'event', event: { type: 'turn/end', seq: 7, data: { turn: 3, reason: { kind: 'completed' } } } },
  ]
  assert.deepEqual(transcriptRows(records), [
    { id: '2', role: 'user', text: 'set steps to 20', rpcId: 'req-1' },
    { id: '3', role: 'turn', status: 'error', text: 'the model refused' },
    { id: '5', role: 'turn', status: 'aborted', text: '' },
  ])
  assert.deepEqual(transcriptTurn(records), { seq: 7, running: false })
  assert.deepEqual(transcriptTurn(records.slice(0, 1)), { seq: 1, running: true })
  assert.equal(transcriptTurn([]), null)
}

{
  const asked = JSON.stringify({
    questions: [{
      id: 'sampler',
      header: 'Sampler',
      question: 'Which sampler?',
      multi_select: false,
      options: [
        { label: 'euler (Recommended)', description: 'Stable' },
        { label: 'dpmpp_2m', description: 'Sharper' },
      ],
    }],
  })
  const open = transcriptRows([
    { type: 'event', event: { type: 'tool/call', seq: 1, data: { callId: 'q1', name: 'ask_user_question', arguments: asked } } },
  ])
  assert.equal(open[0].questionState, 'open')
  assert.equal(open[0].callId, 'q1')
  assert.equal(open[0].args, undefined)
  assert.equal(open[0].questions[0].options[0].label, 'euler (Recommended)')
  const pending = transcriptRows([
    { type: 'event', event: { type: 'tool/call', seq: 1, data: { callId: 'q1', name: 'ask_user_question', arguments: asked } } },
    { type: 'event', event: { type: 'tool/result', seq: 2, data: {
      toolCallId: 'q1',
      message: { content: [{ type: 'text', text: JSON.stringify({ pending: true, callId: 'q1' }) }] },
    } } },
  ])
  assert.equal(pending[0].questionState, 'continued')
  assert.equal(pending[0].result, undefined)
  const settled = transcriptRows([
    { type: 'event', event: { type: 'tool/call', seq: 1, data: { callId: 'q1', name: 'ask_user_question', arguments: asked } } },
    { type: 'event', event: { type: 'tool/result', seq: 2, data: {
      message: { toolCallId: 'q1', content: [{ type: 'text', text: JSON.stringify({ answers: [{ id: 'sampler', selected: [] }] }) }] },
    } } },
  ])
  assert.equal(settled[0].questionState, 'settled')
  assert.deepEqual(settled[0].answers, [{ id: 'sampler', selected: [] }])
  const late = transcriptRows([
    { type: 'event', event: { type: 'tool/call', seq: 1, data: { callId: 'q1', name: 'ask_user_question', arguments: asked } } },
    { type: 'event', event: { type: 'tool/result', seq: 2, data: {
      toolCallId: 'q1',
      message: { content: [{ type: 'text', text: JSON.stringify({ pending: true, callId: 'q1' }) }] },
    } } },
    { type: 'event', event: { type: 'user/message', seq: 3, data: {
      source: { kind: 'user-question-reply', callId: 'q1', outcome: 'answered' },
      content: [{ type: 'text', text: JSON.stringify({ kind: 'answer_to_pending_question', answers: [{ id: 'sampler', selected: ['euler'], custom: 'and karras' }] }) }],
    } } },
  ])
  assert.equal(late.length, 1)
  assert.equal(late[0].questionState, 'settled')
  assert.deepEqual(late[0].answers, [{ id: 'sampler', selected: ['euler'], custom: 'and karras' }])
  const approval = transcriptRows([
    { type: 'event', event: { type: 'tool/call', seq: 4, data: {
      callId: 'a1', name: 'ask_user_question',
      arguments: JSON.stringify({ questions: [{ id: 'p', question: 'Allow?', intent: { kind: 'approval' }, options: [{ label: 'Allow' }] }] }),
    } } },
  ])
  assert.equal(approval[0].questions, undefined)
  assert.equal(approval[0].callId, 'a1', 'callId is preserved on non-question and approval tool rows too')
}

{
  // A user message with only image attachments is still a row, and keeps its
  // images, rpcId and messageId, matching the client fold.
  const image = { attachmentId: 'img-1', mediaType: 'image/png' }
  const records = [
    { type: 'event', event: { type: 'user/message', seq: 1, data: {
      id: 'msg-image',
      role: 'user',
      source: { kind: 'user', rpcId: 'rpc-image' },
      content: [{ type: 'image', attachment: image }],
    } } },
  ]
  assert.deepEqual(transcriptRows(records), [
    { id: '1', role: 'user', text: '', images: [image], rpcId: 'rpc-image', messageId: 'msg-image' },
  ])
}

{
  // A tool result without text still shows the error the wire carried.
  const records = [
    { type: 'event', event: { type: 'tool/call', seq: 1, data: { callId: 'c1', name: 'comfyui_edit', arguments: '{"steps":20}' } } },
    { type: 'event', event: { type: 'tool/result', seq: 2, data: {
      toolCallId: 'c1', isError: true, message: { content: [] }, error: { message: 'the node was not found' },
    } } },
    { type: 'event', event: { type: 'tool/call', seq: 3, data: { callId: 'c2', name: 'comfyui_run' } } },
    { type: 'event', event: { type: 'tool/result', seq: 4, data: {
      toolCallId: 'c2', isError: true, message: { content: [], error: { message: 'the queue refused the prompt' } },
    } } },
  ]
  const rows = transcriptRows(records)
  assert.equal(rows[0].result, 'the node was not found')
  assert.equal(rows[0].status, 'error')
  assert.equal(rows[1].result, 'the queue refused the prompt')
  assert.equal(rows[1].status, 'error')
}

{
  // Server folding matches the client fold for the same event stream,
  // including image-only rows, error text fallback and spliced rpcIds.
  const image = { attachmentId: 'img-1', mediaType: 'image/png' }
  const records = [
    { type: 'event', event: { type: 'agent/inbox/spliced', seq: 1, data: {
      inserted: [{ source: { kind: 'user', rpcId: 'rpc-inbox' } }],
    } } },
    { type: 'event', event: { type: 'user/message', seq: 2, time: 1000, data: {
      id: 'msg-1', role: 'user', source: { kind: 'user', rpcId: 'rpc-1' },
      content: [{ type: 'text', text: 'set steps to 20' }],
    } } },
    { type: 'event', event: { type: 'user/message', seq: 3, time: 1100, data: {
      id: 'msg-2', role: 'user', source: { kind: 'user', rpcId: 'rpc-2' },
      content: [{ type: 'image', attachment: image }],
    } } },
    { type: 'event', event: { type: 'assistant/message', seq: 4, time: 1200, data: {
      message: { role: 'assistant', source: { kind: 'model' }, content: [{ type: 'text', text: 'Done.' }] },
      usage: { outputTokens: 38 },
    } } },
    { type: 'event', event: { type: 'tool/call', seq: 5, time: 1300, data: {
      callId: 'c1', name: 'comfyui_edit', arguments: '{"steps":20}',
    } } },
    { type: 'event', event: { type: 'tool/result', seq: 6, time: 1400, data: {
      toolCallId: 'c1', message: { content: [{ type: 'text', text: 'updated' }] },
    } } },
    { type: 'event', event: { type: 'tool/call', seq: 7, time: 1500, data: { callId: 'c2', name: 'comfyui_run' } } },
    { type: 'event', event: { type: 'tool/result', seq: 8, time: 1600, data: {
      toolCallId: 'c2', isError: true, message: { content: [] }, error: { message: 'the queue refused the prompt' },
    } } },
    { type: 'event', event: { type: 'turn/end', seq: 9, time: 1700, data: {
      reason: { kind: 'error', error: { message: 'turn failed' } },
    } } },
  ]
  const server = transcriptSnapshot(records)
  const history = createDockHistory()
  history.accept({ type: 'snapshot', cursor: 0, records })
  const client = history.read()
  assert.deepEqual(server.rows, client.rows, 'server and client rows agree on the same fixture')
  assert.deepEqual(server.observed, client.observed, 'server and client observe the same rpcIds')
  assert.ok(server.observed.has('rpc-inbox'), 'a spliced inbox rpcId is observed for queue dedupe')
}
console.log('desk test passed')
