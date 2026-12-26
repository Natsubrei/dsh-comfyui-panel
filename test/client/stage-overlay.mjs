/**
 * The stage overlay over the editor canvas: the rules that decide when it owns
 * the canvas and what it offers, the service form and reload rules, and the
 * rendered tree.
 */
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { diagnosticText } from '../../client/diagnostics.js'
import { mod, en, zh, text } from './harness.mjs'
import { plan, matrix, off, running, stopped, starting, failed } from './service-fixtures.mjs'

{
  const secret = `Cookie: private ${tmpdir()}/model https://user:key@host/`
  const service = {
    health: true, remote: true, origin: secret, logPath: secret, error: secret,
    diagnostics: { plugin: '0.21.0', dsh: '0.3.0-rc.5', platform: 'linux', backend: '0.47.0', storage: 'memory' },
    frontend: { installed: '1.61.13', warning: secret },
  }
  const stats = { name: secret, prompt: secret, workflow: secret, nodes: 8, links: 3, revision: 2 }
  assert.deepEqual(JSON.parse(diagnosticText(service, 'ready', stats, 'service-read')), {
    plugin: '0.21.0', dsh: '0.3.0-rc.5', platform: 'linux', comfyui: '0.47.0', frontend: '1.61.13',
    online: true, management: 'connection-only', storage: 'memory', sync: 'ready',
    nodes: 8, links: 3, revision: 2, lastError: 'service-read',
  })
  service.frontend.installed = `1.2.3-${secret}`
  service.diagnostics.backend = secret
  const rejected = JSON.parse(diagnosticText(service, secret, { nodes: secret }, secret))
  for (const key of ['frontend', 'comfyui', 'sync', 'nodes', 'lastError']) assert.equal(rejected[key], null)
  assert.equal(JSON.parse(diagnosticText(null, 'loading', null, null)).online, null)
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
  assert.equal(plan(remote).label, en.barDisconnected)
  assert.equal(stage(remote).title, en.remoteUnavailable)
  assert.equal(stage(remote, { t: key => zh[key] }).title, '无法连接到远程 ComfyUI')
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
  assert.equal(stage(stopped, { t: key => zh[key] }).title, 'ComfyUI 未启动')
}

// A profile-managed command needs no folder in the panel.
{
  const configured = stage({ ...stopped, configured: true }, { dir: '' })
  assert.equal(configured.needDir, false)
  assert.equal(configured.canStart, true)
  assert.equal(configured.hint, en.notRunningHint)
  assert.equal(plan({ ...stopped, configured: true }, { dir: '' }).chipTitle, en.notRunning)
}

// No directory configured: the hint says where to choose one.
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

  {
    const origin = 'http://127.0.0.1:8000'
    const tree = render(stage({ ...stopped, origin }, { dir: '' }))
    assert.equal(tree.find(node => node.type === 'code').children[0], origin)
    assert.equal(textOf(buttons(tree)), en.settings)
  }

  // Start remains directly available on the canvas when the server is stopped.
  {
    const tree = render(stage({ ...stopped, origin: 'http://127.0.0.1:8188', settings: { cwd: '/opt/ComfyUI' } }))
    assert.equal(textOf(tree[0]).includes('127.0.0.1'), false, 'a saved local setup only needs its folder and Start')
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
