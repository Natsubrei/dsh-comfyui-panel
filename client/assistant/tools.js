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
  comfyui_library: ['searchingLibrary', 'searchedLibrary'], comfyui_media: ['inspectingMedia', 'inspectedMedia'],
  comfyui_node_info: ['readingNodes', 'readNodes'], comfyui_cancel: ['cancellingRun', 'cancelReturned'],
  comfyui_workflow_save: ['savingGraph', 'savedGraph'], comfyui_workflow_load: ['openingGraph', 'openedGraph'],
  comfyui_workflow_list: ['listingGraphs', 'listedGraphs'], comfyui_workflow_check: ['checkingGraph', 'checkedGraph'],
  comfyui_workflow_switch: ['switchingGraph', 'switchedGraph'], comfyui_workflow_close: ['closingGraph', 'closedGraph'],
  comfyui_workflow_export: ['exportingGraph', 'exportedGraph'], comfyui_workflow_import: ['importingGraph', 'importedGraph'],
}

const titles = {
  bash: 'toolTitleBash', pwsh: 'toolTitlePwsh', read: 'toolTitleRead', read_image: 'toolTitleReadImage',
  write: 'toolTitleWrite', edit: 'toolTitleEdit', apply_patch: 'toolTitleEdit',
  grep: 'toolTitleGrep', glob: 'toolTitleGlob', web_search: 'toolTitleWebSearch',
  web_fetch: 'toolTitleFetch', run_code: 'toolTitleCode',
}

const queryArrayTools = new Set(['grep', 'glob', 'web_search'])

const summaryKeys = {
  bash: ['description', 'command'], pwsh: ['description', 'command'],
  read: ['path', 'file_path', 'url'], read_image: ['path', 'file_path', 'url'],
  write: ['path', 'file_path'], edit: ['path', 'file_path'], apply_patch: ['path', 'file_path'],
  grep: ['query', 'pattern', 'url'], glob: ['pattern', 'path'], web_search: ['query', 'url'],
  web_fetch: ['url'], run_code: ['description'],
}

const summaryFallbacks = ['description', 'command', 'path', 'file_path', 'query', 'pattern', 'url', 'name']

/** Built-in DSH tools keep their native row title; everything else keeps describeTool's label.
 * @param {{name?:string}} row
 * @param {{label:string}} info
 * @param {(key:string)=>string} t
 */
export function toolTitle(row, info, t) {
  const key = titles[row.name ?? '']
  return key === undefined ? info.label : t(key)
}

/** One-line summary from the tool arguments, matching the native DSH row; empty when there is no usable text.
 * @param {{name?:string,args?:string}} row
 */
export function toolSummary(row) {
  const raw = typeof row.args === 'string' ? row.args.trim() : ''
  const args = parsed(raw)
  const values = args !== null && typeof args === 'object' && !Array.isArray(args) ? args : null
  let text = ''
  if (values !== null) {
    if (queryArrayTools.has(row.name ?? '') && Array.isArray(values.queries)) {
      const queries = values.queries
        .filter(query => typeof query === 'string' && query.trim() !== '')
        .map(query => query.split(/\r?\n/u, 1)[0])
      if (queries.length > 0) text = queries.join(', ')
    }
    if (text === '') {
      for (const key of [...(summaryKeys[row.name ?? ''] ?? []), ...summaryFallbacks]) {
        if (typeof values[key] === 'string' && values[key].trim() !== '') { text = values[key]; break }
      }
    }
    if (text === '') {
      for (const value of Object.values(values)) {
        if (typeof value === 'string' && value.trim() !== '') { text = value; break }
      }
    }
  } else if (raw !== '') {
    text = raw.split(/\r?\n/u, 1)[0]
  }
  return text.replace(/\s+/gu, ' ').trim().slice(0, 160)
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
