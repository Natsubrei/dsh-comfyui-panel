# Assistant tools

[Project home](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/README_en.md) · [User guide](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/guide_en.md) · [Configuration and troubleshooting](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/configuration_en.md) · [简体中文](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/tools.md)

The assistant calls these 18 tools to edit the canvas, check dependencies, and run workflows. Reading or saving the canvas requires a synced or restored workflow in the current session. Running it also requires an API prompt. Listing, reading, or saving files on the server requires a ComfyUI connection. DSH stores session drafts, run records, and settings in `dsh_comfyui`; a different server address uses a separate storage domain. If storage is unavailable, data held in memory may be lost on restart.

## Tool reference

| Tool | What it does | Panel must be open |
| --- | --- | --- |
| `comfyui_status` | Checks the server, editor, tabs, workflow, storage, and latest run. `diagnostics` suggests troubleshooting steps. | No |
| `comfyui_graph_read` | Reads nodes, titles, widgets, links, and groups. Use `layout=true` for positions and overlaps (up to 600 nodes, with `truncated` flags when capped) or `full=true` for the raw workflow and API prompt. | No |
| `comfyui_node_info` | Looks up node types and input definitions, including the frontend-only `Note` and `MarkdownNote` nodes. | No |
| `comfyui_edit` | Edits nodes, widgets, and links. Adds notes, changes titles (`set_title`) and execution modes (`set_mode`), and manages groups (`add_group`, `update_group`, `remove_group`). | Yes |
| `comfyui_screenshot` | Saves the canvas as a PNG and returns a path you can open with `read_image`. | Yes |
| `comfyui_run` | Queues the workflow and returns `prompt_id` and the seeds used. `wait=true` waits for results, attaches up to four images (each up to 20 MiB), and returns a compact status, failing node, and error summary instead of raw history. | No |
| `comfyui_progress` | Checks run status and outputs. The Host keeps tracking the job after the panel closes. Per-node progress and live previews require the panel. | No |
| `comfyui_cancel` | Removes a queued job or requests an interruption for a running job. | No |
| `comfyui_outputs` | Lists the ten most recent runs. With `promptId`, set `mode` to `metadata` for file IDs, `attach` for up to four images, or `save` to save images or videos. | No |
| `comfyui_library` | Searches and checks Civitai workflows, saves a new file, lists inputs and models, or copies an output image from this session to inputs. | No |
| `comfyui_workflow_check` | Checks the nodes, models, and input images for the current canvas or a saved workflow. | No |
| `comfyui_workflow_list` | Lists up to 100 recently modified workflow files and marks the current workflow. | No |
| `comfyui_workflow_save` | Saves the canvas to ComfyUI. Replacing a file requires `overwrite: true`. | No |
| `comfyui_workflow_load` | Reloads a workflow by name from disk and syncs the canvas. Save your edits first, as loading can replace unsaved changes. | Yes |
| `comfyui_workflow_switch` | Switches to an open tab by `name` and keeps unsaved edits. Use `path` when names match. | Yes |
| `comfyui_workflow_close` | Closes a tab with `confirm: true` after the user agrees. Modified files open a save dialog. Temporary tabs with unsaved changes stay open. | Yes |
| `comfyui_workflow_export` | Exports the canvas or a saved workflow as JSON in the session workspace. | No |
| `comfyui_workflow_import` | Imports workflow JSON from the session workspace and checks dependencies. Replacing a file requires `overwrite: true`. | No |

## Editing and running workflows

- **Find nodes** with `nodeIds`, `nodeTypes`, or `search` (an empty array `[]` matches no nodes). Expand the search with `upstreamDepth` and `downstreamDepth`. Control the result with `includeWidgets`, `includeConnections`, `fullWidgets`, and `limit`.
- **Protect edits** by passing the `revision` you read as `expectedRevision` when editing or running. `comfyui_edit` rejects values that are not non-negative integers. Read the canvas again after `WORKFLOW_CHANGED`. By default, edits stop at the first failure and keep earlier changes. `atomic: true` rolls back on failure. `ATOMIC_SNAPSHOT_UNAVAILABLE` means the panel couldn’t take a snapshot and left the canvas unchanged. Check the canvas before retrying after `syncError`.
- **Try temporary settings** with `overrides` for numbers, text, booleans, or menu choices. When `/object_info` is available, the tool checks types, ranges, and choices. Invalid overrides return `INVALID_OVERRIDES`. If only some outputs fail validation, the result includes `node_errors`. The workflow embedded in a `SaveImage` PNG still uses the canvas settings.
- **Check progress or outputs** by passing the returned `prompt_id` as `promptId`. With the panel open, the Host tracks manual editor runs once it confirms ownership. When conversations share a connection, it also checks the window and `create_time`. After 30 minutes without confirmation, the status becomes `lost`. Check again with `promptId`.
- **Avoid duplicate runs** if submission returns `submission_unknown`. Pass `submissionId` to `comfyui_progress` before trying again. `recovered` means the job was found. `expired` means the record expired or is unavailable in this session.
- **Check cancellation** in the result. `cancelled: true` with `action: 'deleted'` or `'interrupted'` means the job was removed from the queue or confirmed interrupted. `action: 'interrupt_requested'` with `pending: true` means the interruption was requested but not yet confirmed. `settled`, `absent`, or `delete_unconfirmed` (with `cancelled: false`) mean the job had already finished, was no longer queued, or could not be confirmed deleted. If `durable: false`, the record is in memory and a later lookup retries the save.
- **Page through a batch** with `promptId` and `mode=metadata` on `comfyui_outputs`. Each page has up to eight files in `items`. `total` counts all listed saved files. Pass `nextOffset` as the next `offset` until it is `null`, or request one to four files by `outputIds`. Existing callers that need the full `outputs` field must set `includeRaw=true`. That field includes all raw node outputs regardless of page or file selection.
- **Show images in the conversation** with `wait=true` on `comfyui_run` or `mode=attach` on `comfyui_outputs`. The Assistant cannot display a Markdown image that points to a workspace file path.
