# dsh-comfyui-panel

![ComfyUI in DeepSeek Harness with the assistant beside the canvas](assets/readme/social-preview.png)

[简体中文](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/README.md) · [English](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/README_en.md)

[![npm version](https://img.shields.io/npm/v/dsh-comfyui-panel)](https://www.npmjs.com/package/dsh-comfyui-panel)
[![GitHub stars](https://img.shields.io/github/stars/Natsubrei/dsh-comfyui-panel?style=social)](https://github.com/Natsubrei/dsh-comfyui-panel)
[![test](https://github.com/Natsubrei/dsh-comfyui-panel/actions/workflows/test.yml/badge.svg)](https://github.com/Natsubrei/dsh-comfyui-panel/actions/workflows/test.yml)
[![license](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Open ComfyUI inside DeepSeek Harness (DSH), with the canvas and an assistant on the same page. The assistant reads the workflow in front of you: it explains nodes, changes prompts or parameters, submits runs, finds the failing node when something breaks, and brings the result back into the conversation.

It fits editing someone else's workflow and iterating on renders. The canvas, run history, and conversation stay together, and switching chats never switches the canvas.

[Install](#install) · [Quick start](#quick-start) · [One full iteration](#one-full-iteration) · [Docs](#docs)

## One full iteration

In this Qwen-Image 2.1 workflow, the character from a reference image becomes a sticker with “收到” (“Got it”) below her. Open `deepseek-chan-emoji` in **Workflows** to see the canvas and the assistant’s suggested questions.

![The ComfyUI canvas with the Assistant beside it and suggestions based on the current canvas](assets/readme/panel.png)

### Read the graph first

Once it syncs, click **Explain this workflow** in the empty Assistant conversation, review the draft, and send it. The assistant reads the current canvas and describes what each node does, following the data flow, so you don't have to inspect every parameter yourself.

![The assistant explains the workflow node by node in the conversation](assets/readme/explain.png)

### Change a prompt and run

Next, ask it to change the gesture from an OK sign to a heart held in both hands, run the workflow once, and show the result. The assistant edits the prompt on node #5 and submits the job; the generated image comes back into the conversation with the tool row. In **Outputs** you can download the original or **Copy to inputs** for the next try.

![The Outputs page showing the new heart-gesture sticker, with the image and reply attached in the conversation](assets/readme/latest-run.png)

### Find out why a run failed

When a run fails, the top bar switches to **Run failed**, and **Outputs** lists the failing node and the reason ComfyUI returned. **Ask why this run failed** appends an identifier for that run to the composer; after sending, the assistant reads the details and suggests a next step. This run failed from running out of GPU memory after temporarily asking `EmptyLatentImage` (#6) for 16384×16384 at batch 4, and ComfyUI stopped at node 11. The change applied to that run only: the canvas still has 1024×1024, batch 1.

![The Outputs page showing an out-of-memory error, node 11, and the Ask why this run failed button](assets/readme/failed.png)

### Check dependencies before opening

For a workflow from somewhere else, click **Preview** under **My workflows**, or **Check current canvas** while editing. The panel checks node types, model files, and input images. When something is missing, it lists candidates installed on this machine. The copy below references a VAE filename that isn't installed; the candidates for #3 list the VAE options available on this machine. You can also click **Ask Assistant** to hand the missing dependencies to the assistant.

![Preflight result: a missing VAE on node #3, with the installed candidate shown](assets/readme/library.png)

These actions work on the current canvas and one run at a time. The assistant doesn't send drafts on its own, install nodes, or download models.

## Install

The plugin connects to an existing ComfyUI server. If you need to set one up, follow the [ComfyUI installation guide](https://docs.comfy.org/installation). This version of the plugin supports DSH `>=0.1.2-alpha.4 <0.4.0-0 || 0.4.0-rc.1`. To install DSH with npm, use a Node.js version in the `engines.node` range for your DSH release and run `npm i -g @deepseek-ai/dsh`.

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

1. Open **ComfyUI** from the DSH sidebar. The panel connects to `http://127.0.0.1:8188` by default; the top bar shows **Server online** or **External** once it's ready to open workflows.
2. If your local server is stopped, open **Settings**, enter the ComfyUI directory, choose **Check directory**, then **Save and start**. For another port or a remote server, [change the connection address](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/configuration_en.md#change-the-connection-address) in **Settings**, select **Test connection**, then **Save and reconnect**.
3. Pick a file under **My workflows**, click **Preview**, then **Open workflow**. For a local file, click **Import JSON / ZIP**. Once it syncs, ask the assistant on the right or start from a suggestion in the empty conversation.

## Docs

- [User guide](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/guide_en.md): messages and attachments, slash commands, models and permissions, workflow preflight, Civitai discovery and imports, inputs and models, runs and outputs.
- [Configuration and troubleshooting](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/configuration_en.md): start a local server, change the connection address, manage the server from a profile, startup failures and CUDA errors, compatibility and security.
- [Assistant tools](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/tools_en.md): parameters and purpose of all 18 assistant tools, plus notes on editing and running workflows.
- [Supervise configuration](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/supervise.md): custom start commands, environment variables, health checks, and restart policy.
