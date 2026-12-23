/**
 * Editor-operation test for the browser half.
 *
 * client.js cannot be imported as an ordinary module (it registers itself on
 * `window.__ModuleLoader__`), so this loads it behind a stub loader and drives
 * the operations the Host's `comfyui_edit` tool forwards. The regression it
 * guards: connect/disconnect used to require `id` even though the tool schema
 * documented only add/remove/set_widget, so a caller passing `to.id` got
 * "Node undefined not found".
 */
import assert from 'node:assert/strict'

// The panel registers itself on a global the browser runtime installs; the
// node-side double only has to carry the one method `client.js` calls.
let registered = /** @type {any} */ (undefined)
globalThis.window = /** @type {any} */ ({ __ModuleLoader__: { load: module => { registered = module } } })
await import('../client.js')
if (registered === undefined) throw new Error('client.js did not register a module')
assert.equal(registered.id, 'dsh-comfyui-panel')

const fakeReact = {
  // A tree instead of `null`: the stage overlay is asserted by rendering it,
  // since "shows a Start button" is the thing a spinner bug hides.
  createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
  useCallback: fn => fn,
  useEffect: () => {},
  useRef: value => ({ current: value }),
  useState: value => [value, () => {}],
}
const mod = registered.factory(dependency => {
  if (dependency === 'react') return fakeReact
  throw new Error(`unexpected dependency "${dependency}"`)
})
const { applyOperation, coerceWidgetValue, en, zh, parseMarkdown, parseInline, renderInline, renderMarkdown, modelEffortChoices, resolveProjectedModel, dockWidthBounds } = mod.__ops

// The divider fits the desk, which can be narrower than the browser viewport.
assert.deepEqual(dockWidthBounds(1200), { min: 280, max: 720 })
assert.deepEqual(dockWidthBounds(760), { min: 280, max: 428 })
assert.deepEqual(dockWidthBounds(320), { min: 138, max: 154 })
assert.deepEqual(dockWidthBounds(0), { min: 0, max: 0 })

function makeGraph() {
  const nodes = new Map()
  const links = new Map()
  const graph = {
    links,
    get _nodes() { return [...nodes.values()] },
    setDirtyCanvas() {},
    getNodeById: id => nodes.get(id),
    add: node => { nodes.set(node.id, node) },
    remove: node => { nodes.delete(node.id) },
    serialize() {
      return {
        nodes: [...nodes.values()].map(node => ({
          id: node.id,
          type: node.type,
          widgets_values: (node.widgets ?? []).map(widget => widget.value),
        })),
        links: [...links.entries()].map(([id, link]) => [id, link.origin_id, link.origin_slot, link.target_id, link.target_slot]),
      }
    },
  }
  return { graph, nodes, links }
}

function makeNode(graph, id, inputNames = [], widgets = []) {
  return {
    id,
    type: 'Test',
    inputs: inputNames.map(name => ({ name, link: null })),
    widgets,
    connect(fromSlot, target, toSlot) {
      const linkId = graph.links.size + 1
      const link = { origin_id: id, origin_slot: fromSlot, target_id: target.id, target_slot: toSlot }
      target.inputs[toSlot].link = linkId
      graph.links.set(linkId, link)
      return link
    },
  }
}

const run = (graph, operation, LiteGraph = { createNode: () => null }) => applyOperation({ graph, LiteGraph, app: {}, operation })

// connect names the target either way.
{
  const { graph, nodes, links } = makeGraph()
  nodes.set(5, makeNode(graph, 5))
  nodes.set(7, makeNode(graph, 7, ['positive', 'negative']))
  const byTo = run(graph, { op: 'connect', from: { id: 5, output: 0 }, to: { id: 7, input: 'positive' } })
  assert.equal(byTo.slot, 0)
  assert.deepEqual(links.get(1), { origin_id: 5, origin_slot: 0, target_id: 7, target_slot: 0 })
  const byId = run(graph, { op: 'connect', id: 7, from: { id: 5, output: 1 }, to: { id: 7, input: 'negative' } })
  assert.equal(byId.slot, 1)
  assert.deepEqual(links.get(2), { origin_id: 5, origin_slot: 1, target_id: 7, target_slot: 1 })
}

// A frontend can reject a connection, redirect it, or return success without creating a link.
{
  const { graph, nodes, links } = makeGraph()
  const source = makeNode(graph, 5)
  const target = makeNode(graph, 7, ['positive', 'negative'])
  nodes.set(5, source)
  nodes.set(7, target)
  const operation = { op: 'connect', from: { id: 5, output: 0 }, to: { id: 7, input: 'positive' } }
  const connect = source.connect
  for (const rejected of [() => null, () => true, (output, node) => connect(output, node, 1)]) {
    source.connect = rejected
    assert.throws(() => run(graph, operation), /did not connect 5:0 to 7\.positive/)
  }
  assert.equal(target.inputs[0].link, null)
  assert.equal(links.size, 1, 'the redirected link exists on a different input')
  source.connect = undefined
  assert.throws(() => run(graph, operation), /cannot connect outputs/)
}

// A missing target explains which field it wanted.
{
  const { graph } = makeGraph()
  assert.throws(
    () => run(graph, { op: 'connect', from: { id: 5, output: 0 }, to: { input: 'positive' } }),
    /needs "id" or "to\.id"/,
  )
}

// disconnect resolves the same target, and an unknown input still names it.
{
  const { graph, nodes } = makeGraph()
  const target = makeNode(graph, 7, ['positive'])
  target.disconnectInput = slot => { target.disconnected = slot }
  nodes.set(7, target)
  run(graph, { op: 'disconnect', to: { id: 7, input: 'positive' } })
  assert.equal(target.disconnected, 0)
  target.inputs[0].link = 1
  assert.throws(() => run(graph, { op: 'disconnect', to: { id: 7, input: 'positive' } }), /did not disconnect/)
  assert.throws(
    () => run(graph, { op: 'disconnect', id: 7, to: { id: 7, input: 'nope' } }),
    /has no input "nope"/,
  )
}

// set_widget coerces to the existing widget's type.
{
  const { graph, nodes } = makeGraph()
  nodes.set(7, makeNode(graph, 7, [], [
    { name: 'steps', value: 12 },
    { name: 'cfg', value: 1 },
    { name: 'enabled', value: true },
    { name: 'label', value: 'x' },
  ]))
  const node = nodes.get(7)
  run(graph, { op: 'set_widget', id: 7, name: 'steps', value: '6' })
  run(graph, { op: 'set_widget', id: 7, name: 'cfg', value: 2.5 })
  run(graph, { op: 'set_widget', id: 7, name: 'enabled', value: 'true' })
  assert.deepEqual(node.widgets.map(widget => widget.value), [6, 2.5, true, 'x'])
  assert.equal(coerceWidgetValue({ value: 1 }, 'nope'), 'nope')
  assert.throws(() => run(graph, { op: 'set_widget', id: 7, name: 'absent', value: 1 }), /has no widget "absent"/)
}

// add_node rejects a class the editor does not know.
assert.throws(() => run(makeGraph().graph, { op: 'add_node', type: 'NoSuchNode' }), /Unknown node type/)

// Validate every initial widget before adding the node or running any widget callbacks.
{
  const { graph, nodes } = makeGraph()
  const widget = { name: 'steps', value: 12, callback: () => assert.fail('invalid add invoked a callback') }
  const node = makeNode(graph, 7, [], [widget])
  assert.throws(() => run(graph, {
    op: 'add_node', type: 'Test', id: 7, widgets: { steps: 6, absent: 8 },
  }, { createNode: () => node }), /has no widget "absent"/)
  assert.equal(nodes.size, 0)
  assert.equal(widget.value, 12)
}

// Graph-level refusals also fail the edit, even when the graph methods return without throwing.
{
  const { graph, nodes } = makeGraph()
  const node = makeNode(graph, 7)
  graph.add = () => {}
  assert.throws(() => run(graph, { op: 'add_node', type: 'Test', id: 7 }, { createNode: () => node }), /did not add node 7/)
  nodes.set(7, node)
  const widget = { name: 'steps', value: 0, callback: () => assert.fail('a detached node ran its widget callback') }
  const duplicate = makeNode(graph, 7, [], [widget])
  assert.throws(() => run(graph, { op: 'add_node', type: 'Test', id: 7, widgets: { steps: 6 } }, {
    createNode: () => duplicate,
  }), /did not add node 7/)
  assert.equal(nodes.get(7), node)
  assert.equal(widget.value, 0)
  graph.remove = () => {}
  assert.throws(() => run(graph, { op: 'remove_node', id: 7 }), /did not remove node 7/)
}

// move_node changes `pos` and nothing else. Repositioning used to mean
// remove+add, which silently dropped every link and widget value on the node.
{
  const { graph, nodes } = makeGraph()
  const node = makeNode(graph, 7, ['positive'], [{ name: 'steps', value: 12 }])
  node.pos = [0, 0]
  nodes.set(7, node)
  const moved = run(graph, { op: 'move_node', id: 7, pos: [300, '120'] })
  assert.deepEqual(node.pos, [300, 120])
  assert.deepEqual(moved.pos, [300, 120])
  assert.equal(node.inputs[0].link, null, 'moving must not touch links')
  assert.equal(node.widgets[0].value, 12, 'moving must not touch widgets')
  assert.throws(() => run(graph, { op: 'move_node', id: 7, pos: [1] }), /needs "pos"/)
  assert.throws(() => run(graph, { op: 'move_node', id: 7, pos: ['a', 2] }), /needs "pos"/)
  assert.throws(() => run(graph, { op: 'move_node', id: 99, pos: [1, 2] }), /Node 99 not found/)
}

// A screenshot serializes the editor canvas; a canvas that cannot produce PNG
// bytes is an error rather than an empty picture.
{
  const { captureGraph } = mod.__ops
  const canvas = { width: 800, height: 600, toDataURL: () => 'data:image/png;base64,iVBORw0KGgo=' }
  const shot = captureGraph({ canvas: { canvas } })
  assert.equal(shot.kind, 'screenshot')
  assert.equal(shot.width, 800)
  assert.equal(shot.height, 600)
  assert.match(shot.dataUrl, /^data:image\/png;base64,/)
  assert.throws(() => captureGraph({}), /canvas is not ready/)
  assert.throws(() => captureGraph({ canvas: { canvas: { width: 1, height: 1, toDataURL: () => '' } } }), /refused to serialize/)

  const big = `data:image/png;base64,${'A'.repeat(1_200_000)}`
  const previousDocument = globalThis.document
  globalThis.document = /** @type {any} */ ({
    createElement() {
      return {
        width: 0,
        height: 0,
        getContext: () => ({ drawImage() {} }),
        toDataURL: () => 'data:image/png;base64,shrunk',
      }
    },
  })
  try {
    const shrunk = captureGraph({ canvas: { canvas: { width: 2000, height: 1000, toDataURL: () => big } } })
    assert.equal(shrunk.dataUrl, 'data:image/png;base64,shrunk')
    assert.equal(shrunk.width, 1000, 'the reported size is the image that was sent')
    assert.equal(shrunk.height, 500)
  } finally {
    if (previousDocument === undefined) delete globalThis.document
    else globalThis.document = previousDocument
  }
  assert.throws(
    () => captureGraph({ canvas: { canvas: { width: 4, height: 4, toDataURL: () => big } } }),
    /too large for the command channel/,
  )
}

// Both dictionaries carry the same keys, so a missing translation cannot ship.
assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort())

// The bar offers a fixed pair of commands; only their availability changes.
// That rule used to live inline in JSX and could only be checked by eye.
const { barPlan } = mod.__ops
const text = key => en[key] ?? key
const plan = (service, extra = {}) => barPlan({
  status: 'ready',
  service,
  busy: false,
  dir: '/opt/ComfyUI',
  t: text,
  ...extra,
})
const running = { health: true, owned: true, state: 'running', pid: 2808 }
const stopped = { health: false, owned: false, state: 'stopped', pid: null }
const starting = { health: false, owned: true, state: 'starting', pid: 2808 }
const external = { health: true, owned: false, state: 'running', pid: null }
const failed = { health: false, owned: false, state: 'failed', pid: null }
const matrix = result => result.actions.map(action => [action.action, action.disabled])
const off = [['start', true], ['stop', true]]

// Unknown service: both commands are there, inert, and say why.
{
  const result = plan(null, { status: 'loading' })
  assert.equal(result.label, en.barUnknown)
  assert.deepEqual(matrix(result), off)
  assert.equal(result.actions[0].title, en.barUnknown)
}

// Stopped with a directory: Start is live, Stop has nothing to do.
{
  const result = plan(stopped)
  assert.equal(result.label, en.barStopped)
  assert.equal(result.tone, 'idle')
  assert.deepEqual(matrix(result), [['start', false], ['stop', true]])
  assert.equal(result.actions[1].title, en.serverStopped)
}

// Stopped without a directory: Start explains itself instead of firing.
{
  const result = plan(stopped, { dir: '  ' })
  assert.deepEqual(matrix(result), off)
  assert.equal(result.actions[0].title, en.serverPick)
}

// Starting: Stop is live (it cancels the boot), Start waits for the outcome.
{
  const result = plan(starting, { status: 'loading' })
  assert.equal(result.label, en.barStarting)
  assert.deepEqual(matrix(result), [['start', true], ['stop', false]])
  assert.equal(result.actions[0].title, en.serverStarting)
}

// A failed start leaves Start available for another try and nothing to stop.
{
  const result = plan(failed)
  assert.equal(result.label, en.barFailed)
  assert.equal(result.tone, 'error')
  assert.deepEqual(matrix(result), [['start', false], ['stop', true]])
  assert.equal(result.actions[1].title, en.serverStopped)
}

// Running and owned: Stop is live, Start says it is already up.
{
  const result = plan(running)
  assert.equal(result.label, en.barRunning)
  assert.equal(result.tone, 'ok')
  assert.deepEqual(matrix(result), [['start', true], ['stop', false]])
  assert.equal(result.actions[0].title, en.serverAlreadyRunning)
  assert.equal(result.chipTitle, en.serverRunning.replace('{{pid}}', '2808'))
}

// A request in flight greys both, so a double click cannot race the host.
{
  const result = plan(running, { busy: true })
  assert.deepEqual(matrix(result), off)
  assert.equal(result.actions[0].title, en.serverBusy)
}

// A healthy server the plugin does not own: both stay visible, both inert.
{
  const result = plan(external)
  assert.equal(result.label, en.barExternal)
  assert.deepEqual(matrix(result), off)
  assert.equal(result.actions[0].title, en.serverNotOwned)
  assert.equal(result.actions[1].title, en.serverNotOwned)
}

{
  const outside = plan({ health: true, owned: false, state: 'external', pid: 4242 })
  assert.equal(outside.label, en.barExternal)
  assert.deepEqual(matrix(outside), off)
  assert.equal(outside.actions[1].title, en.serverNotOwned)
  const deadOutside = plan({ health: false, owned: false, state: 'external', pid: 4242 })
  assert.equal(deadOutside.label, en.barStopped)
  assert.equal(deadOutside.actions[1].title, en.serverStopped, 'a dead external process is not running')
}

// A healthy server says so while the editor is still booting: that phase is
// the stage overlay's job, and "running · connecting" read as if the server
// were the thing still connecting.
{
  const loading = plan(running, { status: 'loading' })
  assert.equal(loading.tone, 'ok')
  assert.equal(loading.label, en.barRunning)
}

// A bridge that is actually broken is worth a red label, because every tool
// that needs the editor will fail.
{
  const failedBridge = plan(running, { status: 'error' })
  assert.equal(failedBridge.tone, 'error')
  assert.equal(failedBridge.label, `${en.barRunning} · ${en.error}`)
}

// The stage overlay. The regression: with ComfyUI stopped, the embedded
// frontend never exposes `comfyAPI.app`, so the bridge stays `loading` and the
// panel spun forever over a dead server. The server snapshot has to lead.
const { overlayPlan } = mod.__ops
const stage = (service, extra = {}) => overlayPlan({
  status: 'loading',
  service,
  bootSeconds: 0,
  dir: '/opt/ComfyUI',
  t: text,
  ...extra,
})

// A missed probe can happen with the same editor and process still running.
{
  const missed = { ...running, health: false }
  assert.equal(plan(missed).tone, 'warn')
  assert.deepEqual(matrix(plan(missed)), [['start', true], ['stop', false]])
  assert.equal(stage(missed, { status: 'ready' }).stage, 'none')
  const { shouldReloadEditor } = mod.__ops
  assert.equal(shouldReloadEditor(missed, running, true), false)
  assert.equal(shouldReloadEditor(missed, running, false), true)
  assert.equal(shouldReloadEditor(missed, { ...running, pid: 2855 }, true), true)
  assert.equal(shouldReloadEditor(stopped, running, true), true)
  assert.equal(shouldReloadEditor(starting, running, true), true)
  assert.equal(shouldReloadEditor(null, running, true), false)
}

{
  const timeout = { ...failed, owned: true, pid: 123 }
  assert.deepEqual(matrix(plan(timeout)), [['start', true], ['stop', false]])
  assert.equal(stage(timeout).canStart, false)
  assert.equal(stage({ ...stopped, controllerError: 'Missing directory' }).hint, 'Missing directory')
  const remote = { ...stopped, remote: true }
  assert.deepEqual(matrix(plan(remote)), off)
  assert.equal(stage(remote).canStart, false)
  assert.equal(stage(remote).hint, en.serverRemoteHint)
  const { serviceForm } = mod.__ops
  assert.equal(serviceForm(remote, {}).editable, false)
  assert.equal(serviceForm({ ...running, configured: true }, {}).editable, false)
  assert.equal(serviceForm({ ...stopped, detected: '/opt/ComfyUI' }, {}).needsSave, true)
  const restored = { ...stopped, settings: { cwd: '/opt/ComfyUI', autoStart: true } }
  const edited = serviceForm(restored, { cwd: '/srv/ComfyUI' })
  assert.equal(edited.values.cwd, '/srv/ComfyUI')
  assert.equal(edited.values.autoStart, true, 'late restore fills untouched fields')
  assert.equal(edited.dirty, true)
  assert.equal(serviceForm(restored, {}).needsSave, false)
}

// Stopped + still "loading" is the bug: not a spinner, a way to start it.
{
  const result = stage(stopped)
  assert.equal(result.stage, 'stopped')
  assert.equal(result.title, en.notRunning)
  assert.equal(result.canStart, true)
  assert.equal(result.hint, en.notRunningHint)
}

// No directory configured: the hint says where to choose one, because the
// card itself carries no buttons any more.
{
  const result = stage(stopped, { dir: '   ' })
  assert.equal(result.stage, 'stopped')
  assert.equal(result.canStart, false)
  assert.equal(result.needDir, true)
  assert.equal(result.hint, en.notRunningPick)
}

// A failed start keeps the supervisor summary and the log path readable separately.
{
  const result = stage({
    ...stopped,
    state: 'failed',
    lastError: 'spawn python ENOENT',
    logPath: '/var/log/comfyui.log',
  })
  assert.equal(result.title, en.serverStartFailed)
  assert.equal(result.hint, 'spawn python ENOENT')
  assert.equal(result.log, '/var/log/comfyui.log')
  assert.equal(result.canStart, true)
}
{
  const result = stage({
    ...stopped,
    state: 'failed',
    lastError: 'ComfyUI exited 5 times (last code 1); see /var/log/comfyui.log',
    logPath: '/var/log/comfyui.log',
  })
  assert.equal(result.hint, 'ComfyUI exited 5 times (last code 1)')
  assert.equal(result.log, '/var/log/comfyui.log')
}
// A failed start whose log tail explains why (a Python traceback) keeps the
// whole reason readable in the card, not just the exit-count summary.
{
  const result = stage({
    ...stopped,
    state: 'failed',
    lastError: 'ComfyUI exited 5 times (last code 1):\nTorch not compiled with CUDA enabled\n; see /var/log/comfyui.log',
    logPath: '/var/log/comfyui.log',
  })
  assert.equal(result.hint, 'ComfyUI exited 5 times (last code 1):\nTorch not compiled with CUDA enabled')
  assert.equal(result.cpuHint, en.serverCpuModeFix)
  assert.equal(result.log, '/var/log/comfyui.log')
}
// The card shows the exception, not the traceback around it: no mid-word
// fragment, no ANSI color, no INFO lines. CPU mode already on is not nagged.
{
  const esc = '\u001b'
  const wall = [
    'ComfyUI exited 5 times (last code 1):',
    'ce',
    '    return torch.device(torch.cuda.current_device())',
    '  File "/workspace/ComfyUI/venv/lib/python3.12/site-packages/torch/cuda/__init__.py", line 1357, in current_device',
    '    _lazy_init()',
    'AssertionError: Torch not compiled with CUDA enabled',
    `${esc}[32m[INFO]${esc}[0m setup plugin alembic.autogenerate.schemas`,
    `${esc}[33m[WARNING]${esc}[0m Could not autodetect`,
  ].join('\n')
  const result = stage({
    ...stopped,
    state: 'failed',
    lastError: `${wall}; see /var/log/comfyui.log`,
    logPath: '/var/log/comfyui.log',
  })
  assert.equal(result.hint, 'ComfyUI exited 5 times (last code 1): AssertionError: Torch not compiled with CUDA enabled')
  assert.equal(result.cpuHint, en.serverCpuModeFix)
  assert.equal(result.hint.includes('[32m'), false)
  assert.equal(result.hint.includes('alembic'), false)
  assert.equal(result.hint.includes('\nce'), false)
  const already = stage({
    ...stopped,
    state: 'failed',
    lastError: wall,
    logPath: '/var/log/comfyui.log',
    settings: { cpuMode: true },
  })
  assert.equal(already.cpuHint, '', 'CPU mode is already the way it starts')
}
{
  const result = stage({ ...stopped, state: 'failed', logPath: '/var/log/comfyui.log' })
  assert.equal(result.hint, en.serverStartFailedHint)
  assert.equal(result.log, '/var/log/comfyui.log')
}

// Starting is a progress report, not a clickable Start.
{
  const result = stage({ ...stopped, state: 'starting' }, { bootSeconds: 7 })
  assert.equal(result.stage, 'starting')
  assert.equal(result.title, en.serverStarting)
  assert.equal(result.seconds, 7)
  assert.equal(result.canStart, false)
}

// Healthy and booting: spinner with elapsed seconds.
{
  const result = stage(running, { bootSeconds: 3 })
  assert.equal(result.stage, 'loading')
  assert.equal(result.title, en.editorLoading)
  assert.equal(result.seconds, 3)
}

// Healthy but the frontend never hands over the editor: say so and offer a way
// out instead of an unbounded spinner.
{
  const result = stage(running, { bootSeconds: 45 })
  assert.equal(result.stage, 'stalled')
  assert.equal(result.title, en.editorStalled)
  assert.equal(result.hint, en.editorStalledHint)
}

// A ready editor owns the stage; syncing is still the editor.
{
  assert.equal(stage(running, { status: 'ready' }).stage, 'none')
  assert.equal(stage(running, { status: 'syncing' }).stage, 'none')
  assert.equal(stage(null, { status: 'ready' }).stage, 'none')
}

// Unknown service (the snapshot has not arrived yet) may still be booting.
{
  const result = stage(null)
  assert.equal(result.stage, 'loading')
  assert.equal(result.seconds, 0)
}

// A bridge error with a live server is not an overlay: the editor stays usable
// and the notice above it explains the failed sync.
{
  assert.equal(stage(running, { status: 'error' }).stage, 'none')
}

// What the user actually sees, rendered: no browser, no hooks, just the tree.
{
  const { StageOverlay } = mod.__ops
  const nodes = node => {
    if (node === null || node === undefined || typeof node !== 'object') return []
    if (Array.isArray(node)) return node.flatMap(nodes)
    return [node, ...(node.children ?? []).flatMap(nodes)]
  }
  const render = (result, extra = {}) => nodes(StageOverlay({
    stage: result,
    t: text,
    onReload() {},
    onRecover() {},
    startDisabled: false,
    ...extra,
  }))
  const textOf = node => {
    if (typeof node === 'string') return node
    return (Array.isArray(node) ? node : node?.children ?? []).map(textOf).join('')
  }
  const buttons = tree => tree.filter(node => node.type === 'button')

  // Start remains directly available on the canvas when the server is stopped.
  {
    const tree = render(stage(stopped))
    assert.equal(tree.find(node => node.props.className === 'dsh-comfyui-empty-title').children[0], en.notRunning)
    assert.equal(tree.find(node => node.props.className === 'dsh-comfyui-empty-hint').children[0], en.notRunningHint)
    assert.equal(tree.find(node => node.props.className === 'dsh-comfyui-empty-note').children[0], '/opt/ComfyUI')
    assert.equal(textOf(buttons(tree)), en.serverStart)
    assert.equal(buttons(render(stage(stopped), { startDisabled: true }))[0].props.disabled, true)
    assert.equal(tree.some(node => node.props.className === 'dsh-comfyui-spinner'), false)
  }

  // Stopped with no directory: the hint names the folder, offers the official
  // installation page (the one thing that person cannot get from this page),
  // and a shortcut to choose the folder in Settings.
  {
    const tree = render(stage(stopped, { dir: '' }))
    assert.equal(tree.find(node => node.props.className === 'dsh-comfyui-empty-hint').children[0], en.notRunningPick)
    const link = tree.find(node => node.type === 'a')
    assert.equal(link.props.href, 'https://docs.comfy.org/installation')
    assert.equal(link.props.target, '_blank')
    assert.equal(link.props.rel, 'noreferrer')
    assert.equal(textOf(link), en.installLink)
    assert.equal(tree.some(node => node.props.className === 'dsh-comfyui-empty-note'), false)
    assert.equal(textOf(buttons(tree)), en.settings)
  }

  // With a folder already chosen there is nothing to install.
  {
    const tree = render(stage(stopped))
    assert.equal(tree.some(node => node.type === 'a'), false)
  }

  // Failed: the card shows the summary and the log path as separate lines.
  {
    const tree = render(stage({
      ...stopped,
      state: 'failed',
      lastError: 'spawn python ENOENT',
      logPath: '/var/log/comfyui.log',
    }))
    assert.equal(tree.find(node => node.type === 'h2').children[0], en.serverStartFailed)
    assert.equal(tree.find(node => node.props.className === 'dsh-comfyui-empty-hint').children[0], 'spawn python ENOENT')
    assert.equal(tree.some(node => node.props.children === en.serverCpuModeFix || (node.children ?? []).includes(en.serverCpuModeFix)), false)
    assert.equal(tree.find(node => node.type === 'code').children[0], '/var/log/comfyui.log')
    assert.equal(textOf(tree[0]), `${en.serverStartFailed}spawn python ENOENT/var/log/comfyui.log${en.serverStart}`)
    assert.ok(!textOf(tree[0]).includes('/opt/ComfyUI'))
    assert.ok(tree.some(node => node.props.className === 'dsh-comfyui-empty-card'))
    assert.equal(textOf(buttons(tree)), en.serverStart)
  }

  // A CUDA failure names the exception and points at Run on CPU. The traceback
  // and the colored INFO lines that follow it are not on the card.
  {
    const tree = render(stage({
      ...stopped,
      state: 'failed',
      lastError: [
        'ComfyUI exited 5 times (last code 1):',
        'ce',
        'AssertionError: Torch not compiled with CUDA enabled',
        '\u001b[32m[INFO]\u001b[0m setup plugin alembic',
        '; see /var/log/comfyui.log',
      ].join('\n'),
      logPath: '/var/log/comfyui.log',
    }))
    const hints = tree.filter(node => node.props.className === 'dsh-comfyui-empty-hint').map(node => node.children[0])
    assert.deepEqual(hints, [
      'ComfyUI exited 5 times (last code 1): AssertionError: Torch not compiled with CUDA enabled',
      en.serverCpuModeFix,
    ])
    const guide = tree.find(node => node.type === 'a')
    assert.equal(guide.props.href, 'https://docs.comfy.org/installation')
    assert.equal(textOf(guide), en.installTorchLink)
    assert.equal(textOf(tree[0]).includes('alembic'), false)
    assert.equal(textOf(tree[0]).includes('[32m'), false)
  }

  // Stalled: the one recovery action, because the editor cannot fix itself.
  {
    const tree = render(stage(running, { bootSeconds: 90 }))
    assert.equal(tree.find(node => node.props.className === 'dsh-comfyui-empty-title').children[0], en.editorStalled)
    assert.equal(textOf(buttons(tree)[0]), en.reload)
    assert.equal(buttons(tree).length, 1)
  }

  // Loading and starting keep the spinner, with the elapsed time in the text.
  {
    const loading = render(stage(running, { bootSeconds: 3 }))
    assert.equal(loading.some(node => node.props.className === 'dsh-comfyui-spinner'), true)
    assert.equal(loading.find(node => node.type === 'span' && node.props.className === undefined).children[0], `${en.editorLoading} 3s`)
    assert.equal(buttons(loading).length, 0)
    const starting = render(stage({ ...stopped, state: 'starting' }, { bootSeconds: 7 }))
    assert.equal(starting.some(node => node.props.className === 'dsh-comfyui-spinner'), true)
    assert.ok(textOf(starting).includes(`${en.serverStarting} 7s`))
  }

  // Ready: nothing covers the canvas.
  assert.equal(render(stage(running, { status: 'ready' })).length, 0)
}

// The panel reads execution events from the editor's own event bus, so the
// mapping from that bus's payloads (which differ per kind) to the Host's event
// shape lives here and nowhere else.
{
  const { mapApiEvent } = mod.__ops
  assert.deepEqual(
    mapApiEvent('status', { exec_info: { queue_remaining: 3 } }),
    { kind: 'status', queueRemaining: 3 },
  )
  assert.deepEqual(
    mapApiEvent('executing', '9'),
    { kind: 'executing', promptId: null, node: '9' },
    'executing carries only the node id, not the message body',
  )
  assert.deepEqual(
    mapApiEvent('progress', { prompt_id: 'p1', node: '9', value: 3, max: 20 }),
    { kind: 'progress', promptId: 'p1', node: '9', value: 3, max: 20 },
  )
  assert.deepEqual(
    mapApiEvent('execution_error', { prompt_id: 'p1', node_id: 9, exception_message: 'out of memory' }),
    { kind: 'execution_error', promptId: 'p1', node: '9', error: 'out of memory' },
  )
  assert.deepEqual(
    mapApiEvent('execution_error', { prompt_id: 'p1', exception_type: 'OOM' }),
    { kind: 'execution_error', promptId: 'p1', node: null, error: 'OOM' },
    'an error without a message still says what kind it was',
  )
  assert.deepEqual(
    mapApiEvent('execution_start', { prompt_id: 'p1' }),
    { kind: 'execution_start', promptId: 'p1' },
  )
  assert.deepEqual(
    mapApiEvent('progress_state', {
      prompt_id: 'p1',
      nodes: { 9: { value: 4, max: 8, state: 'running' } },
    }),
    { kind: 'progress_state', promptId: 'p1', node: '9', value: 4, max: 8 },
    'the per-node progress state reduces to the running node',
  )
  assert.equal(mapApiEvent('progress_state', { nodes: {} }), null, 'an empty progress state has nothing to show')
  assert.deepEqual(
    mapApiEvent('executed', { prompt_id: 'p1', node: '9', output: { images: [{ filename: 'a.png' }, { filename: 'b.png' }] } }),
    { kind: 'executed', promptId: 'p1', node: '9', files: ['a.png', 'b.png'] },
    'output file names ride along for the bar tooltip',
  )
  assert.equal(mapApiEvent('logs', { message: 'x' }), null, 'kinds the Host does not record are dropped')
  assert.equal(mapApiEvent('b_preview', null), null)
}

// The relay is the only path a run's events take into the Host, so it has to
// subscribe to each recorded kind, feed both sinks, and detach cleanly when the
// iframe reloads.
{
  const { relayEditorEvents } = mod.__ops
  const handlers = new Map()
  const api = {
    addEventListener(kind, listener) {
      const list = handlers.get(kind)
      if (list === undefined) handlers.set(kind, [listener])
      else list.push(listener)
    },
    removeEventListener(kind, listener) {
      const list = handlers.get(kind) ?? []
      const index = list.indexOf(listener)
      if (index !== -1) list.splice(index, 1)
    },
  }
  const applied = []
  const posted = []
  const dispose = relayEditorEvents(api, {
    applyEvent: event => applied.push(event),
    postEvent: event => posted.push(event),
  })

  for (const kind of [
    'status', 'execution_start', 'execution_cached', 'executing', 'progress',
    'executed', 'execution_success', 'execution_error', 'execution_interrupted',
  ]) {
    assert.equal(handlers.get(kind)?.length, 1, `subscribed to ${kind}`)
  }
  assert.equal(handlers.has('logs'), false, 'kinds the Host does not record are not subscribed')
  assert.equal(handlers.get('progress_state')?.length, 1, 'the bar reads progress_state without forwarding it')
  assert.equal(handlers.get('b_preview')?.length, 1, 'the bar reads bare previews')
  assert.equal(handlers.get('b_preview_with_metadata')?.length, 1, 'and previews with metadata')

  handlers.get('progress')[0]({ detail: { prompt_id: 'p1', node: '9', value: 2, max: 8 } })
  assert.deepEqual(applied, [{ kind: 'progress', promptId: 'p1', node: '9', value: 2, max: 8 }], 'the bar sees the event')
  assert.deepEqual(posted, applied, 'the Host sees the same event')

  applied.length = 0
  handlers.get('progress_state')[0]({
    detail: { prompt_id: 'p1', nodes: { 9: { value: 4, max: 8, state: 'running' }, 10: { value: 8, max: 8, state: 'finished' } } },
  })
  assert.deepEqual(applied, [{ kind: 'progress_state', promptId: 'p1', node: '9', value: 4, max: 8 }], 'the bar sees the running node')
  assert.equal(posted.some(event => event.kind === 'progress_state'), false, 'progress_state is not a Host event')

  const previewBlob = new Blob(['preview'], { type: 'image/png' })
  applied.length = 0
  handlers.get('b_preview')[0]({ detail: previewBlob })
  assert.equal(applied.length, 1)
  assert.equal(applied[0].kind, 'preview')
  assert.equal(applied[0].preview.blob, previewBlob)
  assert.equal(posted.some(event => event.kind === 'preview'), false, 'a preview Blob never reaches the Host')

  applied.length = 0
  handlers.get('status')[0]({ detail: { exec_info: { queue_remaining: 0 } } })
  assert.deepEqual(applied, [{ kind: 'status', queueRemaining: 0 }])

  dispose()
  assert.equal(handlers.get('progress').length, 0, 'disposing removes every listener')
  assert.equal(handlers.get('b_preview').length, 0, 'including the preview listeners')
}

{
  const { offerRelayEvent } = mod.__ops
  const box = { pending: null }
  assert.equal(offerRelayEvent(box, { kind: 'progress', value: 1 }), null)
  assert.equal(offerRelayEvent(box, { kind: 'progress', value: 2 }), null, 'a newer progress replaces the one still waiting')
  assert.equal(box.pending.value, 2)
  const displaced = offerRelayEvent(box, { kind: 'execution_success', promptId: 'p1' })
  assert.equal(displaced.kind, 'progress')
  const kept = offerRelayEvent(box, { kind: 'status', queueRemaining: 0 })
  assert.equal(kept.kind, 'execution_success', 'status does not swallow the terminal event')
  assert.equal(box.pending.kind, 'status')
}

// The Host has to queue as the iframe's socket, or ComfyUI sends the run's
// events to nobody the UI is listening to.
{
  const { frontendClientId } = mod.__ops
  assert.equal(frontendClientId({ name: '0f3c2b1a9d8e7f60' }), '0f3c2b1a9d8e7f60')
  assert.equal(
    frontendClientId({ name: '', sessionStorage: { getItem: () => 'abcdef0123456789' } }),
    'abcdef0123456789',
    "falls back to the id ComfyUI's api kept in sessionStorage",
  )
  assert.equal(
    frontendClientId(null, { api: { clientId: 'abcdef0123456789' } }),
    'abcdef0123456789',
    "the editor's own api is the authoritative source",
  )
  assert.equal(
    frontendClientId({ name: '0f3c2b1a9d8e7f60' }, { api: { clientId: 'not a socket id' } }),
    '0f3c2b1a9d8e7f60',
    'an unusable api id falls through to the window rather than winning',
  )
  assert.equal(frontendClientId({ name: 'not a socket id' }), null)
  assert.equal(frontendClientId(null), null)
  assert.equal(
    frontendClientId({ name: '', sessionStorage: { getItem() { throw new Error('blocked') } } }),
    null,
    'a blocked storage must not throw into the sync loop',
  )
}

// LiteGraph 0.4x keeps live node ids and link origins as strings. The Host
// accepts the canonical spelling too, but the contract is numeric: a
// non-canonical id ("09") would be dropped and the model would fall back to
// positional widgets, so the projection still normalizes to numbers.
{
  const { projectGraph } = mod.__ops
  const app = {
    rootGraph: {
      _nodes: [
        { id: '9', type: 'SaveImage', widgets: [{ name: 'filename_prefix', value: 'ComfyUI' }], inputs: [{ name: 'images', link: 7 }] },
        { id: '65', type: 'VAEDecode', widgets: [], inputs: [] },
      ],
      links: new Map([[7, { origin_id: '65', origin_slot: 0 }]]),
    },
    canvas: { selected_nodes: { 9: {} } },
  }
  const projection = projectGraph(app)
  assert.deepEqual(projection.nodes.map(node => node.id), [9, 65])
  assert.equal(projection.nodes[0].inputs.images, '65:0')
  assert.deepEqual(projection.selection, [9])
  assert.equal(projection.linkCount, 1)
}

// Framing goes through ComfyUI's own FitView command, because that is the
// code path behind the editor's zoom-to-fit button; the bounding-box fallback
// must at least center the node under the real camera semantics
// (`screen = (graph + offset) * scale`).
{
  const { fitCanvas, viewShowsAll } = mod.__ops
  const makeApp = (ds, size = { clientWidth: 719, clientHeight: 869 }) => ({
    canvas: { ds, canvas: size, setDirty() {} },
    rootGraph: { _nodes: [{ pos: Float64Array.from([1000, 1200]), size: Float64Array.from([300, 400]) }] },
  })

  let executed = null
  const commandApp = makeApp({ scale: 1, offset: Float64Array.from([0, 0]), min_scale: 0.1, max_scale: 10 })
  commandApp.extensionManager = { command: { execute: async id => { executed = id } } }
  assert.equal(await fitCanvas(commandApp), true)
  assert.equal(executed, 'Comfy.Canvas.FitView', 'the official command is preferred')

  const ds = { scale: 1, offset: Float64Array.from([0, 0]), min_scale: 0.1, max_scale: 10 }
  const app = makeApp(ds)
  assert.equal(await fitCanvas(app), true)
  const screenX = (1000 + ds.offset[0]) * ds.scale
  const screenY = (1200 + ds.offset[1]) * ds.scale
  assert.ok(screenX > 0 && screenX < 719, 'node lands inside the viewport horizontally')
  assert.ok(screenY > 0 && screenY < 869, 'and vertically')
  assert.equal(viewShowsAll(app), true, 'after fitting, the view contains every node')

  let emptyExecuted = false
  const empty = makeApp({ scale: 1, offset: Float64Array.from([0, 0]) })
  empty.rootGraph = { _nodes: [] }
  empty.extensionManager = { command: { execute: async () => { emptyExecuted = true } } }
  assert.equal(await fitCanvas(empty), false, 'an empty graph is not framed')
  assert.equal(emptyExecuted, false, 'FitView would toast Empty canvas')

  commandApp.extensionManager.command.execute = async () => { throw new Error('command unavailable') }
  assert.equal(await fitCanvas(commandApp), true, 'a failing command falls back instead of throwing')

  const unlaid = { scale: 1, offset: Float64Array.from([0, 0]), min_scale: 0.1, max_scale: 10 }
  assert.equal(await fitCanvas(makeApp(unlaid, { clientWidth: 0, clientHeight: 0 })), false, 'retry until laid out')
}

// FitView frames the selection and animates. A load that trusts that one
// command leaves the canvas at a high zoom on part of one node, and the
// frontend can write that camera back after the command returns. The load
// frame has to show every node and put it back if the restore wins.
{
  const { frameLoadedGraph, viewShowsAll } = mod.__ops
  const node = { pos: Float64Array.from([1000, 1200]), size: Float64Array.from([300, 400]) }
  const makeZoomed = () => {
    const ds = { scale: 2.52, offset: Float64Array.from([0, 0]), min_scale: 0.1, max_scale: 10 }
    const app = {
      canvas: { ds, canvas: { clientWidth: 719, clientHeight: 869 }, setDirty() {} },
      rootGraph: { _nodes: [node, { pos: Float64Array.from([1800, 2000]), size: Float64Array.from([300, 200]) }] },
      extensionManager: { command: { execute: async () => { ds.scale = 2.52; ds.offset = Float64Array.from([0, 0]) } } },
    }
    return { app, ds }
  }

  const zoomed = makeZoomed()
  assert.equal(viewShowsAll(zoomed.app), false, '252% on the origin does not contain the nodes')
  assert.equal(await frameLoadedGraph(zoomed.app, { settleMs: 0 }), true)
  assert.equal(viewShowsAll(zoomed.app), true, 'the bounds fit shows every node, not the selection')
  assert.ok(zoomed.ds.scale < 2.52, 'the selection zoom does not stick')

  const restored = makeZoomed()
  let wrecks = 0
  restored.app.canvas.setDirty = () => {
    if (wrecks > 0) return
    wrecks += 1
    setTimeout(() => {
      restored.ds.scale = 2.52
      restored.ds.offset = Float64Array.from([0, 0])
    }, 0)
  }
  assert.equal(await frameLoadedGraph(restored.app, { settleMs: 40 }), true)
  assert.equal(viewShowsAll(restored.app), true, 'a camera restored after the fit is framed again')
  assert.ok(restored.ds.scale < 2.52)

  const empty = makeZoomed()
  empty.app.rootGraph = { _nodes: [] }
  let emptyExecuted = false
  empty.app.extensionManager.command.execute = async () => { emptyExecuted = true }
  assert.equal(await frameLoadedGraph(empty.app, { settleMs: 0 }), false)
  assert.equal(emptyExecuted, false, 'an empty graph never reaches FitView')
}

// The edit toast is the only place a user learns what the model changed, so
// each operation has to render as a concrete, short sentence.
{
  const { describeOperation } = mod.__ops
  assert.equal(describeOperation({ op: 'set_widget', id: 7, name: 'steps', value: 6 }), '#7.steps=6')
  assert.equal(describeOperation({ op: 'add_node', type: 'KSampler' }, { id: 13, type: 'KSampler' }), '+KSampler #13')
  assert.equal(describeOperation({ op: 'remove_node', id: 9 }), '-9')
  assert.equal(describeOperation({ op: 'move_node', id: 7 }, { pos: [300, 120] }), '#7 @300,120')
  assert.equal(
    describeOperation({ op: 'connect', from: { id: 4, output: 0 }, to: { id: 7, input: 'model' } }),
    '#4:0→#7.model',
  )
  assert.equal(describeOperation({ op: 'disconnect', to: { id: 7, input: 'model' } }), '#7.model ×')
}

// The service poll is the one place the panel pays for a transition it cannot
// observe: fast while a start is in flight or the probe disagrees, slower once
// the server runs — but not so slow that a server stopped outside the panel
// keeps its badge for half a minute.
{
  const { servicePollMs } = mod.__ops
  assert.equal(servicePollMs(null), 5000, 'an unread status polls at the default pace')
  assert.equal(servicePollMs({ state: 'starting', health: false }), 1000, 'a start is worth watching closely')
  assert.equal(servicePollMs({ state: 'restarting', health: false }), 1000)
  assert.equal(servicePollMs({ state: 'running', health: true }), 10000)
  assert.equal(servicePollMs({ state: 'running', health: false }), 5000, 'a probe that disagrees stays fast')
  assert.equal(servicePollMs({ state: 'stopped', health: false }), 5000)
}

// A frontend whose graph does not exist yet must read as "still booting", not
// as a bridge error: reading `rootGraph` early makes ComfyUI log an error.
{
  const { panelApp } = mod.__ops
  const ready = { isGraphReady: true }
  assert.equal(panelApp({ comfyAPI: { app: { app: ready } } }), ready)
  assert.equal(panelApp({ comfyAPI: { app: { app: { isGraphReady: false } } } }), null)
  const legacy = {}
  assert.equal(panelApp({ comfyAPI: { app: { app: legacy } } }), legacy, 'an older frontend has no readiness flag')
  assert.equal(panelApp(null), null)
  assert.equal(panelApp({}), null)
}

// Loading a saved workflow goes through the frontend's own `loadGraphData`,
// cleaning the old graph and ignoring the camera the saved file may carry.
{
  const { applyWorkflowGraph } = mod.__ops
  const calls = []
  const graph = {
    _nodes: [1, 2, 3],
    links: new Map([[1, {}], [2, {}]]),
    setDirtyCanvas() { calls.push('dirty') },
  }
  const app = {
    isGraphReady: true,
    async loadGraphData(workflow, clean, restore, owner) {
      calls.push({ nodes: workflow.nodes.length, clean, restore, owner })
      app.rootGraphOrUndefined = graph
    },
  }
  const value = await applyWorkflowGraph(app, { nodes: [1, 2, 3], links: [] })
  assert.deepEqual(value, { nodes: 3, links: 2 })
  assert.deepEqual(calls[0], { nodes: 3, clean: true, restore: false, owner: null })
  assert.equal(calls[1], 'dirty')
  // The fourth argument is the tab the graph belongs to. Passing the store's
  // workflow keeps the graph in that file's tab; null asks the frontend for a
  // temporary one, the tab that then reports itself as "Unsaved Workflow".
  const owner = { path: 'workflows/portrait.json' }
  await applyWorkflowGraph(app, { nodes: [1], links: [] }, owner)
  assert.equal(calls[2].owner, owner, 'the workflow the caller named owns the loaded graph')
  await assert.rejects(applyWorkflowGraph(app, { links: [] }), /not a ComfyUI UI workflow/)
  await assert.rejects(applyWorkflowGraph({}, { nodes: [] }), /cannot load a workflow/)
}

{
  const { applyEdits } = mod.__ops
  const { graph, nodes } = makeGraph()
  const widget = { name: 'steps', value: 12 }
  const node = makeNode(graph, 7, [], [widget])
  nodes.set(7, node)
  const app = { rootGraph: graph }
  await assert.rejects(
    applyEdits(app, [{ op: 'set_widget', id: 7, name: 'steps', value: 6 }], {
      liteGraph: {},
      sync: async () => null,
    }),
    error => {
      assert.ok(error instanceof Error && 'receipt' in error)
      assert.deepEqual(error.receipt, {
        applied: 1, nodes: 1, links: 0, operations: [{ op: 'set_widget', id: 7, name: 'steps', value: 6 }],
        failed: null, revision: null, syncError: 'The Host did not confirm the updated graph. Check the editor before retrying the edit',
        state: 'sync_unconfirmed',
      })
      return true
    },
  )
  assert.equal(widget.value, 6, 'the canvas keeps the edit the Host missed')
  const landed = await applyEdits(app, [{ op: 'set_widget', id: 7, name: 'steps', value: 8 }], {
    liteGraph: {},
    sync: async () => 42,
  })
  assert.equal(landed.applied, 1)
  assert.equal(landed.revision, 42)
  assert.equal(landed.state, 'completed')
  assert.equal(widget.value, 8)
}

// A panel edit has no mouse or key event for ComfyUI's change tracker, so the
// edit records itself: the tab then reports the draft a later open must keep.
{
  const { applyEdits } = mod.__ops
  const { graph, nodes } = makeGraph()
  const widget = { name: 'color', value: 0 }
  nodes.set(4, makeNode(graph, 4, [], [widget]))
  const tab = { path: 'workflows/v5-test-wf.json', isModified: false, activeState: { color: 0 } }
  let captures = 0
  tab.changeTracker = {
    captureCanvasState() {
      captures += 1
      tab.activeState = { color: widget.value }
      tab.isModified = true
    },
  }
  const app = { rootGraph: graph, extensionManager: { workflow: { activeWorkflow: tab } } }
  await applyEdits(app, [{ op: 'set_widget', id: 4, name: 'color', value: 255 }], { liteGraph: {}, sync: async () => 1 })
  assert.equal(captures, 1, 'the edit is recorded in the active tab history')
  assert.equal(tab.isModified, true)
  assert.deepEqual(tab.activeState, { color: 255 })

  await assert.rejects(applyEdits(app, [{ op: 'set_widget', id: 99, name: 'color', value: 1 }], { liteGraph: {}, sync: async () => 2 }))
  assert.equal(captures, 1, 'a batch that changed nothing records nothing')

  let checked = 0
  tab.changeTracker = { checkState() { checked += 1 } }
  await applyEdits(app, [{ op: 'set_widget', id: 4, name: 'color', value: 128 }], { liteGraph: {}, sync: async () => 3 })
  assert.equal(checked, 1, 'an older frontend records the edit through checkState')

  tab.changeTracker = { captureCanvasState() { throw new Error('tracker busy') } }
  const kept = await applyEdits(app, [{ op: 'set_widget', id: 4, name: 'color', value: 64 }], { liteGraph: {}, sync: async () => 4 })
  assert.equal(kept.revision, 4, 'a refused capture does not fail the edit')
}

// A partial batch mirrors completed edits and changes from a failing callback.
{
  const { applyEdits } = mod.__ops
  const { graph, nodes } = makeGraph()
  const existing = makeNode(graph, 7, [], [{ name: 'steps', value: 12 }])
  const brokenWidget = { name: 'steps', value: 2, callback: () => { throw new Error('initial widget callback failed') } }
  const added = makeNode(graph, 8, [], [brokenWidget])
  nodes.set(7, existing)
  const operations = [
    { op: 'set_widget', id: 7, name: 'steps', value: 6 },
    { op: 'add_node', id: 8, type: 'Test', widgets: { steps: 8 } },
    { op: 'remove_node', id: 7 },
  ]
  let synced = 0
  await assert.rejects(applyEdits({ rootGraph: graph }, operations, {
    liteGraph: { createNode: () => added },
    sync: async () => {
      synced += 1
      assert.equal(nodes.get(7).widgets[0].value, 6)
      assert.equal(nodes.get(8).widgets[0].value, 8)
      return 43
    },
  }), error => {
    assert.ok(error instanceof Error && 'receipt' in error)
    assert.deepEqual(error.receipt, {
      applied: 1, nodes: 2, links: 0, operations: [operations[0]],
      failed: { index: 1, op: 'add_node', error: 'initial widget callback failed' }, revision: 43, syncError: null,
      state: 'partial',
    })
    return true
  })
  assert.equal(synced, 1)
}

// A first edit can mutate the graph before throwing. Its failure and a failed
// sync must both survive the reply even though no operation completed.
{
  const { applyEdits } = mod.__ops
  const { graph, nodes } = makeGraph()
  const widget = { name: 'steps', value: 2, callback: () => { throw new Error('widget callback failed') } }
  nodes.set(7, makeNode(graph, 7, [], [widget]))
  let synced = 0
  await assert.rejects(applyEdits({ rootGraph: graph }, [{ op: 'set_widget', id: 7, name: 'steps', value: 6 }], {
    liteGraph: {},
    sync: async () => {
      synced += 1
      throw new Error('HTTP 500')
    },
  }), error => {
    assert.ok(error instanceof Error && 'receipt' in error)
    assert.deepEqual(error.receipt, {
      applied: 0, nodes: 1, links: 0, operations: [],
      failed: { index: 0, op: 'set_widget', error: 'widget callback failed' }, revision: null,
      syncError: 'The Host did not confirm the updated graph. Check the editor before retrying the edit (HTTP 500)',
      state: 'sync_unconfirmed',
    })
    return true
  })
  assert.equal(synced, 1)
  assert.equal(widget.value, 6)
}

// The first edit lands, a rejected connection is not a success, and a failed
// sync still reports that the canvas may already differ from the Host.
{
  const { applyEdits } = mod.__ops
  const { graph, nodes } = makeGraph()
  const widget = { name: 'steps', value: 12 }
  const source = makeNode(graph, 5)
  const target = makeNode(graph, 7, ['positive'], [widget])
  nodes.set(5, source)
  nodes.set(7, target)
  source.connect = () => null
  await assert.rejects(applyEdits({ rootGraph: graph }, [
    { op: 'set_widget', id: 7, name: 'steps', value: 6 },
    { op: 'connect', from: { id: 5, output: 0 }, to: { id: 7, input: 'positive' } },
    { op: 'remove_node', id: 7 },
  ], {
    liteGraph: {},
    sync: async () => { throw new Error('HTTP 500') },
  }), error => {
    assert.ok(error instanceof Error && 'receipt' in error)
    assert.equal(widget.value, 6, 'the completed edit stays on the canvas')
    assert.equal(target.inputs[0].link, null, 'a rejected connection is not left as success')
    assert.equal(nodes.has(7), true, 'operations after the failure do not run')
    assert.deepEqual(error.receipt, {
      applied: 1, nodes: 2, links: 0,
      operations: [{ op: 'set_widget', id: 7, name: 'steps', value: 6 }],
      failed: { index: 1, op: 'connect', error: 'ComfyUI did not connect 5:0 to 7.positive' },
      revision: null,
      syncError: 'The Host did not confirm the updated graph. Check the editor before retrying the edit (HTTP 500)',
      state: 'sync_unconfirmed',
    })
    return true
  })
}

// A library copy must not reuse a draft, even when the graph is unnamed.
{
  const { openLibraryCopy } = mod.__ops
  const draft = { path: 'draft', isModified: true }
  const copy = { path: 'copy', isModified: false }
  const message = mod.__ops.dependencyDraft(key => key, { name: 'test', versionId: 43 }, {
    missingNodes: [{ type: 'Custom' }, { type: 'Custom' }], missingModels: [{ value: 'q.safetensors' }], unverified: [],
    missingInputs: [{ value: 'background.png' }, { value: 'background.png' }],
  })
  assert.deepEqual(JSON.parse(message.split('\n')[1]), {
    workflow: 'test', versionId: 43, missingNodes: ['Custom'], missingModels: ['q.safetensors'], missingInputs: ['background.png'], unverified: 0,
  })
  const openWorkflows = [draft]
  const workflow = { nodes: [] }
  const app = {
    extensionManager: { workflow: { openWorkflows, isActive: tab => tab === openWorkflows.at(-1) } },
    async loadGraphData(graph, clean, restore, target) {
      assert.equal(target, null)
      assert.notEqual(graph, workflow)
      openWorkflows.push(copy)
    },
  }
  await assert.rejects(openLibraryCopy({}, workflow, async () => true, 'tab missing'), /tab missing/)
  await openLibraryCopy(app, workflow, async () => true, 'tab missing')
  assert.deepEqual(openWorkflows, [draft, copy])
  openWorkflows.pop()
  await assert.rejects(openLibraryCopy(app, workflow, async () => false, 'tab missing'), /Host did not confirm/)
  app.loadGraphData = async () => {}
  await assert.rejects(openLibraryCopy(app, workflow, async () => true, 'tab missing'), /tab missing/)
}

// Opening a checked file reuses that path's tab. A modified tab keeps its
// draft. An explicit copy and an external import never take the file's tab.
{
  const { openCheckedWorkflow, openLibraryCopy, workflowNameFromEditor } = mod.__ops
  const workflow = { nodes: [{ id: 2 }] }
  const draft = { path: 'workflows/Unsaved Workflow.json', filename: 'Unsaved Workflow', isTemporary: true, isModified: true }
  const file = {
    path: 'workflows/album/portrait.json', filename: 'portrait', isModified: false, isLoaded: true,
  }
  /** @type {any[]} */
  const open = [draft]
  /** @type {any} */
  let active = draft
  /** @type {{ data: any, target: any }[]} */
  const calls = []
  let indexed = false
  const manager = {
    openWorkflows: open,
    get activeWorkflow() { return active },
    isActive: tab => tab === active,
    syncWorkflows: async () => { indexed = true },
    getWorkflowByPath: path => (indexed && path === file.path ? file : null),
  }
  const app = {
    extensionManager: { workflow: manager },
    async loadGraphData(data, clean, restore, target) {
      calls.push({ data, target })
      if (target !== null && target !== undefined && typeof target === 'object') {
        active = target
        if (!open.includes(target)) open.push(target)
      } else {
        assert.equal(target, null)
        let n = 2
        let path = 'workflows/Unsaved Workflow.json'
        while (open.some(tab => tab.path === path)) {
          path = `workflows/Unsaved Workflow (${n}).json`
          n += 1
        }
        const tab = {
          path, filename: path.split('/').pop().replace(/\.json$/i, ''), isTemporary: true, isModified: false,
        }
        open.push(tab)
        active = tab
      }
      app.rootGraphOrUndefined = { _nodes: [], links: new Map(), setDirtyCanvas() {} }
    },
  }
  const sync = async () => true
  const cancelled = new AbortController()
  await assert.rejects(mod.__ops.openCheckedWorkflow({ ...app, reloadNodeDefs: async () => cancelled.abort() }, workflow, {
    label: 'Portrait', signal: cancelled.signal, sync: async () => assert.fail('stale sync'), failure: 'tab missing',
  }), { name: 'AbortError' })
  assert.equal(calls.length, 0, 'a workflow from a departed session must not reach loadGraphData')
  assert.equal(open.length, 1)
  assert.equal(open[0], draft)
  const opened = await openCheckedWorkflow(app, workflow, { name: 'album/portrait', sync, failure: 'tab missing' })
  assert.equal(indexed, true, 'a missing index is refreshed before the file tab is chosen')
  assert.equal(calls.at(-1).target, file, 'a closed file owns the loaded graph')
  assert.equal(file.filename, 'portrait', 'opening does not rewrite the store label')
  assert.equal(file.path, 'workflows/album/portrait.json')
  assert.equal(opened.path, file.path)
  assert.equal(opened.reused, false)
  assert.equal(opened.preserved, false)
  assert.equal(workflowNameFromEditor(app), 'album/portrait', 'the session name keeps the subfolder')
  assert.equal(open[0], draft, 'the draft beside the file stays open')

  calls.length = 0
  file.isModified = true
  file.activeState = { nodes: [{ id: 9 }], links: [] }
  active = draft
  const kept = await openCheckedWorkflow(app, workflow, { name: 'album/portrait', sync, failure: 'tab missing' })
  assert.equal(kept.reused, true)
  assert.equal(kept.preserved, true)
  assert.deepEqual(calls.at(-1).data, file.activeState, 'a modified tab loads its draft, not the checked file')
  assert.notDeepEqual(calls.at(-1).data, workflow)
  assert.equal(open.filter(tab => tab === file).length, 1, 'reusing the path does not open a second tab')

  calls.length = 0
  active = file
  const showing = await openCheckedWorkflow(app, workflow, { name: 'album/portrait', sync, failure: 'tab missing' })
  assert.equal(showing.preserved, true)
  assert.equal(calls.length, 0, 'the draft already on screen is not reloaded')

  file.isModified = false
  manager.createNewTemporary = (filename, graph) => {
    assert.notEqual(graph, workflow)
    const stem = String(filename).replace(/\.json$/i, '')
    let path = `workflows/${stem}.json`
    let n = 2
    while (open.some(tab => tab.path === path) || path === file.path) {
      const leaf = stem.split('/').pop()
      const dir = stem.slice(0, stem.length - leaf.length)
      path = `workflows/${dir}${leaf} (${n}).json`
      n += 1
    }
    return {
      path, filename: path.split('/').pop().replace(/\.json$/i, ''), isTemporary: true, isModified: false,
    }
  }
  const copied = await openLibraryCopy(app, workflow, sync, 'tab missing', 'album/portrait')
  assert.notEqual(calls.at(-1).target, file, 'an explicit copy does not reuse the file tab')
  assert.equal(copied.reused, false)
  assert.equal(copied.path, 'workflows/album/portrait (2).json')
  assert.equal(file.path, 'workflows/album/portrait.json')
  assert.equal(file.filename, 'portrait')
  assert.ok(open.includes(draft) && open.includes(file))

  const named = await openCheckedWorkflow(app, workflow, { label: 'from civitai', sync, failure: 'tab missing' })
  assert.equal(calls.at(-1).target.path, 'workflows/from civitai.json')
  assert.equal(named.path, 'workflows/from civitai.json')
  assert.equal(named.name, 'from civitai')
  assert.equal(named.reused, false)

  const blocked = await openLibraryCopy(app, workflow, sync, 'tab missing', '../escape')
  assert.equal(calls.at(-1).target, null, 'a label that leaves workflows/ stays unnamed')
  assert.equal(blocked.path, 'workflows/Unsaved Workflow (2).json')

  delete manager.createNewTemporary
  const unnamed = await openCheckedWorkflow(app, workflow, { label: 'Imported pack', sync, failure: 'tab missing' })
  assert.equal(calls.at(-1).target, null, 'without createNewTemporary the import stays an unnamed temporary')
  assert.equal(unnamed.path, 'workflows/Unsaved Workflow (3).json')
  assert.equal(file.filename, 'portrait')

  const lookup = manager.getWorkflowByPath
  manager.getWorkflowByPath = () => null
  calls.length = 0
  await assert.rejects(
    openCheckedWorkflow(app, workflow, { name: 'other', sync, failure: 'tab missing' }),
    /tab missing/,
  )
  assert.equal(calls.length, 0, 'a file the index does not know is not opened under a made-up path')
  manager.getWorkflowByPath = lookup

  app.loadGraphData = async () => { open.splice(0, open.length) }
  await assert.rejects(
    openCheckedWorkflow(app, workflow, { name: 'album/portrait', sync, failure: 'tab missing' }),
    /tab missing/,
  )
}

// The open file's tab is reused without replacing an edit that only the panel
// made: comfyui_workflow_load put the file in its own tab, comfyui_edit changed
// it, and Open workflow from the preflight must keep that draft.
{
  const { applyEdits, openCheckedWorkflow } = mod.__ops
  const { graph, nodes } = makeGraph()
  const widget = { name: 'color', value: 0 }
  nodes.set(4, makeNode(graph, 4, [], [widget]))
  const disk = { nodes: [{ id: 4, widgets_values: [0] }], links: [] }
  const tab = {
    path: 'workflows/v5-test-wf.json', filename: 'v5-test-wf', isModified: false, isLoaded: true,
    initialState: disk, activeState: disk,
  }
  tab.changeTracker = {
    captureCanvasState() {
      const live = { nodes: [{ id: 4, widgets_values: [widget.value] }], links: [] }
      if (JSON.stringify(live) === JSON.stringify(tab.activeState)) return
      tab.activeState = live
      tab.isModified = JSON.stringify(live) !== JSON.stringify(tab.initialState)
    },
  }
  const other = { path: 'workflows/other.json', filename: 'other', isModified: false, isLoaded: true, activeState: { nodes: [], links: [] } }
  /** @type {any} */
  let active = tab
  /** @type {{ data: any, target: any }[]} */
  const calls = []
  const manager = {
    openWorkflows: [other, tab],
    get activeWorkflow() { return active },
    isActive: entry => entry === active,
    getWorkflowByPath: path => [other, tab].find(entry => entry.path === path) ?? null,
  }
  const app = {
    rootGraph: graph,
    extensionManager: { workflow: manager },
    async loadGraphData(data, clean, restore, target) {
      calls.push({ data, target })
      active = target
      widget.value = data.nodes[0]?.widgets_values?.[0] ?? widget.value
    },
  }
  const sync = async () => true

  await applyEdits(app, [{ op: 'set_widget', id: 4, name: 'color', value: 255 }], { liteGraph: {}, sync: async () => 1 })
  const showing = await openCheckedWorkflow(app, disk, { name: 'v5-test-wf', sync, failure: 'tab missing' })
  assert.equal(showing.reused, true)
  assert.equal(showing.preserved, true, 'the panel edit counts as unsaved work')
  assert.equal(calls.length, 0, 'the edited tab on screen is not reloaded from the file')
  assert.equal(widget.value, 255, 'the unsaved edit stays on the canvas')

  active = other
  const back = await openCheckedWorkflow(app, disk, { name: 'v5-test-wf', sync, failure: 'tab missing' })
  assert.equal(back.preserved, true)
  assert.equal(calls.at(-1).target, tab, 'the file tab is reused, not a new one')
  assert.equal(calls.at(-1).data.nodes[0].widgets_values[0], 255, 'switching back shows the draft, not the file')
  assert.equal(manager.openWorkflows.length, 2)

  // An edit the tracker has not captured yet is recorded before the decision.
  calls.length = 0
  tab.isModified = false
  tab.initialState = tab.activeState = { nodes: [{ id: 4, widgets_values: [255] }], links: [] }
  widget.value = 7
  const pending = await openCheckedWorkflow(app, disk, { name: 'v5-test-wf', sync, failure: 'tab missing' })
  assert.equal(pending.preserved, true)
  assert.equal(calls.length, 0)
  assert.equal(widget.value, 7)

  // A tab with nothing to keep still shows the checked file.
  tab.isModified = false
  tab.initialState = tab.activeState = { nodes: [{ id: 4, widgets_values: [7] }], links: [] }
  const fresh = await openCheckedWorkflow(app, disk, { name: 'v5-test-wf', sync, failure: 'tab missing' })
  assert.equal(fresh.preserved, false)
  assert.equal(calls.at(-1).target, tab)
  assert.equal(widget.value, 0)
}

// The load is not done when the editor shows the graph: the Host has to have
// it. `syncNow` reports its own failure and returns, so the load must check the
// result or the tool reports success over a stale mirrored workflow.
{
  const { loadWorkflow } = mod.__ops
  const graph = {
    _nodes: [1, 2],
    links: new Map([[1, {}]]),
    setDirtyCanvas() {},
  }
  /** @type {any} */
  const app = {
    isGraphReady: true,
    async loadGraphData(workflow) {
      app.loadedNodes = workflow.nodes.length
      app.rootGraphOrUndefined = graph
    },
  }
  const fitted = []
  let syncCalls = 0
  const result = await loadWorkflow(app, { nodes: [1, 2], links: [] }, {
    fit: target => {
      fitted.push(target)
      return Promise.resolve(true)
    },
    sync: async () => {
      syncCalls += 1
      return true
    },
  })
  assert.deepEqual(result, { applied: 1, nodes: 2, links: 1, operations: [{ op: 'load_workflow' }] })
  assert.deepEqual(fitted, [app], 'the loaded graph is framed')
  assert.equal(syncCalls, 1)
  assert.equal(app.loadedNodes, 2)

  // The editor keeps an indexed file in its own tab. A file missing from the
  // frontend index can still open temporarily.
  {
    const owners = []
    const store = {
      isGraphReady: true,
      extensionManager: {
        workflow: {
          getWorkflowByPath: path => (path === 'workflows/portrait.json' ? { path } : undefined),
        },
      },
      async loadGraphData(workflow, clean, restore, owner) {
        owners.push(owner)
        store.rootGraphOrUndefined = graph
      },
    }
    const hooks = { fit: async () => true, sync: async () => true }
    await loadWorkflow(store, { nodes: [1], links: [] }, { ...hooks, name: 'portrait' })
    assert.equal(owners[0]?.path, 'workflows/portrait.json', 'the file tab owns the loaded graph')
    await loadWorkflow(store, { nodes: [1], links: [] }, { ...hooks, name: 'unindexed' })
    assert.equal(owners[1], null, 'an unindexed file can open as a temporary tab')
    await loadWorkflow(store, { nodes: [1], links: [] }, hooks)
    assert.equal(owners[2], null, 'a load without a name has no file to look up')
  }

  // A second load must not open another "Unsaved Workflow" beside the one
  // already showing. A known file still owns its own tab, and the unmodified
  // draft it replaces is closed. A modified draft and a different saved file
  // are left alone.
  {
    const owners = []
    const portrait = { path: 'workflows/portrait.json' }
    const graph = { _nodes: [1], links: new Map(), setDirtyCanvas() {} }
    const make = (active, open) => {
      const closed = []
      const app = {
        isGraphReady: true,
        rootGraphOrUndefined: { _nodes: [] },
        extensionManager: {
          workflow: {
            activeWorkflow: active,
            openWorkflows: open,
            getWorkflowByPath: path => (path === portrait.path ? portrait : undefined),
            closeWorkflow(workflow) { closed.push(workflow) },
          },
        },
        async loadGraphData(workflow, clean, restore, owner) {
          owners.push(owner)
          app.extensionManager.workflow.activeWorkflow = owner
          app.rootGraphOrUndefined = graph
        },
      }
      return { app, closed }
    }
    const hooks = { fit: async () => true, sync: async () => true }
    const draft = { path: 'workflows/Unsaved Workflow.json', filename: 'Unsaved Workflow', isTemporary: true, isModified: false, activeState: { nodes: [], groups: [] } }
    const replaced = make(draft, [draft])
    await loadWorkflow(replaced.app, { nodes: [1], links: [] }, { ...hooks, name: 'unindexed' })
    assert.equal(owners.at(-1), draft, 'an unindexed file reuses the open draft')
    assert.deepEqual(replaced.closed, [], 'the draft being loaded stays open')

    const renamed = { path: 'workflows/Unsaved Workflow.json', filename: 'unindexed', isTemporary: true, isModified: false }
    const byLabel = make(draft, [draft, renamed])
    await loadWorkflow(byLabel.app, { nodes: [1], links: [] }, { ...hooks, name: 'unindexed' })
    assert.equal(owners.at(-1), renamed, 'an open tab with that name is reused when the store has no file')
    assert.deepEqual(byLabel.closed, [], 'both tabs share a path, and the store would drop the one just loaded')

    const intoFile = make(draft, [draft])
    await loadWorkflow(intoFile.app, { nodes: [1], links: [] }, { ...hooks, name: 'portrait' })
    assert.equal(owners.at(-1), portrait, 'a known file still owns the load')
    assert.deepEqual(intoFile.closed, [draft], 'opening that file closes the unmodified draft')

    const dirty = { path: 'workflows/Unsaved Workflow (2).json', filename: 'Unsaved Workflow (2)', isTemporary: true, isModified: true }
    const kept = make(dirty, [dirty])
    await loadWorkflow(kept.app, { nodes: [1], links: [] }, { ...hooks, name: 'portrait' })
    assert.equal(owners.at(-1), portrait)
    assert.deepEqual(kept.closed, [], 'a modified draft is left for the user')

    const other = { path: 'workflows/other.json', filename: 'other', isTemporary: false, isModified: false }
    const saved = make(other, [other])
    await loadWorkflow(saved.app, { nodes: [1], links: [] }, { ...hooks, name: 'unindexed' })
    assert.equal(owners.at(-1), null, 'a different saved file is not overwritten')
    assert.deepEqual(saved.closed, [])

    const duplicateA = { path: 'workflows/a/unindexed.json', filename: 'unindexed', isTemporary: false }
    const duplicateB = { path: 'workflows/b/unindexed.json', filename: 'unindexed', isTemporary: false }
    const ambiguous = make(draft, [draft, duplicateA, duplicateB])
    await loadWorkflow(ambiguous.app, { nodes: [1], links: [] }, { ...hooks, name: 'unindexed' })
    assert.equal(owners.at(-1), draft, 'two tabs with the same label are not a guess')

    const samePath = { path: portrait.path, filename: 'Unsaved Workflow', isTemporary: true, isModified: false }
    const collided = make(samePath, [samePath])
    await loadWorkflow(collided.app, { nodes: [1], links: [] }, { ...hooks, name: 'portrait' })
    assert.equal(owners.at(-1), portrait)
    assert.deepEqual(collided.closed, [], 'the store drops every tab with that path, including the file just opened')

    const showing = make(draft, [draft])
    showing.app.extensionManager.workflow.isActive = workflow => workflow === draft
    await loadWorkflow(showing.app, { nodes: [1], links: [] }, { ...hooks, name: 'portrait' })
    assert.deepEqual(showing.closed, [], 'a draft that is still the active tab is not removed out from under the canvas')
  }

  // The editor accepted the workflow but the Host did not: the load rejects
  // rather than returning counts the Host's mirrored graph does not match.
  await assert.rejects(
    loadWorkflow(app, { nodes: [1, 2], links: [] }, {
      fit: async () => true,
      sync: async () => false,
    }),
    /did not receive it/,
  )
}

// Every tab the editor has open is page state the Host cannot see for itself:
// the Host mirrors one graph, so the tab list is the only way a reply can say
// which tab the user is looking at and what else is open beside it.
{
  const { readTabs, tabLabel } = mod.__ops
  const open = [
    { path: 'workflows/deepseek-chan-emoji.json', filename: 'deepseek-chan-emoji', isTemporary: false, isModified: false },
    { path: 'workflows/Unsaved Workflow.json', filename: 'Unsaved Workflow', isTemporary: true, isModified: true },
    { path: '' },
  ]
  const app = {
    extensionManager: { workflow: { openWorkflows: open, isActive: workflow => workflow === open[0] } },
  }
  assert.deepEqual(readTabs(app), [
    { name: 'deepseek-chan-emoji', path: 'workflows/deepseek-chan-emoji.json', temporary: false, modified: false, active: true },
    { name: 'Unsaved Workflow', path: 'workflows/Unsaved Workflow.json', temporary: true, modified: true, active: false },
  ], 'the active flag is the store\'s own answer, not a guess')
  assert.equal(tabLabel(open[1]), 'Unsaved Workflow', 'a tab label is the label, even when no file has it')
  assert.equal(tabLabel({ filename: 'sub/folder/pack.json' }), 'pack')
  assert.equal(tabLabel({}), null)
  assert.deepEqual(readTabs({}), [], 'a frontend without the store reports no tabs rather than failing')
}

// New session still asks while a tab is dirty. The iframe stays mounted.
{
  const { hasUnsavedWorkflow, isComposingKey } = mod.__ops
  const active = { isTemporary: true, isModified: false, path: 'workflows/Unsaved Workflow.json' }
  const other = { path: 'workflows/example.json', isModified: false }
  const app = { extensionManager: { workflow: { activeWorkflow: active, openWorkflows: [other] } }, graph: { _nodes: [] } }
  assert.equal(hasUnsavedWorkflow(null), false)
  assert.equal(hasUnsavedWorkflow(app), false, 'an untouched blank tab needs no prompt')
  app.graph._nodes.push({ id: 1 })
  assert.equal(hasUnsavedWorkflow(app), true, 'a temporary graph still needs saving')
  active.isTemporary = false
  assert.equal(hasUnsavedWorkflow(app), false)
  other.isModified = true
  assert.equal(hasUnsavedWorkflow(app), true, 'a modified inactive tab needs a prompt')
  other.isModified = false
  active.isModified = true
  assert.equal(hasUnsavedWorkflow(app), true, 'check the active tab even when omitted by the tab list')
  assert.equal(isComposingKey({ isComposing: true, keyCode: 13 }), true)
  assert.equal(isComposingKey({ isComposing: false, keyCode: 229 }), true)
  assert.equal(isComposingKey({ isComposing: false, keyCode: 13 }), false)
}

// A new session opens a 0-node tab beside the current one. The rollback uses
// the live graph, not a stale tab snapshot. An unreadable mirror is not overwritten.
{
  const { blankWorkflowGraph, openBlankTab, adoptSessionCanvas, sessionCanvasAction, liveNodeCount, createSync } = mod.__ops
  assert.equal(blankWorkflowGraph(null).nodes.length, 0)
  assert.equal(blankWorkflowGraph({ comfyAPI: { defaultGraph: { blankGraph: { nodes: [{ id: 1 }], links: [] } } } }).nodes.length, 0)
  assert.equal(blankWorkflowGraph({ comfyAPI: { defaultGraph: { blankGraph: { nodes: [], links: [], marker: 1 } } } }).marker, 1)
  assert.equal(sessionCanvasAction(true, { found: true, nodes: 4 }), 'restore')
  assert.equal(sessionCanvasAction(false, { found: true, nodes: 4 }), 'occupied')
  assert.equal(sessionCanvasAction(false, { found: true, nodes: 0 }), 'blank')
  assert.equal(sessionCanvasAction(false, { found: false, nodes: null }), 'blank')
  assert.equal(sessionCanvasAction(false, null), 'occupied', 'an unreadable mirror is not replaced')

  const blank = blankWorkflowGraph(null)
  const makeEditor = ({ fail = false } = {}) => {
    const graph = {
      _nodes: [{ id: 7 }],
      links: new Map(),
      setDirtyCanvas() {},
      serialize: () => ({ nodes: [{ id: 7, type: 'Live' }], links: [] }),
    }
    const previous = {
      path: 'workflows/portrait.json', filename: 'portrait', isModified: true, isTemporary: false,
      activeState: { nodes: [{ id: 1, type: 'Stale' }], links: [] },
    }
    const open = [previous]
    let active = previous
    const calls = []
    const app = {
      extensionManager: { workflow: {
        get activeWorkflow() { return active },
        openWorkflows: open,
        isActive: tab => tab === active,
      } },
      rootGraph: graph,
      async loadGraphData(workflow, _clean, _restore, owner) {
        calls.push({ owner: owner ?? null, id: workflow.nodes?.[0]?.id ?? null, count: workflow.nodes?.length ?? -1 })
        if (fail && owner == null) {
          graph._nodes = [{ id: 99 }]
          return
        }
        if (owner == null) {
          const tab = {
            path: `workflows/Unsaved ${open.length}.json`, filename: 'Unsaved Workflow',
            isTemporary: true, isModified: false, activeState: workflow,
          }
          open.push(tab)
          active = tab
        } else {
          active = owner
        }
        graph._nodes = (workflow.nodes ?? []).map(node => ({ id: node.id }))
      },
    }
    return { app, open, previous, calls, graph, active: () => active }
  }

  {
    const editor = makeEditor()
    const opened = await openBlankTab(editor.app, blank)
    assert.equal(opened.nodes, 0)
    assert.equal(liveNodeCount(editor.app), 0)
    assert.equal(editor.open.includes(editor.previous), true)
    assert.notEqual(opened.active, editor.previous)
    assert.equal(editor.previous.activeState.nodes[0].type, 'Stale', 'the previous tab object is not rewritten')
  }
  {
    const editor = makeEditor()
    const created = []
    editor.app.extensionManager.workflow.createNewTemporary = (_name, graph) => {
      const tab = { path: 'workflows/Unsaved Workflow.json', filename: 'Unsaved Workflow', isTemporary: true, isModified: false, activeState: graph }
      editor.open.push(tab)
      created.push(tab)
      return tab
    }
    const opened = await openBlankTab(editor.app, blank)
    assert.equal(editor.calls[0].owner, created[0], 'a new temporary tab receives the blank graph')
    assert.equal(opened.active, created[0])
    assert.equal(editor.open.includes(editor.previous), true)
  }
  {
    const editor = makeEditor({ fail: true })
    await assert.rejects(openBlankTab(editor.app, blank), /not an empty graph/)
    assert.equal(editor.calls.at(-1).owner, editor.previous)
    assert.equal(editor.calls.at(-1).id, 7, 'rollback restores the live graph, not activeState')
    assert.equal(editor.active(), editor.previous)
  }
  {
    const editor = makeEditor()
    const tabs = new Map()
    const opened = await adoptSessionCanvas(editor.app, { sessionId: 'ses-b', from: 'ses-a', tabs, blank })
    assert.equal(opened.action, 'blank')
    assert.equal(tabs.get('ses-a'), editor.previous)
    const back = await adoptSessionCanvas(editor.app, { sessionId: 'ses-a', from: 'ses-b', tabs, blank })
    assert.equal(back.action, 'restore')
    assert.equal(editor.active(), editor.previous)
    assert.equal(back.nodes, 1)
  }

  {
    let reads = 0
    const held = createSync({
      debounceMs: 0,
      sessionId: 'ses-a',
      allow: () => false,
      editor: () => { reads += 1; return null },
      post: async () => { throw new Error('posted') },
      now: () => 1,
    })
    const skipped = await held.push(true)
    assert.equal(skipped.posted, false)
    assert.equal(skipped.held, true)
    assert.equal(reads, 0, 'a held push does not read the editor')
    /** @type {(() => void) | undefined} */
    let release
    const sync = createSync({
      debounceMs: 0,
      sessionId: 'ses-a',
      editor: () => ({
        graph: () => ({ serialize: () => ({ nodes: [], links: [] }) }),
        serialize: () => ({ nodes: [], links: [] }),
        selection: () => [],
        name: () => null,
        tabs: () => [],
        clientId: () => '0123456789abcdef',
        project: () => ({}),
        toPrompt: () => Promise.resolve(null),
      }),
      post: () => new Promise(resolve => { release = () => resolve({ accepted: true, revision: 1, name: null }) }),
      now: () => 2,
    })
    const pending = sync.push(true)
    let done = false
    const settled = sync.settled().then(() => { done = true })
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(done, false)
    if (release === undefined) throw new Error('the post did not start')
    release()
    await pending
    await settled
    assert.equal(done, true)
  }
}

// Switching a tab loads that tab's own state. Reading the file instead would
// throw away the edits the tab is holding, which is exactly what the user is
// coming back to.
{
  const { switchTab } = mod.__ops
  const target = {
    path: 'workflows/portrait.json', filename: 'portrait', isLoaded: true,
    activeState: { nodes: [{ id: 1 }], links: [] },
  }
  const calls = []
  const graph = { _nodes: [1], links: new Map(), setDirtyCanvas() {} }
  const app = {
    extensionManager: { workflow: { openWorkflows: [target], isActive: () => true } },
    async loadGraphData(workflow, clean, restore, owner) {
      calls.push({ workflow, owner })
      app.rootGraphOrUndefined = graph
    },
  }
  const hooks = { fit: async () => true, sync: async () => true }
  const result = await switchTab(app, { name: 'portrait' }, hooks)
  assert.equal(result.switched, 'portrait')
  assert.equal(result.nodes, 1)
  assert.equal(calls[0].owner, target, 'the tab owns the graph it loads')
  assert.notEqual(calls[0].workflow, target.activeState, 'the tab state is cloned, so the store keeps its own copy')
  assert.deepEqual(calls[0].workflow, target.activeState)
  await assert.rejects(switchTab(app, { name: 'missing' }, hooks), /No open tab is named/)
  await assert.rejects(switchTab(app, { name: 'portrait' }, { ...hooks, sync: async () => false }), /did not receive it/)
}

// Closing: a clean tab moves off first, a tab with unsaved work asks the user
// through ComfyUI's own dialog, and the command answers before they do.
{
  const { closeTab } = mod.__ops
  const makeApp = ({ modified = false, temporary = false, dialog = null, save = async () => {}, single = false } = {}) => {
    const other = { path: 'workflows/other.json', filename: 'other', isLoaded: true, activeState: { nodes: [], links: [] } }
    const target = {
      path: 'workflows/portrait.json', filename: 'portrait', isLoaded: true,
      isModified: modified, isTemporary: temporary, activeState: { nodes: [], links: [] },
    }
    const closed = []
    const loaded = []
    const manager = {
      openWorkflows: single ? [target] : [target, other],
      isActive: workflow => workflow === target,
      saveWorkflow: save,
      closeWorkflow(workflow) {
        closed.push(workflow)
        manager.openWorkflows = manager.openWorkflows.filter(entry => entry !== workflow)
      },
    }
    const app = {
      extensionManager: { dialog, workflow: manager },
      async loadGraphData(workflow, clean, restore, owner) {
        loaded.push(owner)
        app.rootGraphOrUndefined = { _nodes: [], links: new Map(), setDirtyCanvas() {} }
      },
    }
    return { app, target, closed, loaded }
  }

  {
    const { app, target, closed, loaded } = makeApp()
    let syncs = 0
    const result = await closeTab(app, { name: 'portrait' }, { sync: async () => { syncs += 1; return true } })
    assert.equal(result.status, 'closed')
    assert.deepEqual(result.remaining, ['other'])
    assert.deepEqual(closed, [target])
    assert.deepEqual(loaded, [{ path: 'workflows/other.json', filename: 'other', isLoaded: true, activeState: { nodes: [], links: [] } }], 'the editor moves off the tab before it closes')
    assert.equal(syncs, 1)
  }

  {
    /** @type {any} */
    let asked = null
    const { app, closed } = makeApp({ modified: true, dialog: { confirm: input => { asked = input; return new Promise(() => {}) } } })
    const result = await closeTab(app, { name: 'portrait' }, { sync: async () => true })
    assert.equal(result.status, 'awaiting-confirmation', 'the command does not wait for the user')
    assert.equal(asked.type, 'dirtyClose')
    assert.deepEqual(asked.itemList, ['workflows/portrait.json'])
    assert.equal(asked.denyLabel, 'Close without saving')
    assert.equal(closed.length, 0, 'nothing closes before the user answers')
  }

  {
    const saved = []
    const { app, target, closed } = makeApp({
      modified: true,
      dialog: { confirm: async () => true },
      save: async workflow => { saved.push(workflow) },
    })
    assert.equal((await closeTab(app, { name: 'portrait' }, { sync: async () => true })).status, 'awaiting-confirmation')
    await new Promise(resolve => setTimeout(resolve, 0))
    assert.deepEqual(saved, [target], 'confirming saves first')
    assert.deepEqual(closed, [target], 'and only then closes')
  }

  {
    const { app, closed } = makeApp({ modified: true, dialog: { confirm: async () => false } })
    await closeTab(app, { name: 'portrait' }, { sync: async () => true })
    await new Promise(resolve => setTimeout(resolve, 0))
    assert.deepEqual(closed.map(workflow => workflow.filename), ['portrait'], 'closing without saving closes')
  }

  {
    const { app, closed } = makeApp({ modified: true, dialog: { confirm: async () => null } })
    await closeTab(app, { name: 'portrait' }, { sync: async () => true })
    await new Promise(resolve => setTimeout(resolve, 0))
    assert.equal(closed.length, 0, 'cancelling keeps the tab')
  }

  {
    const { app } = makeApp({ modified: true, temporary: true })
    await assert.rejects(closeTab(app, { name: 'portrait' }, { sync: async () => true }), /no file to save/)
  }

  // A frontend without a dialog cannot ask whether to save. Saying "awaiting
  // the user" there would be a lie: nobody was asked.
  {
    const { app, closed } = makeApp({ modified: true, dialog: null })
    await assert.rejects(
      closeTab(app, { name: 'portrait' }, { sync: async () => true }),
      /cannot ask whether to save/,
    )
    assert.equal(closed.length, 0)
  }

  // A save that fails must leave the tab open, not close over the work.
  {
    const { app, closed } = makeApp({
      modified: true,
      dialog: { confirm: async () => true },
      save: async () => { throw new Error('disk full') },
    })
    const quiet = console.error
    console.error = () => {}
    try {
      await closeTab(app, { name: 'portrait' }, { sync: async () => true })
      await new Promise(resolve => setTimeout(resolve, 0))
    } finally {
      console.error = quiet
    }
    assert.equal(closed.length, 0, 'a failed save leaves the tab open')
  }

  // The last tab: the editor loads its default workflow instead of keeping a
  // graph no tab owns.
  {
    const { app, target, closed } = makeApp({ single: true })
    let defaults = 0
    app.loadGraphData = async (...args) => {
      if (args.length === 0) defaults += 1
      app.rootGraphOrUndefined = { _nodes: [], links: new Map(), setDirtyCanvas() {} }
    }
    await closeTab(app, { name: 'portrait' }, { sync: async () => true })
    assert.equal(defaults, 1, 'closing the only tab falls back to the default workflow')
    assert.deepEqual(closed, [target])
  }
}

// A path addresses exactly one tab; a label two files share names the
// candidates instead of leaving the caller stuck.
{
  const { switchTab } = mod.__ops
  const first = { path: 'workflows/a/portrait.json', filename: 'portrait', isLoaded: true, activeState: { nodes: [], links: [] } }
  const second = { path: 'workflows/b/portrait.json', filename: 'portrait', isLoaded: true, activeState: { nodes: [], links: [] } }
  const app = {
    extensionManager: { workflow: { openWorkflows: [first, second], isActive: () => true } },
    async loadGraphData(workflow, clean, restore, owner) {
      app.owner = owner
      app.rootGraphOrUndefined = { _nodes: [], links: new Map(), setDirtyCanvas() {} }
    },
  }
  const hooks = { fit: async () => true, sync: async () => true }
  const byPath = await switchTab(app, { path: 'workflows/b/portrait.json' }, hooks)
  assert.equal(byPath.path, 'workflows/b/portrait.json')
  assert.equal(app.owner, second, 'a path picks the exact tab, not the first label match')
  await assert.rejects(
    switchTab(app, { name: 'portrait' }, hooks),
    /address one by its path instead: workflows\/a\/portrait\.json, workflows\/b\/portrait\.json/,
  )
  await assert.rejects(switchTab(app, { path: 'workflows/c/portrait.json' }, hooks), /No open tab has the path/)
}

// The editor's name is its file identity: the label ComfyUI shows and the path
// Save writes to. The panel reports it to the Host, and shows a Host-side name
// back once the file it names is known to exist (that check lives in
// `adoptWorkflowName`, which needs a page).
{
  const { workflowNameFromEditor, bindWorkflowLabel } = mod.__ops
  const editor = filename => ({
    extensionManager: { workflow: { activeWorkflow: { filename } } },
  })

  assert.equal(workflowNameFromEditor(editor('deepseek-chan-emoji.json')), 'deepseek-chan-emoji')
  assert.equal(workflowNameFromEditor(editor('sub/folder/pack.v2.json')), 'pack.v2')
  assert.equal(workflowNameFromEditor(editor(null)), null, 'an unsaved canvas has no name')
  assert.equal(workflowNameFromEditor(editor('')), null)
  // 1.57 writes ComfyUI's own "Unsaved Workflow" label into `filename` instead
  // of leaving it empty. It is a label, not a file: reporting it renamed the
  // session's workflow after every load made into a temporary tab.
  assert.equal(workflowNameFromEditor(editor('Unsaved Workflow')), null)
  assert.equal(workflowNameFromEditor(editor('workflows/Unsaved Workflow.json')), null)
  assert.equal(workflowNameFromEditor(editor('Unsaved Workflow (2)')), null, 'a duplicated draft keeps the label')
  assert.equal(workflowNameFromEditor(editor('Unsaved')), 'Unsaved', 'only the whole label is the placeholder')
  assert.equal(workflowNameFromEditor({}), null, 'a frontend without a workflow service has no name')
  assert.equal(workflowNameFromEditor(null), null)

  const unsaved = editor(null)
  assert.equal(bindWorkflowLabel(unsaved, 'portrait'), true)
  assert.equal(workflowNameFromEditor(unsaved), 'portrait', 'the tab now names the workflow')
  assert.equal(unsaved.extensionManager.workflow.activeWorkflow.path, 'workflows/portrait.json', 'Save keeps writing under workflows/')
  assert.equal(bindWorkflowLabel(unsaved, 'album/portrait'), true)
  assert.equal(unsaved.extensionManager.workflow.activeWorkflow.filename, 'portrait')
  assert.equal(workflowNameFromEditor(unsaved), 'album/portrait')

  // A tool load replaces the canvas, so the tab has to move with it: leaving
  // the old file name would make Save write the loaded graph over the old file.
  const saved = editor('other.json')
  assert.equal(bindWorkflowLabel(saved, 'portrait'), true)
  assert.equal(workflowNameFromEditor(saved), 'portrait')

  assert.equal(bindWorkflowLabel(editor(null), ''), false)
  assert.equal(bindWorkflowLabel({}, 'portrait'), false, 'no workflow service means nothing to rename')

  // The tab takes the frontend's own convention: `filename` without the
  // extension, `path` under `workflows/`. Anything else makes the store miss
  // the workflow and can send Save somewhere the tab does not name.
  {
    const draft = { filename: 'Unsaved Workflow', path: 'workflows/Unsaved Workflow.json' }
    assert.equal(bindWorkflowLabel({ extensionManager: { workflow: { activeWorkflow: draft } } }, 'portrait'), true)
    assert.equal(draft.filename, 'portrait', 'the tab shows the name, not the file name')
    assert.equal(draft.path, 'workflows/portrait.json')
  }
}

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

  const makeSync = (state, responses = []) => {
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
    assert.equal(stale.hostRevision, null, 'the newer revision cannot confirm the discarded snapshot')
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
    assert.equal(skipped.hostRevision, null, 'the edit snapshot was never posted')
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
    assert.equal(sync.snapshot().revision, 50)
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
    assert.equal(sync.snapshot().revision, 1, 'the local counter still advances before the POST, as before')
    assert.equal((await sync.push(false)).posted, true, 'the forgotten signature makes the next tick retry')
    assert.equal(calls.length, 2)
  }
}

// A preview event arrives as binary in two shapes, and the panel has to reduce
// both to the same record without ever handing the Blob to the Host. The URL
// itself stays in the component: nothing here mocks a browser.
{
  const { readPreview, progressSummary, applyRunEvent, runLabel, cancelLabel } = mod.__ops
  const blob = new Blob(['png'], { type: 'image/png' })

  assert.deepEqual(readPreview(blob), { blob, nodeId: null, promptId: null }, 'b_preview carries the Blob itself')
  assert.deepEqual(
    readPreview({ blob, nodeId: 12, promptId: 'p1' }),
    { blob, nodeId: '12', promptId: 'p1' },
    'b_preview_with_metadata names the node and the prompt',
  )
  assert.deepEqual(
    readPreview({ blob, node_id: '9', prompt_id: 'p2' }),
    { blob, nodeId: '9', promptId: 'p2' },
    'the ComfyUI spelling with underscores is understood too',
  )
  for (const bad of [null, undefined, {}, { blob: 'not a blob' }, { blob: null }, 7, 'preview']) {
    assert.equal(readPreview(bad), null, `bad preview payload ${String(bad)} is ignored`)
  }

  // `progress_state` maps every node in the prompt; the bar has one line.
  assert.deepEqual(
    progressSummary({
      nodes: {
        12: { value: 14, max: 20, state: 'running' },
        13: { value: 20, max: 20, state: 'finished' },
      },
    }),
    { node: '12', value: 14, max: 20 },
    'the running node wins over a finished one',
  )
  assert.deepEqual(
    progressSummary({
      nodes: {
        12: { value: 1, max: 10, state: 'running' },
        9: { value: 2, max: 10, state: 'running' },
      },
    }),
    { node: '9', value: 2, max: 10 },
    'the lowest id breaks a tie, so the bar does not flicker between nodes',
  )
  assert.deepEqual(
    progressSummary({ nodes: { 4: { value: 10, max: 10, state: 'finished' } } }),
    { node: '4', value: 10, max: 10 },
    'without a running node a finished node still has a number to show',
  )
  assert.equal(progressSummary({ nodes: { 4: { value: 1, max: 0, state: 'running' } } }), null)
  assert.equal(progressSummary({}), null)
  assert.equal(progressSummary(null), null)

  for (const key of ['runNode', 'runSeconds', 'runCancel', 'runCancelling', 'runCancelFailed']) {
    assert.equal(typeof en[key], 'string', `${key} exists in en`)
    assert.equal(typeof zh[key], 'string', `${key} exists in zh`)
  }

  const now = 1_700_000_010_000
  const active = {
    status: 'running',
    node: '12',
    value: 14,
    max: 20,
    startedAt: now - 5_000,
    files: [],
    preview: null,
    cancel: 'none',
  }
  assert.equal(
    runLabel(active, text, now),
    `${en.runNode.replace('{{node}}', '12')} · 14/20 · ${en.runSeconds.replace('{{seconds}}', '5')}`,
    'the line carries the node, the step count and the elapsed seconds',
  )
  assert.equal(
    runLabel({ ...active, node: null, value: null, max: null }, text, now),
    en.runSeconds.replace('{{seconds}}', '5'),
    'a started run with no node progress still shows its clock',
  )
  assert.equal(runLabel({ ...active, status: 'error' }, text, now), en.runFailed)
  assert.equal(runLabel({ ...active, status: 'interrupted' }, text, now), en.runInterrupted)
  assert.equal(runLabel({ ...active, cancel: 'failed' }, text, now), en.runCancelFailed, 'a failed cancel replaces the line')
  assert.equal(runLabel({ ...active, status: 'success' }, text, now), '')
  assert.equal(runLabel(null, text), '')
  assert.equal(cancelLabel({ cancel: 'busy' }, text), en.runCancelling)
  assert.equal(cancelLabel({ cancel: 'none' }, text), en.runCancel)

  // The transition, not the component, decides what a finished run leaves
  // behind: no thumbnail state, no cancel phase, and an empty bar line.
  const started = applyRunEvent(null, { kind: 'execution_start', promptId: 'p1' }, 1_000)
  assert.equal(started.status, 'running')
  assert.equal(started.promptId, 'p1')
  assert.equal(started.startedAt, 1_000, 'execution_start records when the run began')

  const previewed = applyRunEvent(started, { kind: 'preview', preview: { blob, nodeId: '12', promptId: 'p1' } }, 2_000)
  assert.equal(previewed.preview.blob, blob)
  assert.equal(previewed.promptId, 'p1')

  const stepped = applyRunEvent(previewed, { kind: 'progress_state', promptId: 'p1', node: '12', value: 14, max: 20 }, 3_000)
  assert.equal(stepped.node, '12')
  assert.equal(stepped.value, 14)

  const withFiles = applyRunEvent(stepped, { kind: 'executed', promptId: 'p1', node: '12', files: ['a.png'] }, 3_500)
  assert.deepEqual(withFiles.files, ['a.png'], 'executed output names are kept for the tooltip')
  const moreFiles = applyRunEvent(withFiles, { kind: 'executed', promptId: 'p1', node: '12', files: ['a.png', 'b.png'] }, 3_600)
  assert.deepEqual(moreFiles.files, ['a.png', 'b.png'], 'repeated names are not duplicated')

  const done = applyRunEvent(moreFiles, { kind: 'execution_success', promptId: 'p1' }, 5_000)
  assert.equal(done.status, 'success')
  assert.equal(done.preview, null, 'a finished run leaves no preview behind')
  assert.equal(runLabel(done, text, 5_000), '')

  assert.equal(applyRunEvent(previewed, { kind: 'execution_error', promptId: 'p1' }, 5_000).preview, null)
  const interrupted = applyRunEvent(previewed, { kind: 'execution_interrupted', promptId: 'p1' }, 5_000)
  assert.equal(interrupted.preview, null)
  assert.equal(runLabel(interrupted, text, 5_000), en.runInterrupted)

  const busy = applyRunEvent(started, { kind: 'cancel', state: 'busy' }, 3_000)
  assert.equal(cancelLabel(busy, text), en.runCancelling)
  assert.equal(
    runLabel(busy, text, 3_000),
    en.runSeconds.replace('{{seconds}}', '2'),
    'the button says Cancelling…; the progress line keeps its numbers',
  )
  const failed = applyRunEvent(busy, { kind: 'cancel', state: 'failed' }, 4_000)
  assert.equal(failed.cancel, 'failed')
  assert.equal(runLabel(failed, text, 4_000), en.runCancelFailed)
  const cancelled = applyRunEvent(busy, { kind: 'execution_interrupted', promptId: 'p1' }, 5_000)
  assert.equal(cancelled.cancel, 'none')
  assert.equal(cancelled.preview, null)

  // The component arms a 10 s fallback after a successful request; its release
  // is the same Cancel transition with no state, which must leave the run and
  // its progress exactly as they were.
  const released = applyRunEvent(busy, { kind: 'cancel', state: 'none' }, 13_000)
  assert.equal(released.cancel, 'none')
  assert.equal(released.status, 'running')
  assert.equal(released.node, busy.node)
  assert.equal(released.value, busy.value)
  assert.equal(released.max, busy.max)
  assert.equal(runLabel(released, text, 13_000), runLabel(busy, text, 13_000), 'the progress line does not move')
  assert.equal(cancelLabel(released, text), en.runCancel, 'the button is usable again')
}

// The bar is the only place Cancel and the thumbnail exist, and its tree is
// pure, so it renders without a browser: the button belongs to a running
// prompt, says what the request is doing, and goes away with the run.
{
  const { TopBar, RunSummary, barPlan, runLabel } = mod.__ops
  const walk = node => {
    if (node === null || node === undefined || typeof node !== 'object') return []
    if (Array.isArray(node)) return node.flatMap(walk)
    return [node, ...(node.children ?? []).flatMap(walk)]
  }
  const render = (run, extra = {}) => walk(TopBar({
    stats: { nodes: 2, links: 1, revision: 3, name: null },
    syncLabel: '',
    syncAt: 0,
    runText: runLabel(run, text, 1_700_000_010_000),
    previewUrl: '',
    previewTitle: '',
    filesTitle: '',
    run,
    plan: barPlan({
      status: 'ready',
      service: { health: true, owned: true, state: 'running', pid: 1 },
      dir: '/opt/ComfyUI',
      t: text,
    }),
    page: 'canvas',
    t: text,
    onPage() {},
    onCancel() {},
    ...extra,
  }))
  const buttons = tree => tree.filter(node => node.type === 'button')
  const cancel = tree => buttons(tree).find(button => button.props['data-action'] === 'cancel')
  const running = {
    status: 'running',
    promptId: 'p1',
    node: '12',
    value: 14,
    max: 20,
    startedAt: 1_700_000_005_000,
    files: [],
    preview: null,
    cancel: 'none',
  }

  // Exactly one destination is current and every page is reachable in one click.
  {
    assert.equal(render(null, { syncAt: 1 }).find(node => node.type === 'p').children[0], '2 nodes · 1 link')
    const visited = []
    const body = buttons(render(running, { page: 'latest-run', onPage: id => visited.push(id) }))
    const nav = body.filter(button => button.props['data-tool'])
    assert.deepEqual(nav.map(button => button.props['data-tool']), ['canvas', 'library', 'civitai', 'inputs', 'latest-run', 'models', 'server'])
    assert.deepEqual(nav.filter(button => button.props['aria-current'] === 'page').map(button => button.props['data-tool']), ['latest-run'])
    for (const button of nav) {
      assert.equal(button.children[0].type, 'svg')
      assert.ok(button.children[0].children[0].props.d)
      assert.ok(button.children[1].children[0])
      assert.equal(button.props['aria-haspopup'], undefined)
      button.props.onClick()
    }
    assert.deepEqual(visited, nav.map(button => button.props['data-tool']))
    assert.equal(body.at(-1)?.props['aria-label'], en.assistant)
    assert.equal(body.at(-1)?.children[0]?.type, 'svg')
  }
  {
    const filename = 'Taipei & 東京 #1.png'
    const subfolder = 'day 1/選擇'
    const summary = walk(RunSummary({ run: {
      ...running, status: 'error', observation: 'unreachable', node: '3:7', error: '<renderer failure>', nextOffset: 8,
      items: [{ id: 'img', filename, subfolder, kind: 'image' }, { id: 'clip', filename: 'clip.mp4', subfolder, kind: 'video' }],
    }, runs: [], t: text, onSelect() {}, onMore() {} }))
    assert.equal(summary.find(node => node.props.role === 'status')?.children[0], en.runFailed)
    assert.ok(summary.some(node => node.children[0] === 'node 3:7'))
    assert.ok(summary.some(node => node.children[0] === '<renderer failure>'))
    assert.ok(summary.some(node => node.children[0] === en.runUnreachable))
    assert.ok(summary.some(node => node.children[0] === en.runMore))
    let offset
    const page = walk(RunSummary({ run: { ...running, previousOffset: 0, offset: 8, items: [] }, t: text, onMore: value => { offset = value } }))
    page.find(node => node.type === 'button' && node.children[0] === en.runPrevious).props.onClick()
    assert.equal(offset, 0)
    const submittedAt = 1_700_000_002_000
    const runs = [{ promptId: 'latest' }, { promptId: 'old', submittedAt }]
    const run = { ...running, promptId: 'old', items: [{ id: 'img', filename, subfolder, kind: 'image' }] }
    const selected = []
    const history = walk(RunSummary({ run, runs, t: text, promptId: 'old', onSelect: id => selected.push(id) }))
    const chooser = history.find(node => node.type === 'select')
    assert.equal(chooser.props['aria-label'], en.runHistory)
    assert.equal(chooser.props.value, 'old')
    assert.ok(history.find(node => node.props.value === 'old' && node.type === 'option').children[0].includes(new Date(submittedAt).toLocaleString(undefined, { hour12: false })))
    const follow = buttons(history).find(node => node.children[0] === en.runLatest)
    assert.ok(history.indexOf(chooser) < history.findIndex(node => node.type === 'img'))
    assert.ok(history.indexOf(follow) < history.findIndex(node => node.type === 'img'))
    chooser.props.onChange({ target: { value: 'old' } })
    chooser.props.onChange({ target: { value: 'latest' } })
    follow.props.onClick()
    assert.deepEqual(selected, ['old', '', ''], 'both latest controls resume following new outputs')
    const switching = walk(RunSummary({ run, runs, t: text, promptId: '', readFailed: true }))
    assert.equal(switching.find(node => node.type === 'select').props.value, 'latest')
    assert.ok(!switching.some(node => node.type === 'img'), 'failed switches keep history without showing the previous images')
    const pinned = walk(RunSummary({ run, runs: runs.slice(0, 1), t: text, promptId: 'old' }))
    assert.ok(pinned.some(node => node.type === 'option' && node.props.value === 'old'), 'a pinned run can leave the most recent list')
    let wentToCanvas = false
    const empty = walk(RunSummary({ run: null, t: text, onCanvas: () => { wentToCanvas = true } }))
    assert.equal(empty.find(node => node.props.role === 'status').children[0], en.runEmpty)
    buttons(empty).find(node => node.children[0] === en.runCanvas).props.onClick()
    assert.equal(wentToCanvas, true)
    assert.equal(summary.filter(node => node.type === 'img').length, 1, 'a video has a download without a preview')
    const link = summary.find(node => node.type === 'a')
    const original = new URL(link.props.href, 'http://dsh.local')
    const preview = new URL(summary.find(node => node.type === 'img').props.src, 'http://dsh.local')
    assert.equal(original.pathname, '/comfyui/view')
    assert.deepEqual(Object.fromEntries(original.searchParams), { filename, subfolder, type: 'output' })
    assert.equal(preview.searchParams.get('preview'), 'webp')
    assert.equal(link.props.download, filename)
    const caption = link.children.find(node => node?.props?.className === 'dsh-comfyui-run-file')
    assert.deepEqual(caption?.children?.map(node => node.children?.[0]), [filename, en.download], 'the filename and download stay on one row')
  }
  {
    const tree = render(running)
    assert.equal(cancel(tree)?.children[0], en.runCancel)
    assert.equal(cancel(tree)?.props.disabled, false)
    assert.equal(
      tree.find(node => node.props.className === 'dsh-comfyui-run')?.children[0],
      `${en.runNode.replace('{{node}}', '12')} · 14/20 · ${en.runSeconds.replace('{{seconds}}', '5')}`,
      'the bar line shows the node, the steps and the elapsed seconds',
    )
  }
  {
    const tree = render({ ...running, cancel: 'busy' })
    assert.equal(cancel(tree)?.children[0], en.runCancelling, 'the button names the request in flight')
    assert.equal(cancel(tree)?.props.disabled, true, 'and cannot be clicked twice')
  }
  {
    assert.equal(cancel(render({ ...running, status: 'success' })), undefined, 'a finished run has no Cancel')
    assert.equal(cancel(render(null)), undefined, 'and neither has no run at all')
  }
  {
    const tree = render(running, { previewUrl: 'blob:preview', previewTitle: 'a.png' })
    const image = tree.find(node => node.type === 'img')
    assert.equal(image?.props.src, 'blob:preview')
    assert.equal(image?.props.title, 'a.png')
    assert.equal(render(running).some(node => node.type === 'img'), false, 'no preview URL, no thumbnail')
  }
}

// ── Markdown ─────────────────────────────────────────────────────────────
// The dock renders model replies, which are markdown. These cover the parser,
// not the tree: the tree is one createElement per block, and the fake above
// already asserts the shape a caller needs.
{
  // Inline spans keep their order and their text.
  assert.deepEqual(parseInline('set **steps** to `20`'), [
    { type: 'text', text: 'set ' },
    { type: 'strong', text: 'steps' },
    { type: 'text', text: ' to ' },
    { type: 'code', text: '20' },
  ])
  assert.deepEqual(parseInline('[docs](https://example.com/a)'), [
    { type: 'link', text: 'docs', href: 'https://example.com/a' },
  ])
  // A markdown image is not a link with a bang in front of it. A workspace
  // path stays text the column can say; an http(s) URL is a picture.
  assert.deepEqual(parseInline('![结果图](comfyui-ZMHY1s/1-ComfyUI_00004_.png)'), [
    { type: 'image', text: '结果图', href: 'comfyui-ZMHY1s/1-ComfyUI_00004_.png' },
  ])
  assert.deepEqual(parseInline('![shot](https://example.com/a.png)'), [
    { type: 'image', text: 'shot', href: 'https://example.com/a.png' },
  ])
  {
    const file = renderInline(parseInline('![结果图](comfyui-ZMHY1s/1-ComfyUI_00004_.png)'))
    assert.equal(file[0].type, 'span')
    assert.equal(file[0].props.className, 'dsh-comfyui-md-file')
    assert.equal(file[0].children[0], '结果图: comfyui-ZMHY1s/1-ComfyUI_00004_.png')
    const picture = renderInline(parseInline('![shot](https://example.com/a.png)'))
    assert.equal(picture[0].type, 'img')
    assert.equal(picture[0].props.src, 'https://example.com/a.png')
    assert.equal(picture[0].props.alt, 'shot')
  }
  // An underscore is not an emphasis marker: tool names and paths are full of
  // snake_case, and italicising them makes every tool name look broken.
  assert.deepEqual(parseInline('comfyui_workflow_save'), [{ type: 'text', text: 'comfyui_workflow_save' }])
  assert.deepEqual(parseInline('*now* ~~before~~'), [
    { type: 'em', text: 'now' },
    { type: 'text', text: ' ' },
    { type: 'strike', text: 'before' },
  ])
  // Bold-italic, bare URLs, double backticks, and snake_case inside bold text.
  assert.deepEqual(parseInline('***精细***'), [{ type: 'strongEm', text: '精细' }])
  assert.deepEqual(parseInline('``a`b``'), [{ type: 'code', text: 'a`b' }])
  assert.deepEqual(parseInline('`a`'), [{ type: 'code', text: 'a' }])
  assert.deepEqual(parseInline('看 https://example.com/a_(1)。'), [
    { type: 'text', text: '看 ' },
    { type: 'link', text: 'https://example.com/a_(1)', href: 'https://example.com/a_(1)' },
    { type: 'text', text: '。' },
  ])
}

{
  // Blocks: a heading, a fenced block, both list kinds, a table, a quote, a rule.
  assert.deepEqual(parseMarkdown('# Steps\n\nDo it.'), [
    { type: 'heading', level: 1, text: 'Steps' },
    { type: 'paragraph', text: 'Do it.' },
  ])
  assert.deepEqual(parseMarkdown('```js\nconst a = 1\n```'), [
    { type: 'code', lang: 'js', text: 'const a = 1' },
  ])
  assert.deepEqual(parseMarkdown('- one\n- two'), [{ type: 'list', ordered: false, items: ['one', 'two'] }])
  assert.deepEqual(parseMarkdown('1. one\n2. two'), [{ type: 'list', ordered: true, items: ['one', 'two'] }])
  assert.deepEqual(parseMarkdown('| a | b |\n| --- | --- |\n| 1 | 2 |'), [
    { type: 'table', header: ['a', 'b'], rows: [['1', '2']] },
  ])
  assert.deepEqual(parseMarkdown('> note'), [{ type: 'quote', text: 'note' }])
  assert.deepEqual(parseMarkdown('---'), [{ type: 'hr' }])
  // A paragraph ends where a block begins, so a list under a line of text is
  // not swallowed into that line.
  assert.deepEqual(parseMarkdown('Intro\n- one'), [
    { type: 'paragraph', text: 'Intro' },
    { type: 'list', ordered: false, items: ['one'] },
  ])
  // CJK soft line wraps join without a spurious space, unlike Latin words.
  assert.deepEqual(parseMarkdown('第一句\n第二句'), [{ type: 'paragraph', text: '第一句第二句' }])
  assert.deepEqual(parseMarkdown('soft\nwrap'), [{ type: 'paragraph', text: 'soft wrap' }])
  // An indented continuation belongs to its numbered item, so numbering never restarts.
  const cont = parseMarkdown('1. one\n   continued here\n2. two')
  assert.equal(cont.length, 1)
  assert.deepEqual(cont[0].items, ['one', 'two'])
  assert.equal(cont[0].details[0].text, 'one continued here')
  // Task lists carry checked state on non-enumerable details.
  const tasks = parseMarkdown('- [x] done\n- [ ] todo')
  assert.deepEqual(tasks[0].items, ['done', 'todo'])
  assert.deepEqual(tasks[0].details, [{ text: 'done', checked: true }, { text: 'todo', checked: false }])
  // Table alignment rides along on non-enumerable align.
  const aligned = parseMarkdown('| a | b |\n| :--- | ---: |\n| 1 | 2 |')
  assert.deepEqual(aligned[0].header, ['a', 'b'])
  assert.deepEqual(aligned[0].align, ['left', 'right'])
  // User messages keep literal newlines.
  const plain = renderMarkdown('line 1\nline 2', key => key, true)
  assert.equal(plain.props.className, 'dsh-comfyui-md dsh-comfyui-md-plain')
  assert.equal(plain.children.length, 2)
}

{
  // Model reasoning effort resolution and offered levels.
  assert.deepEqual(
    resolveProjectedModel({ next: { provider: 'p', model: 'm1', reasoningEffort: 'high' }, lastUsed: { provider: 'p', model: 'm0' } }),
    { provider: 'p', model: 'm1', reasoningEffort: 'high' },
  )
  assert.deepEqual(resolveProjectedModel({ lastUsed: { provider: 'p', model: 'm0' } }), { provider: 'p', model: 'm0' })
  assert.equal(resolveProjectedModel({ next: null, lastUsed: null }), null)
  const efforts = [
    { id: 'off', name: 'Off' }, { id: 'low', name: 'Low' }, { id: 'high', name: 'High' },
  ]
  const zhLabel = key => zh[key] ?? key
  // Official DeepSeek routes hide `off` in the picker; other providers offer it.
  assert.deepEqual(
    modelEffortChoices({ reasoning: { defaultEffort: 'high', efforts } }, 'deepseek-official', zhLabel),
    [{ id: 'low', label: '低' }, { id: 'high', label: '高' }],
  )
  assert.deepEqual(
    modelEffortChoices({ reasoning: { efforts } }, 'custom', zhLabel).map(item => item.id),
    [undefined, 'off', 'low', 'high'],
  )
  assert.deepEqual(modelEffortChoices({}, 'p', zhLabel), [])
}

{
  // A reply must not be able to ship a javascript: link onto the DSH page.
  const unsafe = renderInline([{ type: 'link', text: 'click', href: 'javascript:alert(1)' }])
  assert.equal(unsafe[0].type, 'span')
  assert.equal(unsafe[0].children[0], 'click')
  const safe = renderInline([{ type: 'link', text: 'docs', href: 'https://example.com' }])
  assert.equal(safe[0].type, 'a')
  assert.equal(safe[0].props.rel, 'noreferrer noopener')
  assert.equal(safe[0].props.target, '_blank')
}

{
  // A reply's "#" renders one step down: a single hash must not out-size the
  // column's own title.
  const tree = renderMarkdown('# Hi\n\n- a', key => key)
  assert.equal(tree.type, 'div')
  assert.equal(tree.children[0].type, 'h2')
  assert.equal(tree.children[1].type, 'ul')
}

// The time a message was sent is beside the bubble, not inside it, and it is
// there without hovering: a timestamp the reader has to point at to find is a
// timestamp the column may as well not carry.
{
  const { DockRow } = mod.__ops
  const walk = node => {
    if (node === null || node === undefined || typeof node !== 'object') return []
    if (Array.isArray(node)) return node.flatMap(walk)
    return [node, ...(node.children ?? []).flatMap(walk)]
  }
  const tree = walk(DockRow({ row: { id: 'r1', role: 'user', text: 'hello', at: 1_700_000_000_000 }, t: text }))
  const meta = tree.find(node => node?.props?.className === 'dsh-comfyui-dock-meta')
  const msg = tree.find(node => node?.props?.className === 'dsh-comfyui-dock-msg')
  assert.ok(meta !== undefined, 'the row carries a meta line')
  assert.ok(msg !== undefined, 'and a bubble')
  assert.equal(walk(msg).includes(meta), false, 'the time is not inside the bubble')
  const texts = node => Array.isArray(node)
    ? node.flatMap(texts)
    : typeof node === 'string' ? [node] : (node?.children ?? []).flatMap(texts)
  assert.equal(texts(meta).some(value => /^\d{2}:\d{2}$/u.test(value)), true, 'the clock is in that line')
  assert.ok(tree.find(node => node?.props?.['data-role'] === 'user') !== undefined, 'the row is the user turn')
}

// A slash command answers on the session, not on this column, so its own text
// is the only place its outcome can show up. Every shape the Host may answer
// with has to end up on that line, including the refusals.
{
  const { commandOutcome } = mod.__ops
  assert.deepEqual(
    commandOutcome({ ok: true, value: { commandId: 'c1', result: { kind: 'success', text: 'Compacted 3 history items.' } } }),
    { tone: 'ok', text: 'Compacted 3 history items.' },
  )
  assert.deepEqual(
    commandOutcome({ ok: true, value: { result: { kind: 'error', text: 'Usage: /compact (no arguments)' } } }),
    { tone: 'error', text: 'Usage: /compact (no arguments)' },
    'a refused command is reported as one',
  )
  assert.deepEqual(
    commandOutcome({ ok: true, value: { kind: 'success', text: 'Goal set.' } }),
    { tone: 'ok', text: 'Goal set.' },
    'a forwarded result is understood too',
  )
  assert.equal(commandOutcome({ ok: true, value: undefined }), null, 'an unresolved name says nothing')
  assert.equal(commandOutcome({ ok: true, value: { result: { kind: 'success', text: '' } } }), null)
  assert.equal(commandOutcome({ ok: false, error: { message: 'nope' } }), null, 'a transport failure is the menu error, not a note')
  assert.equal(commandOutcome(null), null)
}

// The plus menu is the native composer's menu: two sections, and a command
// that declares an argument is put into the composer instead of being run as
// it stands. Running them all was why every argument-taking command answered
// with its own usage line.
{
  const { commandSections } = mod.__ops
  const t = key => en[key] ?? key
  const sections = commandSections([
    { name: 'compact', description: 'Compact older conversation history' },
    { name: 'goal', description: 'Set or view the goal', input: { hint: 'text' } },
    { name: 'feedback', description: 'Record feedback', input: { hint: 'text' } },
    { name: 'permission', description: 'Switch the permission preset', input: { hint: 'preset' } },
    { name: 'rewind', description: 'Go back one turn' },
    { name: '', description: 'nameless rows are dropped' },
  ], t)
  assert.deepEqual(sections.map(section => section.title), [en.sectionAdd, en.sectionCommands])
  assert.deepEqual(sections[0].rows.map(row => row.name), ['goal'], 'a command that takes text is added, not run')
  assert.equal(sections[0].rows[0].label, en.commandGoal, 'built-in rows carry the native menu wording')
  assert.equal(sections[0].rows[0].glyph, 'goal')
  assert.equal(sections[0].rows[0].action, 'claim')
  assert.equal(sections[0].rows[0].more, true, 'a row that does not run yet says so')
  // The model and the permission are the chips beside the field, and feedback
  // is about the session: none of the three is a row here, though all three
  // still run when the line is typed.
  assert.deepEqual(sections[1].rows.map(row => row.name), ['compact', 'rewind'])
  assert.equal(sections[1].rows[0].label, en.commandCompact)
  // A command this file does not know keeps the catalog description as its
  // detail, so a plugin's row still explains itself.
  assert.equal(sections[1].rows[1].label, 'rewind')
  assert.equal(sections[1].rows[1].detail, 'Go back one turn')
  assert.equal(sections[1].rows[1].glyph, null)
  // A session with no argument-taking commands shows one section, not an empty one.
  const one = commandSections([{ name: 'compact', description: '' }], t)
  assert.deepEqual(one.map(section => section.title), [en.sectionCommands])
  assert.deepEqual(commandSections(undefined, key => key), [], 'no catalog is no menu')
}

// Typing a slash opens the menu the way the native composer opens it: an
// empty query is the whole catalog in two sections, and a typed one is the
// ranked matches instead of a second heading over three rows.
{
  const { slashMenu } = mod.__ops
  const catalog = [
    { name: 'compact', description: 'Compact history' },
    { name: 'feedback', description: 'Record feedback', input: { hint: 'text' } },
    { name: 'export', description: 'Download the log' },
    { name: 'goal', description: 'Set the goal', input: { hint: 'text' } },
    { name: 'plan', description: 'Plan mode', input: { hint: 'text' } },
  ]
  const t = key => en[key] ?? key
  const all = slashMenu(catalog, '', t)
  assert.deepEqual(all.map(section => section.title), [en.sectionAdd, en.sectionCommands])

  const named = slashMenu(catalog, 'co', t)
  assert.equal(named.length, 1)
  assert.equal(named[0].title, null, 'a filtered list does not keep the headings')
  assert.deepEqual(named[0].rows.map(row => row.name), ['compact'], 'a name prefix matches')

  // The label counts too: in Chinese the row says 目标, so 目 has to find it.
  const byLabel = slashMenu(catalog, '目', key => zh[key] ?? key)
  assert.deepEqual(byLabel[0].rows.map(row => row.name), ['goal'])

  // Ranked, not alphabetical: a name prefix comes before a name-contains hit.
  const ranked = slashMenu([...catalog, { name: 'planning-notes', description: '' }], 'plan', t)
  assert.deepEqual(ranked[0].rows.map(row => row.name), ['plan', 'planning-notes'])

  assert.deepEqual(slashMenu(catalog, 'zzz', t), [], 'no match is no menu')
  assert.deepEqual(slashMenu(undefined, '', t), [], 'an unread catalog is no menu')
}

// The right column's session stream. follow and observeState are simulated;
// the Host route is the contract test. A stale remote sample must not hide a
// newer transcript, and a healthy follow must not re-read that transcript.
{
  const { watchDesk } = mod.__ops
  const queued = (text, id = 'q1') => ({
    id, placement: 'queued', rpcId: 'rpc-' + id, content: [{ type: 'text', text }],
  })
  const hang = signal => new Promise(resolve => {
    if (signal.aborted) resolve(undefined)
    else signal.addEventListener('abort', () => resolve(undefined), { once: true })
  })
  const until = async predicate => {
    const start = Date.now()
    while (!predicate()) {
      if (Date.now() - start > 1000) throw new Error('timed out waiting for a desk view')
      await new Promise(resolve => setTimeout(resolve, 5))
    }
  }
  const snapshot = {
    type: 'snapshot', cursor: 2, hasMore: false,
    records: [{
      type: 'event',
      event: {
        type: 'user/message', seq: 2,
        data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'hello' }] },
      },
    }],
  }

  {
    const controller = new AbortController()
    const views = []
    /** @type {(value?: any) => void} */
    let releaseStale = () => {}
    const stale = new Promise(resolve => { releaseStale = resolve })
    /** @type {(value?: any) => void} */
    let markWaiting = () => {}
    const waiting = new Promise(resolve => { markWaiting = resolve })
    try {
      watchDesk('ses-a', {
        lookup: () => ({
          observeState(_request, signal) {
            return (async function* () {
              markWaiting()
              await stale
              yield { cursor: 10, running: true, queue: [] }
              await hang(signal)
            })()
          },
        }),
        load: async () => ({
          ok: true, sessionId: 'ses-a', cursor: 12, turn: null,
          rows: [{ id: '12', role: 'assistant', text: 'idle now' }],
          state: { cursor: 12, running: false, queue: [queued('next')] },
        }),
        publish: view => { views.push(view) },
        adopt: () => {},
        retryMs: 1000,
      }, controller.signal)
      await waiting
      await until(() => views.some(view => view.running === false && view.queue.some(row => row.text === 'next')))
      const before = views.length
      releaseStale()
      await until(() => views.length > before)
      const last = views.at(-1)
      assert.equal(last.running, false, 'cursor 12 idle wins over a later cursor 10 running sample')
      assert.equal(last.queue[0].text, 'next')
      assert.equal(last.rows.at(-1).text, 'idle now')
    } finally {
      controller.abort()
    }
  }

  {
    const controller = new AbortController()
    const views = []
    /** @type {(value?: any) => void} */
    let releaseHttp = () => {}
    const httpGate = new Promise(resolve => { releaseHttp = resolve })
    /** @type {(value?: any) => void} */
    let markHttp = () => {}
    const httpWaiting = new Promise(resolve => { markHttp = resolve })
    /** @type {(value?: any) => void} */
    let releaseRemote = () => {}
    const remoteGate = new Promise(resolve => { releaseRemote = resolve })
    try {
      watchDesk('ses-a', {
        lookup: () => ({
          observeState(_request, signal) {
            return (async function* () {
              yield { cursor: 12, running: true, queue: [] }
              await remoteGate
              yield { cursor: 12, running: true, queue: [queued('from-remote', 'qr')] }
              await hang(signal)
            })()
          },
        }),
        load: async () => {
          markHttp()
          await httpGate
          return {
            ok: true, sessionId: 'ses-a', rows: [], cursor: 12, turn: null,
            state: { cursor: 12, running: false, queue: [queued('from-http', 'qh')] },
          }
        },
        publish: view => { views.push(view) },
        adopt: () => {},
        retryMs: 1000,
      }, controller.signal)
      await until(() => views.some(view => view.running === true && view.queue.length === 0))
      await httpWaiting
      releaseHttp()
      await until(() => views.at(-1)?.running === false && views.at(-1)?.queue[0]?.text === 'from-http')
      releaseRemote()
      await until(() => views.at(-1)?.running === true && views.at(-1)?.queue[0]?.text === 'from-remote')
    } finally {
      controller.abort()
    }
  }

  {
    const controller = new AbortController()
    const views = []
    let loads = 0
    let adopted = null
    /** @type {(value?: any) => void} */
    let releaseSwitch = () => {}
    const switched = new Promise(resolve => { releaseSwitch = resolve })
    try {
      watchDesk('ses-a', {
        lookup: () => ({
          follow(_request, signal) {
            return (async function* () {
              yield snapshot
              await hang(signal)
            })()
          },
          observeState(_request, signal) {
            return (async function* () {
              yield { cursor: 2, running: true, queue: [] }
              await hang(signal)
            })()
          },
        }),
        load: async () => {
          loads += 1
          return { ok: true, sessionId: 'ses-a', rows: [], cursor: 2, state: null }
        },
        identify: async () => {
          await switched
          return 'ses-b'
        },
        publish: view => { views.push(view) },
        adopt: id => { adopted = id },
        retryMs: 15,
      }, controller.signal)
      await until(() => views.some(view => view.running === true && view.rows.some(row => row.text === 'hello')))
      assert.equal(loads, 0, 'a healthy follow does not read the transcript')
      releaseSwitch()
      await until(() => adopted === 'ses-b')
      assert.equal(loads, 0, 'a switched id does not read the transcript')
    } finally {
      controller.abort()
    }
  }

  {
    const controller = new AbortController()
    const views = []
    let adopted = null
    try {
      watchDesk('ses-a', {
        lookup: () => ({}),
        load: async () => ({
          ok: true, sessionId: 'ses-b', cursor: 1,
          rows: [{ id: '1', role: 'user', text: 'other window' }],
          state: { cursor: 1, running: false, queue: [] },
        }),
        publish: view => { views.push(view) },
        adopt: id => { adopted = id },
        retryMs: 1000,
      }, controller.signal)
      await until(() => adopted === 'ses-b')
      assert.equal(views.length, 0, 'a transcript for another session is not shown')
    } finally {
      controller.abort()
    }
  }

  {
    const controller = new AbortController()
    let adopted = null
    let declined = 0
    let allow = false
    try {
      watchDesk('ses-a', {
        lookup: () => ({
          follow(_request, signal) {
            return (async function* () {
              yield snapshot
              await hang(signal)
            })()
          },
        }),
        load: async () => { throw new Error('transcript must stay unread') },
        identify: async () => 'ses-b',
        publish: () => {},
        adopt: () => {
          if (!allow) { declined += 1; return false }
          adopted = 'ses-b'
          return true
        },
        retryMs: 15,
      }, controller.signal)
      await until(() => declined >= 1)
      assert.equal(adopted, null, 'a declined adopt leaves the subscription on this session')
      allow = true
      await until(() => adopted === 'ses-b')
    } finally {
      controller.abort()
    }
  }
}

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
// A receipt whose POST failed after the immediate retries must be resent on a
// later successful poll, because a claimed command is never delivered again.
// Resending must not run the command, and accepted receipts are not resent.
{
  const { flushCommandReceipts, unacceptedReceipts } = mod.__ops
  const ttl = 5 * 60_000
  const cache = new Map()
  cache.set('done', { at: 1000, payload: { id: 'done', ok: true }, accepted: true })
  cache.set('lost-b', { at: 1002, payload: { id: 'lost-b', ok: true }, accepted: false })
  cache.set('lost-a', { at: 1001, payload: { id: 'lost-a', ok: false }, accepted: false })
  cache.set('expired', { at: 1000 - ttl - 1, payload: { id: 'expired', ok: true }, accepted: false })
  assert.deepEqual(
    unacceptedReceipts(cache, 1000, ttl).map(payload => payload.id),
    ['lost-a', 'lost-b'],
    'only unaccepted, unexpired receipts are pending, oldest first',
  )
  assert.equal(cache.has('expired'), false, 'an expired receipt is dropped')

  const posted = []
  let reachable = false
  const post = async payload => {
    posted.push(payload.id)
    return reachable
  }
  assert.equal(await flushCommandReceipts(cache, post, 1000, ttl), 0, 'a failed resend keeps the receipt pending')
  assert.deepEqual(posted, ['lost-a', 'lost-b'], 'accepted receipts are not resent')
  assert.equal(cache.get('lost-a').accepted, false)

  reachable = true
  posted.length = 0
  assert.equal(await flushCommandReceipts(cache, post, 1000, ttl), 2, 'the next successful poll resends pending receipts')
  assert.deepEqual(posted, ['lost-a', 'lost-b'])
  assert.equal(cache.get('lost-a').accepted, true)
  assert.equal(cache.get('lost-b').accepted, true)

  posted.length = 0
  assert.equal(await flushCommandReceipts(cache, post, 1000, ttl), 0)
  assert.deepEqual(posted, [], 'a receipt the Host accepted is not sent again')

  const throwing = new Map([['x', { at: 1000, payload: { id: 'x' }, accepted: false }]])
  assert.equal(await flushCommandReceipts(throwing, async () => { throw new Error('offline') }, 1000, ttl), 0)
  assert.equal(throwing.get('x').accepted, false, 'a thrown POST leaves the receipt pending')
}


// --- PR2: edit protection and atomic batches ---
{
  const { applyEdits, liveGraphSignature, assertEditTarget, WorkflowChangedError } = mod.__ops
  const { graph, nodes } = makeGraph()
  const widget = { name: 'steps', value: 12 }
  nodes.set(7, makeNode(graph, 7, [], [widget]))
  const activeWorkflow = { path: 'workflows/a.json', changeTracker: { captureCanvasState() {} } }
  const app = {
    rootGraph: graph,
    loadGraphData: async (workflow) => {
      nodes.clear()
      for (const node of workflow.nodes ?? []) {
        const w = { name: 'steps', value: Array.isArray(node.widgets_values) ? node.widgets_values[0] : 12 }
        nodes.set(node.id, makeNode(graph, node.id, [], [w]))
      }
    },
    extensionManager: {
      workflow: {
        activeWorkflow,
        openWorkflows: [activeWorkflow],
        isActive: workflow => workflow === activeWorkflow,
      },
    },
  }

  const ok = await applyEdits(app, [{ op: 'set_widget', id: 7, name: 'steps', value: 6 }], {
    liteGraph: {},
    sync: async () => 9,
  })
  assert.equal(ok.state, 'completed')
  assert.equal(nodes.get(7).widgets[0].value, 6)

  const signature = liveGraphSignature(app)
  assert.throws(
    () => assertEditTarget(app, { targetGraphSignature: signature + '-stale' }, 'panel-a'),
    error => error instanceof WorkflowChangedError,
  )
  assert.throws(
    () => assertEditTarget(app, { targetConnectionId: 'other' }, 'panel-a'),
    error => error instanceof WorkflowChangedError,
  )
  assert.throws(
    () => assertEditTarget(app, { targetTabId: 'workflows/other.json' }, 'panel-a'),
    error => error instanceof WorkflowChangedError,
  )
  assertEditTarget(app, {
    targetGraphSignature: signature,
    targetConnectionId: 'panel-a',
    targetTabId: 'workflows/a.json',
  }, 'panel-a')
}

{
  const { applyEdits } = mod.__ops
  const { graph, nodes } = makeGraph()
  const widget = { name: 'steps', value: 12 }
  nodes.set(7, makeNode(graph, 7, [], [widget]))
  const app = {
    rootGraph: graph,
    loadGraphData: async (workflow) => {
      nodes.clear()
      graph.links.clear()
      for (const node of workflow.nodes ?? []) {
        const values = Array.isArray(node.widgets_values) ? node.widgets_values : [12]
        nodes.set(node.id, makeNode(graph, node.id, [], [{ name: 'steps', value: values[0] }]))
      }
    },
    extensionManager: { workflow: { activeWorkflow: { path: 'workflows/a.json', changeTracker: { captureCanvasState() {} } } } },
  }

  await assert.rejects(applyEdits(app, [
    { op: 'set_widget', id: 7, name: 'steps', value: 3 },
    { op: 'remove_node', id: 99 },
  ], {
    liteGraph: {},
    atomic: true,
    sync: async () => 11,
  }), error => {
    assert.ok(error instanceof Error && 'receipt' in error)
    const receipt = /** @type {{ state: string, applied: number }} */ (error.receipt)
    assert.equal(receipt.state, 'rolled_back')
    assert.equal(receipt.applied, 0)
    assert.equal(nodes.get(7).widgets[0].value, 12, 'atomic failure restores the pre-batch widget')
    assert.equal(nodes.has(7), true)
    return true
  })

  await assert.rejects(applyEdits(app, [{ op: 'set_widget', id: 7, name: 'steps', value: 8 }], {
    liteGraph: {},
    atomic: true,
    sync: async () => { throw new Error('HTTP 500') },
  }), error => {
    assert.ok(error instanceof Error && 'receipt' in error)
    const receipt = /** @type {{ state: string }} */ (error.receipt)
    assert.equal(receipt.state, 'sync_unconfirmed')
    assert.equal(nodes.get(7).widgets[0].value, 8, 'sync failure must not roll the canvas back')
    return true
  })
}

{
  const { applyEdits } = mod.__ops
  const { graph, nodes } = makeGraph()
  const widget = { name: 'steps', value: 12 }
  nodes.set(7, makeNode(graph, 7, [], [widget]))
  const app = {
    rootGraph: graph,
    loadGraphData: async () => { throw new Error('cannot restore') },
    extensionManager: { workflow: { activeWorkflow: { path: 'workflows/a.json', changeTracker: { captureCanvasState() {} } } } },
  }
  await assert.rejects(applyEdits(app, [
    { op: 'set_widget', id: 7, name: 'steps', value: 4 },
    { op: 'remove_node', id: 99 },
  ], {
    liteGraph: {},
    atomic: true,
    sync: async () => 12,
  }), error => {
    assert.ok(error instanceof Error && 'receipt' in error)
    const receipt = /** @type {{ state: string }} */ (error.receipt)
    assert.equal(receipt.state, 'rollback_failed')
    assert.equal(nodes.get(7).widgets[0].value, 4, 'a failed restore leaves the partial edit')
    return true
  })
}

{
  // atomic: true must refuse before any edit when a snapshot cannot be taken.
  const { applyEdits, AtomicSnapshotUnavailableError } = mod.__ops
  const { graph, nodes } = makeGraph()
  const widget = { name: 'steps', value: 12 }
  nodes.set(7, makeNode(graph, 7, [], [widget]))
  let serializeCalls = 0
  graph.serialize = () => {
    serializeCalls += 1
    throw new Error('serialize exploded')
  }
  const app = {
    rootGraph: graph,
    extensionManager: { workflow: { activeWorkflow: { path: 'workflows/a.json', changeTracker: { captureCanvasState() {} } } } },
  }
  await assert.rejects(applyEdits(app, [{ op: 'set_widget', id: 7, name: 'steps', value: 99 }], {
    liteGraph: {},
    atomic: true,
    sync: async () => 1,
  }), error => {
    const err = /** @type {{ code?: string, retryable?: boolean, message?: string }} */ (error)
    assert.ok(error instanceof AtomicSnapshotUnavailableError || err.code === 'ATOMIC_SNAPSHOT_UNAVAILABLE')
    assert.equal(err.code, 'ATOMIC_SNAPSHOT_UNAVAILABLE')
    assert.equal(err.retryable, false)
    assert.match(String(err.message), /nothing was changed|snapshot/i)
    return true
  })
  assert.equal(serializeCalls, 1)
  assert.equal(nodes.get(7).widgets[0].value, 12, 'atomic snapshot failure must not start editing')

  // Missing serialize is also a refused atomic batch.
  delete graph.serialize
  await assert.rejects(applyEdits(app, [{ op: 'set_widget', id: 7, name: 'steps', value: 88 }], {
    liteGraph: {},
    atomic: true,
    sync: async () => 1,
  }), error => /** @type {{ code?: string }} */ (error).code === 'ATOMIC_SNAPSHOT_UNAVAILABLE')
  assert.equal(nodes.get(7).widgets[0].value, 12)

  // Non-atomic keeps editing even when serialize would fail (it is not called).
  graph.serialize = () => { throw new Error('should not be called') }
  const ok = await applyEdits(app, [{ op: 'set_widget', id: 7, name: 'steps', value: 5 }], {
    liteGraph: {},
    atomic: false,
    sync: async () => 2,
  })
  assert.equal(ok.state, 'completed')
  assert.equal(nodes.get(7).widgets[0].value, 5)
}

// Snapshot consistency: if the graph changes while toPrompt runs, capture retries.
{
  const { createSync } = mod.__ops
  let serializeCount = 0
  let promptCount = 0
  const workflows = [
    { nodes: [{ id: 1, type: 'A' }], links: [] },
    { nodes: [{ id: 1, type: 'A' }], links: [] },
    { nodes: [{ id: 1, type: 'B' }], links: [] },
    { nodes: [{ id: 1, type: 'B' }], links: [] },
  ]
  const calls = []
  const sync = createSync({
    sessionId: 'session-1',
    debounceMs: 0,
    snapshotRetries: 3,
    editor: () => ({
      graph: () => ({ serialize: () => workflows[Math.min(serializeCount, workflows.length - 1)] }),
      serialize: () => {
        const value = workflows[Math.min(serializeCount, workflows.length - 1)]
        serializeCount += 1
        return value
      },
      selection: () => [],
      name: () => null,
      tabs: () => [],
      clientId: () => 'c1',
      activeTabId: () => 'tab-a',
      project: () => ({ nodes: [], linkCount: 0, selection: [] }),
      toPrompt: async () => {
        promptCount += 1
        // First conversion happens while the graph is still flipping.
        return { output: { 1: { class_type: promptCount === 1 ? 'A' : 'B' } } }
      },
    }),
    post: async payload => {
      calls.push(payload)
      return { revision: payload.revision, accepted: true }
    },
    now: () => 1,
  })
  const result = await sync.push(true)
  assert.equal(result.posted, true)
  assert.ok(result.snapshotAttempts >= 2, 'a mid-capture change must retry')
  assert.equal(calls[0].workflow.nodes[0].type, 'B')
  assert.equal(calls[0].prompt[1].class_type, 'B', 'prompt matches the stable graph')
}

// Debounced ordinary changes coalesce; force bypasses the wait.
{
  const { createSync } = mod.__ops
  const clock = { at: 1_000, timers: /** @type {{ fn: () => void, at: number }[]} */ ([]) }
  const state = {
    workflow: { nodes: [{ id: 1, type: 'Test' }], links: [] },
    selection: [],
    name: null,
    tabs: [],
    clientId: 'c1',
    prompt: { output: { 1: { class_type: 'Test' } } },
  }
  const calls = []
  const sync = createSync({
    sessionId: 'session-1',
    debounceMs: 400,
    now: () => clock.at,
    setTimer: (fn, ms) => {
      const handle = { fn, at: clock.at + ms }
      clock.timers.push(handle)
      return handle
    },
    clearTimer: handle => {
      const index = clock.timers.indexOf(handle)
      if (index !== -1) clock.timers.splice(index, 1)
    },
    editor: () => ({
      graph: () => ({ serialize: () => state.workflow }),
      serialize: () => state.workflow,
      selection: () => state.selection,
      name: () => state.name,
      tabs: () => state.tabs,
      clientId: () => state.clientId,
      activeTabId: () => null,
      project: () => ({ nodes: [], linkCount: 0, selection: [] }),
      toPrompt: () => Promise.resolve(state.prompt),
    }),
    post: async payload => {
      calls.push(payload)
      return { revision: payload.revision, accepted: true }
    },
  })
  await sync.push(true)
  assert.equal(calls.length, 1)
  state.workflow = { nodes: [{ id: 1, type: 'Test' }, { id: 2, type: 'X' }], links: [] }
  const pending = sync.push(false)
  assert.equal(calls.length, 1, 'debounce has not fired yet')
  assert.equal(clock.timers.length, 1)
  state.workflow = { nodes: [{ id: 1, type: 'Test' }, { id: 2, type: 'Y' }], links: [] }
  const pending2 = sync.push(false)
  assert.equal(clock.timers.length, 1, 'a later change resets the same debounce slot')
  clock.at = clock.timers[0].at
  const timer = clock.timers.shift()
  timer.fn()
  await pending
  await pending2
  assert.equal(calls.length, 2, 'one coalesced post after debounce')
  assert.equal(calls[1].workflow.nodes[1].type, 'Y')
  state.workflow = { nodes: [{ id: 1, type: 'Forced' }], links: [] }
  const forced = sync.push(true)
  assert.equal(clock.timers.length, 0, 'force clears debounce')
  await forced
  assert.equal(calls.length, 3)
  assert.equal(calls[2].workflow.nodes[0].type, 'Forced')
}



// A debounced change must not post after the canvas is held for a session switch,
// and settled() must wait for that debounce instead of the previous push.
{
  const { createSync } = mod.__ops
  const clock = { at: 1_000, timers: /** @type {{ fn: () => void, at: number }[]} */ ([]) }
  let allowed = true
  const state = {
    workflow: { nodes: [{ id: 1, type: 'Test' }], links: [] },
    selection: [],
    name: null,
    tabs: [],
    clientId: 'c1',
    prompt: { output: { 1: { class_type: 'Test' } } },
  }
  const calls = []
  const sync = createSync({
    sessionId: 'session-1',
    debounceMs: 400,
    allow: () => allowed,
    now: () => clock.at,
    setTimer: (fn, ms) => {
      const handle = { fn, at: clock.at + ms }
      clock.timers.push(handle)
      return handle
    },
    clearTimer: handle => {
      const index = clock.timers.indexOf(handle)
      if (index !== -1) clock.timers.splice(index, 1)
    },
    editor: () => ({
      graph: () => ({ serialize: () => state.workflow }),
      serialize: () => state.workflow,
      selection: () => state.selection,
      name: () => state.name,
      tabs: () => state.tabs,
      clientId: () => state.clientId,
      activeTabId: () => null,
      project: () => ({ nodes: [], linkCount: 0, selection: [] }),
      toPrompt: () => Promise.resolve(state.prompt),
    }),
    post: async payload => {
      calls.push(payload)
      return { revision: payload.revision, accepted: true }
    },
  })
  await sync.push(true)
  assert.equal(calls.length, 1)
  state.workflow = { nodes: [{ id: 1, type: 'Test' }, { id: 2, type: 'Edited' }], links: [] }
  const pending = sync.push(false)
  assert.equal(clock.timers.length, 1)
  let settledDone = false
  const waiting = sync.settled().then(() => { settledDone = true })
  await Promise.resolve()
  assert.equal(settledDone, false, 'settled waits for the debounced post')
  allowed = false
  const held = await sync.push(false)
  assert.equal(held.held, true)
  assert.equal(clock.timers.length, 0, 'holding the canvas cancels the debounce')
  const debounced = await pending
  assert.equal(debounced.held, true)
  await waiting
  assert.equal(calls.length, 1, 'a held canvas does not receive the debounced post')
}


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

// --- refreshNodeDefs ordering & resilience ---
{
  const { refreshNodeDefs, applyWorkflowGraph } = mod.__ops

  // refreshNodeDefs runs before loadGraphData in applyWorkflowGraph.
  const order = []
  const app = {
    graph: { _nodes: [{ id: 1 }], links: new Map(), setDirtyCanvas() {} },
    async reloadNodeDefs() { order.push('reloadNodeDefs') },
    async loadGraphData() { order.push('loadGraphData') },
  }
  await applyWorkflowGraph(app, { nodes: [{ id: 1, type: 'Test' }], links: [] }, null)
  assert.deepEqual(order, ['reloadNodeDefs', 'loadGraphData'])

  const controller = new AbortController()
  app.reloadNodeDefs = async () => { controller.abort() }
  await assert.rejects(applyWorkflowGraph(app, { nodes: [] }, null, controller.signal), { name: 'AbortError' })
  assert.deepEqual(order, ['reloadNodeDefs', 'loadGraphData'], 'an aborted refresh must never load a graph')

  // Tolerates missing method.
  await refreshNodeDefs({})

  // Tolerates error/rejection without throwing.
  await refreshNodeDefs({
    async reloadNodeDefs() { throw new Error('defs endpoint down') },
  })

  // Tolerates hanging reloadNodeDefs via timeout without blocking.
  const start = Date.now()
  await refreshNodeDefs({
    reloadNodeDefs() { return new Promise(() => {}) },
  }, 25)
  assert.ok(Date.now() - start < 500, 'refreshNodeDefs should resolve after timeoutMs')
}

// --- isUntouchedBlank + loadWorkflow closing untouched blank drafts ---
{
  const { isUntouchedBlank, loadWorkflow } = mod.__ops

  const blankModifiedDraft = {
    filename: 'Unsaved Workflow',
    path: 'workflows/Unsaved Workflow.json',
    isTemporary: true,
    isModified: true,
    activeState: { nodes: [], groups: [] },
  }
  const nonEmptyDraft = {
    filename: 'Unsaved Workflow (2)',
    path: 'workflows/Unsaved Workflow (2).json',
    isTemporary: true,
    isModified: true,
    activeState: { nodes: [{ id: 1, type: 'Test' }], groups: [] },
  }
  const namedTab = {
    filename: 'demo',
    path: 'workflows/demo.json',
    isTemporary: false,
    isModified: false,
    activeState: { nodes: [], groups: [] },
  }
  const blankApp = {
    graph: { _nodes: [], _groups: [], links: new Map(), setDirtyCanvas() {} },
    extensionManager: {
      workflow: {
        activeWorkflow: blankModifiedDraft,
      },
    },
  }
  assert.equal(isUntouchedBlank(blankApp, blankModifiedDraft), true)
  assert.equal(isUntouchedBlank(blankApp, nonEmptyDraft), false)
  assert.equal(isUntouchedBlank(blankApp, namedTab), false)
  assert.equal(isUntouchedBlank(blankApp, {
    ...blankModifiedDraft, activeState: undefined, initialState: { nodes: [], groups: [] },
  }), false, 'a background draft with only its initial state is unverified')
  assert.equal(isUntouchedBlank(blankApp, {
    ...blankModifiedDraft, initialState: nonEmptyDraft.activeState,
  }), false, 'clearing a populated draft is an edit')

  // Opening a modified tab must honor cancellation while its state loads.
  {
    const controller = new AbortController()
    const tab = {
      ...namedTab, isModified: true, initialState: namedTab.activeState, activeState: undefined,
      async load() { controller.abort() },
    }
    const app = {
      extensionManager: { workflow: {
        openWorkflows: [blankModifiedDraft, tab], activeWorkflow: blankModifiedDraft,
        isActive: item => item === blankModifiedDraft, getWorkflowByPath: () => tab,
      } },
      async loadGraphData() { assert.fail('the modified tab must not be overwritten') },
    }
    const options = { name: 'demo', failure: 'tab missing', sync: async () => true }
    await assert.rejects(mod.__ops.openCheckedWorkflow(app, { nodes: [] }, {
      ...options, signal: controller.signal,
    }), { name: 'AbortError' })
    await assert.rejects(mod.__ops.openCheckedWorkflow(app, { nodes: [] }, options), /no graph to load/)
  }

  // Edits during refresh can reach the tracker before or after loadGraphData.
  // Both the tool and the preview must recheck the old draft before closing it.
  for (const viaPreview of [false, true]) {
    const draft = structuredClone(blankModifiedDraft)
    const target = { ...namedTab }
    const closed = []
    const manager = {
      activeWorkflow: draft,
      openWorkflows: [draft, target],
      isActive(tab) { return tab === this.activeWorkflow },
      getWorkflowByPath: () => target,
      async closeWorkflow(tab) { closed.push(tab) },
    }
    const app = {
      extensionManager: { workflow: manager },
      graph: { _nodes: [], _groups: [] },
      async reloadNodeDefs() {
        await Promise.resolve()
        if (!viaPreview) {
          app.graph._nodes.push({ id: 1, type: 'SaveImage' })
          draft.activeState.nodes = app.graph._nodes
        }
      },
      async loadGraphData(data) {
        if (viaPreview) draft.activeState.groups.push({ title: 'Keep me' })
        manager.activeWorkflow = target
        app.graph._nodes = data.nodes
      },
    }
    const hooks = { name: 'demo', sync: async () => true, fit: async () => {}, failure: 'tab missing' }
    const load = viaPreview ? mod.__ops.openCheckedWorkflow : loadWorkflow
    await load(app, { nodes: [] }, hooks)
    assert.equal(manager.activeWorkflow, target)
    assert.deepEqual(closed, [], 'the previous draft acquired content during the load')
  }

  // A live-only edit must survive even if the change tracker is unavailable.
  {
    const app = {
      ...blankApp,
      graph: { _nodes: [], _groups: [] },
      async reloadNodeDefs() { app.graph._nodes.push({ id: 7 }) },
      async loadGraphData() { assert.fail('unrecorded changes must stay on the canvas') },
    }
    await assert.rejects(mod.__ops.applyWorkflowGraph(app, { nodes: [] }, namedTab), /draft changed/)
    assert.deepEqual(app.graph._nodes, [{ id: 7 }])
  }

  // loadWorkflow closes untouched blank draft even when isModified: true.
  {
    const closed = []
    const targetTab = { filename: 'starter', path: 'workflows/starter.json', isTemporary: false, isModified: false }
    const app = {
      graph: { _nodes: [], _groups: [], links: new Map(), setDirtyCanvas() {} },
      async loadGraphData(wf, _clean, _view, target) {
        app.graph._nodes = wf.nodes
        app.extensionManager.workflow.activeWorkflow = target ?? targetTab
      },
      extensionManager: {
        workflow: {
          activeWorkflow: blankModifiedDraft,
          openWorkflows: [blankModifiedDraft, targetTab],
          getWorkflowByPath: path => (path === 'workflows/starter.json' ? targetTab : null),
          async closeWorkflow(tab, opts) { closed.push({ tab, opts }) },
        },
      },
    }
    await loadWorkflow(app, { nodes: [{ id: 1, type: 'KSampler' }], links: [] }, {
      fit: async () => {},
      sync: async () => true,
      name: 'starter',
    })
    assert.equal(closed.length, 1)
    assert.equal(closed[0].tab, blankModifiedDraft)
  }

  // loadWorkflow leaves non-empty draft intact.
  {
    const closed = []
    const targetTab = { filename: 'starter', path: 'workflows/starter.json', isTemporary: false, isModified: false }
    const app = {
      graph: { _nodes: [{ id: 1, type: 'Test' }], _groups: [], links: new Map(), setDirtyCanvas() {} },
      async loadGraphData(wf, _clean, _view, target) {
        app.graph._nodes = wf.nodes
        app.extensionManager.workflow.activeWorkflow = target ?? targetTab
      },
      extensionManager: {
        workflow: {
          activeWorkflow: nonEmptyDraft,
          openWorkflows: [nonEmptyDraft, targetTab],
          getWorkflowByPath: path => (path === 'workflows/starter.json' ? targetTab : null),
          async closeWorkflow(tab, opts) { closed.push({ tab, opts }) },
        },
      },
    }
    await loadWorkflow(app, { nodes: [{ id: 2, type: 'KSampler' }], links: [] }, {
      fit: async () => {},
      sync: async () => true,
      name: 'starter',
    })
    assert.equal(closed.length, 0, 'non-empty draft must not be closed')
  }
}

// --- New applyOperation ops (title, size, mode, groups), describeOperation, and atomic rollback ---
{
  const { applyOperation, describeOperation, applyEdits, EditBatchError } = mod.__ops

  let nextGroupId = 1
  class FakeGroup {
    constructor(title) {
      this.id = nextGroupId++
      this.title = title
      this.pos = [0, 0]
      this.size = [100, 100]
      this.color = '#3f789e'
      this.resizeCalls = []
    }
    resizeTo(nodes, padding) {
      this.resizeCalls.push({ ids: nodes.map(n => n.id), padding })
      this.pos = [10 - padding, 20 - padding]
      this.size = [300 + padding * 2, 160 + padding * 2]
    }
  }

  function makeRichGraph() {
    const nodes = new Map()
    const links = new Map()
    const groups = []
    const graph = {
      links,
      groups,
      get _nodes() { return [...nodes.values()] },
      get _groups() { return groups },
      setDirtyCanvas() {},
      getNodeById: id => nodes.get(id),
      add(item) {
        if (item instanceof FakeGroup) {
          groups.push(item)
        } else {
          nodes.set(item.id, item)
        }
      },
      remove(item) {
        if (item instanceof FakeGroup) {
          const idx = groups.indexOf(item)
          if (idx !== -1) groups.splice(idx, 1)
        } else {
          nodes.delete(item.id)
        }
      },
      serialize() {
        return {
          nodes: [...nodes.values()].map(n => ({
            id: n.id,
            type: n.type,
            title: n.title,
            mode: n.mode ?? 0,
            pos: [...(n.pos ?? [0, 0])],
            size: [...(n.size ?? [200, 100])],
            widgets_values: (n.widgets ?? []).map(w => w.value),
          })),
          links: [...links.entries()].map(([id, l]) => [id, l.origin_id, l.origin_slot, l.target_id, l.target_slot]),
          groups: groups.map(g => ({
            id: g.id,
            title: g.title,
            bounding: [g.pos[0], g.pos[1], g.size[0], g.size[1]],
            color: g.color,
          })),
        }
      },
      configure(data) {
        nodes.clear()
        links.clear()
        groups.length = 0
        for (const n of data.nodes ?? []) {
          nodes.set(n.id, {
            id: n.id,
            type: n.type,
            title: n.title,
            mode: n.mode ?? 0,
            pos: [...(n.pos ?? [0, 0])],
            size: [...(n.size ?? [200, 100])],
            inputs: [],
            widgets: [],
          })
        }
        for (const g of data.groups ?? []) {
          const group = new FakeGroup(g.title)
          group.id = g.id
          group.pos = [g.bounding[0], g.bounding[1]]
          group.size = [g.bounding[2], g.bounding[3]]
          group.color = g.color
          groups.push(group)
        }
      },
    }
    return { graph, nodes, groups }
  }

  const LiteGraph = {
    LGraphGroup: FakeGroup,
    createNode(type) {
      return {
        id: 100,
        type,
        title: type,
        mode: 0,
        pos: [0, 0],
        size: [200, 100],
        inputs: [],
        widgets: [],
        setSize(next) { this.size = [next[0], next[1]] },
      }
    },
  }

  const { graph, nodes, groups } = makeRichGraph()

  // add_node with title and size
  const added = applyOperation({
    graph,
    LiteGraph,
    app: {},
    operation: { op: 'add_node', id: 10, type: 'MarkdownNote', pos: [40, 60], size: [360, 220], title: 'Guide Note' },
  })
  assert.equal(added.title, 'Guide Note')
  assert.equal(nodes.get(10).title, 'Guide Note')
  assert.deepEqual(nodes.get(10).size, [360, 220])

  // set_title
  const titled = applyOperation({
    graph,
    LiteGraph,
    app: {},
    operation: { op: 'set_title', id: 10, title: 'Prompt Guide' },
  })
  assert.deepEqual(titled, { op: 'set_title', id: 10, title: 'Prompt Guide' })
  assert.equal(nodes.get(10).title, 'Prompt Guide')
  assert.equal(describeOperation({ op: 'set_title', id: 10, title: 'Prompt Guide' }, titled), '#10 "Prompt Guide"')

  // set_mode
  const muted = applyOperation({ graph, LiteGraph, app: {}, operation: { op: 'set_mode', id: 10, mode: 'mute' } })
  assert.equal(nodes.get(10).mode, 2)
  assert.equal(describeOperation({ op: 'set_mode', id: 10, mode: 'mute' }, muted), '#10 mute')
  applyOperation({ graph, LiteGraph, app: {}, operation: { op: 'set_mode', id: 10, mode: 'bypass' } })
  assert.equal(nodes.get(10).mode, 4)
  applyOperation({ graph, LiteGraph, app: {}, operation: { op: 'set_mode', id: 10, mode: 'always' } })
  assert.equal(nodes.get(10).mode, 0)

  // move_node with size only
  const resized = applyOperation({ graph, LiteGraph, app: {}, operation: { op: 'move_node', id: 10, size: [420, 260] } })
  assert.deepEqual(nodes.get(10).pos, [40, 60], 'pos stays unchanged when only size is passed')
  assert.deepEqual(nodes.get(10).size, [420, 260])
  assert.equal(describeOperation({ op: 'move_node', id: 10, size: [420, 260] }, resized), '#10 420×260')

  // add_group with pos + size
  const g1 = applyOperation({
    graph,
    LiteGraph,
    app: {},
    operation: { op: 'add_group', title: 'Stage 1', pos: [0, 0], size: [500, 350], color: '#3f789e' },
  })
  assert.equal(g1.title, 'Stage 1')
  assert.deepEqual(g1.bounding, [0, 0, 500, 350])
  assert.equal(describeOperation({ op: 'add_group', title: 'Stage 1' }, g1), `+group "Stage 1" #${g1.group}`)

  // add_group with nodes + resizeTo
  const g2 = applyOperation({
    graph,
    LiteGraph,
    app: {},
    operation: { op: 'add_group', title: 'Notes', nodes: [10], padding: 25 },
  })
  assert.deepEqual(g2.nodes, [10])
  const g2Obj = groups.find(g => g.id === g2.group)
  assert.deepEqual(g2Obj.resizeCalls, [{ ids: [10], padding: 25 }])

  // update_group
  const updatedGroup = applyOperation({
    graph,
    LiteGraph,
    app: {},
    operation: { op: 'update_group', group: g1.group, title: 'Stage 1 Renamed', color: '#44aa66' },
  })
  assert.equal(updatedGroup.title, 'Stage 1 Renamed')
  assert.equal(describeOperation({ op: 'update_group', group: g1.group }, updatedGroup), `~group #${g1.group}`)

  for (const operation of [
    { op: 'add_group', title: 'Invalid', nodes: [10] },
    { op: 'update_group', group: g1.group, title: 'Invalid' },
  ]) {
    const before = graph.serialize()
    const edit = extra => applyOperation({ graph, LiteGraph, app: {}, operation: { ...operation, ...extra } })
    assert.throws(() => edit({ fontSize: 30 }), /fontSize/)
    for (const color of ['red', '#12345', '#1234567', '#12zzzz']) assert.throws(() => edit({ color }), /Invalid group color/)
    assert.deepEqual(graph.serialize(), before, 'invalid style must not partially change the group')
  }
  for (const color of ['#F00', '#abcD', '#44aa66', '#44aa66ff']) {
    applyOperation({ graph, LiteGraph, app: {}, operation: { op: 'update_group', group: g1.group, color } })
    assert.equal(groups.find(group => group.id === g1.group).color, color)
  }

  // remove_group leaves nodes intact
  const removedGroup = applyOperation({
    graph,
    LiteGraph,
    app: {},
    operation: { op: 'remove_group', group: g2.group },
  })
  assert.equal(removedGroup.group, g2.group)
  assert.equal(groups.some(g => g.id === g2.group), false)
  assert.ok(nodes.has(10), 'removing a group must leave its nodes intact')
  assert.equal(describeOperation({ op: 'remove_group', group: g2.group }, removedGroup), `-group #${g2.group}`)

  // Atomic rollback of groups and titles via applyEdits
  const appForAtomic = {
    graph,
    async loadGraphData(snapshot) { graph.configure(snapshot) },
  }
  const titleBefore = nodes.get(10).title
  const groupCountBefore = groups.length
  let atomicErr = null
  try {
    await applyEdits(appForAtomic, [
      { op: 'set_title', id: 10, title: 'Transient Title' },
      { op: 'add_group', title: 'Transient Group', pos: [10, 10], size: [200, 150] },
      { op: 'set_title', id: 99999, title: 'Does Not Exist' },
    ], {
      liteGraph: LiteGraph,
      sync: async () => 42,
      atomic: true,
    })
  } catch (err) {
    atomicErr = err
  }
  assert.ok(atomicErr instanceof EditBatchError, 'atomic failure should throw EditBatchError')
  assert.equal(atomicErr.receipt.state, 'rolled_back')
  assert.equal(nodes.get(10).title, titleBefore, 'node title should be rolled back')
  assert.equal(groups.length, groupCountBefore, 'added group should be rolled back')
}

console.log('client ops test passed')
