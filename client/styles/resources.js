export const resourcesStyles = `
.dsh-comfyui-page {
  display: flex; flex-direction: column; gap: 18px; overflow: auto; overscroll-behavior: contain;
  padding: clamp(18px, 3.2cqw, 32px);
  background: var(--chrome, var(--surface)); color: var(--ink); font-size: var(--body); line-height: var(--leading);
  overflow-wrap: anywhere; container-type: inline-size;
}
.dsh-comfyui-page-head { display: flex; align-items: flex-end; justify-content: space-between; flex-wrap: wrap; gap: 12px; padding-bottom: 2px; }
.dsh-comfyui-page-head h2 { margin: 0; font-size: var(--title); font-weight: var(--semibold); line-height: 28px; letter-spacing: -.022em; }
.dsh-comfyui-page-head p { margin: 5px 0 0; color: var(--ink2); font-size: var(--small); line-height: 18px; max-width: 72ch; }
.dsh-comfyui-settings-sheet { align-items: center; }
.dsh-comfyui-settings-sheet > * { width: min(100%, 800px); margin-inline: 0; box-sizing: border-box; }
.dsh-comfyui-server-card {
  display: grid; gap: 14px; padding: 20px 22px; grid-template-columns: minmax(0, 1fr);
  border: 1px solid var(--card-stroke); border-radius: var(--r-lg);
  background: var(--elev); box-shadow: var(--card-shadow);
}
.dsh-comfyui-server-card strong { font-size: var(--section); font-weight: 600; letter-spacing: -.01em; }
.dsh-comfyui-server-card .dsh-comfyui-input { height: var(--control); font-size: var(--body); }
.dsh-comfyui-server-card .dsh-comfyui-library-row { gap: 8px; }
.dsh-comfyui-server-card .dsh-comfyui-callout {
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 10%, var(--surface));
  box-shadow: none;
}
.dsh-comfyui-server-card .dsh-comfyui-callout[data-saved="true"] {
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 9%, var(--surface));
}
.dsh-comfyui-server-card .dsh-comfyui-library-row > .dsh-comfyui-field { flex: 1 1 200px; min-width: 0; }
.dsh-comfyui-server-card .dsh-comfyui-path-row { align-items: end; }
.dsh-comfyui-server-origin { font-size: 14px; display: block; margin-bottom: 4px; user-select: text; }
.dsh-comfyui-server-mode { color: var(--ink2); margin-inline-start: auto; font-size: var(--small); }
.dsh-comfyui-server-card details { border-top: 1px solid var(--divider); padding-top: 14px; }
.dsh-comfyui-server-card summary { cursor: pointer; font-weight: 500; color: var(--ink2); }
.dsh-comfyui-server-card summary:hover { color: var(--ink); }
.dsh-comfyui-server-card details > :not(summary) { margin-top: 12px; }
.dsh-comfyui-server-card .dsh-comfyui-sheet-foot { gap: 10px; }
.dsh-comfyui-server-card .dsh-comfyui-sheet-foot .dsh-comfyui-check { margin-inline-end: auto; }
.dsh-comfyui-server-card .dsh-comfyui-sheet-foot .dsh-comfyui-button { margin-inline-start: 0; }
.dsh-comfyui-sheet-foot .dsh-comfyui-library-row { margin-inline-start: auto; justify-content: flex-end; }
.dsh-comfyui-sheet-saved { color: var(--dsw-alias-state-success-primary); font-size: 12px; line-height: 16px; }
.dsh-comfyui-sheet-body { display: flex; flex-direction: column; gap: 10px; }
.dsh-comfyui-library-row { display: flex; align-items: center; flex-wrap: wrap; gap: 9px; min-width: 0; }
form.dsh-comfyui-library-row { padding-block: 0 4px; }
.dsh-comfyui-library-row > :is(input, strong) { min-width: 100px; flex: 1 1 150px; }
.dsh-comfyui-library select, .dsh-comfyui-library input:not([type="checkbox"]):not([type="file"]) {
  height: var(--control); padding: 0 10px; border: 1px solid var(--field-border); border-radius: var(--radius); font: inherit;
  color: var(--ink); background: var(--field-background); max-width: 100%; box-sizing: border-box;
}
.dsh-comfyui-filter { position: relative; flex: 1 1 180px; min-width: 0; }
.dsh-comfyui-filter input { width: 100%; padding-inline-end: 36px; }
.dsh-comfyui-filter input::-webkit-search-cancel-button { display: none; }
.dsh-comfyui-filter button {
  position: absolute; inset-inline-end: 4px; top: 4px; display: grid; place-items: center;
  width: 28px; height: 28px; border-radius: 7px; border: 0; background: transparent; color: var(--ink2); cursor: pointer;
}
.dsh-comfyui-filter button:hover { background: var(--hover); color: var(--ink); }
.dsh-comfyui-library input[aria-invalid="true"] { border-color: var(--dsw-alias-state-error-primary); }
.dsh-comfyui-library-row > .dsh-comfyui-sheet-message { flex-basis: 100%; }
form.dsh-comfyui-callout { padding-block: 12px; border: none; }
.dsh-comfyui-page .dsh-comfyui-library-item[data-recent] { border-color: var(--dsw-alias-state-success-primary); }
.dsh-comfyui-callout { background: var(--elev); border: 1px solid var(--card-stroke); border-radius: var(--r-md); padding: 14px 16px; font-size: var(--body); line-height: 20px; box-shadow: var(--card-shadow); }
.dsh-comfyui-library-list {
  display: grid; align-content: start; grid-template-columns: minmax(0, 1fr); gap: 12px;
  overflow: auto; overscroll-behavior: contain; min-height: min(160px, 40%); padding: 1px;
}
.dsh-comfyui-library-list[data-kind="local"] { grid-template-columns: repeat(auto-fill, minmax(min(320px, 100%), 1fr)); gap: 10px; }
.dsh-comfyui-library-list:is([data-kind="search"], [data-kind="inputs"]) {
  grid-template-columns: repeat(auto-fill, minmax(min(218px, 100%), 1fr));
}
.dsh-comfyui-library-list > :is(p, button) { grid-column: 1 / -1; }
.dsh-comfyui-library-list:not([data-kind]) { min-height: 0; }
.dsh-comfyui-library-result details { margin-top: 8px; }
.dsh-comfyui-library-result summary { cursor: pointer; }
.dsh-comfyui-library-item {
  display: flex; align-items: center; gap: 12px; border: 1px solid var(--card-stroke); border-radius: var(--r-md);
  min-width: 0; padding: 13px 14px; font-size: var(--body); line-height: var(--leading);
  background: var(--elev); box-shadow: var(--card-shadow);
  transition: border-color var(--ease), box-shadow var(--ease), transform var(--ease), background-color var(--ease);
}
.dsh-comfyui-library-item:is(:hover, :focus-within) { border-color: color-mix(in srgb, var(--ink) 18%, transparent); box-shadow: var(--card-shadow-hover); }
.dsh-comfyui-library-item:hover { transform: translateY(-1px); }
.dsh-comfyui-library-item:focus-within { outline: 2px solid var(--focus); outline-offset: 1px; }
.dsh-comfyui-library-item > div { display: flex; flex: 1; min-width: 0; flex-direction: column; gap: 5px; }
.dsh-comfyui-library-item strong { font-weight: 600; user-select: text; letter-spacing: -.01em; }
.dsh-comfyui-art {
  flex: none; display: grid; place-items: center; width: 40px; height: 40px; border-radius: 10px;
  color: var(--focus); background: color-mix(in srgb, var(--focus) 8%, var(--elev));
}
.dsh-comfyui-library-item a { display: inline-flex; align-items: center; gap: 4px; color: var(--ink2); text-decoration: none; font-size: 12px; }
.dsh-comfyui-library-item a:hover { color: var(--link); text-decoration: none; }
.dsh-comfyui-library-list[data-kind="models"] { gap: 0; min-height: 0; overflow: hidden; }
.dsh-comfyui-library-list[data-kind="models"]:has(> article) {
  padding: 5px; border: 1px solid var(--card-stroke); border-radius: var(--r-lg);
  background: var(--elev); box-shadow: var(--card-shadow);
}
.dsh-comfyui-library-list[data-kind="models"] article { border-width: 0 0 1px; border-color: var(--divider); border-radius: 0; }
.dsh-comfyui-library-list[data-kind="models"] article:last-child,
.dsh-comfyui-library-list[data-kind="models"] article:last-of-type { border-bottom-color: transparent; }
.dsh-comfyui-library-list[data-kind="models"] > .dsh-comfyui-button { justify-self: stretch; margin: 4px 2px 2px; }
.dsh-comfyui-library-list[data-kind="models"] article > div { min-width: min(150px, 100%); }
.dsh-comfyui-library-list:is([data-kind="search"], [data-kind="inputs"]) article { flex-direction: column; align-items: stretch; padding: 12px; }
.dsh-comfyui-library-list[data-kind="inputs"] img { width: 100%; height: 182px; object-fit: contain; border-radius: var(--radius); background: var(--hover); }
.dsh-comfyui-library-list[data-kind="inputs"] article:only-child { grid-column: 1 / -1; max-width: 290px; }
.dsh-comfyui-library-list[data-kind="search"] .dsh-comfyui-art { position: relative; width: 100%; height: auto; aspect-ratio: 1.35; overflow: hidden; }
.dsh-comfyui-library-list[data-kind="search"] strong {
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
}
.dsh-comfyui-library-list[data-kind="search"] img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: center 32%; }
.dsh-comfyui-library-list[data-kind="search"] .dsh-comfyui-library-row { min-height: var(--control); margin-top: auto; padding-top: 10px; justify-content: space-between; }
.dsh-comfyui-library-result .dsh-comfyui-button { margin-top: 8px; }
.dsh-comfyui-library-result { padding: 20px; border-radius: 10px; background: var(--hover); }
.dsh-comfyui-library-result[data-status="clear"] { background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 12%, var(--surface)); }
.dsh-comfyui-library-result[data-status="missing"] { background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 12%, var(--surface)); }
.dsh-comfyui-library-result p { margin: 6px 0 0; }
.dsh-comfyui-reuse { width: 100%; margin-top: 8px; }
@container (min-width: 365px) and (max-width: 480px) {
  .dsh-comfyui-library-list:is([data-kind="search"], [data-kind="inputs"]) { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
  .dsh-comfyui-library-list[data-kind="search"] article { padding: 9px; font-size: 13px; line-height: 18px; }
  .dsh-comfyui-library-list[data-kind="search"] .dsh-comfyui-button { padding-inline: 8px; }
}
@container (max-width: 480px) {
  .dsh-comfyui-service-actions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); width: 100%; }
  .dsh-comfyui-service-actions .dsh-comfyui-button { justify-content: center; }
  .dsh-comfyui-library-row:has([data-save-canvas]) .dsh-comfyui-button { flex: 1 1 40%; }
  .dsh-comfyui-library-row [data-save-canvas] { min-width: 100%; }
  .dsh-comfyui-library-row #dsh-comfyui-save-name { flex-basis: 100%; }
  .dsh-comfyui-library-item { padding: 12px; gap: 8px; }
  .dsh-comfyui-library-list[data-kind="models"] article > div { min-width: calc(100% - 52px); }
  .dsh-comfyui-page-head h2 { font-size: 20px; line-height: 26px; }
  .dsh-comfyui-library-row > :is(input[type="search"], .dsh-comfyui-filter) { flex-basis: 100%; }
}
.dsh-comfyui-run-result {
  align-self: flex-start;
  padding: 3px 8px; border-radius: 6px;
  background: var(--hover); font-size: 12px; font-weight: 600;
}
.dsh-comfyui-run-result:is([data-status="success"], [data-status="completed"]) {
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 13%, var(--surface));
}
.dsh-comfyui-run-result[data-status="error"] { color: var(--dsw-alias-state-error-primary); }
.dsh-comfyui-run-id {
  font-size: 11px; color: var(--ink2);
  overflow-wrap: anywhere; user-select: all;
}
.dsh-comfyui-run-images {
  display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr));
  gap: 10px; margin: 0; padding: 0; list-style: none;
}
.dsh-comfyui-run-images li { min-width: 0; }
.dsh-comfyui-run-image {
  display: flex; flex-direction: column; gap: 6px; min-width: 0;
  padding: 8px;
  border: 1px solid var(--line); border-radius: var(--r-md);
  background: var(--dsw-alias-bg-base);
  color: var(--ink); text-decoration: none; font-size: 12px;
}
.dsh-comfyui-run-image:hover { border-color: var(--dsw-alias-brand-primary); }
.dsh-comfyui-run-image:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.dsh-comfyui-run-image img {
  width: 100%; height: 210px; object-fit: contain;
  border-radius: 6px; background: var(--card);
}
.dsh-comfyui-run-images li:only-child img { height: clamp(200px, 50vh, 540px); }
.dsh-comfyui-run-file {
  display: flex; align-items: baseline; justify-content: space-between;
  gap: 8px; min-width: 0;
}
.dsh-comfyui-run-file > span:first-child {
  min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.dsh-comfyui-run-image .dsh-comfyui-sheet-hint {
  flex: none; color: var(--ink); white-space: nowrap;
  text-decoration: underline; text-underline-offset: 2px;
}
.dsh-comfyui-run-list { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.dsh-comfyui-run-list select { flex: 0 1 auto; max-width: 100%; }
.dsh-comfyui-run-empty { display: grid; justify-items: start; gap: 12px; }
.dsh-comfyui-field { display: flex; flex-direction: column; gap: 6px; }
.dsh-comfyui-field > span { color: var(--ink); font-size: 12px; line-height: 16px; font-weight: 500; }
.dsh-comfyui-input {
  height: var(--control); min-width: 0; padding: 0 10px;
  border-radius: var(--radius); border: 1px solid var(--field-border);
  background: var(--field-background);
  color: var(--ink);
  font: inherit; font-size: var(--body);
}
.dsh-comfyui-check {
  display: flex; align-items: center; gap: 8px; cursor: pointer;
  color: var(--ink2);
}
.dsh-comfyui-check input { margin: 0; accent-color: var(--dsw-alias-brand-primary); }
.dsh-comfyui-sheet-foot {
  display: flex; align-items: center; flex-wrap: wrap; gap: 16px;
}
.dsh-comfyui-sheet-foot .dsh-comfyui-button { margin-inline-start: auto; }
.dsh-comfyui-sheet-message, .dsh-comfyui-sheet-hint { margin: 0; overflow-wrap: anywhere; }
.dsh-comfyui-sheet-hint { font-size: 12px; line-height: 17px; }
.dsh-comfyui-sheet-message { color: var(--dsw-alias-state-error-primary); white-space: pre-wrap; font-size: 13px; line-height: 20px; font-weight: 500; }
.dsh-comfyui-sheet-hint { color: var(--ink2); }
.dsh-comfyui-state-banner {
  display: flex; align-items: center; flex-wrap: wrap; gap: 8px 12px;
  padding: 10px 12px; border: 1px solid color-mix(in srgb, var(--error) 28%, var(--line));
  border-radius: var(--r-md); background: color-mix(in srgb, var(--error) 6%, var(--surface));
}
.dsh-comfyui-state-text {
  flex: 1 1 220px; min-width: 0; color: color-mix(in srgb, var(--error) 76%, var(--ink));
  font-size: var(--body); line-height: 20px; font-weight: 500; overflow-wrap: anywhere;
}
.dsh-comfyui-state-actions {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-inline-start: auto;
}
`
