// All semantic colors follow the active Harness theme, including live theme changes.
export const workbenchStyles = `
.dsh-comfyui-desk {
  --base: var(--dsw-alias-bg-base);
  --surface: var(--dsw-alias-bg-layer-1);
  --card: var(--dsw-alias-bg-layer-2);
  --overlay: var(--dsw-alias-bg-overlay, var(--surface));
  --ink: var(--dsw-alias-label-primary);
  --ink2: var(--dsw-alias-label-secondary);
  --ink3: var(--dsw-alias-label-tertiary, var(--ink2));
  --line: var(--dsw-alias-border-l1);
  --edge: var(--dsw-alias-border-l2, var(--line));
  --accent: var(--dsw-alias-brand-primary);
  --primary: var(--dsw-alias-button-primary-fill, var(--ink));
  --on-primary: var(--dsw-alias-label-primary-inverted, var(--base));
  --primary-hover: var(--dsw-alias-button-primary-hover, var(--primary));
  --hover: var(--dsw-alias-interactive-bg-hover, color-mix(in srgb, var(--ink) 5%, transparent));
  --active: var(--dsw-alias-interactive-bg-active, color-mix(in srgb, var(--ink) 9%, transparent));
  --success: var(--dsw-alias-state-success-primary);
  --warn: var(--dsw-alias-state-warn-primary);
  --error: var(--dsw-alias-state-error-primary);
  --small: 12px; --body: 13px; --section: 15px; --title: 21px; --leading: 20px; --semibold: 600;
  --space-1: 4px; --space-2: 8px; --space-3: 12px; --space-4: 16px; --space-6: 24px;
  --radius: 6px; --r-md: 8px; --r-lg: 11px; --control: 32px; --major: 36px; --icon: 16px;
  --ease: 140ms ease-out;
}
@media (prefers-reduced-motion: reduce) { .dsh-comfyui-desk { --ease: 0s linear; } }
.dsh-comfyui-desk :where(button, input, select, summary, textarea, a) {
  transition: color var(--ease), background-color var(--ease), border-color var(--ease);
}
.dsh-comfyui-desk :is(button, input, select, summary, textarea, a, [tabindex]):focus-visible {
  outline: 2px solid var(--accent); outline-offset: 1px;
}
.dsh-comfyui-desk :where(button, select):disabled { opacity: .5; cursor: default; }
.dsh-comfyui-bar {
  grid-area: 1 / 1 / 2 / -1; display: grid; align-items: center; min-width: 0;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr) auto; gap: 4px 8px;
  padding-block: 7px; font: inherit; font-size: var(--body); line-height: 18px;
}
.dsh-comfyui-bar::before { content: ''; position: absolute; inset: auto 0 0; height: 1px; background: var(--line); }
.dsh-comfyui-bar { position: relative; z-index: 7; background: var(--base); }
.dsh-comfyui-bar-title { min-width: 0; justify-self: start; max-width: 100%; }
.dsh-comfyui-bar-title summary, .dsh-comfyui-nav button, .dsh-comfyui-bar button:not(.dsh-comfyui-preview-link),
.dsh-comfyui-page .dsh-comfyui-button {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  box-sizing: border-box; cursor: pointer; border-radius: var(--radius); font: inherit; font-weight: 500;
}
.dsh-comfyui-bar button:not(.dsh-comfyui-preview-link), .dsh-comfyui-bar-title summary {
  background: transparent; color: var(--ink2); height: var(--control); border: 0; padding-inline: 8px; white-space: nowrap;
}
.dsh-comfyui-bar-title summary { display: flex; list-style: none; max-width: 100%; justify-content: flex-start; }
.dsh-comfyui-bar-title summary::-webkit-details-marker { display: none; }
.dsh-comfyui-bar-title svg, .dsh-comfyui-bar-mark { flex: none; display: block; }
.dsh-comfyui-bar-mark, .dsh-comfyui-current { color: var(--ink); }
.dsh-comfyui-current { font-weight: var(--semibold); font-size: 14px; overflow: hidden; text-overflow: ellipsis; }
.dsh-comfyui-sync-alert { font-size: var(--small); color: var(--ink2); }
.dsh-comfyui-graph-info {
  position: absolute; top: calc(100% - 3px); inset-inline-start: 2px; display: grid; gap: 4px;
  min-width: min(190px, 78cqw); max-width: min(360px, 78cqw); padding: 12px;
  border-radius: var(--r-md); border: 1px solid var(--edge); background: var(--overlay);
  box-shadow: var(--dsw-elevation-soft); font-size: var(--small); color: var(--ink2); overflow-wrap: anywhere;
}
.dsh-comfyui-graph-info strong { color: var(--ink); font-size: var(--body); }
.dsh-comfyui-nav { display: flex; align-items: center; gap: 2px; min-width: 0; }
.dsh-comfyui-bar .dsh-comfyui-nav button { position: relative; padding-inline: 10px; }
.dsh-comfyui-bar :is(summary, button:not(:disabled)):hover { color: var(--ink); background: var(--hover); }
.dsh-comfyui-bar .dsh-comfyui-nav button[aria-current], .dsh-comfyui-bar .dsh-comfyui-assistant-toggle[aria-expanded=true] {
  color: var(--ink); background: var(--active); font-weight: var(--semibold);
}
.dsh-comfyui-dirty { width: 6px; height: 6px; border-radius: 50%; background: var(--warn); position: absolute; top: 2px; right: 1px; }
.dsh-comfyui-bar-controls, .dsh-comfyui-status { display: flex; min-width: 0; gap: 5px; align-items: center; justify-content: end; }
.dsh-comfyui-bar .dsh-comfyui-state-chip { --state-color: var(--dsw-alias-state-idle-primary); min-width: 0; font-size: var(--small); }
.dsh-comfyui-state-chip[data-tone=ok] { --state-color: var(--success); }
.dsh-comfyui-state-chip[data-tone=warn] { --state-color: var(--warn); }
.dsh-comfyui-state-chip[data-tone=error] { --state-color: var(--error); }
.dsh-comfyui-state { font-weight: 500; }
.dsh-comfyui-status:has(.dsh-comfyui-run) .dsh-comfyui-state-chip { flex: none; }
.dsh-comfyui-status:has(.dsh-comfyui-run) .dsh-comfyui-state-chip[data-tone=ok] .dsh-comfyui-state { position: absolute; clip-path: inset(50%); }
.dsh-comfyui-bar .dsh-comfyui-button[data-action=cancel] { color: var(--error); }
.dsh-comfyui-bar .dsh-comfyui-assistant-toggle { width: var(--control); }
@container (max-width: 1140px) {
  .dsh-comfyui-bar .dsh-comfyui-nav button { padding-inline: 7px; }
  .dsh-comfyui-nav svg { display: none; }
}
@container (max-width: 900px) {
  .dsh-comfyui-bar { grid-template-columns: minmax(0,1fr) minmax(0,max-content) auto; padding-block: 4px; }
  .dsh-comfyui-nav { grid-area: 2 / 1 / 3 / -1; }
  .dsh-comfyui-bar .dsh-comfyui-nav button { flex: 1; padding-inline: 4px; }
  .dsh-comfyui-bar-controls { max-width: 50cqw; }
  .dsh-comfyui-graph-info { top: 36px; z-index: 1; }
}
@container (max-width: 520px) {
  .dsh-comfyui-nav { flex-wrap: wrap; }
  .dsh-comfyui-bar .dsh-comfyui-nav button { flex: 1 0 22%; font-size: var(--small); padding-inline: 2px; height: 29px; }
  .dsh-comfyui-bar-mark, .dsh-comfyui-status .dsh-comfyui-preview-link { display: none; }
  .dsh-comfyui-bar .dsh-comfyui-state-chip { padding-inline: 2px; }
  .dsh-comfyui-bar .dsh-comfyui-status:has(.dsh-comfyui-run) { flex-direction: column; gap: 0; align-items: end; }
  .dsh-comfyui-bar .dsh-comfyui-status:has(.dsh-comfyui-run) .dsh-comfyui-state-chip { height: 17px; max-width: 100%; }
  .dsh-comfyui-bar .dsh-comfyui-status:has(.dsh-comfyui-run) .dsh-comfyui-state-chip[data-tone=ok] { display: none; }
  .dsh-comfyui-bar .dsh-comfyui-run { max-width: 100%; font-size: var(--small); }
}
.dsh-comfyui-page .dsh-comfyui-button { max-width: 100%; height: auto; min-height: var(--control); padding: 5px 11px; font-size: var(--body); }
.dsh-comfyui-page .dsh-comfyui-button:is([data-primary=true],[data-variant=primary]) { min-height: var(--major); }
.dsh-comfyui-page .dsh-comfyui-button:disabled { cursor: default; }
.dsh-comfyui-page .dsh-comfyui-button:active:enabled:not([data-primary=true],[data-variant=primary]) { background: var(--active); }
.dsh-comfyui-page :is(input:not([type=checkbox]), select) { min-width: 0; border-radius: var(--radius); border-color: var(--edge); }
.dsh-comfyui-page :is(input,select):hover:enabled { border-color: var(--ink3); }
.dsh-comfyui-page .dsh-comfyui-filter { min-width: min(160px,100%); }
.dsh-comfyui-filter > svg { position: absolute; top: 50%; translate: 0 -50%; inset-inline-start: 10px; color: var(--ink2); pointer-events: none; }
.dsh-comfyui-filter input[type=search] { padding-inline: 32px; }
.dsh-comfyui-filter button { top: 50%; translate: 0 -50%; inset-inline-end: 2px; }
.dsh-comfyui-page .dsh-comfyui-sheet-hint { font-size: var(--small); line-height: 18px; }
.dsh-comfyui-settings-sheet { gap: var(--space-2); }
.dsh-comfyui-settings-sheet .dsh-comfyui-page-head { padding-block-end: var(--space-2); }
.dsh-comfyui-server-card strong { font-size: var(--section); }
.dsh-comfyui-server-card summary { padding: 4px 0; }
.dsh-comfyui-server-card .dsh-comfyui-sheet-foot { padding-block: 12px; background: var(--surface); }
.dsh-comfyui-settings-sheet input[aria-invalid=true] { border-color: var(--error); }
.dsh-comfyui-settings-sheet [data-action=stop]:enabled { color: var(--error); }
.dsh-comfyui-settings-sheet .dsh-comfyui-field { gap: 6px; }
.dsh-comfyui-settings-sheet .dsh-comfyui-sheet-message { overflow-wrap: anywhere; }
.dsh-comfyui-settings-sheet .dsh-comfyui-diagnostic { font-size: var(--small); color: var(--ink2); user-select: text; }
.dsh-comfyui-settings-sheet .dsh-comfyui-diagnostic summary { color: var(--ink); }
.dsh-comfyui-settings-sheet .dsh-comfyui-unsaved { color: var(--ink2); font-size: var(--small); border-inline-start: 2px solid var(--warn); padding-inline-start: 8px; }
`
