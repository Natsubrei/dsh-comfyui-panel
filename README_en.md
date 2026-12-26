# dsh-comfyui-panel

![dsh-comfyui-panel social preview: the ComfyUI canvas and the assistant beside it](https://raw.githubusercontent.com/Natsubrei/dsh-comfyui-panel/main/docs/social-preview.png)

[简体中文](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/README.md) · [English](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/README_en.md)

[![npm version](https://img.shields.io/npm/v/dsh-comfyui-panel)](https://www.npmjs.com/package/dsh-comfyui-panel)
[![GitHub stars](https://img.shields.io/github/stars/Natsubrei/dsh-comfyui-panel?style=social)](https://github.com/Natsubrei/dsh-comfyui-panel)
[![test](https://github.com/Natsubrei/dsh-comfyui-panel/actions/workflows/test.yml/badge.svg)](https://github.com/Natsubrei/dsh-comfyui-panel/actions/workflows/test.yml)
[![license](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Open ComfyUI in DeepSeek Harness (DSH) and chat with the assistant beside your canvas. Ask it to explain a node, adjust settings, check for missing models, or run the workflow and show you the result.

![The DeepSeek sticker workflow on the ComfyUI canvas, with the Assistant beside it](https://raw.githubusercontent.com/Natsubrei/dsh-comfyui-panel/main/docs/panel.png)

## Install

The plugin connects to an existing ComfyUI server. If you need to set one up, follow the [ComfyUI installation guide](https://docs.comfy.org/installation). This version of the plugin supports DSH `>=0.1.2-alpha.4 <0.4.0-0`. To install DSH with npm, use a Node.js version in the `engines.node` range for your DSH release and run `npm i -g @deepseek-ai/dsh`.

In the DSH web or desktop app, open **Plugins → Add plugin → Install a third-party plugin** from the left sidebar and enter `dsh-comfyui-panel`.

You can also install into the `web` profile from the CLI. If DSH is already running, restart it after the installation and refresh the browser.

```bash
dsh plugin --profile web add dsh-comfyui-panel
```

To install from the plugin market, enable `@deepseek-ai/dsh-experimental-plugin-market-bundle` under **Plugins → Experimental plugins**. Open **Discover → Add index source** and paste this URL.

```text
https://raw.githubusercontent.com/Natsubrei/dsh-comfyui-panel/main/market/index.json
```

## Quick start

1. Open **ComfyUI** from the DSH sidebar. The panel connects to `http://127.0.0.1:8188` by default. **Server online** or **External** in the top bar means it’s ready.
2. If your local server is stopped, open **Settings**, enter the ComfyUI directory, and choose **Check directory**, then **Save and start**. If you’ve already saved the directory, click **Start** on the canvas. For a different port or a remote server, [change the connection address](#change-the-connection-address) first.
3. In **Workflows**, choose **Preview** beside a file, then **Open workflow**. For a file on your computer, choose **Import JSON / ZIP**, review the results, then choose **Open as draft**.
4. Once the workflow syncs, select **Explain this workflow** or **Check for missing dependencies** in an empty **Assistant** conversation. Review the draft before sending it. For a workflow like the one above, try “Change the character’s pose in the prompt to a heart gesture, run it once, and show me the result.”

Select the workflow name in the top bar to see the node count, revision, and last sync time. Switching pages preserves your edits and camera position. Esc closes the preview or file name form first. Press it again to return to the canvas. The panel follows your DSH theme. Choose the canvas colors in ComfyUI’s appearance settings.

## Using the Assistant

Click the Assistant icon at the right end of the top bar to show or hide the conversation. On wide screens, drag the divider to resize the sidebar, or focus it with Tab and use the left and right arrow keys. On narrow screens the Assistant starts closed. Esc closes an open menu first, then the Assistant.

An empty conversation offers questions based on the current canvas. Ask for help connecting to ComfyUI, choosing a saved workflow for a blank canvas, or understanding, checking and tuning a workflow with nodes. Choosing a question fills in a draft. The suggestions disappear once you start typing.

- **Messages** — Press Enter to send or Shift+Enter for a new line. While the assistant is running, Enter follows DSH’s busy-Enter setting (queue by default; the other option is steer), and Ctrl/Cmd+Enter does the opposite. With an empty input and queued messages, Ctrl/Cmd+Enter steers every queued message. The send button names the action: **Send message**, **Queue message**, or **Steer message**. You can also paste a UTF-8 `.txt`, `.md`, or `.json` file. The message and attachment together can contain up to 4,000 characters. Upload images under **Inputs**.
- **Model and permissions** — Click the model label above the input to open **Model and reasoning effort**: choose **Model** or **Reasoning effort** to open its list, with a search box when more than four models are available. Effort names come from the model catalog as-is (such as Off, Low, High, Max, or Default). Click the permission label to change permissions separately; enabling `danger-full-access` requires confirmation.
- **Conversation history** — The sidebar shows DSH’s latest transcript window (up to 500 messages, at least 50 messages and two turns). **Load earlier** at the top pages back, keeping the rows already loaded. Thinking, context injections, and session recall appear as collapsible rows; expanded tool arguments and results show their full input and output (up to 64,000 characters each).
- **Tool approvals** — A dot on the Assistant icon means a request is waiting. Open the sidebar, review the tool and its arguments, and choose **Allow once** or **Reject**.
- **Cancelling a run** — The run bar shows only runs owned by this conversation. **Cancel** goes through the Host, which checks that the job belongs to this session before cancelling it, so it never interrupts another session's running job. Once ComfyUI confirms the interruption, you can choose **Stop assistant** in the banner if the assistant is still working.
- **New session** — Starts a new conversation only; the canvas tab on screen stays unchanged. Switching between conversations never changes your open workflow: every conversation reads and edits the canvas you currently have open. Choose a different workflow yourself when you want a different graph. If the composer has unsent text or an attachment, the panel asks before clearing it.

Type `/` to see the commands available in this session. Use the arrow keys to select a command, Enter to confirm, or Esc to close the menu. Commands that need arguments appear in the input for you to complete. Others run immediately.

![The command menu above the Assistant input after typing a slash](https://raw.githubusercontent.com/Natsubrei/dsh-comfyui-panel/main/docs/commands.png)

## Workflows and Discover

**Workflows** lists files in the connected ComfyUI user’s `workflows/` directory. Choose **Save current canvas**, enter a name, and click **Save as new file**. You can include a folder, such as `landscapes/Dusk`. If the file exists, the panel asks for a different name. Other sessions using the same directory can open the saved file.

### Check dependencies

Choose **Preview** beside a file or **Check current canvas** to inspect your edits. The panel checks node types, models used by supported loaders, and input images referenced by `LoadImage` and `LoadImageMask`. For missing dependencies, review any suggested alternatives. **Ask Assistant** adds the issue to your draft so you can review it before sending.

The check covers images directly in the input directory. Images in subfolders, output or temporary directories, and files referenced by `LoadImageOutput` appear under **Unverified**. The check never installs nodes, downloads models, or runs a workflow. A run can still fail for other reasons, such as insufficient GPU memory.

![Dependency check for the current canvas with the option to save a copy under a new name](https://raw.githubusercontent.com/Natsubrei/dsh-comfyui-panel/main/docs/library.png)

### Open a workflow or a copy

- **Open workflow** switches to the existing tab for the same path and keeps your unsaved edits. If the file has changed since the preview, review the updated results before opening it again.
- **Open copy** lets you edit a copy in a separate tab. Choose **Open as draft** for a local import or Civitai download you haven’t saved yet.
- When you open a workflow, the panel tries to refresh node definitions so ComfyUI can see newly added models and input images. It closes the previous blank draft unless you started editing it during the refresh.

### Search Civitai or import a local file

**Discover** opens ranked by this week’s downloads on Civitai. Choose a different period (today, this month, this year or all time), sort by rating or date, or search for a term such as `upscale`.

Click a card’s description to read the author’s full notes. You can switch to **Models** to check dependencies and return to the same filters, results and scroll position.

Choose **Preview** to download and check a workflow. If a download requires a login, choose **Open source page**, sign in and download the file, then choose **Import local file**. You can also set `CIVITAI_API_KEY` before starting DSH to download directly. Inspect third-party workflows before running them.

**Workflows** offers **Import JSON / ZIP**. On **Discover**, when a file requires a signed-in download, the prompt also offers **Import local file**. Choose a ComfyUI canvas workflow. API prompts lack the data needed to restore the canvas. If a ZIP contains multiple workflows, you can switch between them. Uploads and downloads are limited to 12 MB per file. The extracted JSON files together must also fit within 12 MB. For larger archives, extract them locally and import one JSON file at a time.

## Inputs, Outputs, and Models

- **Inputs** lists top-level PNG, JPEG, and WebP files available to `LoadImage`. Uploads can be up to 20 MiB each. If a filter hides a new image, choose **Show upload** to clear filters. Click a thumbnail to enlarge it, or choose **Add to canvas** to create a `LoadImage` node and return to the canvas.
- **Models** lets you search installed models by category and filename. Hover a row and click the copy icon on the right to copy its relative path. For an empty category, check `models/<category>` on the server.
- **Outputs** shows the 10 most recent runs in this session. Use the dropdown to switch runs and **Follow latest** to return to the latest results. Each page shows up to 8 files, and you can filter the current page by filename. You can also download the originals, choose **Copy to inputs** for PNG, JPEG, and WebP images, or inspect the node and reason when a run fails.

Click **Run failed** in the top bar to open the corresponding run, then choose **Ask why this run failed**. To discuss a result, enlarge a PNG, JPEG or WebP image and select **Ask about this image**. Both actions append the relevant IDs to your draft so the assistant can retrieve that specific run or image after you send it. Image analysis requires a model that supports vision.

**Deleting files** is available only when the panel started a local ComfyUI, its folder is confirmed, and the current settings apply. Only supported media files at the top level of the input or output directory can be deleted. Confirming permanently deletes the file, and this cannot be undone.

![The generated DeepSeek sticker in Outputs with Download and Copy to inputs controls](https://raw.githubusercontent.com/Natsubrei/dsh-comfyui-panel/main/docs/latest-run.png)

## Settings

**Connection** shows the server address and who manages it. The panel can start and stop local ComfyUI servers over a direct HTTP connection. Remote servers, HTTPS addresses, and proxies with a path prefix show **Connection only**. Manage them on the server host. If the top bar shows **External**, stop the server where you started it.

### Start a local server

In **Startup settings**, enter the directory containing `main.py` on the DSH host. For the Windows portable build, you can enter the outer folder you extracted. **Check directory** shows the Python command without running it. Enable **Start with DSH** to start ComfyUI automatically.

Expand **Input, output and CPU options** to enter absolute paths for the input and output directories. Leave the fields blank to use ComfyUI’s defaults. Saved changes take effect the next time the panel starts ComfyUI. For a server managed by the panel, choose **Restart to apply**. Restarting interrupts active jobs for all users and reloads the canvas. Save your work first.

- If startup fails, check the error and any log path on the canvas or in Settings. If startup times out while the process is still running, wait or stop the process before trying again.
- If you see `Torch not compiled with CUDA enabled`, **Run on CPU** (`--cpu`) can get you started, though generation will be slower. For GPU acceleration, install a compatible PyTorch build in the Python environment ComfyUI uses, such as CUDA for NVIDIA or ROCm for supported AMD cards. Then turn off **Run on CPU**.
- The panel takes control of an existing server only if it can identify the process listening on the port and verify its working directory. On Windows, an existing server typically appears as **External**.

### Change the connection address

In your DSH profile’s `cordis.patch.yml`, use the same `id` to override the plugin configuration. Set `upstream` to your server address. The patch replaces the entire `config` block, so keep `prefix: /comfyui` and any other options you need.

```yaml
- insert:
    - id: dsh-comfyui-panel
      name: dsh-comfyui-panel
      config:
        upstream: http://127.0.0.1:8188
        prefix: /comfyui
```

For a custom start command, health checks, or a restart policy, see the [supervise guide](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/supervise.md). With supervision enabled, Settings shows **Managed by profile** and hides the startup form.

![Connection details and process controls in Settings with profile supervision enabled](https://raw.githubusercontent.com/Natsubrei/dsh-comfyui-panel/main/docs/settings.png)

## Assistant tools

Reading or saving the canvas requires a synced or restored workflow in the current session. Running it also requires an API prompt. Listing, reading, or saving files on the server requires a ComfyUI connection. DSH stores session drafts, run records, and settings in `dsh_comfyui`. If storage is unavailable, data held in memory may be lost on restart.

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

### Editing and running workflows

- **Find nodes** with `nodeIds`, `nodeTypes`, or `search` (an empty array `[]` matches no nodes). Expand the search with `upstreamDepth` and `downstreamDepth`. Control the result with `includeWidgets`, `includeConnections`, `fullWidgets`, and `limit`.
- **Protect edits** by passing the `revision` you read as `expectedRevision` when editing or running. `comfyui_edit` rejects values that are not non-negative integers. Read the canvas again after `WORKFLOW_CHANGED`. By default, edits stop at the first failure and keep earlier changes. `atomic: true` rolls back on failure. `ATOMIC_SNAPSHOT_UNAVAILABLE` means the panel couldn’t take a snapshot and left the canvas unchanged. Check the canvas before retrying after `syncError`.
- **Try temporary settings** with `overrides` for numbers, text, booleans, or menu choices. When `/object_info` is available, the tool checks types, ranges, and choices. Invalid overrides return `INVALID_OVERRIDES`. If only some outputs fail validation, the result includes `node_errors`. The workflow embedded in a `SaveImage` PNG still uses the canvas settings.
- **Check progress or outputs** by passing the returned `prompt_id` as `promptId`. With the panel open, the Host also tracks jobs started with **Run** in the editor once it receives an execution event. After 30 minutes without confirmation, the status becomes `lost`. Check again with `promptId`.
- **Avoid duplicate runs** if submission returns `submission_unknown`. Pass `submissionId` to `comfyui_progress` before trying again. `recovered` means the job was found. `expired` means the record expired or is unavailable in this session.
- **Check cancellation** in the result. `deleted` means the job was removed from the queue, `interrupt_requested` means an interruption was requested, and `interrupted` means it was confirmed. If `durable: false`, the record is in memory and a later lookup retries the save.
- **Show images in the conversation** with `wait=true` on `comfyui_run` or `mode=attach` on `comfyui_outputs`. The Assistant cannot display a Markdown image that points to a workspace file path.

## Compatibility and security

- The panel was verified with `comfyui-frontend-package` 1.61.13. `comfyui_status` flags a different or unknown version.
- Tools use workflow names relative to `workflows/` without the `.json` extension.
- The ComfyUI frontend and custom node interfaces run in an iframe on the DSH origin. Use trusted node packs and a trusted `upstream`. See the [security policy](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/SECURITY.md) for proxy credentials and access controls.
