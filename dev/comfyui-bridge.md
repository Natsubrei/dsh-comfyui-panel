# ComfyUI integration surface

This reference records the frontend internals used by the panel and the checks to repeat after an upgrade. The verified version is **comfyui-frontend 1.61.13**. The service route and `comfyui_status` report a different version as `mismatch` and a missing version as `unreported`. Both allow the editor to load.

## Editor readiness

The panel proxies the standard `comfyui-frontend-package` build under `/comfyui/`. Its asset URLs are relative and its API base comes from the path. The same-origin iframe exposes the editor through a legacy compatibility shim.

```js
const win = document.querySelector('.dsh-comfyui-frame').contentWindow
const app = win.comfyAPI.app.app
```

Wait for the shim and `app.isGraphReady` before reading `rootGraph`. Reading it early logs `ComfyApp graph accessed before initialization`. Older frontends without `isGraphReady` use the graph-availability check.

| Member | Used for |
| --- | --- |
| `app.rootGraph` / `app.graph` | Top-level `LGraph` and the graph currently displayed. |
| `app.canvas` / `app.canvasInternal` | `LGraphCanvas`, its `ds` camera and `selected_nodes` map. |
| `app.canvas.canvas` | The canvas element used for PNG capture via `toDataURL('image/png')`. |
| `app.rootGraphRef.value` | Vue-level reference to the top-level graph. |
| `app.graphToPrompt()` | API prompt in `{ output }`, keyed by node id. |
| `app.api` | `clientId`, frontend events, and `fetchApi` requests for user workflows. |
| `app.extensionManager.command.execute(id)` | Registered actions such as Fit. |
| `app.extensionManager.workflow` / `app.extensionManager.dialog` | Workflow names, tab identity, and save prompts. |
| `app.loadGraphData(graph, clean, restoreView, workflow)` | Replace or switch graphs. The fourth argument is a workflow or `null`. |
| `app.reloadNodeDefs()` / `app.refreshComboInNodes()` | Refresh node definitions before loading a workflow or adding an input image. The second method is a fallback when the first is unavailable. The panel waits up to five seconds and tolerates a failed refresh. |
| `comfyAPI.defaultGraph.blankGraph` | 0-node graph for a new session tab. If it is missing or already has nodes, the panel uses `{ nodes: [], links: [], last_node_id: 0, last_link_id: 0, version: 0.4 }`. |

## Graph, camera, and sync

- `rootGraph.serialize()` returns the canonical UI workflow. Live node ids and link endpoint ids can be strings such as `'9'`; serialization produces numbers. `projectGraph` normalizes them and the Host accepts canonical safe integer strings. It drops non-canonical node ids such as `'09'` or `'9.0'`. The Host uses the raw workflow as a projection fallback when no semantic nodes remain.
- The standard frontend stores the camera in `extra.ds` when `saveViewportWithGraph` is enabled. The panel and Host strip that field and then any empty `extra` when comparing or storing workflows. This keeps zoom, pan, and resize from advancing `revision`. Live `node.pos` and `node.size` are typed arrays and serialize as arrays.
- `graphToPrompt()` returns `{ output: { [nodeId]: { class_type, inputs } } }` for `/prompt`. If conversion throws, the panel still syncs the UI workflow and its read-only projection.
- While visible, the panel checks for changes every 1.2 seconds and forces a sync every 30 seconds. The snapshot includes the UI workflow, read-only projection, API prompt, editor socket id, and current tabs. Only a state POST with `accepted: true` can supply the edit receipt’s revision. A superseded POST can return newer Host state, so the receipt reports `syncError` for the unacknowledged snapshot.
- `source.connect(outputSlot, target, inputSlot)` returns a link on success. The edit bridge checks the link stored at the requested input in `graph.links`. Its `origin_id`, `origin_slot`, `target_id`, and `target_slot` must match, including when a dynamic input redirects the connection.
- `LiteGraph.createNode()` creates `Note` and `MarkdownNote` with a `text` widget. Both annotations stay on the canvas and are absent from the API prompt. The editor stores `node.title` and `node.mode` (0 for always, 2 for mute, 4 for bypass). Node resizing uses `computeSize()` and `setSize()` when available.
- `new LiteGraph.LGraphGroup(title)` creates a group. `graph.add()` and `graph.remove()` update `graph.groups` or `graph._groups`. `group.resizeTo(nodes, padding)` fits a selection, with a fallback to node bounds. The serialized `groups` array carries `id`, `title`, `bounding` and `color`. In 1.61.13 the renderer uses the global `GROUP_TEXT_SIZE` and group serialization omits `font_size`, so edits reject `fontSize`.

The camera projection is `screen = (graph + ds.offset) * ds.scale`. In graph space the viewport starts at `-offset` and ends at `size / scale - offset`. Use this for overlays and layout inspection.

The panel frames a loaded graph so every node is inside the viewport. It runs `Comfy.Canvas.FitView`, then fits the node bounds: FitView frames the selection and animates, so a selected node would otherwise stay near 250%, and the bounds write stops that animation. The fit repeats after 700ms, up to twice, in case a cached camera is restored. An empty graph is skipped, avoiding the `Empty canvas` toast. The zoom menu remains the manual Fit control.

## Workflow names and tabs

In the workflow store at `app.extensionManager.workflow`, `path` identifies the file and `filename` labels the tab. A file tab with `path = workflows/album/portrait.json` uses `filename = portrait`. The session reports `album/portrait`. The 1.61 store also writes `Unsaved Workflow` and numbered variants into `filename` for temporary tabs, so the panel treats those labels as missing file identity.

- The panel reports a workflow name when it changes and reports the editor’s file identity on every sync. When the editor leaves a file, the Host drops a name derived from that file and retains a name assigned by a tool.
- The panel follows a changed Host name only after `app.api.fetchApi('/userdata?dir=workflows&recurse=true')` confirms the file exists. The frontend’s own path convention keeps Save, the modified dot, and `getWorkflowByPath` in agreement.
- Loading calls `loadGraphData(graph, true, false, workflow)` (`clean`, then `restore_view`), awaits it, and syncs. The fourth argument is the indexed `workflows/<name>.json`, else the one open tab with that label, else the active draft. A temporary tab opens only when all three are missing. Fetch a file for debugging as `/userdata/workflows%2F<name>.json`.
- A fresh temporary tab can already be flagged `isModified`. Automatic cleanup calls `closeWorkflow(tab, { warnIfUnsaved: false })` only for a draft observed empty before loading and still empty in `activeState` and any retained `tab.graph` after switching. The tab must be inactive and uniquely own its path. A missing current snapshot keeps the tab open. During node refresh, a new edit must reach the tracker before the panel leaves that draft. An aborted session request stops before `loadGraphData`.
- `openWorkflows` lists tabs, `isActive(tab)` identifies the one displayed, and `activeState` holds its last graph. The Host keeps the tab list in memory outside the workflow revision. To switch, load `activeState` with the tab as the fourth argument. `openWorkflow(tab)` only moves the active pointer.
- Before switching desk sessions, the panel checks `isModified` on `activeWorkflow` and `openWorkflows`. It also treats a temporary active graph with nodes in `(app.rootGraph ?? app.graph)._nodes` as unsaved. Test a newly imported graph and a modified background tab. Cancel **New session** and verify the original editor remains mounted.
- **New session** keeps the same iframe. It snapshots the live graph with `serialize()` (not a stale `activeState`), then calls `workflow.createNewTemporary(undefined, blankGraph)` and `loadGraphData(blankGraph, true, false, tab)`. A missing helper falls back to a null workflow argument. A new 0-node tab opens beside the current one. Sync stays paused until that tab is active and `_nodes.length` is 0. Switching back activates the remembered tab before the next post. If the blank tab fails, the snapshot is loaded back into the previous tab and the session does not change. An iframe that is not ready yet still allows the new conversation; sync stays paused until the blank tab is showing. A session this page has no tab for is not overwritten when its mirror already has nodes or the summary cannot be read. Reloading the iframe forgets remembered tabs.
- `closeWorkflow(tab)` removes the entry and its draft. Switch to a neighbor before closing the active tab, or call `loadGraphData()` for the default graph when closing the only tab. For a dirty file, `app.extensionManager.dialog.confirm({ type: 'dirtyClose', itemList: [path], denyLabel })` asks the user. Confirm uses `saveWorkflow(workflow)`, deny discards the edits, and cancel preserves the tab. The tool reports once the dialog is open and refuses the operation if the required APIs are unavailable.

`activeWorkflow.changeTracker.captureCanvasState()` records the live graph in that tab. The frontend also calls it on `mouseup` and `keyup`. A panel edit has neither, so after an `applyEdits` batch with at least one applied operation, and again before **Open workflow** reads `isModified`, the panel calls `captureCanvasState()` on the active tab. An older frontend falls back to `checkState()`, which forwards to the same method. A missing or throwing tracker does not fail the edit. The comparison ignores node `order` and `extra.ds`. A wildcard slot (`*`) resolved during load can mark an opened workflow modified. In 1.61.13 the method serializes `workflow.graph`, the graph adopted as `rootGraph` when that tab was loaded. It returns without writing `isModified` when that graph is missing, the tracker is loading or restoring, or the canvas is owned by another workflow.

## Workbench pages

Switching pages keeps the editor iframe at its original size with `visibility: hidden` and `inert`. After a frontend upgrade, verify that switching to **Models** and back preserves the same iframe document, socket, draft, and camera.

**Save as new file** sends the UI graph to `POST /userdata/{file}?overwrite=false`, with the entire `workflows/<name>.json` path encoded as one segment. ComfyUI returns a JSON path or HTTP 409 on conflict. After saving, `app.extensionManager.workflow.syncWorkflows()` refreshes the editor’s file index. A named load also refreshes a missing index entry.

On **Workflows** and **Discover**, opening a checked file calls `loadGraphData(graph, true, false, target)` and then returns to **Canvas**. `target` is the open tab whose `path` is `workflows/<name>.json`, or the indexed workflow when that tab is closed. A modified tab is not overwritten: the panel loads its `activeState` and leaves every other draft open. The modified check runs only after `captureCanvasState()`, so an edit from `comfyui_edit` or **Add LoadImage** is kept even when the canvas was not clicked. An explicit copy, and an external import that has no file yet, never passes that file object. The panel calls `workflow.createNewTemporary('<stem>.json', graph)` and loads that object, so the store keeps the path key and the label. When the helper is missing, the fourth argument is `null` (an unnamed temporary). The panel does not rewrite `path` or `filename`. In a disposable user directory, edit a draft, save `album/portrait`, and open it twice. The first open uses the file tab; the second shows that same tab and keeps its edits when the tab is modified. Open an unsaved import and check the tab label. Verify a duplicate save fails without changing the file and preview alone leaves the tab list and revision unchanged.

Inputs use the `LoadImage` combo on `/object_info/LoadImage`. Upload and output reuse post `image`, `type=input`, `overwrite=false` to `/upload/image` and display the returned filename. For a newly added `LoadImage`, the panel adds the selected name to the image widget’s `options.values` array if absent. Upload after the editor has loaded, repeat with the same filename, then check the new node’s value, dropdown options and preview. Verify a run with a nested output folder copies the original through `/view`. Model folders and relative names come from `/models` and `/models/{folder}`. Check a nonempty category and a filename filter after an upgrade.

## Execution events and socket identity

ComfyUI sends execution events to the client associated with the queued prompt. Each sync reports the editor’s `app.api.clientId`, falling back to the iframe’s `window.name` or `sessionStorage`. `comfyui_run` uses that id as `client_id`. A different id leaves the editor without run progress, preview, and history updates even when the PNG reaches disk.

The parent subscribes to the editor’s `api` `EventTarget` and forwards run events to the Host. It resubscribes when that object changes after a reload. A second WebSocket with the same client id would replace the editor connection. `mapApiEvent` normalizes `executing` (a node id), `status` (queue state), and the other event bodies. Runtime failures carry a `node_id` in `execution_error`, including the copy in history.

**Outputs** uses `/history/{prompt_id}` from the Host tracker. Saved files come from `outputs[*].images`, `gifs`, and `videos`. A preview fetches `/view` with `filename`, `subfolder`, `type=output`, and `preview=webp`. Download uses the same route without the preview parameter. Videos, including `SaveVideo` results stored in `images`, are downloaded without a preview.

`comfyui_workflow_check` reads `/object_info/{class}` for each active node type. An HTTP 200 empty object means that class is not installed. Model lists come from combo inputs on known core loaders.

## Verify after a frontend upgrade

1. In the iframe console, read `__COMFYUI_FRONTEND_VERSION__` and inspect `Object.keys(comfyAPI.app.app)`. Verify the members above after the graph becomes ready. Run the [browser check](../test/ui/README.md).
2. Serialize a panned graph. Confirm `extra.ds` is present and pan and zoom leave the Host revision unchanged. Verify initial framing with a populated graph and no toast with an empty graph.
3. In a scratch workflow, connect compatible slots with `comfyui_edit` and inspect all four endpoint fields on the input’s link. Verify that incompatible slots report a failed edit.
4. Open a saved workflow and a temporary tab. Check `openWorkflows`, which tab `isActive` reports, and whether switching repaints the canvas and preserves edits. Open the same saved file again from **Workflows** and confirm a modified tab is reused rather than copied. Change a widget with `comfyui_edit` without clicking the canvas, open that file again, and confirm the edit and the modified dot remain. Verify the save prompt for a dirty file and the active tab after closing its neighbor. **New session** must leave the previous tab and its nodes in place and show a tab whose `_nodes.length` is 0.
5. Queue a real run from the model and inspect the editor and Host progress for the same prompt. Open **Outputs**, check its preview, and download an original PNG. For an execution error, verify that the page reports the node and the exception. Follow the [manual panel checks](panel-check.md#manual-checks).
6. Add a checkpoint or image after the editor opens and load a workflow using it. Check that its dropdown updates. Delay `/object_info` and add a node or group to an empty draft during the refresh. Verify the draft survives. Repeat without edits and check that the empty tab closes. Switch sessions during a delayed template request and verify the new canvas stays unchanged.
7. Create both note types, edit their text, resize them and wrap them in a colored group. Change a sampler title and mode. Verify the workflow after save and reload, and inspect `graphToPrompt()` for the muted node and annotations. Remove the group, check its nodes remain, then undo the removal.

If a member moved, search the installed frontend’s `comfyui_frontend_package/static/assets/` bundle by symbol. In 1.61.13, `isGraphReady`, `graphToPrompt`, `rootGraph`, and `loadGraphData` are in `app-*.js`, the workflow store (`openWorkflows`, `getWorkflowByPath`, `saveWorkflow`, `activeState`, `createNewTemporary`) and `comfyAPI.app.app` are reached through `AgentPanelRoot-*.js` and the app shim, `captureCanvasState` and `checkState` are in `workflowService-*.js`, and the save dialog is in `dialogService-*.js`. Bundle hashes vary between builds. For minified files, inspect a small slice around the matching symbol instead of printing the entire line.
