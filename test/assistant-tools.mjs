import assert from 'node:assert/strict'
import { describeTool, prettyDetail, toolDetail } from '../client/assistant/tools.js'

const t = key => key === 'editedNodes' ? 'nodes {{n}}' : key
const summary = (name, result) => describeTool({ name, status: 'done', result: toolDetail(result) }, t)
const edit = value => summary('comfyui_edit', value)
const run = value => summary('comfyui_run', value)
assert.equal(edit({ applied: 3, result: { operations: [{ id: 2 }, { id: 2 }, { id: 3 }] } }).label, 'nodes 2')
assert.equal(edit({ applied: 1, nodes: 70 }).label, 'appliedChanges')
assert.equal(edit({ ok: false, state: 'rolled_back' }).label, 'editRestored')
assert.equal(edit({ ok: false, state: 'rollback_failed' }).label, 'editRestoreFailed')
assert.equal(edit({ ok: false, state: 'partial' }).status, 'error')
assert.equal(run({ queued: true }).label, 'imageQueued')
assert.equal(run({ images: ['output.png'] }).label, 'imageComplete')
assert.equal(run({ status: 'submission_unknown' }).label, 'unknownOutcome')
assert.equal(run({ history: { status: { status_str: 'error' } }, images: ['partial.png'] }).status, 'error')
assert.equal(run({ timedOut: true }).label, 'runWaitExpired')
assert.equal(run({ cancelled: true }).label, 'runStopped')
const override = { nodeId: '4', field: 'seed', from: 0, to: 42 }
assert.deepEqual(run({ overrides: [override, { nodeId: '4', field: 'seed', to: 42 }] }).changes, [override])
assert.equal(prettyDetail('plain error'), 'plain error')
assert.equal(prettyDetail('{"ok":true}'), '{\n  "ok": true\n}')
assert.ok(toolDetail('a'.repeat(100000)).endsWith('…'))
