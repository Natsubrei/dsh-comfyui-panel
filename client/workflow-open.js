/** Opening checked workflows and explicit copies in the ComfyUI editor. */

import {
  UNSAVED_WORKFLOW,
  workflowNameFromEditor,
  openTabEntries,
  readTabs,
  captureEditorState,
  applyWorkflowGraph,
  fileWorkflow,
  refreshWorkflowFiles,
  closeReplacedDraft,
  activateTab,
  frameLoadedGraph,
} from './editor/index.js'
import { isUntouchedBlank } from './editor/tabs.js'
/**
 * A non-empty workflow name relative to `workflows/`, or null.
 * @param {string | null | undefined} name
 * @returns {string | null}
 */
export function workflowKey(name) {
  if (typeof name !== 'string') return null
  const key = name.trim()
  return key.length > 0 ? key : null
}

/**
 * A stem safe to hand to `createNewTemporary`.
 *
 * The helper builds `workflows/<stem>.json` itself and uniquifies it.
 * A placeholder, or a stem that could leave that directory, is refused
 * so the panel does not invent a path on a store entry.
 * @param {string | null | undefined} label
 * @returns {string | null}
 */
export function importStem(label) {
  if (typeof label !== 'string') return null
  const stem = label.trim().replace(/\\/g, '/').replace(/\.json$/i, '')
  if (stem.length === 0 || stem.startsWith('/') || stem.endsWith('/') || stem.split('/').includes('..')) return null
  const parts = stem.split('/')
  if (parts.some(part => part.length === 0 || /[:*?"<>|]/.test(part) || UNSAVED_WORKFLOW.test(part))) return null
  return stem
}

/**
 * The temporary workflow `createNewTemporary` registered, or null.
 *
 * Null tells `loadGraphData` to open an unnamed temporary. The panel does
 * not rewrite `path` or `filename`; those are the store's keys.
 * @param {any} app - the editor's `comfyAPI.app.app`.
 * @param {string | null | undefined} label - the import or copy name.
 * @param {any} workflow - the graph the new tab will show.
 * @returns {any | null}
 */
export function temporaryLoadTarget(app, label, workflow) {
  const stem = importStem(label)
  const manager = app?.extensionManager?.workflow
  if (stem === null || typeof manager?.createNewTemporary !== 'function') return null
  try {
    const created = manager.createNewTemporary(`${stem}.json`, structuredClone(workflow))
    if (created != null && typeof created.path === 'string' && created.path.startsWith('workflows/')) return created
  } catch {
    // An unnamed temporary is safer than a path the helper refused.
  }
  return null
}

/**
 * Open a graph the user already checked.
 *
 * A file name reuses the open tab for `workflows/<name>.json`. A modified
 * tab keeps its draft and is only brought forward. Other drafts stay open.
 * `copy`, or a missing file name, opens a new temporary tab instead and
 * names it from `label` without taking over a file that already has that path.
 * The caller returns to the canvas after this resolves.
 * @param {any} app - the editor's `comfyAPI.app.app`.
 * @param {any} workflow - a serialized UI workflow.
 * @param {{ name?: string | null, label?: string | null, copy?: boolean, preserveBlank?: boolean, sync: () => Promise<boolean>, failure: string, signal?: AbortSignal }} options
 *   `sync` reports whether the Host accepted the graph. `failure` is thrown
 *   when the editor cannot show the tab this open asked for.
 * @returns {Promise<{ path: string, name: string | null, reused: boolean, preserved: boolean }>}
 *   the tab now showing. `preserved` means a modified draft was not replaced.
 */
export async function openCheckedWorkflow(app, workflow, { name = null, label = null, copy = false, preserveBlank = false, sync, failure, signal }) {
  const manager = app?.extensionManager?.workflow
  if (!manager?.openWorkflows || typeof manager.isActive !== 'function') throw new Error(failure)
  const fileName = copy ? null : workflowKey(name)
  if (fileName && !fileWorkflow(app, fileName)) await refreshWorkflowFiles(app)
  signal?.throwIfAborted()
  // An edit the change tracker has not seen yet still counts as a draft.
  captureEditorState(app)
  const previousTab = openTabEntries(app).find(tab => manager.isActive(tab) === true) ?? null
  const previousBlank = previousTab !== null && isUntouchedBlank(app, previousTab)
  const before = readTabs(app)
  const wanted = fileName === null ? null : `workflows/${fileName}.json`
  const open = wanted === null ? null : openTabEntries(app).find(tab => tab.path === wanted) ?? null
  let reused = false
  let preserved = false
  /** @type {any} */
  let target = null
  if (open !== null && fileName !== null) {
    reused = true
    target = open
    if (open.isModified === true) {
      preserved = true
      if (manager.isActive(open) !== true) await activateTab(app, open, signal)
    } else {
      await applyWorkflowGraph(app, structuredClone(workflow), open, signal)
    }
  } else if (fileName !== null) {
    const indexed = fileWorkflow(app, fileName)
    if (indexed == null) throw new Error(failure)
    target = indexed
    await applyWorkflowGraph(app, structuredClone(workflow), indexed, signal)
  } else {
    target = temporaryLoadTarget(app, label, workflow)
    await applyWorkflowGraph(app, structuredClone(workflow), target, signal)
  }
  signal?.throwIfAborted()
  const after = readTabs(app)
  const active = after.find(tab => tab.active)
  if (active === undefined) throw new Error(failure)
  if (before.some(old => !after.some(tab => tab.path === old.path))) throw new Error(failure)
  if (fileName !== null) {
    if (active.path !== wanted) throw new Error(failure)
  } else if (before.some(tab => tab.path === active.path)) {
    throw new Error(failure)
  } else if (target != null && active.path !== target.path) {
    throw new Error(failure)
  }
  if (previousBlank && !preserveBlank) await closeReplacedDraft(app, previousTab, target, previousBlank)
  signal?.throwIfAborted()
  await frameLoadedGraph(app).catch(() => {})
  signal?.throwIfAborted()
  if (!await sync()) throw new Error('The workflow opened, but the Host did not confirm the graph. Check the canvas before retrying.')
  return { path: active.path, name: workflowNameFromEditor(app), reused, preserved }
}

/**
 * Open an explicit temporary copy.
 *
 * The label names the new tab. It never selects a file that is already
 * open, and a draft stays where it is.
 * @param {any} app - the editor's `comfyAPI.app.app`.
 * @param {any} workflow - a serialized UI workflow.
 * @param {() => Promise<boolean>} sync - whether the Host accepted the graph.
 * @param {string} failure - thrown when the new tab cannot be proved.
 * @param {string | null} [label] - the copy's name, without taking over a file path.
 * @returns {Promise<{ path: string, name: string | null, reused: boolean, preserved: boolean }>}
 */
export async function openLibraryCopy(app, workflow, sync, failure, label = null) {
  return openCheckedWorkflow(app, workflow, { label, copy: true, sync, failure })
}
