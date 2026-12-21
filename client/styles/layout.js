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
  pointer-events: auto;
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  white-space: normal;
  box-shadow: var(--dsw-elevation-soft);
}
.dsh-comfyui-starter {
  position: absolute; inset: 0; z-index: 1;
  display: flex; align-items: center; justify-content: center;
  padding: 16px;
  pointer-events: none;
}
.dsh-comfyui-starter-card {
  pointer-events: auto;
  box-sizing: border-box;
  width: min(560px, 100%); max-height: 100%; overflow: auto;
  padding: 18px 18px 16px;
  border: 1px solid var(--line); border-radius: var(--r-lg);
  background: color-mix(in srgb, var(--surface) 94%, transparent);
  backdrop-filter: blur(8px);
  box-shadow: var(--dsw-elevation-soft);
  display: flex; flex-direction: column; gap: 12px;
}
.dsh-comfyui-starter-head {
  display: flex; align-items: flex-start; justify-content: space-between; gap: 10px;
}
.dsh-comfyui-starter-head h3 {
  margin: 0; font-size: 15px; line-height: 21px; font-weight: 650; color: var(--ink);
}
.dsh-comfyui-starter-head p {
  margin: 2px 0 0; font-size: 12.5px; line-height: 18px; color: var(--ink2);
}
.dsh-comfyui-starter-grid {
  display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px;
}
.dsh-comfyui-starter-tile {
  display: flex; flex-direction: column; align-items: flex-start; gap: 4px;
  padding: 10px 11px; text-align: left;
  border: 1px solid var(--line); border-radius: var(--r-md);
  background: var(--card); color: var(--ink);
  cursor: pointer; font: inherit;
  transition: border-color .15s ease, background .15s ease;
}
.dsh-comfyui-starter-tile:hover:not(:disabled) {
  border-color: var(--dsw-alias-brand-primary);
  background: var(--hover);
}
.dsh-comfyui-starter-tile:disabled { opacity: .55; cursor: default; }
.dsh-comfyui-starter-tile strong { font-size: 13px; line-height: 18px; font-weight: 600; color: var(--ink); }
.dsh-comfyui-starter-tile span { font-size: 11.5px; line-height: 16px; color: var(--ink2); }
.dsh-comfyui-starter-foot {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
}
.dsh-comfyui-starter-row {
  display: flex; flex-direction: column; gap: 8px;
  padding: 10px 12px; margin-bottom: 10px;
  border: 1px solid var(--line); border-radius: var(--r-md);
  background: color-mix(in srgb, var(--card) 70%, transparent);
}
.dsh-comfyui-starter-row-title {
  font-size: 12px; font-weight: 600; color: var(--ink2);
}
.dsh-comfyui-civitai-access {
  display: flex; flex-direction: column; gap: 8px;
  padding: 12px 14px; margin: 4px 0 8px;
  border: 1px solid var(--dsw-alias-state-warning-primary, #d97706);
  border-radius: var(--r-md);
  background: color-mix(in srgb, var(--dsw-alias-state-warning-primary, #d97706) 8%, var(--card));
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
@media (max-width: 560px) {
  .dsh-comfyui-starter-grid {
    grid-template-columns: 1fr;
  }
}
`
