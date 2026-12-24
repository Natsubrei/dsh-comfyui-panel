/**
 * Session facts for the ComfyUI host half.
 *
 * A session's mirrored workflow, its panel projection, the run record the
 * panel reports, the seed walk a run continues, the tools registered for its
 * agent, and the debounced write to storage all belong to one id. Keeping them
 * together means `release` is the one place a session's memory ends, instead of
 * three sides of `apply()` each deleting their own map entry.
 */
import { sanitizeSemantic, stripViewState, graphSignatureOf } from './projection.js'
import { SETTLED_RUN_STATUSES } from './run-tracker.js'

const PANEL_TERMINAL_STATUSES = new Set(['success', 'error', 'interrupted'])

const MAX_SESSIONS = 64

/**
 * @typedef {object} SessionState
 * @property {any} workflow - the synced UI workflow, with view state stripped.
 * @property {any} prompt - the API prompt the panel reported, or null.
 * @property {any} semantic - the panel's projection, or null.
 * @property {string} signature - content hash used to decide whether a sync was an edit.
 * @property {string | null} name - the name the panel's editor would save under.
 * @property {'file' | 'tool' | null} nameSource - how the name was attached: the editor's workflow file, a workflow tool, or unknown.
 * @property {string | null} [clientId] - the panel's ComfyUI socket id.
 * @property {TabRecord[]} tabs - the workflows the panel's editor has open, in tab order.
 * @property {number} revision - the descriptive revision the model reads.
 * @property {number | null} [pushedAt] - stamp of the snapshot this record came from. Memory only.
 * @property {string | null} [connectionId] - the panel connection that currently holds edit rights. Memory only.
 * @property {string | null} [activeTabId] - path of the editor tab marked active. Memory only.
 * @property {string} graphSignature - JSON of the normalized UI workflow alone (no prompt, no selection).
 * @property {number} nodes - node count of `workflow`.
 * @property {number} links - link count of `workflow`.
 * @property {string[]} types - up to 64 node class names.
 * @property {number} updatedAt - when the content last changed.
 *
 * A tab's identity is `path`; `name` is the label the user reads, which is null
 * only for a canvas the frontend never named. Tabs are page state like the
 * socket id: they change when the user switches tabs, not when the graph
 * changes, so they stay out of the revision and out of storage.
 *
 * @typedef {object} TabRecord
 * @property {string | null} name
 * @property {string} path
 * @property {boolean} temporary
 * @property {boolean} modified
 * @property {boolean} active
 *
 * @typedef {object} StateSyncBody
 * @property {any} [workflow]
 * @property {any} [prompt]
 * @property {any} [semantic]
 * @property {any} [name]
 * @property {any} [file]
 * @property {any} [clientId]
 * @property {any} [revision]
 * @property {any} [pushedAt]
 * @property {any} [connectionId]
 * @property {any} [tabs]
 *
 * @typedef {object} PersistedSession
 * @property {string} sessionId
 * @property {number} revision
 * @property {number} updatedAt
 * @property {any} workflow
 * @property {any} [prompt]
 * @property {any} [semantic]
 * @property {unknown} [name]
 * @property {'file' | 'tool' | null} [nameSource]
 *
 * @typedef {object} PanelEvent
 * @property {string} kind
 * @property {string | null} promptId
 * @property {string | null} node
 * @property {number | null} value
 * @property {number | null} max
 * @property {number | null} queueRemaining
 * @property {string | null} error
 * @property {number} at
 *
 * @typedef {object} RunRecord
 * @property {string} promptId
 * @property {string} status
 * @property {number | null} startedAt
 * @property {number} updatedAt
 * @property {string | null} node
 * @property {number | null} value
 * @property {number | null} max
 * @property {string | null} error
 * @property {'confirmed' | 'unreachable' | 'missing'} [observation] - the latest upstream check.
 * @property {any} [outputs] - the history outputs when the Host tracked the run itself.
 *
 * @typedef {object} RunBucket
 * @property {PanelEvent | null} latest - the last event the panel reported.
 * @property {Map<string, RunRecord>} runs - runs built from those events.
 * @property {Map<string, RunRecord>} hostRuns - runs the Host polled itself.
 * @property {{ promptId: string, order: SubmissionOrder } | null} submission - the newest known submission.
 *
 * @typedef {{ at: number, number: number | null, createdAt?: number, base?: number }} SubmissionOrder
 *
 * One ComfyUI process shares a `base`. `beginSubmission` captures the counter
 * before a request is sent, so responses that return out of order stay in that
 * process instead of looking like a restart.
 * @typedef {{ generationId: number, base: number | undefined, highAtStart: number }} SubmissionTicket
 *
 * @typedef {Map<string, { from: number, used: number }>} SeedCursor
 *
 * @typedef {object} ExecutionMeta
 * @property {number} [revision] - synced revision when the run was queued.
 * @property {Record<string, { field: string, value: number, overridden?: boolean }>} [seeds] - seeds actually submitted.
 * @property {Array<{ nodeId: string, field: string, from: unknown, to: unknown }>} [overrides] - temporary scalar overrides for this run.
 * @property {number} [at] - host time of the submission.
 *
 * @typedef {object} SessionStore
 * @property {(sessionId: string) => SessionState | undefined} get
 * @property {(record: PersistedSession) => void} restore
 * @property {(sessionId: string, body: StateSyncBody) => { ok: true, accepted: boolean, reason?: string, state: SessionState } | { ok: false, error: string }} sync
 * @property {(sessionId: string, connectionId: string | null) => void} setConnectionId
 * @property {(sessionId: string, name: string) => void} rename
 * @property {(sessionId: string, clientId: unknown) => boolean} isPanelClient
 * @property {() => SubmissionTicket} beginSubmission
 * @property {(sessionId: string, promptId: string, order: SubmissionOrder, ticket?: SubmissionTicket) => SubmissionOrder} noteSubmission
 * @property {(sessionId: string) => RunBucket['submission']} latestSubmission
 * @property {(sessionId: string, event: PanelEvent) => void} recordEvent
 * @property {(sessionId: string, record: RunRecord) => void} mergeRun
 * @property {(sessionId: string) => { latest: PanelEvent | null, run: RunRecord | null }} latestRun
 * @property {(sessionId: string, promptId: string) => RunRecord | null} runFor
 * @property {(sessionId: string) => SeedCursor} seedCursor
 * @property {(sessionId: string) => number} allocateSeedCommitSeq
 * @property {(sessionId: string, cursor: SeedCursor, seq?: number) => boolean} commitSeedCursor
 * @property {(sessionId: string, promptId: string, meta: ExecutionMeta) => void} noteExecution
 * @property {(sessionId: string, promptId: string) => ExecutionMeta | null} executionFor
 * @property {(sessionId: string, dispose: () => void) => void} trackTools
 * @property {(sessionId: string) => boolean} hasTools
 * @property {(sessionId: string) => void} release
 * @property {() => Promise<void>} close
 */

/**
 * Create the store that holds every session-scoped fact the Host keeps in
 * memory.
 *
 * @param {object} options - the store's outside edges.
 * @param {(sessionId: string, state: SessionState) => void | Promise<void>} options.persist - writes one session record when the debounce fires.
 * @param {(sessionId: string) => void} options.releaseCommands - ends the command channel's waiters for a released session.
 * @param {{ warn?: (message: string) => void }} [options.logger] - where a failed write is reported.
 * @param {number} [options.maxSessions] - how many session records may stay in memory before the oldest idle ones are dropped.
 * @param {(sessionId: string) => boolean} [options.isPinned] - whether a session must stay in memory regardless of age.
 * @returns {SessionStore} the store.
 */
export function createSessionStore({ persist, releaseCommands, logger, maxSessions = MAX_SESSIONS, isPinned = () => false }) {
  const sessionLimit = Number.isFinite(maxSessions) ? Math.max(1, Math.floor(maxSessions)) : MAX_SESSIONS
  /** @type {Map<string, SessionState>} */
  const sessions = new Map()
  /** @type {Map<string, RunBucket>} */
  const progress = new Map()
  /** @type {Map<string, SeedCursor>} */
  const seedCursors = new Map()
  /** Last committed seed-cursor sequence per session. Recovery must not roll this back. */
  /** @type {Map<string, number>} */
  const seedCommitSeq = new Map()
  /** Next seed-cursor sequence to issue per session. */
  /** @type {Map<string, number>} */
  const seedIssueSeq = new Map()
  /** @type {Map<string, Map<string, ExecutionMeta>>} */
  const executions = new Map()
  /** @type {Map<string, () => void>} */
  const sessionTools = new Map()
  /** @type {Map<string, ReturnType<typeof setTimeout>>} */
  const persistTimers = new Map()
  /**
   * Queue numbers restart with the ComfyUI process. The generation is the
   * process currently issuing numbers; `high` is the largest `|number|` it
   * has issued.
   * @type {{ id: number, base: number | undefined, high: number }}
   */
  let generation = { id: 0, base: undefined, high: 0 }

  /**
   * The record the tools read, or undefined before the first sync.
   * @param {string} sessionId - the session to look up.
   * @returns {SessionState | undefined} its record.
   */
  function get(sessionId) {
    return sessions.get(sessionId)
  }

  /**
   * Drop the oldest idle sessions once the map passes its bound. A session
   * that just synced, has tools registered, has a debounced write pending or
   * is pinned (the desk canvas) is never dropped: evicting it would lose work
   * or cut off an active agent. When every record is protected the map may
   * stay over the bound until a later sync.
   * @param {string} keepSessionId - the session that just entered the map.
   */
  function evictSessions(keepSessionId) {
    if (sessions.size <= sessionLimit) return
    /** @type {Array<[string, SessionState]>} */
    const candidates = []
    for (const [sessionId, state] of sessions) {
      if (sessionId === keepSessionId) continue
      if (sessionTools.has(sessionId)) continue
      if (persistTimers.has(sessionId)) continue
      if (isPinned(sessionId)) continue
      candidates.push([sessionId, state])
    }
    candidates.sort((left, right) => (left[1].updatedAt ?? 0) - (right[1].updatedAt ?? 0))
    for (const [sessionId] of candidates) {
      if (sessions.size <= sessionLimit) break
      sessions.delete(sessionId)
      progress.delete(sessionId)
      executions.delete(sessionId)
      seedCursors.delete(sessionId)
      seedCommitSeq.delete(sessionId)
      seedIssueSeq.delete(sessionId)
      releaseCommands(sessionId)
    }
  }

  /**
   * Insert a record loaded from storage, as if its panel had synced it.
   * @param {PersistedSession} record - the stored session.
   */
  function restore(record) {
    sessions.set(record.sessionId, stateFromRecord(record))
    evictSessions(record.sessionId)
  }

  /**
   * Fold one `/api/comfyui/state` body into the session record.
   *
   * @param {string} sessionId - the session that synced.
   * @param {StateSyncBody} body - the parsed bridge body.
   * @returns {{ ok: true, accepted: boolean, reason?: string, state: SessionState } | { ok: false, error: string }} the current record and whether this snapshot was accepted, or why the body was refused.
   */
  function sync(sessionId, body) {
    // View-only canvas state (zoom/pan) is not an edit; drop it before the
    // content comparison so a scroll or resize cannot bump the revision.
    const workflow = isObject(body?.workflow) ? stripViewState(body.workflow) : null
    const prompt = isObject(body?.prompt) ? body.prompt : null
    if (workflow === null) return { ok: false, error: 'workflow must be an object' }
    const previous = sessions.get(sessionId)
    const incoming = Number.isSafeInteger(body?.revision) ? body.revision : 0
    // A slower push can finish after a newer one. The panel stamps each
    // snapshot when it starts, so an older stamp must not replace the graph
    // the newer push already stored — the page will not send it again.
    const pushedAt = typeof body?.pushedAt === 'number' && Number.isFinite(body.pushedAt) ? body.pushedAt : null
    if (previous !== undefined && pushedAt !== null && previous.pushedAt != null && pushedAt < previous.pushedAt) {
      return { ok: true, accepted: false, reason: 'stale', state: previous }
    }
    // Edit rights and mirror writes share one holder. A later snapshot from a
    // window that already lost edit rights must not overwrite the mirror the
    // current editor is syncing. When no holder exists yet (first sync before
    // any command poll), accept the snapshot so a single window still works.
    const holder = previous?.connectionId ?? null
    const syncConnection = typeof body?.connectionId === 'string' && body.connectionId.length > 0
      ? body.connectionId
      : null
    // Omit connectionId (older clients / tests) keeps pushedAt-only ordering.
    if (previous !== undefined && holder !== null && syncConnection !== null && syncConnection !== holder) {
      return { ok: true, accepted: false, reason: 'not_editor', state: previous }
    }
    // The panel reports the name its editor would save under, but only when
    // that name changed: a canvas whose frontend has no file yet sends no
    // `name`, and the Host must keep the name a tool gave the session rather
    // than clear it on every quiet re-sync.
    let name = previous?.name ?? null
    let nameSource = previous?.nameSource ?? null
    if (body?.name !== undefined) {
      if (body.name === null) {
        name = null
        nameSource = null
      } else {
        const requested = validWorkflowName(body.name)
        if (requested === null) {
          const raw = typeof body.name === 'string' ? body.name : ''
          // An empty name is a client bug. A long editor file name arrives as
          // both `name` and `file`. Keep the graph even if its label is too long.
          if (raw.trim().length === 0) return { ok: false, error: 'name must be 1-80 characters without control characters' }
        } else {
          name = requested
          nameSource = 'file'
        }
      }
    }
    // The panel reports the file the editor has open on every sync. A name that
    // came from a file stops describing the canvas as soon as the editor no
    // longer holds that file — the frontend fell back to a default graph, or the
    // user closed it — so the name goes with it. A name a workflow tool gave
    // this canvas survives: a tool names the canvas, not a file.
    if (body?.file !== undefined) {
      if (body.file === null) {
        if (nameSource === 'file') {
          name = null
          nameSource = null
        }
      } else {
        const file = validWorkflowName(body.file)
        if (file === null) {
          const raw = typeof body.file === 'string' ? body.file : ''
          // A file path can exceed the session label limit.
          if (raw.trim().length === 0) return { ok: false, error: 'file must be 1-80 characters without control characters' }
        } else {
          name = file
          nameSource = 'file'
        }
      }
    }
    const renamed = name !== (previous?.name ?? null)
    let semantic = sanitizeSemantic(body?.semantic)
    // A projection that sees no nodes while the raw workflow has some comes
    // from a frontend whose live-node layout this client does not recognize;
    // prefer the raw fallback over claiming the graph is empty.
    if (semantic !== null && semantic.nodes.length === 0
      && Array.isArray(workflow.nodes) && workflow.nodes.length > 0) {
      semantic = null
    }
    // The panel re-syncs on a timer even when nothing changed. Compare content
    // so `revision` means "a change was synced" and idle re-syncs stay cheap.
    const signature = JSON.stringify([workflow, prompt, semantic])
    const changed = previous === undefined || previous.signature !== signature
    const tabs = body?.tabs === undefined ? (previous?.tabs ?? []) : sanitizeTabs(body.tabs)
    /** @type {SessionState} */
    const state = {
      workflow,
      prompt,
      semantic,
      signature,
      graphSignature: graphSignatureOf(workflow),
      // The name is metadata, not graph content: it never bumps the revision,
      // because renaming a workflow does not change what the model reads.
      name,
      nameSource,
      // Which socket the embedded frontend is listening on. Execution events
      // only reach the client that queued the prompt, so a run the model
      // starts has to use the panel's id or it never shows up in the UI.
      // Kept in memory only: it changes with the page, not with the workflow.
      clientId: sanitizeClientId(body?.clientId) ?? previous?.clientId ?? null,
      // Open tabs follow the page the same way. A sync without the field — an
      // older panel, or a body built before the list existed — keeps the last
      // list instead of blanking it.
      tabs,
      activeTabId: activeTabIdOf(tabs),
      // Edit rights follow the panel that is polling; sync does not invent them.
      connectionId: previous?.connectionId ?? null,
      pushedAt: pushedAt ?? previous?.pushedAt ?? null,
      // The panel's counter restarts with the page while the Host may hold a
      // higher persisted revision; keep the descriptive revision monotonic.
      revision: changed
        ? Math.max(incoming, (previous?.revision ?? 0) + 1)
        : (previous?.revision ?? incoming),
      nodes: Array.isArray(workflow.nodes) ? workflow.nodes.length : 0,
      links: Array.isArray(workflow.links) ? workflow.links.length : 0,
      types: Array.isArray(workflow.nodes)
        ? [...new Set(workflow.nodes.map(node => node?.type).filter(type => typeof type === 'string'))].slice(0, 64)
        : [],
      updatedAt: changed ? Date.now() : (previous?.updatedAt ?? Date.now()),
    }
    sessions.set(sessionId, state)
    evictSessions(sessionId)
    if (changed || renamed) schedulePersist(sessionId)
    return { ok: true, accepted: true, state }
  }

  /**
   * Adopt a name a tool gave the canvas, and persist it.
   * @param {string} sessionId - the session to rename.
   * @param {string} name - the validated name.
   */
  function rename(sessionId, name) {
    const state = sessions.get(sessionId)
    if (state === undefined) return
    state.name = name
    state.nameSource = 'tool'
    schedulePersist(sessionId)
  }

  /**
   * Remember which panel connection currently holds edit rights for a session.
   *
   * Polling is the source of truth: the newest live connection replaces the
   * previous one. A null clears the claim when the channel forgets the session.
   * @param {string} sessionId - the session whose panel is polling.
   * @param {string | null} connectionId - the connection id, or null to clear.
   */
  function setConnectionId(sessionId, connectionId) {
    const state = sessions.get(sessionId)
    if (state === undefined) return
    state.connectionId = typeof connectionId === 'string' && connectionId.length > 0
      ? connectionId
      : null
  }

  /** Debounced persistence: the panel syncs about once per second while editing. */
  function schedulePersist(sessionId) {
    if (persistTimers.has(sessionId)) return
    persistTimers.set(sessionId, setTimeout(() => {
      persistTimers.delete(sessionId)
      const state = sessions.get(sessionId)
      if (state === undefined) return
      void Promise.resolve()
        .then(() => persist(sessionId, state))
        .catch(error => logger?.warn(`dsh-comfyui: could not persist ${sessionId}: ${String(error)}`))
    }, 1500))
  }

  /**
   * @param {PersistedSession} record - a stored session.
   * @returns {SessionState} the in-memory record it becomes.
   */
  function stateFromRecord(record) {
    const workflow = record.workflow
    const prompt = record.prompt ?? null
    const semantic = sanitizeSemantic(record.semantic)
    return {
      workflow,
      prompt,
      semantic,
      signature: JSON.stringify([workflow, prompt, semantic]),
      graphSignature: graphSignatureOf(workflow),
      name: typeof record.name === 'string' ? record.name : null,
      // Records written before this field existed carry no source, and an
      // unknown source must never be cleared automatically.
      nameSource: record.nameSource === 'file' || record.nameSource === 'tool' ? record.nameSource : null,
      // Not persisted: tabs belong to the page that reported them, and the
      // next sync replaces this list.
      tabs: [],
      activeTabId: null,
      connectionId: null,
      revision: record.revision,
      pushedAt: null,
      nodes: Array.isArray(workflow.nodes) ? workflow.nodes.length : 0,
      links: Array.isArray(workflow.links) ? workflow.links.length : 0,
      types: Array.isArray(workflow.nodes)
        ? [...new Set(workflow.nodes.map(node => node?.type).filter(type => typeof type === 'string'))].slice(0, 64)
        : [],
      updatedAt: record.updatedAt,
    }
  }

  /**
   * @param {string} sessionId - the session that synced the editor.
   * @param {unknown} clientId - the socket identified by an upstream queue or history entry.
   */
  function isPanelClient(sessionId, clientId) {
    if (typeof clientId !== 'string' || sessions.get(sessionId)?.clientId !== clientId) return false
    for (const [otherId, state] of sessions) {
      if (otherId !== sessionId && state.clientId === clientId) return false
    }
    return true
  }

  /** @param {string} sessionId */
  function runBucket(sessionId) {
    let bucket = progress.get(sessionId)
    if (bucket === undefined) {
      bucket = { latest: null, runs: new Map(), hostRuns: new Map(), submission: null }
      progress.set(sessionId, bucket)
    }
    return bucket
  }

  /**
   * Capture the process generation before a prompt request is sent.
   * @returns {SubmissionTicket} the counter a later response must be stamped with.
   */
  function beginSubmission() {
    return { generationId: generation.id, base: generation.base, highAtStart: generation.high }
  }

  /**
   * Assign the process `base` for one submission.
   *
   * A response that was already in flight keeps the generation it started in,
   * even when its queue number is lower than one recorded while it waited.
   * A number that goes backwards after that high water was already visible is
   * a new ComfyUI process: its `base` is this submission's own time, so it
   * sorts after the previous process instead of losing to a stale number.
   * @param {SubmissionOrder} order - host stamp plus whatever ComfyUI returned.
   * @param {SubmissionTicket} [ticket] - taken at send time; observations omit it.
   * @returns {SubmissionOrder} the order, with `base` set.
   */
  function stampOrder(order, ticket) {
    const number = typeof order.number === 'number' && Number.isFinite(order.number) ? order.number : null
    const abs = number === null ? null : Math.abs(number)
    const time = order.createdAt ?? order.at
    if (order.createdAt !== undefined && generation.base !== undefined && order.createdAt < generation.base) {
      return { ...order, number, base: order.createdAt }
    }
    if (ticket !== undefined && order.createdAt === undefined && generation.id > 1 && ticket.generationId < generation.id) {
      return { ...order, number, base: ticket.base ?? order.at }
    }
    if (generation.base === undefined) {
      generation = { id: 1, base: time, high: abs ?? 0 }
    } else if (abs !== null && abs > generation.high) {
      generation.high = abs
    } else if (ticket !== undefined && abs !== null && abs < generation.high
      && ticket.generationId === generation.id && ticket.highAtStart >= generation.high) {
      generation = { id: generation.id + 1, base: time, high: abs }
    }
    return { ...order, number, base: generation.base }
  }

  /**
   * @param {string} sessionId - the owning session.
   * @param {string} promptId - the accepted or first verified prompt.
   * @param {SubmissionOrder} order - submission metadata from ComfyUI when available.
   * @param {SubmissionTicket} [ticket] - present when this Host sent the prompt.
   */
  function noteSubmission(sessionId, promptId, order, ticket) {
    const stamped = stampOrder(order, ticket)
    const bucket = runBucket(sessionId)
    const previous = bucket.submission
    if (previous === null || submissionOrder(stamped, previous.order) >= 0) {
      bucket.submission = { promptId, order: stamped }
    }
    return stamped
  }

  /**
   * Fold one verified panel event into the run record.
   * @param {string} sessionId - the owning session.
   * @param {PanelEvent} event - a normalized event.
   */
  function recordEvent(sessionId, event) {
    const bucket = runBucket(sessionId)
    if (event.promptId === null) {
      bucket.latest = event
      return
    }
    const host = bucket.hostRuns.get(event.promptId)
    if (host !== undefined && SETTLED_RUN_STATUSES.has(host.status)) return
    const previous = bucket.runs.get(event.promptId)
    if (previous !== undefined && PANEL_TERMINAL_STATUSES.has(previous.status)) return
    const status = event.kind === 'execution_success' ? 'success'
      : event.kind === 'execution_error' ? 'error'
        : event.kind === 'execution_interrupted' ? 'interrupted' : 'running'
    bucket.latest = event
    rememberRun(bucket, bucket.runs, {
      promptId: event.promptId,
      status,
      startedAt: previous?.startedAt ?? (status === 'running' ? event.at : null),
      updatedAt: event.at,
      node: event.kind === 'executing' ? event.node : (event.node ?? previous?.node ?? null),
      value: event.kind === 'progress' ? event.value : (status === 'success' ? null : (previous?.value ?? null)),
      max: event.kind === 'progress' ? event.max : (status === 'success' ? null : (previous?.max ?? null)),
      error: status === 'error' ? event.error : null,
    })
  }

  /**
   * @param {string} sessionId - the owning session.
   * @param {RunRecord} record - the tracker's current record.
   */
  function mergeRun(sessionId, record) {
    const bucket = runBucket(sessionId)
    rememberRun(bucket, bucket.hostRuns, record)
  }

  /**
   * @param {string} sessionId - the session to read.
   * @returns {{ latest: PanelEvent | null, run: RunRecord | null }} the last accepted panel event and the newest submission's state.
   */
  function latestRun(sessionId) {
    const bucket = progress.get(sessionId)
    const promptId = bucket?.submission?.promptId
    return { latest: bucket?.latest ?? null, run: promptId === undefined ? null : runFor(sessionId, promptId) }
  }

  /**
   * @param {string} sessionId - the session to read.
   * @param {string} promptId - the run to look up.
   * @returns {RunRecord | null} the strongest state observed for the prompt.
   */
  function runFor(sessionId, promptId) {
    const bucket = progress.get(sessionId)
    const panel = bucket?.runs.get(promptId) ?? null
    const host = bucket?.hostRuns.get(promptId) ?? null
    if (panel === null || host === null) return panel ?? host
    if (SETTLED_RUN_STATUSES.has(host.status)) {
      return {
        ...host,
        startedAt: panel.startedAt ?? host.startedAt,
        node: host.node ?? panel.node,
        value: host.status === 'completed' ? null : panel.value,
        max: host.status === 'completed' ? null : panel.max,
      }
    }
    if (host.status === 'lost' && !PANEL_TERMINAL_STATUSES.has(panel.status)) return host
    return { ...panel, startedAt: panel.startedAt ?? host.startedAt, observation: host.observation }
  }

  /**
   * The seed walk this session's runs continue from.
   *
   * Returned as a copy: a prompt ComfyUI rejects must not advance the walk, so
   * the run commits it only after the queue accepts the prompt.
   * @param {string} sessionId - the session whose walk to read.
   * @returns {SeedCursor} a copy of the per-node cursors.
   */
  function seedCursor(sessionId) {
    const existing = seedCursors.get(sessionId)
    return new Map(existing ?? [])
  }

  /**
   * Issue the next seed-cursor commit sequence for this session.
   * Call inside the per-session submit lock before computing seeds so recovery
   * can tell an older submission from a later successful one.
   * @param {string} sessionId
   * @returns {number}
   */
  function allocateSeedCommitSeq(sessionId) {
    const next = (seedIssueSeq.get(sessionId) ?? 0) + 1
    seedIssueSeq.set(sessionId, next)
    return next
  }

  /**
   * @param {string} sessionId - the session whose walk advanced.
   * @param {SeedCursor} cursor - the cursor the accepted run produced.
   * @param {number} [seq] - submission sequence; a lower seq than the last commit is ignored.
   * @returns {boolean} whether the cursor was stored.
   */
  function commitSeedCursor(sessionId, cursor, seq) {
    if (typeof seq === 'number' && Number.isFinite(seq)) {
      const last = seedCommitSeq.get(sessionId) ?? 0
      if (seq < last) return false
      seedCommitSeq.set(sessionId, seq)
    }
    seedCursors.set(sessionId, cursor)
    return true
  }

  /**
   * Remember the parameters actually submitted for a Host-queued run.
   * In-memory for this agent lifetime; cleared with release().
   * @param {string} sessionId
   * @param {string} promptId
   * @param {ExecutionMeta} meta
   */
  function noteExecution(sessionId, promptId, meta) {
    let byPrompt = executions.get(sessionId)
    if (byPrompt === undefined) {
      byPrompt = new Map()
      executions.set(sessionId, byPrompt)
    }
    byPrompt.set(promptId, { ...meta })
  }

  /**
   * @param {string} sessionId
   * @param {string} promptId
   * @returns {ExecutionMeta | null}
   */
  function executionFor(sessionId, promptId) {
    return executions.get(sessionId)?.get(promptId) ?? null
  }

  /**
   * Remember how to dispose the tools and digest registered on this session's
   * agent.
   * @param {string} sessionId - the session the tools belong to.
   * @param {() => void} dispose - the disposer that unregisters them.
   */
  function trackTools(sessionId, dispose) {
    sessionTools.set(sessionId, dispose)
  }

  /**
   * @param {string} sessionId - the session to ask about.
   * @returns {boolean} whether tools are already registered for it.
   */
  function hasTools(sessionId) {
    return sessionTools.has(sessionId)
  }

  /**
   * Forget the per-agent state of a session.
   *
   * DSH disposes an agent on clear and compaction too, and the same session id
   * comes back with a fresh agent. The canvas and its seed walk survive in
   * `sessions` and the seed maps so the restored workflow stays readable and a
   * later run continues from the seeds already generated instead of repeating
   * them. The run record, execution metadata, tool registration and whatever
   * the old panel was holding must not outlive the agent that owned them.
   *
   * The disposers themselves are not called here: the agent's own context tears
   * its registrations down, and calling them twice would unregister a fresh
   * agent's tools.
   *
   * @param {string} sessionId - the session whose agent was disposed.
   */
  function release(sessionId) {
    sessionTools.delete(sessionId)
    progress.delete(sessionId)
    executions.delete(sessionId)
    releaseCommands(sessionId)
  }

  /**
   * Flush pending writes and unregister every tool set the Host still owns.
   * A failed write is reported and never stops the Host from closing.
   * @returns {Promise<void>} resolves after every pending write has settled.
   */
  async function close() {
    while (persistTimers.size > 0) {
      const entry = persistTimers.entries().next().value
      if (entry === undefined) break
      const [sessionId, timer] = entry
      persistTimers.delete(sessionId)
      clearTimeout(timer)
      const state = sessions.get(sessionId)
      if (state === undefined) continue
      try {
        await persist(sessionId, state)
      } catch (error) {
        logger?.warn(`comfyui session ${sessionId} could not be saved on close: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    const disposers = [...sessionTools.values()]
    sessionTools.clear()
    for (const dispose of disposers) dispose()
  }

  return {
    get,
    restore,
    sync,
    setConnectionId,
    rename,
    isPanelClient,
    beginSubmission,
    noteSubmission,
    latestSubmission: sessionId => progress.get(sessionId)?.submission ?? null,
    recordEvent,
    mergeRun,
    latestRun,
    runFor,
    seedCursor,
    allocateSeedCommitSeq,
    commitSeedCursor,
    noteExecution,
    executionFor,
    trackTools,
    hasTools,
    release,
    close,
  }
}

/**
 * `number` is ComfyUI's submission sequence. A front-of-queue prompt uses its
 * negative value, and the counter restarts when the process does. `base` is a
 * millisecond origin shared by one process, so numbers still order concurrent
 * out-of-order responses, while a later base beats a stale high number.
 * When an editor run supplies `create_time`, compare it with the other run's
 * submission time if needed. This also orders an editor run submitted after
 * a restart that the Host has not yet seen through its own `/prompt` call.
 * @param {SubmissionOrder} a
 * @param {SubmissionOrder} b
 */
export function submissionOrder(a, b) {
  if (a.base !== undefined && b.base !== undefined && a.base !== b.base) {
    return a.base - b.base
  }
  if (a.createdAt !== undefined || b.createdAt !== undefined) {
    const elapsed = (a.createdAt ?? a.at) - (b.createdAt ?? b.at)
    if (elapsed !== 0) return elapsed
  }
  if (a.number !== null && b.number !== null && a.number !== b.number) {
    return Math.abs(a.number) - Math.abs(b.number)
  }
  return a.at - b.at
}

/**
 * @param {RunBucket} bucket
 * @param {Map<string, RunRecord>} records
 * @param {RunRecord} record
 */
function rememberRun(bucket, records, record) {
  records.set(record.promptId, record)
  if (records.size <= 20) return
  const oldest = [...records.keys()].find(id => id !== bucket.submission?.promptId)
  if (oldest !== undefined) records.delete(oldest)
}

/**
 * Validate a workflow name without throwing.
 *
 * The bridge accepts one from the panel on every sync, where an unusable value
 * is a client bug rather than a tool-call error, so the check is shared with
 * the saved-workflow tools instead of duplicated.
 * @param {unknown} value - the requested name.
 * @returns {string | null} the trimmed name, or null when it is not usable.
 */
export function validWorkflowName(value) {
  if (typeof value !== 'string') return null
  const name = value.trim()
  if (name.length === 0 || name.length > 80) return null
  if (/[\u0000-\u001f\u007f]/u.test(name)) return null
  return name
}

/** A ComfyUI socket id (hex uuid, or the panel's own), when it looks like one. */
function sanitizeClientId(value) {
  return typeof value === 'string' && /^[0-9a-z]{8,64}$/i.test(value) ? value : null
}

/**
 * Reduce the panel's tab list to the fields the Host reads.
 *
 * The list is page state, not graph content: a malformed entry is dropped
 * rather than failing the sync, because losing a tab listing must never cost
 * the workflow beside it. At most 64 tabs survive, which is far past what a
 * person opens and short enough to stay out of a status reply's way.
 * @param {unknown} value - the `tabs` field a panel sent.
 * @returns {TabRecord[]} the usable tabs, in the order they arrived.
 */
/**
 * Path of the tab marked active, when the list has one.
 * @param {TabRecord[]} tabs
 * @returns {string | null}
 */
export function activeTabIdOf(tabs) {
  if (!Array.isArray(tabs)) return null
  const active = tabs.find(tab => tab.active === true)
  return typeof active?.path === 'string' && active.path.length > 0 ? active.path : null
}

export function sanitizeTabs(value) {
  if (!Array.isArray(value)) return []
  const tabs = []
  for (const entry of value.slice(0, 64)) {
    if (!isObject(entry)) continue
    const path = typeof entry.path === 'string' ? entry.path.trim() : ''
    if (path.length === 0 || path.length > 200) continue
    const name = validWorkflowName(entry.name) ?? null
    tabs.push({
      name,
      path,
      temporary: entry.temporary === true,
      modified: entry.modified === true,
      active: entry.active === true,
    })
  }
  return tabs
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
