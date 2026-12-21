# dsh-comfyui-panel

[简体中文](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/README.md) · [English](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/README_en.md)

[![npm version](https://img.shields.io/npm/v/dsh-comfyui-panel)](https://www.npmjs.com/package/dsh-comfyui-panel)
[![GitHub stars](https://img.shields.io/github/stars/Natsubrei/dsh-comfyui-panel?style=social)](https://github.com/Natsubrei/dsh-comfyui-panel)
[![test](https://github.com/Natsubrei/dsh-comfyui-panel/actions/workflows/test.yml/badge.svg)](https://github.com/Natsubrei/dsh-comfyui-panel/actions/workflows/test.yml)
[![license](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Open the ComfyUI editor inside DeepSeek Harness and ask the model in the right sidebar to read, edit, or run the current workflow. The panel uses your existing ComfyUI server and treats the workflow on the canvas as the source of truth.

## Install

DSH sets its own Node.js requirement, and it changes between DSH versions: follow the `engines.node` range declared by the DSH you install (currently `^24.22.3 || >=26.13.1`). If DSH is not installed yet, run `npm i -g @deepseek-ai/dsh`. The current source supports DSH `>=0.1.2-alpha.4 <0.4.0-0`. When installing from the plugin market, check the compatibility range for the selected release.

In the DSH web or desktop app, open **Plugins** in the left sidebar, choose **Add plugin → Install a third-party plugin**, and type the npm package name `dsh-comfyui-panel`. You can also install into the `web` profile from the CLI.

To browse by index instead, enable `@deepseek-ai/dsh-experimental-plugin-market-bundle` under **Experimental plugins** on the **Plugins** page, switch to the **Discover** tab, and add the following address with **Add index source**:

```text
https://raw.githubusercontent.com/Natsubrei/dsh-comfyui-panel/main/market/index.json
```

```bash
dsh plugin --profile web add dsh-comfyui-panel
```

If DSH was already running, restart it after the CLI install and refresh the browser. To install ComfyUI itself, follow the [official ComfyUI installation guide](https://docs.comfy.org/installation).

## Quick start

1. Open **ComfyUI** from the DSH left sidebar.
2. Wait for **Server online** or **External** in the top bar. To start a local ComfyUI, open **Settings**, enter the ComfyUI directory, click **Check directory**, then **Save and start**. With a saved directory you can also click **Start** on the stopped canvas. The default address is `http://127.0.0.1:8188`. See [Settings](#settings) to change ports.
3. In the input at the bottom of the Assistant sidebar, describe what you want. For example, “Set the sampling steps to 20, run it, and send me the result.” Paste a text, Markdown, or JSON file into the field to attach it. The model uses the canvas and tools in that session.

The workbench frame follows DSH’s light or dark theme. The top bar has **Canvas**, **Workflows**, **Discover**, **Inputs**, **Outputs**, **Models**, and **Settings**, plus the current workflow name and server status. Select the workflow name to see the node count, revision, and sync time. **Cancel** appears while a run can be cancelled. Select the Assistant icon at the right end to show or hide the conversation. On another page, Escape returns to **Canvas**, with the graph you were editing still there. On a narrow screen the bar wraps. Ordinary buttons keep a hairline border and a quiet fill. Primary actions use the theme emphasis, navigation and close stay lightweight, and stop or cancel use a separate destructive style. Search fields, inputs, and selects have the same kind of edge. Choose the editor’s palette in ComfyUI’s own appearance settings.

**Workflows**, **Inputs**, and **Models** share one compact error banner when they fail to load, with **Retry** and, when available, **Start**; a successful start reloads the list.

![ComfyUI workflow canvas, top bar with seven entries, and right conversation sidebar](https://raw.githubusercontent.com/Natsubrei/dsh-comfyui-panel/main/docs/panel.png)

On a wide workbench the Assistant sits beside the current page. On a narrower one it starts folded; when open, it covers the page with a dimmed backdrop and closes from its Close button, the backdrop, Escape, or by choosing another page. Drag the divider on the left edge of the Assistant sidebar to resize it, or focus the divider with Tab and use the left and right arrow keys. **New session** opens a blank canvas tab and a new conversation. The current tab stays open, and the previous session keeps its history. The panel asks for confirmation when it detects a draft, preview or unsaved edit. During IME composition, Enter stays with the input method. On narrow screens Escape closes the menu first, then the Assistant. Click the model or permission above the input to switch it. Enabling `danger-full-access` requires confirmation.

Type `/` to open the command menu. Use the arrow keys to select and Escape to close it. Commands that take arguments fill the input for you to finish. Other commands run immediately.

![Slash command menu above the conversation input, listing Goal, Plan, Compact, and Export](https://raw.githubusercontent.com/Natsubrei/dsh-comfyui-panel/main/docs/commands.png)

## Workflows and Discover

**Workflows** offers **Text to Image**, **Image to Image**, and **Hi-Res Fix**. This plugin builds them locally from built-in ComfyUI nodes; they are not author workflows from Civitai. The dismissible empty-canvas card says so, and opening one creates a draft without running it. The page also lists files under `workflows/` in the connected ComfyUI user directory. Choose **Save current canvas**, enter a file name and choose **Save as new file**. Subfolders such as `stickers/hello` are supported. If the file already exists, the panel asks for another name and preserves the original. Choose **Preview** to check a file or **Check current canvas** to inspect your edits. Escape closes the preview or naming form first. Press it again to return to the canvas.

![Workflows page showing dependency checks and the option to save a copy of the current canvas](https://raw.githubusercontent.com/Natsubrei/dsh-comfyui-panel/main/docs/library.png)

**Discover** searches Civitai. Search for a term such as `upscale`, and sort by downloads, rating, or date. If sorting fails, choose **Retry** to reload the first page. Cards show the cover, name, author, base model, and downloads, plus two lines of the author’s description. Select the description to read the full author notes in a dialog. Switch to **Models** to check dependencies and return to the same results and scroll position. **Import JSON / ZIP** also accepts local files.

1. Choose **Preview** and select a workflow if the ZIP contains several. Review missing nodes, missing models, missing input images, installed alternatives, and unverified checks. The check covers node types, supported model loaders, and files directly in the input directory. Images in output, temporary, or nested folders stay unverified. Other constraints such as GPU memory can still prevent a run. **Ask Assistant** appends the issue to an editable draft and stays on the current page. Review the draft, then send it yourself.
2. **Open workflow** returns to **Canvas**. If that file path is already open, the panel switches to its tab and keeps unsaved edits. Choose **Open copy** for a separate draft. If the file changed after preview, review the updated check before opening it again. **Save as new file** makes the workflow available to other sessions connected to the same server. Review third-party workflows before running them. Neither page installs nodes, downloads models, or runs workflows.

Civitai searches apply strict SFW filtering, hiding potentially adult results and showing the hidden count in the status line. Some authors require login for downloads; preflighting one shows quick actions to **Open source page** or **Import local file**, or you can set the `CIVITAI_API_KEY` environment variable before starting DSH for direct preflight. The primary file must be ComfyUI UI JSON or ZIP. The download and the total extracted JSON are each limited to 12 MB. For larger archives, extract locally and import one JSON file. API prompts lack the canvas data.

## Inputs, Outputs, and Models

- **Inputs** lists top-level PNG, JPEG, and WebP files available to `LoadImage`. Uploads up to 20 MB keep the current filter and appear first when they match. Choose **Show upload** or × in the search field to clear the filter. If ComfyUI returns a different filename, the panel says it saved a copy; if the same name was already present with unchanged content, it says the existing image was kept. **Add to canvas** adds a LoadImage node to the current canvas and returns to **Canvas**. Select a thumbnail to open a larger preview.
- **Outputs** lists this session’s ten most recent runs by time and short ID at the top. Choose **Follow latest** to resume automatic updates. Each page shows up to eight saved images or videos. Switching runs resets the page. You can download the originals, preview images, or copy a saved PNG, JPEG, or WebP image to inputs. Failed runs show the node and reason. These runs remain available after DSH restarts.
- **Models** filters installed files by ComfyUI category and filename. If a category fails to load, choose **Retry** to reload your selection. An empty category mentions `models/<category>` and does not tell you to click **Ask Assistant** when that button is absent. When models are listed, copy a relative path, or use **Ask Assistant** to add the name and category to the draft (stays on the current page).

![Outputs page showing a completed run, its output preview, and a download link](https://raw.githubusercontent.com/Natsubrei/dsh-comfyui-panel/main/docs/latest-run.png)

## Model tools

Reading or saving the current graph requires a synced or restored draft. Running also requires an API prompt. DSH keeps session drafts in `dsh_comfyui`, or in memory when storage is unavailable. Listing, reading and saving workflow files requires a connection to ComfyUI.

| Tool | What it does | Panel must be open |
| --- | --- | --- |
| `comfyui_status` | Checks the upstream, editor connection, workflow, storage, process, and latest run. `diagnostics` gives per-layer details and recovery steps. | No |
| `comfyui_graph_read` | Reads nodes, widgets, and links. Use `layout=true` for positions and overlaps or `full=true` for the raw workflow and API prompt. Optional filters: `nodeIds` / `nodeTypes` / `search`, upstream/downstream depth, `includeWidgets` / `includeConnections` / `fullWidgets` / `limit`. Always returns `revision`. | No |
| `comfyui_node_info` | Looks up node types and input definitions. | No |
| `comfyui_edit` | Edits nodes (including custom `title` and `Note`/`MarkdownNote` nodes), links, widgets, groups (`add_group`/`update_group`/`remove_group`), and node execution mode (`set_mode`: active/mute/bypass) in order, stopping at the first failure. With `atomic: true`, the panel snapshots first and rolls back on failure; if a snapshot cannot be taken, it returns `ATOMIC_SNAPSHOT_UNAVAILABLE` without changing the canvas. The receipt reports the completed count, failure location and reason, and the accepted `revision` or `syncError`. | Yes |
| `comfyui_screenshot` | Saves the canvas as a PNG and returns a path you can open with `read_image`. | Yes |
| `comfyui_run` | Submits the synced API prompt and returns `prompt_id`. Optional `overrides` apply temporary scalar widget values for this run only (canvas unchanged; PNG still embeds the canvas workflow). When `/object_info` is available, overrides are also checked for INT/FLOAT ranges and COMBO choices; illegal values return `INVALID_OVERRIDES`. Optional `expectedRevision` returns `WORKFLOW_CHANGED` on mismatch. If some outputs fail validation, it includes `node_errors`. `wait=true` attaches up to four output images, 20 MB each, or lists the files when attachments are unavailable. | No |
| `comfyui_progress` | Checks run status and outputs in this session. The Host keeps tracking the run after the panel closes. Per-node progress and previews require the panel. After `comfyui_run` returns `submission_unknown`, pass that `submissionId` here: `recovered` on an exact match, `submission_unknown` if still unresolved, or `expired` when the intent timed out or is not held for this session. | No |
| `comfyui_cancel` | Cancels a run in this session. `deleted` means removed from the queue, `interrupt_requested` means an interrupt was sent, and `interrupted` means it was confirmed. `durable: false` means the record is currently held in memory. | No |
| `comfyui_library` | Searches Civitai workflows, checks dependencies, saves a new file, lists or builds this plugin's starter templates, lists inputs and models, or copies a session output image to inputs. | No |
| `comfyui_outputs` | Lists this session’s ten most recent runs, or gets outputs by `prompt_id`. `metadata` returns output IDs, `attach` attaches up to four PNG, JPEG, or WebP images, and `save` writes selected images or videos by ID. | No |
| `comfyui_workflow_check` | Checks the canvas or a saved file for missing node types, models, and images in the input directory. | No |
| `comfyui_workflow_save` | Saves the canvas to ComfyUI. Replacing a file requires `overwrite: true`. | No |
| `comfyui_workflow_list` | Lists up to 100 recently modified workflow files and marks the current workflow. | No |
| `comfyui_workflow_load` | Loads and syncs a file by name, frames every node, and replaces an open draft tab. | Yes |
| `comfyui_workflow_export` | Exports the canvas or a saved workflow as JSON inside the session workspace. | No |
| `comfyui_workflow_import` | Imports workflow JSON from the session workspace into ComfyUI and checks dependencies. Replacing a file requires `overwrite: true`. | No |
| `comfyui_workflow_switch` | Switches tabs by `name`, or by `path` when names match. Keeps unsaved edits. | Yes |
| `comfyui_workflow_close` | Closes a tab with `confirm: true` after the user agrees. An unsaved file tab opens ComfyUI’s save dialog. A temporary tab with unsaved changes stays open. | Yes |

If an edit returns `syncError`, check the canvas before retrying, since completed edits may still be there. When cancel returns `durable: false`, a later lookup of the run retries the write. `comfyui_run` with `wait=true` and `comfyui_outputs` with `attach` show images in the assistant column. A path saved into the workspace cannot be pasted as a markdown image; the column cannot open it.

While the panel is open, the Host also tracks runs started from the ComfyUI editor’s **Run** button once it receives an execution event. Tracking continues while the task is in the queue. After 30 consecutive minutes without confirmation, it reports `lost`. Use `comfyui_progress` with the `prompt_id` to check again. If a queue request returns `submission_unknown`, call the same tool with that `submissionId` instead of resubmitting. Drag a PNG produced by ComfyUI’s `SaveImage` back into the editor to restore its workflow.

## Settings

- **Connection** shows the server address and who manages the process. Only direct local HTTP connections support process controls. Remote servers, HTTPS and proxies with a path prefix show **Connection only**. Manage them on the server host. If ComfyUI Desktop uses a different port, set the address below.
- **Startup settings** take the directory containing `main.py` on the DSH host. For Windows portable, enter the outer folder you extracted. **Check directory** checks the entry file and shows the Python command without executing it. You can enable **Start with DSH**. A warning appears if settings are only in memory.
- Under **Input, output and CPU options**, use absolute paths or leave the fields empty for the ComfyUI defaults. When stopped with pending settings, choose **Save and start**. Changes to directories or CPU mode take effect the next time the panel starts ComfyUI. For a running panel-managed server, save the settings and choose **Restart to apply**. Restarting interrupts jobs for everyone using the server and reloads the canvas. Save your work first.
- **Startup errors** appear on the canvas and in Settings, with a log path when available. If startup times out while the process is alive, wait or stop it before trying again. The panel keeps the editor open during a brief connection loss.
- **When the GPU stays unused.** `Torch not compiled with CUDA enabled` means this PyTorch has neither CUDA nor ROCm, so it does not say whether the card is NVIDIA or AMD. **Run on CPU** adds `--cpu`: ComfyUI can start, slowly, with the GPU idle. Install the CUDA build for NVIDIA or the ROCm build for AMD, then leave it off. A ROCm build needs no extra flag.
- **Adopt a running process.** On Linux, the panel checks the process’s working directory using `/proc` or `lsof`. If it cannot verify the process, the top bar shows **External**. Stop an external process where it was launched. A server already running on Windows also stays external.

![Connection details and process controls in Settings](https://raw.githubusercontent.com/Natsubrei/dsh-comfyui-panel/main/docs/settings.png)

To change the address, use the same `id` to override the plugin row in the profile’s `cordis.patch.yml`. The patch replaces `config`, and `prefix` is fixed at `/comfyui`.

```yaml
- insert:
    - id: dsh-comfyui-panel
      name: dsh-comfyui-panel
      config:
        upstream: http://127.0.0.1:8188
        prefix: /comfyui
```

Panel settings are saved in `dsh_comfyui`. For a custom launch command, health checks, or restart policy, add a [supervise block](docs/supervise.md) to the plugin row. While enabled, the profile owns startup settings. The panel hides the form and preserves the command across restarts.

## Compatibility and trust

- The panel was last verified with `comfyui-frontend-package` 1.61.13. `comfyui_status` reports a different or unreported version. See the [ComfyUI integration notes](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/dev/comfyui-bridge.md) for the checks to run after an update.
- A workflow name is the relative path under `workflows/` without `.json`. Copy earlier DSH workflows to ComfyUI before asking the Assistant to load them by file name.
- The ComfyUI frontend and custom node interfaces run in a same-origin DSH iframe. Use trusted node packs and a trusted `upstream`. See the [security policy](SECURITY.md) for proxy credentials and access boundaries.

For development and testing, see the [contribution guide](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/CONTRIBUTING.md).
