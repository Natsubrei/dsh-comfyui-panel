export const mediaStyles = `
.dsh-comfyui-media-tools select { min-width: 0; max-width: 100%; flex: 0 1 170px; }
.dsh-comfyui-media-upload { display: flex; align-items: center; gap: 10px; color: var(--ink2); font-size: var(--small); }
.dsh-comfyui-media-upload progress { width: 90px; height: 5px; accent-color: var(--accent); }
.dsh-comfyui-media-upload span { overflow-wrap: anywhere; }
.dsh-comfyui-library-list.dsh-comfyui-gallery[data-kind="inputs"],
.dsh-comfyui-run-images.dsh-comfyui-gallery {
  display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 188px), 1fr));
  gap: 14px; padding: 2px; align-content: start; align-items: start;
}
.dsh-comfyui-gallery[data-kind="inputs"] article.dsh-comfyui-media-card,
.dsh-comfyui-gallery li.dsh-comfyui-media-card {
  min-width: 0; display: grid; gap: 8px; padding: 8px; border-radius: var(--r-lg); box-sizing: border-box;
  border: 1px solid var(--card-stroke); background: var(--elev); box-shadow: var(--card-shadow);
  transition: box-shadow var(--ease), border-color var(--ease), transform var(--ease);
}
.dsh-comfyui-gallery[data-kind="inputs"] article.dsh-comfyui-media-card:only-child { grid-column: auto; max-width: none; }
.dsh-comfyui-page .dsh-comfyui-gallery .dsh-comfyui-media-card:hover { border-color: color-mix(in srgb, var(--ink) 18%, transparent); box-shadow: var(--card-shadow-hover); transform: translateY(-1px); }
.dsh-comfyui-page .dsh-comfyui-gallery .dsh-comfyui-media-card:is(:focus-within, [data-recent]) {
  border-color: var(--focus); box-shadow: var(--card-shadow-hover), 0 0 0 1px var(--focus);
}
.dsh-comfyui-media-card > .dsh-comfyui-button { width: calc(100% - 4px); margin: 0 2px; justify-content: center; }
.dsh-comfyui-media-tile { position: relative; min-width: 0; }
.dsh-comfyui-media-tile[data-size]:is(:hover, :focus-within)::after {
  content: attr(data-size); position: absolute; inset: 7px auto auto 7px; pointer-events: none;
  padding: 2px 6px; border-radius: 4px; font-size: var(--small); font-variant-numeric: tabular-nums;
  background: var(--surface); color: var(--ink);
}
.dsh-comfyui-media-tile .dsh-comfyui-media-link {
  display: grid; grid-template-columns: minmax(0, 1fr); gap: 7px; width: 100%; min-width: 0; padding: 0;
  color: var(--ink); font: inherit; font-size: var(--small); text-align: start; text-decoration: none;
  background: transparent; border: none; border-radius: var(--radius); cursor: pointer;
}
.dsh-comfyui-media-tile button.dsh-comfyui-media-link { cursor: zoom-in; }
.dsh-comfyui-gallery .dsh-comfyui-media-tile .dsh-comfyui-media-link :is(img, .dsh-comfyui-media-fallback) {
  display: grid; place-content: center; justify-items: center; gap: 8px; width: 100%; height: auto; aspect-ratio: 4 / 3;
  border-radius: max(3px, calc(var(--radius) - 3px)); object-fit: contain; background: var(--hover); color: var(--ink2);
}
.dsh-comfyui-gallery .dsh-comfyui-media-tile .dsh-comfyui-media-link img[hidden],
.dsh-comfyui-gallery .dsh-comfyui-media-tile .dsh-comfyui-media-link img:not([hidden]) + .dsh-comfyui-media-fallback { display: none; }
.dsh-comfyui-media-thumb {
  position: relative; display: grid; place-content: center; justify-items: center; width: 100%;
  aspect-ratio: 4 / 3; overflow: hidden; color: var(--ink2);
  border-radius: max(3px, calc(var(--radius) - 3px)); background: var(--hover);
}
.dsh-comfyui-media-thumb > video {
  position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain;
  background: var(--hover); pointer-events: none;
}
.dsh-comfyui-media-thumb > video[hidden] { display: none; }
.dsh-comfyui-media-thumb-icon { display: grid; place-items: center; color: var(--ink2); }
.dsh-comfyui-media-badge {
  position: absolute; inset: 6px auto auto 6px; display: inline-flex; align-items: center; gap: 4px;
  padding: 2px 6px; border-radius: 4px; font-size: var(--small); line-height: 16px;
  background: var(--surface); color: var(--ink); pointer-events: none;
}
.dsh-comfyui-media-badge svg { width: 12px; height: 12px; }
.dsh-comfyui-media-link strong, .dsh-comfyui-media-dialog header strong, .dsh-comfyui-model-row :is(strong, span) {
  min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-weight: 500;
}
.dsh-comfyui-media-link .dsh-comfyui-run-file > span:last-child { flex: none; color: var(--accent); }
.dsh-comfyui-media-link:hover .dsh-comfyui-run-file > span:last-child { text-decoration: underline; }
.dsh-comfyui-media-tile .dsh-comfyui-media-zoom {
  position: absolute; inset: 0 0 auto; width: 100%; height: auto; aspect-ratio: 4 / 3; display: grid;
  place-items: start end; padding: 7px; color: var(--ink); border: 0; background: transparent; cursor: zoom-in;
}
.dsh-comfyui-media-zoom svg { background: var(--surface); border-radius: 50%; padding: 6px; box-sizing: content-box; opacity: 0; }
.dsh-comfyui-media-zoom:is(:hover, :focus-visible) svg { opacity: 1; }
.dsh-comfyui-media-tile :focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.dsh-comfyui-run-images.dsh-comfyui-gallery:has(> li:only-child) { grid-template-columns: minmax(0, min(100%, 64vh)); }
.dsh-comfyui-media-details { color: var(--ink2); font-size: var(--small); }
.dsh-comfyui-media-details summary { cursor: pointer; }
.dsh-comfyui-media-dialog {
  box-sizing: border-box; margin: auto; padding: 0; width: min(96vw, 1600px); height: 92dvh; max-width: 96vw; max-height: 96dvh;
  border: 1px solid var(--line); border-radius: var(--radius); background: var(--surface); color: var(--ink);
  font-size: var(--small); overflow: hidden; overscroll-behavior: contain;
}
.dsh-comfyui-media-dialog[open] { display: grid; grid-template-rows: auto minmax(0, 1fr) auto; grid-template-columns: minmax(0, 1fr); }
.dsh-comfyui-media-dialog::backdrop { background: rgb(0 0 0 / 72%); }
.dsh-comfyui-media-dialog > :is(header, footer) { display: flex; gap: 8px 16px; align-items: center; padding: 10px 14px; color: var(--ink2); }
.dsh-comfyui-media-dialog header strong { margin-inline-end: auto; font-size: var(--body); color: var(--ink); }
.dsh-comfyui-media-dialog header span { flex: none; font-variant-numeric: tabular-nums; }
.dsh-comfyui-media-dialog header .dsh-comfyui-media-kind {
  padding: 2px 7px; border-radius: 999px; background: var(--hover); color: var(--ink2); font-size: var(--small);
}
.dsh-comfyui-media-dialog > footer { flex-wrap: wrap; overflow: auto; max-height: 16dvh; overflow-wrap: anywhere; user-select: text; }
.dsh-comfyui-media-dialog > footer > * { min-width: 0; }
.dsh-comfyui-media-stage { display: flex; min-width: 0; min-height: 0; overflow: auto; overscroll-behavior: contain; background: var(--base); }
.dsh-comfyui-media-stage > img { flex: none; width: 100%; height: 100%; max-width: none; max-height: none; object-fit: contain; margin: auto; }
.dsh-comfyui-media-stage[data-actual="true"] > img { width: auto; height: auto; }
.dsh-comfyui-media-video { align-items: center; justify-content: center; }
.dsh-comfyui-media-stage > video { max-width: 100%; max-height: 100%; margin: auto; background: var(--base); }
.dsh-comfyui-media-audio { align-items: center; justify-content: center; padding: 20px; }
.dsh-comfyui-audio-stage {
  display: grid; justify-items: center; gap: 10px; width: min(100%, 560px); min-width: 0; text-align: center;
  padding: 22px 18px; border: 1px solid var(--card-stroke); border-radius: var(--r-lg);
  background: var(--elev); box-shadow: var(--card-shadow); color: var(--ink);
}
.dsh-comfyui-audio-icon {
  display: grid; place-items: center; width: 52px; height: 52px; border-radius: 50%;
  color: var(--focus); background: color-mix(in srgb, var(--focus) 10%, transparent);
}
.dsh-comfyui-audio-stage strong { max-width: 100%; overflow-wrap: anywhere; font-weight: 500; }
.dsh-comfyui-audio-stage audio { width: 100%; max-width: 100%; }
.dsh-comfyui-media-failure {
  display: grid; justify-items: center; gap: 10px; place-self: center;
  padding: 20px; text-align: center; color: var(--error);
}
.dsh-comfyui-media-failure p { margin: 0; }
.dsh-comfyui-media-failure a { text-decoration: none; }
.dsh-comfyui-media-dialog > p { place-self: center; color: var(--error); }
.dsh-comfyui-models[data-kind="models"] article.dsh-comfyui-model-row {
  display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 12px;
  padding: 9px 10px; border-bottom: 1px solid var(--divider); color: var(--ink2); font-size: var(--small);
}
.dsh-comfyui-models .dsh-comfyui-model-row:is(:hover, :focus-within) { background: var(--hover); }
.dsh-comfyui-models[data-kind="models"] article.dsh-comfyui-model-row > svg {
  width: 15px; height: 15px; padding: 7px; border-radius: 8px;
  background: var(--module); color: var(--ink2); box-sizing: content-box;
}
.dsh-comfyui-models .dsh-comfyui-model-row:hover > svg { color: var(--focus); background: color-mix(in srgb, var(--focus) 8%, var(--elev)); }
.dsh-comfyui-models[data-kind="models"] article.dsh-comfyui-model-row > div { display: grid; min-width: 0; gap: 2px; user-select: text; }
.dsh-comfyui-model-row strong {
  font-family: inherit;
  font-size: 13px; letter-spacing: 0; color: var(--ink); font-weight: 500;
}
.dsh-comfyui-model-row span { color: var(--ink3); font-size: var(--small); }
.dsh-comfyui-model-count { margin: -8px 2px -8px; font-size: var(--small); color: var(--ink2); font-variant-numeric: tabular-nums; }
.dsh-comfyui-desk .dsh-comfyui-button.dsh-comfyui-icon-button {
  --btn-bg: transparent; --btn-bd: transparent; --btn-fg: var(--ink2);
  --btn-bg-hover: var(--hover); --btn-bg-active: var(--active); --btn-bd-hover: transparent;
  width: 30px; min-height: 30px; height: 30px; padding: 0; color: var(--ink2); box-shadow: none;
}
.dsh-comfyui-desk .dsh-comfyui-button.dsh-comfyui-icon-button:hover:not(:disabled) { color: var(--ink); }
/* The card trash is the one red control in the action row: red ink on a
   transparent frame, a red wash on hover, and pinned to the trailing edge. */
.dsh-comfyui-desk .dsh-comfyui-button.dsh-comfyui-icon-button.dsh-comfyui-media-delete {
  --btn-bg: transparent; --btn-fg: var(--error);
  --btn-bd: transparent; --btn-bd-hover: transparent;
  --btn-bg-hover: color-mix(in srgb, var(--error) 10%, transparent);
  --btn-bg-active: color-mix(in srgb, var(--error) 16%, transparent);
  flex: 0 0 32px; width: 32px; min-height: var(--control); height: auto;
  margin-inline-start: auto; color: var(--error); box-shadow: none;
}
.dsh-comfyui-desk .dsh-comfyui-button.dsh-comfyui-icon-button.dsh-comfyui-media-delete:hover:not(:disabled) {
  color: var(--error);
}
.dsh-comfyui-models .dsh-comfyui-model-copy { opacity: 0; transition: opacity var(--ease); }
.dsh-comfyui-model-row:is(:hover, :focus-within) .dsh-comfyui-model-copy,
.dsh-comfyui-model-copy:focus-visible { opacity: 1; }
@media (hover: none) {
  .dsh-comfyui-models .dsh-comfyui-model-copy { opacity: 1; }
}
@container (max-width: 450px) {
  .dsh-comfyui-library-list.dsh-comfyui-gallery[data-kind="inputs"], .dsh-comfyui-run-images.dsh-comfyui-gallery {
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 142px), 1fr)); gap: 6px;
  }
  .dsh-comfyui-models[data-kind="models"] article.dsh-comfyui-model-row { grid-template-columns: minmax(0, 1fr) auto; gap: 4px; padding-inline: 2px; }
  .dsh-comfyui-model-row > svg { display: none; }
}
`
