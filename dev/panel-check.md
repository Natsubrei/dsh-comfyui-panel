# Checking the panel after a client change

## Reload the existing instance

Refresh the DSH page and check the `dsh-comfyui-panel/client.js` bundle in the Network panel. The `/plugins/??…&rev=…` URL uses a revision derived from the plugin file’s metadata. Check that the response contains the edit.

If the Host code changed or the client response is stale, toggle the bundle off and back on in **Settings → Plugins**, then refresh. After moving the checkout, check that the registry points at the new path if the sidebar entry is missing. Restart the Host if it still serves the old module.

## Run the browser check

Follow the [browser test guide](../test/ui/README.md) to run `npm run ui` and inspect `.ui-out/report.txt` and the screenshots. Use a disposable draft for canvas checks.

For one expression, use `npm run eval -- '<expression>'` with the same `--url` or `--cookie` options. `--panel` opens the editor in a scratch session. `--reuse-session` targets the session the browser opens, so that editor can sync over its existing mirror.

## README screenshots

`docs/panel.png`, `docs/library.png`, `docs/settings.png`, and `docs/latest-run.png` show this checkout. Re-capture them when the top bar or a page changes. All four are the native 1440×900 viewport:

- `panel.png` is **Canvas**, with the top bar and the Assistant.
- `library.png` shows **Check current canvas** on the **Workflows** page, keeping private local workflow names out of the picture.
- `settings.png` is **Settings**, including **Start** and **Stop**.
- `latest-run.png` is **Outputs**.

```bash
npm run shot:readme -- --workflow path/to/workflow.json
```

The script boots a throwaway DSH home in a temporary directory and drives a headless browser. It dismisses the preview notice, picks a workspace (the picker lists folders under your home), collapses the sidebar, loads the workflow as the editor's only tab, and writes the four files at device scale 1. Nothing is written to your own `~/.dsh` profiles.

- A `--comfyui DIR` checkout defaults to a sibling `../ComfyUI`. The script starts that ComfyUI on a free port with its own output directory. The top bar reads **Server online**, and the script runs the loaded workflow once to fill **Outputs**. An already running instance, its port, and its files are left alone.
- `--upstream URL` uses an already running ComfyUI instead. The top bar reads **External**, that server's port and files stay untouched, and only `panel.png`, `library.png`, and `settings.png` are written.
- The run's saved files live in the throwaway home, which is removed on exit. `--keep` keeps that home (with `comfyui.log`) for debugging, and `--log FILE` writes the Host output.
- `--size`, `--out`, `--workspace`, `--dsh`, and `--chrome` adjust the capture. The browser is resolved from `CHROME_BIN`, PATH, or a Playwright cache.

Review the PNGs before committing. `test/readme-images.mjs` checks that both guides link every picture, that each file exists, and that all four workbench screenshots are 1440×900.

## Manual checks

1. Open **ComfyUI** and check that the digest includes the revision, graph counts, and workflow name if set. Zooming, panning, and resizing preserve the revision. One widget edit advances it once.
2. Inspect the top bar at wide and narrow widths. It stays above the page and can wrap, with **Canvas**, **Workflows**, **Discover**, **Inputs**, **Outputs**, **Models**, and **Settings** labeled. Server status stays visible. **Cancel** appears for a cancellable run. Disabled controls explain why on hover. The Assistant icon stays at the right end when open or closed. On another page, Escape returns to **Canvas**. Switch away and back, and confirm the canvas iframe kept the edit. Just below 900 pixels of workbench width the Assistant starts folded. Opening it dims the page; its Close button, the backdrop, and Escape all close it and return focus to the toggle.
3. On a wide window, open **Settings** with the Assistant visible. Check the address and management mode. On a panel-managed instance, check the directory, edit an advanced option, refresh status and discard the edit. Save a CPU change and verify the restart notice. Cancel **Restart** and confirm the PID stays the same. A profile hides the form. A connection-only server also hides process controls. On a narrow window verify that the covered page cannot take focus and Escape closes a picker before the Assistant.
4. Check the centered card when the server is stopped. With a saved directory, **Start** on that card launches ComfyUI. Without one, the button opens **Settings**. Verify the folder or installation link, then check that a failed start shows its summary and a separate selectable log path. On narrow screens the path wraps. A start shows elapsed time. An editor that fails to boot within 45 seconds offers **Reload**. From **Settings**, Stop then Start replaces the iframe without a browser navigation prompt. Changing pages keeps that iframe. Confirm **Workflows**, **Inputs**, and **Models** share one compact error banner with **Retry** and, when available, **Start**, and that starting from the banner reloads the list.
5. Ask the model to queue a run, then check its `comfyui_progress` result through completion. Also try sending a second turn during a live reply and check the sidebar icon in the real page. The automated check uses synthetic editor events for progress.
6. Open **Outputs** (`docs/latest-run.png`). Check the empty-state canvas shortcut. After a run, use the selector above the images to switch to an earlier run. Page past eight outputs and choose **Follow latest**. Check that the first image is visible after each change. Download an original, copy a saved PNG, JPEG, or WebP to inputs and verify history after a Host restart.
7. Open **Workflows** and confirm each ComfyUI file has one **Preview** button. Select **Check current canvas** (`docs/library.png`). Return to the list with Escape, then use **Save current canvas** in a disposable user directory. Save a file in a subfolder, check that both the editor and `comfyui_workflow_list` see it, and verify that a second save with the same name is refused. Open the same workflow twice and verify that only **Open copy** adds a second tab. With a historical DSH record, download JSON and copy it to ComfyUI, then verify that the original is still available. Open **Discover** and confirm Civitai search. Select an author description and verify the full notes open in a dialog without changing the card heights; Escape closes it and restores focus. **Open workflow** and **Add to canvas** return to **Canvas**. **Ask Assistant** stays on the current page.
8. Compose Chinese text in the Assistant and select a candidate with Enter. Confirm no message is sent. Cancel **New session** with an unsent draft and verify the draft stays. Change the session in another window and return. The draft should remain until you accept the switch. Confirm a new session opens with an empty composer.

If the top bar shows `Server online · Bridge error`, check the Host log and the `/api/comfyui/state` request in the page’s Network panel. If live verification is unavailable, record which checks could not run.
