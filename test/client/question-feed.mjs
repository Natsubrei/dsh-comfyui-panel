/**
 * Pending question interactions in the dock: the feed lookup, draft batches,
 * the question card's submit guard, and row matching for an open question.
 */
import assert from 'node:assert/strict'
import { mod, en } from './harness.mjs'

{
  const { questionFeed, questionEntry, questionDraftBatch, dockRowsFromRecords, QuestionCard, questionRowFor } = mod.__ops
  const card = {
    sessionId: 's', kind: 'question', callId: 'c1',
    questions: [{ id: 'sampler', question: 'Which sampler?', multiSelect: false, options: [{ label: 'euler (Recommended)' }, { label: 'dpmpp_2m' }] }],
    answer(batch) { answers.push(batch); return Promise.resolve() },
    subscribe() { return () => {} },
    snapshot() { return { state: 'open', closed: false, channel: 'waterfall' } },
    engage() {},
  }
  const answers = []
  let sawStatus = false
  const installed = {
    get pendingInteractions() {
      return { getSnapshot: () => new Map([['s', card]]), subscribe: () => () => {} }
    },
    get sessionStatus() { sawStatus = true; throw new Error('cannot get property "sessionStatus" without inject') },
  }
  const feed = questionFeed(installed)
  assert.equal(sawStatus, false)
  assert.equal(questionEntry(feed.getSnapshot().get('s')), card)
  const newer = {
    get pendingInteractions() { throw new Error('cannot get property "pendingInteractions" without inject') },
    sessionStatus: { getSnapshot: () => new Map([['s', { pendingInteraction: card }]]), subscribe: () => () => {} },
  }
  assert.equal(questionEntry(questionFeed(newer).getSnapshot().get('s')), card)
  const batch = questionDraftBatch(card.questions, [{ selected: ['euler (Recommended)', 'dpmpp_2m'], custom: 'karras', skipped: false }])
  assert.deepEqual(batch.answers, [{ id: 'sampler', selected: [], custom: 'karras' }])
  assert.equal(questionDraftBatch(card.questions, [{ selected: [], custom: '  ', skipped: false }]).ok, false)
  assert.deepEqual(questionDraftBatch(card.questions, [{ skipped: true }]).answers, [{ id: 'sampler', selected: [] }])
  const rows = dockRowsFromRecords([
    { type: 'event', event: { type: 'tool/call', seq: 1, data: {
      callId: 'c1', name: 'ask_user_question',
      arguments: JSON.stringify({ questions: [{ id: 'sampler', question: 'Which sampler?', options: [{ label: 'euler' }] }] }),
    } } },
    { type: 'event', event: { type: 'tool/result', seq: 2, data: {
      toolCallId: 'c1', message: { content: [{ type: 'text', text: '{"pending":true,"callId":"c1"}' }] },
    } } },
  ])
  assert.equal(rows[0].questionState, 'continued')
  const tree = []
  const walk = node => {
    if (node == null || typeof node !== 'object') return
    if (Array.isArray(node)) { node.forEach(walk); return }
    tree.push(node)
    ;(node.children ?? []).forEach(walk)
  }
  walk(QuestionCard({ questions: card.questions, callId: 'c1', sessionId: 's', asked: card, t: key => en[key] ?? key }))
  assert.ok(tree.some(node => node.props?.['data-action'] === 'skip'))
  assert.ok(tree.some(node => node.props?.['data-label'] === 'euler (Recommended)' && node.props['aria-checked'] === true))
  const form = tree.find(node => node.props?.className === 'dsh-comfyui-question')
  form.props.onSubmit({ preventDefault() {} })
  form.props.onSubmit({ preventDefault() {} })
  await Promise.resolve()
  assert.equal(answers.length, 1)
  assert.deepEqual(answers[0].answers[0].selected, ['euler'])
  const unnamed = { questions: [{ id: 'sampler', question: 'Which sampler?' }] }
  const matched = questionRowFor([
    { id: 'old', callId: 'c0', questionState: 'settled', questions: [{ id: 'sampler', question: 'Which sampler?' }] },
    { id: 'open', callId: 'c2', questionState: 'open', questions: [{ id: 'sampler', question: 'Which sampler?' }] },
  ], unnamed)
  assert.equal(matched.id, 'open')
  assert.equal(questionRowFor([{ id: 'named', callId: 'c9', questions: [{ id: 'other', question: 'No' }] }], { callId: 'c9', questions: [{ id: 'sampler', question: 'Which sampler?' }] }).id, 'named')
}
