/** Open, switch, close, and load workflow tabs in the ComfyUI store. */
import { workflowNameFromEditor, openTabEntries, tabLabel, readTabs, findTab, bindWorkflowLabel, UNSAVED_WORKFLOW } from './names.js'
import { captureEditorState } from './state.js'
import { frameLoadedGraph } from './layout.js'

/** Host state route used when adopting a session canvas. */
const STATE_URL = '/api/comfyui/state'

/** A live edit prevented a load before ComfyUI touched the canvas. */
class DraftChangedError extends Error {}

/** Refresh files saved through userdata without reloading the editor or its tabs.
 * @param {any} app */
export async function refreshWorkflowFiles(app) {
  await app?.extensionManager?.workflow?.syncWorkflows?.()
}

/**
 * Refresh the ComfyUI frontend's cached node definitions before loading a
 * workflow so newly installed models or updated `/object_info` do not leave
 * stale red-border warnings on the canvas.
 *
 * Best-effort: bounded by `timeoutMs` and swallows errors so workflow loading
 * is never blocked.
 * @param {any} app - the editor's `comfyAPI.app.app`.
 * @param {number} [timeoutMs=5000] - maximum wait before continuing.
 * @returns {Promise<void>}
 */
export async function refreshNodeDefs(app, timeoutMs = 5000) {
  const loader = typeof app?.reloadNodeDefs === 'function'
    ? () => app.reloadNodeDefs()
    : typeof app?.refreshComboInNodes === 'function'
      ? () => app.refreshComboInNodes()
      : null
  if (loader === null) return
  let timer = null
  try {
    const task = Promise.resolve().then(loader)
    task.catch(() => {})
    const limit = typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 5000
    await Promise.race([
      task,
      new Promise(resolve => {
        timer = setTimeout(resolve, limit)
      }),
    ])
  } catch {
    // Best-effort refresh; never block loading a workflow.
  } finally {
    if (timer !== null) clearTimeout(timer)
  }
}

/**
 * Replace the editor's graph with a saved UI workflow.
 *
 * `loadGraphData` is the same entry ComfyUI's own Load uses: it cleans the
 * current graph, configures the new one, and runs the frontend's load
 * hooks. The saved camera is ignored (`restore_view` false) because synced
 * workflows strip view state; the caller frames the result instead.
 *
 * Its fourth argument is the workflow the graph belongs to. Passed null, the
 * frontend opens a temporary one — a second tab labelled "Unsaved
 * Workflow", with no file path for the next sync to report. Passed the
 * workflow the store already holds, the graph lands in that tab and keeps
 * its file identity.
 * @param {any} app - the editor's `comfyAPI.app.app`.
 * @param {any} workflow - a serialized UI workflow.
 * @param {any | null} [target] - the store's workflow for the file being loaded.
 * @param {AbortSignal} [signal] - cancelled when the requesting session leaves.
 * @returns {Promise<{nodes: number, links: number}>} the loaded graph's size.
 */
export async function applyWorkflowGraph(app, workflow, target = null, signal) {
  signal?.throwIfAborted()
  if (workflow === null || typeof workflow !== 'object' || Array.isArray(workflow) || !Array.isArray(workflow.nodes)) {
    throw new Error('The saved workflow is not a ComfyUI UI workflow')
  }
  if (typeof app?.loadGraphData !== 'function') {
    throw new Error('This ComfyUI frontend cannot load a workflow; reload the panel')
  }
  const manager = app?.extensionManager?.workflow
  const previous = manager?.activeWorkflow
  const wasBlank = isUntouchedBlank(app, previous)
  await refreshNodeDefs(app)
  signal?.throwIfAborted()
  // An edit made while definitions were loading may still be on the canvas
  // only. Never overwrite it or leave an empty tracker snapshot behind.
  if (wasBlank && manager.activeWorkflow === previous && !isUntouchedBlank(app, previous)) {
    captureEditorState(app)
    if (target === previous || !previous.activeState || emptyGraph(previous.activeState)) {
      throw new DraftChangedError('The draft changed while loading the workflow. Check the canvas before retrying.')
    }
  }
  await app.loadGraphData(workflow, true, false, target)
  const graph = app.rootGraphOrUndefined ?? app.rootGraph ?? app.graph
  graph?.setDirtyCanvas?.(true, true)
  const links = graph?.links instanceof Map ? graph.links.size : Object.keys(graph?.links ?? {}).length
  return { nodes: graph?._nodes?.length ?? workflow.nodes.length, links }
}
/**
 * The workflow the editor's store holds for `workflows/<name>.json`.
 *
 * Loading into this object keeps the file's tab, Save destination and
 * synced workflow name together.
 * @param {any} app - the editor's `comfyAPI.app.app`.
 * @param {string | null | undefined} name - the workflow name being loaded.
 * @returns {any | null} the store's workflow for that file, or null.
 */
export function fileWorkflow(app, name) {
  if (typeof name !== 'string' || name.length === 0) return null
  const manager = app?.extensionManager?.workflow
  if (typeof manager?.getWorkflowByPath !== 'function') return null
  return manager.getWorkflowByPath(`workflows/${name}.json`) ?? null
}
/**
 * Whether this tab is a draft the user has not saved to a file.
 *
 * ComfyUI names those tabs "Unsaved Workflow" and numbered copies. Loading
 * must replace one of these instead of opening another beside it.
 * @param {any} workflow - one entry of the store's `openWorkflows`.
 * @returns {boolean} true when the tab is temporary or carries that label.
 */
export function isDraftTab(workflow) {
  if (workflow === null || workflow === undefined) return false
  if (workflow.isTemporary === true) return true
  const label = tabLabel(workflow)
  return label !== null && UNSAVED_WORKFLOW.test(label)
}
/** @param {any} graph - a live graph or a stored UI workflow. @returns {boolean} */
function emptyGraph(graph) {
  const nodes = graph?._nodes ?? graph?.nodes
  const groups = graph?._groups ?? graph?.groups
  return Array.isArray(nodes) && nodes.length === 0
    && (groups == null || (Array.isArray(groups) && groups.length === 0))
}

/**
 * Whether the draft's current graph is verifiably empty.
 *
 * ComfyUI can mark a fresh blank draft modified on initialization. Its
 * initialState cannot prove that the user left it empty.
 * @param {any} app - the editor's `comfyAPI.app.app`.
 * @param {any} tab - one entry of the store's `openWorkflows`.
 * @returns {boolean}
 */
export function isUntouchedBlank(app, tab) {
  if (!isDraftTab(tab)) return false
  // Clearing a populated draft is an edit the user may want to undo.
  if (tab.initialState != null && !emptyGraph(tab.initialState)) return false
  const state = tab.activeState
  if (state != null && !emptyGraph(state)) return false
  const manager = app?.extensionManager?.workflow
  const active = manager?.activeWorkflow === tab
    || (typeof manager?.isActive === 'function' && manager.isActive(tab) === true)
  if (active) return emptyGraph(app?.rootGraphOrUndefined ?? app?.rootGraph ?? app?.graph)
  return state != null && (tab.graph == null || emptyGraph(tab.graph))
}
export function hasUnsavedWorkflow(app) {
  const active = app?.extensionManager?.workflow?.activeWorkflow
  if (active?.isModified === true || openTabEntries(app).some(tab => tab.isModified === true)) return true
  // A newly imported graph can be temporary before the first edit.
  return isDraftTab(active) && (app.rootGraph ?? app.graph)?._nodes?.length > 0
}
/**
 * How many nodes the live graph has, or null when the graph is not readable.
 * @param {any} app - the editor's `comfyAPI.app.app`.
 * @returns {number | null}
 */
export function liveNodeCount(app) {
  const graph = app?.rootGraphOrUndefined ?? app?.rootGraph ?? app?.graph
  const nodes = graph?._nodes
  return Array.isArray(nodes) ? nodes.length : null
}
/**
 * The open tab whose label is exactly `name`, when only one tab has it.
 *
 * `getWorkflowByPath` misses a tab whose path was not reindexed, and two
 * tabs can share a label. One match is the tab the user is naming; none
 * or several is not a guess.
 * @param {any} app - the editor's `comfyAPI.app.app`.
 * @param {string | null | undefined} name - the workflow name being loaded.
 * @returns {any | null} that tab, or null.
 */
export function namedOpenTab(app, name) {
  if (typeof name !== 'string' || name.length === 0) return null
  const matches = openTabEntries(app).filter(workflow => tabLabel(workflow) === name)
  return matches.length === 1 ? matches[0] : null
}
/**
 * The workflow object a load should land in, so the frontend does not open
 * a new temporary tab.
 *
 * A file the store knows wins, then a single open tab with that label,
 * then the active draft. Null is only for a load that has nowhere to land:
 * no named file, no matching tab, and the active tab is a different saved
 * file. The frontend then opens one temporary tab, which is the first draft
 * rather than a second one.
 * @param {any} app - the editor's `comfyAPI.app.app`.
 * @param {string | null | undefined} name - the workflow name being loaded.
 * @returns {any | null} the workflow that owns the loaded graph.
 */
export function loadTarget(app, name) {
  const file = fileWorkflow(app, name)
  if (file !== null && file !== undefined) return file
  const named = namedOpenTab(app, name)
  if (named !== null) return named
  const active = app?.extensionManager?.workflow?.activeWorkflow ?? null
  if (isDraftTab(active)) return active
  return null
}
/**
 * Close a draft that a load just left, when it has no edits to keep.
 *
 * The workflow store removes a tab by path. Check that the original object
 * still owns that path and that the draft stayed empty across the load.
 * @param {any} app - the editor's `comfyAPI.app.app`.
 * @param {any} previous - the tab that was active before the load.
 * @param {any} target - the workflow the load landed in.
 * @param {boolean} wasUntouchedBlank - checked on the live canvas before the load.
 * @returns {Promise<void>}
 */
export async function closeReplacedDraft(app, previous, target, wasUntouchedBlank) {
  if (!wasUntouchedBlank || previous == null || previous === target || previous.path === target?.path) return
  const manager = app?.extensionManager?.workflow
  if (typeof manager?.closeWorkflow !== 'function' || manager.activeWorkflow === previous) return
  if (typeof manager.isActive === 'function' ? manager.isActive(previous) !== false : manager.activeWorkflow == null) return
  const matches = openTabEntries(app).filter(tab => tab.path === previous.path)
  if (matches.length !== 1 || matches[0] !== previous || !isUntouchedBlank(app, previous)) return
  try {
    await manager.closeWorkflow(previous, { warnIfUnsaved: false })
  } catch {
    // The loaded graph is already showing. A draft that will not close
    // is the old extra tab, not a failed load.
  }
}
/**
 * Load a saved workflow and prove the Host received it.
 *
 * `syncNow` reports a failed state POST through the bar and returns, so a
 * caller that ignores it would tell the model the load succeeded while the
 * Host still mirrors the previous graph. Here the sync result is load-bearing:
 * a workflow that loaded but did not reach the Host is an error.
 * @param {any} app - the editor's `comfyAPI.app.app`.
 * @param {any} workflow - a serialized UI workflow.
 * @param {{fit: (app: any) => Promise<unknown>, sync: () => Promise<boolean>, name?: string | null}} hooks
 *   `fit` frames the loaded graph; `sync` reports whether the state POST
 *   landed; `name` is the workflow the Host asked for, so a file-backed
 *   load can land in its own tab instead of opening another draft.
 * @returns {Promise<{applied: number, nodes: number, links: number, operations: {op: string}[]}>}
 */
export async function loadWorkflow(app, workflow, { fit, sync, name = null }) {
  if (name && !fileWorkflow(app, name)) await refreshWorkflowFiles(app)
  const previous = app?.extensionManager?.workflow?.activeWorkflow ?? null
  const wasUntouchedBlank = isUntouchedBlank(app, previous)
  const target = loadTarget(app, name)
  const value = await applyWorkflowGraph(app, workflow, target)
  await closeReplacedDraft(app, previous, target, wasUntouchedBlank)
  // Synced workflows carry no camera, so frame the loaded graph instead of
  // leaving it wherever the previous workflow was panned to. A framing
  // failure must not fail the load.
  await fit(app).catch(() => {})
  if (!(await sync())) {
    throw new Error('The workflow loaded, but the Host did not receive it; retry Sync')
  }
  return { applied: 1, nodes: value.nodes, links: value.links, operations: [{ op: 'load_workflow' }] }
}
/**
 * Load one tab's own state into the canvas, without reading the file.
 *
 * A tab that is already open keeps its edits in `activeState`, so this is
 * what "switch to that tab" means: the graph the user left there, not the
 * file's older copy.
 * @param {any} app - the editor's `comfyAPI.app.app`.
 * @param {any} workflow - the store's workflow for that tab.
 * @param {AbortSignal} [signal] - cancelled when the requesting session leaves.
 * @returns {Promise<{nodes: number, links: number}>} the loaded graph's size.
 */
export async function activateTab(app, workflow, signal) {
  signal?.throwIfAborted()
  if (workflow?.isLoaded !== true && typeof workflow?.load === 'function') await workflow.load()
  signal?.throwIfAborted()
  const state = workflow?.activeState ?? (workflow?.isModified === true ? null : workflow?.initialState)
  if (state === null || state === undefined) throw new Error('That tab has no graph to load')
  return applyWorkflowGraph(app, JSON.parse(JSON.stringify(state)), workflow, signal)
}
/**
 * Switch the editor to a tab that is already open.
 * @param {any} app - the editor's `comfyAPI.app.app`.
 * @param {{name?: string | null, path?: string | null}} target - which tab; see `findTab`.
 * @param {{fit: (app: any) => Promise<unknown>, sync: () => Promise<boolean>}} hooks - framing and mirroring.
 * @returns {Promise<{switched: string, path: string, nodes: number, links: number}>} the tab that is now active.
 */
export async function switchTab(app, target, { fit, sync }) {
  const workflow = findTab(app, target)
  const value = await activateTab(app, workflow)
  await fit(app).catch(() => {})
  if (!(await sync())) throw new Error('The tab switched, but the Host did not receive it; retry Sync')
  return { switched: tabLabel(workflow) ?? workflow.path, path: workflow.path, nodes: value.nodes, links: value.links }
}
/**
 * Close one tab the user asked to close.
 *
 * A tab with a file and unsaved changes goes through ComfyUI's own dialog,
 * which offers save, close-without-saving, and cancel; the command returns
 * while that dialog is open, because the user may answer long after a
 * command's lifetime. Everything the dialog needs is checked *before* that
 * answer, so `awaiting-confirmation` only ever means a dialog is really
 * open. A temporary tab with changes is refused: it has no file to save
 * them to, and only the user can decide to discard them.
 * @param {any} app - the editor's `comfyAPI.app.app`.
 * @param {{name?: string | null, path?: string | null}} target - which tab; see `findTab`.
 * @param {{sync: () => Promise<boolean>}} hooks - mirroring after the close.
 * @returns {Promise<{status: 'closed' | 'awaiting-confirmation', name: string, path: string, remaining?: (string | null)[]}>} what happened.
 */
export async function closeTab(app, target, { sync }) {
  const workflow = findTab(app, target)
  const label = tabLabel(workflow) ?? workflow.path
  if (workflow.isModified === true) {
    if (workflow.isTemporary === true) {
      throw new Error(`The tab "${label}" has unsaved changes and no file to save them to; ask the user to close it in ComfyUI, or save it as a workflow first`)
    }
    const dialog = app?.extensionManager?.dialog
    const manager = app?.extensionManager?.workflow
    if (typeof dialog?.confirm !== 'function' || typeof manager?.saveWorkflow !== 'function') {
      throw new Error('This ComfyUI frontend cannot ask whether to save; close the tab in its own UI')
    }
    void closeModifiedTab(app, workflow, { dialog, sync }).catch(error => {
      console.error('dsh-comfyui: closing the tab failed', error)
    })
    return { status: 'awaiting-confirmation', name: label, path: workflow.path }
  }
  await performClose(app, workflow, { sync })
  return { status: 'closed', name: label, path: workflow.path, remaining: readTabs(app).map(tab => tab.name) }
}
/**
 * Ask the user whether to save, then close — through ComfyUI's own dialog.
 * @param {any} app - the editor's `comfyAPI.app.app`.
 * @param {any} workflow - the tab's workflow; it has a file and unsaved changes.
 * @param {{dialog: any, sync: () => Promise<boolean>}} hooks - the dialog that asks, and mirroring.
 * @returns {Promise<void>} resolves once the tab closed, or the user cancelled.
 */
export async function closeModifiedTab(app, workflow, { dialog, sync }) {
  const manager = app?.extensionManager?.workflow
  const label = tabLabel(workflow) ?? workflow.path
  // `dirtyClose` is the dialog ComfyUI itself shows on a tab's ×: confirm
  // saves, deny closes without saving, cancel keeps the tab.
  const answer = await dialog.confirm({
    title: 'Close a workflow',
    message: `"${label}" has unsaved changes.`,
    type: 'dirtyClose',
    itemList: [workflow.path],
    denyLabel: 'Close without saving',
  })
  if (answer !== true && answer !== false) return
  if (answer === true) {
    try {
      await manager.saveWorkflow(workflow)
    } catch (error) {
      // Losing the work is worse than a close the user has to repeat.
      console.error('dsh-comfyui: the workflow did not save, so its tab stays open', error)
      return
    }
  }
  await performClose(app, workflow, { sync })
}
/**
 * Remove a tab from the editor, moving the active tab first when needed.
 *
 * The store's close drops the entry without touching the canvas, so closing
 * the active tab would leave the editor showing a workflow it no longer
 * lists. With a neighbour we move to it; as the last tab we ask the editor
 * for its default workflow, which is what ComfyUI's own close does.
 * @param {any} app - the editor's `comfyAPI.app.app`.
 * @param {any} workflow - the tab's workflow.
 * @param {{sync: () => Promise<boolean>}} hooks - mirroring after the close.
 * @returns {Promise<void>} resolves once the tab is closed.
 */
export async function performClose(app, workflow, { sync }) {
  const manager = app?.extensionManager?.workflow
  if (typeof manager?.closeWorkflow !== 'function') {
    throw new Error('This ComfyUI frontend cannot close a tab; reload the panel')
  }
  const active = typeof manager.isActive === 'function' && manager.isActive(workflow) === true
  if (active) {
    const neighbour = openTabEntries(app).find(entry => entry !== workflow)
    if (neighbour !== undefined) await activateTab(app, neighbour)
    else if (typeof app?.loadGraphData === 'function') await app.loadGraphData()
  }
  manager.closeWorkflow(workflow)
  if (!(await sync())) throw new Error('The tab closed, but the Host did not receive it; retry Sync')
}
