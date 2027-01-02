# ComfyUI integration surface

The panel uses ComfyUI frontend APIs that can change between releases. Repeat the checks below after upgrading. Last verified with `comfyui-frontend-package` 1.61.13.

## Editor surface

The editor runs in a same-origin iframe. The desk response supplies `x-comfyui-prefix` (`/comfyui` for the original server, `/comfyui-<fingerprint>` for other addresses). Access the app through `iframe.contentWindow.comfyAPI.app.app`. Wait for the app and check `app.isGraphReady` before reading `rootGraph` to avoid the warning “ComfyApp graph accessed before initialization”.

| Member | Relied on for |
| --- | --- |
| `app.rootGraph` / `app.graph` | The top-level graph and the graph currently displayed. |
| `app.canvas.ds` | Camera position and zoom. PNG capture uses `app.canvas.canvas.toDataURL('image/png')`. |
| `app.graphToPrompt()` | Builds the API prompt. If it throws, the UI workflow still syncs. |
| `app.api` | Provides `clientId`, execution events, and `fetchApi` for user workflows. |
| `app.extensionManager.workflow` | Manages tabs through `openWorkflows`, `isActive`, `getWorkflowByPath`, `createNewTemporary`, and `closeWorkflow`. Each tab holds its own `activeState`. |
| `app.extensionManager.dialog` | Opens `dirtyClose` for a modified file. |
| `app.loadGraphData(graph, clean, restoreView, workflow, { isCurrent })` | The fourth argument picks the tab that receives the graph. The fifth lets the frontend recheck a guard immediately before replacing the graph; returning `false` cancels the load. |
| `app.reloadNodeDefs()` | Refreshes definitions before loading. The panel falls back to `refreshComboInNodes()` when the method is missing and continues after a failure or a five-second timeout. |

`source.connect()` can report success even when a dynamic input redirects the link. The panel checks both node IDs and both slot indices on the stored link.

## Camera and viewport

- Convert graph coordinates with `screen = (graph + ds.offset) * ds.scale`.
- The panel and Host strip `extra.ds` before comparing or storing workflows so that panning, zooming, and resizing leave `revision` unchanged.
- The revision shown in the panel is the one returned by the Host. Forced syncs of an unchanged graph and failed requests do not advance it.
- `Comfy.Canvas.FitView` can zoom in on the selection. The panel then fits the bounds of all nodes. A workflow file stores the camera of the window that saved it, which may still contain every node while squeezing the graph into a corner; so the frame check is “camera equals the fit this viewport gets” (full scale and centered), not “every node is visible”. It checks again at 700 ms intervals, up to twice, in case the frontend restores a cached view. It skips empty graphs to avoid the “Empty canvas” notification.
- After the first frame, a `ResizeObserver` on the canvas refits the bounds when the iframe changes size (the assistant dock opening, closing, or being dragged), as long as the camera still equals the last fit. A pan or zoom the user made is left alone.

## Draft protection

- The Host tags edit commands with the session turn when available. The receiving window retains a detached pre-edit graph for the latest turn on one tab. Snapshot the result before the async sync starts. Undo checks the live tab and camera-stripped graph again after the Host sync, before `loadGraphData`, and through its `isCurrent` option at the point where ComfyUI replaces the graph. Both `reloadNodeDefs()` and the frontend's workflow load queue can yield to new edits. A cancelled or conflicted load leaves the live graph intact and offers a temporary copy. Older frontends that ignore the fifth argument cannot cancel a queued restore.
- Programmatic edits can bypass the change tracker’s mouse and keyboard listeners. The panel calls `activeWorkflow.changeTracker.captureCanvasState()` after edits and before checking `isModified` in the workflow library. Older frontends use `checkState()`.
- **Open workflow** in the library reuses a tab with the path `workflows/<name>.json` and preserves unsaved edits. The `comfyui_workflow_load` tool reloads the file from disk. Use `comfyui_workflow_switch` to resume editing an open tab.
- A blank draft tab is closed after a load only if it was empty before, is still empty afterwards, is inactive, and uniquely owns its path.
- Conversations are decoupled from editor tabs. **New session** and switching conversations never open or close editor tabs. Switching sessions resets the sync loop, cancelling its debounce and pending readers, and pushes the currently visible canvas into the new session's Host mirror.
- If the canvas or active tab still differs after three `graphToPrompt()` attempts, the panel discards that snapshot without posting it and retries on the next tick. A superseded generation or a reset epoch never posts.
- A Host `stale` refusal (another window or a clock jump) is not an error: the panel stays ready and retries with a fresh stamp on the next tick.
- The command channel decides which window may sync, including before the first snapshot. A `not_editor` receipt can have revision zero when the mirror is empty. Once the poll confirms edit rights, the panel resends its current graph.
- Closing the active tab switches to a neighbor first. In `dirtyClose`, confirm saves, deny discards, and cancel keeps the tab open. Programmatic tab close awaits `closeWorkflow(workflow, { warnIfUnsaved: false })` so its own confirmation does not double-prompt, treats `false` as not closed, and syncs only after the tab has actually closed.

## Workflow names and switching

- `path` identifies the file and `filename` labels the tab. “Unsaved Workflow” and its numbered variants identify drafts.
- `comfyui_workflow_load` looks for the indexed `workflows/<name>.json`, then a single open tab with that label, then the active draft. If none matches, it opens a temporary tab.
- To switch tabs, load the target’s `activeState` with that tab as the fourth argument. `openWorkflow(tab)` only changes the active pointer.
- Switching pages keeps the iframe mounted with `visibility: hidden` and `inert`.

## Execution identity

When connected, the editor supplies `app.api.clientId` for `comfyui_run`. Using another ID prevents the editor from receiving progress and previews. A second WebSocket with the same client ID would replace the editor connection.

Because `app.api` shares one WebSocket with other tabs and users of the same ComfyUI server, the run bar never claims events from it directly. The client relays mapped execution events to `POST /api/comfyui/events`, which returns `owned: true` only after checking the prompt against ComfyUI's queue/history metadata (`dsh_session_id` and `client_id`) and this session's ownership records. Only prompts the Host confirms are added to the run bar; previews apply only to that running prompt. Top-bar **Cancel** calls `POST /api/comfyui/cancel` (`{ sessionId, promptId }`) instead of ComfyUI's `/interrupt`, and the Host interrupts only a prompt that belongs to that session.

## Verify after a frontend upgrade

When testing **New session**, also run a workflow manually in the same iframe. The editor keeps its socket. For an unclaimed prompt whose socket appears in more than one session, the Host checks the active desk, the reporting window and ComfyUI's `create_time` in milliseconds against the desk switch time. Missing timestamps or a remote clock behind the Host can prevent attribution. Already owned prompts keep their original session. The run bar requires an explicit ownership receipt and processes replies in socket order.

1. In a disposable session, read `__COMFYUI_FRONTEND_VERSION__` in the iframe console and check the APIs above. Run `node test/ui/panel.mjs` (see `--help` for setup). Avoid `--reuse-session` on a live project because it changes the canvas and session state.
2. Pan and zoom. Confirm `revision` stays the same. Check that every node fits after loading and that empty graphs trigger no notification.
3. Edit a node with `comfyui_edit`. Without clicking the canvas, reopen the file from **Workflows**. Check that both the edit and the modified indicator remain.
4. Choose **New session**. Check that the open tabs and the canvas on screen stay unchanged, and that the assistant in the new conversation still reads that canvas. Delay `/object_info` and edit a blank draft while opening a saved workflow. Verify that the edit survives.
5. Ask the assistant to run a workflow. Check progress for the same prompt in the editor. Switch to **Models** and back. Verify that the iframe, socket, draft, and camera are unchanged.

If a member moved, search `comfyui_frontend_package/static/assets/` by symbol.
