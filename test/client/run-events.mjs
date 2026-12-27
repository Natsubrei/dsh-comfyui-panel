/**
 * Run events and labels: preview payload reduction, progress summary, the run
 * state machine, and the bar's progress and cancel lines.
 */
import assert from 'node:assert/strict'
import { en, zh, text } from './harness.mjs'
import { readPreview, progressSummary, applyRunEvent, runLabel, cancelLabel } from '../../client/editor/events.js'

// A preview event arrives as binary in two shapes, and the panel has to reduce
// both to the same record without ever handing the Blob to the Host. The URL
// itself stays in the component: nothing here mocks a browser.
{
  const blob = new Blob(['png'], { type: 'image/png' })

  assert.deepEqual(readPreview(blob), { blob, nodeId: null, promptId: null }, 'b_preview carries the Blob itself')
  assert.deepEqual(
    readPreview({ blob, nodeId: 12, promptId: 'p1' }),
    { blob, nodeId: '12', promptId: 'p1' },
    'b_preview_with_metadata names the node and the prompt',
  )
  assert.deepEqual(
    readPreview({ blob, node_id: '9', prompt_id: 'p2' }),
    { blob, nodeId: '9', promptId: 'p2' },
    'the ComfyUI spelling with underscores is understood too',
  )
  for (const bad of [null, undefined, {}, { blob: 'not a blob' }, { blob: null }, 7, 'preview']) {
    assert.equal(readPreview(bad), null, `bad preview payload ${String(bad)} is ignored`)
  }

  // `progress_state` maps every node in the prompt; the bar has one line.
  assert.deepEqual(
    progressSummary({
      nodes: {
        12: { value: 14, max: 20, state: 'running' },
        13: { value: 20, max: 20, state: 'finished' },
      },
    }),
    { node: '12', value: 14, max: 20 },
    'the running node wins over a finished one',
  )
  assert.deepEqual(
    progressSummary({
      nodes: {
        12: { value: 1, max: 10, state: 'running' },
        9: { value: 2, max: 10, state: 'running' },
      },
    }),
    { node: '9', value: 2, max: 10 },
    'the lowest id breaks a tie, so the bar does not flicker between nodes',
  )
  assert.deepEqual(
    progressSummary({ nodes: { 4: { value: 10, max: 10, state: 'finished' } } }),
    { node: '4', value: 10, max: 10 },
    'without a running node a finished node still has a number to show',
  )
  assert.equal(progressSummary({ nodes: { 4: { value: 1, max: 0, state: 'running' } } }), null)
  assert.equal(progressSummary({}), null)
  assert.equal(progressSummary(null), null)

  for (const key of ['runNode', 'runSeconds', 'runCancel', 'runCancelling', 'runCancelFailed']) {
    assert.equal(typeof en[key], 'string', `${key} exists in en`)
    assert.equal(typeof zh[key], 'string', `${key} exists in zh`)
  }

  const now = 1_700_000_010_000
  const active = {
    status: 'running',
    node: '12',
    value: 14,
    max: 20,
    startedAt: now - 5_000,
    files: [],
    preview: null,
    cancel: 'none',
  }
  assert.equal(
    runLabel(active, text, now),
    `${en.runNode.replace('{{node}}', '12')} · 14/20 · ${en.runSeconds.replace('{{seconds}}', '5')}`,
    'the line carries the node, the step count and the elapsed seconds',
  )
  assert.equal(
    runLabel({ ...active, node: null, value: null, max: null }, text, now),
    en.runSeconds.replace('{{seconds}}', '5'),
    'a started run with no node progress still shows its clock',
  )
  assert.equal(runLabel({ ...active, status: 'error' }, text, now), en.runFailed)
  assert.equal(runLabel({ ...active, status: 'interrupted' }, text, now), en.runInterrupted)
  assert.equal(runLabel({ ...active, cancel: 'failed' }, text, now), en.runCancelFailed, 'a failed cancel replaces the line')
  assert.equal(runLabel({ ...active, status: 'success' }, text, now), '')
  assert.equal(runLabel(null, text), '')
  assert.equal(cancelLabel({ cancel: 'busy' }, text), en.runCancelling)
  assert.equal(cancelLabel({ cancel: 'none' }, text), en.runCancel)

  // The transition, not the component, decides what a finished run leaves
  // behind: no thumbnail state, no cancel phase, and an empty bar line.
  const started = applyRunEvent(null, { kind: 'execution_start', promptId: 'p1' }, 1_000)
  assert.equal(started.status, 'running')
  assert.equal(started.promptId, 'p1')
  assert.equal(started.startedAt, 1_000, 'execution_start records when the run began')

  const previewed = applyRunEvent(started, { kind: 'preview', preview: { blob, nodeId: '12', promptId: 'p1' } }, 2_000)
  assert.equal(previewed.preview.blob, blob)
  assert.equal(previewed.promptId, 'p1')

  const stepped = applyRunEvent(previewed, { kind: 'progress_state', promptId: 'p1', node: '12', value: 14, max: 20 }, 3_000)
  assert.equal(stepped.node, '12')
  assert.equal(stepped.value, 14)

  const withFiles = applyRunEvent(stepped, { kind: 'executed', promptId: 'p1', node: '12', files: ['a.png'] }, 3_500)
  assert.deepEqual(withFiles.files, ['a.png'], 'executed output names are kept for the tooltip')
  const moreFiles = applyRunEvent(withFiles, { kind: 'executed', promptId: 'p1', node: '12', files: ['a.png', 'b.png'] }, 3_600)
  assert.deepEqual(moreFiles.files, ['a.png', 'b.png'], 'repeated names are not duplicated')

  const done = applyRunEvent(moreFiles, { kind: 'execution_success', promptId: 'p1' }, 5_000)
  assert.equal(done.status, 'success')
  assert.equal(done.preview, null, 'a finished run leaves no preview behind')
  assert.equal(runLabel(done, text, 5_000), '')

  assert.equal(applyRunEvent(previewed, { kind: 'execution_error', promptId: 'p1' }, 5_000).preview, null)
  assert.equal(applyRunEvent(stepped, { kind: 'execution_error', node: '3:7' }).node, '3:7')
  assert.equal(applyRunEvent(stepped, { kind: 'execution_error', node: null }).node, '12')
  const foreignError = applyRunEvent(stepped, { kind: 'execution_error', promptId: 'p2' })
  assert.equal(foreignError.node, '12', 'an error from another prompt leaves the current run alone')
  assert.equal(foreignError.promptId, 'p1')
  assert.equal(foreignError.status, 'running')
  const interrupted = applyRunEvent(previewed, { kind: 'execution_interrupted', promptId: 'p1' }, 5_000)
  assert.equal(interrupted.preview, null)
  assert.equal(runLabel(interrupted, text, 5_000), en.runInterrupted)

  const busy = applyRunEvent(started, { kind: 'cancel', state: 'busy' }, 3_000)
  assert.equal(cancelLabel(busy, text), en.runCancelling)
  assert.equal(
    runLabel(busy, text, 3_000),
    en.runSeconds.replace('{{seconds}}', '2'),
    'the button says Cancelling…; the progress line keeps its numbers',
  )
  const failed = applyRunEvent(busy, { kind: 'cancel', state: 'failed' }, 4_000)
  assert.equal(failed.cancel, 'failed')
  assert.equal(runLabel(failed, text, 4_000), en.runCancelFailed)
  const cancelled = applyRunEvent(busy, { kind: 'execution_interrupted', promptId: 'p1' }, 5_000)
  assert.equal(cancelled.cancel, 'none')
  assert.equal(cancelled.preview, null)

  // The component arms a 10 s fallback after a successful request; its release
  // is the same Cancel transition with no state, which must leave the run and
  // its progress exactly as they were.
  const released = applyRunEvent(busy, { kind: 'cancel', state: 'none' }, 13_000)
  assert.equal(released.cancel, 'none')
  assert.equal(released.status, 'running')
  assert.equal(released.node, busy.node)
  assert.equal(released.value, busy.value)
  assert.equal(released.max, busy.max)
  assert.equal(runLabel(released, text, 13_000), runLabel(busy, text, 13_000), 'the progress line does not move')
  assert.equal(cancelLabel(released, text), en.runCancel, 'the button is usable again')
}

// Regression: receipts can arrive after later events. A finished prompt stays
// finished even when a late progress/executing event claims to be running, and
// no-id events never activate the bar from idle or reopen a settled run.
{
  const idle = applyRunEvent(null, { kind: 'execution_start', promptId: 'pA' }, 1_000)
  assert.equal(idle.status, 'running')
  const ended = applyRunEvent(idle, { kind: 'execution_success', promptId: 'pA' }, 2_000)
  assert.equal(ended.status, 'success')
  for (const event of [
    { kind: 'progress', promptId: 'pA', node: '9', value: 1, max: 4 },
    { kind: 'progress_state', promptId: 'pA', node: '9', value: 2, max: 4 },
    { kind: 'executing', promptId: 'pA', node: '10' },
    { kind: 'status', queueRemaining: 0 },
    { kind: 'execution_start', promptId: 'pA' },
  ]) {
    const next = applyRunEvent(ended, event, 3_000)
    assert.equal(next.status, 'success', `a late ${event.kind} does not revert success to running`)
    assert.equal(next.node, ended.node)
    assert.equal(next.value, ended.value)
  }
  for (const terminal of ['execution_error', 'execution_interrupted']) {
    const done = applyRunEvent(idle, { kind: terminal, promptId: 'pA' }, 2_000)
    const next = applyRunEvent(done, { kind: 'progress', promptId: 'pA', node: '9', value: 1, max: 4 }, 3_000)
    assert.equal(next.status, done.status, `a late progress does not revert ${terminal}`)
  }

  for (const event of [
    { kind: 'executing', promptId: null, node: '9' },
    { kind: 'progress', promptId: null, node: '9', value: 1, max: 4 },
    { kind: 'progress_state', promptId: null, node: '9', value: 1, max: 4 },
    { kind: 'execution_start', promptId: null },
    { kind: 'status', queueRemaining: 1 },
  ]) {
    assert.equal(applyRunEvent(null, event, 1_000), null, `no-id ${event.kind} cannot activate an idle bar`)
    const reopened = applyRunEvent(ended, event, 3_000)
    assert.equal(reopened.status, 'success', `no-id ${event.kind} cannot reopen a finished run`)
  }

  // The shared socket's `executing` carries only a node id, but while the
  // confirmed run is already running it may still advance that run's node.
  const advanced = applyRunEvent(idle, { kind: 'executing', promptId: null, node: '7' }, 2_000)
  assert.equal(advanced.status, 'running')
  assert.equal(advanced.node, '7')
  assert.equal(advanced.promptId, 'pA', 'a no-id event never changes the prompt id')
}

// Regression: after prompt B starts, a late event from prompt A must not
// overwrite B's node, progress, prompt id, or terminal state.
{
  const startedA = applyRunEvent(null, { kind: 'execution_start', promptId: 'pA' }, 1_000)
  const startedB = applyRunEvent(startedA, { kind: 'execution_start', promptId: 'pB' }, 2_000)
  assert.equal(startedB.promptId, 'pB')
  assert.equal(startedB.status, 'running')

  for (const event of [
    { kind: 'progress', promptId: 'pA', node: '9', value: 1, max: 4 },
    { kind: 'progress_state', promptId: 'pA', node: '9', value: 2, max: 4 },
    { kind: 'executing', promptId: 'pA', node: '10' },
    { kind: 'executed', promptId: 'pA', node: '10', files: ['a.png'] },
    { kind: 'execution_success', promptId: 'pA' },
    { kind: 'execution_error', promptId: 'pA' },
    { kind: 'execution_interrupted', promptId: 'pA' },
  ]) {
    const next = applyRunEvent(startedB, event, 3_000)
    assert.equal(next.promptId, 'pB', `a late ${event.kind} from prompt A leaves B in place`)
    assert.equal(next.status, 'running', `a late ${event.kind} from prompt A does not settle B`)
    assert.equal(next.node, startedB.node)
    assert.equal(next.value, startedB.value)
  }

  const startedC = applyRunEvent(startedB, { kind: 'execution_start', promptId: 'pC' }, 4_000)
  assert.equal(startedC.promptId, 'pC', 'a new execution_start may start the next run')
  assert.equal(startedC.status, 'running')
}
