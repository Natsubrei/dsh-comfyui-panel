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
    panelDirtyRef: { current: () => { throw new Error('panelDirtyRef must not be read by the dock') } },
    followRef: { current: null },
    assistantRef: { current: null },
    onApprovalChange: () => {},
    sessions,
    ...overrides,
  }
  return props
}

const fetchLog = []
globalThis.fetch = /** @type {any} */ (async (url, init = {}) => {
  fetchLog.push({ url: String(url), method: init.method ?? 'GET', body: typeof init.body === 'string' ? JSON.parse(init.body) : null })
  const path = String(url)
  if (path.startsWith('/api/comfyui/desk/transcript')) {
    return { ok: true, json: async () => ({ ok: true, sessionId: 'desk-s1', rows: [], cursor: 0, state: { running: false } }) }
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
