# ComfyUI integration surface

Frontend internals the panel relies on that no automated check covers, and the manual checks to repeat after a frontend upgrade. Verified against **comfyui-frontend 1.61.13**.

## Editor surface

The editor runs in a same-origin iframe under /comfyui/ and is reached through the legacy shim: iframe.contentWindow.comfyAPI.app.app. Wait for the shim and app.isGraphReady before reading rootGraph, or the console logs "ComfyApp graph accessed before initialization".

| Member | Relied on for |
| --- | --- |
| app.rootGraph / app.graph | Top-level graph and the graph displayed. |
| app.canvas.ds | Camera; PNG capture uses app.canvas.canvas.toDataURL('image/png'). |
| app.graphToPrompt() | API prompt. If it throws, the UI workflow still syncs. |
| app.api | clientId, execution events, fetchApi for user workflows. |
| app.extensionManager.workflow | Tab store: openWorkflows, isActive, activeState, getWorkflowByPath, createNewTemporary, closeWorkflow. |
| app.extensionManager.dialog | dirtyClose confirmation for a modified file. |
| app.loadGraphData(graph, clean, restoreView, workflow) | The fourth argument picks the tab that receives the graph. |
| app.reloadNodeDefs() | Refreshed before a load; the panel waits up to 5 s and tolerates failure. |

source.connect() can report success while a dynamic input redirects the link, so an edit verifies the four endpoint fields of the stored link.

## Camera and viewport

- screen = (graph + ds.offset) * ds.scale.
- The frontend stores the camera in extra.ds. The panel and Host strip extra.ds before comparing or storing, so pan, zoom, and resize never advance revision.
- Framing runs Comfy.Canvas.FitView, then fits node bounds: FitView frames the selection and animates, which would leave a selected node near 250%. The fit repeats after 700 ms, up to twice, in case a cached camera is restored. Empty graphs are skipped to avoid the "Empty canvas" toast.

## Draft protection

- A panel edit fires no mouseup or keyup, so the change tracker misses it. After an applied edit batch, and before opening a workflow reads isModified, the panel calls activeWorkflow.changeTracker.captureCanvasState() (older frontends: checkState()).
- Opening a saved file reuses the open tab with path workflows/<name>.json. If that tab is modified, its activeState is loaded instead of being overwritten.
- A blank draft tab is closed after a load only if it was empty before, is still empty afterwards, is inactive, and uniquely owns its path.
- Before switching desk sessions, isModified is checked on every open tab, and a temporary active graph with nodes counts as unsaved.
- New session snapshots the live graph with serialize() (not a stale activeState) and opens a blank tab. Sync stays paused until that tab is active and empty; if it fails, the snapshot is restored and the session does not change.
- Closing the active tab switches to a neighbor first. In dirtyClose, confirm saves, deny discards, cancel keeps the tab.

## Workflow names and switching

- path identifies the file, filename labels the tab. "Unsaved Workflow" and numbered variants mean no file identity.
- A load picks the indexed workflows/<name>.json, else the one open tab with that label, else the active draft; only then does a temporary tab open.
- To switch tabs, load the target's activeState with that tab as the fourth argument. openWorkflow(tab) only moves the active pointer.
- Workbench page switches keep the iframe mounted (visibility: hidden, inert).

## Execution identity

comfyui_run queues with the editor's app.api.clientId. Another id leaves the editor without progress and previews even though output reaches disk. A second WebSocket with the same client id would replace the editor connection.

## Verify after a frontend upgrade

1. Read __COMFYUI_FRONTEND_VERSION__ in the iframe console, check the members above, and run node test/ui/panel.mjs.
2. Pan and zoom; revision must not change. Check framing on a populated graph and no toast on an empty one.
3. Reopen a file whose tab comfyui_edit modified without a canvas click: the edit and modified dot must remain.
4. New session must keep the previous tab and show an empty tab. Delay /object_info and edit an empty draft during refresh; it must survive.
5. Queue a run from the model; the editor must show progress for the same prompt. Switch to Models and back; iframe, socket, draft, and camera must be unchanged.

If a member moved, search comfyui_frontend_package/static/assets/ by symbol.
