export const workflowStyles = `
  .dsh-comfyui-flow-tools, .dsh-comfyui-flow-actions {
    display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; flex: none;
  }
  .dsh-comfyui-flow-tools > .dsh-comfyui-library-row:first-child > :first-child { flex: 1 1 220px; min-width: 0; }
  .dsh-comfyui-flow-sort { gap: 8px; }
  .dsh-comfyui-flow-sort > [role=status] { flex: 1 1 120px; min-width: 0; font-variant-numeric: tabular-nums; }
  .dsh-comfyui-flow-sort select { min-width: 0; max-width: min(100%, 22em); text-overflow: ellipsis; }
  .dsh-comfyui-flow-note { flex-basis: 100%; }
  .dsh-comfyui-flow-list .dsh-comfyui-library-item {
    position: relative; border-radius: var(--r-lg); background: var(--elev);
  }
  .dsh-comfyui-flow-list .dsh-comfyui-library-item:is(:hover, :focus-within) {
    border-color: color-mix(in srgb, var(--ink) 18%, transparent); background: var(--elev);
  }
  /* One keyboard target per preview. Keep the source link above its hit area. */
  .dsh-comfyui-flow-list article .dsh-comfyui-button { position: static; }
  .dsh-comfyui-flow-list article .dsh-comfyui-button::after {
    content: ''; position: absolute; inset: 0; border-radius: inherit; cursor: pointer;
  }
  .dsh-comfyui-flow-list article .dsh-comfyui-button:disabled::after { cursor: progress; }
  .dsh-comfyui-flow-list article a { position: relative; z-index: 1; min-height: 30px; }
  .dsh-comfyui-flow-list[data-kind=local] { gap: 10px; }
  .dsh-comfyui-flow-list[data-kind=local] article { padding: 13px 14px; }
  .dsh-comfyui-flow-list[data-kind=local] .dsh-comfyui-art,
  .dsh-comfyui-flow-list[data-kind=search] .dsh-comfyui-art {
    color: var(--focus); background: color-mix(in srgb, var(--focus) 8%, var(--elev)); border-radius: 10px;
  }
  .dsh-comfyui-flow-list[data-kind=local] strong, .dsh-comfyui-flow-list[data-kind=local] .dsh-comfyui-sheet-hint,
  .dsh-comfyui-flow-meta { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .dsh-comfyui-library-list.dsh-comfyui-flow-list[data-kind=search] { align-items: start; grid-auto-rows: max-content; }
  .dsh-comfyui-library-list.dsh-comfyui-flow-list[data-kind=search] article {
    display: flex; flex-direction: column; align-items: stretch; height: auto; gap: 0; padding: 0;
    overflow: hidden; background: var(--elev); border-radius: var(--r-lg);
  }
  .dsh-comfyui-library-list.dsh-comfyui-flow-list[data-kind=search] .dsh-comfyui-art {
    flex: none; width: 100%; height: auto; aspect-ratio: 4 / 3; border-radius: 0;
    background: var(--module); color: var(--ink3);
    background-image: radial-gradient(color-mix(in srgb, currentColor 14%, transparent) 1px, transparent 1px);
    background-size: 14px 14px;
  }
  .dsh-comfyui-flow-list[data-kind=search] article > div {
    flex: none; width: 100%; min-height: min-content; box-sizing: border-box; padding: 13px 14px 14px; gap: 6px;
  }
  .dsh-comfyui-flow-list[data-kind=search] article .dsh-comfyui-library-row { margin-top: auto; }
  .dsh-comfyui-author-notes { position: relative; z-index: 1; color: var(--ink2); font-size: var(--small); line-height: 18px; }
  .dsh-comfyui-author-notes summary { cursor: pointer; }
  .dsh-comfyui-author-notes summary:hover { color: var(--ink); }
  .dsh-comfyui-author-notes p { max-height: 32vh; overflow: auto; white-space: pre-line; user-select: text; }
  .dsh-comfyui-flow-notes {
    position: relative; z-index: 1; display: flex; align-items: flex-start; gap: 6px;
    width: 100%; min-width: 0; padding: 4px 0; border: 0; border-radius: 4px;
    background: transparent; color: var(--ink2); font: inherit; font-size: var(--small);
    line-height: 18px; text-align: left; cursor: pointer;
  }
  .dsh-comfyui-flow-notes:hover { color: var(--ink); }
  .dsh-comfyui-flow-notes > span {
    display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
  }
  .dsh-comfyui-flow-notes svg { flex: none; margin-top: 2px; }
  .dsh-comfyui-flow-list[data-kind=search] article .dsh-comfyui-library-row { padding-top: 6px; gap: 6px; }
  .dsh-comfyui-notes-dialog {
    box-sizing: border-box; width: min(92vw, 560px); max-height: 84dvh; margin: auto; padding: 0;
    border: 1px solid var(--edge); border-radius: var(--r-lg); background: var(--surface); color: var(--ink);
    font: inherit; font-size: var(--body); line-height: var(--leading); overflow: hidden;
  }
  .dsh-comfyui-notes-dialog[open] { display: grid; grid-template-rows: auto minmax(0, 1fr); }
  .dsh-comfyui-notes-dialog::backdrop { background: rgb(0 0 0 / 52%); }
  .dsh-comfyui-notes-dialog > header {
    display: flex; align-items: center; gap: 12px; min-width: 0;
    padding: 12px 14px; border-bottom: 1px solid var(--line);
  }
  .dsh-comfyui-notes-heading { display: flex; flex: 1 1 auto; flex-direction: column; gap: 2px; min-width: 0; }
  .dsh-comfyui-notes-heading span { color: var(--ink2); font-size: var(--small); }
  .dsh-comfyui-notes-heading strong { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dsh-comfyui-notes-body {
    box-sizing: border-box; min-height: 0; overflow: auto; overscroll-behavior: contain;
    padding: 16px; white-space: pre-line; overflow-wrap: anywhere; user-select: text; line-height: 21px;
  }
  .dsh-comfyui-notes-body:focus-visible { outline: 2px solid var(--control-focus); outline-offset: -2px; }
  .dsh-comfyui-flow-list[data-kind=search] > button { justify-self: center; min-width: 140px; }
  .dsh-comfyui-flow-empty {
    grid-column: 1 / -1; display: grid; justify-items: center; text-align: center;
    gap: 10px; color: var(--ink2); padding: 36px 20px;
  }
  .dsh-comfyui-flow-empty svg { color: var(--ink3); }
  .dsh-comfyui-flow-source { color: var(--ink2); display: inline-flex; gap: 5px; align-items: center; }
  .dsh-comfyui-flow-review-card summary, .dsh-comfyui-flow-actions-card summary { cursor: pointer; font-weight: 500; }
  .dsh-comfyui-flow-review-card .dsh-comfyui-library-result { padding: 16px 18px; border-radius: var(--r-md); }
  .dsh-comfyui-flow-review-card .dsh-comfyui-library-result > div { margin-block-start: 8px; }
  .dsh-comfyui-flow-review-card .dsh-comfyui-card-fold, .dsh-comfyui-flow-actions-card > details {
    border-top: 1px solid var(--divider); padding-top: 14px;
  }
  .dsh-comfyui-flow-types { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
  .dsh-comfyui-flow-types span { padding: 3px 8px; color: var(--ink2); background: var(--hover); border-radius: 5px; font-size: var(--small); }
  .dsh-comfyui-flow-actions-card { gap: 12px; }
  .dsh-comfyui-flow-actions-card form.dsh-comfyui-library-row { border: 0; padding: 0; }
  .dsh-comfyui-flow-actions-card summary { color: var(--ink); }
  .dsh-comfyui-flow-actions-card details form { margin-block: 12px 6px; }
  .dsh-comfyui-flow-actions-card > div { justify-content: flex-end; margin-top: 0; gap: 10px; }
  .dsh-comfyui-flow-actions-card > div > span { flex: 1 1 200px; }
  .dsh-comfyui-flow-actions-card > div:last-child { justify-content: flex-start; }
  .dsh-comfyui-flow-actions-card > div:last-child .dsh-comfyui-button { margin-inline-start: auto; }
  @container (max-width: 620px) {
    .dsh-comfyui-flow-tools > .dsh-comfyui-library-row:first-child > :first-child { flex-basis: 100%; }
    .dsh-comfyui-flow-sort > [role=status], .dsh-comfyui-flow-actions-card > div > span { flex-basis: 100%; }
    .dsh-comfyui-flow-sort select { flex: 1 1 0; }
    .dsh-comfyui-flow-tools .dsh-comfyui-library-row:first-child > button { flex: 1 1 auto; justify-content: center; }
  }
  @container (max-width: 480px) {
    .dsh-comfyui-flow-actions-card form.dsh-comfyui-library-row > input { flex-basis: 100%; }
    .dsh-comfyui-flow-actions-card > div:last-child .dsh-comfyui-button { flex: 1 1 auto; }
    .dsh-comfyui-flow-list[data-kind=search] article > div { padding: 9px; }
    .dsh-comfyui-flow-list[data-kind=local] article { gap: 8px; padding: 9px; }
    .dsh-comfyui-flow-list[data-kind=local] .dsh-comfyui-art { width: 30px; height: 30px; }
  }
`
