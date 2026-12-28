/** Edit batches, revision guards, atomic rollback, and Host sync of receipts. */
import { applyOperation, describeOperation } from './graph-ops.js'
import { captureEditorState } from './state.js'
import { readTabs } from './names.js'
import { applyWorkflowGraph } from './tabs.js'

/**
 * @typedef {'completed' | 'partial' | 'rolled_back' | 'rollback_failed' | 'sync_unconfirmed'} EditOutcome
 * @typedef {{applied: number, nodes: number, links: number, operations: any[],
 *   failed: {index: number, op: string | null, error: string} | null,
 *   revision: number | null, syncError: string | null, state?: EditOutcome}} EditReceipt
 */

export class EditBatchError extends Error {
  /** @param {EditReceipt} receipt */
  constructor(receipt) {
    const failure = receipt.failed
    super([
      failure === null ? null : `Edit at index ${failure.index} failed: ${failure.error}`,
      receipt.syncError,
    ].filter(Boolean).join('. '))
    this.receipt = receipt
  }
}
export class WorkflowChangedError extends Error {
  constructor(message = 'The active graph changed after it was read.') {
    super(message)
    this.code = 'WORKFLOW_CHANGED'
    this.retryable = false
  }
}
export class AtomicSnapshotUnavailableError extends Error {
  constructor(message = 'Atomic edit refused: the editor could not snapshot the canvas, so nothing was changed.') {
    super(message)
    this.code = 'ATOMIC_SNAPSHOT_UNAVAILABLE'
    this.retryable = false
  }
}
/**
 * UI-workflow signature of the live canvas, matching the Host's graphSignature.
 * Selection and the API prompt are omitted on purpose.
 * @param {any} app
 * @returns {string}
 */
export function liveGraphSignature(app) {
  const graph = app?.rootGraph ?? app?.graph
  if (graph === undefined || graph === null || typeof graph.serialize !== 'function') {
    throw new Error('ComfyUI graph is not ready')
  }
  const workflow = JSON.parse(JSON.stringify(graph.serialize()))
  if (workflow.extra !== null && typeof workflow.extra === 'object' && !Array.isArray(workflow.extra)) {
    delete workflow.extra.ds
    if (Object.keys(workflow.extra).length === 0) delete workflow.extra
  }
  return JSON.stringify(workflow)
}
/**
 * Path of the editor's active tab, or null when none is marked active.
 * @param {any} app
 * @returns {string | null}
 */
export function activeTabIdFromApp(app) {
  const active = readTabs(app).find(tab => tab.active === true)
  return typeof active?.path === 'string' && active.path.length > 0 ? active.path : null
}
/**
 * Refuse an edit whose Host target no longer matches this panel's live state.
 * @param {any} app
 * @param {any} command
 * @param {string | null | undefined} connectionId
 */
export function assertEditTarget(app, command, connectionId) {
  const targetConnectionId = typeof command?.targetConnectionId === 'string' ? command.targetConnectionId : ''
  if (targetConnectionId.length > 0 && connectionId !== targetConnectionId) {
    throw new WorkflowChangedError()
  }
  const targetTabId = typeof command?.targetTabId === 'string' ? command.targetTabId : ''
  if (targetTabId.length > 0 && activeTabIdFromApp(app) !== targetTabId) {
    throw new WorkflowChangedError()
  }
  const targetGraphSignature = typeof command?.targetGraphSignature === 'string' ? command.targetGraphSignature : ''
  if (targetGraphSignature.length > 0 && liveGraphSignature(app) !== targetGraphSignature) {
    throw new WorkflowChangedError()
  }
}
/**
 * Run the edit batch without capturing history or syncing.
 * @param {any} app
 * @param {any[]} operations
 * @param {any} liteGraph
 * @returns {{applied: any[], failed: EditReceipt['failed'], touched: Set<number>, parts: string[], nodes: number, links: number}}
 */
export function executeOperations(app, operations, liteGraph) {
  const graph = app.rootGraph ?? app.graph
  if (graph === undefined || graph === null || liteGraph == null) throw new Error('ComfyUI graph is not ready')
  const applied = []
  const touched = new Set()
  const parts = []
  /** @type {EditReceipt['failed']} */
  let failed = null
  for (const [index, operation] of operations.entries()) {
    let result
    try {
      result = applyOperation({ graph, LiteGraph: liteGraph, app, operation })
    } catch (error) {
      failed = { index, op: operation?.op ?? null, error: error instanceof Error ? error.message : String(error) }
      break
    }
    applied.push(result)
    const ids = [operation?.id, result?.id, operation?.to?.id, operation?.from?.id]
    for (const id of ids) if (Number.isSafeInteger(Number(id))) touched.add(Number(id))
    parts.push(describeOperation(operation, result))
  }
  return {
    applied,
    failed,
    touched,
    parts,
    nodes: graph._nodes?.length ?? 0,
    links: graph.links?.size ?? Object.keys(graph.links ?? {}).length,
  }
}
/**
 * Mark the canvas dirty, capture ComfyUI's native change tracker, and toast.
 * @param {any} app
 * @param {{applied: any[], parts: string[], touched: Set<number>, onApplied?: (summary: string, touched: Set<number>) => void}} batch
 */
export function finalizeEditorState(app, { applied, parts, touched, onApplied }) {
  const graph = app.rootGraph ?? app.graph
  try {
    graph?.setDirtyCanvas?.(true, true)
    if (applied.length > 0) captureEditorState(app)
    if (parts.length > 0) onApplied?.(parts.join(' · '), touched)
  } catch {
    // A redraw or toast failure must not prevent the graph from syncing.
  }
}
/**
 * Ask the Host to acknowledge the current canvas. Never rolls the canvas back.
 * @param {EditReceipt} receipt
 * @param {() => Promise<number | null>} sync
 * @returns {Promise<EditReceipt>}
 */
export async function synchronizeResult(receipt, sync) {
  const unconfirmed = 'The Host did not confirm the updated graph. Check the editor before retrying the edit'
  try {
    const revision = await sync()
    if (Number.isSafeInteger(revision)) receipt.revision = revision
    else {
      receipt.syncError = unconfirmed
      receipt.state = 'sync_unconfirmed'
    }
  } catch (error) {
    receipt.syncError = `${unconfirmed} (${error instanceof Error ? error.message : String(error)})`
    receipt.state = 'sync_unconfirmed'
  }
  return receipt
}
/**
 * Restore a pre-batch UI workflow and verify the live signature matches.
 * @param {any} app
 * @param {any} snapshot
 * @param {() => void} [beforeLoad]
 * @param {() => boolean} [isCurrent]
 * @returns {Promise<boolean>}
 */
export async function restoreEditSnapshot(app, snapshot, beforeLoad, isCurrent) {
  const expected = JSON.stringify((() => {
    const copy = JSON.parse(JSON.stringify(snapshot))
    if (copy.extra !== null && typeof copy.extra === 'object' && !Array.isArray(copy.extra)) {
      delete copy.extra.ds
      if (Object.keys(copy.extra).length === 0) delete copy.extra
    }
    return copy
  })())
  const guard = typeof isCurrent === 'function'
    ? () => liveGraphSignature(app) === expected || isCurrent()
    : undefined
  try {
    const active = app?.extensionManager?.workflow?.activeWorkflow ?? null
    await applyWorkflowGraph(app, snapshot, active, undefined, beforeLoad, guard)
    captureEditorState(app)
    return liveGraphSignature(app) === expected
  } catch {
    return false
  }
}
/**
 * Apply edits in order and sync the graph even if an operation fails after mutating it.
 * @param {any} app - the editor's `comfyAPI.app.app`.
 * @param {any[]} operations - the edit batch.
 * @param {{liteGraph: any, sync: () => Promise<number | null>, onApplied?: (summary: string, touched: Set<number>) => void, atomic?: boolean}} hooks
 *   `sync` returns the revision acknowledged by the Host.
 * @returns {Promise<EditReceipt>}
 */
export async function applyEdits(app, operations, { liteGraph, sync, onApplied, atomic = false }) {
  const graph = app.rootGraph ?? app.graph
  if (graph === undefined || graph === null || liteGraph == null) throw new Error('ComfyUI graph is not ready')
  /** @type {any | null} */
  let snapshot = null
  if (atomic === true) {
    // Atomic batches need a restore point before any mutation. A missing or
    // failing serialize must refuse the whole batch rather than risk
    // rollback_failed with a partially edited canvas.
    if (typeof graph.serialize !== 'function') throw new AtomicSnapshotUnavailableError()
    try { snapshot = JSON.parse(JSON.stringify(graph.serialize())) } catch { snapshot = null }
    if (snapshot === null) throw new AtomicSnapshotUnavailableError()
  }
  const batch = executeOperations(app, operations, liteGraph)
  if (batch.failed !== null && atomic === true) {
    /** @type {EditReceipt} */
    const receipt = {
      applied: 0,
      nodes: batch.nodes,
      links: batch.links,
      operations: [],
      failed: batch.failed,
      revision: null,
      syncError: null,
      state: 'rollback_failed',
    }
    if (snapshot !== null) {
      const restored = await restoreEditSnapshot(app, snapshot)
      if (restored) {
        receipt.state = 'rolled_back'
        receipt.nodes = graph._nodes?.length ?? receipt.nodes
        receipt.links = graph.links?.size ?? Object.keys(graph.links ?? {}).length
        await synchronizeResult(receipt, sync)
        throw new EditBatchError(receipt)
      }
    }
    // Restore failed: leave the partial canvas, finalize and sync so the Host sees it.
    finalizeEditorState(app, { applied: batch.applied, parts: batch.parts, touched: batch.touched, onApplied })
    receipt.applied = batch.applied.length
    receipt.operations = batch.applied
    receipt.nodes = graph._nodes?.length ?? receipt.nodes
    receipt.links = graph.links?.size ?? Object.keys(graph.links ?? {}).length
    await synchronizeResult(receipt, sync)
    throw new EditBatchError(receipt)
  }
  finalizeEditorState(app, { applied: batch.applied, parts: batch.parts, touched: batch.touched, onApplied })
  /** @type {EditReceipt} */
  const receipt = {
    applied: batch.applied.length,
    nodes: graph._nodes?.length ?? batch.nodes,
    links: graph.links?.size ?? Object.keys(graph.links ?? {}).length,
    operations: batch.applied,
    failed: batch.failed,
    revision: null,
    syncError: null,
    state: batch.failed === null ? 'completed' : 'partial',
  }
  await synchronizeResult(receipt, sync)
  // A sync failure must not roll the canvas back: the user may have edited since.
  if (batch.failed !== null || receipt.syncError !== null) throw new EditBatchError(receipt)
  return receipt
}
