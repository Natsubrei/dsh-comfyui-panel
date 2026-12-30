# Configuration and troubleshooting

[Project home](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/README_en.md) · [User guide](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/guide_en.md) · [Assistant tools](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/tools_en.md) · [简体中文](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/configuration.md)

Open **Settings** and check **Connection** to see the ComfyUI address and who manages the server. The default address is `http://127.0.0.1:8188`. A local server runs on the same machine as DSH.

| If you… | Go to |
| --- | --- |
| Want to launch ComfyUI from the panel | [Start a local server](#start-a-local-server) |
| Use another port or a remote server | [Change the connection address](#change-the-connection-address) |
| See **Connection only** or **External** | [Where to start and stop ComfyUI](#where-to-start-and-stop-comfyui) |
| Need a custom command, health checks, or a restart policy | [Manage ComfyUI from the profile](#manage-comfyui-from-the-profile) |
| See a startup error, timeout, or CUDA error | [Troubleshoot startup](#troubleshoot-startup) |
| Have trouble loading or playing media or extracting frames | [Troubleshoot audio and video](#troubleshoot-audio-and-video) |
| Care about version support, data sharing, or iframe permissions | [Compatibility and security](#compatibility-and-security) |

## Start a local server

1. Under **Settings → Startup settings**, enter the ComfyUI directory containing `main.py`. For the Windows portable build, you can also enter the outer folder you extracted.
2. Choose **Check directory** to review the Python command the panel found. This step does not run Python.
3. To start ComfyUI automatically, enable **Start with DSH**. Choose **Save and start**. Once the directory is saved, you can click **Start** on the canvas.

Expand **Input, output and CPU options** to enter absolute paths for the input and output directories. Leave the fields blank to use the ComfyUI defaults. Saved settings take effect the next time the panel starts ComfyUI.

For a server managed by the panel, choose **Restart to apply**. **Restarting interrupts active jobs for all users and reloads the canvas.** Save your work first.

![Settings showing the current connection address, startup directory, input and output folders, and Start with DSH toggle](../assets/readme/settings.png)

## Change the connection address

1. In **Settings → ComfyUI server address**, enter an HTTP or HTTPS URL. Path prefixes are supported. Omit credentials, query strings and fragments. Confirm you trust a remote server first. **Use default** only fills in `http://127.0.0.1:8188`.
2. Select **Test connection**. The DSH host requests `/system_stats` and reports versions, device and round-trip time without changing the active connection.
3. Save workflows and startup settings in all tabs before choosing **Save and reconnect**. The plugin tests the address again before DSH saves it and reloads the plugin. This affects the entire profile. Open panels refresh and a process started by the panel may stop. A failed test or rejected write leaves the previous configuration intact.

The plugin separates assistant sessions, saved workflows, startup settings and media caches by address. The first switch records the original address fingerprint in `connectionBase` so switching back restores persisted data. Keep this field when editing manually.

Only testing is available if DSH lacks a configuration editor, `supervise.enabled` or `forwardAuthorization` is enabled, or the existing address contains credentials, a query or a fragment. A higher-priority override can also prevent saving.

### Manual configuration

In your active DSH profile’s `cordis.patch.yml`, use the same `id` to override the plugin configuration. Replace `upstream` in the example with your server address. **The patch replaces the entire `config` block**, so keep `prefix: /comfyui` and any other options you need.

```yaml
- insert:
    - id: dsh-comfyui-panel
      name: dsh-comfyui-panel
      config:
        upstream: http://127.0.0.1:8188
        prefix: /comfyui
```

The ComfyUI frontend and custom node interfaces run in an iframe on the DSH origin. They can access DSH through your signed-in browser session. Only connect to a trusted `upstream` and install node packs you trust. By default, the proxy strips `Authorization`. See the [security policy](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/SECURITY.md) for credentials and access controls.

## Where to start and stop ComfyUI

The panel can start and stop local servers over a direct HTTP connection. Use `127.0.0.1`, `localhost`, or `[::1]` with an explicit non-default port such as `8188`. The URL must point to the root and contain no credentials, query, or fragment.

With `[::1]`, also make ComfyUI listen on that address (`--listen ::1`). The default start command listens on `127.0.0.1` only; see [Supervise configuration](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/supervise.md).

- **Connection only** applies to remote servers, HTTPS addresses, and proxies with a path prefix, among others. Start and stop ComfyUI on the server host. Enabling `supervise` does not change this mode for these addresses.
- **External** means the server is ready to use. The panel takes control of an existing server only if it can identify the process listening on the port and verify its working directory. On Windows, an existing server usually appears as **External**. Stop it where you started it.

## Manage ComfyUI from the profile

For a custom command, environment variables, health checks, or a restart policy, follow the [supervise guide](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/supervise.md) to set `supervise.enabled: true`. Restrict write access to `cordis.patch.yml`. Anyone who can edit it can run commands on the DSH host.

With supervision enabled, Settings shows **Managed by profile** and hides the startup form. The panel uses the profile for every start and restart.

## Troubleshoot startup

Choose **Settings → Connection → Copy diagnostics** to paste a report into an issue. It includes versions, host OS, process management, storage and sync status, canvas counts and the last service or sync error category. Unknown values appear as `null`. The report excludes server addresses, paths, workflow contents, credentials and raw error messages. If clipboard access is blocked, copy the text below the button manually.

### Startup failed or timed out

Check the error and log path on the canvas or in Settings. If startup times out while the process is still running, wait or stop it before trying again. The `diagnostics` field in `comfyui_status` also suggests troubleshooting steps.

### `Torch not compiled with CUDA enabled`

Enable **Run on CPU** (`--cpu`) as a temporary measure. Image generation will be much slower. For GPU acceleration, install a compatible PyTorch build in the Python environment ComfyUI uses, then turn off **Run on CPU**. Use a CUDA build for NVIDIA or a ROCm build for supported AMD cards.

## Troubleshoot audio and video

- **A file is missing from Inputs.** Check that the connected ComfyUI server provides `LoadVideo` or `LoadAudio` and that the file appears in the corresponding node's list. The panel only shows top-level input files. Workflow preflight checks input images only, so verify audio and video files separately.
- **Audio or video fails to play in the panel.** The browser must support the container format and the audio and video codecs. Try the original file in a local player. For a run result, download it from **Outputs** first. Browser playback does not require FFmpeg on the DSH host.
- **The assistant cannot inspect media or extract frames.** Install FFmpeg on the machine running DSH, even when ComfyUI runs remotely. Run `ffprobe -version` in the environment that starts DSH. For frame extraction, also check `ffmpeg -version`. Restart DSH after changing `PATH`. Frame extraction requires a video output from the current session with a readable duration.
- **No frames appear in the conversation.** Check `framesNote` and `skippedFrames` in the `comfyui_media` result. Verify that the DSH attachment service is available and select a model that accepts images. Each call can attach up to four JPEG images.

## Compatibility and security

- The panel was verified with `comfyui-frontend-package` 1.61.13. `comfyui_status` flags a different or unknown version.
- Tools use workflow names relative to `workflows/` without the `.json` extension.
- The ComfyUI frontend and custom node interfaces run in an iframe on the DSH origin, so they can access DSH through your signed-in browser session. Connect only to a trusted `upstream` and install node packs you trust. By default, the proxy strips `Authorization`. See the [security policy](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/SECURITY.md) for credentials and access controls.
- Prompts, workflow JSON, and generation parameters are sent to the model provider you selected. Make sure that provider is trusted before sharing workflows with private or unreleased settings.
- Custom nodes in third-party workflows run Python code on the ComfyUI server. After importing a workflow from Civitai, check its nodes with preflight before running packages from unknown authors.
