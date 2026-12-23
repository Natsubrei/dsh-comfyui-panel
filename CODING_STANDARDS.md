# Coding standards (review)

Standards a reviewer checks on a diff. Mechanical checks belong in `npm test`
(see `test/css.mjs` and `scripts/check-syntax.mjs`) and are not repeated here.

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

## Cleanup and exports

- **Delete orphaned exports with the feature path that owned them.** When a
  feature path or UI action is removed, remove the functions it alone called
  and drop their `__ops` / module exports in the same change. Do not keep dead
  exports only so their old tests still compile; rewrite or delete the tests
  alongside the behaviour they covered.
