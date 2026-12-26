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
      if (name === 'sessions') return overrides.sessions ?? null
      if (name === 'conversation') return overrides.conversation ?? null
      return null
    },
    locale: { bind: () => t, register: () => () => {} },
    effect: fn => fn(),
    slots: { inject: (_name, fn) => fn(), register: () => {} },
  }
  return { ctx, selectCalls, session, setProjection: value => { projection = value } }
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

  // 1. Effort selector: projection `{ next, lastUsed }` wins `next`, `off` hidden for official provider.
  {
    const { ctx, selectCalls } = fakeContext()
    mod.apply({ ...ctx })
    const props = makeProps()
    let tree = hookRunner.render(mod.__ops.AssistantDock, props)
    await hookRunner.flush()
    const chip = elementNodes(hookRunner.render(mod.__ops.AssistantDock, props))
      .find(node => node.props?.['data-kind'] === 'model')
    assert.ok(chip, 'model chip renders')
    assert.equal(nodeText(chip), 'deepseek-flash · 高', 'chip shows model · effort from projected next')

    chip.props.onClick()
    await hookRunner.flush()
    tree = hookRunner.render(mod.__ops.AssistantDock, props)
    const options = elementNodes(tree).filter(node => node.props?.className === 'dsh-comfyui-effort-option')
    // Official provider hides `off`: choices are 低 / 高 / 极高 (default effort only).
    assert.deepEqual(options.map(option => nodeText(option)), ['低', '高', '极高'])
    const maxOption = options.find(option => nodeText(option) === '极高')
    assert.ok(maxOption, 'max effort option rendered')
    maxOption.props.onClick()
    await hookRunner.flush()
    assert.deepEqual(selectCalls, [{
      sessionId: 'desk-s1', provider: 'deepseek-official', model: 'deepseek-flash', reasoningEffort: 'max',
    }], 'effort click calls session.selectModel with reasoningEffort')

    tree = hookRunner.render(mod.__ops.AssistantDock, props)
    const chipAfter = elementNodes(tree).find(node => node.props?.['data-kind'] === 'model')
    assert.equal(nodeText(chipAfter), 'deepseek-flash · 极高', 'chip updates to chosen effort')
    const stillOpen = elementNodes(tree).filter(node => node.props?.className === 'dsh-comfyui-effort-option')
    assert.equal(stillOpen.length, 3, 'model menu stays open after picking an effort')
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

  // 4. Steering: while the turn runs, the mode toggle and Ctrl/Cmd+Enter send
  //    with mode steer, and pending steering rows are labelled steering.
  {
    hookRunner.unmount()
    const native = fakeNative()
    const { ctx } = fakeContext({ sessions: native.sessions, conversation: native.conversation })
    mod.apply({ ...ctx })
    transcript = { ok: true, sessionId: 'desk-s1', rows: [], cursor: 0, state: { running: true, cursor: 1, queue: [] } }
    const props = makeProps()
    let tree = hookRunner.render(mod.__ops.AssistantDock, props)
    await hookRunner.flush()
    tree = hookRunner.render(mod.__ops.AssistantDock, props)
    const mode = byClass(tree, 'dsh-comfyui-dock-mode')
    assert.ok(mode, 'mode toggle renders')
    assert.equal(mode.props.disabled, false, 'mode toggle enables while running')
    assert.equal(mode.props['data-mode'], 'queue', 'queue is the default mode')
    mode.props.onClick()
    await hookRunner.flush()
    tree = hookRunner.render(mod.__ops.AssistantDock, props)
    assert.equal(byClass(tree, 'dsh-comfyui-dock-mode').props['data-mode'], 'steer', 'toggle switches to steer')

    findNode(tree, node => node.type === 'textarea').props.onChange({ target: { value: 'steer this' } })
    await hookRunner.flush()
    tree = hookRunner.render(mod.__ops.AssistantDock, props)
    findNode(tree, node => node.type === 'form').props.onSubmit({ preventDefault() {} })
    await hookRunner.flush()
    assert.deepEqual(native.calls.submit, [{ mode: 'steer', source: 'enter' }], 'toggle sends with mode steer')

    native.snapshot.pendingSubmissions = [{ requestId: 'req-1', placement: 'steering', text: 'steer this' }]
    native.emitSession()
    native.settle(true)
    await hookRunner.flush()
    tree = hookRunner.render(mod.__ops.AssistantDock, props)
    const steeringPending = byStatus(tree, 'steering')
    assert.ok(steeringPending, 'pending steering submission renders as a steering row')
    assert.ok(nodeText(steeringPending).includes('插队中…'), 'pending steering row uses the steering label')
    assert.ok(!nodeText(steeringPending).includes('已排队'), 'pending steering row is not labelled queued')

    // Ctrl/Cmd+Enter steers even in queue mode.
    const modeAfter = byClass(tree, 'dsh-comfyui-dock-mode')
    if (modeAfter.props['data-mode'] === 'steer') {
      modeAfter.props.onClick()
      await hookRunner.flush()
      tree = hookRunner.render(mod.__ops.AssistantDock, props)
    }
    assert.equal(byClass(tree, 'dsh-comfyui-dock-mode').props['data-mode'], 'queue', 'back to queue mode')
    findNode(tree, node => node.type === 'textarea').props.onChange({ target: { value: 'quick steer' } })
    await hookRunner.flush()
    tree = hookRunner.render(mod.__ops.AssistantDock, props)
    findNode(tree, node => node.type === 'textarea').props.onKeyDown({
      key: 'Enter', shiftKey: false, ctrlKey: true, nativeEvent: {}, preventDefault() {}, currentTarget: {},
    })
    await hookRunner.flush()
    assert.deepEqual(native.calls.submit[1], { mode: 'steer', source: 'enter' }, 'Ctrl+Enter submits steer from queue mode')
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
