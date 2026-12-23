// All semantic colors follow the active Harness theme, including live theme changes.
export const workbenchStyles = `
.dsh-comfyui-desk {
  --base: var(--dsw-alias-bg-base);
  --surface: var(--dsw-alias-bg-layer-1);
  --chrome: var(--dsw-specific-sidebar-fill, var(--dsw-alias-bg-layer-1));
  --elev: var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-layer-1));
  --card: var(--dsw-alias-card-fill, var(--dsw-alias-bg-layer-2));
  --module: var(--dsw-alias-bg-module-platform, var(--dsw-alias-bg-layer-1));
  --overlay: var(--dsw-alias-bg-overlay, var(--surface));
  --ink: var(--dsw-alias-label-primary);
  --ink2: var(--dsw-alias-label-secondary);
  --ink3: var(--dsw-alias-label-tertiary, var(--ink2));
  --line: var(--dsw-alias-border-l1);
  --edge: var(--dsw-alias-border-l2, var(--line));
  --divider: color-mix(in srgb, var(--ink) 8%, transparent);
  --accent: var(--dsw-alias-brand-primary);
  --focus: var(--dsw-alias-state-business-primary, var(--accent));
  --link: var(--dsw-alias-link, var(--focus));
  --primary: var(--dsw-alias-button-primary-fill, var(--ink));
  --on-primary: var(--dsw-alias-label-primary-inverted, var(--base));
  --primary-hover: var(--dsw-alias-button-primary-hover, var(--primary));
  --hover: var(--dsw-alias-interactive-bg-hover, color-mix(in srgb, var(--ink) 5%, transparent));
  --active: var(--dsw-alias-interactive-bg-active, color-mix(in srgb, var(--ink) 9%, transparent));
  --success: var(--dsw-alias-state-success-primary);
  --warn: var(--dsw-alias-state-warn-primary);
  --error: var(--dsw-alias-state-error-primary);
  /* border-l1 is ~4% black / ~6% white, so a control that uses it disappears.
     Mix the theme ink instead: the same formula stays visible in both themes. */
  --button-border: color-mix(in srgb, var(--ink) 12%, transparent);
  --button-border-hover: color-mix(in srgb, var(--ink) 22%, transparent);
  --button-background: var(--elev);
  --button-hover-background: color-mix(in srgb, var(--ink) 4.5%, var(--elev));
  --button-active-background: color-mix(in srgb, var(--ink) 8%, var(--elev));
  --button-foreground: var(--ink);
  --button-primary-background: var(--dsw-alias-button-primary-fill, var(--ink));
  --button-primary-foreground: var(--dsw-alias-label-primary-foreground, var(--base));
  --button-primary-hover: var(--dsw-alias-button-primary-hover, var(--button-primary-background));
  --button-primary-active: color-mix(in srgb, var(--ink) 16%, var(--button-primary-hover));
  --button-primary-border: var(--button-primary-background);
  --button-ghost-foreground: var(--ink2);
  --button-ghost-hover: var(--hover);
  --button-ghost-active: var(--active);
  --button-destructive-foreground: color-mix(in srgb, var(--error) 78%, var(--ink));
  --button-destructive-border: color-mix(in srgb, var(--button-destructive-foreground) 55%, transparent);
  --button-destructive-background: color-mix(in srgb, var(--error) 8%, var(--field-background));
  --button-destructive-hover: color-mix(in srgb, var(--error) 15%, var(--field-background));
  --button-destructive-active: color-mix(in srgb, var(--error) 21%, var(--field-background));
  --field-border: color-mix(in srgb, var(--ink) 14%, transparent);
  --field-background: var(--elev);
  --field-hover-border: color-mix(in srgb, var(--ink) 24%, transparent);
  --control-focus: color-mix(in srgb, var(--focus) 48%, transparent);
  --focus-halo: 0 0 0 3px color-mix(in srgb, var(--focus) 13%, transparent);
  --card-stroke: color-mix(in srgb, var(--ink) 9%, transparent);
  --card-shadow: 0 1px 2px rgb(0 0 0 / 3.5%), 0 1px 3px rgb(0 0 0 / 2.5%);
  --card-shadow-hover: 0 8px 24px -6px rgb(0 0 0 / 10%), 0 2px 6px -2px rgb(0 0 0 / 5%);
  --chevron: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%23666d78' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E");
  --small: 12px; --body: 13px; --section: 15px; --title: 20px; --leading: 20px; --semibold: 600;
  --space-1: 4px; --space-2: 8px; --space-3: 12px; --space-4: 16px; --space-6: 24px;
  --radius: 7px; --r-md: 10px; --r-lg: 14px; --control: 32px; --major: 36px; --icon: 16px;
  --ease: 160ms cubic-bezier(0.2, 0, 0, 1);
}
body[data-ds-dark-theme] .dsh-comfyui-desk {
  --chevron: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%23b8bec7' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E");
}
@media (prefers-reduced-motion: reduce) { .dsh-comfyui-desk { --ease: 0s linear; } }
.dsh-comfyui-desk :where(button, input, select, summary, textarea, a) {
  transition: color var(--ease), background-color var(--ease), border-color var(--ease);
}
.dsh-comfyui-page, .dsh-comfyui-dock-log, .dsh-comfyui-library-list, .dsh-comfyui-notes-body {
  scrollbar-color: var(--dsw-alias-scrollbar-bg-l1, transparent) transparent;
}
.dsh-comfyui-desk :is(button, input, select, summary, textarea, a, [tabindex]):focus-visible {
  outline: 2px solid var(--focus); outline-offset: 2px;
}
.dsh-comfyui-desk :where(button, select):disabled { opacity: .5; cursor: default; }
.dsh-comfyui-bar {
  grid-area: 1 / 1 / 2 / -1; display: grid; align-items: center; min-width: 0;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr) auto; gap: 4px 8px;
  padding-block: 6px; font: inherit; font-size: var(--body); line-height: 18px;
}
.dsh-comfyui-bar::before { content: ''; position: absolute; inset: auto 0 0; height: 1px; background: var(--divider); }
.dsh-comfyui-bar { position: relative; z-index: 7; background: var(--chrome); }
.dsh-comfyui-bar-title { min-width: 0; justify-self: start; max-width: 100%; }
.dsh-comfyui-bar-title summary, .dsh-comfyui-nav button, .dsh-comfyui-bar .dsh-comfyui-state-chip,
.dsh-comfyui-bar .dsh-comfyui-assistant-toggle {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  box-sizing: border-box; cursor: pointer; border-radius: var(--radius); font: inherit; font-weight: 500;
}
.dsh-comfyui-bar :is(summary, .dsh-comfyui-nav button, .dsh-comfyui-state-chip, .dsh-comfyui-assistant-toggle) {
  background: transparent; color: var(--ink2); height: var(--control); border: 0; padding-inline: 9px; white-space: nowrap;
}
.dsh-comfyui-bar-title summary { display: flex; list-style: none; max-width: 100%; justify-content: flex-start; }
.dsh-comfyui-bar-title summary::-webkit-details-marker { display: none; }
.dsh-comfyui-bar-title svg, .dsh-comfyui-bar-mark { flex: none; display: block; }
.dsh-comfyui-bar-mark { color: var(--accent); display: inline-flex; }
.dsh-comfyui-current { color: var(--ink); }
.dsh-comfyui-current { font-weight: var(--semibold); font-size: 14px; overflow: hidden; text-overflow: ellipsis; }
.dsh-comfyui-sync-alert { font-size: var(--small); color: var(--ink2); }
.dsh-comfyui-graph-info {
  position: absolute; top: calc(100% - 3px); inset-inline-start: 2px; display: grid; gap: 4px;
  min-width: min(200px, 78cqw); max-width: min(360px, 78cqw); padding: 12px 14px;
  border-radius: var(--r-md); border: 1px solid var(--edge); background: var(--dsw-alias-bg-layer-2, var(--surface));
  box-shadow: var(--dsw-elevation-soft), 0 12px 32px -8px rgb(0 0 0 / 14%); font-size: var(--small); color: var(--ink2); overflow-wrap: anywhere;
}
.dsh-comfyui-graph-info strong { color: var(--ink); font-size: var(--body); }
.dsh-comfyui-nav {
  box-sizing: border-box; display: flex; align-items: center; gap: 2px; min-width: 0;
  padding: 2px; border-radius: 10px;
  background: color-mix(in srgb, var(--ink) 6%, transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ink) 4%, transparent);
}
.dsh-comfyui-bar .dsh-comfyui-nav button { position: relative; height: 28px; padding-inline: 10px; border-radius: 7px; }
.dsh-comfyui-bar :is(summary, .dsh-comfyui-nav button, .dsh-comfyui-state-chip, .dsh-comfyui-assistant-toggle):hover:not(:disabled) {
  color: var(--ink); background: color-mix(in srgb, var(--ink) 4%, transparent);
}
.dsh-comfyui-bar .dsh-comfyui-nav button[aria-current] {
  color: var(--ink); background: var(--dsw-alias-button-elevated-fill, var(--elev)); font-weight: var(--semibold);
  box-shadow: 0 1px 3px rgb(0 0 0 / 10%), 0 0 0 1px color-mix(in srgb, var(--ink) 11%, transparent);
}
.dsh-comfyui-bar .dsh-comfyui-nav button[aria-current] svg { color: var(--focus); }
.dsh-comfyui-bar .dsh-comfyui-nav button[aria-current]:hover:not(:disabled) { background: var(--dsw-alias-button-elevated-fill, var(--elev)); }
.dsh-comfyui-dirty { width: 6px; height: 6px; border-radius: 50%; background: var(--warn); position: absolute; top: 3px; right: 2px; }
.dsh-comfyui-bar-controls, .dsh-comfyui-status { display: flex; min-width: 0; gap: 6px; align-items: center; justify-content: end; }
.dsh-comfyui-bar .dsh-comfyui-state-chip {
  --state-color: var(--dsw-alias-state-idle-primary); min-width: 0; font-size: var(--small);
  border-radius: 999px; background: color-mix(in srgb, var(--ink) 4%, transparent); height: 28px;
}
.dsh-comfyui-bar .dsh-comfyui-state-chip:hover:not(:disabled) { background: color-mix(in srgb, var(--ink) 8%, transparent); }
.dsh-comfyui-state-chip[data-tone=ok] { --state-color: var(--success); }
.dsh-comfyui-state-chip[data-tone=warn] { --state-color: var(--warn); }
.dsh-comfyui-state-chip[data-tone=error] { --state-color: var(--error); }
.dsh-comfyui-state { font-weight: 500; }
.dsh-comfyui-status:has(.dsh-comfyui-run) .dsh-comfyui-state-chip { flex: none; }
.dsh-comfyui-status:has(.dsh-comfyui-run) .dsh-comfyui-state-chip[data-tone=ok] .dsh-comfyui-state { position: absolute; clip-path: inset(50%); }
.dsh-comfyui-bar .dsh-comfyui-assistant-toggle { width: var(--control); padding-inline: 0; }
@container (max-width: 1140px) {
  .dsh-comfyui-bar .dsh-comfyui-nav button { padding-inline: 7px; }
  .dsh-comfyui-nav svg { display: none; }
}
@container (max-width: 900px) {
  .dsh-comfyui-bar { grid-template-columns: minmax(0, 1fr) auto auto; padding-block: 4px; }
  .dsh-comfyui-nav { grid-area: 2 / 1 / 3 / -1; display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); width: 100%; }
  .dsh-comfyui-bar .dsh-comfyui-nav button { width: 100%; min-width: 0; padding-inline: 4px; }
  .dsh-comfyui-bar-controls { max-width: 50cqw; }
  .dsh-comfyui-graph-info { top: 36px; z-index: 1; }
}
@container (max-width: 520px) {
  .dsh-comfyui-nav { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .dsh-comfyui-bar .dsh-comfyui-nav button { font-size: var(--small); padding-inline: 2px; height: 28px; }
  .dsh-comfyui-bar-mark, .dsh-comfyui-status .dsh-comfyui-preview-link { display: none; }
  .dsh-comfyui-bar .dsh-comfyui-state-chip { padding-inline: 2px; }
  .dsh-comfyui-bar .dsh-comfyui-status:has(.dsh-comfyui-run) { flex-direction: column; gap: 0; align-items: end; }
  .dsh-comfyui-bar .dsh-comfyui-status:has(.dsh-comfyui-run) .dsh-comfyui-state-chip { height: 17px; max-width: 100%; }
  .dsh-comfyui-bar .dsh-comfyui-status:has(.dsh-comfyui-run) .dsh-comfyui-state-chip[data-tone=ok] { display: none; }
  .dsh-comfyui-bar .dsh-comfyui-run { max-width: 100%; font-size: var(--small); }
}
.dsh-comfyui-page .dsh-comfyui-filter { min-width: min(160px,100%); }
.dsh-comfyui-filter > svg { position: absolute; top: 50%; translate: 0 -50%; inset-inline-start: 10px; color: var(--ink2); pointer-events: none; }
/* Outranks the shared .dsh-comfyui-library input padding so the icon and the
   clear button keep their gutters. */
.dsh-comfyui-desk .dsh-comfyui-filter input[type=search] { padding-inline: 32px; }
.dsh-comfyui-filter button { top: 50%; translate: 0 -50%; inset-inline-end: 2px; }
.dsh-comfyui-page .dsh-comfyui-sheet-hint { font-size: var(--small); line-height: 18px; }
.dsh-comfyui-settings-sheet { gap: 14px; }
.dsh-comfyui-server-card strong { font-size: var(--section); }
.dsh-comfyui-server-card summary { padding: 4px 0; }
.dsh-comfyui-server-card .dsh-comfyui-sheet-foot { padding-block: 2px 0; background: transparent; }
.dsh-comfyui-settings-sheet input[aria-invalid=true] { border-color: var(--error); }
.dsh-comfyui-settings-sheet .dsh-comfyui-field { gap: 6px; }
.dsh-comfyui-settings-sheet .dsh-comfyui-sheet-message { overflow-wrap: anywhere; }
.dsh-comfyui-settings-sheet .dsh-comfyui-diagnostic { font-size: var(--small); color: var(--ink2); user-select: text; }
.dsh-comfyui-settings-sheet .dsh-comfyui-diagnostic summary { color: var(--ink); }
.dsh-comfyui-settings-sheet .dsh-comfyui-unsaved { color: var(--ink2); font-size: var(--small); border-inline-start: 2px solid var(--warn); padding-inline-start: 8px; }
.dsh-comfyui-desk .dsh-comfyui-button {
  --btn-bg: var(--button-background);
  --btn-fg: var(--button-foreground);
  --btn-bd: var(--button-border);
  --btn-bg-hover: var(--button-hover-background);
  --btn-bg-active: var(--button-active-background);
  --btn-bd-hover: var(--button-border-hover);
  box-sizing: border-box;
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  flex: 0 0 auto; max-width: 100%;
  min-height: var(--control); height: auto; padding: 0 12px;
  border: 1px solid var(--btn-bd); border-radius: var(--radius);
  background: var(--btn-bg); color: var(--btn-fg);
  font: inherit; font-size: var(--body); font-weight: 500; line-height: 20px; letter-spacing: .005em;
  white-space: nowrap; cursor: pointer;
  box-shadow: var(--card-shadow);
}
.dsh-comfyui-desk .dsh-comfyui-button:is([data-primary="true"], [data-variant="primary"], [data-action="start"]):hover:not(:disabled) {
  box-shadow: 0 2px 6px rgb(0 0 0 / 14%);
}
.dsh-comfyui-desk .dsh-comfyui-button svg { width: var(--icon); height: var(--icon); flex: none; display: block; }
.dsh-comfyui-desk .dsh-comfyui-button:is([data-primary="true"], [data-variant="primary"], [data-action="start"]) {
  --btn-bg: var(--button-primary-background);
  --btn-fg: var(--button-primary-foreground);
  --btn-bd: var(--button-primary-border);
  --btn-bg-hover: var(--button-primary-hover);
  --btn-bg-active: var(--button-primary-active);
  --btn-bd-hover: var(--button-primary-hover);
}
.dsh-comfyui-desk .dsh-comfyui-button:is([data-action="stop"], [data-action="cancel"]) {
  --btn-bg: var(--button-destructive-background);
  --btn-fg: var(--button-destructive-foreground);
  --btn-bd: var(--button-destructive-border);
  --btn-bg-hover: var(--button-destructive-hover);
  --btn-bg-active: var(--button-destructive-active);
  --btn-bd-hover: var(--button-destructive-border);
}
.dsh-comfyui-desk :is(.dsh-comfyui-assistant-toggle, .dsh-comfyui-dock-new, .dsh-comfyui-dock-close, .dsh-comfyui-notes-close, .dsh-comfyui-button[data-media-close]) {
  --btn-bg: transparent;
  --btn-fg: var(--button-ghost-foreground);
  --btn-bd: transparent;
  --btn-bg-hover: var(--button-ghost-hover);
  --btn-bg-active: var(--button-ghost-active);
  --btn-bd-hover: transparent;
  box-shadow: none;
}
.dsh-comfyui-desk .dsh-comfyui-button:hover:not(:disabled) {
  background: var(--btn-bg-hover); border-color: var(--btn-bd-hover);
}
.dsh-comfyui-desk .dsh-comfyui-button:active:not(:disabled) { background: var(--btn-bg-active); }
.dsh-comfyui-desk .dsh-comfyui-button:focus-visible {
  outline: 2px solid var(--focus); outline-offset: 2px;
}
.dsh-comfyui-desk .dsh-comfyui-button:disabled { opacity: .48; cursor: default; }
.dsh-comfyui-desk .dsh-comfyui-button[aria-busy="true"] { cursor: progress; }
.dsh-comfyui-desk .dsh-comfyui-button[aria-busy="true"]::before {
  content: ""; width: 12px; height: 12px; flex: none; border-radius: 50%;
  border: 2px solid color-mix(in srgb, currentColor 30%, transparent);
  border-top-color: currentColor;
  animation: dsh-comfyui-spin .7s linear infinite;
}
@media (prefers-reduced-motion: reduce) {
  .dsh-comfyui-desk .dsh-comfyui-button[aria-busy="true"]::before { animation: none; opacity: .7; }
}
.dsh-comfyui-desk .dsh-comfyui-assistant-toggle,
.dsh-comfyui-desk .dsh-comfyui-dock-close,
.dsh-comfyui-desk .dsh-comfyui-notes-close,
.dsh-comfyui-desk .dsh-comfyui-button[data-media-close] { width: var(--control); padding: 0; }
.dsh-comfyui-desk .dsh-comfyui-bar .dsh-comfyui-assistant-toggle[aria-expanded=true] {
  --btn-bg: var(--elev); --btn-fg: var(--focus); --btn-bg-hover: var(--elev);
  background: var(--elev); color: var(--focus);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--ink) 11%, transparent), var(--card-shadow);
}
.dsh-comfyui-desk :is(
  .dsh-comfyui-page input:not([type="checkbox"]):not([type="file"]):not([type="radio"]),
  .dsh-comfyui-page select,
  textarea.dsh-comfyui-question-custom
) {
  box-sizing: border-box; min-width: 0; min-height: var(--control);
  border: 1px solid var(--field-border); border-radius: var(--radius);
  background: var(--field-background); color: var(--ink);
}
.dsh-comfyui-desk :is(
  .dsh-comfyui-page input:not([type="checkbox"]):not([type="file"]):not([type="radio"]),
  .dsh-comfyui-page select
):hover:enabled { border-color: var(--field-hover-border); }
.dsh-comfyui-desk .dsh-comfyui-page select {
  appearance: none; padding-right: 28px !important;
  background-image: var(--chevron) !important;
  background-position: calc(100% - 10px) center !important;
  background-size: 12px 12px !important;
  background-repeat: no-repeat !important;
}
.dsh-comfyui-desk .dsh-comfyui-page select:dir(rtl) {
  padding-right: 10px !important; padding-left: 28px !important;
  background-position: 10px center !important;
}
.dsh-comfyui-desk :is(
  .dsh-comfyui-page input:not([type="checkbox"]):not([type="file"]):not([type="radio"]),
  .dsh-comfyui-page select,
  textarea.dsh-comfyui-question-custom
):focus-visible {
  outline: none; border-color: var(--focus);
  box-shadow: var(--focus-halo);
}
.dsh-comfyui-desk .dsh-comfyui-page :is(input, select)[aria-invalid="true"],
.dsh-comfyui-desk .dsh-comfyui-page :is(input, select)[aria-invalid="true"]:hover { border-color: var(--error); }
.dsh-comfyui-desk .dsh-comfyui-page :is(input, select)[aria-invalid="true"]:focus-visible { box-shadow: 0 0 0 3px color-mix(in srgb, var(--error) 15%, transparent); }
.dsh-comfyui-desk .dsh-comfyui-dock-form {
  border-color: var(--field-border); background: var(--field-background);
  box-shadow: 0 2px 10px -4px rgb(0 0 0 / 8%), 0 1px 2px rgb(0 0 0 / 4%);
}
.dsh-comfyui-desk .dsh-comfyui-dock-form:focus-within { border-color: var(--focus); box-shadow: var(--focus-halo); }
.dsh-comfyui-desk .dsh-comfyui-send:not(:disabled) {
  background: var(--button-primary-background); color: var(--button-primary-foreground);
}
.dsh-comfyui-desk .dsh-comfyui-send:not(:disabled):hover { background: var(--button-primary-hover); }
.dsh-comfyui-desk .dsh-comfyui-send:not(:disabled):active { background: var(--button-primary-active); }
.dsh-comfyui-desk :is(.dsh-comfyui-question-skip, .dsh-comfyui-question-submit) {
  box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  min-height: 28px; padding: 0 12px; border-radius: var(--radius);
  font: inherit; font-size: var(--small); font-weight: 500; line-height: 18px;
}
.dsh-comfyui-desk .dsh-comfyui-question-submit[aria-busy="true"]::before {
  content: ""; width: 12px; height: 12px; flex: none; border-radius: 50%;
  border: 2px solid color-mix(in srgb, currentColor 30%, transparent); border-top-color: currentColor;
  animation: dsh-comfyui-spin .7s linear infinite;
}
.dsh-comfyui-desk .dsh-comfyui-question-skip {
  border: 1px solid var(--button-border); background: var(--button-background); color: var(--button-foreground);
}
.dsh-comfyui-desk .dsh-comfyui-question-skip:hover:not(:disabled) {
  background: var(--button-hover-background); border-color: var(--button-border-hover);
}
.dsh-comfyui-desk .dsh-comfyui-question-submit {
  border: 1px solid var(--button-primary-border);
  background: var(--button-primary-background); color: var(--button-primary-foreground);
}
.dsh-comfyui-desk .dsh-comfyui-question-submit:hover:not(:disabled) { background: var(--button-primary-hover); }
.dsh-comfyui-desk .dsh-comfyui-question-submit:active:not(:disabled) { background: var(--button-primary-active); }
.dsh-comfyui-desk .dsh-comfyui-question-option {
  border: 1px solid var(--field-border); background: var(--field-background);
}
.dsh-comfyui-desk .dsh-comfyui-question-option:hover:not(:disabled, [aria-checked="true"]) { border-color: var(--field-hover-border); }
.dsh-comfyui-desk .dsh-comfyui-question-option[aria-checked="true"] {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 12%, transparent);
}
`
