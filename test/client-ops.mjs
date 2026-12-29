/**
 * Entry for the browser-half tests.
 *
 * The feature files under test/client/ run in this order and share one
 * client.js load; test/client/harness.mjs loads the bundle behind a stub module
 * loader and exposes the module to each file. The tests guard the editor
 * operations the Host's `comfyui_edit` tool forwards and the panel state around
 * them — connect/disconnect used to require `id` even though the tool schema
 * documented only add/remove/set_widget, so a caller passing `to.id` got
 * "Node undefined not found".
 */
await import('./client/harness.mjs')
await import('./client/dock-library.mjs')
await import('./client/editor-operations.mjs')
await import('./client/service-bar.mjs')
await import('./client/stage-overlay.mjs')
await import('./client/execution-events.mjs')
await import('./client/editor-adapter.mjs')
await import('./client/workflow-edits.mjs')
await import('./client/workflow-open.mjs')
await import('./client/workflow-tabs.mjs')
await import('./client/sync-loop.mjs')
await import('./client/run-events.mjs')
await import('./client/run-bar.mjs')
await import('./client/markdown.mjs')
await import('./client/dock-composer.mjs')
await import('./client/session-stream.mjs')
await import('./client/question-feed.mjs')
await import('./client/command-receipts.mjs')
await import('./client/edit-protection.mjs')
await import('./client/review-diff.mjs')
await import('./client/review-locate.mjs')
await import('./client/review.mjs')
await import('./client/sync-scheduling.mjs')
await import('./client/approvals.mjs')
await import('./client/node-defs.mjs')
await import('./client/blank-drafts.mjs')
await import('./client/graph-ops.mjs')
await import('./client/media.mjs')

console.log('client ops test passed')
