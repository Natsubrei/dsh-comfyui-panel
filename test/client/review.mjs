import assert from 'node:assert/strict'
import { makeGraph, makeNode } from './graph-fixtures.mjs'
import { applyEdits, liveGraphSignature } from '../../client/editor/transaction.js'
import { createEditReview } from '../../client/editor/review.js'
import { createReviewCard } from '../../client/assistant/review.js'
import { createHookRunner } from '../ui/hooks.mjs'
import { zh, en } from '../../client/i18n.js'

function fixture() {
  const { graph, nodes } = makeGraph()
  const tab = { path: 'workflows/a.json', filename: 'a.json' }
  const manager = { activeWorkflow: tab, openWorkflows: [tab], isActive: candidate => manager.activeWorkflow === candidate }
  /** @type {{name: string, value: number | string}[]} */
  const widgets = [{ name: 'steps', value: 12 }, { name: 'seed', value: 1 }]
  nodes.set(7, makeNode(graph, 7, [], widgets))
  const state = {
    card: null, active: true, loads: [], loadOptions: [], sync: async () => true, shown: 0,
    hold: null, loadStarted: null,
  }
  const app = {
    rootGraph: graph, extensionManager: { workflow: manager }, reloadNodeDefs: async () => {},
    async loadGraphData(data, _clear, _restore, target, options) {
      state.loadOptions.push(options)
      if (state.hold !== null) {
        state.loadStarted?.()
        await state.hold
      }
      if (options?.isCurrent?.() === false) return false
      state.loads.push(data)
      if (!target) {
        manager.activeWorkflow = { path: 'copy', filename: 'copy' }
        manager.openWorkflows.push(manager.activeWorkflow)
      } else assert.equal(target, tab)
      data.nodes[0].widgets_values.forEach((v, i) => { widgets[i].value = v })
      if (options?.isCurrent?.() === false) return false
      return true
    },
  }
  const review = createEditReview({ sessionId: 'one', readApp: () => app, canEdit: () => state.active,
    sync: () => state.sync(), publish: card => { state.card = card }, showCanvas: () => { state.shown++ } })
  const edit = async (turnId, steps, fail = false, atomic = false) => {
    const finish = review.begin(app, { id: `cmd-${steps}`, turnId, targetGraphSignature: liveGraphSignature(app) })
    const operation = { op: 'set_widget', id: 7, name: 'steps', value: steps }
    const result = applyEdits(app, fail ? [operation, { ...operation, id: 42 }] : [operation], {
      liteGraph: {}, atomic, sync: async () => { finish(); return 1 },
    })
    if (fail) await assert.rejects(result, /Edit at index/)
    else await result
    return state.card
  }
  return { state, widgets, app, manager, review, edit }
}

{
  const { edit, state, widgets, app } = fixture()
  const first = await edit('1', 22)
  const card = await edit('1', 33)
  assert.equal(card.changes.length, 1)
  assert.equal(card.changes[0].from, 12)
  assert.equal(card.changes[0].to, 33)
  assert.equal(await first.act('undo'), 'reviewBusy')
  const serialize = app.rootGraph.serialize
  app.rootGraph.serialize = () => ({ ...serialize(), extra: { ds: { scale: 1.5 } } })
  const undo = card.act('undo')
  assert.equal(await card.act('undo'), 'reviewBusy')
  assert.equal(await undo, 'reviewUndone')
  assert.equal(state.loads.length, 1)
  assert.equal(widgets[0].value, 12)
  assert.equal(state.card, null)
}
{
  const { state, edit, widgets } = fixture()
  await edit('1', 32)
  await edit('2', 40, true, true)
  assert.equal(state.card.turnId, '1', 'atomic rollback keeps the previous undo point')
  const partial = await edit('2', 20, true)
  assert.equal(partial.changes[0].from, 32)
  assert.equal(await partial.act('keep'), 'reviewKept')
  assert.equal(widgets[0].value, 20)
  assert.equal(state.card, null)
  await edit(undefined, 21)
  const batch = await edit(undefined, 25)
  assert.equal(batch.changes[0].from, 21, 'without turn metadata, undo covers one command')
}
{
  const { widgets, edit, state, manager } = fixture()
  await edit('1', 24)
  widgets[1].value = 99
  const card = await edit('1', 30)
  assert.equal(card.conflict, true)
  assert.ok(card.changes.every(change => change.field !== 'seed'))
  assert.equal(await card.act('undo'), 'reviewConflict')
  assert.equal(widgets[1].value, 99)
  assert.equal(await card.act('copy'), 'reviewCopied')
  assert.equal(manager.openWorkflows.length, 2)
  assert.deepEqual(state.loads[0].nodes[0].widgets_values, [12, 1])
}
for (const event of ['manual', 'switch', 'permission', 'stale', 'late', 'reset']) {
  const { state, widgets, edit, manager, app, review } = fixture()
  const card = await edit('1', 24)
  if (event === 'manual') widgets[0].value = 100
  if (event === 'switch') manager.activeWorkflow = { ...manager.activeWorkflow }
  if (event === 'permission') state.active = false
  if (event === 'stale') state.sync = async () => false
  if (event === 'late') app.reloadNodeDefs = async () => { widgets[0].value = 101 }
  if (event === 'reset') app.reloadNodeDefs = async () => { review.clear() }
  assert.equal(await card.act('undo'), event === 'permission' ? 'viewOnly' : event === 'stale' ? 'reviewNoSync' : 'reviewConflict', event)
  assert.equal(state.loads.length, 0, event)
}
{
  const { state, widgets, edit } = fixture()
  const card = await edit('1', 24)
  const started = new Promise(resolve => { state.loadStarted = resolve })
  state.hold = new Promise(resolve => { state.release = resolve })
  const undo = card.act('undo')
  await started
  widgets[0].value = 77
  state.release()
  assert.equal(await undo, 'reviewConflict')
  assert.equal(widgets[0].value, 77, 'an edit during the queued load is preserved')
  assert.equal(state.loads.length, 0, 'the cancelled load never applies the snapshot')
  assert.equal(state.loadOptions[0]?.isCurrent?.(), false)
  assert.equal(state.card, card, 'the conflict keeps the review point')
}
{
  const { edit, widgets, state } = fixture()
  widgets[0].value = 'x'.repeat(400) + 'A'
  const card = await edit('1', 'x'.repeat(400) + 'B')
  assert.equal(card.changes[0].from.at(-1), 'A')
  assert.equal(card.changes[0].to.at(-1), 'B')
  let count = 0
  state.sync = async () => ++count < 2
  assert.equal(await card.act('undo'), 'reviewSyncFailed')
  assert.equal(await card.act('undo'), 'reviewConflict', 'a lost acknowledgement cannot repeat the restore')
  assert.equal(state.loads.length, 1)
}
for (const locale of [en, zh]) {
  const { edit } = fixture()
  const review = await edit('1', 18)
  const runner = createHookRunner()
  const Card = createReviewCard(runner.React)
  const props = { review, t: key => { assert.ok(locale[key], key); return locale[key] }, running: true }
  const tree = runner.render(Card, props)
  assert.ok(JSON.stringify(tree).includes(locale.reviewWait))
  assert.ok(JSON.stringify(tree).includes(locale.reviewUndo))
  runner.unmount()
}

{
  const calls = []
  const review = {
    changes: [{ kind: 'widget', id: 7, label: 'KSampler', field: 'steps', from: 12, to: 24, locate: true }],
    conflict: false, singleBatch: false, name: 'a',
    act: async action => { calls.push(action); return 'reviewUndone' },
  }
  const runner = createHookRunner()
  const Card = createReviewCard(runner.React)
  const t = key => en[key] ?? key
  const walk = node => {
    if (node === null || node === undefined || typeof node !== 'object') return []
    if (Array.isArray(node)) return node.flatMap(walk)
    return [node, ...(node.children ?? []).flatMap(walk)]
  }
  let tree = runner.render(Card, { review, t, running: false, onDone: () => {} })
  const find = action => walk(tree).find(node => node.props?.['data-review-action'] === action)
  assert.ok(find('locate') === undefined, 'locate is on the node button, not the action row')
  assert.ok(JSON.stringify(tree).includes(en.reviewLocateShort))
  find('undo').props.onClick()
  tree = runner.render(Card, { review, t, running: false, onDone: () => {} })
  assert.equal(calls.length, 0, 'undo needs a confirmation click')
  assert.ok(JSON.stringify(tree).includes(en.reviewUndoConfirm))
  find('cancel-undo').props.onClick()
  tree = runner.render(Card, { review, t, running: false, onDone: () => {} })
  assert.ok(!JSON.stringify(tree).includes(en.reviewUndoConfirm))
  find('undo').props.onClick()
  tree = runner.render(Card, { review, t, running: false, onDone: () => {} })
  find('confirm-undo').props.onClick()
  await runner.flush()
  assert.deepEqual(calls, ['undo'])
  runner.unmount()
}
