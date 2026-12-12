# Checking the panel after a client change

## Reload the existing instance

Refresh the DSH page and check the `dsh-comfyui-panel/client.js` bundle in the Network panel. The `/plugins/??…&rev=…` URL uses a revision derived from the plugin file’s metadata. Check that the response contains the edit.

If the Host code changed or the client response is stale, toggle the bundle off and back on in **Settings → Plugins**, then refresh. After moving the checkout, check that the registry points at the new path if the sidebar entry is missing. Restart the Host if it still serves the old module.

## Run the browser check

Follow the [browser test guide](../test/ui/README.md) to run `npm run ui` and inspect `.ui-out/report.txt` and the screenshots. Use a disposable draft for canvas checks.

For one expression, use `npm run eval -- '<expression>'` with the same `--url` or `--cookie` options. `--panel` opens the editor in a scratch session. `--reuse-session` targets the session the browser opens, so that editor can sync over its existing mirror.

## README screenshots

`docs/panel.png`, `docs/library.png`, `docs/settings.png`, and `docs/latest-run.png` show this checkout, so re-capture them when the toolbar or a sheet changes:

```bash
npm run shot:readme -- --workflow path/to/workflow.json
```

The script boots a throwaway DSH home in a temporary directory and drives a headless browser. It dismisses the preview notice, picks a workspace (the picker lists folders under your home), collapses the sidebar, loads the workflow as the editor's only tab, and writes the four files. Nothing is written to your own `~/.dsh` profiles.

- A `--comfyui DIR` checkout defaults to a sibling `../ComfyUI`. The script starts that ComfyUI on a free port with its own output directory; the toolbar reads **Server online**, and the script runs the loaded workflow once to fill the latest-run sheet. An already running instance, its port, and its files are left alone.
- `--upstream URL` uses an already running ComfyUI instead. The toolbar reads **External**, that server's port and files stay untouched, and only `panel.png`, `library.png` and `settings.png` are written.
- The run's saved files live in the throwaway home, which is removed on exit. `--keep` keeps that home (with `comfyui.log`) for debugging, and `--log FILE` writes the Host output.
- `--size`, `--out`, `--workspace`, `--dsh`, and `--chrome` adjust the capture. The browser is resolved from `CHROME_BIN`, PATH, or a Playwright cache.

Sizes follow the guides: `panel.png` is the native 1440×900 viewport, and the other three are region captures at 2x density. Review the PNGs before committing; `test/readme-images.mjs` then checks that both guides link every picture, that each file exists, and that `panel.png` keeps its size.

## Manual checks

1. Open **ComfyUI** and check that the digest includes the revision, graph counts, and workflow name if set. Zooming, panning, and resizing preserve the revision. One widget edit advances it once.
2. Inspect the toolbar at wide and narrow widths. It stays above the editor and wraps when needed. The text buttons remain visible at every width. **Cancel** appears for a cancellable run. Disabled controls explain why on hover. The Assistant icon stays at the right end when open or closed. On narrow screens, it opens below the toolbar without narrowing the canvas. Selecting **Settings** or **Latest run** closes that overlay, and opening the Assistant closes whichever sheet is open. Resizing back to a narrow window with the Assistant open closes a sheet too.
3. On a wide window, open **Settings** with the Assistant visible. The popover opens in the top-right corner of the canvas and leaves both panes in place. Compare its width, frame, and header with **Latest run**, then resize while the window stays wide and check that the popover stays inside the canvas. Check the directory field and the action row with **Start with DSH** and **Save**. Escape and clicks on the canvas outside the popover close it.
4. Check the centered status card when the server is stopped. Verify the folder or installation link, then check that a failed start shows its summary and a separate selectable log path. On narrow screens the path wraps. A start shows elapsed time. An editor that fails to boot within 45 seconds offers **Reload**. Stop then Start replaces the iframe without a browser navigation prompt.
5. Ask the model to queue a run, then check its `comfyui_progress` result through completion. Also try sending a second turn during a live reply and check the sidebar icon in the real page. The automated check uses synthetic editor events for progress.
6. Open **Latest run**. Check a completed image and video run, download one original, switch to an earlier run, and page past eight outputs. Restart the Host and confirm the same run is still listed.

If the toolbar shows `Server online · Bridge error`, check the Host log and the `/api/comfyui/state` request in the page’s Network panel. If live verification is unavailable, record which checks could not run.
