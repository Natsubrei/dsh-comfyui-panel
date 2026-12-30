/**
 * Module test for `AssistantDock` mounted through a real React-hooks runner:
 * hook state updates and `useEffect` cleanups run, so the effort selector and
 * the New session button are exercised through their rendered controls rather
 * than pure helpers alone.
 *
 * Part of `npm test` (module layer, see `test/run.mjs`).
 */
import assert from 'node:assert/strict'
import { createHookRunner, elementNodes, nodeText } from './ui/hooks.mjs'

let registered = /** @type {any} */ (undefined)
const prevWindow = globalThis.window
const prevDocument = globalThis.document
globalThis.document = /** @type {any} */ ({ addEventListener: () => {}, removeEventListener: () => {} })
const confirmAnswers = []
const confirmCalls = []
globalThis.window = /** @type {any} */ ({
  __ModuleLoader__: { load: module => { registered = module } },
  confirm: message => {
    confirmCalls.push(message)
    return confirmAnswers.length > 0 ? confirmAnswers.shift() : true
  },
  addEventListener: () => {},
  removeEventListener: () => {},
})

await import('../client.js')
assert.ok(registered, 'client.js registered itself')
const prevRaf = globalThis.requestAnimationFrame
const prevFetch = globalThis.fetch
globalThis.requestAnimationFrame = () => 0

const hookRunner = createHookRunner()
const mod = registered.factory(dep => {
  if (dep === 'react') return hookRunner.React
  throw new Error(`unexpected dependency ${String(dep)}`)
})

const t = key => mod.__ops.zh[key] ?? key

/** @param {any} tree @param {(node: any) => boolean} check @returns {any} */
const findNode = (tree, check) => elementNodes(tree).find(check)
const byClass = (tree, className) => findNode(tree, node => node.props?.className === className)
const byStatus = (tree, status) => findNode(tree, node => node.props?.['data-role'] === 'user' && node.props?.['data-status'] === status)

/**
 * Build a fake Cordis client context with session/model/catalog remotes.
 * @param {object} overrides - optional overrides for remote methods.
 */
function fakeContext(overrides = {}) {
  const selectCalls = []
  let projection = {
    next: { provider: 'deepseek-official', model: 'deepseek-flash', reasoningEffort: 'high' },
    lastUsed: { provider: 'deepseek-official', model: 'deepseek-flash', reasoningEffort: 'low' },
  }
  const catalog = {
    groups: [{
      id: 'deepseek-official',
      name: 'DeepSeek',
      models: [{
        id: 'deepseek-flash',
        name: 'DeepSeek Flash',
        reasoning: {
          defaultEffort: 'high',
          efforts: [
            { id: 'off', name: 'Off' },
            { id: 'low', name: 'Low' },
            { id: 'high', name: 'High' },
            { id: 'max', name: 'Max' },
          ],
        },
      }, {
        id: 'deepseek-pro',
        name: 'DeepSeek Pro',
        reasoning: { defaultEffort: 'high', efforts: [{ id: 'high', name: 'High' }, { id: 'max', name: 'Max' }] },
      }, {
        id: 'deepseek-lite',
        name: 'DeepSeek Lite',
      }, {
        id: 'deepseek-vision',
        name: 'DeepSeek Vision',
      }, {
        id: 'deepseek-coder',
        name: 'DeepSeek Coder',
      }],
    }],
  }
  const session = {
    selectModel: async payload => {
      selectCalls.push(payload)
      return { ok: true, value: { selected: payload } }
    },
    projections: async () => ({
      ok: true,
      value: { kind: 'sequenced', values: { modelSelection: projection, permissions: { currentValue: 'workspace-write' } } },
    }),
    modelCatalog: async () => ({ ok: true, value: catalog }),
    // No follow/observeState/state: watchDesk falls back to HTTP transcript load.
  }
  const ctx = {
    get(name) {
      if (name === 'remote.session') return session
      if (name === 'remote.models') return { catalog: async () => ({ ok: true, value: catalog }) }
      if (name === 'remote.commands') return overrides.commands ?? null
      if (name === 'remote.skills') return overrides.skills ?? null
      if (name === 'sessions') return overrides.sessions ?? null
      if (name === 'conversation') return overrides.conversation ?? null
      if (name === 'slots') return overrides.slots ?? ctx.slots
      return null
    },
    locale: { bind: () => t, register: () => () => {} },
    effect: fn => fn(),
    slots: { inject: (_name, fn) => fn(), register: () => {}, ...(overrides.slots ?? {}) },
  }
  return { ctx, selectCalls, session, setProjection: value => { projection = value } }
}

/** A controllable SnapshotStore for `busyEnter` (the `ui-conversation` busy-enter setting). */
function busyEnterSlots(initial = 'queue') {
  let value = initial
  const listeners = new Set()
  const store = {
    getSnapshot: () => value,
    subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn) },
  }
  const entry = { locale: 'ui-conversation', inject: () => ({ hooks: { busyEnter: store } }) }
  return {
    slots: {
      entries: key => (key === 'conversation.composer.bar' ? [entry] : []),
      subscribe: () => () => {},
    },
    set(next) { value = next; for (const fn of [...listeners]) fn() },
  }
}

/** Props for `AssistantDock` with spies on session-change callbacks. */
function makeProps(overrides = {}) {
  const sessions = []
  const props = {
    t,
    sessionId: 'desk-s1',
    open: true,
    floating: false,
    width: 360,
    carry: null,
    onSession: id => sessions.push(id),
    onClose: () => {},
    draftRef: { current: null },
    followRef: { current: null },
    assistantRef: { current: null },
    onApprovalChange: () => {},
    sessions,
    ...overrides,
  }
  return props
}

/**
 * A fake DSH input machine behind `sessions` + `conversation`. Tracks every
 * call the dock makes and lets a test settle a submission success or failure.
 * @param {{ draft?: string, phase?: string, attachmentIds?: string[] }} [spawn]
 * @returns {any} the fake services and helpers.
 */
function fakeNative(spawn = {}) {
  const calls = { setDraft: [], submit: [], updateQueue: [], cancel: 0, retain: [], release: 0 }
  const shell = {
    phase: spawn.phase ?? 'plain',
    draft: spawn.draft ?? '',
    attachmentIds: spawn.attachmentIds ?? [],
    draftRev: 0,
    occurrences: [],
    queue: [],
  }
  const stateSubs = new Set()
  const noticeSubs = new Set()
  const sessionSubs = new Set()
  let notice = null
  let noticeSeq = 0
  const snapshot = { running: false, pendingSubmissions: [] }
  const emit = subs => { for (const fn of [...subs]) fn() }
  const input = {
    state: {
      getSnapshot: () => ({ ...shell, attachmentIds: [...shell.attachmentIds] }),
      subscribe: fn => { stateSubs.add(fn); return () => stateSubs.delete(fn) },
    },
    notices: {
      getSnapshot: () => notice,
      subscribe: fn => { noticeSubs.add(fn); return () => noticeSubs.delete(fn) },
    },
    setDraft(text) {
      calls.setDraft.push(text)
      shell.draft = text
      shell.draftRev += 1
      emit(stateSubs)
    },
    submit(mode, source) {
      calls.submit.push({ mode, source })
      shell.phase = 'sending'
      emit(stateSubs)
    },
  }
  const session = {
    updateQueue: async (itemId, action) => {
      calls.updateQueue.push({ itemId, action })
      return { ok: true, value: { accepted: true } }
    },
    cancel: async () => {
      calls.cancel += 1
      return { ok: true, value: { accepted: true } }
    },
    getSnapshot: () => snapshot,
    subscribe: fn => { sessionSubs.add(fn); return () => sessionSubs.delete(fn) },
  }
  const binding = { ctx: { scope: 'desk-s1' }, session, sessionId: 'desk-s1', eventSource: null }
  const sessions = {
    retain(sessionId, options) {
      calls.retain.push({ sessionId, options })
      return {
        sessionId,
        ready: Promise.resolve(binding),
        binding,
        release() { calls.release += 1 },
      }
    },
  }
  const conversation = { input: { for: () => input } }
  /** Finish the in-flight submission. @param {boolean} ok @param {string} [message] */
  const settle = (ok, message) => {
    shell.phase = 'plain'
    if (ok) {
      shell.draft = ''
      emit(stateSubs)
      return
    }
    notice = { level: 'error', text: message ?? 'send failed', seq: ++noticeSeq }
    emit(noticeSubs)
    emit(stateSubs)
  }
  return { calls, shell, input, session, sessions, conversation, snapshot, settle, emitSession: () => emit(sessionSubs) }
}

const fetchLog = []
let transcript = { ok: true, sessionId: 'desk-s1', rows: [], cursor: 0, state: { running: false } }
globalThis.fetch = /** @type {any} */ (async (url, init = {}) => {
  fetchLog.push({ url: String(url), method: init.method ?? 'GET', body: typeof init.body === 'string' ? JSON.parse(init.body) : null })
  const path = String(url)
  if (path.startsWith('/api/comfyui/desk/transcript')) {
    return { ok: true, json: async () => transcript }
  }
  if (path === '/api/comfyui/desk' && init.method === 'POST') {
    return { ok: true, json: async () => ({ ok: true, sessionId: 'desk-new-9' }) }
  }
  return { ok: true, json: async () => ({ ok: true, current: false }) }
})

try {
  // Apply binds deskCtx and deskT so deskRemote('session') resolves.
  mod.apply(fakeContext().ctx)

  // Suggested questions are local drafts, never a submission or a change to the shared input.
  {
    const native = fakeNative()
    mod.apply(fakeContext({ sessions: native.sessions, conversation: native.conversation }).ctx)
    const props = { ...makeProps(), context: 'connection' }
    const render = () => hookRunner.render(mod.__ops.AssistantDock, props)
    const options = () => elementNodes(render()).filter(node => node.props.className === 'dsh-comfyui-suggestion')
    render()
    await hookRunner.flush()
    assert.deepEqual(options().map(node => nodeText(node)), [t('suggestConnect')])
    props.context = 'blank'
    assert.deepEqual(options().map(node => nodeText(node)), [t('suggestBrowse')])
    props.context = 'workflow'
    assert.deepEqual(options().map(node => nodeText(node)), [t('suggestExplain'), t('suggestCheck'), t('suggestTune')])
    options()[0].props.onClick()
    await hookRunner.flush()
    const input = () => findNode(render(), node => node.type === 'textarea')
    assert.equal(input().props.value, t('draftExplain'))
    assert.equal(options().length, 0)
    props.context = 'connection'
    assert.equal(input().props.value, t('draftExplain'), 'connection changes preserve work in progress')
    props.draftRef.current('selected run')
    assert.equal(input().props.value, `${t('draftExplain')}\nselected run`)
    assert.deepEqual(native.calls.submit, [])
    assert.deepEqual(native.calls.setDraft, [])
    assert.ok(!fetchLog.some(entry => entry.method === 'POST'))
    hookRunner.unmount()
  }

  // 1. Effort selector: projection `{ next, lastUsed }` wins `next`, `off` hidden for official provider.
  {
    const { ctx, selectCalls, session } = fakeContext()
    mod.apply({ ...ctx })
    const props = makeProps()
    let tree = hookRunner.render(mod.__ops.AssistantDock, props)
    await hookRunner.flush()
    const chip = elementNodes(hookRunner.render(mod.__ops.AssistantDock, props))
      .find(node => node.props?.['data-kind'] === 'model')
    assert.ok(chip, 'model chip renders')
    assert.equal(nodeText(chip), 'DeepSeek FlashHigh', 'chip shows catalog model name and raw effort name')
    assert.equal(chip.props.title, 'DeepSeek Flash · High', 'chip title separates model and effort like ModelSelect')
    assert.ok(!nodeText(chip).includes('高'), 'effort label is never a translated 高')

    chip.props.onClick()
    await hookRunner.flush()
    await hookRunner.flush()
    tree = hookRunner.render(mod.__ops.AssistantDock, props)
    const menu = () => findNode(hookRunner.render(mod.__ops.AssistantDock, props), node => node.props?.role === 'menu' && node.props?.['aria-label'] === '模型与推理等级')
    assert.ok(menu(), 'model menu opens with role=menu and ModelSelect aria label')
    const cells = elementNodes(menu()).filter(node => node.props?.role === 'menuitem')
    assert.equal(cells.length, 2, 'root pane shows Model and Effort cells')
    assert.equal(nodeText(cells[0]), '模型DeepSeek Flash')
    assert.equal(nodeText(cells[1]), '推理等级High')

    cells[1].props.onClick()
    await hookRunner.flush()
    const effortOptions = elementNodes(menu()).filter(node => node.props?.role === 'menuitemradio')
    assert.deepEqual(effortOptions.map(option => nodeText(option)), ['Low', 'High', 'Max'], 'effort pane shows raw catalog names with off hidden')
    assert.deepEqual(effortOptions.map(option => option.props['aria-checked']), ['false', 'true', 'false'])
    const maxOption = effortOptions.find(option => nodeText(option) === 'Max')
    maxOption.props.onClick()
    await hookRunner.flush()
    assert.deepEqual(selectCalls, [{
      sessionId: 'desk-s1', provider: 'deepseek-official', model: 'deepseek-flash', reasoningEffort: 'max',
    }], 'effort click calls session.selectModel with reasoningEffort')

    const chipAfter = elementNodes(hookRunner.render(mod.__ops.AssistantDock, props)).find(node => node.props?.['data-kind'] === 'model')
    assert.equal(nodeText(chipAfter), 'DeepSeek FlashMax', 'chip updates to chosen effort')
    assert.equal(chipAfter.props.title, 'DeepSeek Flash · Max')
    assert.equal(menu(), undefined, 'menu closes after choosing an effort, like ModelSelect')

    // Root -> Model pane -> pick another model closes the menu without effort override.
    chipAfter.props.onClick()
    await hookRunner.flush()
    await hookRunner.flush()
    const modelCell = elementNodes(menu()).find(node => node.props?.role === 'menuitem')
    modelCell.props.onClick()
    await hookRunner.flush()
    const modelOptions = elementNodes(menu()).filter(node => node.props?.role === 'menuitemradio')
    assert.deepEqual(modelOptions.map(option => nodeText(option)), [
      'DeepSeek Flash', 'DeepSeek Pro', 'DeepSeek Lite', 'DeepSeek Vision', 'DeepSeek Coder',
    ], 'model pane lists catalog model names')
    assert.equal(modelOptions[0].props['aria-checked'], 'true')
    modelOptions[0].props.onClick()
    await hookRunner.flush()
    assert.equal(selectCalls.length, 1, 're-choosing the current model closes without an RPC')
    assert.equal(menu(), undefined, 'model menu closes after re-choosing current model')

    // Model search (>4 models): ArrowDown highlights the next model and Enter
    // selects it with its provider; a no-match Enter is swallowed (no form
    // submit); Tab picks the highlighted model like DSH's ModelSelect.
    const reopenModelPane = async () => {
      const chipNow = elementNodes(hookRunner.render(mod.__ops.AssistantDock, props))
        .find(node => node.props?.['data-kind'] === 'model')
      chipNow.props.onClick()
      await hookRunner.flush()
      await hookRunner.flush()
      const rootCell = elementNodes(menu()).find(node => node.props?.role === 'menuitem')
      rootCell.props.onClick()
      await hookRunner.flush()
      const pane = hookRunner.render(mod.__ops.AssistantDock, props)
      const search = elementNodes(pane).find(node => node.props?.role === 'searchbox')
      assert.ok(search, 'search box renders when the catalog has more than 4 models')
      search.props.ref.current = search
      const container = menu()
      container.props.ref.current = { querySelectorAll: () => [{}] }
      return { pane, search }
    }
    const pressMenuKey = (key, target) => {
      let prevented = false
      const event = {
        key,
        shiftKey: false,
        nativeEvent: {},
        target,
        preventDefault() { prevented = true },
        stopPropagation() {},
      }
      elementNodes(menu()).find(node => node.props?.onKeyDown)?.props.onKeyDown(event)
      return { get prevented() { return prevented } }
    }

    {
      const { search } = await reopenModelPane()
      pressMenuKey('ArrowDown', search)
      await hookRunner.flush()
      const enter = pressMenuKey('Enter', search)
      await hookRunner.flush()
      assert.equal(enter.prevented, true, 'search Enter prevents the form submit')
      assert.deepEqual(selectCalls.at(-1), {
        sessionId: 'desk-s1', provider: 'deepseek-official', model: 'deepseek-pro',
      }, 'search Enter selects the highlighted model with its real provider')
      assert.equal(menu(), undefined, 'search Enter closes the menu on success')
    }
    {
      const { search } = await reopenModelPane()
      const selectCount = selectCalls.length
      const beforeInput = hookRunner.render(mod.__ops.AssistantDock, props)
      const box = elementNodes(beforeInput).find(node => node.props?.role === 'searchbox')
      box.props.onChange({ target: { value: 'no-such-model' } })
      await hookRunner.flush()
      const pane = hookRunner.render(mod.__ops.AssistantDock, props)
      assert.ok(elementNodes(pane).some(node => node.props?.className === 'dsh-comfyui-dock-menu-empty'), 'search empty state renders')
      const enter = pressMenuKey('Enter', search)
      await hookRunner.flush()
      assert.equal(enter.prevented, true, 'no-match search Enter still prevents implicit form submission')
      assert.equal(selectCalls.length, selectCount, 'no-match search Enter does not select a model')
      assert.ok(menu(), 'menu stays open on an empty search')

      const clearBox = elementNodes(hookRunner.render(mod.__ops.AssistantDock, props)).find(node => node.props?.role === 'searchbox')
      clearBox.props.onChange({ target: { value: 'Coder' } })
      await hookRunner.flush()
      const tab = pressMenuKey('Tab', search)
      await hookRunner.flush()
      assert.equal(tab.prevented, true, 'Tab in the search box is handled')
      assert.deepEqual(selectCalls.at(-1), {
        sessionId: 'desk-s1', provider: 'deepseek-official', model: 'deepseek-coder',
      }, 'Tab in search picks the highlighted model like ModelSelect')
      assert.equal(menu(), undefined, 'Tab selection closes the menu')
    }

    // A delayed selection belongs to the old session, even if both use the same provider.
    /** @type {(reply: any) => void} */
    let finishSelection = () => assert.fail('model selection was not started')
    session.selectModel = () => new Promise(resolve => { finishSelection = resolve })
    const { pane } = await reopenModelPane()
    elementNodes(pane).find(node => node.props?.role === 'menuitemradio' && nodeText(node) === 'DeepSeek Pro').props.onClick()
    const switched = { ...props, sessionId: 'desk-s2' }
    hookRunner.render(mod.__ops.AssistantDock, switched)
    await hookRunner.flush()
    finishSelection({ ok: true, value: { selected: { provider: 'deepseek-official', model: 'deepseek-pro' } } })
    await hookRunner.flush()
    const current = hookRunner.render(mod.__ops.AssistantDock, switched)
    assert.equal(nodeText(findNode(current, node => node.props?.['data-kind'] === 'model')), 'DeepSeek FlashHigh')
    hookRunner.unmount()
  }

  // 2. New session button: POSTs action=new, adopts returned session, never touches the canvas or tabs.
  {
    const { ctx } = fakeContext()
    mod.apply({ ...ctx })
    const props = makeProps()
    let tree = hookRunner.render(mod.__ops.AssistantDock, props)
    await hookRunner.flush()
    tree = hookRunner.render(mod.__ops.AssistantDock, props)
    const newButton = elementNodes(tree).find(node => node.props?.className?.includes('dsh-comfyui-dock-new'))
    assert.ok(newButton, 'New session button renders')

    fetchLog.length = 0
    newButton.props.onClick()
    await hookRunner.flush()
    assert.deepEqual(props.sessions, ['desk-new-9'], 'onSession receives the new session id')
    const posts = fetchLog.filter(entry => entry.method === 'POST')
    assert.deepEqual(posts, [{
      url: '/api/comfyui/desk', method: 'POST', body: { action: 'new' },
    }], 'New session posts only action=new and no workflow canvas')

    // With an unsent draft and a cancelled confirm, no request goes out.
    const input = elementNodes(hookRunner.render(mod.__ops.AssistantDock, props))
      .find(node => node.type === 'textarea')
    assert.ok(input, 'composer textarea renders')
    input.props.onChange({ target: { value: 'draft not sent' } })
    await hookRunner.flush()
    confirmAnswers.push(false)
    fetchLog.length = 0
    const buttonAgain = elementNodes(hookRunner.render(mod.__ops.AssistantDock, props))
      .find(node => node.props?.className?.includes('dsh-comfyui-dock-new'))
    buttonAgain.props.onClick()
    await hookRunner.flush()
    assert.equal(confirmCalls.length, 1, 'unsent draft prompts for confirmation')
    assert.deepEqual(fetchLog.filter(entry => entry.method === 'POST'), [], 'cancelled confirm skips POST')
  }

  // 3. Native input machine: a clean shared shell receives the line, the dock
  //    clears its draft only after submitting, and a failure notice restores it.
  {
    hookRunner.unmount()
    const native = fakeNative()
    const { ctx } = fakeContext({ sessions: native.sessions, conversation: native.conversation })
    mod.apply({ ...ctx })
    transcript = { ok: true, sessionId: 'desk-s1', rows: [], cursor: 0, state: { running: false } }
    const props = makeProps()
    let tree = hookRunner.render(mod.__ops.AssistantDock, props)
    await hookRunner.flush()
    tree = hookRunner.render(mod.__ops.AssistantDock, props)
    assert.deepEqual(native.calls.retain, [{ sessionId: 'desk-s1', options: { source: 'comfyuiDesk' } }], 'dock retains the desk session')

    fetchLog.length = 0
    findNode(tree, node => node.type === 'textarea').props.onChange({ target: { value: 'hi there' } })
    await hookRunner.flush()
    tree = hookRunner.render(mod.__ops.AssistantDock, props)
    findNode(tree, node => node.type === 'form').props.onSubmit({ preventDefault() {} })
    await hookRunner.flush()
    assert.deepEqual(native.calls.setDraft, ['hi there'], 'clean shell receives the dock line')
    assert.deepEqual(native.calls.submit, [{ mode: 'queue', source: 'enter' }], 'native submit uses the queue mode')
    assert.deepEqual(fetchLog.filter(entry => entry.url === '/api/comfyui/desk/chat'), [], 'native send does not call the HTTP bridge')
    tree = hookRunner.render(mod.__ops.AssistantDock, props)
    assert.equal(findNode(tree, node => node.type === 'textarea').props.value, '', 'dock draft clears after the native submit')

    native.settle(false, 'network down')
    await hookRunner.flush()
    tree = hookRunner.render(mod.__ops.AssistantDock, props)
    assert.equal(findNode(tree, node => node.type === 'textarea').props.value, 'hi there', 'error notice restores the failed line')
    assert.ok(byClass(tree, 'dsh-comfyui-dock-error'), 'error notice surfaces in the dock')
    assert.ok(nodeText(byClass(tree, 'dsh-comfyui-dock-error')).includes('network down'), 'error message comes from the notice')

    // The failed line stays in the shell as a draft; retry submits it again.
    byClass(tree, 'dsh-comfyui-dock-retry').props.onClick()
    await hookRunner.flush()
    assert.equal(native.calls.submit.length, 2, 'retry submits the retained line again')
    assert.deepEqual(native.calls.setDraft, ['hi there'], 'retry does not rewrite an identical shell draft')
    native.settle(true)
    await hookRunner.flush()
    tree = hookRunner.render(mod.__ops.AssistantDock, props)
    assert.equal(findNode(tree, node => node.type === 'textarea').props.value, '', 'retry success clears the draft')
    assert.equal(byClass(tree, 'dsh-comfyui-dock-error'), undefined, 'retry success clears the error')
    hookRunner.unmount()
  }

  // 4. DSH submit policy: no separate queue/steer button; `busyEnter` chooses
  //    plain Enter, Ctrl/Cmd+Enter flips queue/steer (and steers the whole queue
  //    on an empty draft), and pending steering rows are labelled steering.
  {
    hookRunner.unmount()
    const native = fakeNative()
    const busyEnter = busyEnterSlots('queue')
    const { ctx } = fakeContext({ sessions: native.sessions, conversation: native.conversation, slots: busyEnter.slots })
    mod.apply({ ...ctx })
    transcript = { ok: true, sessionId: 'desk-s1', rows: [], cursor: 0, state: { running: true, cursor: 1, queue: [] } }
    const props = makeProps()
    let tree = hookRunner.render(mod.__ops.AssistantDock, props)
    await hookRunner.flush()
    tree = hookRunner.render(mod.__ops.AssistantDock, props)
    assert.equal(byClass(tree, 'dsh-comfyui-dock-mode'), undefined, 'no separate queue/steer toggle button renders')
    assert.equal(byClass(tree, 'dsh-comfyui-dock-menu-option'), undefined, 'no mode menu rows render')
    // busyEnter = queue: plain Enter queues; the send button names Queue message once text is entered.
    findNode(tree, node => node.type === 'textarea').props.onChange({ target: { value: 'queued this' } })
    await hookRunner.flush()
    tree = hookRunner.render(mod.__ops.AssistantDock, props)
    assert.equal(byClass(tree, 'dsh-comfyui-send').props['aria-label'], '排队发送', 'send button names busyEnter queue while running')
    findNode(tree, node => node.type === 'form').props.onSubmit({ preventDefault() {} })
    await hookRunner.flush()
    assert.deepEqual(native.calls.submit.at(-1), { mode: 'queue', source: 'enter' }, 'plain Enter queues when busyEnter is queue')
    native.settle(true)
    await hookRunner.flush()

    // Ctrl/Cmd+Enter on a non-empty draft steers when busyEnter is queue.
    findNode(tree, node => node.type === 'textarea').props.onChange({ target: { value: 'steer this' } })
    await hookRunner.flush()
    tree = hookRunner.render(mod.__ops.AssistantDock, props)
    tree && findNode(tree, node => node.type === 'textarea').props.onKeyDown({
      key: 'Enter', shiftKey: false, ctrlKey: true, nativeEvent: {}, preventDefault() {}, currentTarget: { form: { requestSubmit() {} } },
    })
    await hookRunner.flush()
    assert.deepEqual(native.calls.submit.at(-1), { mode: 'steer', source: 'enter' }, 'Ctrl+Enter steers when busyEnter is queue')

    native.snapshot.pendingSubmissions = [{ requestId: 'req-1', placement: 'steering', text: 'steer this' }]
    native.emitSession()
    native.settle(true)
    await hookRunner.flush()
    tree = hookRunner.render(mod.__ops.AssistantDock, props)
    const steeringPending = byStatus(tree, 'steering')
    assert.ok(steeringPending, 'pending steering submission renders as a steering row')
    assert.ok(nodeText(steeringPending).includes('插队中…'), 'pending steering row uses the steering label')
    assert.ok(!nodeText(steeringPending).includes('已排队'), 'pending steering row is not labelled queued')

    // Live busyEnter setting flip to steer: plain Enter steers, Ctrl/Cmd+Enter queues.
    busyEnter.set('steer')
    await hookRunner.flush()
    tree = hookRunner.render(mod.__ops.AssistantDock, props)
    findNode(tree, node => node.type === 'textarea').props.onChange({ target: { value: 'quick steer' } })
    await hookRunner.flush()
    tree = hookRunner.render(mod.__ops.AssistantDock, props)
    assert.equal(byClass(tree, 'dsh-comfyui-send').props['aria-label'], '插话发送', 'send button names Steer when busyEnter is steer')
    findNode(tree, node => node.type === 'form').props.onSubmit({ preventDefault() {} })
    await hookRunner.flush()
    assert.deepEqual(native.calls.submit.at(-1), { mode: 'steer', source: 'enter' }, 'plain Enter steers when busyEnter is steer')
    native.settle(true)
    await hookRunner.flush()
    findNode(hookRunner.render(mod.__ops.AssistantDock, props), node => node.type === 'textarea').props.onChange({ target: { value: 'queue instead' } })
    await hookRunner.flush()
    findNode(hookRunner.render(mod.__ops.AssistantDock, props), node => node.type === 'textarea').props.onKeyDown({
      key: 'Enter', shiftKey: false, ctrlKey: true, metaKey: true, nativeEvent: {}, preventDefault() {}, currentTarget: { form: { requestSubmit() {} } },
    })
    await hookRunner.flush()
    assert.deepEqual(native.calls.submit.at(-1), { mode: 'queue', source: 'enter' }, 'Ctrl+Enter queues when busyEnter is steer')
    native.settle(true)
    await hookRunner.flush()

    // Empty draft + Ctrl/Cmd+Enter steers all queued messages (native shell `steerQueue`).
    native.input.steerQueue = () => { native.calls.steerQueue = (native.calls.steerQueue ?? 0) + 1 }
    transcript = {
      ok: true,
      sessionId: 'desk-s1',
      rows: [],
      cursor: 1,
      state: { running: true, cursor: 1, queue: [{ id: 'm-q', rpcId: 'rpc-q', placement: 'queued', content: [{ type: 'text', text: 'waiting' }] }] },
    }
    hookRunner.unmount()
    tree = hookRunner.render(mod.__ops.AssistantDock, props)
    await hookRunner.flush()
    tree = hookRunner.render(mod.__ops.AssistantDock, props)
    const area = findNode(tree, node => node.type === 'textarea')
    assert.equal(area.props.placeholder, 'Cmd/Ctrl+Enter 插话发送全部排队消息', 'placeholder shows steerQueue hint when queue can be steered')
    area.props.onKeyDown({
      key: 'Enter', shiftKey: false, ctrlKey: true, nativeEvent: {}, preventDefault() {}, currentTarget: { form: { requestSubmit() {} } },
    })
    await hookRunner.flush()
    assert.equal(native.calls.steerQueue, 1, 'empty-draft Ctrl+Enter calls native input.steerQueue()')
    delete native.input.steerQueue
    // Without the native shell method, the same gesture updates each queued item.
    findNode(hookRunner.render(mod.__ops.AssistantDock, props), node => node.type === 'textarea').props.onKeyDown({
      key: 'Enter', shiftKey: false, ctrlKey: true, nativeEvent: {}, preventDefault() {}, currentTarget: { form: { requestSubmit() {} } },
    })
    await hookRunner.flush()
    assert.deepEqual(native.calls.updateQueue, [{ itemId: 'm-q', action: { kind: 'steer' } }], 'empty-draft Ctrl+Enter steers queued items via updateQueue')
    hookRunner.unmount()
  }

  // 5. Queue rows: steering rows are not labelled queued, queue edits route to
  //    session.updateQueue, and stop calls the native cancel.
  {
    hookRunner.unmount()
    const native = fakeNative()
    const { ctx } = fakeContext({ sessions: native.sessions, conversation: native.conversation })
    mod.apply({ ...ctx })
    transcript = {
      ok: true,
      sessionId: 'desk-s1',
      rows: [],
      cursor: 1,
      state: {
        running: true,
        cursor: 1,
        queue: [
          { id: 'msg-1', rpcId: 'rpc-1', placement: 'queued', content: [{ type: 'text', text: 'queued line' }] },
          { id: 'msg-2', rpcId: 'rpc-2', placement: 'steering', content: [{ type: 'text', text: 'steer line' }] },
        ],
      },
    }
    const props = makeProps()
    let tree = hookRunner.render(mod.__ops.AssistantDock, props)
    await hookRunner.flush()
    tree = hookRunner.render(mod.__ops.AssistantDock, props)
    const queuedRow = byStatus(tree, 'queued')
    const steeringRow = byStatus(tree, 'steering')
    assert.ok(queuedRow && steeringRow, 'both queue rows render')
    assert.ok(nodeText(queuedRow).includes('已排队'), 'queued row is labelled queued')
    assert.ok(nodeText(steeringRow).includes('插队中…'), 'steering row keeps its steering label')
    assert.ok(!nodeText(steeringRow).includes('已排队'), 'steering row is not labelled queued')
    const rowButtons = row => elementNodes(row).filter(node => node.props?.className === 'dsh-comfyui-dock-queue-action')
    assert.deepEqual(rowButtons(queuedRow).map(nodeText), ['编辑', '插队', '移除'])
    assert.deepEqual(rowButtons(steeringRow).map(nodeText), ['编辑', '移除'], 'steering rows offer no steer action')

    rowButtons(queuedRow).find(node => nodeText(node) === '插队').props.onClick()
    await hookRunner.flush()
    assert.deepEqual(native.calls.updateQueue[0], { itemId: 'msg-1', action: { kind: 'steer' } }, 'queue steer calls updateQueue')

    rowButtons(queuedRow).find(node => nodeText(node) === '编辑').props.onClick()
    await hookRunner.flush()
    assert.deepEqual(native.calls.updateQueue[1], { itemId: 'msg-1', action: { kind: 'remove' } }, 'queue edit removes the item')
    tree = hookRunner.render(mod.__ops.AssistantDock, props)
    assert.equal(findNode(tree, node => node.type === 'textarea').props.value, 'queued line', 'edited line returns to the composer')
    rowButtons(byStatus(tree, 'steering')).find(node => nodeText(node) === '移除').props.onClick()
    await hookRunner.flush()
    assert.deepEqual(native.calls.updateQueue[2], { itemId: 'msg-2', action: { kind: 'remove' } }, 'queue remove calls updateQueue')

    // Clear the composer so the stop button replaces send while running.
    tree = hookRunner.render(mod.__ops.AssistantDock, props)
    findNode(tree, node => node.type === 'textarea').props.onChange({ target: { value: '' } })
    await hookRunner.flush()
    tree = hookRunner.render(mod.__ops.AssistantDock, props)
    const stop = findNode(tree, node => node.props?.['data-stop'] === true)
    assert.ok(stop, 'stop button renders while running with an empty composer')
    stop.props.onClick()
    await hookRunner.flush()
    assert.equal(native.calls.cancel, 1, 'stop uses the native session cancel')
    hookRunner.unmount()
  }

  // 6. A shell holding the user's own draft or attachments is never touched:
  //    the dock falls back to the HTTP bridge instead of overwriting it.
  {
    for (const spawn of [{ draft: 'native draft in progress' }, { draft: '', attachmentIds: ['att-1'] }]) {
      hookRunner.unmount()
      const native = fakeNative(spawn)
      const { ctx } = fakeContext({ sessions: native.sessions, conversation: native.conversation })
      mod.apply({ ...ctx })
      transcript = { ok: true, sessionId: 'desk-s1', rows: [], cursor: 0, state: { running: false } }
      fetchLog.length = 0
      const props = makeProps()
      let tree = hookRunner.render(mod.__ops.AssistantDock, props)
      await hookRunner.flush()
      tree = hookRunner.render(mod.__ops.AssistantDock, props)
      findNode(tree, node => node.type === 'textarea').props.onChange({ target: { value: 'dock line' } })
      await hookRunner.flush()
      tree = hookRunner.render(mod.__ops.AssistantDock, props)
      findNode(tree, node => node.type === 'form').props.onSubmit({ preventDefault() {} })
      await hookRunner.flush()
      assert.deepEqual(native.calls.setDraft, [], 'dirty shell draft is not overwritten')
      assert.deepEqual(native.calls.submit, [], 'dirty shell is not submitted')
      const chat = fetchLog.find(entry => entry.url === '/api/comfyui/desk/chat')
      assert.ok(chat, 'dirty shell falls back to the HTTP bridge')
      assert.equal(chat.body.message, 'dock line')
      assert.equal(chat.body.mode, 'queue')
      assert.equal(native.shell.draft, spawn.draft ?? '', 'shell draft stays untouched')
      hookRunner.unmount()
    }
  }

  // 7. `/` catalog: a catalog command runs through commands.execute, any other
  //    `/name` line stays a prompt (the Host expands a skill), and a second
  //    Enter while the lazy catalog read is in flight never submits twice.
  {
    hookRunner.unmount()
    const native = fakeNative()
    const executed = []
    const skillsListed = []
    const commands = {
      list: async () => ({
        ok: true,
        value: [
          { name: 'compact', description: 'Compact history' },
          { name: 'goal', description: 'Set the goal', input: { hint: 'text' } },
        ],
      }),
      execute: async (sessionId, command, args) => {
        executed.push({ sessionId, command, args })
        return { ok: true, value: { result: { kind: 'ok', text: 'compacted' } } }
      },
    }
    const skills = {
      list: async payload => {
        skillsListed.push(payload)
        return {
          ok: true,
          value: { skills: [{ name: 'comfyui-panel', description: 'Work with the panel', modelInvocable: true }] },
        }
      },
    }
    const { ctx } = fakeContext({ sessions: native.sessions, conversation: native.conversation, commands, skills })
    mod.apply({ ...ctx })
    transcript = { ok: true, sessionId: 'desk-s1', rows: [], cursor: 0, state: { running: false } }
    fetchLog.length = 0
    const props = makeProps()
    let tree = hookRunner.render(mod.__ops.AssistantDock, props)
    await hookRunner.flush()
    assert.ok(skillsListed.some(call => call?.sessionId === 'desk-s1'), 'the dock reads the skills with the session id')

    // A known catalog command is claimed and executed, not sent as a prompt.
    findNode(tree, node => node.type === 'textarea').props.onChange({ target: { value: '/compact' } })
    await hookRunner.flush()
    tree = hookRunner.render(mod.__ops.AssistantDock, props)
    findNode(tree, node => node.type === 'form').props.onSubmit({ preventDefault() {} })
    await hookRunner.flush()
    assert.deepEqual(executed, [{ sessionId: 'desk-s1', command: '/compact', args: [] }], 'a catalog command runs through commands.execute')
    assert.deepEqual(native.calls.submit, [], 'a catalog command is not sent as a prompt')
    assert.equal(findNode(hookRunner.render(mod.__ops.AssistantDock, props), node => node.type === 'textarea').props.value, '', 'the command draft clears after it runs')

    // A skill name is not a command: the line stays a prompt for the Host.
    tree = hookRunner.render(mod.__ops.AssistantDock, props)
    findNode(tree, node => node.type === 'textarea').props.onChange({ target: { value: '/comfyui-panel do it' } })
    await hookRunner.flush()
    tree = hookRunner.render(mod.__ops.AssistantDock, props)
    findNode(tree, node => node.type === 'form').props.onSubmit({ preventDefault() {} })
    await hookRunner.flush()
    assert.deepEqual(native.calls.setDraft, ['/comfyui-panel do it'], 'a skill line is handed to the prompt input')
    assert.deepEqual(native.calls.submit, [{ mode: 'queue', source: 'enter' }], 'a skill line goes through the prompt path')
    assert.equal(executed.length, 1, 'a skill line never calls commands.execute')
    assert.deepEqual(fetchLog.filter(entry => entry.url === '/api/comfyui/desk/chat'), [], 'the native path does not post to the HTTP bridge')

    // `/` lists the session's skills with their descriptions.
    findNode(tree, node => node.type === 'textarea').props.onChange({ target: { value: '/' } })
    await hookRunner.flush()
    tree = hookRunner.render(mod.__ops.AssistantDock, props)
    const rows = elementNodes(tree).filter(node => node.props?.className === 'dsh-comfyui-dock-menu-item')
    const skillRow = rows.find(row => nodeText(row).includes('comfyui-panel'))
    assert.ok(skillRow, 'the `/` menu lists the session skill')
    assert.ok(nodeText(skillRow).includes('Work with the panel'), 'the skill row shows its description')
    const skillDetail = elementNodes(skillRow).find(node => node.props?.className === 'dsh-comfyui-dock-menu-detail')
    assert.equal(skillDetail?.props?.title, 'Work with the panel', 'the full description stays in the title')

    // A /name Enter while the catalog has not answered yet must not submit
    // twice: the second line waits for the same catalog read.
    hookRunner.unmount()
    const slowNative = fakeNative()
    const executedSlow = []
    const pending = []
    const slowCommands = {
      list: () => new Promise(resolve => {
        pending.push(() => resolve({ ok: true, value: [{ name: 'compact', description: 'Compact history' }] }))
      }),
      execute: async (sessionId, command, args) => {
        executedSlow.push({ sessionId, command, args })
        return { ok: true, value: { result: { kind: 'ok', text: 'compacted' } } }
      },
    }
    const { ctx: slowCtx } = fakeContext({ sessions: slowNative.sessions, conversation: slowNative.conversation, commands: slowCommands, skills: null })
    mod.apply({ ...slowCtx })
    transcript = { ok: true, sessionId: 'desk-s1', rows: [], cursor: 0, state: { running: false } }
    const slowProps = makeProps()
    let slowTree = hookRunner.render(mod.__ops.AssistantDock, slowProps)
    await hookRunner.flush()
    findNode(slowTree, node => node.type === 'textarea').props.onChange({ target: { value: '/compact' } })
    await hookRunner.flush()
    slowTree = hookRunner.render(mod.__ops.AssistantDock, slowProps)
    assert.equal(nodeText(byClass(slowTree, 'dsh-comfyui-dock-menu-empty')), t('slashLoading'), 'the menu shows loading while the first catalog read is pending')
    findNode(slowTree, node => node.type === 'form').props.onSubmit({ preventDefault() {} })
    findNode(slowTree, node => node.type === 'form').props.onSubmit({ preventDefault() {} })
    for (const release of pending.splice(0)) release()
    await hookRunner.flush()
    assert.deepEqual(executedSlow, [{ sessionId: 'desk-s1', command: '/compact', args: [] }], 'a second Enter during the catalog wait does not execute twice')
    hookRunner.unmount()
  }

  // 8. Arrow keys keep the highlighted `/` row inside the menu's own viewport:
  //    focus stays in the textarea, so the browser never scrolls it for us.
  {
    hookRunner.unmount()
    const native = fakeNative()
    const commands = {
      list: async () => ({
        ok: true,
        value: [
          { name: 'compact', description: 'Compact history' },
          { name: 'goal', description: 'Set the goal' },
          { name: 'help', description: 'Show help' },
        ],
      }),
      execute: async () => ({ ok: true, value: { result: { kind: 'ok', text: '' } } }),
    }
    const skills = { list: async () => ({ ok: true, value: { skills: [] } }) }
    const { ctx } = fakeContext({ sessions: native.sessions, conversation: native.conversation, commands, skills })
    mod.apply({ ...ctx })
    transcript = { ok: true, sessionId: 'desk-s1', rows: [], cursor: 0, state: { running: false } }
    const props = makeProps()
    let tree = hookRunner.render(mod.__ops.AssistantDock, props)
    await hookRunner.flush()
    findNode(tree, node => node.type === 'textarea').props.onChange({ target: { value: '/' } })
    await hookRunner.flush()
    tree = hookRunner.render(mod.__ops.AssistantDock, props)
    const menuNode = findNode(tree, node => node.props?.className === 'dsh-comfyui-dock-menu')
    assert.ok(menuNode, 'the `/` menu renders')

    // Viewport 100..200; the active row is placed below it, then above it.
    const rowRect = { top: 0, bottom: 0 }
    const menu = {
      scrollTop: 0,
      querySelector: selector => (selector === '[data-selected="true"]' ? { getBoundingClientRect: () => rowRect } : null),
      getBoundingClientRect: () => ({ top: 100, bottom: 200 }),
    }
    menuNode.props.ref.current = menu
    const pressArrow = async key => {
      const current = hookRunner.render(mod.__ops.AssistantDock, props)
      findNode(current, node => node.type === 'textarea').props.onKeyDown({
        key, shiftKey: false, nativeEvent: {}, preventDefault() {}, stopPropagation() {},
      })
      await hookRunner.flush()
    }

    Object.assign(rowRect, { top: 220, bottom: 246 })
    await pressArrow('ArrowDown')
    assert.equal(menu.scrollTop, 46, 'a row below the menu scrolls it down by the overflow')
    Object.assign(rowRect, { top: 60, bottom: 86 })
    await pressArrow('ArrowDown')
    assert.equal(menu.scrollTop, 6, 'a row above the menu scrolls it up by the overflow')
    Object.assign(rowRect, { top: 120, bottom: 146 })
    await pressArrow('ArrowDown')
    assert.equal(menu.scrollTop, 6, 'an already visible row leaves the scroll offset alone')
    hookRunner.unmount()
  }
} finally {
  hookRunner.unmount()
  globalThis.window = prevWindow
  if (prevDocument === undefined) delete globalThis.document
  else globalThis.document = prevDocument
  globalThis.fetch = prevFetch
  if (prevRaf === undefined) delete globalThis.requestAnimationFrame
  else globalThis.requestAnimationFrame = prevRaf
}

console.log('dock-hooks test passed')
