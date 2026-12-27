/**
 * Durable session mirrors, desk, service settings, and run ownership over the
 * Host's domain KV store. The latest workflow mirrored for each session is
 * restored on Host restart, so tools work with the panel closed.
 *
 * Named workflows now live only in ComfyUI's own files. The `workflows` table
 * stays in this domain v1 spec so an existing unit still opens: the JSON
 * backend republishes only declared tables, and dropping the table would omit
 * historical rows on the next write. Open does not scan that table.
 * `legacyWorkflows` and `legacyWorkflow` are the only readers. Nothing in this
 * module writes, migrates, or deletes those rows.
 *
 * A profile-installed bundle has no package dependencies, so the domain spec
 * is a plain object rather than a `defineDomain()` result. The storage layer
 * only calls `parse()` on a record schema, so this module supplies a real
 * shape check with a zod-compatible surface instead of importing zod.
 *
 * Without a mounted domain, the store reads and writes its in-memory maps.
 * If the domain becomes available later, those records are flushed on open.
 *
 * A caller waits at most {@link OPEN_BOUND_MS} for an open that is already in
 * flight. A domain that answers inside that bound is what startup reads, so an
 * existing desk id is reused instead of being replaced. After the bound the
 * call proceeds on the memory maps (`backend === 'memory'`) and does not wait.
 * The flush writes those buffered records when open catches up, including
 * records that arrived while a flush put was awaiting. A buffered desk id is
 * written only if this process already adopted one (memory startup, or the
 * bound expired); a responsive open leaves the stored id untouched.
 *
 * One buffered put that fails is logged and kept in memory. It does not close
 * the domain or discard the other records. A backend `unknown-state` error
 * still does: the domain is quarantined and persistence stays off.
 */

import { submissionOrder } from './session-store.js'

const TABLE = 'sessions'
const WORKFLOWS_TABLE = 'workflows'
const SETTINGS_TABLE = 'settings'
const SETTINGS_KEY = 'service'
const DESK_TABLE = 'desk'
const DESK_KEY = 'session'
const RUN_OWNERS_TABLE = 'run_owners'
const DOMAIN = 'dsh_comfyui'
const MAX_RECORDS = 20
const MAX_PENDING = 20
const RECENT_RUN_LIMIT = 10
const MAX_RECENT_CACHES = 64

function invalid(message) {
  throw new TypeError(`dsh-comfyui: ${message}`)
}

/** Validate one persisted workflow record. */
function parseRecord(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) invalid('workflow record must be an object')
  if (typeof value.sessionId !== 'string' || value.sessionId.length === 0 || value.sessionId.length > 200) {
    invalid('workflow record needs a sessionId')
  }
  // Optional: records written before 0.7.1 have no name, and an unnamed canvas
  // is a real state, so absence and null both mean "no name".
  if (value.name !== undefined && value.name !== null
    && (typeof value.name !== 'string' || value.name.length === 0 || value.name.length > 80)) {
    invalid('workflow record name must be 1-80 characters')
  }
  // Optional: how the name was attached. 'file' is a name the editor reported
  // for a workflow file; 'tool' is a name a workflow tool gave the canvas. A
  // record without it predates the distinction and is never cleared by a sync.
  if (value.nameSource !== undefined && value.nameSource !== null
    && value.nameSource !== 'file' && value.nameSource !== 'tool') {
    invalid('workflow record nameSource must be "file" or "tool"')
  }
  if (!Number.isSafeInteger(value.revision) || value.revision < 0) invalid('workflow record needs a non-negative revision')
  if (!Number.isSafeInteger(value.updatedAt) || value.updatedAt <= 0) invalid('workflow record needs an updatedAt')
  if (value.workflow === null || typeof value.workflow !== 'object' || Array.isArray(value.workflow)) {
    invalid('workflow record needs a workflow object')
  }
  if (value.prompt !== null && (typeof value.prompt !== 'object' || Array.isArray(value.prompt))) {
    invalid('workflow record prompt must be an object or null')
  }
  if (value.semantic !== null && (typeof value.semantic !== 'object' || Array.isArray(value.semantic))) {
    invalid('workflow record semantic must be an object or null')
  }
  return value
}

/**
 * Validate one historical named-workflow row.
 * Domain open still checks every stored row. Nothing in this module reads or writes the table.
 */
function parseNamedWorkflow(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) invalid('saved workflow must be an object')
  if (typeof value.name !== 'string' || value.name.length === 0 || value.name.length > 80) {
    invalid('saved workflow needs a name of 1-80 characters')
  }
  if (value.workflow === null || typeof value.workflow !== 'object' || Array.isArray(value.workflow)) {
    invalid('saved workflow needs a workflow object')
  }
  for (const field of ['revision', 'nodes', 'links']) {
    if (!Number.isSafeInteger(value[field]) || value[field] < 0) invalid(`saved workflow needs a non-negative ${field}`)
  }
  if (typeof value.sourceSessionId !== 'string' || value.sourceSessionId.length === 0) {
    invalid('saved workflow needs a sourceSessionId')
  }
  for (const field of ['createdAt', 'updatedAt']) {
    if (!Number.isSafeInteger(value[field]) || value[field] <= 0) invalid(`saved workflow needs a ${field}`)
  }
  return value
}

/** Validate the panel-managed service settings record. */
function parseSettings(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) invalid('service settings must be an object')
  if (typeof value.cwd !== 'string' || value.cwd.length === 0) invalid('service settings need a cwd')
  if (typeof value.autoStart !== 'boolean') invalid('service settings need an autoStart flag')
  if (!Number.isSafeInteger(value.updatedAt) || value.updatedAt <= 0) invalid('service settings need an updatedAt')
  if (value.inputDir !== undefined && (typeof value.inputDir !== 'string' || value.inputDir.length === 0)) invalid('service settings inputDir must be a non-empty string')
  if (value.outputDir !== undefined && (typeof value.outputDir !== 'string' || value.outputDir.length === 0)) invalid('service settings outputDir must be a non-empty string')
  if (value.cpuMode !== undefined && typeof value.cpuMode !== 'boolean') invalid('service settings cpuMode must be a boolean')
  return value
}

/** Validate a reference to an owning session. */
function parseSessionRef(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) invalid('session reference must be an object')
  if (typeof value.sessionId !== 'string' || value.sessionId.length === 0 || value.sessionId.length > 200) {
    invalid('session reference needs a sessionId')
  }
  return value
}

/**
 * @typedef {{ at: number, number: number | null, createdAt?: number, base?: number }} RunOrder
 * @typedef {{ sessionId: string, status?: 'cancelled', order?: RunOrder }} RunOwner
 */

/**
 * @param {RunOrder} value - the order supplied by the session or stored on disk.
 * @returns {RunOrder} a copy of the supported ordering fields.
 */
function parseRunOrder(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) invalid('run order must be an object')
  const { at, number, createdAt, base } = value
  if (!Number.isFinite(at)) invalid('run order needs a finite at')
  if (number !== null && !Number.isFinite(number)) invalid('run order needs a finite number or null')
  if (createdAt !== undefined && !Number.isFinite(createdAt)) invalid('run order createdAt must be finite')
  if (base !== undefined && !Number.isFinite(base)) invalid('run order base must be finite')
  return {
    at,
    number,
    ...(createdAt === undefined ? {} : { createdAt }),
    ...(base === undefined ? {} : { base }),
  }
}

/**
 * @param {any} value - the stored record, including records written before ordering was saved.
 * @returns {RunOwner} the same record when it is valid.
 */
function parseRunOwner(value) {
  const record = parseSessionRef(value)
  if (record.status !== undefined && record.status !== 'cancelled') invalid('run owner status must be "cancelled"')
  if (record.order !== undefined) parseRunOrder(record.order)
  return record
}

/**
 * How long an in-flight domain open may delay a read or write.
 * A healthy open finishes well inside this; a hung `facility.open` must not.
 */
export const OPEN_BOUND_MS = 1000

/** A run owner update is remembered in memory after its durable put failed. */
export class RunOwnerNotDurable extends Error {
  /**
   * @param {string} promptId - the prompt whose owner put failed.
   * @param {unknown} cause - the put error.
   */
  constructor(promptId, cause) {
    super(`run owner update for ${promptId} is remembered in memory only`, { cause })
    this.name = 'RunOwnerNotDurable'
    /** @type {string} */
    this.promptId = promptId
  }
}

/**
 * @param {unknown} error - a failed domain put.
 * @returns {boolean} whether the backend quarantined the domain.
 */
function isUnknownState(error) {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'unknown-state'
}

/**
 * Apply a pending owner update, retaining an earlier owner, order and cancellation.
 * @param {RunOwner | undefined} stored
 * @param {RunOwner} pending
 * @returns {RunOwner} the merged record.
 */
function mergeRunOwner(stored, pending) {
  if (stored === undefined) return pending
  if (stored.sessionId !== pending.sessionId) return stored
  const status = stored.status ?? pending.status
  const order = stored.order ?? pending.order
  if (status === stored.status && order === stored.order) return stored
  return {
    sessionId: stored.sessionId,
    ...(status === undefined ? {} : { status }),
    ...(order === undefined ? {} : { order }),
  }
}

/** The domain declaration; `parse` is the only schema method the domain layer uses at open. */
export const WORKFLOW_DOMAIN = {
  name: DOMAIN,
  version: 1,
  tables: {
    [TABLE]: { valueSchema: { parse: parseRecord } },
    [WORKFLOWS_TABLE]: { valueSchema: { parse: parseNamedWorkflow } },
    [SETTINGS_TABLE]: { valueSchema: { parse: parseSettings } },
    [DESK_TABLE]: { valueSchema: { parse: parseSessionRef } },
    [RUN_OWNERS_TABLE]: { valueSchema: { parse: parseRunOwner } },
  },
}

/**
 * Open the workflow store and load its records.
 * @param ctx - the plugin context; `storageDomain` can mount later.
 * @param logger - host logger for degraded-mode warnings.
 * @param {(records: { sessions: any[], settings: any, deskId: string | null }) => void} onRestore - called when durable records are available.
 * @param {string} [scope] - address fingerprint for a different ComfyUI server.
 * @returns a store handle whose `backend` is `storage` or `memory`.
 */
export function createWorkflowStore(ctx, logger, onRestore, scope = '') {
  /** sessionId -> record written before the domain finished opening, or kept after a failed flush. */
  const pending = new Map()
  /** Service settings written before the domain finished opening, or kept after a failed flush. */
  let pendingSettings = null
  /** Desk session id held until its durable put lands. A responsive open leaves this null. */
  let pendingDesk = null
  /** @type {Map<string, RunOwner>} */
  const pendingRunOwners = new Map()
  /** @type {Map<string, Promise<boolean>>} */
  const runOwnerWrites = new Map()
  /** @type {Map<string, Set<string>>} */
  const orderedRunsBySession = new Map()
  /** sessionId -> its newest ordered runs, invalidated whenever an owner changes. */
  /** @type {Map<string, { promptId: string, order: RunOrder }[]>} */
  const recentRunsCache = new Map()
  let domain = null
  let closed = false
  let reason = 'storageDomain is not mounted'
  /** @type {Promise<void> | null} */
  let ready = null
  let openSettled = false
  let openStartedAt = 0

  /**
   * @param {Map<string, any>} map
   * @param {Map<string, any>} settled
   * @param {Map<string, any>} failed
   * @returns {[string, any] | null}
   */
  function fresh(map, settled, failed) {
    for (const [key, value] of map) {
      if (settled.get(key) === value) continue
      if (failed.get(key) === value) continue
      return [key, value]
    }
    return null
  }

  /**
   * @param {Map<string, any>} map
   * @param {Map<string, any>} settled
   */
  function dropSettled(map, settled) {
    for (const [key, value] of settled) {
      if (map.get(key) === value) map.delete(key)
    }
  }

  /**
   * @param {any} value
   * @param {() => any} current
   * @param {(value: any) => void} settle
   * @param {(value: any) => void} fail
   * @param {() => Promise<void>} put
   * @param {string} label
   * @returns {Promise<void>}
   */
  async function attempt(value, current, settle, fail, put, label) {
    try {
      await put()
      if (current() === value) settle(value)
    } catch (error) {
      if (isUnknownState(error)) throw error
      logger?.warn(`dsh-comfyui: could not persist ${label}: ${String(error)}`)
      if (current() === value) fail(value)
    }
  }

  /**
   * @param {string} promptId
   * @param {RunOwner} owner
   */
  function indexRun(promptId, owner) {
    if (owner.order === undefined) return
    let prompts = orderedRunsBySession.get(owner.sessionId)
    if (prompts === undefined) {
      prompts = new Set()
      orderedRunsBySession.set(owner.sessionId, prompts)
    }
    prompts.add(promptId)
    recentRunsCache.delete(owner.sessionId)
  }

  /**
   * Collect the session's ordered runs from memory and the durable table.
   * @param {string} sessionId
   * @returns {{ promptId: string, order: RunOrder }[]} copies in unspecified order.
   */
  function orderedSessionRuns(sessionId) {
    const owners = domain?.table(RUN_OWNERS_TABLE)
    const runs = []
    for (const promptId of orderedRunsBySession.get(sessionId) ?? []) {
      const owner = visibleOwner(promptId, owners?.get(promptId))
      if (owner?.sessionId === sessionId && owner.order !== undefined) {
        runs.push({ promptId, order: { ...owner.order } })
      }
    }
    return runs
  }

  /**
   * Put buffered records and publish the domain once the buffer is drained.
   * One ordinary failure stays in the pending map.
   * @param {any} opened
   * @returns {Promise<void>}
   */
  async function flushBuffered(opened) {
    const sessions = opened.table(TABLE)
    const settingsTable = opened.table(SETTINGS_TABLE)
    const deskTable = opened.table(DESK_TABLE)
    const owners = opened.table(RUN_OWNERS_TABLE)
    /** @type {Map<string, any>} */
    const settledSessions = new Map()
    /** @type {Map<string, any>} */
    const failedSessions = new Map()
    /** @type {Map<string, any>} */
    const settledOwners = new Map()
    /** @type {Map<string, any>} */
    const failedOwners = new Map()
    let settingsSettled = false
    /** @type {any} */
    let settingsSettledValue = null
    let settingsFailed = false
    /** @type {any} */
    let settingsFailedValue = null
    let deskSettled = false
    /** @type {string | null} */
    let deskSettledValue = null
    let deskFailed = false
    /** @type {string | null} */
    let deskFailedValue = null

    while (!closed) {
      const session = fresh(pending, settledSessions, failedSessions)
      if (session !== null) {
        const [key, value] = session
        await attempt(value, () => pending.get(key), item => settledSessions.set(key, item), item => failedSessions.set(key, item), () => sessions.put(key, value), `session ${key}`)
        continue
      }
      if (pendingSettings !== null
        && !(settingsSettled && settingsSettledValue === pendingSettings)
        && !(settingsFailed && settingsFailedValue === pendingSettings)) {
        const value = pendingSettings
        await attempt(
          value,
          () => pendingSettings,
          item => { settingsSettled = true; settingsSettledValue = item },
          item => { settingsFailed = true; settingsFailedValue = item },
          () => settingsTable.put(SETTINGS_KEY, value),
          'service settings',
        )
        continue
      }
      if (pendingDesk !== null
        && !(deskSettled && deskSettledValue === pendingDesk)
        && !(deskFailed && deskFailedValue === pendingDesk)) {
        const value = pendingDesk
        await attempt(
          value,
          () => pendingDesk,
          item => { deskSettled = true; deskSettledValue = item },
          item => { deskFailed = true; deskFailedValue = item },
          () => deskTable.put(DESK_KEY, { sessionId: value }),
          'desk session',
        )
        continue
      }
      const owner = fresh(pendingRunOwners, settledOwners, failedOwners)
      if (owner !== null) {
        const [key, value] = owner
        const existing = owners.get(key)
        const record = mergeRunOwner(existing, value)
        if (record === existing) {
          settledOwners.set(key, value)
          continue
        }
        await attempt(value, () => pendingRunOwners.get(key), item => settledOwners.set(key, item), item => failedOwners.set(key, item), () => owners.put(key, record), `run owner ${key}`)
        continue
      }
      break
    }

    if (closed) return
    dropSettled(pending, settledSessions)
    if (settingsSettled && pendingSettings === settingsSettledValue) pendingSettings = null
    if (deskSettled && pendingDesk === deskSettledValue) pendingDesk = null
    dropSettled(pendingRunOwners, settledOwners)
    orderedRunsBySession.clear()
    recentRunsCache.clear()
    for (const [promptId, owner] of owners.entries()) indexRun(promptId, owner)
    for (const [promptId, owner] of pendingRunOwners) indexRun(promptId, owner)
    domain = opened
    reason = null
    onRestore(restoredRecords(opened))
  }

  /**
   * @param {any} opened
   * @returns {{ sessions: any[], settings: any, deskId: string | null }}
   */
  function restoredRecords(opened) {
    /** @type {Map<string, any>} */
    const sessions = new Map()
    for (const [, record] of opened.table(TABLE).entries()) sessions.set(record.sessionId, record)
    for (const [key, record] of pending) sessions.set(key, record)
    const deskRecord = opened.table(DESK_TABLE).get(DESK_KEY)
    return {
      sessions: [...sessions.values()],
      settings: pendingSettings ?? opened.table(SETTINGS_TABLE).get(SETTINGS_KEY) ?? null,
      deskId: pendingDesk ?? (typeof deskRecord?.sessionId === 'string' ? deskRecord.sessionId : null),
    }
  }

  /**
   * @param {any} facility
   * @returns {Promise<void>}
   */
  async function openDomain(facility) {
    /** @type {any} */
    let opened = null
    try {
      opened = await facility.open(scope ? { ...WORKFLOW_DOMAIN, name: `${DOMAIN}_${scope}` } : WORKFLOW_DOMAIN)
      if (closed || opened == null) return
      await flushBuffered(opened)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (domain === opened && opened !== null) logger?.warn(`dsh-comfyui: workflow restore failed (${message})`)
      else {
        reason = message
        logger?.warn(`dsh-comfyui: workflow persistence is off (${reason}); keeping workflows in memory`)
      }
    } finally {
      openSettled = true
      if (opened !== null && domain !== opened) await opened.close().catch(() => {})
    }
  }

  /**
   * @param {any} facility
   */
  function open(facility) {
    if (closed || facility == null || ready !== null) return
    openStartedAt = Date.now()
    reason = 'storage domain is opening'
    ready = Promise.resolve().then(() => openDomain(facility))
  }

  /**
   * Wait out a responsive open, then stop blocking and use memory.
   * The timer is cleared when open wins so a fast open does not keep the process alive.
   * @returns {Promise<void>}
   */
  async function gate() {
    if (ready === null || domain !== null || openSettled) return
    const remaining = OPEN_BOUND_MS - (Date.now() - openStartedAt)
    if (!(remaining > 0)) return
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer
    try {
      await Promise.race([
        ready,
        new Promise(resolve => { timer = setTimeout(resolve, remaining) }),
      ])
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }

  /**
   * @param {string} promptId
   * @param {RunOwner | undefined} durable
   * @returns {RunOwner | undefined} the durable record with compatible memory updates.
   */
  function visibleOwner(promptId, durable) {
    const reserved = pendingRunOwners.get(promptId)
    return reserved === undefined ? durable : mergeRunOwner(durable, reserved)
  }

  /**
   * Reserve a new prompt, or update an existing prompt owned by this session.
   * @param {string} sessionId
   * @param {string} promptId
   * @param {{ status?: 'cancelled', order?: RunOrder }} [change] - absent when reserving the prompt.
   * @returns {Promise<boolean>} whether the session owns the affected prompt.
   */
  async function commitOwner(sessionId, promptId, change) {
    await gate()
    const owners = domain?.table(RUN_OWNERS_TABLE)
    const durable = owners?.get(promptId)
    const current = visibleOwner(promptId, durable)
    if (current === undefined ? change !== undefined : current.sessionId !== sessionId) return false
    const update = { sessionId, ...change }
    if (update.order !== undefined && current?.order === undefined) update.order = parseRunOrder(update.order)
    const next = mergeRunOwner(current, update)
    if (next === durable) {
      pendingRunOwners.delete(promptId)
      return true
    }
    pendingRunOwners.set(promptId, next)
    indexRun(promptId, next)
    if (owners === undefined) return true

    // The newest update is visible immediately, while durable writes for this
    // prompt wait their turn so an earlier put cannot undo a later one.
    const previous = runOwnerWrites.get(promptId)
    const write = (async () => {
      await previous?.catch(() => {})
      const existing = owners.get(promptId)
      const record = mergeRunOwner(existing, next)
      if (record.sessionId !== sessionId) return false
      if (record !== existing) await owners.put(promptId, record)
      return true
    })()
    runOwnerWrites.set(promptId, write)
    try {
      const accepted = await write
      if (pendingRunOwners.get(promptId) === next) pendingRunOwners.delete(promptId)
      return accepted
    } catch (error) {
      logger?.warn(`dsh-comfyui: could not persist run owner for ${promptId}: ${String(error)}`)
      throw new RunOwnerNotDurable(promptId, error)
    } finally {
      if (runOwnerWrites.get(promptId) === write) runOwnerWrites.delete(promptId)
    }
  }

  const facility = ctx.get('storageDomain')
  if (facility != null) open(facility)
  else if (typeof ctx.inject === 'function') {
    let requested = false
    ctx.inject(['storageDomain'], scoped => {
      if (requested) return
      requested = true
      open(scoped.storageDomain)
    })
  }

  return {
    /** Whether writes survive a Host restart. */
    get backend() { return domain === null ? 'memory' : 'storage' },
    get settingsPending() { return pendingSettings !== null },
    /** Why persistence is off, when it is. */
    get reason() { return reason },
    /**
     * Persist one session record. Buffered while the domain opens, and pruned
     * to the most recently updated sessions so the unit stays small.
     */
    async save(record) {
      await gate()
      if (domain === null) {
        pending.set(record.sessionId, record)
        while (pending.size > MAX_PENDING) {
          // Updating an existing key keeps its insertion position, so the
          // oldest entry is not necessarily the least recently updated one.
          // Evict by updatedAt and never the record just saved.
          let oldestKey = null
          let oldestAt = Infinity
          for (const [key, entry] of pending) {
            if (key === record.sessionId) continue
            const updatedAt = typeof entry.updatedAt === 'number' && Number.isFinite(entry.updatedAt) ? entry.updatedAt : 0
            if (updatedAt < oldestAt) {
              oldestAt = updatedAt
              oldestKey = key
            }
          }
          if (oldestKey === null) break
          pending.delete(oldestKey)
        }
        return
      }
      const table = domain.table(TABLE)
      await table.put(record.sessionId, record)
      pending.delete(record.sessionId)
      while (table.size > MAX_RECORDS) {
        let oldestKey = null
        let oldestAt = Infinity
        for (const [key, entry] of table.entries()) {
          if (entry.updatedAt < oldestAt) {
            oldestAt = entry.updatedAt
            oldestKey = key
          }
        }
        if (oldestKey === null) break
        await table.delete(oldestKey)
      }
    },
    /**
     * The session that owns the canvas, or null before the first visit.
     * A mounted domain that is still opening is waited on for at most
     * {@link OPEN_BOUND_MS}. After that this returns the memory id, including
     * null, so the desk can start. A fast open returns the durable id instead,
     * and nothing is written over it.
     * @returns {Promise<string | null>} the stored id.
     */
    async deskSession() {
      await gate()
      if (domain === null || pendingDesk !== null) return pendingDesk
      const record = domain.table(DESK_TABLE).get(DESK_KEY)
      return typeof record?.sessionId === 'string' ? record.sessionId : null
    },
    /**
     * Remember the session that owns the canvas.
     * @param {string} sessionId - the created session.
     * @returns {Promise<void>}
     */
    async saveDeskSession(sessionId) {
      await gate()
      if (domain === null) {
        pendingDesk = sessionId
        return
      }
      await domain.table(DESK_TABLE).put(DESK_KEY, { sessionId })
      pendingDesk = null
    },
    /** Store the panel-managed service settings; buffered like workflow writes. */
    async saveSettings(record) {
      await gate()
      if (domain === null) {
        pendingSettings = record
        return
      }
      await domain.table(SETTINGS_TABLE).put(SETTINGS_KEY, record)
      pendingSettings = null
    },
    /**
     * Historical named workflows, newest first.
     * Reads the table and does not write, delete, or migrate it.
     * An unopened domain is empty rather than a memory copy: these rows were never buffered.
     * @returns {Promise<object[]>} the stored records.
     */
    async legacyWorkflows() {
      await gate()
      if (domain === null) return []
      const found = []
      for (const [, record] of domain.table(WORKFLOWS_TABLE).entries()) {
        if (record !== null && typeof record === 'object') found.push(record)
      }
      found.sort((left, right) => (Number(right.updatedAt) || 0) - (Number(left.updatedAt) || 0)
        || (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
      return found
    },
    /**
     * One historical named workflow, addressed by the slot name that was its key.
     * Reads the table and does not write it.
     * @param {string} name - the stored slot name.
     * @returns {Promise<object | null>} the stored record, or null when the domain is closed or the slot is absent.
     */
    async legacyWorkflow(name) {
      await gate()
      if (domain === null) return null
      return domain.table(WORKFLOWS_TABLE).get(name) ?? null
    },
    /**
     * Remember the first owning session, including while its write is pending.
     * Does not clear `status: 'cancelled'`. A put that fails after the domain
     * is open keeps the memory reservation and rejects with {@link RunOwnerNotDurable};
     * the same session can call again to retry. Another session's durable owner
     * is never overwritten.
     * `true` while `backend === 'memory'` is only a reservation.
     * @param {string} sessionId - the session that queued the prompt.
     * @param {string} promptId - the ComfyUI prompt id.
     * @returns {Promise<boolean>} false when another session already owns the prompt.
     */
    async saveRunOwner(sessionId, promptId) {
      return commitOwner(sessionId, promptId)
    },
    /**
     * Mark a prompt this session already owns as cancelled.
     * No owner, or another session's owner, returns false and writes nothing.
     * A failed durable put keeps `status: 'cancelled'` in memory and rejects.
     * @param {string} sessionId - the owning session.
     * @param {string} promptId - the prompt that left the queue.
     * @returns {Promise<boolean>} false when this session does not own the prompt.
     */
    async saveRunCancellation(sessionId, promptId) {
      return commitOwner(sessionId, promptId, { status: 'cancelled' })
    },
    /**
     * Remember the first order for a prompt this session already owns. A failed
     * put keeps the order in memory and rejects with {@link RunOwnerNotDurable}.
     * A repeat keeps that order and retries any outstanding write.
     * @param {string} sessionId - the owning session.
     * @param {string} promptId - the ComfyUI prompt id.
     * @param {RunOrder} order - submission ordering fields.
     * @returns {Promise<boolean>} false without matching ownership, true when stored or buffered in memory mode.
     */
    async saveRunOrder(sessionId, promptId, order) {
      return commitOwner(sessionId, promptId, { order })
    },
    /**
     * List a session's known orders, including buffered orders and cancelled runs.
     * Owners created before orders were saved remain available through runOwner.
     * @param {string} sessionId - the owning session.
     * @returns {Promise<{ promptId: string, order: RunOrder }[]>} the orders in unspecified order.
     */
    async sessionRuns(sessionId) {
      await gate()
      return orderedSessionRuns(sessionId)
    },
    /**
     * List the newest ordered runs of one session, newest first, at most ten.
     * Uses the same submission ordering and prompt-id tie-break as the tools.
     * The per-session result is cached and invalidated whenever an owner changes
     * or the domain opens or closes. Owners without an order remain available
     * through runOwner and are not included, matching sessionRuns.
     * @param {string} sessionId - the owning session.
     * @returns {Promise<{ promptId: string, order: RunOrder }[]>} copied runs in display order.
     */
    async recentSessionRuns(sessionId) {
      await gate()
      let runs = recentRunsCache.get(sessionId)
      if (runs === undefined) {
        runs = orderedSessionRuns(sessionId)
          .sort((a, b) => submissionOrder(b.order, a.order) || b.promptId.localeCompare(a.promptId))
          .slice(0, RECENT_RUN_LIMIT)
        while (recentRunsCache.size >= MAX_RECENT_CACHES) {
          const oldest = recentRunsCache.keys().next().value
          if (oldest === undefined) break
          recentRunsCache.delete(oldest)
        }
        recentRunsCache.set(sessionId, runs)
      }
      return runs.map(({ promptId, order }) => ({ promptId, order: { ...order } }))
    },
    /**
     * @param {string} promptId - the prompt to look up.
     * @returns {Promise<string | null>} the owning session, or null when nobody owns it.
     */
    async runOwner(promptId) {
      await gate()
      const durable = domain?.table(RUN_OWNERS_TABLE).get(promptId)
      return visibleOwner(promptId, durable)?.sessionId ?? null
    },
    /**
     * True when memory or the domain records this prompt as cancelled.
     * A failed cancellation put still counts: the memory reservation is enough.
     * @param {string} promptId - the prompt to look up.
     * @returns {Promise<boolean>} whether the remembered record is cancelled.
     */
    async runCancelled(promptId) {
      await gate()
      const durable = domain?.table(RUN_OWNERS_TABLE).get(promptId)
      return visibleOwner(promptId, durable)?.status === 'cancelled'
    },
    /** Release a domain opened before or during unload. A hung open is not awaited past the bound. */
    async close() {
      closed = true
      if (ready !== null && !openSettled) {
        const remaining = OPEN_BOUND_MS - (Date.now() - openStartedAt)
        if (remaining > 0) {
          /** @type {ReturnType<typeof setTimeout> | undefined} */
          let timer
          try {
            await Promise.race([
              ready,
              new Promise(resolve => { timer = setTimeout(resolve, remaining) }),
            ])
          } finally {
            if (timer !== undefined) clearTimeout(timer)
          }
        }
      } else if (ready !== null) {
        await ready
      }
      const closing = domain
      domain = null
      recentRunsCache.clear()
      await closing?.close().catch(() => {})
    },
  }
}
