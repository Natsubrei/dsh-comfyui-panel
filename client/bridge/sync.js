/** Host graph sync loop driven by an EditorAdapter-like view. */
/**
 * The sync loop with no browser around it.
 *
 * A push used to mix serialization, the camera strip, the generation
 * guard, the name rule, prompt conversion, the POST body, revision
 * adoption and React state updates. Everything but the transport and the
 * rendering lives here, so the same decisions run against a fake editor
 * and a fake `post` in test/client/sync-loop.mjs.
 *
 * Snapshot consistency: before and after capturing the UI workflow and the
 * API prompt, the active tab and normalized workflow are compared. A change
 * mid-capture retries a limited number of times. An unstable snapshot is
 * discarded and the next tick retries, even if the graph changed back.
 *
 * Mixed sync: forced pushes (AI edit, tab switch, live read, 30s full sync)
 * run immediately. Ordinary change detection from the 1.2s poll is debounced
 * so continuous parameter edits coalesce into one post.
 * @param {object} options - the loop's collaborators.
 * @param {string | null | undefined} options.sessionId - the session every push reports under; a missing id posts nothing.
 * @param {() => any | null} options.editor - returns the adapter for the editor to sync now, or null before the panel has booted it.
 * @param {(payload: any) => Promise<any | null>} options.post - sends one state body and resolves to its parsed response, or null when the body cannot be parsed.
 * @param {() => number} options.now - the clock for the last-sync stamp.
 * @param {() => void} [options.onPost] - called once a push decides to post, so the caller can show its pending state. A superseded push does not call it.
 * @param {() => string} [options.bridgeError] - the message for a push whose editor exposes no graph.
 * @param {() => boolean} [options.allow] - when false, a push posts nothing and does not read the editor. The canvas is moving between sessions.
 * @param {(() => string | null | undefined) | string | null | undefined} [options.connectionId] - the panel connection id sent with each sync so the Host can refuse snapshots from a non-editor window.
 * @param {number} [options.debounceMs] - delay before posting a non-forced change (default 400). Use 0 in unit tests that expect an immediate post.
 * @param {number} [options.snapshotRetries] - max capture attempts when the tab or graph moves mid-capture (default 3).
 * @param {(fn: () => void, ms: number) => any} [options.setTimer] - injectable timer for debounce tests.
 * @param {(handle: any) => void} [options.clearTimer] - injectable timer cancellation.
 * @returns {{push: (force?: boolean) => Promise<any>, snapshot: () => any, reset: () => void, adopt: (name: string) => void, settled: () => Promise<any>, setEditing: (isEditor: boolean) => void, owesHost: () => boolean}}
 *   `push` reports the decision; `snapshot` reads what the last successful
 *   push left; `reset` forgets the signature and names, as an iframe reload
 *   must; `adopt` remembers a name the panel itself put into the editor so
 *   the next push does not report it as a user rename; `settled` waits for
 *   the newest push that decided to post.
 */
export function createSync({
  sessionId, editor, post, now, onPost, bridgeError, allow,
  connectionId,
  debounceMs = 400,
  snapshotRetries = 3,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = handle => clearTimeout(handle),
}) {
  let revision = 0
  let pushSeq = 0
  let lastJson = ''
  /** The tab list travels outside the graph, so it needs its own signature. */
  let lastTabsJson = ''
  let lastClientId = null
  /** @type {string | null | undefined} */
  let lastEditorName
  /** @type {string | null | undefined} */
  let lastHostName
  /**
   * A Host name the editor does not carry yet. Retried on a backoff so a file
   * that appears in userdata a moment after the Host named the session is
   * still adopted without polling userdata on every quiet tick.
   * @type {{ name: string, tries: number, nextAt: number } | null}
   */
  let pendingAdopt = null
  /** @type {string | null} */
  let displayName = null
  let lastNodes = 0
  let lastLinks = 0
  let lastTabs = 0
  let lastAt = 0
  /** True after the Host rejected a snapshot because this window is not the editor. */
  let owedToHost = false
  /** Set only by a command poll. The panel's initial view-only flag is not confirmation. */
  let confirmedEditor = false
  let catchUpScheduled = false
  let catchUpRunning = false
  /**
   * Bumped only by a push that will try to post (and by `reset`). A quiet tick
   * must not take a number: it would cancel an in-flight post that the Host is
   * about to accept, and the next tick would then see no change.
   */
  let generation = 0
  /**
   * Bumped by `reset()` only. A push from before a session switch or iframe
   * reload must not report its result (or clear signatures) into the new editor
   * or the new session's loop.
   */
  let epoch = 0
  /**
   * The newest push that has decided to post. An older call waits for this
   * instead of reporting failure while that newer snapshot is on its way.
   * @type {Promise<any>}
   */
  let latest = Promise.resolve({ posted: false })
  /** @type {any} */
  let debounceHandle = null
  /** @type {{ promise: Promise<any>, resolve: (value: any) => void, reject: (error: unknown) => void } | null} */
  let debounceWait = null

  /**
   * What the last successful sync left behind, for a caller that has no
   * state of its own.
   * @returns {{revision: number, name: string | null, nodes: number, links: number, tabs: number, at: number}} the remembered snapshot.
   */
  function snapshot() {
    return { revision, name: displayName, nodes: lastNodes, links: lastLinks, tabs: lastTabs, at: lastAt }
  }

  /**
   * Forget the last signature and both names, so the next push reports them
   * again. A reloaded editor is a different editor, even when its
   * autosaved graph serializes the same.
   * @returns {void}
   */
  function reset() {
    epoch += 1
    generation += 1
    const skipped = { posted: false, ...snapshot(), hostRevision: null }
    dropDebounce(skipped)
    latest = Promise.resolve(skipped)
    owedToHost = false
    confirmedEditor = false
    catchUpScheduled = false
    catchUpRunning = false
    lastJson = ''
    lastTabsJson = ''
    lastEditorName = undefined
    lastHostName = undefined
    pendingAdopt = null
  }

  /**
   * Remember a name the panel bound into the editor's tab, so the next push
   * does not report the panel's own rename as one the user just made.
   * @param {string} name - the name the editor now carries.
   * @returns {void}
   */
  function adopt(name) {
    lastEditorName = name
    if (pendingAdopt !== null && pendingAdopt.name === name) pendingAdopt = null
  }

  /**
   * Track whether the editor still needs to adopt the Host's current name.
   * @param {string | null} editorName - the name the editor carries now.
   * @param {string | null | undefined} hostName - the last name the Host reported.
   * @returns {{ name: string, tries: number, nextAt: number } | null}
   */
  function noteEditorName(editorName, hostName) {
    if (typeof hostName !== 'string' || hostName.length === 0 || editorName === hostName) {
      pendingAdopt = null
    } else if (pendingAdopt === null || pendingAdopt.name !== hostName) {
      pendingAdopt = { name: hostName, tries: 0, nextAt: 0 }
    }
    return pendingAdopt
  }

  /**
   * Whether a value is a plain object whose JSON form keeps its own keys.
   * The prototype chain is checked instead of comparing against this realm's
   * `Object.prototype`: an iframe's workflow objects come from another realm,
   * and they must stay on the non-cloning fast path.
   */
  function isPlainObject(value) {
    if (value === null || typeof value !== 'object') return false
    const proto = Object.getPrototypeOf(value)
    return proto === null || Object.getPrototypeOf(proto) === null
  }

  /** Deep-clone + strip the camera stamp; fallback for exotic `extra` objects. */
  function normalizeClonedWorkflow(workflow) {
    const clone = JSON.parse(JSON.stringify(workflow))
    const extra = clone?.extra
    if (extra !== null && typeof extra === 'object' && !Array.isArray(extra)) {
      delete extra.ds
      if (Object.keys(extra).length === 0) delete clone.extra
    }
    return clone
  }

  /**
   * Strip the camera stamp so zoom/pan is not an edit, without mutating or
   * deep-cloning the editor's workflow. The common path copies only the top
   * level (and `extra`) when `extra.ds` or an empty `extra` has to go; the
   * caller still serializes the full graph once for its signature.
   */
  function normalizeWorkflow(workflow) {
    const extra = workflow?.extra
    if (extra === null || typeof extra !== 'object' || Array.isArray(extra)) return workflow
    // Exotic objects (`Date`, a `toJSON`, ...) keep the old JSON-round-trip rules.
    if (!isPlainObject(extra) || typeof extra.toJSON === 'function') return normalizeClonedWorkflow(workflow)
    const entries = Object.entries(extra)
    const kept = entries.filter(([key, value]) =>
      key !== 'ds' && typeof value !== 'undefined'
      && typeof value !== 'function' && typeof value !== 'symbol')
    if (kept.length === entries.length && kept.length > 0) return workflow
    if (kept.length === 0) {
      const { extra: _dropped, ...rest } = workflow
      return rest
    }
    // Define data properties safely so an own `__proto__` key survives as a
    // key instead of mutating the copy's prototype.
    const nextExtra = Object.fromEntries(kept)
    return { ...workflow, extra: nextExtra }
  }

  /** Read the workflow once and return its camera-stripped JSON signature. */
  function workflowSignature(view) {
    return JSON.stringify(normalizeWorkflow(view.serialize()))
  }

  /**
   * Capture UI workflow + API prompt with a before/after consistency check.
   * @param {any} view
   * @param {number} started
   */
  async function captureConsistent(view, started) {
    const attempts = Math.max(1, snapshotRetries)
    let beforeSignature = null
    for (let attempt = 0; attempt < attempts; attempt++) {
      const tabBefore = typeof view.activeTabId === 'function' ? view.activeTabId() : null
      if (beforeSignature === null) beforeSignature = workflowSignature(view)
      const selection = view.selection()
      const editorName = view.name()
      const tabs = view.tabs()
      const tabsJson = JSON.stringify(tabs)
      const clientId = view.clientId()
      let semantic = null
      try {
        semantic = view.project()
      } catch {
        // A projection failure must not block the raw workflow sync.
      }
      let prompt = null
      try {
        const converted = await view.toPrompt()
        prompt = converted?.output ?? null
      } catch {
        // A graph that cannot be converted yet still syncs.
      }
      if (started !== generation || allow?.() === false) return null
      const tabAfter = typeof view.activeTabId === 'function' ? view.activeTabId() : null
      const afterSignature = workflowSignature(view)
      if (tabBefore !== tabAfter || beforeSignature !== afterSignature) {
        // Start the next attempt from the state just checked instead of
        // serializing the same graph again.
        beforeSignature = afterSignature
        continue
      }
      // Parse the signature already computed for the check: the posted payload
      // is a detached snapshot with no second deep clone of the graph.
      const workflow = JSON.parse(beforeSignature)
      const json = `${beforeSignature}|${selection.join(',')}`
      return { workflow, prompt, editorName, tabs, clientId, semantic, json, tabsJson, attempts: attempt + 1 }
    }
    return null
  }

  function clearDebounce() {
    if (debounceHandle !== null) {
      clearTimer(debounceHandle)
      debounceHandle = null
    }
  }

  /**
   * Post one editor snapshot to the Host unless it is unchanged.
   * @param {boolean} [force] - post even when the graph and the name are unchanged.
   * @returns {Promise<any>} `{posted, revision, name, nodes, links, at, adoptName}`.
   */
  /**
   * Whether the editor differs from the last posted signature without posting.
   * @returns {boolean}
   */
  function adoptRetryDueNow() {
    const pending = noteEditorName(lastEditorName, lastHostName)
    return pending !== null && pending.tries > 0 && now() >= pending.nextAt
  }

  function hasPendingChange() {
    if (adoptRetryDueNow()) return true
    const view = editor()
    if (view === null || view === undefined) return false
    const graph = view.graph()
    if (graph === null || graph === undefined || typeof graph.serialize !== 'function') return false
    const clientId = view.clientId()
    if (clientId !== lastClientId) return true
    const signature = workflowSignature(view)
    const selection = view.selection()
    const json = `${signature}|${selection.join(',')}`
    const editorName = view.name()
    const tabsJson = JSON.stringify(view.tabs())
    const firstSync = lastEditorName === undefined
    const renamed = firstSync ? editorName !== null : lastEditorName !== editorName
    return json !== lastJson || renamed || tabsJson !== lastTabsJson
  }

  function dropDebounce(result) {
    clearDebounce()
    if (debounceWait === null) return
    const waiter = debounceWait
    debounceWait = null
    waiter.resolve(result)
  }

  async function push(force = false) {
    if (sessionId === undefined || sessionId === null) return { posted: false, ...snapshot() }
    if (allow?.() === false) {
      const held = { posted: false, held: true, ...snapshot() }
      dropDebounce(held)
      return held
    }
    if (force || debounceMs <= 0) {
      clearDebounce()
      if (debounceWait !== null) {
        const waiter = debounceWait
        debounceWait = null
        const run = pushOnce(force)
        run.then(waiter.resolve, waiter.reject)
        return run
      }
      return pushOnce(force)
    }
    // Quiet ticks must not wait out the debounce window.
    if (!hasPendingChange()) return { posted: false, ...snapshot() }
    return scheduleDebounced()
  }

  /**
   * Coalesce continuous non-forced changes into one post.
   * @returns {Promise<any>}
   */
  function scheduleDebounced() {
    if (debounceWait !== null) {
      clearDebounce()
      debounceHandle = setTimer(() => { void fireDebounce() }, debounceMs)
      return debounceWait.promise
    }
    /** @type {(value: any) => void} */
    let resolve = () => {}
    /** @type {(error: unknown) => void} */
    let reject = () => {}
    const promise = new Promise((res, rej) => {
      resolve = res
      reject = rej
    })
    debounceWait = { promise, resolve, reject }
    debounceHandle = setTimer(() => { void fireDebounce() }, debounceMs)
    return promise
  }

  async function fireDebounce() {
    debounceHandle = null
    const waiter = debounceWait
    debounceWait = null
    if (waiter === null) return
    if (allow?.() === false) {
      waiter.resolve({ posted: false, held: true, ...snapshot() })
      return
    }
    try {
      waiter.resolve(await pushOnce(false))
    } catch (error) {
      waiter.reject(error)
    }
  }

  /**
   * The body of one push, after the session check.
   * @param {boolean} force - post even when nothing changed.
   * @returns {Promise<any>} what the caller should render.
   */
  async function pushOnce(force) {
    const view = editor()
    if (view === null || view === undefined) throw new Error(bridgeError?.() ?? 'The editor is not ready')
    const graph = view.graph()
    if (graph === null || graph === undefined || typeof graph.serialize !== 'function') {
      throw new Error(bridgeError?.() ?? 'The editor is not ready')
    }
    // Fast path for unchanged non-forced pushes uses a sync serialize only.
    // Consistency retries and toPrompt run after `latest` is claimed.
    if (view.clientId() !== lastClientId) force = true
    const workflowPeekSignature = workflowSignature(view)
    const selectionPeek = view.selection()
    const jsonPeek = `${workflowPeekSignature}|${selectionPeek.join(',')}`
    const editorNamePeek = view.name()
    const tabsPeek = view.tabs()
    const tabsJsonPeek = JSON.stringify(tabsPeek)
    const firstSync = lastEditorName === undefined
    const renamedPeek = firstSync ? editorNamePeek !== null : lastEditorName !== editorNamePeek
    const adoptRetry = noteEditorName(editorNamePeek, lastHostName)
    const adoptRetryDue = adoptRetry !== null && adoptRetry.tries > 0 && now() >= adoptRetry.nextAt
    if (!force && !adoptRetryDue && jsonPeek === lastJson && !renamedPeek && tabsJsonPeek === lastTabsJson) {
      return { posted: false, ...snapshot() }
    }
    const started = ++generation
    const startedEpoch = epoch
    const pushedAt = now() * 1000 + (pushSeq % 1000)
    pushSeq += 1
    /** @type {(value: any) => void} */
    let finish = () => {}
    /** @type {(error: unknown) => void} */
    let fail = () => {}
    const run = new Promise((resolve, reject) => {
      finish = resolve
      fail = reject
    })
    // Claim `latest` before any await so `settled()` waits on this push.
    latest = run
    const latestView = async () => {
      if (epoch !== startedEpoch) return { posted: false, ...snapshot(), hostRevision: null }
      const result = await latest
      if (epoch !== startedEpoch) return { posted: false, ...snapshot(), hostRevision: null }
      return result
    }
    void send().then(finish, fail)
    return run

    async function send() {
      const captured = await captureConsistent(view, started)
      if (started !== generation) return latestView()
      if (allow?.() === false) return { posted: false, held: true, ...snapshot(), hostRevision: null }
      if (captured === null) {
        lastJson = ''
        lastTabsJson = ''
        return { posted: false, reason: 'unstable', ...snapshot(), hostRevision: null }
      }
      const { workflow, prompt, editorName, tabs, clientId: capturedClientId, semantic, json, tabsJson } = captured
      const renamed = lastEditorName === undefined ? editorName !== null : lastEditorName !== editorName
      // Re-check after capture: a debounced wait may have seen a change that
      // was undone before the post, or a forced push may still be unchanged.
      const adoptRetry = noteEditorName(editorName, lastHostName)
      const adoptRetryDue = adoptRetry !== null && adoptRetry.tries > 0 && now() >= adoptRetry.nextAt
      if (!force && !adoptRetryDue && capturedClientId === lastClientId && json === lastJson && !renamed && tabsJson === lastTabsJson) {
        return { posted: false, ...snapshot() }
      }
      lastClientId = capturedClientId
      lastJson = json
      lastTabsJson = tabsJson
      onPost?.()
      const nodes = Array.isArray(workflow.nodes) ? workflow.nodes.length : 0
      const links = Array.isArray(workflow.links) ? workflow.links.length : 0
      try {
        const syncConnectionId = typeof connectionId === 'function' ? connectionId() : connectionId
        const saved = await post({
          sessionId,
          workflow,
          prompt,
          semantic,
          // The Host compares content and can keep the same revision on a forced sync.
          revision: revision + 1,
          clientId: capturedClientId,
          file: editorName,
          pushedAt,
          tabs,
          ...(typeof syncConnectionId === 'string' && syncConnectionId.length > 0 ? { connectionId: syncConnectionId } : {}),
          ...(renamed && editorName !== null ? { name: editorName } : {}),
        })
        const savedRevision = Number.isSafeInteger(saved?.revision) && saved.revision >= 0 ? saved.revision : null
        const hostRevision = saved?.ok !== false && saved?.accepted === true ? savedRevision : null
        if (started !== generation) return latestView()
        // A 2xx whose body is not a sync receipt (`null` from `post`'s JSON
        // fallback, or `{ ok: false }` from a proxy) did not confirm storage.
        // Throw so the catch forgets both signatures and the next tick retries.
        // (Older test doubles omit `ok`/`accepted`; `accepted: undefined` with
        // a receipt object still counts as before.)
        if (savedRevision === null || saved?.ok === false) {
          throw new Error(typeof saved?.error === 'string' && saved.error !== ''
            ? saved.error
            : 'The Host returned an unreadable workflow sync response')
        }
        if (saved?.accepted === false) {
          // A non-editor window must not keep retrying the same overwrite, and
          // must not clear lastJson (which would force another post).
          if (saved?.reason === 'not_editor') {
            // Keep lastJson so an unchanged view-only window does not repost,
            // but remember the Host never stored this graph. A later
            // confirmation that this window is the editor posts it again.
            owedToHost = true
            if (confirmedEditor && !catchUpRunning) scheduleCatchUp()
            return {
              posted: true,
              accepted: false,
              reason: 'not_editor',
              revision,
              hostRevision: null,
              name: displayName,
              nodes,
              links,
              tabs: lastTabs,
              at: lastAt,
              adoptName: null,
              snapshotAttempts: captured.attempts,
            }
          }
          if (saved?.reason === 'stale') {
            // The Host kept a newer snapshot (another window or a clock jump).
            // Forget both signatures so the next tick retries with a fresh stamp.
            lastJson = ''
            lastTabsJson = ''
            return {
              posted: true,
              accepted: false,
              reason: 'stale',
              revision,
              hostRevision: null,
              name: displayName,
              nodes,
              links,
              tabs: lastTabs,
              at: lastAt,
              adoptName: null,
              snapshotAttempts: captured.attempts,
            }
          }
          throw new Error('The Host already received a newer workflow snapshot')
        }
        revision = savedRevision
        lastEditorName = editorName
        const hostName = typeof saved?.name === 'string' && saved.name.length > 0 ? saved.name : null
        lastHostName = hostName
        displayName = hostName
        lastNodes = nodes
        lastLinks = links
        lastTabs = tabs.length
        lastAt = now()
        owedToHost = false
        const pending = noteEditorName(editorName, hostName)
        let adoptName = null
        if (pending !== null) {
          const stamp = now()
          if (pending.tries === 0 || stamp >= pending.nextAt) {
            adoptName = pending.name
            pending.tries += 1
            // Backoff 2s, 4s, 8s, then every 15s until the file can be bound.
            pending.nextAt = stamp + Math.min(2000 * 2 ** (pending.tries - 1), 15000)
          }
        }
        return {
          posted: true,
          revision,
          hostRevision,
          name: displayName,
          nodes,
          links,
          tabs: lastTabs,
          at: lastAt,
          adoptName,
          snapshotAttempts: captured.attempts,
        }
      } catch (error) {
        if (started !== generation) return latestView()
        // Both signatures describe the push that failed: a tabs-only (or file/
        // name-only) change must not stay remembered and skip the retry.
        lastJson = ''
        lastTabsJson = ''
        throw error
      }
    }
  }

  /** @returns {Promise<any>} the newest push that decided to post. */
  function settled() {
    return debounceWait?.promise ?? latest
  }

  function scheduleCatchUp() {
    if (catchUpScheduled || catchUpRunning || !owedToHost || !confirmedEditor) return
    const scheduledEpoch = epoch
    catchUpScheduled = true
    queueMicrotask(() => { if (epoch === scheduledEpoch) void runCatchUp() })
  }

  async function runCatchUp() {
    catchUpScheduled = false
    if (!owedToHost || !confirmedEditor || catchUpRunning) return
    const startedEpoch = epoch
    catchUpRunning = true
    try {
      await push(true)
    } catch {
      // The next poll that still confirms this window is the editor can retry.
    } finally {
      if (epoch === startedEpoch) catchUpRunning = false
    }
  }

  /**
   * Record whether a command poll confirmed this window holds edit rights.
   * A confirmation posts the current graph when an earlier snapshot was
   * rejected as not_editor, even if the graph has not changed.
   * @param {boolean} isEditor
   * @returns {void}
   */
  function setEditing(isEditor) {
    confirmedEditor = isEditor === true
    if (confirmedEditor && owedToHost) scheduleCatchUp()
  }

  /** @returns {boolean} whether a rejected snapshot still has to reach the Host. */
  function owesHost() {
    return owedToHost
  }

  return { push, snapshot, reset, adopt, settled, setEditing, owesHost }
}
