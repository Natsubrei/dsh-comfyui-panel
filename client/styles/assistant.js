export const assistantStyles = `
.dsh-comfyui-dock-head { margin: 0 14px; padding: 12px 0 11px; border-bottom-color: var(--divider); }
.dsh-comfyui-dock-head strong { font-size: 14px; font-weight: 600; letter-spacing: -.01em; }
.dsh-comfyui-dock-badge { flex: 0 0 auto; max-width: 52%; }
.dsh-comfyui-dock-head .dsh-comfyui-dock-new { color: var(--ink2); }
.dsh-comfyui-dock-log { overscroll-behavior: contain; padding: 14px 12px; }
.dsh-comfyui-dock-content { display: flex; flex: none; min-width: 0; flex-direction: column; gap: 14px; }
.dsh-comfyui-dock-empty { text-align: center; margin: 16px 8px; color: var(--ink3); font-size: var(--body); line-height: 1.65; }
.dsh-comfyui-dock-row[data-role=user] .dsh-comfyui-dock-msg {
  box-sizing: border-box; max-width: 90%; background: var(--dsw-specific-bubble, var(--active));
  border-radius: 14px 14px 4px 14px; padding: 8px 12px; line-height: 21px;
}
.dsh-comfyui-dock-row[data-role=assistant] .dsh-comfyui-dock-msg { width: 100%; color: var(--ink); }
.dsh-comfyui-dock-row[data-status=streaming] .dsh-comfyui-md > p:last-child::after {
  display: inline-block; content: ''; width: 2px; height: 1em; vertical-align: -.1em; margin-left: 3px; background: var(--primary);
}
.dsh-comfyui-dock-meta { margin-top: 5px; gap: 7px; font-size: var(--small); }
.dsh-comfyui-dock-row[data-role=tool] + .dsh-comfyui-dock-row[data-role=tool] { margin-top: -10px; }
.dsh-comfyui-dock-card {
  width: 100%; border: 1px solid var(--card-stroke); background: var(--elev);
  border-radius: var(--r-md); overflow-wrap: anywhere; box-shadow: 0 1px 2px rgb(0 0 0 / 2%);
}
.dsh-comfyui-dock-card-head { padding: 7px 9px; border-radius: calc(var(--r-md) - 1px); transition: background var(--ease); }
.dsh-comfyui-dock-card-head[aria-expanded=true] { border-bottom-left-radius: 0; border-bottom-right-radius: 0; }
.dsh-comfyui-dock-card-head:hover, .dsh-comfyui-dock-card-head[aria-expanded=true] { background: var(--hover); }
.dsh-comfyui-dock-card-head:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }
.dsh-comfyui-dock-card-name { font: inherit; white-space: normal; }
.dsh-comfyui-dock-card[data-status=error] .dsh-comfyui-dock-card-head, .dsh-comfyui-dock-error { color: var(--error); }
.dsh-comfyui-dock-card[data-status=running] .dsh-comfyui-dock-card-status { color: var(--accent); }
.dsh-comfyui-dock-card-body, .dsh-comfyui-dock-diff { background: color-mix(in srgb, var(--ink) 3.5%, var(--elev)); color: var(--ink2); font-size: var(--small); line-height: 1.6; padding: 8px 10px; }
.dsh-comfyui-dock-card-pre { max-height: min(32vh, 300px); white-space: pre-wrap; overflow-wrap: anywhere; }
.dsh-comfyui-dock-diff { border-radius: var(--radius); max-height: 148px; overflow: auto; }
.dsh-comfyui-dock-diff del { color: var(--ink3); }
.dsh-comfyui-dock-diff ins { color: var(--accent); text-decoration: none; }
.dsh-comfyui-dock-images { margin: 4px 0; gap: 10px; }
.dsh-comfyui-dock-images > figure { display: grid; gap: 4px; margin: 0; min-width: 0; }
.dsh-comfyui-dock-images > figure > button { background: var(--card); border: 0; border-radius: var(--radius); padding: 0; cursor: zoom-in; }
.dsh-comfyui-dock-images > figure > a { justify-self: end; font-size: var(--small); color: var(--ink2); text-decoration: none; }
.dsh-comfyui-dock-images > figure > a:hover { color: var(--accent); text-decoration: underline; }
.dsh-comfyui-dock-image, .dsh-comfyui-dock-msg .dsh-comfyui-md-image { margin: 0 auto; width: 100%; max-height: 55vh; object-fit: contain; cursor: zoom-in; }
.dsh-comfyui-dock .dsh-comfyui-md { font-size: var(--body); line-height: 1.68; overflow-wrap: anywhere; }
.dsh-comfyui-dock .dsh-comfyui-md-list { padding-inline-start: 1.4em; }
.dsh-comfyui-dock .dsh-comfyui-md-list li + li { margin-top: 4px; }
.dsh-comfyui-dock .dsh-comfyui-md-list li.dsh-comfyui-md-task { margin-inline-start: -1.4em; }
.dsh-comfyui-dock .dsh-comfyui-md-pre, .dsh-comfyui-dock .dsh-comfyui-md-table-wrap { max-width: 100%; max-height: 40vh; overflow: auto; box-sizing: border-box; }
.dsh-comfyui-dock .dsh-comfyui-md-pre { font-size: var(--small); line-height: 1.6; white-space: pre; tab-size: 2; }
.dsh-comfyui-dock .dsh-comfyui-md-inline-code { white-space: pre-wrap; overflow-wrap: anywhere; }
.dsh-comfyui-dock-chip {
  font-size: var(--small); padding: 2px 8px;
  border-color: var(--field-border); background: var(--field-background);
}
.dsh-comfyui-dock-chip:hover { border-color: var(--field-hover-border); }
.dsh-comfyui-dock-mode { border-color: var(--field-border); background: var(--field-background); }
.dsh-comfyui-dock-mode[data-mode="steer"] { border-color: var(--focus); color: var(--accent); }
.dsh-comfyui-dock-form { padding: 6px 6px 6px 12px; border-radius: 12px; background: var(--field-background); }
.dsh-comfyui-desk .dsh-comfyui-dock-form:focus-within { border-color: var(--focus); box-shadow: var(--focus-halo); }
.dsh-comfyui-dock-input { font-size: var(--body); border: 0; }
.dsh-comfyui-desk .dsh-comfyui-dock-input:focus,
.dsh-comfyui-desk .dsh-comfyui-dock-input:focus-visible { outline: none; box-shadow: none; }
.dsh-comfyui-dock-file { display: flex; align-items: center; align-self: start; gap: 6px; margin: 0 12px 6px; padding: 4px 8px; border-radius: var(--radius); max-width: calc(100% - 40px); background: var(--active); font-size: var(--small); }
.dsh-comfyui-dock-file span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-comfyui-dock-file button { display: inline-flex; }
.dsh-comfyui-dock-error-text, .dsh-comfyui-dock-note { overflow-wrap: anywhere; max-height: 20vh; overflow: auto; }
.dsh-comfyui-send[data-stop] svg { fill: currentColor; }
`
