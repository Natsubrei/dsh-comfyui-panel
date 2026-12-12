# Security

Report a vulnerability through [GitHub Security Advisories](https://github.com/Natsubrei/dsh-comfyui-panel/security/advisories/new) for this repository. A public issue is fine only when the report cannot be used against someone who has the plugin installed.

## What an install trusts

The panel serves ComfyUI on the DSH origin, in an iframe without a `sandbox`. That is what lets the parent page read `window.comfyAPI`. It also means JavaScript shipped by ComfyUI — including a third-party custom node UI — runs as the DSH page and can call DSH routes with the logged-in browser. Install node packs you trust.

Anyone the Host has already admitted can:

- start, stop, and restart ComfyUI, and set its directory, through `/api/comfyui/service` (the directory must contain `main.py`; the panel does not accept an arbitrary command)
- name a `sessionId` on the workflow bridge and sync a graph onto that session

A `supervise` block in the profile's `cordis.patch.yml` can name any command. That file is trusted configuration, not a panel field.

## Upstream

Prefer a loopback `upstream`. The proxy removes the DSH admission cookie (`dsh-auth` and `dsh-auth-…`) before forwarding HTTP and WebSocket requests. Other cookies and `Authorization` are still forwarded, because ComfyUI may be using them. Point `upstream` only at a server you trust.

## Workflow library

Workflow saves and imports write JSON into the connected ComfyUI server’s user `workflows/` directory. Other sessions using that directory can access those files. The panel only creates new files. The save and import tools can replace a file with `overwrite: true`.

Selecting Civitai sends the search terms to Civitai. The browser requests cover thumbnails from `image.civitai.com` without a referrer. Search and download are also available through the session tool. The Host resolves `CIVITAI_API_KEY` through DSH credentials for each download and sends it only on the initial request to `civitai.com`. Anyone with access to the library can request eligible workflows using that credential. Leave it unset for anonymous access.

The Host checks the workflow type, limits file size, verifies the published SHA-256 when available and reads ZIP members in memory. These checks do not establish trust in a workflow or its custom nodes. Inspect unfamiliar graphs before running them. Input uploads and output reuse write to the connected ComfyUI input directory, shared with other users of that server.

## Supported versions

A fix goes to `main` and ships in the next release. Older tags are not patched. Install the current release to pick up a fix.
