export const conversationStyles = `
.dsh-comfyui-dock-head {
  flex: 0 0 auto; display: flex; align-items: center; gap: 8px;
  margin: 0 14px; padding: 14px 0 12px;
  border-bottom: 1px solid var(--line);
}
.dsh-comfyui-dock-head strong {
  min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-size: 16px; line-height: 22px; font-weight: 650;
}
.dsh-comfyui-dock-new {
  flex: 0 0 auto; margin-left: auto;
  font-size: 13px;
}
.dsh-comfyui-dock-log {
  flex: 1 1 auto; min-height: 0; overflow: auto;
  display: flex; flex-direction: column; gap: 14px;
  padding: 16px;
}
.dsh-comfyui-dock-row { display: flex; flex-direction: column; align-items: flex-start; }
.dsh-comfyui-dock-row[data-role="user"] { align-items: flex-end; }
.dsh-comfyui-dock-title { display: flex; align-items: center; gap: 8px; min-width: 0; }
.dsh-comfyui-dock-badge {
  min-width: 0; padding: 1px 7px; border-radius: 999px;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  background: color-mix(in srgb, var(--primary) 14%, transparent);
  color: var(--primary);
  font-size: 11px; line-height: 16px; letter-spacing: .02em;
}
.dsh-comfyui-dock-msg {
  position: relative; min-width: 0; max-width: 100%;
  overflow-wrap: anywhere;
}
.dsh-comfyui-md-image, .dsh-comfyui-dock-image {
  display: block; max-width: 100%; height: auto;
  margin: 6px 0; border-radius: 8px;
}
.dsh-comfyui-dock-images { display: flex; flex-direction: column; gap: 6px; margin-top: 8px; }
.dsh-comfyui-md-file { overflow-wrap: anywhere; }
.dsh-comfyui-dock-row[data-role="user"] .dsh-comfyui-dock-msg {
  max-width: 88%; padding: 9px 13px; border-radius: 14px;
  background: var(--dsw-specific-bubble, var(--active)); color: var(--ink);
}
.dsh-comfyui-dock-row[data-role="tool"] { padding-left: 2px; }
.dsh-comfyui-dock-tool {
  display: inline-flex; align-items: center; gap: 6px;
  max-width: 100%; padding: 2px 9px 2px 7px;
  border: .5px solid var(--line); border-radius: 999px;
  background: color-mix(in srgb, var(--card) 70%, transparent);
  color: var(--ink3);
  font-family: var(--dsw-font-family-mono, ui-monospace, monospace);
  font-size: 11.5px; line-height: 17px;
}
.dsh-comfyui-dock-tool-mark { color: var(--ink3); opacity: .7; }
.dsh-comfyui-dock-tool-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-comfyui-dock-meta {
  /* A quiet line under the bubble, never inside it: the bubble is the
     message, and the time it was sent is beside that. */
  display: flex; align-items: center; gap: 8px; margin-top: 3px;
  color: var(--ink3); font-size: 11px; line-height: 16px;
}
.dsh-comfyui-dock-action {
  padding: 0; border: 0; border-radius: 6px;
  background: transparent; color: inherit;
  cursor: pointer; font: inherit; font-size: 11px; line-height: 16px;
}
.dsh-comfyui-dock-action:hover { color: var(--ink); }
.dsh-comfyui-dock-card {
  max-width: 100%; min-width: 0;
  border: 1px solid var(--card-stroke); border-radius: var(--r-md);
  background: var(--elev);
  overflow: hidden;
}
.dsh-comfyui-dock-card-head {
  display: flex; align-items: center; gap: 7px; width: 100%;
  padding: 5px 10px 5px 8px;
  border: 0; background: transparent; cursor: pointer;
  color: var(--ink2); font: inherit; font-size: 12px; line-height: 18px;
  text-align: left;
}
.dsh-comfyui-dock-card-head:disabled { cursor: default; }
.dsh-comfyui-dock-card-mark { display: inline-flex; flex: 0 0 auto; color: var(--ink3); font-size: 10px; }
.dsh-comfyui-dock-card-name {
  flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-family: var(--dsw-font-family-mono, ui-monospace, monospace);
  font-size: 11.5px;
}
.dsh-comfyui-dock-card-status { flex: 0 0 auto; color: var(--ink3); font-size: 11px; }
.dsh-comfyui-dock-card[data-status="error"] .dsh-comfyui-dock-card-status { color: var(--dsw-alias-state-error-primary); }
.dsh-comfyui-dock-card-body { border-top: .5px solid var(--line); padding: 6px 10px 8px; }
.dsh-comfyui-dock-card-block + .dsh-comfyui-dock-card-block { margin-top: 6px; }
.dsh-comfyui-dock-card-label {
  display: block; margin-bottom: 2px;
  color: var(--ink3); font-size: 10.5px; line-height: 15px;
}
.dsh-comfyui-dock-card-pre {
  margin: 0; max-height: 180px; overflow: auto;
  font-family: var(--dsw-font-family-mono, ui-monospace, monospace);
  font-size: 11.5px; line-height: 17px;
  white-space: pre-wrap; word-break: break-word;
  color: var(--ink2);
}
.dsh-comfyui-dock-truncated {
  margin: 0 0 6px; padding: 4px 8px; border-radius: 8px;
  background: color-mix(in srgb, var(--ink) 5%, transparent);
  color: var(--ink3); font-size: 11px; line-height: 16px;
}
.dsh-comfyui-thinking {
  display: inline-flex; align-items: center; gap: 5px;
  color: var(--ink3); font-size: 12.5px; line-height: 20px;
}
.dsh-comfyui-thinking-dot {
  width: 5px; height: 5px; border-radius: 50%;
  background: currentColor; opacity: .35;
  animation: dsh-comfyui-pulse 1.1s ease-in-out infinite;
}
.dsh-comfyui-thinking-dot:nth-child(2) { animation-delay: .15s; }
.dsh-comfyui-thinking-dot:nth-child(3) { animation-delay: .3s; }
.dsh-comfyui-thinking-label { margin-left: 3px; }
@keyframes dsh-comfyui-pulse {
  0%, 100% { opacity: .25; transform: translateY(0); }
  50% { opacity: .9; transform: translateY(-1px); }
}
@media (prefers-reduced-motion: reduce) {
  .dsh-comfyui-thinking-dot { animation: none; opacity: .55; }
}
.dsh-comfyui-dock-jump {
  align-self: center; margin: -4px 0 8px;
  padding: 4px 12px; border: .5px solid var(--line); border-radius: 999px;
  background: var(--card); color: var(--ink2);
  box-shadow: var(--dsw-elevation-soft);
  cursor: pointer; font: inherit; font-size: 12px; line-height: 18px;
}
.dsh-comfyui-dock-jump:hover { color: var(--ink); }
.dsh-comfyui-dock-jump[hidden] { display: none; }
.dsh-comfyui-dock-error {
  flex: 0 0 auto; display: flex; align-items: center; gap: 8px;
  margin: 0; padding: 0 18px 8px;
  color: var(--dsw-alias-state-error-primary);
  font-size: 13px; line-height: 18px;
}
.dsh-comfyui-dock-error-text { flex: 1 1 auto; min-width: 0; }
.dsh-comfyui-dock-retry {
  flex: 0 0 auto; padding: 2px 9px; border: .5px solid currentColor; border-radius: 999px;
  background: transparent; color: inherit; cursor: pointer;
  font: inherit; font-size: 12px; line-height: 16px;
}
.dsh-comfyui-md { font-size: 13.5px; line-height: 22px; }
.dsh-comfyui-md > :first-child { margin-top: 0; }
.dsh-comfyui-md > :last-child { margin-bottom: 0; }
.dsh-comfyui-md-p { margin: 0 0 9px; }
.dsh-comfyui-md-heading {
  margin: 15px 0 7px; font-weight: 600; letter-spacing: -.01em; color: var(--ink);
}
.dsh-comfyui-md-heading[data-level="2"] { font-size: 15.5px; line-height: 22px; }
.dsh-comfyui-md-heading[data-level="3"] { font-size: 14px; line-height: 21px; margin-top: 12px; }
.dsh-comfyui-md-heading[data-level="4"] { font-size: 13.5px; line-height: 20px; margin: 10px 0 5px; color: var(--ink2); }
.dsh-comfyui-md-list { margin: 0 0 9px; padding-inline-start: 1.5em; }
.dsh-comfyui-md-list li { margin: 4px 0; padding-inline-start: 2px; }
.dsh-comfyui-md-list li::marker { color: var(--ink3); }
.dsh-comfyui-md-sublist { margin: 5px 0 2px; }
.dsh-comfyui-md-list li.dsh-comfyui-md-task {
  list-style: none; display: flex; align-items: flex-start; gap: 8px; margin-inline-start: -1.5em; padding-inline-start: 0;
}
.dsh-comfyui-md-task[data-checked="true"] .dsh-comfyui-md-task-body { color: var(--ink2); }
.dsh-comfyui-md-check {
  flex: 0 0 auto; width: 15px; height: 15px; margin-top: 3.5px;
  display: inline-grid; place-items: center;
  border: 1px solid color-mix(in srgb, var(--ink) 26%, transparent); border-radius: 4px;
  font-size: 10.5px; line-height: 1; color: transparent;
  box-sizing: border-box;
}
.dsh-comfyui-md-task[data-checked="true"] .dsh-comfyui-md-check {
  border-color: var(--accent); background: var(--accent); color: var(--on-primary);
}
.dsh-comfyui-md-quote {
  margin: 0 0 10px; padding: 7px 12px;
  border-inline-start: 3px solid color-mix(in srgb, var(--accent) 55%, transparent);
  border-radius: 0 8px 8px 0;
  background: color-mix(in srgb, var(--ink) 3.5%, transparent);
  color: var(--ink2);
}
.dsh-comfyui-md-quote-p { margin: 0 0 6px; }
.dsh-comfyui-md-quote-p:last-child { margin-bottom: 0; }
.dsh-comfyui-md-rule { margin: 14px 0; border: 0; border-top: 1px solid var(--divider); }
.dsh-comfyui-md-inline-code {
  padding: 1px 5px; border-radius: 5px;
  border: 1px solid color-mix(in srgb, var(--ink) 8%, transparent);
  background: color-mix(in srgb, var(--ink) 6%, transparent);
  font-family: var(--dsw-font-family-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: .88em; color: var(--ink);
}
.dsh-comfyui-md-code {
  margin: 4px 0 11px; border: 1px solid var(--divider); border-radius: 10px;
  background: color-mix(in srgb, var(--ink) 3.5%, var(--elev));
  overflow: hidden;
}
.dsh-comfyui-md-code-head {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 4px 7px 4px 12px;
  border-bottom: 1px solid var(--divider);
  background: color-mix(in srgb, var(--ink) 3%, transparent);
  color: var(--ink3);
  font-size: 11px; line-height: 18px;
}
.dsh-comfyui-md-lang { font-family: var(--dsw-font-family-mono, ui-monospace, monospace); letter-spacing: .02em; }
.dsh-comfyui-md-copy {
  padding: 2px 8px; border: 0; border-radius: 6px;
  background: transparent; color: var(--ink3); cursor: pointer;
  font: inherit; font-size: 11px; line-height: 16px;
}
.dsh-comfyui-md-copy:hover { color: var(--ink); background: var(--hover); }
.dsh-comfyui-md-pre {
  margin: 0; padding: 10px 12px; overflow: auto;
  font-family: var(--dsw-font-family-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 12px; line-height: 19px;
  tab-size: 2; color: var(--ink);
}
.dsh-comfyui-md-pre code { font: inherit; }
.dsh-comfyui-md-table-wrap {
  margin: 4px 0 11px; overflow-x: auto;
  border: 1px solid var(--divider); border-radius: 10px;
}
.dsh-comfyui-md-table { width: 100%; border-collapse: collapse; font-size: 12.5px; line-height: 19px; }
.dsh-comfyui-md-table th,
.dsh-comfyui-md-table td { padding: 6px 11px; border-bottom: 1px solid var(--divider); text-align: start; }
.dsh-comfyui-md-table th {
  font-weight: 600; color: var(--ink); background: color-mix(in srgb, var(--ink) 4%, transparent); white-space: nowrap;
}
.dsh-comfyui-md-table tbody tr:last-child td { border-bottom: 0; }
.dsh-comfyui-md a { color: var(--link); text-decoration: underline; text-underline-offset: 3px; text-decoration-color: color-mix(in srgb, var(--link) 38%, transparent); overflow-wrap: anywhere; }
.dsh-comfyui-md a:hover { text-decoration-color: var(--link); }
.dsh-comfyui-md-plain .dsh-comfyui-md-line { white-space: pre-wrap; min-height: 1lh; }
.dsh-comfyui-dock-row[data-role="user"] .dsh-comfyui-md-p { white-space: pre-wrap; }
.dsh-comfyui-dock-menu {
  position: absolute; left: 0; right: 0; bottom: calc(100% + 38px);
  /* Tall enough for the two sections the native menu shows; the log
     above it is what the space comes from. */
  z-index: 6; max-height: min(58vh, 440px); overflow: auto;
  padding: 6px; border: .5px solid var(--line); border-radius: 14px;
  background: var(--card); box-shadow: var(--dsw-elevation-soft);
}
.dsh-comfyui-dock-menu-head {
  margin: 0; padding: 4px 10px 2px;
  color: var(--ink3); font-size: 11px; line-height: 16px;
}
.dsh-comfyui-dock-menu-item {
  display: flex; align-items: center; gap: 8px; width: 100%;
  padding: 6px 10px; border: 0; border-radius: 9px;
  background: transparent; color: var(--ink);
  cursor: pointer; font: inherit; font-size: 13px; line-height: 19px;
  text-align: left;
}
.dsh-comfyui-dock-menu-item:hover { background: var(--hover); }
.dsh-comfyui-dock-menu-item[data-active="true"] { color: var(--primary); font-weight: 600; }
.dsh-comfyui-dock-menu-item[data-active="true"]::after { content: "·"; margin-left: auto; }
.dsh-comfyui-dock-menu-item[data-selected="true"] { background: var(--hover); }
.dsh-comfyui-dock-menu-choice { display: flex; flex-direction: column; align-items: flex-start; gap: 1px; min-width: 0; }
/* A row is the command's own face, the way the native composer shows it:
   a glyph, a name, and what it does. */
.dsh-comfyui-dock-menu-icon { flex: 0 0 auto; display: grid; place-items: center; width: 16px; height: 16px; color: var(--ink3); }
.dsh-comfyui-dock-menu-item:hover .dsh-comfyui-dock-menu-icon { color: var(--ink2); }
.dsh-comfyui-dock-menu-label { font-size: 13px; line-height: 19px; }
.dsh-comfyui-dock-menu-item[data-more="true"]::after { content: "…"; margin-left: auto; color: var(--ink3); }
.dsh-comfyui-dock-menu-detail { color: var(--ink3); font-size: 11px; font-weight: 400; line-height: 15px; }
.dsh-comfyui-dock-menu > .dsh-comfyui-dock-menu-detail { margin: 0; padding: 2px 10px 8px; }
.dsh-comfyui-dock-menu-item:disabled { opacity: .5; cursor: default; }
.dsh-comfyui-dock-menu-empty { margin: 0; padding: 6px 10px; color: var(--ink3); font-size: 12px; }
.dsh-comfyui-dock-menu-error { margin: 0 0 4px; padding: 4px 10px; color: var(--dsw-alias-state-error-primary); font-size: 12px; }
.dsh-comfyui-dock-note {
  margin: 0 12px 6px; padding: 6px 10px; border-radius: 8px;
  background: color-mix(in srgb, var(--card) 80%, transparent);
  color: var(--ink2); font-size: 12px; line-height: 17px;
}
.dsh-comfyui-dock-note[data-tone="error"] { color: var(--dsw-alias-state-error-primary); }
.dsh-comfyui-dock-controls {
  flex: 0 0 auto; display: flex; align-items: center; gap: 6px;
  margin: 0 12px 7px; min-height: 24px;
}
.dsh-comfyui-dock-chip {
  flex: 0 1 auto; min-width: 0; max-width: 50%;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  padding: 2px 9px; border: 1px solid var(--line); border-radius: 8px;
  background: var(--dsw-alias-bg-base); color: var(--ink2);
  cursor: pointer; font: inherit; font-size: 11.5px; line-height: 18px;
}
.dsh-comfyui-dock-chip[data-kind="model"] { max-width: 72%; }
.dsh-comfyui-dock-queue-actions { display: inline-flex; align-items: center; gap: 6px; margin-left: 2px; }
.dsh-comfyui-dock-queue-action {
  padding: 0; border: 0; border-radius: 6px;
  background: transparent; color: var(--ink3);
  cursor: pointer; font: inherit; font-size: 11px; line-height: 16px;
}
.dsh-comfyui-dock-queue-action:hover:not(:disabled) { color: var(--ink); }
.dsh-comfyui-dock-queue-action:disabled { opacity: .45; cursor: default; }
.dsh-comfyui-dock-queue-action:focus-visible { outline: 2px solid var(--focus, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }
.dsh-comfyui-dock-mode {
  flex: 0 0 auto; height: 26px; max-width: 76px;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  padding: 0 9px; border: 1px solid var(--line); border-radius: 8px;
  background: var(--dsw-alias-bg-base); color: var(--ink2);
  cursor: pointer; font: inherit; font-size: 11.5px; line-height: 24px;
}
.dsh-comfyui-dock-mode[data-mode="steer"] { border-color: var(--dsw-alias-brand-primary); color: var(--primary); }
.dsh-comfyui-dock-mode:hover:not(:disabled) { color: var(--ink); background: var(--hover); }
.dsh-comfyui-dock-mode:focus-visible { outline: 2px solid var(--focus, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }
.dsh-comfyui-dock-mode:disabled { opacity: .45; cursor: default; }
.dsh-comfyui-effort-section {
  margin: 2px 4px 8px; padding: 8px 9px 9px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--ink) 4%, transparent);
}
.dsh-comfyui-effort-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.dsh-comfyui-effort-head .dsh-comfyui-dock-menu-head { padding: 0 0 6px; margin: 0; }
.dsh-comfyui-effort-current { padding-bottom: 6px; color: var(--accent); font-size: 11px; font-weight: 600; }
.dsh-comfyui-effort-segments {
  display: flex; flex-wrap: wrap; gap: 3px; padding: 2px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--ink) 5%, transparent);
}
.dsh-comfyui-effort-option {
  flex: 1 1 0; min-width: 0; padding: 4px 6px;
  border: 0; border-radius: 6px;
  background: transparent; color: var(--ink2);
  cursor: pointer; font: inherit; font-size: 11.5px; line-height: 17px;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.dsh-comfyui-effort-option:hover:not(:disabled) { color: var(--ink); background: color-mix(in srgb, var(--elev) 70%, transparent); }
.dsh-comfyui-effort-option[data-active="true"] {
  background: var(--elev); color: var(--ink); font-weight: 600;
  box-shadow: 0 1px 3px rgb(0 0 0 / 10%), 0 0 0 1px var(--card-stroke);
}
.dsh-comfyui-effort-option:focus-visible { outline: 2px solid var(--focus); outline-offset: -1px; }
.dsh-comfyui-effort-option:disabled { opacity: .55; cursor: default; }
.dsh-comfyui-dock-chip:hover { color: var(--ink); background: var(--hover); }
.dsh-comfyui-dock-chip:focus-visible { outline: 2px solid var(--focus, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }
.dsh-comfyui-dock-form {
  position: relative;
  /* Centred, not bottom-aligned: an empty field is one line tall, and
     flex-end left the round send button sitting below that line. */
  flex: 0 0 auto; display: flex; align-items: center; gap: 6px;
  margin: 0 12px 12px; padding: 6px 8px 6px 12px;
  border: 1px solid var(--line); border-radius: var(--r-lg);
  background: var(--dsw-alias-bg-base);
  transition: border-color .15s ease;
}
.dsh-comfyui-dock-form:focus-within { border-color: var(--dsw-alias-brand-primary); }
.dsh-comfyui-dock-input {
  flex: 1 1 auto; min-width: 0; box-sizing: border-box;
  height: 32px; max-height: 120px;
  resize: none; padding: 5px 0; border: 0; border-radius: 0;
  background: transparent; overflow-y: auto;
  color: var(--ink);
  font: inherit; font-size: 14px; line-height: 22px;
}
.dsh-comfyui-dock-input:focus-visible { outline: none; }
.dsh-comfyui-send {
  width: 32px; height: 32px; flex: 0 0 auto;
  display: grid; place-items: center;
  border: 0; border-radius: 50%; padding: 0; cursor: pointer;
  background: var(--primary); color: var(--on-primary);
}
.dsh-comfyui-send:not(:disabled):hover { background: var(--primary-hover); }
.dsh-comfyui-send:disabled { background: var(--card); color: var(--ink3); cursor: default; }
.dsh-comfyui-send:focus-visible {
  outline: 2px solid var(--focus, var(--dsw-alias-state-business-primary)); outline-offset: 2px;
}
.dsh-comfyui-question {
  width: 100%; box-sizing: border-box;
  border: .5px solid var(--line); border-radius: 12px;
  background: color-mix(in srgb, var(--card) 88%, transparent);
  padding: 10px 10px 8px;
}
.dsh-comfyui-question-kicker {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  margin-bottom: 8px; color: var(--ink3); font-size: 11px; line-height: 16px;
}
.dsh-comfyui-question-kicker strong { color: var(--ink2); font-weight: 600; }
.dsh-comfyui-question-item + .dsh-comfyui-question-item {
  margin-top: 10px; padding-top: 10px; border-top: .5px solid var(--line);
}
.dsh-comfyui-question-header { margin: 0 0 2px; color: var(--ink3); font-size: 11px; }
.dsh-comfyui-question-text { margin: 0; color: var(--ink); font-size: 13.5px; line-height: 20px; }
.dsh-comfyui-question-hint { margin: 4px 0 0; color: var(--ink3); font-size: 11px; }
.dsh-comfyui-question-options { display: flex; flex-direction: column; gap: 6px; margin-top: 8px; }
.dsh-comfyui-question-option {
  display: flex; flex-direction: column; align-items: flex-start; gap: 2px;
  width: 100%; text-align: left; cursor: pointer;
  padding: 7px 8px; border-radius: 8px;
  color: var(--ink); font: inherit;
}
.dsh-comfyui-question-option[aria-checked="true"] {
  border-color: var(--dsw-alias-brand-primary);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, transparent);
}
.dsh-comfyui-question-option:disabled { cursor: default; }
.dsh-comfyui-question-option:focus-visible { outline: 1px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.dsh-comfyui-question-option-label { font-size: 13px; line-height: 18px; }
.dsh-comfyui-question-option-detail { color: var(--ink3); font-size: 11.5px; line-height: 16px; }
.dsh-comfyui-question-badge { margin-left: 6px; color: var(--dsw-alias-brand-primary); font-size: 10.5px; font-weight: 600; }
.dsh-comfyui-question-custom {
  width: 100%; box-sizing: border-box; margin-top: 8px;
  min-height: 36px; max-height: 96px; resize: vertical;
  padding: 6px 8px; border-radius: 8px;
  color: var(--ink); font: inherit; font-size: 13px;
}
.dsh-comfyui-question-actions { display: flex; flex-wrap: wrap; gap: 6px; justify-content: flex-end; margin-top: 8px; }
.dsh-comfyui-question-skip, .dsh-comfyui-question-submit {
  border-radius: 8px; padding: 4px 10px; font: inherit; font-size: 12px; cursor: pointer;
}
.dsh-comfyui-question-skip:disabled, .dsh-comfyui-question-submit:disabled { opacity: .5; cursor: default; }
.dsh-comfyui-question-fault { margin: 8px 0 0; color: var(--dsw-alias-state-error-primary); font-size: 12px; }
.dsh-comfyui-question-note { margin: 6px 0 0; color: var(--ink3); font-size: 12px; }

.dsh-comfyui-assistant-toggle[data-approval="pending"] { position: relative; }
.dsh-comfyui-assistant-toggle[data-approval="pending"]::after {
  content: ''; position: absolute; top: 3px; inset-inline-end: 3px;
  width: 7px; height: 7px; border-radius: 50%; background: var(--warn); box-shadow: 0 0 0 2px var(--base);
}
.dsh-comfyui-approval {
  width: 100%; box-sizing: border-box;
  margin-top: 6px;
  border: 1px solid color-mix(in srgb, var(--warn) 35%, var(--line));
  border-radius: var(--r-lg);
  background: color-mix(in srgb, var(--warn) 7%, var(--surface));
  padding: 12px; min-width: 0; overflow-wrap: anywhere;
  transition: opacity var(--ease);
}
.dsh-comfyui-approval[data-state="sent"] {
  opacity: .68;
  border-color: var(--line);
  background: color-mix(in srgb, var(--card) 85%, transparent);
}
.dsh-comfyui-approval[data-state="error"] {
  border-color: var(--dsw-alias-state-error-primary);
}
.dsh-comfyui-approval-head {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px;
  margin-bottom: 6px; font-size: var(--small); line-height: 18px; color: var(--ink2);
}
.dsh-comfyui-approval-head strong {
  color: color-mix(in srgb, var(--warn) 45%, var(--ink));
  font-weight: 600;
}
.dsh-comfyui-approval[data-state="sent"] .dsh-comfyui-approval-head strong {
  color: var(--ink2);
}
.dsh-comfyui-approval-tool {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px; padding: 1px 5px; border-radius: 4px;
  background: color-mix(in srgb, var(--line) 45%, transparent);
  color: var(--ink2);
  max-width: 100%; box-sizing: border-box; overflow-wrap: anywhere;
}
.dsh-comfyui-approval-title {
  margin: 0; color: var(--ink); font-size: 13px; line-height: 19px; font-weight: 500;
  overflow-wrap: anywhere;
}
.dsh-comfyui-approval-args {
  margin-top: 8px; font-size: var(--small); color: var(--ink2);
}
.dsh-comfyui-approval-args summary {
  cursor: pointer; user-select: none; color: var(--ink2);
}
.dsh-comfyui-approval-args pre {
  margin: 4px 0 0; padding: 6px 8px; border-radius: 6px;
  max-height: 160px; overflow: auto;
  background: var(--dsw-alias-bg-base); border: .5px solid var(--line);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: var(--small); line-height: 17px; white-space: pre-wrap; overflow-wrap: anywhere;
  color: var(--ink); user-select: text;
}
.dsh-comfyui-approval-actions {
  display: flex; flex-wrap: wrap; gap: 6px; justify-content: flex-end; margin-top: 8px;
}
.dsh-comfyui-approval-hint {
  margin: 8px 0 0; color: var(--ink2); font-size: var(--small); line-height: 17px;
}
.dsh-comfyui-approval-fault {
  margin: 6px 0 0; color: var(--dsw-alias-state-error-primary); font-size: 12px; line-height: 17px;
}
.dsh-comfyui-dock-interrupt {
  display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
  border: 1px solid color-mix(in srgb, var(--warn) 35%, var(--line));
}
.dsh-comfyui-dock-interrupt-actions {
  display: flex; align-items: center; gap: 6px; margin-left: auto;
}
`
