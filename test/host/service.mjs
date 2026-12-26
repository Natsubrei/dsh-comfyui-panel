/**
 * Service settings, connection-only controls and a desk that works without
 * optional storage mounted.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../../index.js'
import {
  UPSTREAM_PORT, addAgent, createHost, createStorage, diagnosticRow, execOf, host, parse, storage,
  userdataFiles, workflow,
} from './fixtures.mjs'

/** The ComfyUI checkout directory the service settings point at. */
export let comfyRoot

export async function runService() {
  const serviceGet = await host.fetches.get('/api/comfyui/service').fetch(new Request('http://127.0.0.1/api/comfyui/service'))
  const initialService = await serviceGet.json()
  assert.equal(serviceGet.status, 200)
  assert.equal(initialService.ok, true)
  assert.equal(initialService.health, true)
  assert.equal(initialService.origin, `http://127.0.0.1:${UPSTREAM_PORT}`)
  assert.equal(initialService.remote, false)
  assert.equal(initialService.settings, null)
  assert.equal(initialService.frontend.status, 'verified')
  assert.equal(initialService.diagnostics.backend, '0.47.0')
  assert.equal(initialService.diagnostics.platform, process.platform)
  assert.equal(initialService.diagnostics.storage, 'storage')
  assert.match(initialService.diagnostics.plugin, /^\d+\.\d+\.\d+/u)
  assert.ok(initialService.detected === null || typeof initialService.detected === 'string')

  comfyRoot = mkdtempSync(join(tmpdir(), 'dsh-comfyui-service-'))
  writeFileSync(join(comfyRoot, 'main.py'), '')
  const requestService = async (target, body = undefined) => {
    const response = await target.fetches.get('/api/comfyui/service').fetch(new Request('http://host/api/comfyui/service',
      body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }))
    return response.json()
  }
  const checked = await requestService(host, { action: 'check', settings: { cwd: comfyRoot } })
  assert.equal(checked.cwd, comfyRoot)
  assert.ok(checked.command, 'directory check reports the interpreter without executing it')
  assert.equal((await requestService(host)).settings, null)
  assert.equal(storage.state.settings.has('service'), false)
  assert.match((await requestService(host, { action: 'check', settings: { cwd: tmpdir() } })).error, /main\.py/)
  const saveService = await host.fetches.get('/api/comfyui/service').fetch(new Request('http://127.0.0.1/api/comfyui/service', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'save', settings: { cwd: comfyRoot, autoStart: false } }),
  }))
  const savedService = await saveService.json()
  assert.equal(saveService.status, 200)
  assert.equal(savedService.ok, true)
  assert.equal(savedService.durable, true)
  assert.equal(savedService.settings.cwd, comfyRoot)
  // The mock upstream listens from this checkout, not from comfyRoot, so the
  // saved settings describe a different server: it stays external, with its pid.
  assert.equal(savedService.state, 'external')
  assert.equal(savedService.owned, false)
  // Windows cannot name the listener, so the pid is only required where the
  // platform can report one.
  assert.ok(savedService.pid === null || Number.isInteger(savedService.pid), 'an external server is named by pid when the platform can')
  if (process.platform !== 'win32') assert.ok(Number.isInteger(savedService.pid), 'an external server is named by pid')
  const storedSettings = storage.state.settings.get('service')
  assert.equal(storedSettings.cwd, comfyRoot)
  assert.equal(storedSettings.autoStart, false)
  assert.equal(storedSettings.inputDir, undefined, 'a save without inputDir stores no inputDir')
  assert.equal(storedSettings.outputDir, undefined, 'a save without outputDir stores no outputDir')

  // Exercise connection-only controls against the mock port, without contacting a remote server.
  {
    const proxyStorage = createStorage()
    proxyStorage.state.desk.set('session', { sessionId: 'proxy-desk' })
    proxyStorage.state.settings.set('service', { cwd: comfyRoot, autoStart: true, updatedAt: Date.now() })
    const proxyHost = createHost(proxyStorage)
    const proxyScope = addAgent(proxyHost, 'proxy-desk')
    const origin = `http://127.0.0.1:${UPSTREAM_PORT}`
    apply(proxyHost, { upstream: `http://user:private-marker@127.0.0.1:${UPSTREAM_PORT}/gateway?key=private-marker`, prefix: '/comfyui' })
    try {
      const view = await requestService(proxyHost)
      assert.equal(view.remote, true)
      assert.equal(view.origin, origin)
      assert.equal(view.settings, null)
      assert.equal(view.owned, false)
      for (const action of ['check', 'save', 'start', 'stop', 'restart']) {
        const denied = await requestService(proxyHost, { action, settings: { cwd: comfyRoot } })
        assert.equal(denied.ok, false)
        assert.match(denied.error, /connection-only/)
      }
      const report = parse(await proxyScope.tools.get('comfyui_status').execute({}, execOf('proxy-desk')))
      assert.match(diagnosticRow(report, 'upstream').action, /connection-only/)
      assert.match(diagnosticRow(report, 'supervisor').action, /connection-only/)
      assert.equal(report.upstream, origin)
      assert.doesNotMatch(JSON.stringify(report), /private-marker/)
      assert.equal(proxyStorage.state.settings.get('service').autoStart, true)
    } finally {
      proxyHost.dispose()
    }
  }

  // Failed storage must not install the new launch plan in memory.
  {
    const table = storage.state.settings
    const original = table.set
    table.set = () => { throw new Error('settings write rejected') }
    try {
      const failedSave = await requestService(host, { action: 'save', settings: { cwd: comfyRoot, cpuMode: true } })
      assert.equal(failedSave.ok, false)
      assert.match(failedSave.error, /settings write rejected/)
      assert.equal((await requestService(host)).settings.cpuMode, undefined)
    } finally {
      table.set = original
    }
  }

  // Optional input/output directories round-trip through save and storage.
  {
    const inputDir = join(comfyRoot, 'input')
    const outputDir = join(comfyRoot, 'output')
    const withDirs = await host.fetches.get('/api/comfyui/service').fetch(new Request('http://127.0.0.1/api/comfyui/service', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'save', settings: { cwd: comfyRoot, autoStart: false, inputDir, outputDir } }),
    }))
    const withDirsBody = await withDirs.json()
    assert.equal(withDirs.status, 200)
    assert.equal(withDirsBody.ok, true)
    assert.equal(withDirsBody.settings.inputDir, inputDir)
    assert.equal(withDirsBody.settings.outputDir, outputDir)
    const stored = storage.state.settings.get('service')
    assert.equal(stored.inputDir, inputDir)
    assert.equal(stored.outputDir, outputDir)
    // A blank inputDir is dropped, not stored as an empty string.
    const blank = await host.fetches.get('/api/comfyui/service').fetch(new Request('http://127.0.0.1/api/comfyui/service', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'save', settings: { cwd: comfyRoot, autoStart: false, inputDir: '  ', outputDir } }),
    }))
    const blankBody = await blank.json()
    assert.equal(blank.status, 200)
    assert.equal(blankBody.settings.inputDir, undefined, 'a blank inputDir is dropped')
    assert.equal(blankBody.settings.outputDir, outputDir)
    // A relative path is an error, not a silent drop, matching how cwd is treated.
    const relative = await host.fetches.get('/api/comfyui/service').fetch(new Request('http://127.0.0.1/api/comfyui/service', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'save', settings: { cwd: comfyRoot, autoStart: false, inputDir: 'relative/path' } }),
    }))
    assert.equal(relative.status, 400)
    assert.match((await relative.json()).error, /not an absolute path/)
    // CPU mode round-trips through save and storage, and only when true.
    const cpu = await host.fetches.get('/api/comfyui/service').fetch(new Request('http://127.0.0.1/api/comfyui/service', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'save', settings: { cwd: comfyRoot, autoStart: false, cpuMode: true } }),
    }))
    const cpuBody = await cpu.json()
    assert.equal(cpu.status, 200)
    assert.equal(cpuBody.settings.cpuMode, true)
    assert.equal(storage.state.settings.get('service').cpuMode, true)
    const noCpu = await host.fetches.get('/api/comfyui/service').fetch(new Request('http://127.0.0.1/api/comfyui/service', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'save', settings: { cwd: comfyRoot, autoStart: false, cpuMode: false } }),
    }))
    assert.equal((await noCpu.json()).settings.cpuMode, undefined, 'cpuMode false is not stored')
  }

  // A directory without main.py is rejected with the reason.
  const badService = await host.fetches.get('/api/comfyui/service').fetch(new Request('http://127.0.0.1/api/comfyui/service', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'save', settings: { cwd: tmpdir(), autoStart: false } }),
  }))
  assert.equal(badService.status, 400)
  assert.match((await badService.json()).error, /main\.py/)

  const stopService = await host.fetches.get('/api/comfyui/service').fetch(new Request('http://127.0.0.1/api/comfyui/service', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'stop' }),
  }))
  const stoppedExternal = await stopService.json()
  assert.equal(stopService.status, 400)
  assert.match(stoppedExternal.error, /started outside the plugin/)

  // The desk works before optional storage is mounted. A named workflow still
  // goes to ComfyUI, and mounting storage later does not copy it into DSH.
  {
    /** @type {(ctx: {storageDomain: ReturnType<typeof createStorage>}) => void} */
    let mountStorage
    const memoryHost = Object.assign(createHost(undefined), {
      inject(_keys, callback) { mountStorage = callback },
    })
    /** @type {ReturnType<typeof addAgent> | undefined} */
    let memoryScope
    memoryHost.services.set('sessionController', {
      async create() {
        memoryScope = addAgent(memoryHost, 'memory-desk')
        return { sessionId: 'memory-desk' }
      },
      async resolveAgent(sessionId) { return { agent: memoryHost.agents.get(sessionId) } },
    })
    apply(memoryHost, { upstream: `http://127.0.0.1:${UPSTREAM_PORT}`, prefix: '/comfyui' })
    try {
      const buffered = await requestService(memoryHost, { action: 'save', settings: { cwd: comfyRoot } })
      assert.equal(buffered.durable, false)
      assert.equal((await requestService(memoryHost)).durable, false)
      const readMemoryDesk = () => memoryHost.fetches.get('/api/comfyui/desk').fetch(new Request('http://host/api/comfyui/desk'))
      assert.equal((await (await readMemoryDesk()).json()).sessionId, 'memory-desk')
      if (memoryScope === undefined) throw new Error('the memory desk did not register tools')
      const memoryTools = /** @type {NonNullable<typeof memoryScope>} */ (memoryScope).tools
      const memoryExec = execOf('memory-desk')
      assert.equal(parse(await memoryTools.get('comfyui_status').execute({}, memoryExec)).persistence.backend, 'memory')
      const postLibrary = body => memoryHost.fetches.get('/api/comfyui/library').fetch(new Request('http://host/api/comfyui/library', {
        method: 'POST', body: JSON.stringify({ sessionId: 'memory-desk', ...body }),
      }))
      const unavailableList = await (await postLibrary({ action: 'local' })).json()
      assert.equal('legacy' in unavailableList, false)
      assert.equal('legacyWarning' in unavailableList, false)
      const unavailableSlot = await postLibrary({ action: 'legacy', name: 'kept' })
      assert.equal(unavailableSlot.status, 400)
      assert.match((await unavailableSlot.json()).error, /Unknown library action/u)
      const listed = parse(await memoryTools.get('comfyui_workflow_list').execute({}, memoryExec))
      assert.equal(listed.workflows.every(item => !('source' in item)), true)
      assert.ok(listed.workflows.some(item => item.name === 'a'), 'listing does not need DSH storage')
      await assert.rejects(memoryTools.get('comfyui_graph_read').execute({}, memoryExec), /No ComfyUI workflow/)
      const synced = await memoryHost.fetches.get('/api/comfyui/state').fetch(new Request('http://host/api/comfyui/state', {
        method: 'POST', body: JSON.stringify({ sessionId: 'memory-desk', workflow, prompt: {} }),
      }))
      assert.equal(synced.status, 200)
      const savedFile = parse(await memoryTools.get('comfyui_workflow_save').execute({ name: 'in-memory' }, memoryExec))
      assert.equal(savedFile.saved, 'in-memory')
      assert.equal(savedFile.name, 'in-memory')
      assert.equal(savedFile.replaced, false)
      assert.equal('persistence' in savedFile, false)
      assert.equal('source' in savedFile, false)
      const saved = parse(await memoryTools.get('comfyui_workflow_list').execute({}, memoryExec))
      assert.ok(saved.workflows.some(item => item.name === 'in-memory' && item.current === true && typeof item.size === 'number'))
      assert.equal(userdataFiles.has('workflows/in-memory.json'), true)
      const late = createStorage()
      mountStorage({ storageDomain: late })
      assert.equal((await (await readMemoryDesk()).json()).sessionId, 'memory-desk')
      assert.equal(late.state.desk.get('session').sessionId, 'memory-desk')
      assert.equal(late.state.settings.get('service').cwd, comfyRoot)
      assert.equal((await requestService(memoryHost)).durable, true)
      assert.equal(late.state.workflows.size, 0, 'mounting storage does not migrate the ComfyUI file')
      const openedLegacy = await (await postLibrary({ action: 'local' })).json()
      assert.equal('legacy' in openedLegacy, false)
      assert.equal('legacyWarning' in openedLegacy, false)
    } finally {
      memoryHost.dispose()
    }
  }
}
