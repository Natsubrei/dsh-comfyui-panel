/** Workflow file names and tab labels from the ComfyUI workflow store. */
/**
 * The label ComfyUI gives a workflow that has no file, plus its "(2)" copies.
 *
 * Older frontends left `filename` empty for a temporary canvas. 1.57 writes
 * this label instead — the same string its own store compares against to
 * decide a workflow needs saving — so a panel that only checks for an empty
 * name reports it as the session's file and hands the model a name no file
 * has.
 */
export const UNSAVED_WORKFLOW = /^Unsaved Workflow(?: \(\d+\))?$/u

/**
 * The name the editor would save its workflow under, or null when the
 * canvas has never been saved.
 *
 * ComfyUI derives the tab label, and the path Save writes to, from the
 * active workflow's `filename`: a temporary canvas has none, which is why
 * the tab reads "Unsaved Workflow". The Host uses this value as the
 * session's workflow name, so the two sides name the same graph the same
 * way. That placeholder is not a name — see `UNSAVED_WORKFLOW`.
 * @param {any} app - the editor's `comfyAPI.app.app`.
 * @returns {string | null} the workflow path relative to workflows/, without `.json`.
 */
export function workflowNameFromEditor(app) {
  const workflow = app?.extensionManager?.workflow?.activeWorkflow
  const filename = typeof workflow?.filename === 'string' ? workflow.filename : ''
  const base = filename.split(/[\\/]/).pop() ?? ''
  const name = base.replace(/\.json$/i, '').trim()
  if (name.length === 0 || UNSAVED_WORKFLOW.test(name)) return null
  const path = workflow.path
  if (typeof path === 'string' && path.startsWith('workflows/') && path.endsWith(`/${name}.json`)) {
    return path.slice('workflows/'.length, -5)
  }
  return name
}
/**
 * The editor's open workflows, as the host's tab list is built from.
 *
 * 1.57 keeps them on the workflow store; a frontend without that store
 * reports no tabs rather than an error, because the graph beside them still
 * syncs. An entry without a path cannot be addressed, so it is dropped.
 * @param {any} app - the editor's `comfyAPI.app.app`.
 * @returns {any[]} the open workflows, in tab order.
 */
export function openTabEntries(app) {
  const raw = app?.extensionManager?.workflow?.openWorkflows
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.value) ? raw.value : []
  return list.filter(workflow => typeof workflow?.path === 'string' && workflow.path.trim().length > 0)
}
/**
 * The label a tab shows, or null when the frontend never named it.
 *
 * Unlike a session's workflow name, a tab's "Unsaved Workflow" label is its
 * identity here: it is how the user names the tab they want closed.
 * @param {any} workflow - one entry of the store's `openWorkflows`.
 * @returns {string | null} the label without `.json`.
 */
export function tabLabel(workflow) {
  const filename = typeof workflow?.filename === 'string' ? workflow.filename : ''
  const base = filename.split(/[\\/]/).pop() ?? ''
  const label = base.replace(/\.json$/i, '').trim()
  return label.length > 0 ? label : null
}
/**
 * The editor's open tabs as the Host stores them.
 *
 * The Host mirrors one graph, so it cannot otherwise tell a settled session
 * from one whose user is looking at a different tab.
 * @param {any} app - the editor's `comfyAPI.app.app`.
 * @returns {{name: string | null, path: string, temporary: boolean, modified: boolean, active: boolean}[]} the tabs.
 */
export function readTabs(app) {
  const manager = app?.extensionManager?.workflow
  return openTabEntries(app).map(workflow => ({
    name: tabLabel(workflow),
    path: workflow.path,
    temporary: workflow?.isTemporary === true,
    modified: workflow?.isModified === true,
    active: typeof manager?.isActive === 'function' ? manager.isActive(workflow) === true : false,
  }))
}
/**
 * The open workflow a tab command addresses.
 *
 * A path is exact, so it settles the case two files share a label. A label
 * is what the user reads, and is enough whenever it is unique — the common
 * case.
 * @param {any} app - the editor's `comfyAPI.app.app`.
 * @param {{name?: string | null, path?: string | null}} target - a tab's label, its path, or both.
 * @returns {any} that tab's workflow.
 */
export function findTab(app, { name = null, path = null } = {}) {
  const entries = openTabEntries(app)
  const wantedPath = typeof path === 'string' ? path.trim() : ''
  if (wantedPath.length > 0) {
    const byPath = entries.find(workflow => workflow.path === wantedPath)
    if (byPath === undefined) throw new Error(`No open tab has the path "${wantedPath}"`)
    return byPath
  }
  const wanted = typeof name === 'string' ? name.trim() : ''
  const matches = entries.filter(workflow => tabLabel(workflow) === wanted)
  if (matches.length === 0) {
    throw new Error(`No open tab is named "${wanted}"; read the tabs from the session's status first`)
  }
  if (matches.length > 1) {
    // Two files in different folders can share a label; the path is the
    // identity, so name the candidates instead of leaving a dead end.
    throw new Error(`More than one open tab is named "${wanted}"; address one by its path instead: ${matches.map(match => match.path).join(', ')}`)
  }
  return matches[0]
}
/**
 * Show a Host-side workflow name in the editor's tab.
 *
 * The frontend shows the tab from `filename`, which carries no extension,
 * and identifies the workflow by `path`, under `workflows/`. Writing either
 * in another shape makes `getWorkflowByPath` miss the workflow — which
 * freezes its modified dot — and can send the next Save to a different
 * file than the one the tab names.
 * @param {any} app - the editor's `comfyAPI.app.app`.
 * @param {string} name - the workflow name relative to workflows/.
 * @returns {boolean} whether the label was changed.
 */
export function bindWorkflowLabel(app, name) {
  const workflow = app?.extensionManager?.workflow?.activeWorkflow
  if (workflow === null || workflow === undefined) return false
  if (typeof name !== 'string' || name.length === 0) return false
  workflow.filename = name.split('/').pop()
  workflow.path = `workflows/${name}.json`
  return true
}
/**
 * Whether ComfyUI's user data already holds a workflow file with this name.
 *
 * The request goes through the editor's own `api.fetchApi`, the same call
 * its workflow browser makes: a bare `/api/userdata` would resolve against
 * the DSH origin instead of the `/comfyui/` proxy prefix.
 * @param {any} win - the editor iframe's window (`comfyAPI` is its own global).
 * @param {string} name - the workflow name, without `.json`.
 * @returns {Promise<boolean>} true when `workflows/<name>.json` is listed.
 */
export async function workflowFileExists(win, name) {
  const api = win?.comfyAPI?.app?.app?.api ?? win?.comfyAPI?.api?.api
  if (typeof api?.fetchApi !== 'function') return false
  try {
    const response = await api.fetchApi('/userdata?dir=workflows&recurse=true')
    if (response?.ok !== true) return false
    const list = await response.json()
    return Array.isArray(list) && list.includes(`${name}.json`)
  } catch {
    return false
  }
}
