export const layoutStyles = (DOCK_DEFAULT_WIDTH) => `
.dsh-comfyui-desk {
  position: relative;
  box-sizing: border-box;
  display: grid; grid-template: auto minmax(0, 1fr) / minmax(0, 1fr);
  width: 100%; height: 100%; min-width: 0; min-height: 0;
  container-type: inline-size;
  padding: 0;
  overflow: clip;
  background: var(--base);
  color: var(--ink);
  font-family: var(--dsw-font-family, system-ui, sans-serif);
  font-size: 14px; line-height: 22px;
}
.dsh-comfyui-desk[data-split] {
  grid-template-columns: minmax(0, 1fr) 1px auto;
}
.dsh-comfyui-dock-resize {
  position: relative; z-index: 1; grid-area: 2 / 2; margin-inline: -5px;
  display: grid; place-items: center;
  cursor: col-resize; touch-action: none;
}
.dsh-comfyui-dock-resize::after {
  content: ''; width: 1px; height: 100%;
  background: var(--edge);
}
.dsh-comfyui-dock-resize::before {
  content: ''; position: absolute; z-index: 1; width: 3px; height: 32px; border-radius: 2px;
  background: color-mix(in srgb, var(--ink2) 70%, var(--surface));
}
.dsh-comfyui-dock-resize:is(:hover, :focus-visible)::before { background: var(--accent); }
@media (pointer: coarse) {
  .dsh-comfyui-dock-resize { margin-inline: -10px; }
}
.dsh-comfyui-dock-resize:is(:hover, :focus-visible)::after,
.dsh-comfyui-desk[data-resizing] .dsh-comfyui-dock-resize::after {
  width: 3px; background: var(--accent);
}
.dsh-comfyui-dock-resize:focus-visible {
  outline: 1px solid var(--dsw-alias-brand-primary); outline-offset: -1px;
}
.dsh-comfyui-desk[data-resizing] { cursor: col-resize; user-select: none; }
.dsh-comfyui-desk[data-resizing] .dsh-comfyui-frame { pointer-events: none; }
.dsh-comfyui-dock {
  box-sizing: border-box;
  grid-area: 2 / 3; min-width: 0; min-height: 0;
  display: flex; flex-direction: column;

  background: var(--surface);
}
.dsh-comfyui-dock[hidden] { display: none; }
.dsh-comfyui-desk[data-compact] > .dsh-comfyui-dock {
  grid-area: 2 / 1; justify-self: end; z-index: 6;
  width: min(${DOCK_DEFAULT_WIDTH}px, 100%);
  border-inline-start: 1px solid var(--line); box-shadow: var(--dsw-elevation-soft);
}
@container (max-width: 480px) {
  .dsh-comfyui-desk[data-compact] > .dsh-comfyui-dock {
    width: 100%; border-inline-start: 0; box-shadow: none;
  }
}
.dsh-comfyui-scrim {
  grid-area: 2 / 1; z-index: 5; min-width: 0; min-height: 0;
  background: rgb(0 0 0 / 34%);
}
.dsh-comfyui-panel {
  grid-area: 2 / 1;
  display: grid; grid-template: auto minmax(0, 1fr) / minmax(0, 1fr); min-width: 0; min-height: 0;
  container-type: inline-size;
  color: inherit;
  background: transparent;
  font: inherit;
}
.dsh-comfyui-visually-hidden {
  position: absolute; width: 1px; height: 1px; overflow: hidden;
  clip-path: inset(50%); white-space: nowrap;
}
.dsh-comfyui-dot {
  width: 7px; height: 7px; border-radius: 50%;
  background: var(--state-color);
  flex: 0 0 auto;
}
.dsh-comfyui-state, .dsh-comfyui-run {
  min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.dsh-comfyui-state { font-weight: 600; }
.dsh-comfyui-run { color: var(--ink2); font-variant-numeric: tabular-nums; }
.dsh-comfyui-run[data-tone="error"] { color: var(--dsw-alias-state-error-primary); font-weight: 500; }
.dsh-comfyui-preview-link { display: flex; padding: 0; border: 0; background: none; cursor: pointer; }
.dsh-comfyui-preview {
  width: 26px; height: 20px; flex: 0 0 auto;
  object-fit: cover; border-radius: 5px;
  border: 1px solid var(--line);
}
/* Button paint lives in workbench.js so the four variants share one cascade. */
.dsh-comfyui-stage, .dsh-comfyui-page { grid-area: 2 / 1; min-width: 0; min-height: 0; }
.dsh-comfyui-stage[inert] { visibility: hidden; }
.dsh-comfyui-stage {
  position: relative;
  flex: 1 1 auto; min-height: 0; display: flex;
  overflow: clip;
  border: 0;
  background: var(--surface);
}
.dsh-comfyui-frame { flex: 1 1 auto; width: 100%; height: 100%; min-height: 0; border: 0; background: var(--dsw-alias-bg-base); }
.dsh-comfyui-overlay {
  position: absolute; inset: 0; z-index: 1;
  display: flex; align-items: center; justify-content: center; gap: 10px;
  color: var(--dsw-alias-label-secondary);
  background: var(--dsw-alias-bg-base);
  font-size: 13px;
}
.dsh-comfyui-toast {
  position: absolute; left: 50%; top: 12px; transform: translateX(-50%);
  z-index: 2; max-width: calc(100% - 32px);
  padding: 8px 14px; border-radius: var(--radius);
  border: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-overlay);
  color: var(--dsw-alias-label-primary);
  font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  pointer-events: none;
}
.dsh-comfyui-empty { padding: 12px; }
.dsh-comfyui-empty-card {
  box-sizing: border-box;
  display: flex; flex-direction: column; align-items: center; gap: 8px;
  width: min(420px, 100%); max-height: 100%; overflow: auto;
  padding: 20px 16px;
  border: 1px solid var(--line); border-radius: var(--r-lg);
  background: var(--surface);
  text-align: center;
}
.dsh-comfyui-empty-mark {
  display: grid; place-items: center; flex: 0 0 auto;
  width: 34px; height: 34px; border-radius: var(--r-md);
  color: var(--ink); background: var(--card);
}
.dsh-comfyui-empty-title {
  margin: 0; color: var(--ink);
  font-size: 17px; line-height: 23px; font-weight: 650;
}
.dsh-comfyui-empty-hint {
  margin: 0; max-width: 100%;
  max-height: 6.5em; overflow: auto;
  line-height: 19px; overflow-wrap: anywhere;
  white-space: pre-wrap;
  color: var(--ink2);
}
.dsh-comfyui-empty-link {
  color: var(--dsw-alias-brand-primary, var(--ink));
  text-decoration: underline; text-underline-offset: 3px;
}
.dsh-comfyui-empty-link:hover { text-decoration-thickness: 2px; }
.dsh-comfyui-empty-actions { margin-top: 4px; }
.dsh-comfyui-empty-note, .dsh-comfyui-empty-log {
  display: block; max-width: 100%;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px; line-height: 17px;
  overflow-wrap: anywhere; user-select: text;
}
.dsh-comfyui-empty-log { color: var(--ink); }
.dsh-comfyui-loading {
  display: flex; align-items: center; gap: 10px;
  padding: 10px 20px;
  border: .5px solid var(--line, var(--dsw-alias-border-l1));
  border-radius: var(--radius);
  background: var(--surface);
  box-shadow: var(--dsw-elevation-soft);
  font-variant-numeric: tabular-nums;
}
.dsh-comfyui-spinner {
  width: 14px; height: 14px; border-radius: 50%;
  border: 2px solid var(--dsw-alias-border-l1);
  border-top-color: var(--dsw-alias-brand-primary);
  animation: dsh-comfyui-spin .8s linear infinite;
}
@keyframes dsh-comfyui-spin { to { transform: rotate(360deg); } }
.dsh-comfyui-notice {
  margin: 8px 10px; padding: 8px 10px; border-radius: 8px;
  border: 1px solid var(--dsw-alias-border-l1);
  color: var(--dsw-alias-label-secondary);
  background: var(--dsw-alias-bg-layer-1);
}
.dsh-comfyui-notice[data-tone="error"] {
  color: var(--dsw-alias-state-error-primary);
  border-color: var(--dsw-alias-state-error-primary);
}

.dsh-comfyui-toast[data-interactive="true"] {
  pointer-events: auto; top: auto; bottom: 18px;
  width: max-content; max-height: 45%; overflow: auto; box-sizing: border-box;
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 10px 12px;
  white-space: normal; overflow-wrap: anywhere; background: var(--overlay);
  border-color: var(--edge); border-radius: var(--r-lg);
  box-shadow: var(--dsw-elevation-soft);
}
.dsh-comfyui-toast[data-interactive="true"] > span { flex: 1 1 260px; max-width: 40ch; }
.dsh-comfyui-toast[data-interactive="true"] .dsh-comfyui-button:last-child,
.dsh-comfyui-starter-head .dsh-comfyui-button { width: var(--control); padding: 0; }
.dsh-comfyui-starter {
  position: absolute; inset: 0; z-index: 1;
  display: flex; align-items: center; justify-content: center;
  padding: 12px;
  pointer-events: none;
}
.dsh-comfyui-starter-card {
  pointer-events: auto;
  box-sizing: border-box;
  width: min(600px, 100%); max-height: 100%; overflow: auto; overscroll-behavior: contain;
  padding: clamp(14px, 3cqw, 22px); padding-bottom: 12px;
  border: 1px solid var(--edge); border-radius: 16px; overflow-wrap: anywhere;
  background: var(--overlay);
  box-shadow: var(--dsw-elevation-soft);
  display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px;
}
.dsh-comfyui-starter-head {
  display: flex; align-items: flex-start; justify-content: space-between; gap: 10px;
}
.dsh-comfyui-starter-source {
  display: flex; align-items: center; gap: 6px;
  color: var(--ink2); font-size: var(--small); line-height: 18px; font-weight: 500;
}
.dsh-comfyui-starter-source svg { color: var(--accent); flex: none; }
.dsh-comfyui-starter-head h3 {
  margin: 8px 0 0; font-size: var(--title); line-height: 28px; letter-spacing: -.02em; font-weight: 650; color: var(--ink);
}
.dsh-comfyui-starter-head p {
  margin: 4px 0 0; font-size: var(--body); line-height: var(--leading); color: var(--ink2);
}
.dsh-comfyui-starter-grid {
  display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px;
}
.dsh-comfyui-starter-tile {
  --tile-color: var(--accent);
  display: grid; align-content: start; justify-items: start; gap: 4px;
  padding: 14px; text-align: start; min-width: 0; overflow-wrap: anywhere;
  border: 1px solid var(--edge); border-radius: var(--r-lg);
  background: color-mix(in srgb, var(--tile-color) 3%, var(--surface)); color: var(--ink);
  cursor: pointer; font: inherit; line-height: 20px;
}
.dsh-comfyui-starter-tile[data-template="img2img"] { --tile-color: color-mix(in srgb, var(--success) 76%, var(--ink)); }
.dsh-comfyui-starter-tile[data-template="hires"] { --tile-color: color-mix(in srgb, var(--warn) 72%, var(--ink)); }
.dsh-comfyui-starter-tile:is(:hover, :focus-visible):not(:disabled),
.dsh-comfyui-starter-tile[aria-busy="true"] {
  border-color: color-mix(in srgb, var(--tile-color) 65%, var(--edge));
  background: color-mix(in srgb, var(--tile-color) 8%, var(--surface));
}
.dsh-comfyui-desk .dsh-comfyui-starter-tile[aria-busy="true"] { opacity: 1; cursor: progress; }
.dsh-comfyui-starter-icon {
  display: grid; place-items: center; width: 34px; height: 34px; margin-bottom: 6px;
  color: var(--tile-color); background: color-mix(in srgb, currentColor 11%, transparent); border-radius: 10px;
}
.dsh-comfyui-starter-tile strong { font-size: 14px; font-weight: var(--semibold); }
.dsh-comfyui-starter-desc { font-size: var(--small); line-height: 18px; color: var(--ink2); }
.dsh-comfyui-starter-foot {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px;
  padding-top: 10px; border-top: 1px solid var(--line);
}
.dsh-comfyui-starter-foot .dsh-comfyui-button { padding-inline: 6px; }
.dsh-comfyui-starter-row { flex: none; }
.dsh-comfyui-starter-row summary {
  width: fit-content; cursor: pointer; color: var(--ink2); font-size: var(--small); font-weight: 500;
}
.dsh-comfyui-starter-row summary:hover { color: var(--ink); }
.dsh-comfyui-starter-row .dsh-comfyui-starter-grid { margin-top: 8px; }
.dsh-comfyui-starter-row .dsh-comfyui-starter-tile { padding: 10px 12px; }
@container (min-width: 700px) {
  .dsh-comfyui-starter-row .dsh-comfyui-starter-tile { grid-template-columns: auto 1fr; gap: 2px 10px; align-content: center; }
  .dsh-comfyui-starter-row .dsh-comfyui-starter-icon { grid-row: span 2; align-self: center; margin: 0; }
}
.dsh-comfyui-civitai-access {
  display: flex; flex-direction: column; gap: 8px;
  padding: 12px 14px; margin: 4px 0 8px;
  border: 1px solid color-mix(in srgb, var(--warn) 35%, var(--line));
  border-radius: var(--r-md);
  background: color-mix(in srgb, var(--warn) 7%, var(--surface));
}
.dsh-comfyui-civitai-access-title {
  margin: 0; font-size: 13px; font-weight: 600; color: var(--ink);
}
.dsh-comfyui-civitai-access-actions {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
}
.dsh-comfyui-civitai-access details {
  font-size: 12px; color: var(--ink2);
}
.dsh-comfyui-civitai-access summary {
  cursor: pointer; user-select: none; color: var(--ink2);
}
.dsh-comfyui-civitai-access details p {
  margin: 6px 0 0; line-height: 18px; color: var(--ink2);
}
@container (max-width: 540px) {
  .dsh-comfyui-starter-grid { grid-template-columns: 1fr; gap: 7px; }
  .dsh-comfyui-starter-grid .dsh-comfyui-starter-tile { grid-template-columns: auto minmax(0, 1fr); gap: 1px 10px; padding: 9px 11px; }
  .dsh-comfyui-starter-icon { grid-row: span 2; align-self: center; margin: 0; }
  .dsh-comfyui-starter-card { gap: 12px; }
}
@media (prefers-reduced-motion: reduce) {
  .dsh-comfyui-starter-icon .dsh-comfyui-spinner { animation: none; }
}
`
