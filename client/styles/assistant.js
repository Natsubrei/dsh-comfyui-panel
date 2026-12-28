export const assistantStyles = `
.dsh-comfyui-dock-head { margin: 0 14px; padding: 12px 0 11px; border-bottom-color: var(--divider); }
.dsh-comfyui-dock-head strong { font-size: 14px; font-weight: 600; letter-spacing: -.01em; }
.dsh-comfyui-dock-badge { flex: 0 0 auto; max-width: 52%; }
.dsh-comfyui-dock-head .dsh-comfyui-dock-new { color: var(--ink2); }
.dsh-comfyui-dock-log { overscroll-behavior: contain; padding: 14px 12px; }
.dsh-comfyui-dock-content { display: flex; flex: none; min-width: 0; flex-direction: column; gap: 14px; }
.dsh-comfyui-dock-empty {
  display: grid; gap: 8px; margin: 12px 2px; color: var(--ink2);
  font-size: var(--dsh-content-font-size-secondary, 13px); line-height: calc(20px + var(--dsh-content-font-delta-secondary, 0px));
}
.dsh-comfyui-dock-empty p { margin: 0 0 4px; }
.dsh-comfyui-suggestion {
  display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 10px;
  padding: 10px 12px; min-width: 0; border: 1px solid var(--card-stroke); border-radius: var(--r-md);
  background: var(--elev); font: inherit; color: var(--ink); text-align: start; cursor: pointer; overflow-wrap: anywhere;
}
.dsh-comfyui-suggestion svg { color: var(--ink2); }
.dsh-comfyui-suggestion:is(:hover, :focus-visible) { background: var(--hover); }
.dsh-comfyui-suggestion:is(:hover, :focus-visible) svg { color: var(--focus); }
.dsh-comfyui-dock-row[data-role=user] .dsh-comfyui-dock-msg {
  box-sizing: border-box; max-width: 90%; background: var(--dsw-specific-bubble, var(--active));
  border-radius: 14px 14px 4px 14px; padding: 8px 12px;
}
.dsh-comfyui-dock-row[data-role=assistant] .dsh-comfyui-dock-msg { width: 100%; color: var(--ink); }
.dsh-comfyui-dock-row[data-status=streaming] .dsh-comfyui-md > p:last-child::after {
  display: inline-block; content: ''; width: 2px; height: 1em; vertical-align: -.1em; margin-left: 3px; background: var(--primary);
}
.dsh-comfyui-dock-meta { margin-top: 5px; gap: 7px; font-size: var(--dsh-content-font-size-secondary, 13px); line-height: calc(18px + var(--dsh-content-font-delta-secondary, 0px)); }
.dsh-comfyui-dock-row:is([data-role=tool], [data-role=reasoning], [data-role=context]) + .dsh-comfyui-dock-row:is([data-role=tool], [data-role=reasoning], [data-role=context]) { margin-top: -14px; }
.dsh-comfyui-dock-tool { display: flex; flex-direction: column; align-self: stretch; min-width: 0; }
.dsh-comfyui-dock-tool-row {
  display: flex; align-items: center; width: 100%; min-width: 0;
  height: calc(24px + var(--dsh-content-font-delta, 0px)); margin: 0; padding: 0; border: 0; background: none;
  font: inherit; text-align: left; color: var(--ink3);
  transition: color 100ms ease; cursor: pointer;
}
.dsh-comfyui-dock-tool-row:hover { color: var(--ink2); }
.dsh-comfyui-desk .dsh-comfyui-dock-tool-row:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; border-radius: var(--radius); }
.dsh-comfyui-dock-tool-leading {
  flex: none; width: calc(16px + var(--dsh-content-font-delta, 0px)); height: calc(16px + var(--dsh-content-font-delta, 0px));
  margin-right: 6px;
  display: inline-flex; align-items: center; justify-content: center;
  color: inherit;
}
.dsh-comfyui-dock-tool-leading svg { width: calc(14px + var(--dsh-content-font-delta, 0px)); height: calc(14px + var(--dsh-content-font-delta, 0px)); }
.dsh-comfyui-dock-tool-title { flex: none; color: inherit; font-size: var(--dsh-content-font-size-secondary, 13px); font-weight: 400; line-height: calc(24px + var(--dsh-content-font-delta, 0px)); }
.dsh-comfyui-dock-tool-sep { flex: none; width: 2px; height: 2px; border-radius: 1px; margin: 0 8px; background: var(--dsw-alias-label-caption, var(--ink3)); }
.dsh-comfyui-dock-tool-summary {
  flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  color: inherit; font-size: var(--dsh-content-font-size-secondary, 13px); line-height: calc(24px + var(--dsh-content-font-delta, 0px));
}
.dsh-comfyui-dock-tool[data-status=error] .dsh-comfyui-dock-tool-summary { color: var(--error); }
.dsh-comfyui-dock-tool-meta { flex: none; margin-left: 8px; white-space: nowrap; font-size: var(--dsh-content-font-size-secondary, 13px); line-height: calc(24px + var(--dsh-content-font-delta, 0px)); font-variant-numeric: tabular-nums; }
.dsh-comfyui-dock-tool[data-status=running] .dsh-comfyui-dock-tool-meta { color: var(--accent); }
.dsh-comfyui-dock-io, .dsh-comfyui-dock-diff {
  margin: 4px 0 4px 4px; overflow-wrap: anywhere;
  border: 0.5px solid var(--dsw-alias-border-l1, var(--line)); border-radius: var(--r-lg);
  background: var(--dsw-alias-markdown-code-block, color-mix(in srgb, var(--ink) 4%, var(--elev)));
  color: var(--ink2); font-family: var(--ds-font-family-code, var(--dsw-font-family-mono, ui-monospace, monospace));
  font-size: var(--dsh-code-font-size, 11px); line-height: calc(19px + var(--dsh-code-font-delta, 0px));
}
.dsh-comfyui-dock-io { display: flex; flex-direction: column; min-width: 0; }
.dsh-comfyui-dock-io-section {
  display: grid; grid-template-columns: max-content 1fr; column-gap: 14px; align-items: baseline;
  padding: 12px 16px; max-height: 150px; overflow-y: auto;
}
.dsh-comfyui-dock-io-label { position: sticky; top: 0; align-self: start; color: var(--dsw-alias-label-caption, var(--ink3)); }
.dsh-comfyui-dock-io-text { min-width: 0; margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--ink2); font: inherit; }
.dsh-comfyui-dock-io-text[data-error] { color: var(--error); }
.dsh-comfyui-dock-think-body {
  min-width: 0; padding: 4px 0 4px calc(22px + var(--dsh-content-font-delta, 0px));
  color: var(--dsw-alias-label-tertiary, var(--ink3));
}
.dsh-comfyui-dock .dsh-comfyui-dock-think-body .dsh-comfyui-md {
  font-size: var(--dsh-content-font-size-secondary, 13px);
  line-height: calc(20px + var(--dsh-content-font-delta-secondary, 0px));
  color: inherit;
}
.dsh-comfyui-dock .dsh-comfyui-dock-think-body .dsh-comfyui-md-p,
.dsh-comfyui-dock .dsh-comfyui-dock-think-body .dsh-comfyui-md-list { margin: 4px 0; }
.dsh-comfyui-dock .dsh-comfyui-dock-think-body .dsh-comfyui-md-heading[data-level] {
  margin: 8px 0 4px; font-size: inherit; line-height: inherit; font-weight: 600; color: inherit;
}
.dsh-comfyui-dock-context-body {
  box-sizing: border-box; width: calc(100% - 22px - var(--dsh-content-font-delta, 0px));
  max-height: 141px; margin: 4px 0 0 calc(22px + var(--dsh-content-font-delta, 0px));
  overflow: auto; padding: 10px 16px 12px 12px; border: none;
  border-radius: var(--dsw-radius-md, var(--r-lg));
  background: var(--dsw-alias-markdown-code-block, color-mix(in srgb, var(--ink) 4%, var(--elev)));
  color: var(--dsw-alias-label-tertiary, var(--ink3));
  font: 400 11px/16px var(--ds-font-family-code, var(--dsw-font-family-mono, ui-monospace, monospace));
  white-space: pre-wrap; overflow-wrap: anywhere;
}
.dsh-comfyui-dock-older { display: flex; justify-content: center; }
.dsh-comfyui-dock-older-button {
  margin: 0; border: none; border-radius: var(--dsw-radius-sm, var(--r-lg)); padding: 4px 12px;
  font: inherit; font-size: 12px; color: var(--dsw-alias-label-secondary, var(--ink2));
  background: var(--dsw-alias-interactive-bg-hover-solid, color-mix(in srgb, var(--ink) 6%, transparent));
  cursor: pointer;
}
.dsh-comfyui-dock-older-button:disabled { cursor: default; opacity: .6; }
.dsh-comfyui-dock-diff { padding: 8px 16px; max-height: 148px; overflow: auto; }
.dsh-comfyui-dock-diff del { color: var(--ink3); }
.dsh-comfyui-dock-diff ins { color: var(--accent); text-decoration: none; }
.dsh-comfyui-review {
  flex: 0 1 auto; min-height: 32px; max-height: 38%; overflow: auto;
  margin: 0 12px 8px; padding: 0 10px; background: var(--elev); color: var(--ink2);
  border: 1px solid var(--card-stroke); border-radius: var(--r-md);
  font-size: var(--dsh-content-font-size-secondary, 13px); line-height: 1.5; overflow-wrap: anywhere;
}
.dsh-comfyui-review-toggle, .dsh-comfyui-review-node {
  background: none; padding: 0; border: 0; font: inherit; text-align: start; cursor: pointer;
}
.dsh-comfyui-review-toggle { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 32px; color: var(--ink); }
.dsh-comfyui-review-toggle span:first-of-type { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--ink2); }
.dsh-comfyui-review-list { margin: 0; padding: 0; list-style: none; max-height: 18vh; overflow: auto; overscroll-behavior: contain; }
.dsh-comfyui-review-list li { padding: 5px 0; border-top: 1px solid var(--divider); }
.dsh-comfyui-review-node { display: inline-flex; align-items: center; gap: 5px; min-height: 32px; padding: 4px 0; color: var(--focus); overflow-wrap: anywhere; }
.dsh-comfyui-review-locate { color: var(--ink3); font-size: 11px; white-space: nowrap; }
.dsh-comfyui-review-node:is(:hover, :focus-visible) { text-decoration: underline; }
.dsh-comfyui-review-values { white-space: pre-wrap; font-family: var(--dsw-font-family-mono, monospace); }
.dsh-comfyui-review-values ins { color: var(--ink); text-decoration: none; font-weight: 600; }
.dsh-comfyui-review [role=alert] { color: var(--error); }
.dsh-comfyui-review-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 7px 0; }
.dsh-comfyui-review-actions .dsh-comfyui-button { font-size: 12px; padding: 4px 10px; min-height: 32px; }
.dsh-comfyui-review-confirm { padding: 6px 0 2px; border-top: 1px solid var(--divider); }
.dsh-comfyui-review-confirm p { margin: 0; }
@media (prefers-reduced-motion: reduce) {
  .dsh-comfyui-dock-tool-row { transition: none; }
}
.dsh-comfyui-dock-images { margin: 4px 0; gap: 10px; }
.dsh-comfyui-dock-images > figure { display: grid; gap: 4px; margin: 0; min-width: 0; }
.dsh-comfyui-dock-images > figure > button { background: var(--card); border: 0; border-radius: var(--radius); padding: 0; cursor: zoom-in; }
.dsh-comfyui-dock-images > figure > a { justify-self: end; font-size: var(--small); color: var(--ink2); text-decoration: none; }
.dsh-comfyui-dock-images > figure > a:hover { color: var(--accent); text-decoration: underline; }
.dsh-comfyui-dock-image, .dsh-comfyui-dock-msg .dsh-comfyui-md-image { margin: 0 auto; width: 100%; max-height: 55vh; object-fit: contain; cursor: zoom-in; }
.dsh-comfyui-dock .dsh-comfyui-md { font-size: var(--dsh-content-font-size, 14px); line-height: calc(24px + var(--dsh-content-font-delta, 0px)); overflow-wrap: anywhere; }
.dsh-comfyui-dock .dsh-comfyui-md-heading[data-level="2"] {
  font-size: calc(19px + var(--dsh-content-font-delta, 0px)); line-height: calc(28px + var(--dsh-content-font-delta, 0px)); font-weight: 700;
}
.dsh-comfyui-dock .dsh-comfyui-md-heading[data-level="3"] {
  font-size: calc(18px + var(--dsh-content-font-delta, 0px)); line-height: calc(26px + var(--dsh-content-font-delta, 0px)); font-weight: 700;
}
.dsh-comfyui-dock .dsh-comfyui-md-heading[data-level="4"] {
  color: var(--ink); font-size: var(--dsh-content-font-size, 14px); line-height: calc(24px + var(--dsh-content-font-delta, 0px)); font-weight: 600;
}
.dsh-comfyui-dock .dsh-comfyui-md-inline-code {
  font-family: var(--ds-font-family-code, var(--dsw-font-family-mono, ui-monospace, monospace));
  font-size: calc(12px + var(--dsh-code-font-delta, 0px));
  white-space: pre-wrap; overflow-wrap: anywhere;
}
.dsh-comfyui-dock .dsh-comfyui-md-list { padding-inline-start: 1.4em; }
.dsh-comfyui-dock .dsh-comfyui-md-list li + li { margin-top: 4px; }
.dsh-comfyui-dock .dsh-comfyui-md-list li.dsh-comfyui-md-task { margin-inline-start: -1.4em; }
.dsh-comfyui-dock .dsh-comfyui-md-pre, .dsh-comfyui-dock .dsh-comfyui-md-table-wrap { max-width: 100%; max-height: 40vh; overflow: auto; box-sizing: border-box; }
.dsh-comfyui-dock .dsh-comfyui-md-pre {
  font-family: var(--ds-font-family-code, var(--dsw-font-family-mono, ui-monospace, monospace));
  font-size: var(--dsh-code-font-size, 11px); line-height: calc(19px + var(--dsh-code-font-delta, 0px)); white-space: pre; tab-size: 2;
}
.dsh-comfyui-dock .dsh-comfyui-md-table { font-size: var(--dsh-content-font-size-secondary, 13px); line-height: calc(22px + var(--dsh-content-font-delta-secondary, 0px)); }
.dsh-comfyui-dock .dsh-comfyui-md-code-head {
  font-family: var(--ds-font-family-code, var(--dsw-font-family-mono, ui-monospace, monospace));
  font-size: var(--dsh-code-font-size, 11px); line-height: calc(16px + var(--dsh-code-font-delta, 0px));
}
.dsh-comfyui-dock .dsh-comfyui-md-copy { font-size: var(--dsh-code-font-size, 11px); line-height: calc(16px + var(--dsh-code-font-delta, 0px)); }
.dsh-comfyui-dock-chip {
  font-size: var(--small); padding: 2px 8px;
  border-color: var(--field-border); background: var(--field-background);
}
.dsh-comfyui-dock-chip:hover { border-color: var(--field-hover-border); }
.dsh-comfyui-dock-form { padding: 6px 6px 6px 12px; border-radius: 12px; background: var(--field-background); }
.dsh-comfyui-desk .dsh-comfyui-dock-form:focus-within { border-color: var(--focus); box-shadow: var(--focus-halo); }
.dsh-comfyui-dock-input { border: 0; }
.dsh-comfyui-desk .dsh-comfyui-dock-input:focus,
.dsh-comfyui-desk .dsh-comfyui-dock-input:focus-visible { outline: none; box-shadow: none; }
.dsh-comfyui-dock-file { display: flex; align-items: center; align-self: start; gap: 6px; margin: 0 12px 6px; padding: 4px 8px; border-radius: var(--radius); max-width: calc(100% - 40px); background: var(--active); font-size: var(--small); }
.dsh-comfyui-dock-file span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-comfyui-dock-file button { display: inline-flex; }
.dsh-comfyui-dock-error-text, .dsh-comfyui-dock-note { overflow-wrap: anywhere; max-height: 20vh; overflow: auto; }
.dsh-comfyui-send[data-stop] svg { fill: currentColor; }
`
