/** Host graph sync loop driven by an EditorAdapter-like view. */
/**
 * The sync loop with no browser around it.
 *
 * A push used to mix serialization, the camera strip, the generation
 * guard, the name rule, prompt conversion, the POST body, revision
 * adoption and React state updates. Everything but the transport and the
 * rendering lives here, so the same decisions run against a fake editor
 * and a fake `post` in test/client-ops.mjs.
 * @param {object} options - the loop's collaborators.
 * @param {string | null | undefined} options.sessionId - the session every push reports under; a missing id posts nothing.
 * @param {() => any | null} options.editor - returns the adapter for the editor to sync now, or null before the panel has booted it.
 * @param {(payload: any) => Promise<any | null>} options.post - sends one state body and resolves to its parsed response, or null when the body cannot be parsed.
 * @param {() => number} options.now - the clock for the last-sync stamp.
 * @param {() => void} [options.onPost] - called once a push decides to post, so the caller can show its pending state. A superseded push does not call it.
 * @param {() => string} [options.bridgeError] - the message for a push whose editor exposes no graph.
 * @param {() => boolean} [options.allow] - when false, a push posts nothing and does not read the editor. The canvas is moving between sessions.
 * @returns {{push: (force?: boolean) => Promise<any>, snapshot: () => any, reset: () => void, adopt: (name: string) => void, settled: () => Promise<any>}}
 *   `push` reports the decision; `snapshot` reads what the last successful
 *   push left; `reset` forgets the signature and names, as an iframe reload
 *   must; `adopt` remembers a name the panel itself put into the editor so
 *   the next push does not report it as a user rename; `settled` waits for
 *   the newest push that decided to post.
 */
export function createSync({ sessionId, editor, post, now, onPost, bridgeError, allow }) {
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
  /** @type {string | null} */
  let displayName = null
  let lastNodes = 0
  let lastLinks = 0
  let lastTabs = 0
  let lastAt = 0
  /**
   * Bumped only by a push that will try to post. A quiet tick must not
   * take a number: it would cancel an in-flight post that the Host is
   * about to accept, and the next tick would then see no change.
   */
  let generation = 0
  /**
   * The newest push that has decided to post. An older call waits for this
   * instead of reporting failure while that newer snapshot is on its way.
   * @type {Promise<any>}
   */
  let latest = Promise.resolve({ posted: false })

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
    lastJson = ''
    lastTabsJson = ''
    lastEditorName = undefined
    lastHostName = undefined
  }

  /**
   * Remember a name the panel bound into the editor's tab, so the next push
   * does not report the panel's own rename as one the user just made.
   * @param {string} name - the name the editor now carries.
   * @returns {void}
   */
  function adopt(name) {
    lastEditorName = name
  }

  /**
   * Post one editor snapshot to the Host unless it is unchanged.
   * @param {boolean} [force] - post even when the graph and the name are unchanged.
   * @returns {Promise<any>} `{posted, revision, name, nodes, links, at, adoptName}`.
   */
  async function push(force = false) {
    if (sessionId === undefined || sessionId === null) return { posted: false, ...snapshot() }
    if (allow?.() === false) return { posted: false, held: true, ...snapshot() }
    return pushOnce(force)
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
    // ComfyUI addresses execution events to the client that queued the
    // prompt, so the Host has to queue as this iframe or the run never
    // appears in the panel's own queue, previews, or history. Both sources
    // matter: the editor's socket id, and the window that assigned it.
    const clientId = view.clientId()
    if (clientId !== lastClientId) {
      lastClientId = clientId
      force = true
    }
    const workflow = JSON.parse(JSON.stringify(view.serialize()))
    // The frontend stamps `extra.ds` (zoom and pan) on every serialization,
    // so scrolling, zooming, or resizing the panel would otherwise look
    // like an edit and grow the revision the model reads.
    if (workflow.extra !== null && typeof workflow.extra === 'object') {
      delete workflow.extra.ds
      if (Object.keys(workflow.extra).length === 0) delete workflow.extra
    }
    const selection = view.selection()
    const json = `${JSON.stringify(workflow)}|${selection.join(',')}`
    // The name lives outside the graph JSON, so a rename alone would never
    // reach the Host. It travels only when it changed, and the first sync
    // reports a file the editor already had: a quiet re-sync must not clear
    // a name that a workflow tool gave this session.
    const editorName = view.name()
    // The open tabs are page state beside the graph: switching a tab changes
    // none of the graph JSON, so without their own comparison the Host would
    // keep a tab list from before the switch.
    const tabs = view.tabs()
    const tabsJson = JSON.stringify(tabs)
    const firstSync = lastEditorName === undefined
    const renamed = firstSync ? editorName !== null : lastEditorName !== editorName
    if (!force && json === lastJson && !renamed && tabsJson === lastTabsJson) {
      return { posted: false, ...snapshot() }
    }
    // Taken before the prompt conversion and the POST, so a slower push
    // carries an earlier stamp even when its response arrives last. Not
    // named `syncedAt`: that string is the bar's "synced at" label. A quiet
    // tick never reaches here, so it cannot supersede a push that is posting.
    const started = ++generation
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
    // Assigned before `send` can await, so a push that loses the race waits
    // for this promise and never for itself.
    latest = run
    // A newer push owns the bar, while an edit receipt needs the revision
    // acknowledged for its own snapshot.
    /** @param {number | null} [hostRevision] */
    const latestView = async (hostRevision = null) => ({ ...await latest, hostRevision })
    void send().then(finish, fail)
    return run

    /**
     * Post this snapshot, or wait for the newer one that took the generation.
     * @returns {Promise<any>} the current bar state and this snapshot's acknowledged revision.
     */
    async function send() {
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
        // A graph that cannot be converted yet (missing links, empty graph)
        // still syncs; the run tool will report the missing prompt.
      }
      // A newer push started while this one was converting the graph. Posting
      // this snapshot would store an older workflow under a higher revision.
      // Let the newer push render its result. This snapshot has no receipt.
      if (started !== generation) return latestView()
      lastJson = json
      lastTabsJson = tabsJson
      onPost?.()
      revision += 1
      const nodes = Array.isArray(workflow.nodes) ? workflow.nodes.length : 0
      const links = Array.isArray(workflow.links) ? workflow.links.length : 0
      try {
        const saved = await post({
          sessionId,
          workflow,
          prompt,
          semantic,
          revision,
          clientId,
          // The file the editor has open, on every push: the Host drops a name
          // that no longer describes the canvas, and a quiet re-sync would
          // otherwise leave the old one attached.
          file: editorName,
          pushedAt,
          tabs,
          // A canvas without a file reports only that. `file: null` is what
          // tells the Host to drop a name that came from a file, while a name a
          // workflow tool gave the canvas survives a temporary tab.
          ...(renamed && editorName !== null ? { name: editorName } : {}),
        })
        const savedRevision = Number.isSafeInteger(saved?.revision) ? saved.revision : null
        const hostRevision = saved?.accepted === true ? savedRevision : null
        // A response can arrive after a newer snapshot takes over the bar.
        // Keep the acknowledgement for this push even in that case.
        if (started !== generation) return latestView(hostRevision)
        if (saved?.accepted === false) throw new Error('The Host already received a newer workflow snapshot')
        // The Host keeps the revision monotonic across page reloads, so adopt
        // its number even when an older Host lacks snapshot acknowledgement.
        revision = Math.max(revision, savedRevision ?? revision)
        lastEditorName = editorName
        const hostName = typeof saved?.name === 'string' && saved.name.length > 0 ? saved.name : null
        // Only a name the Host *changed* is pushed into the editor: a steady
        // name must not fight a file the user opened in the meantime.
        const hostRenamed = lastHostName !== hostName
        lastHostName = hostName
        // An unparseable body says nothing about the name; a body without one
        // means the Host cleared it.
        if (saved !== null && saved !== undefined) displayName = hostName
        lastNodes = nodes
        lastLinks = links
        lastTabs = tabs.length
        lastAt = now()
        return {
          posted: true,
          revision,
          hostRevision,
          name: displayName,
          nodes,
          links,
          tabs: lastTabs,
          at: lastAt,
          adoptName: hostRenamed && hostName !== null && hostName !== editorName ? hostName : null,
        }
      } catch (error) {
        // A newer push owns the bar. This POST has no acknowledgement.
        if (started !== generation) return latestView()
        // The signature no longer matches what the Host holds, so the next
        // tick has to retry this graph instead of skipping it as unchanged.
        lastJson = ''
        throw error
      }
    }
  }

  /** @returns {Promise<any>} the newest push that decided to post. */
  function settled() {
    return latest
  }

  return { push, snapshot, reset, adopt, settled }
}
