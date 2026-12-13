# Security

Report a vulnerability through [GitHub Security Advisories](https://github.com/Natsubrei/dsh-comfyui-panel/security/advisories/new) for this repository. A public issue is fine only when the report cannot be used against someone who has the plugin installed.

## What an install trusts

The panel serves ComfyUI on the DSH origin, in an iframe without a `sandbox`. That is what lets the parent page read `window.comfyAPI`. It also means JavaScript shipped by ComfyUI — including a third-party custom node UI — runs as the DSH page and can call DSH routes with the logged-in browser. Install node packs you trust. This same-origin layout is intentional; the plugin does not add an independent Origin or a ComfyUI extension.

Anyone the Host has already admitted as the authenticated **owner** can:

- start, stop, and restart ComfyUI, and set its directory, through `/api/comfyui/service` (the directory must contain `main.py`; the panel does not accept an arbitrary command)
- name a `sessionId` on the workflow bridge and sync a graph onto that session

A `supervise` block in the profile's `cordis.patch.yml` can name any command. That file is trusted configuration, not a panel field. Process management still refuses remote, HTTPS, or path-prefixed upstreams; those stay **connect-only**.

## Upstream

Prefer a loopback `upstream`. The proxy removes the DSH admission cookie (`dsh-auth` and `dsh-auth-…`) before forwarding HTTP and WebSocket requests. **Authorization is not forwarded by default**, so a DSH bearer token does not reach ComfyUI. Other cookies that ComfyUI itself set may still cross, because an authenticated remote ComfyUI may rely on them.

To forward the browser `Authorization` header to ComfyUI (for a remote server that uses it), set an explicit plugin config:

```yaml
config:
  upstream: https://comfy.example.internal
  forwardAuthorization: true
```

Leave `forwardAuthorization` unset or `false` on ordinary installs. `Proxy-Authorization` is never forwarded.

## Bridge request sizes

Host routes that accept a body use separate caps:

| Route / use | Cap |
| --- | --- |
| Workflow sync (`POST /api/comfyui/state`) | 12 MB of JSON text |
| Command results (including screenshots) | 1_000_000 characters |
| Library / input image upload | 20 MB |
| Workflow file save / import / Civitai download | 12 MB (`MAX_WORKFLOW_BYTES`) |

## Command receipts

`POST /api/comfyui/commands/result` checks the command id against the Host's pending or cached record, and when the panel sends them, the `sessionId` and `connectionId` must match. A mismatched ownership check is not accepted.

## Workflow library

Workflow saves and imports write JSON into the connected ComfyUI server’s user `workflows/` directory. Other sessions using that directory can access those files. The panel only creates new files. The save and import tools can replace a file with `overwrite: true`.

Selecting Civitai sends the search terms to Civitai. The browser requests cover thumbnails from `image.civitai.com` without a referrer. Search and download are also available through the session tool. The Host resolves `CIVITAI_API_KEY` through DSH credentials for each download and sends it only on the initial request to `civitai.com`. The key is never exposed to the browser. Anyone with access to the library can request eligible workflows using that credential. Leave it unset for anonymous access.

The Host checks the workflow type, limits file size, verifies the published SHA-256 when available and reads ZIP members in memory. These checks do not establish trust in a workflow or its custom nodes. Inspect unfamiliar graphs before running them. Input uploads and output reuse write to the connected ComfyUI input directory, shared with other users of that server.

## Supported versions

A fix goes to `main` and ships in the next release. Older tags are not patched. Install the current release to pick up a fix.
