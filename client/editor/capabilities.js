/**
 * Local capability probes for the live ComfyUI frontend.
 *
 * These are plain presence checks on the app object — no protocol version or
 * handshake. Callers decide what to refuse when a capability is missing.
 */

/**
 * @param {any} app - the editor's `comfyAPI.app.app`, or null before boot.
 * @returns {{
 *   graphRead: boolean,
 *   promptConversion: boolean,
 *   workflowTabs: boolean,
 *   screenshot: boolean,
 *   fitView: boolean,
 *   loadGraph: boolean,
 * }}
 */
export function getCapabilities(app) {
  const graph = app?.rootGraph ?? app?.graph
  const canvas = app?.canvas?.canvas
  const manager = app?.extensionManager?.workflow
  return {
    graphRead: graph !== null && graph !== undefined && typeof graph.serialize === 'function',
    promptConversion: typeof app?.graphToPrompt === 'function',
    workflowTabs: manager !== null && manager !== undefined,
    screenshot: canvas !== null && canvas !== undefined && typeof canvas.toDataURL === 'function',
    fitView: typeof app?.extensionManager?.command?.execute === 'function',
    loadGraph: typeof app?.loadGraphData === 'function',
  }
}

/**
 * Whether the editor can be read and edited right now.
 * @param {any} app
 * @returns {boolean}
 */
export function isEditorReady(app) {
  if (app === null || app === undefined) return false
  if (typeof app.isGraphReady === 'function' && app.isGraphReady() !== true) return false
  const caps = getCapabilities(app)
  return caps.graphRead === true
}
