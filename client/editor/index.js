/** Editor access surface for the panel (ComfyUI internals stay behind the adapter). */

export { panelApp, frontendClientId } from './access.js'
export { getCapabilities, isEditorReady } from './capabilities.js'
export {
  UNSAVED_WORKFLOW,
  workflowNameFromEditor,
  openTabEntries,
  tabLabel,
  readTabs,
  findTab,
  bindWorkflowLabel,
  workflowFileExists,
} from './names.js'
export {
  findNode,
  coerceWidgetValue,
  projectValue,
  projectGraph,
  applyOperation,
  describeOperation,
  MAX_VALUE_STRING,
  MAX_PROJECTED_ENTRIES,
} from './graph-ops.js'
export {
  FIT_COMMAND,
  FRAME_SETTLE_MS,
  visibleRect,
  nodeBounds,
  viewShowsAll,
  fitCanvas,
  fitCanvasByBounds,
  frameGraphNow,
  frameLoadedGraph,
  flashNodes,
} from './layout.js'
export { captureEditorState } from './state.js'
export { captureGraph } from './screenshot.js'
export {
  refreshWorkflowFiles,
  applyWorkflowGraph,
  fileWorkflow,
  isDraftTab,
  hasUnsavedWorkflow,
  BLANK_WORKFLOW,
  blankWorkflowGraph,
  liveNodeCount,
  sessionCanvasAction,
  readSessionMirror,
  showOpenTab,
  closeIdleTab,
  openBlankTab,
  adoptSessionCanvas,
  namedOpenTab,
  loadTarget,
  closeReplacedDraft,
  loadWorkflow,
  activateTab,
  switchTab,
  closeTab,
  closeModifiedTab,
  performClose,
} from './tabs.js'
export {
  EditBatchError,
  WorkflowChangedError,
  AtomicSnapshotUnavailableError,
  liveGraphSignature,
  activeTabIdFromApp,
  assertEditTarget,
  executeOperations,
  finalizeEditorState,
  synchronizeResult,
  restoreEditSnapshot,
  applyEdits,
} from './transaction.js'
export {
  isBlob,
  readPreview,
  progressSummary,
  outputFiles,
  emptyRun,
  applyRunEvent,
  runLabel,
  cancelLabel,
  offerRelayEvent,
  mapApiEvent,
  relayEditorEvents,
} from './events.js'
export { createEditorAdapter, editorAdapter } from './adapter.js'
