/**
 * Pure decisions in the process manager: which interpreter to spawn, whether a
 * pid's working directory is the checkout, and whether the reported frontend
 * is the one this panel was verified against.
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { explainFailure, needsCpuMode } from '../server/supervisor.js'
import {
  VERIFIED_FRONTEND,
  adoptDirectory,
  checkoutMatches,
  comfyCliConfigPath,
  comfyCliDefaultInstall,
  comfyCliWorkspaces,
  cwdFromLsof,
  checkoutDir,
  discoverComfyUi,
  isPortable,
  planFromSettings,
  sanitizeServiceSettings,
  frontendReport,
  installedFrontendVersion,
  pythonCommand,
  stopsOnUnload,
  uniqueListener,
} from '../server/service.js'

assert.equal(uniqueListener('LISTEN users:(("python",pid=31,fd=7))'), 31)
assert.equal(uniqueListener('LISTEN pid=31\nLISTEN pid=42'), null)
assert.equal(uniqueListener('LISTEN pid=31\nLISTEN'), null)
assert.equal(uniqueListener('31\n42\n'), null)
assert.equal(uniqueListener('31\n31\n'), 31)

const root = mkdtempSync(join(tmpdir(), 'dsh-comfyui-plan-'))
try {
  const unix = pythonCommand(root, {
    exists: path => path === join(root, '.venv', 'bin', 'python'),
    platform: 'linux',
  })
  assert.equal(unix, join(root, '.venv', 'bin', 'python'))
  assert.equal(pythonCommand(root, { exists: () => false, platform: 'linux' }), 'python3')

  // A portable bundle is picked one level up; its checkout is what the plan
  // and the saved setting use.
  {
    const bundle = join(root, 'unzipped')
    mkdirSync(join(bundle, 'ComfyUI'), { recursive: true })
    writeFileSync(join(bundle, 'ComfyUI', 'main.py'), '')
    assert.equal(checkoutDir(bundle), join(bundle, 'ComfyUI'))
    assert.equal(checkoutDir(join(bundle, 'ComfyUI')), join(bundle, 'ComfyUI'))
    assert.equal(checkoutDir(join(root, 'nowhere')), null)
    const plan = planFromSettings({ cwd: bundle, autoStart: false }, 'http://127.0.0.1:8188', { platform: 'win32' })
    assert.equal(plan.cwd, join(bundle, 'ComfyUI'))
    const v6 = planFromSettings({ cwd: bundle }, 'http://[::1]:8191/')
    assert.deepEqual(v6.args.slice(1, 5), ['--listen', '::1', '--port', '8191'])
    const local = planFromSettings({ cwd: bundle }, 'http://localhost:8192/')
    assert.deepEqual(local.args.slice(1, 5), ['--listen', '127.0.0.1', '--port', '8192'])
    for (const upstream of ['http://gpu.example:8188', 'http://localhost:8188/proxy', 'https://127.0.0.1:8188',
      'http://127.0.0.1', 'http://localhost:0', 'http://localhost:8188/?target=other', 'http://user@localhost:8188']) {
      assert.throws(() => planFromSettings({ cwd: bundle }, upstream), /connection-only/, upstream)
    }
  }

  // The flag belongs to the portable layout, so it must appear exactly when the
  // portable interpreter was chosen.
  {
    const bundle = join(root, 'portable')
    const checkout = join(bundle, 'ComfyUI')
    mkdirSync(join(bundle, 'python_embeded'), { recursive: true })
    mkdirSync(checkout, { recursive: true })
    writeFileSync(join(checkout, 'main.py'), '')
    writeFileSync(join(bundle, 'python_embeded', 'python.exe'), '')
    const plan = planFromSettings({ cwd: checkout, autoStart: false }, 'http://127.0.0.1:8188', { platform: 'win32' })
    assert.equal(plan.command, join(bundle, 'python_embeded', 'python.exe'))
    assert.ok(plan.args.includes('--windows-standalone-build'))
    const venv = planFromSettings({ cwd: checkout, autoStart: false }, 'http://127.0.0.1:8188', { platform: 'linux' })
    assert.equal(venv.command, 'python3')
    assert.ok(!venv.args.includes('--windows-standalone-build'))
  }

  // Optional input/output directories become CLI flags; absent settings keep
  // the ComfyUI defaults (no flag).
  {
    const checkout = join(root, 'dirs')
    mkdirSync(checkout, { recursive: true })
    writeFileSync(join(checkout, 'main.py'), '')
    const plain = planFromSettings({ cwd: checkout, autoStart: false }, 'http://127.0.0.1:8188', { platform: 'linux' })
    assert.ok(!plain.args.includes('--input-directory'), 'no inputDir means no flag')
    assert.ok(!plain.args.includes('--output-directory'), 'no outputDir means no flag')
    const withDirs = planFromSettings({
      cwd: checkout, autoStart: false,
      inputDir: join(root, 'my-input'), outputDir: join(root, 'my-output'),
    }, 'http://127.0.0.1:8188', { platform: 'linux' })
    assert.ok(withDirs.args.includes('--input-directory'))
    assert.ok(withDirs.args.includes(join(root, 'my-input')))
    assert.ok(withDirs.args.includes('--output-directory'))
    assert.ok(withDirs.args.includes(join(root, 'my-output')))
    // CPU mode adds --cpu; a machine without it is the default.
    assert.ok(!plain.args.includes('--cpu'), 'no cpuMode means no flag')
    const withCpu = planFromSettings({ cwd: checkout, autoStart: false, cpuMode: true }, 'http://127.0.0.1:8188', { platform: 'linux' })
    assert.ok(withCpu.args.includes('--cpu'))
  }

  // sanitizeServiceSettings keeps optional dirs only when they are absolute
  // strings; blanks drop to the ComfyUI default, and a mistyped path is an
  // error rather than a silent drop.
  {
    const base = { cwd: root, autoStart: false }
    assert.deepEqual(sanitizeServiceSettings(base), { cwd: resolve(root), autoStart: false })
    assert.equal(sanitizeServiceSettings({ ...base, inputDir: '' })?.inputDir, undefined)
    assert.equal(sanitizeServiceSettings({ ...base, inputDir: '  ' })?.inputDir, undefined)
    assert.equal(sanitizeServiceSettings({ ...base, inputDir: join(root, 'in') })?.inputDir, resolve(join(root, 'in')))
    assert.equal(sanitizeServiceSettings({ ...base, outputDir: join(root, 'out') })?.outputDir, resolve(join(root, 'out')))
    assert.throws(() => sanitizeServiceSettings({ ...base, inputDir: 'relative/path' }), /not an absolute path/)
    assert.throws(() => sanitizeServiceSettings({ ...base, outputDir: 'relative/path' }), /not an absolute path/)
    assert.throws(() => sanitizeServiceSettings({ ...base, inputDir: 42 }), /must be paths/)
  }

  const win = pythonCommand(root, {
    exists: path => path === join(root, '.venv', 'Scripts', 'python.exe'),
    platform: 'win32',
  })
  assert.equal(win, join(root, '.venv', 'Scripts', 'python.exe'))
  assert.equal(pythonCommand(root, { exists: () => false, platform: 'win32' }), 'python')

  // A portable Windows build keeps its interpreter beside the checkout; the
  // checkout's own venv still wins when both exist.
  const bundle = join(root, 'ComfyUI_windows_portable')
  const checkout = join(bundle, 'ComfyUI')
  const portable = join(bundle, 'python_embeded', 'python.exe')
  assert.equal(pythonCommand(checkout, { exists: path => path === portable, platform: 'win32' }), portable)
  assert.equal(isPortable(portable), true)
  assert.equal(isPortable(join(root, '.venv', 'Scripts', 'python.exe')), false)
  assert.equal(pythonCommand(checkout, {
    exists: path => path === portable || path === join(checkout, '.venv', 'Scripts', 'python.exe'),
    platform: 'win32',
  }), join(checkout, '.venv', 'Scripts', 'python.exe'))

  assert.equal(cwdFromLsof('p4242\nfcwd\nn/opt/ComfyUI\n'), '/opt/ComfyUI')
  assert.equal(cwdFromLsof(''), null)
  assert.equal(cwdFromLsof('p1\n'), null)

  assert.equal(checkoutMatches(root, root), true)
  assert.equal(checkoutMatches(null, root), false)
  assert.equal(checkoutMatches('/no/such/checkout', root), false)

  assert.equal(installedFrontendVersion(null), null)
  assert.equal(installedFrontendVersion({ system: { comfyui_version: '0.3.0' } }), null)
  assert.equal(installedFrontendVersion({
    system: { comfyui_frontend_version: 'abc123def' },
  }), null, 'a commit hash is not a frontend version')
  assert.equal(installedFrontendVersion({
    system: {
      comfy_package_versions: [
        { name: 'comfyui-frontend-package', installed: '1.57.1', required: '1.57.1' },
      ],
    },
  }), '1.57.1')

  const match = frontendReport({
    system: {
      comfy_package_versions: [
        { name: 'comfyui-frontend-package', installed: VERIFIED_FRONTEND },
      ],
    },
  })
  assert.equal(match.status, 'verified')
  assert.equal(match.warning, null)

  const mismatch = frontendReport({
    system: { comfyui_frontend_version: '1.60.0' },
  })
  assert.equal(mismatch.status, 'mismatch')
  assert.equal(mismatch.installed, '1.60.0')
  assert.equal(mismatch.expected, VERIFIED_FRONTEND)
  assert.match(mismatch.warning ?? '', /1\.60\.0/)

  const omitted = frontendReport({ system: { comfyui_version: '0.3.0' } })
  assert.equal(omitted.status, 'unreported')
  assert.equal(omitted.warning, null)

  assert.equal(adoptDirectory('/opt/ComfyUI', '/elsewhere'), '/opt/ComfyUI')
  assert.equal(adoptDirectory(null, '/opt/ComfyUI'), '/opt/ComfyUI')
  assert.equal(adoptDirectory(null, null), null)

  // comfy-cli's own locations, not a list this plugin guessed. Each answer is
  // built the way its own platform builds paths, so these hold on any Host.
  assert.equal(comfyCliConfigPath('/srv/user', 'linux'), '/srv/user/.config/comfy-cli/config.ini')
  assert.equal(comfyCliConfigPath('/srv/user', 'darwin'), '/srv/user/Library/Application Support/comfy-cli/config.ini')
  assert.equal(comfyCliConfigPath('C:\\data', 'win32'), 'C:\\data\\AppData\\Local\\comfy-cli\\config.ini')
  assert.equal(comfyCliDefaultInstall('/srv/user', 'linux'), '/srv/user/comfy/ComfyUI')
  assert.equal(comfyCliDefaultInstall('/srv/user', 'darwin'), '/srv/user/Documents/comfy/ComfyUI')
  assert.equal(comfyCliDefaultInstall('C:\\data', 'win32'), 'C:\\data\\Documents\\comfy\\ComfyUI')

  // default_workspace leads, recent follows, blanks and junk are dropped.
  assert.deepEqual(
    comfyCliWorkspaces('[DEFAULT]\ndefault_workspace = /opt/ComfyUI\nrecent_workspace = /tmp/old\n# note\n'),
    ['/opt/ComfyUI', '/tmp/old'],
  )
  assert.deepEqual(comfyCliWorkspaces('recent_workspace = /tmp/old\ndefault_workspace = \n'), ['/tmp/old'])
  assert.deepEqual(comfyCliWorkspaces('not a config'), [])

  // An explicit env wins over a recorded workspace, which wins over the
  // default install. A relative ini value is ignored: it would resolve
  // against whichever directory the Host happened to start in.
  const discover = (extra = {}) => discoverComfyUi({
    env: {},
    home: '/srv/user',
    platform: 'linux',
    isCheckout: path => path === '/opt/ComfyUI' || path === '/env/ComfyUI',
    readText: () => 'default_workspace = /opt/ComfyUI\nrecent_workspace = /tmp/old\n',
    ...extra,
  })
  assert.equal(discover().cwd, '/opt/ComfyUI')
  assert.equal(discover({ env: { COMFYUI_HOME: '/env/ComfyUI' } }).cwd, '/env/ComfyUI')
  const fallback = discover({ readText: () => '', isCheckout: path => path === '/srv/user/comfy/ComfyUI' })
  assert.equal(fallback.cwd, '/srv/user/comfy/ComfyUI')
  const none = discover({ readText: () => 'default_workspace = relative/ComfyUI\n', isCheckout: () => false })
  assert.equal(none.cwd, null)
  assert.ok(!none.candidates.some(path => path.endsWith('/workspace/ComfyUI')), 'no private candidate list')
} finally {
  rmSync(root, { recursive: true, force: true })
}

assert.equal(stopsOnUnload({ state: 'failed', pid: 1234 }), true)
assert.equal(stopsOnUnload({ state: 'failed', pid: null }), false)
assert.equal(stopsOnUnload({ state: 'failed', pid: 1234, attached: true }), false)

// A start failure keeps the exception line. The traceback, ANSI color, routine
// INFO lines, and a word cut in half by the byte window are not the message.
{
  const esc = '\u001b'
  const raw = [
    'ce',
    '    return torch.device(torch.cuda.current_device())',
    '  File "/opt/ComfyUI/venv/lib/python3.12/site-packages/torch/cuda/__init__.py", line 1357, in current_device',
    'AssertionError: Torch not compiled with CUDA enabled',
    `${esc}[32m[INFO]${esc}[0m setup plugin alembic`,
    `${esc}[33m[WARNING]${esc}[0m Could not autodetect`,
  ].join('\n')
  assert.equal(explainFailure(raw, true), 'AssertionError: Torch not compiled with CUDA enabled')
  assert.equal(needsCpuMode(explainFailure(raw, true)), true)
  assert.equal(explainFailure(`ce\n${esc}[32m[INFO]${esc}[0m ready`, true), '')
  assert.equal(explainFailure('spawn python ENOENT\n', false), 'spawn python ENOENT')
  assert.equal(needsCpuMode('spawn python ENOENT'), false)
  assert.equal(needsCpuMode('RuntimeError: CUDA out of memory'), false)
  assert.equal(needsCpuMode('Found no NVIDIA driver on your system'), true)
}

console.log('service plan test passed')
