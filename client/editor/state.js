/** Capture ComfyUI change-tracker state after panel-driven edits. */
/**
 * Record a graph change the panel made in the active tab's history.
 *
 * ComfyUI captures the canvas after the user's own mouse and keyboard
 * input. A panel edit has neither, so the tab kept `isModified` false and
 * an older `activeState`: opening the same file again replaced the edit,
 * and loading that tab again brought back the graph from before it.
 * @param {any} app - the editor's `comfyAPI.app.app`.
 * @returns {void}
 */
export function captureEditorState(app) {
  const tracker = app?.extensionManager?.workflow?.activeWorkflow?.changeTracker
  try {
    if (typeof tracker?.captureCanvasState === 'function') tracker.captureCanvasState()
    else if (typeof tracker?.checkState === 'function') tracker.checkState()
  } catch {
    // History is the editor's; a refused capture must not fail the edit.
  }
}
