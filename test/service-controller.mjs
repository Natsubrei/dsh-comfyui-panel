/**
 * The service controller's ownership rules: a healthy upstream is adopted when
 * it serves the configured checkout, and reported as external when it does not.
 * The process probes are injected, so no ComfyUI is involved.
 */
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mock } from 'node:test'
import { resolveDeleteRoots } from '../server/file-delete.js'
import { createServiceController } from '../server/service.js'
import { createSupervisor } from '../server/supervisor.js'

/** A supervisor stand-in that records what the controller asked it to do. */
function fakeSupervisor() {
  const calls = { attach: [], start: 0, stop: 0, cancel: 0 }
  const state = { enabled: true, state: 'stopped', pid: null, restarts: 0, lastExit: null, lastError: null }
  return {
    calls,
    snapshot: () => ({ ...state }),
    attach(pid) {
      calls.attach.push(pid)
      state.state = 'running'
      state.pid = pid
      state.attached = true
    },
    async start() { calls.start += 1; state.state = 'starting' },
    ready() { state.state = 'running'; state.pid = 4242 },
    cancel() { calls.cancel += 1 },
    fail() { state.state = 'failed'; state.pid = null; state.restarts = 5 },
    async stop() { calls.stop += 1; state.state = 'stopped'; state.pid = null; state.attached = false },
  }
}

/** A checkout directory a supervisor plan accepts. */
const cwd = mkdtempSync(join(tmpdir(), 'dsh-comfyui-controller-'))
writeFileSync(join(cwd, 'main.py'), '')

/**
 * One controller whose probe answers can be changed between calls.
 * @param {{ healthy?: boolean, pid?: number | null, serves?: boolean }} [initial] - the first answers.
 */
function makeController(initial = {}) {
  const answers = { healthy: true, pid: 4242, serves: true, ...initial }
  const supervisor = fakeSupervisor()
  const controller = createServiceController({
    upstream: 'http://127.0.0.1:8188',
    config: { enabled: false },
    probe: async () => answers.healthy,
    logger: { info() {}, warn() {} },
    findListener: () => answers.pid,
    serves: () => answers.serves,
    makeSupervisor: () => supervisor,
  })
  controller.restore({ cwd, autoStart: false })
  return { controller, supervisor, answers }
}

// A listener from another checkout is external: it is reported, never stopped.
{
  const { controller } = makeController({ serves: false })
  const adopted = await controller.adopt(true)
  assert.equal(adopted.state, 'external')
  assert.equal(adopted.pid, 4242)
  assert.equal(adopted.owned, false)
  await assert.rejects(controller.stop(), /started outside the plugin/)
  await assert.rejects(controller.restart(), /started outside the plugin/)
}

// A listener that serves the configured checkout is attached, and the next
// adopt call does not attach it twice.
{
  const { controller, supervisor } = makeController()
  const adopted = await controller.adopt(true)
  assert.equal(supervisor.calls.attach.length, 1)
  assert.equal(adopted.state, 'running')
  assert.equal(adopted.pid, 4242)
  assert.equal(adopted.owned, true)
  await controller.adopt(true)
  assert.equal(supervisor.calls.attach.length, 1, 'a managed server is not adopted again')
}

// A server that starts after the plugin is picked up by a later healthy call.
{
  const { controller, supervisor, answers } = makeController({ healthy: false })
  assert.equal((await controller.adopt()).state, 'stopped')
  assert.equal(supervisor.calls.attach.length, 0)
  answers.healthy = true
  assert.equal((await controller.adopt()).state, 'running')
  assert.equal(supervisor.calls.attach.length, 1)
}

{
  const { controller, supervisor } = makeController()
  const started = await controller.start()
  assert.equal(started.state, 'running')
  assert.equal(started.owned, true)
  assert.deepEqual(supervisor.calls.attach, [4242])
  assert.equal(supervisor.calls.start, 0, 'an already-listening checkout is not launched')
}

{
  const { controller, supervisor } = makeController({ serves: false })
  const started = await controller.start()
  assert.equal(started.state, 'external')
  assert.equal(started.owned, false)
  assert.equal(supervisor.calls.start, 0, 'a foreign listener is not launched over')
}

{
  const { controller, supervisor } = makeController({ healthy: false })
  await controller.start()
  assert.equal(supervisor.calls.start, 1, 'a quiet port is launched')
}

{
  const { controller, supervisor } = makeController({ pid: null })
  const started = await controller.start()
  assert.equal(started.state, 'external')
  assert.equal(started.owned, false)
  assert.equal(started.pid, null)
  assert.equal(supervisor.calls.start, 0, 'an unnamed listener is not launched over')
  await assert.rejects(controller.stop(), /started outside the plugin/)
}

// A start that latched `failed` must not keep the panel on a failure card once
// the upstream answers: status() reports it external, still healthy.
{
  const { controller, supervisor, answers } = makeController({ healthy: false })
  await controller.start()
  answers.healthy = true
  supervisor.snapshot = () => ({
    enabled: true, state: 'failed', pid: null, restarts: 5,
    lastExit: { code: 1, signal: null, at: 1 }, lastError: 'ComfyUI exited 5 times',
  })
  const status = await controller.status()
  assert.equal(status.health, true, 'the recovered probe is still reported')
  assert.equal(status.state, 'external', 'the latched failure does not mask a healthy server')
  assert.equal(status.lastError, null)
  assert.equal(status.restarts, 0)
}

// A failed adoption is replaced, not repeated: once the checkout matches, the
// external pid must not survive beside the managed process.
{
  const { controller, answers } = makeController({ serves: false })
  assert.equal((await controller.adopt(true)).state, 'external')
  answers.serves = true
  assert.equal((await controller.adopt(true)).state, 'running')
  assert.equal(controller.snapshot().state, 'running')
  assert.equal(controller.snapshot().owned, true)
}

// Start followed by Stop leaves a stopped supervisor behind; a healthy ComfyUI
// the user starts by hand afterwards must still be adoptable.
{
  const { controller, supervisor } = makeController()
  assert.equal((await controller.start()).owned, true)
  assert.equal(supervisor.calls.attach.length, 1)
  await controller.stop()
  assert.equal(supervisor.snapshot().state, 'stopped')
  assert.equal(controller.snapshot().owned, false)
  const adopted = await controller.adopt(true)
  assert.equal(adopted.state, 'running')
  assert.equal(adopted.pid, 4242)
  assert.equal(adopted.owned, true)
  assert.equal(supervisor.calls.cancel, 1, 'the stopped supervisor is discarded')
  assert.equal(supervisor.calls.attach.length, 2, 'the manual server is attached again')
}

// The same applies after the restart budget latches `failed` with no live pid.
{
  const { controller, supervisor, answers } = makeController({ healthy: false })
  await controller.start()
  supervisor.fail()
  assert.equal(controller.snapshot().owned, false)
  answers.healthy = true
  const adopted = await controller.adopt(true)
  assert.equal(adopted.state, 'running')
  assert.equal(adopted.owned, true)
  assert.equal(supervisor.calls.cancel, 1, 'the failed supervisor is discarded')
  assert.equal(supervisor.calls.attach.length, 1)
}

// A platform that cannot name the listener still reports the server external.
// Windows has no ss, lsof, or /proc, so this is every external server there.
{
  const { controller, supervisor, answers } = makeController({ pid: null })
  const adopted = await controller.adopt(true)
  assert.equal(adopted.state, 'external')
  assert.equal(adopted.pid, null)
  assert.equal(adopted.owned, false)
  assert.equal(supervisor.calls.attach.length, 0)
  await assert.rejects(controller.stop(), /started outside the plugin/)
  await assert.rejects(controller.restart(), /started outside the plugin/)
  // It goes away: the reported state returns to stopped instead of staying external.
  answers.healthy = false
  const gone = await controller.status()
  assert.equal(gone.state, 'stopped')
  assert.equal(gone.health, false)
}

// A portable build is unzipped into one folder holding `ComfyUI/`: saving that
// folder stores the checkout inside it, so the next start finds the files.
{
  const bundle = mkdtempSync(join(tmpdir(), 'dsh-comfyui-bundle-'))
  mkdirSync(join(bundle, 'ComfyUI'), { recursive: true })
  writeFileSync(join(bundle, 'ComfyUI', 'main.py'), '')
  const { controller } = makeController()
  controller.save({ cwd: bundle, autoStart: false })
  assert.equal(controller.settings.cwd, join(bundle, 'ComfyUI'))
  assert.throws(() => controller.save({ cwd: join(bundle, 'ComfyUI', 'models'), autoStart: false }), /does not contain main\.py/)
  rmSync(bundle, { recursive: true, force: true })
}

// Connection-only mode never looks for a local listener or restores auto-start,
// even with a matching checkout and a profile launch command.
for (const enabled of [true, false]) {
  const controller = createServiceController({
    upstream: 'https://gpu.example:8443', config: { enabled, cwd },
    probe: async () => true, logger: {},
    findListener: () => assert.fail('remote adoption queried the local listener'),
    makeSupervisor: () => assert.fail('remote connection attempted to supervise'),
  })
  controller.restore({ cwd, autoStart: true })
  const state = await controller.adopt(true)
  assert.equal(state.remote, true)
  assert.equal(state.settings, null)
  assert.equal(state.detected, null)
  assert.equal(state.state, 'external')
  assert.equal(state.owned, false)
  assert.equal(state.restartRequired, false)
  assert.equal((await controller.adopt(false)).state, 'stopped')
  assert.throws(() => controller.save({ cwd }), /connection-only/)
  for (const op of ['start', 'stop', 'restart']) await assert.rejects(controller[op](), /connection-only/)
  await controller.shutdown()
}

// A profile command and environment survive both an attempted edit and restart.
{
  const plans = []
  const controller = createServiceController({
    upstream: 'http://localhost:8188', config: { enabled: true, cwd, command: 'custom', env: { DEVICE: 'cpu' } },
    probe: async () => false, logger: {},
    makeSupervisor: ({ config }) => { plans.push(config); return fakeSupervisor() },
  })
  controller.restore({ cwd: join(cwd, 'other') })
  await controller.start()
  assert.throws(() => controller.prepare({ cwd }), /profile/)
  assert.throws(() => controller.save({ cwd }), /profile/)
  assert.throws(() => controller.commitSettings({ cwd }), /profile/)
  const restarted = await controller.restart()
  assert.equal(restarted.configured, true)
  assert.equal(restarted.restartRequired, false)
  assert.equal(plans.length, 2)
  assert.equal(plans[1].command, 'custom')
  assert.deepEqual(plans[1].env, { DEVICE: 'cpu' })
  await controller.shutdown()
}

{
  const { controller, answers } = makeController({ healthy: false })
  controller.restore({ cwd: join(cwd, 'moved'), autoStart: true })
  await assert.rejects(controller.start(), /does not contain main\.py/)
  const failed = controller.snapshot()
  assert.match(failed.controllerError, /does not contain main\.py/)
  const clean = controller.prepare({ cwd, autoStart: false, inputDir: '', ignored: true })
  assert.deepEqual(clean, { cwd, autoStart: false })
  assert.deepEqual(controller.snapshot(), failed, 'preparation cannot change settings before the write succeeds')
  assert.equal(controller.commitSettings(clean).controllerError, null)
  answers.healthy = true
  assert.equal((await controller.adopt()).attached, true)
  assert.equal(controller.save({ cwd, autoStart: true }).restartRequired, false)
  const other = join(cwd, 'other')
  mkdirSync(other)
  writeFileSync(join(other, 'main.py'), '')
  for (const change of [{ cwd: other }, { cpuMode: true }, { inputDir: cwd }, { outputDir: cwd }]) {
    assert.equal(controller.save({ cwd, ...change }).restartRequired, true)
    assert.equal(controller.save({ cwd }).restartRequired, false)
  }
  assert.equal(controller.save({ cwd, cpuMode: true }).restartRequired, true)
  assert.equal((await controller.stop()).restartRequired, false)
  answers.healthy = false
  assert.equal((await controller.start()).restartRequired, false)
  await controller.shutdown()
}

// One bad optional directory in a stored record drops only that field, never
// the other valid directory or the rest of the settings.
{
  const inputDir = join(cwd, 'restore-input')
  const outputDir = join(cwd, 'restore-output')
  {
    const { controller } = makeController()
    for (const badInput of ['not-absolute', 123]) {
      controller.restore({ cwd, autoStart: true, inputDir: badInput, outputDir })
      assert.deepEqual(controller.settings, { cwd, autoStart: true, outputDir })
    }
  }
  {
    const { controller } = makeController()
    for (const badOutput of ['relative/output', 123]) {
      controller.restore({ cwd, autoStart: false, inputDir, outputDir: badOutput })
      assert.deepEqual(controller.settings, { cwd, autoStart: false, inputDir })
    }
  }
  {
    const { controller } = makeController()
    controller.restore({ cwd, autoStart: true, inputDir, outputDir })
    assert.deepEqual(controller.settings, { cwd, autoStart: true, inputDir, outputDir })
    const before = controller.settings
    for (const badCwd of ['not-absolute-cwd', 123, '']) {
      assert.doesNotThrow(() => controller.restore({ cwd: badCwd, autoStart: false, inputDir, outputDir }))
      assert.equal(controller.settings, before, 'an invalid cwd keeps the current settings')
    }
    assert.doesNotThrow(() => controller.restore(null))
    assert.equal(controller.settings, before)
  }
}

// Saving a directory changes the next launch, not the server showing the files.
{
  const { controller, supervisor, answers } = makeController()
  const outputDir = join(cwd, 'next-output')
  for (const dir of [join(cwd, 'input'), join(cwd, 'output'), outputDir]) mkdirSync(dir)
  const roots = () => resolveDeleteRoots({ upstream: 'http://127.0.0.1:8188', serviceFacts: controller.snapshot(false) })
  await controller.adopt(true)
  assert.equal(roots().allowed, false, 'adoption cannot verify the original directory flags')
  await controller.stop()
  answers.healthy = false
  await controller.start()
  assert.equal(roots().allowed, false)
  supervisor.ready()
  assert.equal(roots().outputDir, join(cwd, 'output'))
  assert.equal(controller.save({ cwd, outputDir }).restartRequired, true)
  assert.equal(roots().allowed, false, 'do not delete a namesake in the pending directory')
  await controller.restart()
  supervisor.ready()
  assert.equal(roots().outputDir, outputDir)
  await controller.stop()
  assert.equal(roots().allowed, false)
}

// No supervisor may be created once a pending startup or adoption was cancelled.
for (const operation of ['start', 'adopt']) {
  /** @type {(healthy: boolean) => void} */
  let finish
  const controller = createServiceController({
    upstream: 'http://localhost:8188', config: { enabled: true, cwd }, logger: {},
    probe: () => new Promise(resolve => { finish = resolve }),
    findListener: () => assert.fail('late adoption'), makeSupervisor: () => assert.fail('late supervisor'),
  })
  const pending = controller[operation]()
  await controller.shutdown()
  finish(operation === 'adopt')
  await pending
}

// Discovery commands are asynchronous, and status polling can reuse the last
// external-listener decision without repeating the process lookup or log.
{
  let lookups = 0
  let logs = 0
  const controller = createServiceController({
    upstream: 'http://127.0.0.1:8188', config: { enabled: false }, probe: async () => true,
    logger: { info() { logs += 1 }, warn() {} },
    findListener: async () => {
      await new Promise(resolve => setImmediate(resolve))
      lookups += 1
      return 5151
    },
    serves: async () => false,
    makeSupervisor: () => assert.fail('an external listener must not create a supervisor'),
  })
  controller.restore({ cwd, autoStart: false })
  const first = await controller.adopt(true, { cached: true })
  assert.equal(first.state, 'external')
  assert.equal(first.pid, 5151)
  await controller.adopt(true, { cached: true })
  assert.equal(lookups, 1, 'cached polling does not re-query the listener')
  assert.equal(logs, 1, 'an unchanged external server logs once')
  await controller.adopt(true)
  assert.equal(lookups, 2, 'an explicit adopt still rechecks')
  assert.equal(logs, 1)
  await controller.shutdown()
}

// Real supervisor logic, virtual time, and no real processes or network calls.
mock.timers.enable({ apis: ['Date', 'setInterval'] })
try {
  const tick = async ms => {
    mock.timers.tick(ms)
    await new Promise(resolve => setImmediate(resolve))
  }
  const make = () => {
    const calls = { probes: 0, spawns: 0, stops: 0 }
    const answers = { probe: async () => false }
    const controller = createServiceController({
      upstream: 'http://localhost:8188', logger: undefined,
      config: { enabled: true, cwd, logPath: join(cwd, 'fake.log'), startTimeoutMs: 500, probeIntervalMs: 1000 },
      probe: () => { calls.probes++; return answers.probe() },
      findListener: () => 4242, serves: () => true,
      makeSupervisor: options => createSupervisor({ ...options, spawnChild: () => {
        calls.spawns++
        const proc = Object.assign(new EventEmitter(), { pid: 4000 + calls.spawns, kill(signal) {
          calls.stops++
          proc.emit('exit', null, signal)
        } })
        return proc
      } }),
    })
    return { controller, calls, answers }
  }
  for (const operation of ['stop', 'shutdown']) {
    const { controller, calls } = make()
    await controller.start()
    await tick(1000)
    assert.equal(controller.snapshot().state, 'failed')
    assert.equal(controller.snapshot().pid, 4001)
    assert.equal(controller.snapshot().owned, true)
    await controller.start()
    assert.equal(calls.spawns, 1, 'a timed-out live child cannot be replaced by Start')
    assert.equal(controller.snapshot(true).state, 'running')
    assert.equal(controller.snapshot(true).owned, true)
    await controller[operation]()
    assert.equal(calls.stops, 1)
    assert.equal(controller.snapshot().pid, null)
  }
  {
    const { controller, calls } = make()
    await controller.start()
    await tick(1000)
    assert.equal((await controller.restart()).pid, 4002)
    assert.equal(calls.stops, 1, 'restart stops the timed-out child before replacing it')
    await controller.shutdown()
    assert.equal(calls.stops, 2)
  }
  {
    const { controller, calls, answers } = make()
    /** @type {(healthy: boolean) => void} */
    let finish
    answers.probe = async () => calls.probes === 2 ? new Promise(resolve => { finish = resolve }) : false
    const start = controller.start()
    await tick(0)
    assert.equal(calls.probes, 2, 'the supervisor is still checking the port')
    await controller.restart()
    finish(false)
    await start
    assert.equal(calls.spawns, 1, 'a superseded startup cannot race the new supervisor')
    await controller.shutdown()
  }
  {
    const { controller, calls } = make()
    await controller.adopt(true)
    await controller.shutdown()
    await tick(4000)
    assert.deepEqual(calls, { probes: 0, spawns: 0, stops: 0 }, 'unloading an adopted PID cancels monitoring')
  }
  for (const phase of ['boot', 'monitor']) {
    const { controller, calls, answers } = make()
    await controller.start()
    if (phase === 'monitor') {
      answers.probe = async () => true
      await tick(1000)
    }
    /** @type {(healthy: boolean) => void} */
    let finish
    answers.probe = () => new Promise(resolve => { finish = resolve })
    await tick(1000)
    await controller.shutdown()
    const probes = calls.probes
    finish(true)
    await tick(0)
    await tick(5000)
    assert.equal(controller.snapshot().state, 'stopped')
    assert.equal(calls.probes, probes, 'a late health result cannot re-arm monitoring')
  }
  {
    let lookups = 0
    let logs = 0
    const controller = createServiceController({
      upstream: 'http://127.0.0.1:8188', config: { enabled: false }, probe: async () => true,
      logger: { info() { logs += 1 }, warn() {} },
      findListener: async () => { lookups += 1; return 6161 },
      serves: async () => false,
    })
    controller.restore({ cwd, autoStart: false })
    try {
      await controller.adopt(true, { cached: true })
      await controller.adopt(true, { cached: true })
      assert.equal(lookups, 1)
      await tick(29_999)
      await controller.adopt(true, { cached: true })
      assert.equal(lookups, 1, 'the cached decision is valid for 30 seconds')
      await tick(1)
      await controller.adopt(true, { cached: true })
      assert.equal(lookups, 2, 'the cached decision expires after 30 seconds')
      assert.equal(logs, 1, 'an unchanged external server does not repeat its log')
    } finally {
      await controller.shutdown()
    }
  }
} finally {
  mock.timers.reset()
}

rmSync(cwd, { recursive: true, force: true })
console.log('service controller test passed')
