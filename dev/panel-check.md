# Checking the panel after a client change

## Reload the existing instance

Refresh the DSH page and check the `dsh-comfyui-panel/client.js` bundle in the Network panel. The `/plugins/??…&rev=…` URL uses a revision derived from the plugin file’s metadata. Check that the response contains the edit.

If the Host code changed or the client response is stale, toggle the bundle off and back on in **Settings → Plugins**, then refresh. After moving the checkout, check that the registry points at the new path if the sidebar entry is missing. Restart the Host if it still serves the old module.

## Run the browser check

Follow the [browser test guide](../test/ui/README.md) to run `npm run ui` and inspect `.ui-out/report.txt` and the screenshots. Use a disposable draft for canvas checks.

For one expression, use `npm run eval -- '<expression>'` with the same `--url` or `--cookie` options. `--panel` opens the editor in a scratch session. `--reuse-session` targets the session the browser opens, so that editor can sync over its existing mirror.

## README screenshots

`docs/panel.png`, `docs/settings.png`, and `docs/latest-run.png` show this checkout, so re-capture them when the bottom bar or a sheet changes:

```bash
npm run shot:readme -- --workflow path/to/workflow.json
```

The script boots a throwaway DSH home in a temporary directory and drives a headless browser. It dismisses the preview notice, picks a workspace (the picker lists folders under your home), collapses the sidebar, loads the workflow as the editor's only tab, and writes the three files. Nothing is written to your own `~/.dsh` profiles.

- A `--comfyui DIR` checkout defaults to a sibling `../ComfyUI`. The script starts that ComfyUI on a free port with its own output directory; the bar reads **Running**, and the script runs the loaded workflow once to fill the latest-run sheet. An already running instance, its port, and its files are left alone.
- `--upstream URL` uses an already running ComfyUI instead. The bar reads **External**, that server's port and files stay untouched, and only `panel.png` and `settings.png` are written.
- The run's saved files live in the throwaway home, which is removed on exit. `--keep` keeps that home (with `comfyui.log`) for debugging, and `--log FILE` writes the Host output.
- `--size`, `--out`, `--workspace`, `--dsh`, and `--chrome` adjust the capture. The browser is resolved from `CHROME_BIN`, PATH, or a Playwright cache.

Sizes follow the guides: `panel.png` is the native 1440×900 viewport, and the other two are region captures at 2x density. Review the PNGs before committing; `test/readme-images.mjs` then checks that both guides link every picture, that each file exists, and that `panel.png` keeps its size.

## Manual checks

1. Open **ComfyUI** and check that the digest includes the revision, graph counts, and workflow name if set. Zooming, panning, and resizing preserve the revision. One widget edit advances it once.
2. Inspect the bottom bar at wide and narrow widths. Keep the editor’s own controls visible. **Start**, **Stop**, and **Settings** stay in place. **Cancel** appears for a cancellable run. Disabled controls explain why on hover.
3. Open **Settings**. The sheet sits above the bar and leaves the canvas in place. Check directory, **Start with DSH**, and **Save**. Escape and outside clicks close it.
4. Check the stopped stage with and without a configured directory. Verify the reason, folder or installation link, and any start error and log path. A start shows elapsed time. An editor that fails to boot within 45 seconds offers **Reload**. Stop then Start replaces the iframe without a browser navigation prompt.
5. Ask the model to queue a run, then check its `comfyui_progress` result through completion. Also try sending a second turn during a live reply and check the sidebar icon in the real page. The automated check uses synthetic editor events for progress.
6. Open **Latest run**. Check a completed image and video run, download one original, switch to an earlier run, and page past eight outputs. Restart the Host and confirm the same run is still listed. Open the checklist button and confirm it names a missing node or model after importing a workflow that needs one.

If the bar shows `Running · Bridge error`, check the Host log and the `/api/comfyui/state` request in the page’s Network panel. If live verification is unavailable, record which checks could not run.
