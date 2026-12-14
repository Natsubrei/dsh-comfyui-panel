# Live browser check

`npm run ui` uses an installed Chromium-family browser and talks directly to the DevTools protocol. Start `dsh web` with this plugin enabled and make sure ComfyUI is reachable. The check reads the service state before launching the browser.

```bash
npm run ui -- --url 'http://127.0.0.1:3080/?token=…'
DSH_WEB_COOKIE='dsh-auth-…=v1.…' npm run ui
```

Use the full `dsh web:` launch address, or pass the signed browser cookie as `name=value`. Add `--url` with the base address when using a cookie against a port other than 3080. The default viewport is 1440×900. Use `--size 1024x800` for the narrow layout and `--help` for the full option list.

## Coverage and session effects

| Layer | Checks |
| --- | --- |
| Page | Sidebar entry, composer layout, pointer and keyboard resizing, collapse and width restoration, medium-width folding, compact drawer width and backdrop, model and permission labels, page navigation, Settings, and keyboard focus. A stubbed Discover result checks that the full notes open in a dialog, card heights stay fixed, and Escape restores focus. |
| Editor | Editor startup, accepted sync, socket id, graph counts, tabs, iframe continuity across pages, viewport changes, widget revision, initial framing, and synthetic execution events reaching the toolbar. |
| Desk | Current session id, transcript, and New switching to a different session with a blank canvas in the same editor. The check keeps references to every previous tab. |

The check uses a blank draft, creating one if needed. It edits a widget and clicks **New**, so reserve `--reuse-session` for a session you deliberately prepared. It writes screenshots and `report.txt` to `.ui-out/` and exits non-zero on a failed check. For a real run and model reply, follow the [manual checks](../../dev/panel-check.md#manual-checks).

## Troubleshooting

- **No launch address**. If DSH started through [scripts/dsh-web.sh](../../scripts/dsh-web.sh), read its `dsh web:` line in `~/.dsh/dsh.log`. Otherwise get the original line from the terminal or copy the signed `dsh-auth-…` cookie from the authenticated browser’s DevTools. The tokenless address alone is insufficient.
- **No browser found**. Set `CHROME_BIN` to a Chromium, Chrome, Edge, Brave, or `chrome-headless-shell` executable. The check also accepts `--chrome`, and falls back to a Playwright browser cache (`PLAYWRIGHT_BROWSERS_PATH` relocates it).
- **Missing browser libraries**. On minimal Linux, if the browser reports `libnspr4.so` or `libnss3.so`, point `LD_LIBRARY_PATH` to the directory with those libraries. Packages can be unpacked locally with `dpkg -x <pkg>.deb <directory>`.
- **Editor state looks wrong**. Use the workflow store and camera probes in the [ComfyUI integration notes](../../dev/comfyui-bridge.md).
