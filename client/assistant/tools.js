/** @param {unknown} value @returns {string} */
export function toolDetail(value) {
  const text = typeof value === 'string' ? value.trim() : JSON.stringify(value) ?? ''
  return text.length > 65536 ? text.slice(0, 65536) + '…' : text
}

/** @param {string} text @returns {any} */
function parsed(text) {
  try { return JSON.parse(text) } catch { return null }
}

/** @param {string} text @returns {string} */
export function prettyDetail(text) {
  const value = parsed(text)
  return value && typeof value === 'object' ? JSON.stringify(value, null, 2) : text
}

const actions = {
  comfyui_graph_read: ['readingGraph', 'readGraph'], comfyui_edit: ['editingGraph', 'editedGraph'],
  comfyui_run: ['generatingImage', 'runReturned'], comfyui_progress: ['checkingRun', 'checkedRun'],
  comfyui_outputs: ['readingOutputs', 'readOutputs'], comfyui_screenshot: ['takingShot', 'tookShot'],
  comfyui_node_info: ['readingNodes', 'readNodes'], comfyui_cancel: ['cancellingRun', 'cancelReturned'],
  comfyui_workflow_save: ['savingGraph', 'savedGraph'], comfyui_workflow_load: ['openingGraph', 'openedGraph'],
  comfyui_workflow_list: ['listingGraphs', 'listedGraphs'], comfyui_workflow_check: ['checkingGraph', 'checkedGraph'],
  comfyui_workflow_switch: ['switchingGraph', 'switchedGraph'], comfyui_workflow_close: ['closingGraph', 'closedGraph'],
  comfyui_workflow_export: ['exportingGraph', 'exportedGraph'], comfyui_workflow_import: ['importingGraph', 'importedGraph'],
}

/** Derive outcomes only from receipts. Requested edits and queue receipts do not prove completion.
 * @param {{name?:string,status?:string,result?:string,images?:object[]}} row
 * @param {(key:string)=>string} t
 */
export function describeTool(row, t) {
  const name = row.name ?? ''
  const result = parsed(row.result ?? '')
  const state = result?.state ?? result?.result?.state
  const running = row.status === 'running'
  const failed = row.status === 'error' || result?.ok === false || result?.history?.status?.status_str === 'error'
    || ['partial', 'rollback_failed', 'rolled_back', 'unknown'].includes(state) || result?.status === 'submission_unknown'
  const action = actions[name]
  let label = action ? t(action[running ? 0 : 1]) : name.replace(/^comfyui_/u, '').replaceAll('_', ' ')
  if (failed) {
    if (state === 'rolled_back') label = t('editRestored')
    else if (state === 'rollback_failed') label = t('editRestoreFailed')
    else if (state === 'unknown' || result?.status === 'submission_unknown') label = t('unknownOutcome')
    else if (state === 'partial') label = t('editPartial')
    else if (result?.syncError) label = t('editSyncFailed')
    else if (action) label = name === 'comfyui_edit' ? t('editFailed') : t('toolFailed')
  } else if (!running && name === 'comfyui_edit') {
    const ops = result?.result?.operations
    if (Array.isArray(ops) && ops.length && ops.length === result.applied && ops.every(op => op?.id != null)) {
      label = t('editedNodes').replace('{{n}}', String(new Set(ops.map(op => String(op.id))).size))
    } else if (Number.isSafeInteger(result?.applied)) label = t('appliedChanges').replace('{{n}}', String(result.applied))
  } else if (!running && name === 'comfyui_run') {
    if (result?.cancelled) label = t('runStopped')
    else if (result?.timedOut) label = t('runWaitExpired')
    else if (row.images?.length || result?.images?.length) label = t('imageComplete')
    else if (result?.queued) label = t('imageQueued')
  }
  const changes = Array.isArray(result?.overrides) ? result.overrides.filter(change => change?.nodeId != null
    && typeof change.field === 'string' && Object.hasOwn(change, 'from') && Object.hasOwn(change, 'to')) : []
  return { label, changes, status: failed ? 'error' : running ? 'running' : 'done' }
}
