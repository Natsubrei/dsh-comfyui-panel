/**
 * Pending question interactions in the dock: the feed lookup, draft batches,
 * the question card's submit guard, and row matching for an open question.
 */
import assert from 'node:assert/strict'
import { mod, en, registered } from './harness.mjs'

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

// A settled row replaces the card's default draft with the answer it actually
// recorded. The row keeps its component instance when it is replaced, so the
// card has to follow the recorded answers instead of keeping its draft.
{
  const { QuestionCard } = mod.__ops
  const questions = [{ id: 'sampler', question: 'Which sampler?', multiSelect: false, options: [{ label: 'euler (Recommended)' }, { label: 'dpmpp_2m' }] }]
  const t = key => en[key] ?? key

  // A small stateful React stand-in with effect dependency tracking, the way
  // the approval tests guard their card's state transitions.
  const renderCard = () => {
    const states = []
    const refs = []
    const effects = []
    let stateIdx = 0
    let refIdx = 0
    let effectIdx = 0
    let dirty = false
    const hookReact = {
      createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
      useCallback: fn => fn,
      useEffect: (fn, deps) => {
        const index = effectIdx++
        const previous = effects[index]
        const changed = previous === undefined || deps === undefined
          || deps.length !== previous.deps.length
          || deps.some((value, i) => !Object.is(value, previous.deps[i]))
        effects[index] = { fn, deps, pending: changed || previous.pending }
      },
      useRef: value => {
        const index = refIdx++
        if (refs.length <= index) refs.push({ current: value })
        return refs[index]
      },
      useState: init => {
        const index = stateIdx++
        if (states.length <= index) states.push(typeof init === 'function' ? init() : init)
        const setter = next => {
          const value = typeof next === 'function' ? next(states[index]) : next
          if (!Object.is(value, states[index])) { states[index] = value; dirty = true }
        }
        return [states[index], setter]
      },
    }
    const localMod = registered.factory(dep => {
      if (dep === 'react') return hookReact
      throw new Error(`unexpected dependency "${dep}"`)
    })
    const Card = localMod.__ops.QuestionCard
    const render = props => {
      for (let pass = 0; pass < 5; pass += 1) {
        stateIdx = 0
        refIdx = 0
        effectIdx = 0
        dirty = false
        const root = Card(props)
        for (const effect of effects) {
          if (effect?.pending !== true) continue
          effect.pending = false
          effect.fn()
        }
        if (!dirty) return root
      }
      throw new Error('the card did not settle')
    }
    return render
  }

  const flatten = root => {
    const nodes = []
    const walk = node => {
      if (node == null || typeof node !== 'object') return
      if (Array.isArray(node)) { node.forEach(walk); return }
      nodes.push(node)
      ;(node.children ?? []).forEach(walk)
    }
    walk(root)
    return nodes
  }
  const checked = (root, label) => flatten(root).find(node => node.props?.['data-label'] === label)?.props?.['aria-checked']
  const status = root => flatten(root).find(node => node.props?.['data-question-status'] !== undefined)?.children?.[0]
  const props = (answers = null) => ({
    questions, answers, state: answers === null ? 'open' : 'settled', callId: 'c1', sessionId: 's', t,
  })

  // The mounted card preselected the default draft while the question was open.
  const mountedRender = renderCard()
  const mounted = mountedRender(props())
  assert.equal(checked(mounted, 'euler (Recommended)'), true)
  assert.equal(checked(mounted, 'dpmpp_2m'), false)

  // The row was answered in another window: the locked card shows the real
  // answer, not the default draft it mounted with.
  const settled = mountedRender(props([{ id: 'sampler', selected: ['dpmpp_2m'] }]))
  assert.equal(checked(settled, 'dpmpp_2m'), true, 'the settled card shows the recorded answer')
  assert.equal(checked(settled, 'euler (Recommended)'), false, 'and not the default draft')
  assert.equal(settled.props['data-state'], 'settled')
  assert.equal(status(settled), en.questionAnswered)
  assert.equal(flatten(settled).some(node => node.props?.['data-action'] === 'submit'), false)
  assert.equal(flatten(settled).some(node => node.props?.['data-action'] === 'skip'), false)

  // A re-polled question is a new object; with no recorded answers it must not
  // reset the draft the user is editing.
  const editingRender = renderCard()
  const open = editingRender(props())
  flatten(open).find(node => node.props?.['data-label'] === 'dpmpp_2m').props.onClick()
  const repolled = questions.map(question => ({ ...question, options: question.options.map(option => ({ ...option })) }))
  const editing = editingRender({ ...props(), questions: repolled })
  assert.equal(checked(editing, 'dpmpp_2m'), true, 'a re-polled question keeps the draft the user is editing')
  assert.equal(checked(editing, 'euler (Recommended)'), false)

  // A reply settled without parseable answers selects nothing instead of
  // falling back to a default choice the user never made.
  const emptyRender = renderCard()
  assert.equal(checked(emptyRender(props()), 'euler (Recommended)'), true)
  const unanswered = emptyRender(props([]))
  assert.equal(checked(unanswered, 'euler (Recommended)'), false, 'an unparseable reply selects nothing')
  assert.equal(checked(unanswered, 'dpmpp_2m'), false)
  assert.equal(unanswered.props['data-state'], 'settled')
  assert.equal(status(unanswered), en.questionAnswered)

  // A card that already sent its own answer still follows the settled row.
  const sentRender = renderCard()
  const sent = []
  const asked = {
    sessionId: 's', kind: 'question', callId: 'c1', questions,
    answer(batch) { sent.push(batch); return Promise.resolve() },
    subscribe() { return () => {} },
    snapshot() { return { state: 'open', closed: false } },
    engage() {},
  }
  const submitted = sentRender({ questions, callId: 'c1', sessionId: 's', asked, t })
  flatten(submitted).find(node => node.props?.className === 'dsh-comfyui-question').props.onSubmit({ preventDefault() {} })
  await Promise.resolve()
  await Promise.resolve()
  const afterSend = sentRender({ questions, callId: 'c1', sessionId: 's', asked, t })
  assert.equal(afterSend.props['data-state'], 'sent')
  const afterSettle = sentRender({ ...props([{ id: 'sampler', selected: ['euler'] }]), asked, state: 'settled' })
  assert.equal(afterSettle.props['data-state'], 'settled')
  assert.equal(status(afterSettle), en.questionAnswered)
}
