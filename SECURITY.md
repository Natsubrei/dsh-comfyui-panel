# Security

Report a vulnerability through [GitHub Security Advisories](https://github.com/Natsubrei/dsh-comfyui-panel/security/advisories/new) for this repository. A public issue is fine only when the report cannot be used against someone who has the plugin installed.

## What the panel can access

The panel loads ComfyUI in an iframe on the DSH origin without a `sandbox`. This lets the panel read `window.comfyAPI`. It also lets JavaScript from ComfyUI and third-party node interfaces call DSH routes using your signed-in browser session. Only connect to servers and install node packs you trust.

An authenticated DSH **owner** can start, stop, and restart a managed ComfyUI process through `/api/comfyui/service`. The owner can also select a directory containing `main.py` and sync a graph to a session by specifying its `sessionId`. Bridge routes that take a `sessionId` (`POST /api/comfyui/events`, `POST /api/comfyui/commands/poll`, and `POST /api/comfyui/cancel`) reject session ids the Host does not already know. Stopping a run from the top bar (`POST /api/comfyui/cancel`) checks that the prompt belongs to that session before touching ComfyUI's queue or `/interrupt`, and the run bar only applies run events the Host confirms for that session. Stopping a process adopted through its PID also checks the operating system's process start identity before sending `SIGTERM` and `SIGKILL`, so a reused PID is not signalled.

Deleting media from **Inputs** or **Outputs** requires an authenticated DSH **owner** and is never available to assistant tools. Deleting a run output also checks that the run belongs to the session. The panel itself must have started the local ComfyUI, with a confirmed folder and active settings. Only supported media files at the top level of the input or output directory can be deleted. Subfolders and symbolic links are refused. Deletion runs directly on the DSH host with no recycle bin, so deleted files cannot be recovered. The confirmation prompt is a browser dialog.

The panel accepts a startup directory. A `supervise` block in the profile’s `cordis.patch.yml` can run any command, so restrict write access to that file. Remote servers, HTTPS addresses, and URLs with a path prefix stay in **Connection only** mode.

## Upstream

An authenticated owner can test an HTTP(S) address from the DSH host. The test requests `/system_stats` without cookies, authorization or redirects and limits the response to 512 KiB and five seconds. The panel requires explicit trust for hosts other than `localhost`, `127.0.0.1` and `[::1]`. Separate proxy paths prevent cache collisions, but all editors still share the DSH browser origin and its local storage.

Prefer a loopback `upstream`. The proxy removes the DSH admission cookie (`dsh-auth` and `dsh-auth-…`) before forwarding HTTP and WebSocket requests. **Authorization is not forwarded by default**, so a DSH bearer token does not reach ComfyUI. Other cookies that ComfyUI itself set may still cross, because an authenticated remote ComfyUI may rely on them.

Only enable `forwardAuthorization` if you trust the remote server to receive the browser’s `Authorization` header.

```yaml
config:
  upstream: https://comfy.example.internal
  forwardAuthorization: true
```

Leave `forwardAuthorization` unset or `false` on ordinary installs. `Proxy-Authorization` is never forwarded.

## Bridge request sizes

The Host measures JSON text with JavaScript’s `String.length` and binary uploads in bytes.

| Route / use | Cap |
| --- | --- |
| Workflow sync (`POST /api/comfyui/state`) | 12,000,000 UTF-16 code units |
| Command results (including screenshots) | 1,000,000 UTF-16 code units |
| Input image upload | 20 MiB |
| Input video upload | 100 MiB |
| Input audio upload | 50 MiB |
| Workflow file save, import, or Civitai download | 12,000,000 bytes (`MAX_WORKFLOW_BYTES`) |
| Panel event relay (`POST /api/comfyui/events`) | 200,000 UTF-16 code units |

## Command receipts

`POST /api/comfyui/commands/result` requires a command ID. For a pending or cached command, the Host rejects a supplied `sessionId` or `connectionId` that conflicts with its record. These fields are optional. After a restart, the Host can cache a late result for an unknown command if the panel supplies a `sessionId`.

## Workflow library

Workflow saves and imports write JSON into the connected ComfyUI server’s user `workflows/` directory. Other sessions using that directory can access those files. The panel only creates new files. The save and import tools can replace a file with `overwrite: true`.

Searching in **Discover** sends your query to Civitai. The browser requests cover thumbnails from `image.civitai.com` without a referrer. The assistant can also search and download workflows through `comfyui_library`.

Search asks Civitai to exclude adult content, and a download is refused unless the workflow’s `nsfw` flag is `false`. The panel adds no content filtering of its own. Cover images only load when their rating is `1`.

For each download, the Host looks up `CIVITAI_API_KEY` through DSH credentials. It sends the key only on the initial request to `civitai.com` and keeps it out of the browser and redirect requests. Anyone with access to the library can request eligible workflows using that credential. Leave it unset for anonymous access.

The Host checks the workflow type, limits file size, verifies the published SHA-256 when available and reads ZIP members in memory. These checks do not establish trust in a workflow or its custom nodes. Inspect unfamiliar graphs before running them. Input uploads and output reuse write to the connected ComfyUI input directory, shared with other users of that server.

## Supported versions

A fix goes to `main` and ships in the next release. Older tags are not patched. Install the current release to pick up a fix.
