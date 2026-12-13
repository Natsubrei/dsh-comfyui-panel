/** Resolve the ComfyUI app and its socket client id from the iframe. */
/**
 * The client id the embedded ComfyUI frontend is connected with.
 *
 * ComfyUI addresses execution events to the client that queued the prompt
 * (`server.send_sync(..., server.client_id)`). A Host-queued prompt has to
 * carry the id of a socket the editor is listening on, or the run happens
 * with no queue entry, no node progress, no preview, and nothing in the
 * panel's history. Two sources hold it, and the editor's own `api` is the
 * authoritative one: `window.name` and `sessionStorage` are what ComfyUI's
 * api keeps for the id the server assigned.
 * @param {Window | null | undefined} win - the editor iframe's window.
 * @param {any} app - the editor's `comfyAPI.app.app`, when it has one.
 * @returns {string | null} the id to queue under, or `null` when unknown.
 */
export function frontendClientId(win, app) {
  const usable = value => typeof value === 'string' && /^[0-9a-z]{8,64}$/i.test(value)
  if (usable(app?.api?.clientId)) return app.api.clientId
  if (win === null || win === undefined) return null
  try {
    if (usable(win.name)) return win.name
    const stored = win.sessionStorage?.getItem('clientId')
    if (usable(stored)) return stored
  } catch {
    // Cross-origin iframe or blocked storage: the Host falls back to its
    // own client id, and the run stays invisible to the UI.
  }
  return null
}
/**
 * The embedded editor's app, but only once its graph exists.
 *
 * Reading `rootGraph` before setup makes the frontend log "ComfyApp graph
 * accessed before initialization", and the first sync tick lands exactly in
 * that window. `isGraphReady` answers without touching the getter; older
 * frontends do not expose it, so an undefined answer falls through and
 * behaves as before.
 * @param {any} win - the editor iframe's window (`comfyAPI` is the frontend's own global).
 * @returns {any | null} the app when its graph is ready, else null.
 */
export function panelApp(win) {
  const app = win?.comfyAPI?.app?.app
  if (app === undefined || app === null) return null
  if (app.isGraphReady === false) return null
  return app
}
