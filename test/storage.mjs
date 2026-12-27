/**
 * The workflow store's open bound, buffered-put isolation, and run-owner writes.
 * Neighbours are a fake domain facility. The desk startup sequence is the
 * store's own read-then-save, not the desk module.
 */
import assert from 'node:assert/strict'
import { OPEN_BOUND_MS, RunOwnerNotDurable, WORKFLOW_DOMAIN, createWorkflowStore } from '../server/storage.js'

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
  /** @type {string[]} */
  const observed = []
  let closes = 0
  let runOwnerScans = 0
  return {
    tables,
    puts,
    observed,
    get closes() { return closes },
    get runOwnerScans() { return runOwnerScans },
    async open() {
      if (hooks.delayOpenMs) await wait(hooks.delayOpenMs)
      if (hooks.blockOpen) await hooks.blockOpen
      return {
        table(name) {
          observed.push(name)
          const records = tables[name]
          if (records === undefined) throw new Error(`undeclared table ${name}`)
          return {
            get: key => records.get(key),
            entries() {
              if (name === 'run_owners') runOwnerScans += 1
              return records.entries()
            },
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
const firstOrder = { at: 1000, number: -2.5, createdAt: 950, base: 900 }
const laterOrder = { at: 2000, number: null }
const parseOwner = WORKFLOW_DOMAIN.tables.run_owners.valueSchema.parse
assert.deepEqual(parseOwner({ sessionId: 's', order: firstOrder }), { sessionId: 's', order: firstOrder })
assert.deepEqual(parseOwner({ sessionId: 's', order: laterOrder }), { sessionId: 's', order: laterOrder })
assert.throws(() => parseOwner({ sessionId: 's', order: { number: 0 } }), /finite at/)
assert.throws(() => parseOwner({ sessionId: 's', order: { at: 1 } }), /finite number or null/)
assert.throws(() => parseOwner({ sessionId: 's', order: { ...firstOrder, number: NaN } }), /finite number or null/)
assert.throws(() => parseOwner({ sessionId: 's', order: { ...firstOrder, createdAt: null } }), /createdAt must be finite/)
assert.throws(() => parseOwner({ sessionId: 's', order: { ...firstOrder, base: Infinity } }), /base must be finite/)

// The service settings schema accepts optional input/output directories and
// rejects empty or non-string ones.
const parseServiceSettings = WORKFLOW_DOMAIN.tables.settings.valueSchema.parse
const baseSettings = { cwd: '/opt/ComfyUI', autoStart: false, updatedAt: 1 }
assert.deepEqual(parseServiceSettings(baseSettings), baseSettings)
assert.deepEqual(
  parseServiceSettings({ ...baseSettings, inputDir: '/data/in', outputDir: '/data/out' }),
  { ...baseSettings, inputDir: '/data/in', outputDir: '/data/out' },
)
assert.throws(() => parseServiceSettings({ ...baseSettings, inputDir: '' }), /inputDir/)
assert.throws(() => parseServiceSettings({ ...baseSettings, outputDir: '' }), /outputDir/)
assert.throws(() => parseServiceSettings({ ...baseSettings, inputDir: 42 }), /inputDir/)
assert.deepEqual(parseServiceSettings({ ...baseSettings, cpuMode: true }), { ...baseSettings, cpuMode: true })
assert.throws(() => parseServiceSettings({ ...baseSettings, cpuMode: 'yes' }), /cpuMode/)

// Domain v1 still declares the retired named-workflow table. Open must accept
// a historical row. Opening and writing the live tables does not read it.
// Only legacyWorkflows and legacyWorkflow read it, and they never write.
assert.equal(WORKFLOW_DOMAIN.version, 1)
assert.equal(WORKFLOW_DOMAIN.compatibleVersions, undefined)
const historicalWorkflow = namedWorkflow('kept')
assert.equal(WORKFLOW_DOMAIN.tables.workflows.valueSchema.parse(historicalWorkflow), historicalWorkflow)

{
  // Opening and writing the live tables must leave a historical named workflow unread and unchanged.
  const workflows = new Map([['kept', historicalWorkflow]])
  const facility = createFacility({ workflows })
  const store = createWorkflowStore(mounted(facility), warningsOf().logger, () => {})
  await until(() => store.backend === 'storage')
  await store.save(session('s'))
  await store.saveSettings({ cwd: '/opt/ComfyUI', autoStart: true, updatedAt: 2 })
  await store.saveDeskSession('s')
  assert.equal(facility.observed.includes('workflows'), false)
  assert.equal(facility.tables.workflows.get('kept'), historicalWorkflow)
  await store.close()
}

{
  // Explicit reads see historical rows and leave them untouched. Before the
  // domain opens there is nothing to list: slots are not buffered in memory.
  const older = namedWorkflow('older', 1)
  const newer = namedWorkflow('newer', 5)
  const tied = namedWorkflow('aaa', 5)
  const workflows = new Map([
    ['older', older],
    ['newer', newer],
    ['aaa', tied],
  ])
  const late = lateContext()
  const store = createWorkflowStore(late.ctx, warningsOf().logger, () => {})
  assert.deepEqual(await store.legacyWorkflows(), [])
  assert.equal(await store.legacyWorkflow('newer'), null)
  const facility = createFacility({ workflows })
  late.mount(facility)
  await until(() => store.backend === 'storage')
  assert.deepEqual((await store.legacyWorkflows()).map(record => record.name), ['aaa', 'newer', 'older'])
  assert.equal(await store.legacyWorkflow('newer'), newer)
  assert.equal(await store.legacyWorkflow('missing'), null)
  assert.equal(facility.puts.some(([table]) => table === 'workflows'), false)
  assert.equal(facility.tables.workflows.get('newer'), newer)
  await store.close()
}

{
  // The memory save buffer evicts the least recently updated session, not the
  // first inserted key: updating s1 and then adding s21 must keep s1.
  const late = lateContext()
  const store = createWorkflowStore(late.ctx, warningsOf().logger, () => {})
  for (let index = 1; index <= 20; index += 1) await store.save(session(`s${index}`, index))
  await store.save(session('s1', 100))
  await store.save(session('s21', 21))
  assert.equal(store.backend, 'memory')
  const facility = createFacility()
  late.mount(facility)
  await until(() => store.backend === 'storage')
  const saved = facility.tables.sessions
  assert.equal(saved.size, 20)
  assert.ok(saved.has('s1'), 'the just-updated session survives')
  assert.ok(saved.has('s21'), 'the just-saved session survives')
  assert.equal(saved.has('s2'), false, 'the least recently updated session is evicted')
  await store.close()
}

{
  // Durable save prunes the sessions table to MAX_RECORDS (20) by updatedAt,
  // independent of Map insertion order, keeping the just-saved newest record.
  const sessions = new Map()
  // Insert s1..s23 in a rotated order so insertion position disagrees with updatedAt.
  const insertionOrder = Array.from({ length: 23 }, (_, i) => (i * 7 + 6) % 23)
  for (const i of insertionOrder) {
    sessions.set(`s${i + 1}`, session(`s${i + 1}`, i + 1))
  }
  assert.deepEqual([...sessions.values()].slice(0, 3).map(r => r.updatedAt), [7, 14, 21], 'precondition: insertion order is rotated, not sorted by updatedAt')
  const facility = createFacility({ sessions })
  const store = createWorkflowStore(mounted(facility), warningsOf().logger, () => {})
  await until(() => store.backend === 'storage')

  // 23 pre-existing durable rows, one new save with the newest updatedAt -> 24 rows pruned to 20.
  await store.save(session('s24-fresh', 100))
  assert.equal(store.backend, 'storage')
  assert.equal(sessions.size, 20, 'durable table is pruned to MAX_RECORDS (20)')
  for (const id of ['s1', 's2', 's3', 's4']) {
    assert.equal(sessions.has(id), false, `${id} has one of the four oldest updatedAt values and is evicted`)
  }
  assert.ok(sessions.has('s24-fresh'), 'the just-written record survives')
  assert.ok(sessions.has('s5'), 'the oldest surviving updatedAt (5) stays')

  // Re-saving an existing key keeps its old Map insertion slot, so eviction must follow updatedAt, not insertion order.
  await store.save(session('s5', 200))
  assert.equal(sessions.size, 20, 'updating an existing durable row does not grow the table')
  await store.save(session('s25-fresh', 201))
  assert.equal(sessions.size, 20)
  assert.ok(sessions.has('s5'), 's5 was updated to updatedAt=200 and is not evicted despite its old insertion position')
  assert.ok(sessions.has('s25-fresh'), 'the newly saved record with newest updatedAt survives')
  assert.equal(sessions.has('s6'), false, 's6 now has the smallest updatedAt (6) and is evicted')
  await store.close()
}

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
  await store.saveSettings({ cwd: '/opt/ComfyUI', autoStart: false, updatedAt: 1 })
  late.mount(facility)
  await until(() => restored !== null)
  assert.equal(store.backend, 'storage')
  assert.equal(store.reason, null)
  assert.equal(facility.closes, 0, 'a failed buffered put must not close the domain')
  assert.ok(facility.tables.sessions.has('good'))
  assert.equal(facility.tables.sessions.has('bad'), false)
  assert.deepEqual(facility.tables.settings.get('service'), { cwd: '/opt/ComfyUI', autoStart: false, updatedAt: 1 })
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
  await store.saveDeskSession('held')
  late.mount(facility)
  await until(() => warnings.some(line => line.includes('persistence is off')))
  assert.equal(restored, false)
  assert.equal(store.backend, 'memory')
  assert.equal(await store.deskSession(), 'held')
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

{
  const runOwners = new Map([
    ['legacy', { sessionId: 's' }],
    ['foreign', { sessionId: 'other', order: laterOrder }],
  ])
  const facility = createFacility({ run_owners: runOwners })
  const store = createWorkflowStore(mounted(facility), warningsOf().logger, () => {})
  assert.equal(await store.saveRunOrder('s', 'missing', firstOrder), false)
  assert.equal(await store.saveRunOrder('s', 'foreign', firstOrder), false)
  assert.deepEqual(facility.puts, [])
  assert.deepEqual(await store.sessionRuns('s'), [])
  assert.equal(await store.runOwner('legacy'), 's')
  assert.equal(await store.saveRunOwner('s', 'p'), true)
  assert.equal(await store.saveRunOrder('s', 'p', firstOrder), true)
  const puts = facility.puts.length
  assert.equal(await store.saveRunOrder('s', 'p', laterOrder), true)
  assert.equal(facility.puts.length, puts, 'a repeated observation does not rewrite the first order')
  assert.deepEqual(await store.sessionRuns('s'), [{ promptId: 'p', order: firstOrder }])
  assert.equal(await store.saveRunCancellation('s', 'p'), true)
  await store.close()

  const again = createWorkflowStore(mounted(facility), warningsOf().logger, () => {})
  await until(() => again.backend === 'storage')
  const scans = facility.runOwnerScans
  assert.deepEqual(await again.sessionRuns('s'), [{ promptId: 'p', order: firstOrder }])
  assert.deepEqual(await again.sessionRuns('other'), [{ promptId: 'foreign', order: laterOrder }])
  assert.deepEqual(await again.sessionRuns('unrelated'), [])
  assert.equal(facility.runOwnerScans, scans, 'session reads do not scan the owner table')
  assert.equal(await again.runCancelled('p'), true)
  await again.close()
}

{
  let fail = true
  const facility = createFacility({ onPut(name, _key, value) {
    if (fail && name === 'run_owners' && value.order !== undefined) throw new Error('order write failed')
  } })
  const store = createWorkflowStore(mounted(facility), warningsOf().logger, () => {})
  assert.equal(await store.saveRunOwner('s', 'p'), true)
  await assert.rejects(store.saveRunOrder('s', 'p', firstOrder), error => (
    error instanceof RunOwnerNotDurable && error.promptId === 'p'
    && error.cause instanceof Error && error.cause.message === 'order write failed'
  ))
  assert.deepEqual(facility.tables.run_owners.get('p'), { sessionId: 's' })
  assert.deepEqual(await store.sessionRuns('s'), [{ promptId: 'p', order: firstOrder }])
  assert.deepEqual(await store.recentSessionRuns('s'), [{ promptId: 'p', order: firstOrder }])
  assert.equal(await store.saveRunOrder('other', 'p', laterOrder), false)
  fail = false
  assert.equal(await store.saveRunOrder('s', 'p', laterOrder), true)
  assert.deepEqual(facility.tables.run_owners.get('p'), { sessionId: 's', order: firstOrder })
  assert.deepEqual(await store.recentSessionRuns('s'), [{ promptId: 'p', order: firstOrder }])
  await store.close()
}

{
  let releasePut = () => {}
  const blocked = new Promise(resolve => { releasePut = () => resolve(undefined) })
  let held = false
  const facility = createFacility({ async onPut(name, key, value) {
    if (name === 'run_owners' && key === 'p' && value.order !== undefined && !held) {
      held = true
      await blocked
    }
  } })
  const store = createWorkflowStore(mounted(facility), warningsOf().logger, () => {})
  assert.equal(await store.saveRunOwner('s', 'p'), true)
  const order = store.saveRunOrder('s', 'p', firstOrder)
  await until(() => held)
  const cancellation = store.saveRunCancellation('s', 'p')
  const duplicate = store.saveRunOrder('s', 'p', laterOrder)
  assert.equal(await store.runCancelled('p'), true)
  assert.equal(await store.saveRunOwner('other', 'p'), false)
  try {
    assert.equal(await store.saveRunOwner('s', 'independent'), true)
    assert.deepEqual(facility.tables.run_owners.get('p'), { sessionId: 's' }, 'same-prompt put waits for the earlier order')
  } finally {
    releasePut()
  }
  assert.deepEqual(await Promise.all([order, cancellation, duplicate]), [true, true, true])
  assert.deepEqual(facility.tables.run_owners.get('p'), { sessionId: 's', status: 'cancelled', order: firstOrder })
  await store.close()
}

{
  let releasePut = () => {}
  const blocked = new Promise(resolve => { releasePut = () => resolve(undefined) })
  let held = false
  let fail = true
  const late = lateContext()
  const { logger, warnings } = warningsOf()
  const runOwners = new Map([
    ['same', { sessionId: 's', order: firstOrder }],
    ['foreign', { sessionId: 'other', order: firstOrder }],
    ['cancelled', { sessionId: 's', status: 'cancelled' }],
  ])
  const facility = createFacility({ run_owners: runOwners, async onPut(name, key) {
    if (name !== 'run_owners') return
    if (key === 'same' && !held) {
      held = true
      await blocked
    }
    if (key === 'failed' && fail) throw new Error('buffered order write failed')
  } })
  const store = createWorkflowStore(late.ctx, logger, () => {})
  for (const promptId of ['same', 'foreign', 'cancelled', 'failed']) {
    assert.equal(await store.saveRunOwner('s', promptId), true)
    assert.equal(await store.saveRunOrder('s', promptId, laterOrder), true)
  }
  assert.equal(await store.saveRunCancellation('s', 'same'), true)
  late.mount(facility)
  await until(() => held)
  try {
    assert.equal(await store.saveRunCancellation('s', 'cancelled'), true)
    assert.equal(store.backend, 'memory')
    assert.equal(await store.saveRunOwner('s', 'during-flush'), true)
    assert.equal(await store.saveRunOrder('s', 'during-flush', firstOrder), true)
  } finally {
    releasePut()
  }
  await until(() => store.backend === 'storage')
  assert.deepEqual(runOwners.get('same'), { sessionId: 's', status: 'cancelled', order: firstOrder })
  assert.deepEqual(runOwners.get('foreign'), { sessionId: 'other', order: firstOrder })
  assert.deepEqual(runOwners.get('cancelled'), { sessionId: 's', status: 'cancelled', order: laterOrder })
  assert.deepEqual(runOwners.get('during-flush'), { sessionId: 's', order: firstOrder })
  assert.equal(runOwners.has('failed'), false)
  assert.ok(warnings.some(line => line.includes('buffered order write failed')))
  const orders = new Map((await store.sessionRuns('s')).map(({ promptId, order }) => [promptId, order]))
  assert.deepEqual(orders, new Map([
    ['same', firstOrder], ['cancelled', laterOrder], ['failed', laterOrder], ['during-flush', firstOrder],
  ]))
  assert.deepEqual(await store.sessionRuns('other'), [{ promptId: 'foreign', order: firstOrder }])
  fail = false
  assert.equal(await store.saveRunOrder('s', 'failed', firstOrder), true)
  assert.deepEqual(runOwners.get('failed'), { sessionId: 's', order: laterOrder })
  await store.close()
}

{
  // Memory mode: recentSessionRuns returns only the newest ten for the session,
  // sessionRuns keeps every ordered run, and returned entries are copies.
  const late = lateContext()
  const store = createWorkflowStore(late.ctx, warningsOf().logger, () => {})
  for (let index = 1; index <= 12; index += 1) {
    const promptId = `p${String(index).padStart(2, '0')}`
    assert.equal(await store.saveRunOwner('s', promptId), true)
    assert.equal(await store.saveRunOrder('s', promptId, { at: index * 10, number: index }), true)
  }
  assert.equal(await store.saveRunOwner('s', 'legacy'), true)
  assert.equal(await store.saveRunOwner('other', 'foreign'), true)
  assert.equal(await store.saveRunOrder('other', 'foreign', { at: 9999, number: 9999 }), true)

  assert.equal((await store.sessionRuns('s')).length, 12, 'sessionRuns still lists every ordered run')
  assert.equal(await store.runOwner('legacy'), 's')
  const recent = await store.recentSessionRuns('s')
  assert.deepEqual(recent.map(run => run.promptId), [
    'p12', 'p11', 'p10', 'p09', 'p08', 'p07', 'p06', 'p05', 'p04', 'p03',
  ])
  assert.deepEqual(recent[0].order, { at: 120, number: 12 })
  assert.deepEqual((await store.recentSessionRuns('other')).map(run => run.promptId), ['foreign'])
  assert.deepEqual(await store.recentSessionRuns('unrelated'), [])

  // A caller mutating the returned list or order cannot corrupt the cache.
  recent[0].order.number = -1
  recent.push({ promptId: 'forged', order: { at: 0, number: 0 } })
  assert.deepEqual((await store.recentSessionRuns('s'))[0], { promptId: 'p12', order: { at: 120, number: 12 } })
  assert.equal((await store.recentSessionRuns('s')).length, 10)

  // A new owner order invalidates this session's cached list immediately.
  assert.equal(await store.saveRunOwner('s', 'p13'), true)
  assert.equal(await store.saveRunOrder('s', 'p13', { at: 130, number: 13 }), true)
  assert.equal((await store.recentSessionRuns('s'))[0].promptId, 'p13')
  assert.equal(await store.saveRunCancellation('s', 'p13'), true)
  assert.equal((await store.recentSessionRuns('s'))[0].promptId, 'p13')

  // Opening storage adds durable rows and clears the memory-mode cache.
  const runOwners = new Map([['durable-only', { sessionId: 's', order: { at: 5000, number: 5000 } }]])
  const facility = createFacility({ run_owners: runOwners })
  assert.equal((await store.recentSessionRuns('s')).some(run => run.promptId === 'durable-only'), false)
  late.mount(facility)
  await until(() => store.backend === 'storage')
  assert.equal((await store.recentSessionRuns('s'))[0].promptId, 'durable-only')
  assert.equal((await store.sessionRuns('s')).length, 14, 'all pending and durable ordered runs remain attributed')
  assert.equal(await store.runOwner('legacy'), 's')
  await store.close()
  assert.deepEqual(await store.recentSessionRuns('s'), [], 'closing clears the cached durable list')
}

{
  // Persisted mode: rows loaded at open keep ID attribution, legacy rows
  // without an order stay recoverable, and reads reuse the session index.
  const runOwners = new Map([
    ['legacy', { sessionId: 's' }],
    ['legacy-foreign', { sessionId: 'other' }],
    ['foreign-newer', { sessionId: 'other', order: { at: 9999, number: 9999 } }],
  ])
  for (let index = 1; index <= 12; index += 1) {
    const promptId = `p${String(index).padStart(2, '0')}`
    runOwners.set(promptId, { sessionId: 's', order: { at: index * 10, number: index } })
  }
  const facility = createFacility({ run_owners: runOwners })
  const store = createWorkflowStore(mounted(facility), warningsOf().logger, () => {})
  await until(() => store.backend === 'storage')
  const scans = facility.runOwnerScans
  const recent = await store.recentSessionRuns('s')
  assert.deepEqual(recent.map(run => run.promptId), [
    'p12', 'p11', 'p10', 'p09', 'p08', 'p07', 'p06', 'p05', 'p04', 'p03',
  ])
  assert.equal((await store.sessionRuns('s')).length, 12, 'sessionRuns still returns every ordered run')
  assert.equal(await store.runOwner('legacy'), 's', 'a stored owner without order is still recovered')
  assert.equal(await store.runOwner('legacy-foreign'), 'other')
  assert.deepEqual((await store.recentSessionRuns('other')).map(run => run.promptId), ['foreign-newer'])
  assert.deepEqual(await store.recentSessionRuns('unrelated'), [])
  assert.equal(facility.runOwnerScans, scans, 'recent reads do not scan run_owners')

  // Warm the cache, then persist a newer run and a cancellation.
  assert.equal(await store.saveRunOwner('s', 'p13'), true)
  assert.equal(await store.saveRunOrder('s', 'p13', { at: 130, number: 13 }), true)
  const updated = await store.recentSessionRuns('s')
  assert.deepEqual(updated.map(run => run.promptId), [
    'p13', 'p12', 'p11', 'p10', 'p09', 'p08', 'p07', 'p06', 'p05', 'p04',
  ])
  assert.deepEqual(updated[0], { promptId: 'p13', order: { at: 130, number: 13 } })
  assert.equal(await store.saveRunCancellation('s', 'p13'), true)
  assert.deepEqual((await store.recentSessionRuns('s'))[0], { promptId: 'p13', order: { at: 130, number: 13 } })
  await store.close()
  assert.deepEqual(await store.recentSessionRuns('s'), [])

  const again = createWorkflowStore(mounted(facility), warningsOf().logger, () => {})
  await until(() => again.backend === 'storage')
  assert.deepEqual((await again.recentSessionRuns('s')).map(run => run.promptId), [
    'p13', 'p12', 'p11', 'p10', 'p09', 'p08', 'p07', 'p06', 'p05', 'p04',
  ])
  assert.equal(await again.runOwner('legacy'), 's')
  assert.equal((await again.sessionRuns('s')).length, 13)
  assert.deepEqual((await again.recentSessionRuns('other')).map(run => run.promptId), ['foreign-newer'])
  await again.close()
}

{
  // Equal suborder falls back to promptId descending, matching recentRuns.
  // A later base still wins over a smaller queue number (submissionOrder).
  const late = lateContext()
  const store = createWorkflowStore(late.ctx, warningsOf().logger, () => {})
  const tied = { at: 100, number: 7 }
  for (const promptId of ['tie-a', 'tie-b', 'tie-c']) {
    assert.equal(await store.saveRunOwner('s', promptId), true)
    assert.equal(await store.saveRunOrder('s', promptId, tied), true)
  }
  assert.deepEqual((await store.recentSessionRuns('s')).map(run => run.promptId), ['tie-c', 'tie-b', 'tie-a'])
  assert.equal(await store.saveRunOwner('b', 'old-base'), true)
  assert.equal(await store.saveRunOrder('b', 'old-base', { at: 1, number: 100, base: 100 }), true)
  assert.equal(await store.saveRunOwner('b', 'new-base'), true)
  assert.equal(await store.saveRunOrder('b', 'new-base', { at: 2, number: 1, base: 200 }), true)
  assert.deepEqual((await store.recentSessionRuns('b')).map(run => run.promptId), ['new-base', 'old-base'])
  await store.close()
}
