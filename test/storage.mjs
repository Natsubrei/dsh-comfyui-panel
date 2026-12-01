/**
 * The workflow store's open bound, buffered-put isolation, and run-owner writes.
 * Neighbours are a fake domain facility. The desk startup sequence is the
 * store's own read-then-save, not the desk module.
 */
import assert from 'node:assert/strict'
import { OPEN_BOUND_MS, RunOwnerNotDurable, WORKFLOW_DOMAIN, createWorkflowStore } from '../storage.js'

const wait = ms => new Promise(resolve => { setTimeout(resolve, ms) })

async function until(predicate, timeout = 2000) {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > timeout) throw new Error('timed out waiting for the store')
    await wait(10)
  }
}

function session(sessionId, updatedAt = 1) {
  return {
    sessionId,
    revision: 1,
    updatedAt,
    workflow: { nodes: [] },
    prompt: null,
    semantic: null,
  }
}

function namedWorkflow(name, updatedAt = 1) {
  return {
    name,
    workflow: { nodes: [] },
    revision: 1,
    nodes: 0,
    links: 0,
    sourceSessionId: 's',
    createdAt: updatedAt,
    updatedAt,
  }
}

/**
 * @param {{
 *   sessions?: Map<string, any>,
 *   workflows?: Map<string, any>,
 *   settings?: Map<string, any>,
 *   desk?: Map<string, any>,
 *   run_owners?: Map<string, any>,
 *   delayOpenMs?: number,
 *   blockOpen?: Promise<void>,
 *   onPut?: (name: string, key: string, value: any) => Promise<void> | void,
 * }} [hooks]
 */
function createFacility(hooks = {}) {
  const tables = {
    sessions: hooks.sessions ?? new Map(),
    workflows: hooks.workflows ?? new Map(),
    settings: hooks.settings ?? new Map(),
    desk: hooks.desk ?? new Map(),
    run_owners: hooks.run_owners ?? new Map(),
  }
  /** @type {[string, string][]} */
  const puts = []
  let closes = 0
  return {
    tables,
    puts,
    get closes() { return closes },
    async open() {
      if (hooks.delayOpenMs) await wait(hooks.delayOpenMs)
      if (hooks.blockOpen) await hooks.blockOpen
      return {
        table(name) {
          const records = tables[name]
          if (records === undefined) throw new Error(`undeclared table ${name}`)
          return {
            get: key => records.get(key),
            entries: () => records.entries(),
            get size() { return records.size },
            async put(key, value) {
              puts.push([name, key])
              if (hooks.onPut) await hooks.onPut(name, key, value)
              records.set(key, value)
            },
            async delete(key) { return records.delete(key) },
          }
        },
        async close() { closes += 1 },
      }
    },
  }
}

function mounted(facility) {
  return { get(name) { return name === 'storageDomain' ? facility : undefined } }
}

function lateContext() {
  /** @type {((scoped: { storageDomain: ReturnType<typeof createFacility> }) => void) | null} */
  let mount = null
  return {
    ctx: {
      get() { return undefined },
      inject(_names, callback) { mount = callback },
    },
    mount(facility) {
      if (mount === null) throw new Error('inject was not called')
      mount({ storageDomain: facility })
    },
  }
}

function warningsOf() {
  /** @type {string[]} */
  const warnings = []
  return { warnings, logger: { warn(message) { warnings.push(String(message)) } } }
}

WORKFLOW_DOMAIN.tables.run_owners.valueSchema.parse({ sessionId: 's' })
WORKFLOW_DOMAIN.tables.run_owners.valueSchema.parse({ sessionId: 's', status: 'cancelled' })
assert.throws(
  () => WORKFLOW_DOMAIN.tables.run_owners.valueSchema.parse({ sessionId: 's', status: 'done' }),
  /cancelled/,
)

{
  // One bad buffered put must not close the domain or drop the other records.
  const { warnings, logger } = warningsOf()
  /** @type {any} */
  let restored = null
  const late = lateContext()
  const facility = createFacility({
    async onPut(name, key) {
      if (name === 'sessions' && key === 'bad') throw new Error('bad record')
    },
  })
  const store = createWorkflowStore(late.ctx, logger, records => { restored = records })
  await store.save(session('good'))
  await store.save(session('bad'))
  await store.saveWorkflow(namedWorkflow('kept'))
  late.mount(facility)
  await until(() => restored !== null)
  assert.equal(store.backend, 'storage')
  assert.equal(store.reason, null)
  assert.equal(facility.closes, 0, 'a failed buffered put must not close the domain')
  assert.ok(facility.tables.sessions.has('good'))
  assert.equal(facility.tables.sessions.has('bad'), false)
  assert.ok(facility.tables.workflows.has('kept'))
  assert.ok(restored.sessions.some(record => record.sessionId === 'bad'), 'the failed record stays visible to restore')
  assert.ok(restored.sessions.some(record => record.sessionId === 'good'))
  assert.ok(warnings.some(line => line.includes('bad record')))
  assert.equal(warnings.some(line => line.includes('persistence is off')), false)
  await store.save(session('later'))
  assert.ok(facility.tables.sessions.has('later'))
  await store.close()
  assert.equal(facility.closes, 1)
}

{
  const late = lateContext()
  const { logger } = warningsOf()
  let fail = true
  const facility = createFacility({ onPut(name) {
    if (name === 'desk' && fail) throw new Error('desk write failed')
  } })
  const store = createWorkflowStore(late.ctx, logger, () => {})
  await store.saveDeskSession('buffered-desk')
  late.mount(facility)
  assert.equal(await store.deskSession(), 'buffered-desk')
  assert.equal(store.backend, 'storage')
  fail = false
  await store.saveDeskSession('replacement-desk')
  assert.equal(await store.deskSession(), 'replacement-desk', 'a durable New replaces the failed memory overlay')
  await store.close()
}

{
  // A responsive open is what startup reads, so the stored desk id is not replaced.
  const desk = new Map([['session', { sessionId: 'desk-old' }]])
  const facility = createFacility({ desk, delayOpenMs: 30 })
  const store = createWorkflowStore(mounted(facility), warningsOf().logger, () => {})
  const started = Date.now()
  assert.equal(await store.deskSession(), 'desk-old')
  assert.ok(Date.now() - started < OPEN_BOUND_MS)
  assert.equal(facility.tables.desk.get('session').sessionId, 'desk-old')
  assert.equal(facility.puts.filter(([table]) => table === 'desk').length, 0)
  await store.close()
}

{
  // Past the bound the desk proceeds from memory. A later open then stores the id
  // this process adopted; it does not sit on facility.open forever.
  /** @type {(value?: unknown) => void} */
  let releaseOpen = () => {}
  const blockOpen = new Promise(resolve => { releaseOpen = resolve })
  const desk = new Map([['session', { sessionId: 'desk-old' }]])
  const facility = createFacility({ desk, blockOpen })
  const store = createWorkflowStore(mounted(facility), warningsOf().logger, () => {})
  const started = Date.now()
  const id = await Promise.race([
    store.deskSession(),
    wait(OPEN_BOUND_MS + 800).then(() => 'hung'),
  ])
  const elapsed = Date.now() - started
  assert.equal(id, null)
  assert.ok(elapsed >= OPEN_BOUND_MS - 20, `returned before the bound (${elapsed}ms)`)
  assert.ok(elapsed < OPEN_BOUND_MS + 800, `waited past the bound (${elapsed}ms)`)
  assert.equal(store.backend, 'memory')
  const again = Date.now()
  assert.equal(await store.deskSession(), null)
  assert.ok(Date.now() - again < 100, 'a second read must not wait another bound')
  await store.saveDeskSession('desk-new')
  const closing = Promise.race([
    store.close().then(() => 'closed'),
    wait(500).then(() => 'hung'),
  ])
  assert.equal(await closing, 'closed')
  releaseOpen()
  await wait(30)
  assert.equal(store.backend, 'memory')
  assert.equal(facility.tables.desk.get('session').sessionId, 'desk-old', 'close during a hung open does not publish the fallback id')
}

{
  // The fallback id is what gets stored once open catches up, because this process already chose it.
  /** @type {(value?: unknown) => void} */
  let releaseOpen = () => {}
  const blockOpen = new Promise(resolve => { releaseOpen = resolve })
  const desk = new Map([['session', { sessionId: 'desk-old' }]])
  const facility = createFacility({ desk, blockOpen })
  const store = createWorkflowStore(mounted(facility), warningsOf().logger, () => {})
  assert.equal(await store.deskSession(), null)
  await store.saveDeskSession('desk-new')
  releaseOpen()
  await until(() => store.backend === 'storage')
  assert.equal(facility.tables.desk.get('session').sessionId, 'desk-new')
  assert.equal(await store.deskSession(), 'desk-new')
  await store.close()
}

{
  // A desk chosen before storage mounts is flushed, which is the late-mount path.
  const { logger } = warningsOf()
  const late = lateContext()
  const facility = createFacility()
  const store = createWorkflowStore(late.ctx, logger, () => {})
  await store.saveDeskSession('memory-desk')
  assert.equal(await store.deskSession(), 'memory-desk')
  late.mount(facility)
  await until(() => store.backend === 'storage')
  assert.equal(facility.tables.desk.get('session').sessionId, 'memory-desk')
  await store.close()
}

{
  // Writes that arrive while a flush put is awaiting are still drained.
  /** @type {(value?: unknown) => void} */
  let releasePut = () => {}
  const blocked = new Promise(resolve => { releasePut = resolve })
  let held = false
  const late = lateContext()
  const facility = createFacility({
    async onPut(name, key) {
      if (name === 'sessions' && key === 'a' && !held) {
        held = true
        await blocked
      }
    },
  })
  const store = createWorkflowStore(late.ctx, warningsOf().logger, () => {})
  await store.save(session('a'))
  await store.save(session('b'))
  late.mount(facility)
  await wait(OPEN_BOUND_MS + 40)
  const started = Date.now()
  await store.save(session('c', 3))
  assert.ok(Date.now() - started < 200, 'a write after the bound must not wait for the blocked put')
  releasePut()
  await until(() => store.backend === 'storage')
  assert.ok(facility.tables.sessions.has('a'))
  assert.ok(facility.tables.sessions.has('b'))
  assert.ok(facility.tables.sessions.has('c'))
  await store.close()
}

{
  // unknown-state quarantines the domain. Ordinary records stay in memory.
  const { warnings, logger } = warningsOf()
  let restored = false
  const late = lateContext()
  const facility = createFacility({
    async onPut() {
      throw Object.assign(new Error('medium lost'), { code: 'unknown-state' })
    },
  })
  const store = createWorkflowStore(late.ctx, logger, () => { restored = true })
  await store.saveWorkflow(namedWorkflow('held'))
  late.mount(facility)
  await until(() => warnings.some(line => line.includes('persistence is off')))
  assert.equal(restored, false)
  assert.equal(store.backend, 'memory')
  assert.equal((await store.workflow('held')).name, 'held')
  assert.ok(facility.closes >= 1)
  await store.close()
}

{
  // Owner put failure reserves memory and rejects. The same owner retries; another session does not clobber.
  let fail = true
  const facility = createFacility({
    async onPut(name) {
      if (fail && name === 'run_owners') throw new Error('disk full')
    },
  })
  const store = createWorkflowStore(mounted(facility), warningsOf().logger, () => {})
  await until(() => store.backend === 'storage')
  await assert.rejects(
    store.saveRunOwner('s', 'p'),
    error => error instanceof RunOwnerNotDurable && error.promptId === 'p',
  )
  assert.equal(await store.runOwner('p'), 's')
  assert.equal(facility.tables.run_owners.has('p'), false)
  assert.equal(await store.saveRunOwner('other', 'p'), false)
  assert.equal(facility.tables.run_owners.has('p'), false)
  fail = false
  assert.equal(await store.saveRunOwner('s', 'p'), true)
  assert.deepEqual(facility.tables.run_owners.get('p'), { sessionId: 's' })
  const puts = facility.puts.filter(([table, key]) => table === 'run_owners' && key === 'p').length
  assert.equal(await store.saveRunOwner('s', 'p'), true)
  assert.equal(
    facility.puts.filter(([table, key]) => table === 'run_owners' && key === 'p').length,
    puts,
    'a durable owner is not rewritten',
  )
  assert.equal(await store.saveRunOwner('t', 'p'), false)
  assert.equal(facility.tables.run_owners.get('p').sessionId, 's')
  await store.close()
}

{
  // A pre-existing durable owner wins over a memory reservation from before open.
  const runOwners = new Map([['p', { sessionId: 'durable' }]])
  const late = lateContext()
  const facility = createFacility({ run_owners: runOwners })
  const store = createWorkflowStore(late.ctx, warningsOf().logger, () => {})
  assert.equal(await store.saveRunOwner('memory', 'p'), true)
  late.mount(facility)
  await until(() => store.backend === 'storage')
  assert.equal(await store.runOwner('p'), 'durable')
  assert.deepEqual(facility.tables.run_owners.get('p'), { sessionId: 'durable' })
  assert.equal(await store.saveRunOwner('memory', 'p'), false)
  await store.close()
}

{
  // Cancellation sticks across a reopen. A failed put still reads as cancelled, and a later owner write keeps the mark.
  const facility = createFacility()
  const store = createWorkflowStore(mounted(facility), warningsOf().logger, () => {})
  await until(() => store.backend === 'storage')
  assert.equal(await store.saveRunCancellation('s', 'missing'), false)
  assert.equal(await store.saveRunOwner('s', 'p'), true)
  assert.equal(await store.runCancelled('p'), false)
  assert.equal(await store.saveRunCancellation('other', 'p'), false)
  assert.equal(await store.saveRunCancellation('s', 'p'), true)
  assert.equal(await store.runCancelled('p'), true)
  assert.deepEqual(facility.tables.run_owners.get('p'), { sessionId: 's', status: 'cancelled' })
  const puts = facility.puts.filter(([table, key]) => table === 'run_owners' && key === 'p').length
  assert.equal(await store.saveRunCancellation('s', 'p'), true)
  assert.equal(await store.saveRunOwner('s', 'p'), true)
  assert.equal(
    facility.puts.filter(([table, key]) => table === 'run_owners' && key === 'p').length,
    puts,
    'repeating a durable cancellation must not strip or rewrite it',
  )
  await store.close()

  const again = createWorkflowStore(mounted(facility), warningsOf().logger, () => {})
  await until(() => again.backend === 'storage')
  assert.equal(await again.runOwner('p'), 's')
  assert.equal(await again.runCancelled('p'), true)
  await again.close()
}

{
  let fail = false
  const facility = createFacility({
    async onPut(name, _key, value) {
      if (fail && name === 'run_owners' && value.status === 'cancelled') throw new Error('disk full')
    },
  })
  const store = createWorkflowStore(mounted(facility), warningsOf().logger, () => {})
  await until(() => store.backend === 'storage')
  assert.equal(await store.saveRunOwner('s', 'p'), true)
  fail = true
  await assert.rejects(
    store.saveRunCancellation('s', 'p'),
    error => error instanceof RunOwnerNotDurable && error.promptId === 'p',
  )
  assert.equal(await store.runCancelled('p'), true, 'the memory reservation counts while the durable put is failing')
  assert.equal(facility.tables.run_owners.get('p').status, undefined)
  fail = false
  assert.equal(await store.saveRunCancellation('s', 'p'), true)
  assert.equal(facility.tables.run_owners.get('p').status, 'cancelled')
  await store.close()
}

{
  // Memory mode reserves without throwing. There is no durable put to fail yet.
  const late = lateContext()
  const store = createWorkflowStore(late.ctx, warningsOf().logger, () => {})
  assert.equal(await store.saveRunOwner('s', 'p'), true)
  assert.equal(store.backend, 'memory')
  assert.equal(await store.runOwner('p'), 's')
  assert.equal(await store.saveRunOwner('other', 'p'), false)
  assert.equal(await store.runCancelled('p'), false)
  await store.close()
}
