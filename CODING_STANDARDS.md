# Coding standards (review)

Standards a reviewer checks on a diff. Mechanical checks belong in `npm test`
(see `test/css.mjs` and `scripts/check-syntax.mjs`) and are not repeated here.

## Where code lives

- `index.js` registers the plugin and the bridge routes. Host modules live in
  `server/`. Keep them directly under that directory to match the package and
  type-check globs. `desk-routes.js` handles session HTTP requests and DSH
  compatibility. `execution.js` coordinates submission and cancellation, with
  seed controls, overrides, submission recovery helpers and output formatting
  in separate modules. `upstream.js` sends upstream HTTP requests and
  `diagnostics.js` builds status reports from a shared snapshot.
- `client/main.js` wires up the panel and DSH slots. Under `client/`, `panel/`
  owns the canvas, header and run bar, `pages/` contains the resource browsers,
  settings and outputs, `editor/` handles ComfyUI access, and `bridge/` syncs
  with the Host. `assistant/` handles conversations: `dock.js` composes the
  composer and transcript, `history.js` and `submission.js` manage history and
  sending, `transcript.js` and `review.js` render transcript rows and the edit
  review card, and `menus.js`, `model.js`, `questions.js`, `tools.js`,
  `markdown.js` and `commands.js` handle the corresponding panels and views.
  `styles/` contains the CSS. Run `npm run build:client`
  to regenerate the root `client.js` bundle.
- `test/run.mjs` schedules the suites. The client and Host suites group cases
  by feature in `test/client/` and `test/host/`. Run either suite directly with
  `node test/client-ops.mjs` or `node test/host-smoke.mjs`.

## UI state and feedback

- **List loading is not action loading.** A page-level `busy` flag from a search
  or list request must not disable a button that performs an independent local
  or toolbar action (file picker, import file, open dialog). Independent actions
  own their own pending state (for example `importing`), or run through a
  handler that does not spin during background searches. Spinning (`aria-busy`)
  is reserved for a button whose own action is in flight.
- **Inline actions give inline feedback.** Copying a row's name, adding an image
  to a canvas, or toggling a setting reports success where the user clicked
  (an icon swap, a row-local status), not by pushing a global banner or notice
  far away from the control. Errors still use the page's alert banner.

## Containers and empty states

- **Card chrome follows content.** A wrapper that draws a border, radius, or
  opaque background around a list must either render only when non-empty or
  scope its chrome to `:has(...)`. Empty categories and search misses must not
  leave an empty card shell on screen. `test/css.mjs` checks bare list classes;
  wrappers with custom class names still need the same care in review.
- **Layout changes get checked in both palettes and narrow widths.** A change
  under `client/styles/` or page markup is reviewed against real-panel
  screenshots (`npm run preview:ui -- --theme both --narrow 440x720`) rather
  than only reading CSS. Check contrast in dark mode (where
  `--dsw-alias-brand-primary` is near-white and `--dsw-alias-bg-layer-1` vs
  `--dsw-alias-bg-layer-2` differ subtly) and that wrapped toolbars and
  navigation grids keep aligned columns and stay inside the viewport.
- **Sub-pages share a full-width layout.** Use the same horizontal padding and
  `pageHeading` for every `.dsh-comfyui-page`. Align Settings labels and controls
  in two columns on wide screens. In Outputs, keep search and run history above
  the gallery, with run details in a collapsible section. Center empty prompts
  without a border.

## Cleanup and exports

- **Delete orphaned exports with the feature path that owned them.** When a
  feature path or UI action is removed, remove the functions it alone called
  and drop their `__ops` / module exports in the same change. Do not keep dead
  exports only so their old tests still compile; rewrite or delete the tests
  alongside the behaviour they covered.
