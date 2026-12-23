/**
 * Approval interactions and cards: matching a pending approval to its row, the
 * confirmation that a stop assistant interrupted the run, the stateful
 * ApprovalCard transitions, the double-click guard, error recovery and title
 * resolution.
 */
import assert from 'node:assert/strict'
import { mod, en, registered } from './harness.mjs'

// --- Approval interaction, ApprovalCard, dockRowsFromRecords, stop-assistant hint ---
{
  const {
    approvalInteraction,
    questionInteraction,
    approvalRowFor,
    dockRowsFromRecords,
    shouldOfferStopAssistant,
  } = mod.__ops

  const validApproval = {
    sessionId: 'sess-1',
    kind: 'approval',
    callId: 'call-bash-1',
    toolName: 'bash',
    reason: 'Run shell command',
    answerable: true,
    answer: async () => {},
  }
  assert.equal(approvalInteraction(validApproval, 'sess-1'), validApproval)
  assert.equal(approvalInteraction(validApproval, 'sess-other'), null)
  assert.equal(approvalInteraction(validApproval, null), null)
  assert.equal(approvalInteraction({ ...validApproval, answerable: false }, 'sess-1'), null)
  assert.equal(questionInteraction(validApproval, 'sess-1'), null, 'questionInteraction must reject approval kind')

  const validQuestion = {
    sessionId: 'sess-1',
    kind: 'question',
    questions: [{ id: 'q1', question: 'Continue?' }],
    answer: async () => {},
    subscribe: () => () => {},
    snapshot: () => ({ closed: false }),
  }
  assert.equal(questionInteraction(validQuestion, 'sess-1'), validQuestion)

  // dockRowsFromRecords attaches callId on regular tool calls and approvalRowFor matches it.
  const rows = dockRowsFromRecords([
    {
      type: 'event',
      event: {
        type: 'tool/call',
        seq: 10,
        data: { callId: 'call-bash-1', name: 'bash', arguments: JSON.stringify({ command: 'ls -la' }) },
      },
    },
  ])
  assert.equal(rows.length, 1)
  assert.equal(rows[0].role, 'tool')
  assert.equal(rows[0].callId, 'call-bash-1')
  assert.equal(approvalRowFor(rows, validApproval), rows[0])
  assert.equal(approvalRowFor(rows, { ...validApproval, callId: 'call-other' }), null)

  // shouldOfferStopAssistant
  assert.equal(shouldOfferStopAssistant(true, true), true)
  assert.equal(shouldOfferStopAssistant(true, false), false)
  assert.equal(shouldOfferStopAssistant(false, true), false)
  assert.equal(shouldOfferStopAssistant(false, false), false)
  const { confirmedInterrupt, applyRunEvent } = mod.__ops
  const running = applyRunEvent(null, { kind: 'execution_start', promptId: 'p1' })
  const cancelling = applyRunEvent(running, { kind: 'cancel', state: 'busy' })
  const interrupted = applyRunEvent(cancelling, { kind: 'execution_interrupted', promptId: 'p1' })
  assert.equal(confirmedInterrupt(cancelling, interrupted), true)
  assert.equal(confirmedInterrupt(running, interrupted), false)
  assert.equal(confirmedInterrupt(cancelling, { ...interrupted, promptId: 'p2' }), false)
  assert.equal(confirmedInterrupt(cancelling, applyRunEvent(cancelling, { kind: 'execution_success' })), false)
}

// --- ApprovalCard stateful rendering, double-click guard, error recovery, displayReason ---
{
  // Build a tiny stateful React harness so ApprovalCard state transitions and
  // lockRef work across re-renders without adding external test dependencies.
  function renderStateful(Component, initialProps) {
    const states = []
    const refs = []
    let stateIdx = 0
    let refIdx = 0
    let props = initialProps
    const hookReact = {
      createElement: (type, p, ...children) => ({ type, props: p ?? {}, children }),
      useCallback: fn => fn,
      useEffect: () => {},
      useRef: value => {
        const i = refIdx++
        if (refs.length <= i) refs.push({ current: value })
        return refs[i]
      },
      useState: init => {
        const i = stateIdx++
        if (states.length <= i) states.push(typeof init === 'function' ? init() : init)
        const setter = next => {
          states[i] = typeof next === 'function' ? next(states[i]) : next
        }
        return [states[i], setter]
      },
    }
    const localMod = registered.factory(dep => {
      if (dep === 'react') return hookReact
      throw new Error(`unexpected dependency "${dep}"`)
    })
    const Comp = localMod.__ops[Component]
    const render = (nextProps = props) => {
      props = nextProps
      stateIdx = 0
      refIdx = 0
      const root = Comp(props)
      const nodes = []
      const walk = node => {
        if (node == null || typeof node !== 'object') return
        if (Array.isArray(node)) { node.forEach(walk); return }
        nodes.push(node)
        ;(node.children ?? []).forEach(walk)
      }
      walk(root)
      return { root, nodes }
    }
    return { render }
  }

  const t = key => en[key] ?? key

  // Double-click allow calls answer('allowed-once') only once.
  {
    const calls = []
    /** @type {(value?: any) => void} */ let resolveAnswer = () => {}
    const approval = {
      sessionId: 's', kind: 'approval', callId: 'c-allow', toolName: 'bash',
      reason: 'Run script', answerable: true,
      answer(decision) {
        calls.push(decision)
        return new Promise(resolve => { resolveAnswer = resolve })
      },
    }
    const harness = renderStateful('ApprovalCard', { approval, t })
    const { nodes } = harness.render()
    assert.ok(nodes.some(n => n.children?.[0] === en.approvalNoArgs))
    const longArgs = 'x'.repeat(2200) + ' end of command'
    assert.ok(harness.render({ approval, t, args: longArgs }).nodes.some(n => n.type === 'pre' && n.children[0] === longArgs))
    const allowBtn = nodes.find(n => n.props?.['data-action'] === 'allow')
    assert.ok(allowBtn)
    allowBtn.props.onClick()
    allowBtn.props.onClick()
    assert.deepEqual(calls, ['allowed-once'])
    resolveAnswer()
    await Promise.resolve()
    await Promise.resolve()
    const after = harness.render()
    assert.equal(after.root.props['data-state'], 'sent')
    assert.equal(after.nodes.some(n => n.props?.['data-action'] === 'allow'), false)
  }

  // Reject calls answer('rejected').
  {
    const calls = []
    const approval = {
      sessionId: 's', kind: 'approval', callId: 'c-rej', toolName: 'bash',
      reason: 'Delete file', answerable: true,
      async answer(decision) { calls.push(decision) },
    }
    const harness = renderStateful('ApprovalCard', { approval, t })
    const { nodes } = harness.render()
    const rejectBtn = nodes.find(n => n.props?.['data-action'] === 'reject')
    assert.ok(rejectBtn)
    rejectBtn.props.onClick()
    await Promise.resolve()
    await Promise.resolve()
    assert.deepEqual(calls, ['rejected'])
    assert.equal(harness.render().root.props['data-state'], 'sent')
  }

  // Error while answerable: true recovers with fault and allows retry.
  {
    let attempt = 0
    const calls = []
    const approval = {
      sessionId: 's', kind: 'approval', callId: 'c-err', toolName: 'bash',
      reason: 'Retryable op', answerable: true,
      async answer(decision) {
        attempt += 1
        calls.push(decision)
        if (attempt === 1) throw new Error('network hiccup')
      },
    }
    const harness = renderStateful('ApprovalCard', { approval, t })
    const first = harness.render()
    first.nodes.find(n => n.props?.['data-action'] === 'allow').props.onClick()
    await Promise.resolve()
    await Promise.resolve()
    const errored = harness.render()
    assert.equal(errored.root.props['data-state'], 'error')
    const alert = errored.nodes.find(n => n.props?.role === 'alert')
    assert.ok(alert, 'fault alert should render on error')
    assert.equal(alert.children[0], en.approvalUnavailable)
    // Retry succeeds because lockRef was released on error.
    const retryAllow = errored.nodes.find(n => n.props?.['data-action'] === 'allow')
    assert.ok(retryAllow)
    retryAllow.props.onClick()
    await Promise.resolve()
    await Promise.resolve()
    assert.deepEqual(calls, ['allowed-once', 'allowed-once'])
    assert.equal(harness.render().root.props['data-state'], 'sent')
  }

  // answerable: false renders no buttons.
  {
    const approval = {
      sessionId: 's', kind: 'approval', callId: 'c-ro', toolName: 'bash',
      reason: 'Read-only view', answerable: false,
      async answer() {},
    }
    const harness = renderStateful('ApprovalCard', { approval, t })
    const { nodes } = harness.render()
    assert.equal(nodes.some(n => n.props?.['data-action'] === 'allow'), false)
    assert.equal(nodes.some(n => n.props?.['data-action'] === 'reject'), false)
  }

  // displayReason precedence and fallback to reason.
  {
    const titleOf = (approval, resolveText) => {
      const { nodes } = renderStateful('ApprovalCard', { approval, t, resolveText }).render()
      return nodes.find(n => n.props?.className === 'dsh-comfyui-approval-title')?.children?.[0]
    }
    assert.equal(
      titleOf({ toolName: 'bash', displayReason: 'Custom display reason', reason: 'Raw reason', answerable: true, answer: async () => {} }),
      'Custom display reason',
    )
    assert.equal(
      titleOf(
        { toolName: 'bash', displayReason: { en: 'Localized EN', zh: '本地化 ZH' }, reason: 'Raw reason', answerable: true, answer: async () => {} },
        val => val.en,
      ),
      'Localized EN',
    )
    assert.equal(
      titleOf({ toolName: 'bash', displayReason: '   ', reason: 'Fallback reason', answerable: true, answer: async () => {} }),
      'Fallback reason',
    )
    assert.equal(
      titleOf({ toolName: 'bash', reason: '', answerable: true, answer: async () => {} }),
      en.approvalEscalation.replace('{{tool}}', 'bash'),
    )
  }
}
