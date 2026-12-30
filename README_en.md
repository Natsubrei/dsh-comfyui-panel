# dsh-comfyui-panel

![ComfyUI in DeepSeek Harness with the assistant beside the canvas](assets/readme/social-preview.png)

[简体中文](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/README.md) · [English](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/README_en.md)

[![npm version](https://img.shields.io/npm/v/dsh-comfyui-panel)](https://www.npmjs.com/package/dsh-comfyui-panel)
[![GitHub stars](https://img.shields.io/github/stars/Natsubrei/dsh-comfyui-panel?style=social)](https://github.com/Natsubrei/dsh-comfyui-panel)
[![test](https://github.com/Natsubrei/dsh-comfyui-panel/actions/workflows/test.yml/badge.svg)](https://github.com/Natsubrei/dsh-comfyui-panel/actions/workflows/test.yml)
[![license](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Open ComfyUI inside DeepSeek Harness (DSH), with the canvas, workflows, run results and assistant on the same page. The assistant reads the workflow in front of you: it explains nodes, checks dependencies, changes prompts or parameters, submits runs and finds the failing node when something breaks. Generated images come back into the conversation.

It fits editing someone else's workflow, iterating on renders and switching between several workflows. Switching chats never switches the canvas, preflight tells you what is missing before opening a file, and run history and failures stay on the same page.

- **Canvas and assistant together** — open ComfyUI from the DSH sidebar with the related chat on the right. Canvas view, open tabs and unsaved edits survive page changes.
- **Check before running** — preflight node types, model files and input images before opening or importing a workflow, with matching local candidates when something is missing.
- **The assistant edits the actual canvas** — it reads the current workflow, edits nodes and links with revision checks, submits jobs, queries progress, cancels runs and retrieves outputs.
- **Failures keep their context** — Outputs shows the failing node and ComfyUI's reason, and can append that run to the composer for the assistant to investigate.
- **Manage connections and startup** — connect to `http://127.0.0.1:8188` by default, start a local ComfyUI from Settings, test a remote address and save it through DSH.
- **Separate storage per server** — switching the ComfyUI address keeps assistant sessions, saved workflows, startup settings and media caches separate, and returning restores the original data.

[Install](#install) · [Quick start](#quick-start) · [Where it lives](#where-it-lives) · [One full iteration](#one-full-iteration) · [Features](#features) · [Assistant tools](#assistant-tools) · [Settings and connections](#settings-and-connections) · [Security and compatibility](#security-and-compatibility) · [Docs](#docs)

## Where it lives

The plugin fits into existing DSH surfaces instead of adding a separate management page:

| Surface | What you get |
| --- | --- |
| **ComfyUI** in the left sidebar | Main panel: canvas, My workflows, Discover, Inputs, Outputs, Models and Settings. |
| Workflow name in the top bar | Node count, workflow revision and last sync time; return to the canvas or open the workflow page. |
| **Assistant** on the right | Chat tied to the current canvas, workflow suggestions, tool calls, model and permission controls, run progress and Cancel. |
| **Settings** in the main panel | Current connection, server address, startup directory, input and output directories, CPU mode, start with DSH and diagnostics. |
| Assistant tools | 19 `comfyui_*` tools to read, edit, check, run and export workflows, and inspect or extract frames from generated media. |
| Slash command menu | Press `/` in the assistant composer to use commands and local skills available in the current DSH session. |

## Install

The plugin connects to an existing ComfyUI server. If you need to set one up, follow the [ComfyUI installation guide](https://docs.comfy.org/installation).

This version of the plugin supports DSH `>=0.1.2-alpha.4 <0.5.0-0`, capped at the 0.5.0 minor version so the current 0.4 series and earlier remain supported, and has runtime contracts verified against DSH `0.1.2-alpha.4`, `0.2.2-rc.5`, `0.3.0-rc.5`, `0.4.0-rc.1` and `0.4.0-rc.2`. To install DSH with npm, use a Node.js version in the `engines.node` range for your DSH release and run `npm i -g @deepseek-ai/dsh`.

### Install inside DSH

In the DSH web or desktop app, open **Plugins → Add plugin → Install a third-party plugin** from the left sidebar and enter `dsh-comfyui-panel`. Refresh or restart DSH when prompted.

### Install with the CLI

Install into the `web` profile:

```bash
dsh plugin --profile web add dsh-comfyui-panel
```

If DSH is already running, restart it after installation and refresh the browser.

### Install from the plugin market

Enable `@deepseek-ai/dsh-experimental-plugin-market-bundle` under **Plugins → Experimental plugins**. Open **Discover → Add index source** and paste this URL:

```text
https://raw.githubusercontent.com/Natsubrei/dsh-comfyui-panel/main/market/index.json
```

After installation, the plugin's DSH page displays this README directly. Connection, startup and troubleshooting details are also available under **Settings** in the panel.

## Quick start

1. Open **ComfyUI** from the DSH sidebar. It connects to `http://127.0.0.1:8188` by default; "local" means the machine running DSH. The top bar shows **Server online** or **External** once the server is ready for workflows.
2. If your local server is stopped, open **Settings → Startup settings**, enter the ComfyUI directory containing `main.py`, choose **Check directory**, then **Save and start**. To use another port or a remote server instead, fill in **ComfyUI server address**, choose **Test connection**, then **Save and reconnect**.
3. Pick a file under **My workflows**, click **Preview → Open workflow**, or choose **Import JSON / ZIP** for a local file. To keep the original untouched, choose **Open a copy** or **Open as draft**.
4. Once it syncs, click **Explain this workflow** or **Check missing dependencies** in the empty Assistant chat, review the draft and send it. Or ask: "Change the character's gesture in the prompt to a heart with both hands, run it once, and show me the result."

## One full iteration

In this Qwen-Image 2.1 workflow, the character from a reference image becomes a sticker with "收到" ("Got it") below her. Open `deepseek-chan-emoji` in **My workflows** to see the canvas and the assistant's suggested questions.

![The ComfyUI canvas with the Assistant beside it and suggestions based on the current canvas](assets/readme/panel.png)

### Read the graph first

Once it syncs, click **Explain this workflow** in the empty Assistant conversation, review the draft and send it. The assistant reads the current canvas and describes what each node does, following the data flow, so you don't have to inspect every parameter yourself.

![The assistant explains the workflow node by node in the conversation](assets/readme/explain.png)

### Change a prompt and run

Next, ask it to change the gesture from an OK sign to a heart held in both hands, run the workflow once, and show the result. The assistant edits the prompt on node #5 and submits the job. Above the composer, the review lists the before and after values for this turn so you can keep the edits, undo the turn, or open the original copy. The generated image comes back into the conversation with the tool row. In **Outputs** you can download the original or **Copy to inputs** for the next try.

![The Outputs page showing the new heart-gesture sticker, with the image and reply attached in the conversation and the assistant-edit review above the composer](assets/readme/latest-run.png)

### Find out why a run failed

When a run fails, the top bar switches to **Run failed**, and **Outputs** lists the failing node and the reason ComfyUI returned. **Ask why this run failed** appends an identifier for that run to the composer; after sending, the assistant reads the details and suggests a next step.

This run failed from running out of GPU memory after temporarily asking `EmptyLatentImage` (#6) for 16384×16384 at batch 4, and ComfyUI stopped at node 11. The change applied to that run only: the canvas still has 1024×1024, batch 1.

![The Outputs page showing an out-of-memory error, node 11, and the Ask why this run failed button](assets/readme/failed.png)

### Check dependencies before opening

For a workflow from somewhere else, click **Preview** under **My workflows**, or **Check current canvas** while editing. The panel checks node types, model files and input images. When something is missing, it lists candidates installed on this machine. The copy below references a VAE filename that isn't installed; the candidates for #3 list the VAE options available on this machine. You can also click **Ask Assistant** to hand the missing dependencies to the assistant.

![Preflight result: a missing VAE on node #3, with the installed candidate shown](assets/readme/library.png)

These actions work on the current canvas and one run at a time. The assistant doesn't send drafts on its own, install nodes, or download models.

## Features

### Workflows and the canvas

- **My workflows** lists files under `workflows/` in the connected ComfyUI user directory. Choose **Save current canvas**, enter a name and save a new file, including a subdirectory such as `Landscape/sunset`.
- **Open workflow** switches back to an existing tab and keeps unsaved edits when the same path is already open. You can also choose **Open a copy** or **Open as draft**.
- Before opening, the panel refreshes node definitions to recognize newly added models and input images; empty drafts are removed, while a draft you start editing during the refresh is kept.
- The top bar shows node count, workflow revision and last sync time. Changing pages keeps the canvas view, open tabs and edits; press Escape to return to the canvas.

### Assistant and conversations

- **Review and undo assistant edits** above the composer. Click a node to locate and highlight it. When the assistant finishes, keep the edits, undo the turn or open the original in a new tab. The panel blocks undo if you have since edited the canvas. See [Reviewing assistant edits](docs/guide_en.md#reviewing-assistant-edits).
- An empty conversation suggests actions based on the current canvas, such as explaining the workflow, checking dependencies, trying a parameter or recommending a saved workflow. Clicking a suggestion only fills the draft; it never sends it automatically.
- **Switching chats never switches the canvas.** Every conversation reads and edits the current canvas. To change the workflow, switch tabs or open another file.
- Send text or paste a UTF-8 `.txt`, `.md` or `.json` file; messages and attachments together are limited to 4,000 characters. Upload images on the **Inputs** page.
- Use the controls above the composer to pick the model, reasoning effort and permission mode. Tool calls that need confirmation show a pending badge; open Assistant to choose **Allow this time** or **Deny**.
- Type `/` in the composer to open commands and local skills available in the current session; selecting a skill fills `/skill-name ` into the composer without sending. The assistant loads recent conversation history according to DSH's display range and offers **Load earlier** to page back.

### Discover and import

- **Discover** lists workflows by Civitai's weekly downloads by default. Change the period, sort order or search terms; switching to **Models** and back keeps filters, results and scroll position.
- **Preview** downloads and checks third-party workflows. If sign-in is required, open the original page, download the file after signing in and import the local file when prompted. You can also set `CIVITAI_API_KEY` before starting DSH.
- **Import JSON / ZIP** accepts ComfyUI UI workflows, not API prompts. A ZIP can contain several workflows. Each uploaded or imported workflow is limited to 12 MB, and the decompressed JSON total must also stay within 12 MB.
- Custom nodes required by third-party workflows execute Python on the ComfyUI server. Check node sources and dependencies before running an unfamiliar workflow.

### Inputs and models

- **Inputs** shows top-level images, videos or audio available to the matching ComfyUI loaders. Images support PNG, JPEG and WebP up to 20 MiB each; videos support MP4, WebM, MKV, MOV and AVI up to 100 MiB; audio supports MP3, WAV, OGG, FLAC, M4A and AAC up to 50 MiB. Video and audio availability depends on the server providing `LoadVideo` or `LoadAudio`. Click a preview to enlarge an image or play audio or video, or **Add to canvas** to add the matching loader node.
- **Models** searches installed models by category and filename; hover a row to copy its relative path. If a category is empty, check the `models/<category>` directory on the ComfyUI machine.

### Runs and outputs

- The top-bar progress indicator only shows work from the current conversation. After **Cancel**, the Host checks ownership before touching ComfyUI, so it never interrupts another session's run. When needed, it can also stop the assistant's current operation.
- **Outputs** shows the current conversation's last 10 runs, with up to eight files per page. Download the original, preview an image or play video or audio, or **Copy to inputs** to reuse this session's images, videos or audio. Failed runs show the failing node and reason.
- Enlarge an output image and choose **Ask about this image** to add its identifier to the draft; image analysis requires a model that can see images.
- **Delete files** is available under **Inputs** and **Outputs** only when the panel started the local ComfyUI, the directories can be confirmed and the configuration is active. Assistant tools cannot delete media. Deletion is permanent once confirmed.

## Assistant tools

The assistant calls these 19 tools in conversation. See the [assistant tools documentation](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/tools_en.md) for parameters and caveats.

| Category | Tools |
| --- | --- |
| Server and canvas | `comfyui_status`, `comfyui_node_info`, `comfyui_graph_read`, `comfyui_screenshot` |
| Editing and checks | `comfyui_edit`, `comfyui_workflow_check`, `comfyui_workflow_list` |
| Workflows and tabs | `comfyui_workflow_save`, `comfyui_workflow_load`, `comfyui_workflow_switch`, `comfyui_workflow_close`, `comfyui_workflow_export`, `comfyui_workflow_import` |
| Runs and outputs | `comfyui_run`, `comfyui_progress`, `comfyui_cancel`, `comfyui_outputs`, `comfyui_media` |
| Assets and discovery | `comfyui_library` |

Before editing or running, the assistant passes the revision it read as `expectedRevision` so it cannot overwrite edits you just made. `overrides` applies temporary parameters to one run only. `comfyui_run` with `wait=true` or `comfyui_outputs` with `mode=attach` can attach images to the conversation. Preview video and audio on the plugin page, or use `comfyui_media` to extract video frames for a model that accepts images. After the panel closes, the Host still tracks the session's jobs, but per-node progress and live previews stop.

## Settings and connections

Open **Settings → Current connection** to see the ComfyUI address and how it is managed. The default is `http://127.0.0.1:8188`.

![Settings showing the current connection, ComfyUI server address, startup directory and server controls](assets/readme/settings.png)

### Start a local server

1. Under **Startup settings**, enter the ComfyUI directory containing `main.py`; the extracted top-level folder of a Windows portable build also works.
2. Choose **Check directory** to confirm the Python command the panel found. This does not run Python.
3. To start with DSH, enable **Start with DSH**, then choose **Save and start**. Later, use **Start** directly on the canvas.

**Inputs, outputs and CPU options** accept absolute paths. Leave them empty to use ComfyUI defaults. When the panel manages the server, **Restart to apply** interrupts runs for every user and reloads the canvas, so save your work first. Custom commands, environment variables, health checks and restart policies are covered in [supervise configuration](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/supervise.md).

### Change the connection address

1. In **ComfyUI server address**, enter an HTTP or HTTPS URL. Path prefixes are supported; omit credentials, query strings and fragments. Confirm you trust a remote server first.
2. Choose **Test connection**. The DSH host requests `/system_stats` and shows the ComfyUI backend version, frontend version, device and round-trip time without changing the active connection.
3. Save workflows and startup settings in all tabs before choosing **Save and reconnect**. The plugin tests the address again, then saves it through DSH's native configuration editor and reloads. This affects the entire profile: open panels refresh and a process started by the panel may stop. A failed test or rejected write keeps the previous configuration.

**Use default** only fills in `http://127.0.0.1:8188`; you still need to save. The plugin separates assistant sessions, saved workflows, startup settings and media caches by address. The first switch records the original address fingerprint in `connectionBase`; keep that field when editing manually, because returning to the original address restores the original data.

If DSH provides no configuration editor, `supervise.enabled` or `forwardAuthorization` is enabled, or the current address contains credentials, a query or a fragment, the panel allows testing only. A higher-priority configuration override can also reject saving.

### Connection only, external servers and diagnostics

- **Connection only**: remote servers, HTTPS addresses and path-prefixed proxies cannot be started or stopped from the panel; manage them on the ComfyUI machine.
- **External**: the server is already available. The panel only adopts it when it can confirm both the listening process and its working directory. Servers started outside the panel on Windows usually appear as External.
- **Copy diagnostics**: under **Current connection**, copy a report without server addresses, local paths, workflow contents, credentials or raw error messages. Use it in bug reports. The `diagnostics` field of `comfyui_status` also suggests what to check.
- If startup fails or times out, check the error and log path in the canvas or Settings. See [Configuration and troubleshooting](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/configuration_en.md).

## Security and compatibility

- **Connect only to trusted ComfyUI servers.** The ComfyUI frontend and custom node interfaces run in a same-origin iframe and can use your signed-in DSH session. Use only trusted `upstream` servers and node packs. The proxy strips `Authorization` by default; do not forward it to an untrusted remote server.
- **Prompts and workflows go to the model.** Prompts, workflow JSON and generation parameters read by the assistant are sent to the model provider selected in DSH. Check the provider before using a workflow with private or unpublished parameters.
- **Third-party workflows contain server-side code.** Workflows from Civitai and elsewhere may depend on custom nodes. Check node and model sources before running them.
- **Connection tests access host networking.** The plugin limits tests to `/system_stats`, sends no cookies or authorization, does not follow redirects and stops within five seconds and 512 KiB. Hosts other than `localhost`, `127.0.0.1` and `[::1]` require explicit trust.
- **Verified ComfyUI frontend**: `comfyui-frontend-package` 1.61.13. `comfyui_status` warns when another or an unreadable version is present.
- **Data**: DSH stores session drafts, run records and settings in `dsh_comfyui`; a different server address uses a separate storage domain. Data kept in memory while storage is unavailable can be lost after restart.

## Docs

- [User guide](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/guide_en.md): messages and attachments, slash commands and skills, models and permissions, workflow preflight, Civitai discovery and imports, inputs and models, runs and outputs.
- [Configuration and troubleshooting](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/configuration_en.md): start a local server, change the connection address, manage the server from a profile, startup failures and CUDA errors, compatibility and security.
- [Assistant tools](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/tools_en.md): parameters and purpose of the 19 assistant tools, plus caveats when editing and running workflows.
- [Supervise configuration](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/supervise.md): custom start commands, environment variables, health checks and restart policies.
- [Security](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/SECURITY.md): credentials, access controls, proxy and file deletion boundaries.

## Development and verification

The plugin ships without frontend build dependencies; plain Node test scripts run all checks. Node.js 22 or newer is required:

```bash
npm ci
npm run build:client
npm run typecheck
npm test
```

Run the real DSH configuration-saving test separately with `node test/ui/connection.mjs`. To exercise the edit review card in a real browser, run `node test/ui/review.mjs`; it starts a throwaway DSH Host with a mock ComfyUI and leaves your configuration untouched. Before releasing, commit your changes with notes under `[Unreleased]` in `CHANGELOG.md`. Run `npm run release -- --version x.y.z` on a clean `main` branch to create the version commit, update the market index and tag the release.

## License

[MIT](LICENSE)
