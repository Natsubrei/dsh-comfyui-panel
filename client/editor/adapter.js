/**
 * EditorAdapter: the only object UI, commands, and sync use to reach ComfyUI.
 *
 * Plain JavaScript — not RPC. Callers stay free of comfyAPI / LiteGraph /
 * Vue-store details. The sync loop still reads the legacy view methods
 * (graph, serialize, selection, name, tabs, clientId, project, toPrompt)
 * so createSync keeps its existing contract.
 */

import { frontendClientId } from './access.js'
import { getCapabilities, isEditorReady } from './capabilities.js'
import { projectGraph, applyOperation as applyGraphOperation } from './graph-ops.js'
import { workflowNameFromEditor, readTabs } from './names.js'
import {
  applyEdits,
  restoreEditSnapshot,
  executeOperations,
  finalizeEditorState,
  synchronizeResult,
  assertEditTarget,
  liveGraphSignature,
  activeTabIdFromApp,
  EditBatchError,
  WorkflowChangedError,
  AtomicSnapshotUnavailableError,
} from './transaction.js'
import { loadWorkflow, switchTab, closeTab, applyWorkflowGraph } from './tabs.js'
import { captureEditorState } from './state.js'
import { captureGraph } from './screenshot.js'
import { fitCanvas, frameLoadedGraph, flashNodes } from './layout.js'
import { relayEditorEvents } from './events.js'

/**
 * Build an EditorAdapter bound to one ComfyUI app / iframe window.
 *
 * @param {any} app - the editor's `comfyAPI.app.app`.
 * @param {Window | null | undefined} win - the editor iframe's window.
 * @param {{
 *   liteGraph?: any,
 *   sync?: () => Promise<number | null | boolean>,
 *   onApplied?: (summary: string, touched: Set<number>) => void,
 *   applyEvent?: (event: any) => void,
 *   postEvent?: (event: any) => void,
 * }} [hooks] - collaborators the modify helpers need when used from commands.
 * @returns {any} the adapter surface.
 */
export function createEditorAdapter(app, win, hooks = {}) {
  /** @type {Array<() => void>} */
  const disposers = []

  const graphOf = () => app.rootGraph ?? app.graph

  const adapter = {
    // --- read ---------------------------------------------------------------
    isReady: () => isEditorReady(app),
    getCapabilities: () => getCapabilities(app),
    /**
     * UI workflow, selection, name, and projection for one Host push / tool read.
     * @returns {{ workflow: any, selection: number[], name: string | null, project: any, tabs: any[] }}
     */
    readSnapshot: () => {
      const graph = graphOf()
      if (graph === null || graph === undefined || typeof graph.serialize !== 'function') {
        throw new Error('ComfyUI graph is not ready')
      }
      return {
        workflow: JSON.parse(JSON.stringify(graph.serialize())),
        selection: Object.keys(app.canvas?.selected_nodes ?? {})
          .map(Number)
          .filter(Number.isInteger),
        name: workflowNameFromEditor(app),
        project: projectGraph(app),
        tabs: readTabs(app),
      }
    },
    getPrompt: () => {
      if (typeof app?.graphToPrompt !== 'function') {
        throw new Error('This ComfyUI frontend cannot convert the graph to a prompt')
      }
      return app.graphToPrompt()
    },
    getTabs: () => readTabs(app),

    // --- modify -------------------------------------------------------------
    /**
     * Apply one LiteGraph operation on the live canvas.
     * Prefer `applyEdits` / command batches for Host-driven edits.
     */
    applyOperation: (operation) => {
      const liteGraph = hooks.liteGraph ?? /** @type {any} */ (win)?.LiteGraph ?? /** @type {any} */ (globalThis).LiteGraph
      return applyGraphOperation({ graph: graphOf(), LiteGraph: liteGraph, app, operation })
    },
    /**
     * Apply an edit batch with the same protection as the Host command path.
     * @param {any[]} operations
     * @param {{ atomic?: boolean, liteGraph?: any, sync?: () => Promise<number | null>, onApplied?: Function }} [options]
     */
    applyEdits: (operations, options = {}) => {
      const liteGraph = options.liteGraph ?? hooks.liteGraph ?? /** @type {any} */ (win)?.LiteGraph ?? /** @type {any} */ (globalThis).LiteGraph
      const sync = options.sync ?? hooks.sync
      if (typeof sync !== 'function') throw new Error('EditorAdapter.applyEdits needs a sync hook')
      const onApplied = options.onApplied ?? hooks.onApplied
      return applyEdits(app, operations, {
        liteGraph,
        sync: /** @type {() => Promise<number | null>} */ (sync),
        onApplied: onApplied ? (summary, touched) => { onApplied(summary, touched) } : undefined,
        atomic: options.atomic === true,
      })
    },
    restoreSnapshot: (snapshot) => restoreEditSnapshot(app, snapshot),
    loadWorkflow: (workflow, options = {}) => {
      const sync = options.sync ?? hooks.sync
      if (typeof sync !== 'function') throw new Error('EditorAdapter.loadWorkflow needs a sync hook')
      return loadWorkflow(app, workflow, {
        fit: options.fit ?? (() => frameLoadedGraph(app)),
        sync: async () => Boolean(await sync()),
        name: options.name ?? null,
      })
    },
    switchTab: (target, options = {}) => {
      const sync = options.sync ?? hooks.sync
      if (typeof sync !== 'function') throw new Error('EditorAdapter.switchTab needs a sync hook')
      return switchTab(app, target, {
        fit: options.fit ?? (() => frameLoadedGraph(app)),
        sync: async () => Boolean(await sync()),
      })
    },
    closeTab: (target, options = {}) => {
      const sync = options.sync ?? hooks.sync
      if (typeof sync !== 'function') throw new Error('EditorAdapter.closeTab needs a sync hook')
      return closeTab(app, target, {
        sync: async () => Boolean(await sync()),
      })
    },

    // --- helpers ------------------------------------------------------------
    captureEditorState: () => captureEditorState(app),
    captureScreenshot: () => captureGraph(app),
    fitCanvas: () => fitCanvas(app),
    frameLoadedGraph: (options) => frameLoadedGraph(app, options),
    flashNodes: (ids) => flashNodes(app, ids),
    /**
     * Subscribe to ComfyUI API events. Returns an unsubscribe function.
     * @param {{ applyEvent?: Function, postEvent?: Function }} [handlers]
     */
    subscribeEvents: (handlers = {}) => {
      const api = app?.api
      if (api === null || api === undefined) return () => {}
      const dispose = relayEditorEvents(api, {
        applyEvent: handlers.applyEvent ?? hooks.applyEvent ?? (() => {}),
        postEvent: handlers.postEvent ?? hooks.postEvent ?? (() => {}),
      })
      disposers.push(dispose)
      return dispose
    },
    dispose: () => {
      while (disposers.length > 0) {
        try { disposers.pop()?.() } catch { /* ignore */ }
      }
    },

    // --- legacy sync view (createSync) --------------------------------------
    graph: () => graphOf(),
    serialize: () => graphOf().serialize(),
    selection: () => Object.keys(app.canvas?.selected_nodes ?? {})
      .map(Number)
      .filter(Number.isInteger),
    name: () => workflowNameFromEditor(app),
    tabs: () => readTabs(app),
    clientId: () => frontendClientId(win, app),
    project: () => projectGraph(app),
    toPrompt: () => app.graphToPrompt(),

    // --- escape hatches used by the panel while it migrates -----------------
    /** @deprecated Prefer adapter methods; exposed for command wiring. */
    app: () => app,
    win: () => win,
    liveGraphSignature: () => liveGraphSignature(app),
    activeTabId: () => activeTabIdFromApp(app),
    assertEditTarget: (command, connectionId) => assertEditTarget(app, command, connectionId),
    executeOperations: (operations, liteGraph) => executeOperations(app, operations, liteGraph),
    finalizeEditorState: (batch) => finalizeEditorState(app, batch),
    synchronizeResult: (receipt, sync) => synchronizeResult(receipt, sync),
    applyWorkflowGraph: (workflow, target) => applyWorkflowGraph(app, workflow, target),
  }

  return adapter
}

/** @deprecated Use createEditorAdapter. Kept for call sites and tests during the split. */
export function editorAdapter(app, win) {
  return createEditorAdapter(app, win)
}

export {
  EditBatchError,
  WorkflowChangedError,
  AtomicSnapshotUnavailableError,
  applyEdits,
  restoreEditSnapshot,
  assertEditTarget,
  liveGraphSignature,
  activeTabIdFromApp,
}
