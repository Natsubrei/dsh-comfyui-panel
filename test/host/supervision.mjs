/**
 * Process supervision (start, adopt, attach, failed latch) and the
 * panel-managed start/stop against a throwaway ComfyUI.
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply, finiteSetting } from '../../index.js'
import { createSupervisor } from '../../server/supervisor.js'
import { stopsOnUnload } from '../../server/service.js'
import {
  ATTACHED_PORT, PANEL_SERVICE_PORT, SUPERVISOR_PORT, createHost, createStorage, delay,
} from './fixtures.mjs'

export async function runSupervision() {
  // ── Process supervision ───────────────────────────────────────────────────

  const healthProbe = async () => {
    const response = await fetch(`http://127.0.0.1:${SUPERVISOR_PORT}/`, { signal: AbortSignal.timeout(1000) })
    return response.ok
  }
  const supervisorLog = `/tmp/dsh-comfyui-supervisor-${process.pid}.log`
  const supervisor = createSupervisor({
    config: {
      enabled: true,
      command: process.execPath,
      args: ['-e', `require('node:http').createServer((req,res)=>{res.writeHead(200,{'content-type':'application/json'});res.end('{"ok":true}')}).listen(${SUPERVISOR_PORT},'127.0.0.1')`],
      cwd: process.cwd(),
      env: {},
      restartDelayMs: 200,
      maxRestarts: 1,
      probeIntervalMs: 5000,
      startTimeoutMs: 15000,
      logPath: supervisorLog,
    },
    probe: healthProbe,
    logger: { info() {}, warn() {}, error() {} },
  })
  await supervisor.start()
  const supervisorDeadline = Date.now() + 15000
  while (supervisor.snapshot().state !== 'running' && Date.now() < supervisorDeadline) await delay(100)
  const supervisionState = supervisor.snapshot()
  assert.equal(supervisionState.state, 'running', `supervisor state: ${supervisionState.state}`)
  assert.ok(Number.isInteger(supervisionState.pid))
  assert.equal(supervisionState.enabled, true)
  await supervisor.stop()
  assert.equal(supervisor.snapshot().state, 'stopped')
  await assert.rejects(healthProbe())

  // A healthy upstream is adopted instead of duplicated.
  const adopter = createSupervisor({
    config: {
      enabled: true,
      command: process.execPath,
      args: ['-e', 'process.exit(1)'],
      cwd: process.cwd(),
      env: {},
      restartDelayMs: 200,
      maxRestarts: 0,
      probeIntervalMs: 5000,
      startTimeoutMs: 5000,
      logPath: supervisorLog,
    },
    probe: async () => true,
    logger: { info() {}, warn() {}, error() {} },
  })
  await adopter.start()
  assert.equal(adopter.snapshot().state, 'external')
  assert.equal(adopter.snapshot().pid, null)
  await adopter.stop()
  assert.equal(adopter.snapshot().state, 'stopped')

  // A server that was started elsewhere can be adopted by pid: a reloaded plugin
  // finds its surviving child again, and Stop keeps working on it.
  const attachedChild = spawn(process.execPath, [
    '-e',
    `require('node:http').createServer((req,res)=>{res.writeHead(200);res.end('{"ok":true}')}).listen(${ATTACHED_PORT},'127.0.0.1')`,
  ], { stdio: 'ignore' })
  const attachedProbe = async () => {
    const response = await fetch(`http://127.0.0.1:${ATTACHED_PORT}/`, { signal: AbortSignal.timeout(1000) }).catch(() => null)
    return response?.ok === true
  }
  const attacher = createSupervisor({
    config: {
      enabled: true,
      command: process.execPath,
      args: ['-e', 'process.exit(1)'],
      cwd: process.cwd(),
      env: {},
      restartDelayMs: 200,
      maxRestarts: 0,
      probeIntervalMs: 5000,
      startTimeoutMs: 5000,
      logPath: supervisorLog,
    },
    probe: attachedProbe,
    logger: { info() {}, warn() {}, error() {} },
  })
  try {
    const attachDeadline = Date.now() + 10000
    while (!(await attachedProbe()) && Date.now() < attachDeadline) await delay(100)
    const attached = attacher.attach(attachedChild.pid)
    assert.equal(attached.state, 'running')
    assert.equal(attached.attached, true)
    assert.equal(attached.pid, attachedChild.pid)
    // Unloading the plugin must not signal a process it adopted: only a child it
    // spawned is the plugin's to stop.
    assert.equal(stopsOnUnload(attacher.snapshot()), false, 'an adopted server survives unload')
    const exited = new Promise(resolve => attachedChild.once('exit', resolve))
    await attacher.stop()
    await exited
    assert.equal(attacher.snapshot().state, 'stopped')
    assert.equal(attacher.snapshot().pid, null)
    assert.equal(await attachedProbe(), false)
  } finally {
    attachedChild.kill('SIGKILL')
  }

  // A pid can be reused between adoption and Stop. The supervisor records the
  // adopted process identity and refuses to signal a different process.
  const identityConfig = {
    enabled: true,
    command: process.execPath,
    args: ['-e', 'process.exit(1)'],
    cwd: process.cwd(),
    env: {},
    restartDelayMs: 200,
    maxRestarts: 0,
    probeIntervalMs: 5000,
    startTimeoutMs: 5000,
    logPath: supervisorLog,
  }
  {
    const killed = []
    const identity = { value: 'first' }
    const guarded = createSupervisor({
      config: identityConfig,
      probe: async () => true,
      logger: { info() {}, warn() {}, error() {} },
      spawnChild: () => assert.fail('a guarded supervisor must not spawn'),
      isAlive: () => true,
      kill: (pid, signal) => { killed.push([pid, signal]) },
      processIdentity: () => identity.value,
    })
    guarded.attach(4242)
    identity.value = 'reused'
    await guarded.stop()
    assert.deepEqual(killed, [], 'a reused pid is never signalled')
    assert.equal(guarded.snapshot().state, 'stopped')
    assert.equal(guarded.snapshot().pid, null)
  }
  {
    const killed = []
    let living = true
    const graceful = createSupervisor({
      config: identityConfig,
      probe: async () => true,
      logger: { info() {}, warn() {}, error() {} },
      isAlive: () => living,
      kill: (pid, signal) => {
        killed.push([pid, signal])
        if (signal === 'SIGTERM') living = false
      },
      processIdentity: () => 'same',
      stopGraceMs: 10,
    })
    graceful.attach(4242)
    await graceful.stop()
    assert.deepEqual(killed, [[4242, 'SIGTERM']], 'a verified pid is signalled normally')
  }
  {
    const killed = []
    const stubborn = createSupervisor({
      config: identityConfig,
      probe: async () => true,
      logger: { info() {}, warn() {}, error() {} },
      isAlive: () => true,
      kill: (pid, signal) => { killed.push([pid, signal]) },
      processIdentity: () => 'same',
      stopGraceMs: 10,
    })
    stubborn.attach(4242)
    await stubborn.stop()
    assert.deepEqual(killed, [[4242, 'SIGTERM'], [4242, 'SIGKILL']], 'a surviving child is escalated')
  }

  // An adopted process that is still alive is never duplicated just because
  // health probes fail; only once its pid is gone may the monitor launch a child.
  {
    const spawns = []
    let attachedAlive = true
    const duplicating = createSupervisor({
      config: {
        ...identityConfig,
        restartDelayMs: 10,
        probeIntervalMs: 20,
      },
      probe: async () => false,
      logger: { info() {}, warn() {}, error() {} },
      spawnChild: () => {
        const proc = Object.assign(new EventEmitter(), {
          pid: 5000 + spawns.length + 1,
          kill(signal) { proc.emit('exit', null, signal) },
        })
        spawns.push(proc)
        return proc
      },
      isAlive: () => attachedAlive,
      kill: () => assert.fail('the adopted pid must not be signalled'),
      processIdentity: () => 'still-same',
      stopGraceMs: 10,
    })
    duplicating.attach(4242)
    await delay(150)
    assert.equal(spawns.length, 0, 'an alive adopted pid is not replaced by a second ComfyUI')
    attachedAlive = false
    const spawnDeadline = Date.now() + 2000
    while (spawns.length === 0 && Date.now() < spawnDeadline) await delay(20)
    assert.equal(spawns.length, 1, 'the adopted pid is replaced only once it is gone')
    await duplicating.stop()
    assert.equal(duplicating.snapshot().state, 'stopped')
  }

  // A failed start must not mask a server that answers afterwards: the supervisor
  // keeps probing after the restart budget is spent, and a healthy upstream
  // clears the latch so the panel reports External instead of "start failed".
  // Reuses ATTACHED_PORT: the adopted child is killed before this block runs.
  {
    const LATCH_PORT = ATTACHED_PORT
    const latchProbe = async () => {
      const response = await fetch(`http://127.0.0.1:${LATCH_PORT}/`, { signal: AbortSignal.timeout(1000) }).catch(() => null)
      return response?.ok === true
    }
    const latcher = createSupervisor({
      config: {
        enabled: true,
        command: process.execPath,
        args: ['-e', 'process.exit(1)'],
        cwd: process.cwd(),
        env: {},
        restartDelayMs: 100,
        maxRestarts: 0,
        probeIntervalMs: 200,
        startTimeoutMs: 5000,
        logPath: supervisorLog,
      },
      probe: latchProbe,
      logger: { info() {}, warn() {}, error() {} },
    })
    try {
      // Seed the log the way a real CUDA failure looks: a byte window can start
      // mid-word, the exception sits under a traceback, and ComfyUI's logger
      // keeps writing colored INFO lines after it.
      const esc = '\u001b'
      writeFileSync(supervisorLog, [
        `${'x'.repeat(80)}ce`,
        '    return torch.device(torch.cuda.current_device())',
        'AssertionError: Torch not compiled with CUDA enabled',
        `${esc}[32m[INFO]${esc}[0m setup plugin alembic`,
      ].join('\n'))
      await latcher.start()
      const failedDeadline = Date.now() + 10000
      while (latcher.snapshot().state !== 'failed' && Date.now() < failedDeadline) await delay(50)
      const failedSnap = latcher.snapshot()
      assert.equal(failedSnap.state, 'failed', 'a process that exits immediately fails')
      const failedText = String(failedSnap.lastError)
      assert.match(
        failedText,
        /^ComfyUI exited \d+ times \(last code 1\): AssertionError: Torch not compiled with CUDA enabled; see /,
        failedText,
      )
      assert.equal(failedText.includes(supervisorLog), true)
      assert.equal(failedText.includes('[32m'), false, failedText)
      assert.equal(failedText.includes('alembic'), false, failedText)
      assert.equal(failedText.includes('xxx'), false, failedText)
      const server = spawn(process.execPath, [
        '-e',
        `require('node:http').createServer((req,res)=>{res.writeHead(200,{'content-type':'application/json'});res.end('{"ok":true}')}).listen(${LATCH_PORT},'127.0.0.1')`,
      ], { stdio: 'ignore' })
      try {
        const clearDeadline = Date.now() + 10000
        while (latcher.snapshot().state === 'failed' && Date.now() < clearDeadline) await delay(50)
        const cleared = latcher.snapshot()
        assert.equal(cleared.state, 'external', 'a healthy upstream clears the failed latch')
        assert.equal(cleared.lastError, null)
      } finally {
        server.kill('SIGKILL')
      }
    } finally {
      await latcher.stop().catch(() => {})
    }
  }

  // Only a spawned child is the plugin's to stop on unload. An adopted pid is
  // somebody else's process, and the snapshot has to say so for every state.
  assert.equal(stopsOnUnload({ state: 'running', attached: true }), false, 'adopted')
  assert.equal(stopsOnUnload({ state: 'running', attached: false }), true, 'spawned child')
  assert.equal(stopsOnUnload({ state: 'starting', attached: false }), true, 'child still booting')
  assert.equal(stopsOnUnload({ state: 'external', attached: false }), false, 'unmanaged upstream')
  assert.equal(stopsOnUnload({ state: 'stopped', attached: false }), false, 'already stopped')
  assert.equal(stopsOnUnload({ state: 'failed', attached: false }), false, 'failed to start')
  assert.equal(stopsOnUnload(undefined), false, 'no supervisor at all')

  // ── Panel-managed start/stop against a throwaway "ComfyUI" ─────────────────

  const panelRoot = mkdtempSync(join(tmpdir(), 'dsh-comfyui-panel-'))
  writeFileSync(join(panelRoot, 'main.py'), `
from http.server import BaseHTTPRequestHandler, HTTPServer
class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.end_headers()
        self.wfile.write(b'{"system": {"comfyui_version": "fake"}}')
    def log_message(self, *args):
        pass
HTTPServer(('127.0.0.1', ${PANEL_SERVICE_PORT}), Handler).serve_forever()
`)

  const panelHost = createHost(createStorage())
  apply(panelHost, { upstream: `http://127.0.0.1:${PANEL_SERVICE_PORT}`, prefix: '/comfyui' })
  const servicePath = '/api/comfyui/service'
  const serviceStatus = async () => (await panelHost.fetches.get(servicePath).fetch(new Request(`http://127.0.0.1${servicePath}`))).json()
  const servicePost = async body => (await panelHost.fetches.get(servicePath).fetch(new Request(`http://127.0.0.1${servicePath}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }))).json()
  const waitForHealth = async expected => {
    const deadline = Date.now() + 15000
    while (Date.now() < deadline) {
      const status = await serviceStatus()
      const settled = expected
        ? status.health === true && status.state === 'running'
        : status.health === false && (status.state === 'stopped' || status.state === 'failed')
      if (settled) return status
      await delay(250)
    }
    throw new Error(`service did not become ${expected ? 'running' : 'stopped'}`)
  }

  try {
    const initialPanel = await serviceStatus()
    assert.equal(initialPanel.health, false)
    const started = await servicePost({ action: 'start', settings: { cwd: panelRoot, autoStart: false } })
    assert.equal(started.ok, true)
    assert.equal(started.state, 'starting')
    const running = await waitForHealth(true)
    assert.equal(running.state, 'running')
    assert.equal(running.owned, true)
    assert.ok(Number.isInteger(running.pid))

    const stopped = await servicePost({ action: 'stop' })
    assert.equal(stopped.ok, true)
    const down = await waitForHealth(false)
    assert.equal(down.state, 'stopped')

    // The panel can start it again after a stop.
    const restarted = await servicePost({ action: 'start' })
    assert.equal(restarted.ok, true)
    const runningAgain = await waitForHealth(true)
    assert.notEqual(runningAgain.pid, running.pid)
    const updated = await servicePost({ action: 'save', settings: { cwd: panelRoot, cpuMode: true } })
    assert.equal(updated.restartRequired, true)
    assert.equal(updated.pid, runningAgain.pid)
    assert.equal((await servicePost({ action: 'restart' })).ok, true)
    const applied = await waitForHealth(true)
    assert.notEqual(applied.pid, runningAgain.pid)
    assert.equal(applied.restartRequired, false)
    await servicePost({ action: 'stop' })
    await waitForHealth(false)
  } finally {
    await servicePost({ action: 'stop' }).catch(() => {})
    panelHost.dispose()
  }

  assert.throws(
    () => apply(createHost(createStorage()), { upstream: 'http://127.0.0.1:8188', supervise: { enabled: true } }),
    /supervise\.cwd is required/,
  )
  assert.throws(
    () => apply(createHost(createStorage()), {
      upstream: 'http://127.0.0.1:8188',
      supervise: { enabled: true, cwd: '/tmp/ComfyUI', maxRestarts: '5s' },
    }),
    /supervise\.maxRestarts must be a finite number/,
  )
  assert.equal(finiteSetting(null, 5, 0, 50, 'maxRestarts'), 5, 'an empty YAML value keeps the default')
  assert.throws(() => finiteSetting(Number.NaN, 5, 0, 50, 'maxRestarts'), /finite number/)
}
