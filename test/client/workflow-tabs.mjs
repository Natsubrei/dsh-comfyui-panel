/**
 * Workflow tabs as page state: listing and naming tabs, switching and closing
 * them, resolving an ambiguous label by path, and keeping the canvas held for
 * a session switch. Also the IME composition guard for Enter.
 */
import assert from 'node:assert/strict'
import { mod } from './harness.mjs'

// Every tab the editor has open is page state the Host cannot see for itself:
// the Host mirrors one graph, so the tab list is the only way a reply can say
// which tab the user is looking at and what else is open beside it.
{
  const { readTabs, tabLabel } = mod.__ops
  const open = [
    { path: 'workflows/deepseek-chan-emoji.json', filename: 'deepseek-chan-emoji', isTemporary: false, isModified: false },
    { path: 'workflows/Unsaved Workflow.json', filename: 'Unsaved Workflow', isTemporary: true, isModified: true },
    { path: '' },
  ]
  const app = {
    extensionManager: { workflow: { openWorkflows: open, isActive: workflow => workflow === open[0] } },
  }
  assert.deepEqual(readTabs(app), [
    { name: 'deepseek-chan-emoji', path: 'workflows/deepseek-chan-emoji.json', temporary: false, modified: false, active: true },
    { name: 'Unsaved Workflow', path: 'workflows/Unsaved Workflow.json', temporary: true, modified: true, active: false },
  ], 'the active flag is the store\'s own answer, not a guess')
  assert.equal(tabLabel(open[1]), 'Unsaved Workflow', 'a tab label is the label, even when no file has it')
  assert.equal(tabLabel({ filename: 'sub/folder/pack.json' }), 'pack')
  assert.equal(tabLabel({}), null)
  assert.deepEqual(readTabs({}), [], 'a frontend without the store reports no tabs rather than failing')
}

// IME composition guard for Enter.
{
  const { isComposingKey } = mod.__ops
  assert.equal(isComposingKey({ isComposing: true, keyCode: 13 }), true)
  assert.equal(isComposingKey({ isComposing: false, keyCode: 229 }), true)
  assert.equal(isComposingKey({ isComposing: false, keyCode: 13 }), false)
}

// Switching sessions shares the visible canvas (verified with a mounted ComfyPanel below).
{
  const { createSync } = mod.__ops
  {
    let reads = 0
    const held = createSync({
      debounceMs: 0,
      sessionId: 'ses-a',
      allow: () => false,
      editor: () => { reads += 1; return null },
      post: async () => { throw new Error('posted') },
      now: () => 1,
    })
    const skipped = await held.push(true)
    assert.equal(skipped.posted, false)
    assert.equal(skipped.held, true)
    assert.equal(reads, 0, 'a held push does not read the editor')
    /** @type {(() => void) | undefined} */
    let release
    const sync = createSync({
      debounceMs: 0,
      sessionId: 'ses-a',
      editor: () => ({
        graph: () => ({ serialize: () => ({ nodes: [], links: [] }) }),
        serialize: () => ({ nodes: [], links: [] }),
        selection: () => [],
        name: () => null,
        tabs: () => [],
        clientId: () => '0123456789abcdef',
        project: () => ({}),
        toPrompt: () => Promise.resolve(null),
      }),
      post: () => new Promise(resolve => { release = () => resolve({ accepted: true, revision: 1, name: null }) }),
      now: () => 2,
    })
    const pending = sync.push(true)
    let done = false
    const settled = sync.settled().then(() => { done = true })
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(done, false)
    if (release === undefined) throw new Error('the post did not start')
    release()
    await pending
    await settled
    assert.equal(done, true)
  }
}

// Switching a tab loads that tab's own state. Reading the file instead would
// throw away the edits the tab is holding, which is exactly what the user is
// coming back to.
{
  const { switchTab } = mod.__ops
  const target = {
    path: 'workflows/portrait.json', filename: 'portrait', isLoaded: true,
    activeState: { nodes: [{ id: 1 }], links: [] },
  }
  const calls = []
  const graph = { _nodes: [1], links: new Map(), setDirtyCanvas() {} }
  const app = {
    extensionManager: { workflow: { openWorkflows: [target], isActive: () => true } },
    async loadGraphData(workflow, clean, restore, owner) {
      calls.push({ workflow, owner })
      app.rootGraphOrUndefined = graph
    },
  }
  const hooks = { fit: async () => true, sync: async () => true }
  const result = await switchTab(app, { name: 'portrait' }, hooks)
  assert.equal(result.switched, 'portrait')
  assert.equal(result.nodes, 1)
  assert.equal(calls[0].owner, target, 'the tab owns the graph it loads')
  assert.notEqual(calls[0].workflow, target.activeState, 'the tab state is cloned, so the store keeps its own copy')
  assert.deepEqual(calls[0].workflow, target.activeState)
  await assert.rejects(switchTab(app, { name: 'missing' }, hooks), /No open tab is named/)
  await assert.rejects(switchTab(app, { name: 'portrait' }, { ...hooks, sync: async () => false }), /did not receive it/)
}

// Closing: a clean tab moves off first, a tab with unsaved work asks the user
// through ComfyUI's own dialog, and the command answers before they do.
{
  const { closeTab } = mod.__ops
  /** @param {{ modified?: boolean, temporary?: boolean, dialog?: any, save?: (workflow: any) => Promise<void> | void, single?: boolean, close?: boolean | Error }} [options] */
  const makeApp = ({ modified = false, temporary = false, dialog = null, save = async () => {}, single = false, close = true } = {}) => {
    const other = { path: 'workflows/other.json', filename: 'other', isLoaded: true, activeState: { nodes: [], links: [] } }
    const target = {
      path: 'workflows/portrait.json', filename: 'portrait', isLoaded: true,
      isModified: modified, isTemporary: temporary, activeState: { nodes: [], links: [] },
    }
    const closed = []
    const closeCalls = []
    const events = []
    const loaded = []
    const manager = {
      openWorkflows: single ? [target] : [target, other],
      isActive: workflow => workflow === target,
      saveWorkflow: save,
      async closeWorkflow(workflow, opts) {
        events.push('close-start')
        await Promise.resolve()
        closeCalls.push({ workflow, opts })
        if (close instanceof Error) throw close
        if (close === false) return false
        closed.push(workflow)
        manager.openWorkflows = manager.openWorkflows.filter(entry => entry !== workflow)
        events.push('close')
        return true
      },
    }
    const app = {
      extensionManager: { dialog, workflow: manager },
      async loadGraphData(workflow, clean, restore, owner) {
        loaded.push(owner)
        app.rootGraphOrUndefined = { _nodes: [], links: new Map(), setDirtyCanvas() {} }
      },
    }
    return { app, target, closed, closeCalls, loaded, events }
  }

  {
    const { app, target, closed, closeCalls, loaded, events } = makeApp()
    let syncs = 0
    const result = await closeTab(app, { name: 'portrait' }, { sync: async () => { syncs += 1; events.push('sync'); return true } })
    assert.equal(result.status, 'closed')
    assert.deepEqual(result.remaining, ['other'])
    assert.deepEqual(closed, [target])
    assert.deepEqual(loaded, [{ path: 'workflows/other.json', filename: 'other', isLoaded: true, activeState: { nodes: [], links: [] } }], 'the editor moves off the tab before it closes')
    assert.equal(syncs, 1)
    assert.equal(closeCalls.length, 1)
    assert.equal(closeCalls[0].opts?.warnIfUnsaved, false, 'closing a clean tab never asks the user a second time')
    assert.deepEqual(events, ['close-start', 'close', 'sync'], 'the close finishes before the Host is synced')
  }

  {
    /** @type {any} */
    let asked = null
    const { app, closed } = makeApp({ modified: true, dialog: { confirm: input => { asked = input; return new Promise(() => {}) } } })
    const result = await closeTab(app, { name: 'portrait' }, { sync: async () => true })
    assert.equal(result.status, 'awaiting-confirmation', 'the command does not wait for the user')
    assert.equal(asked.type, 'dirtyClose')
    assert.deepEqual(asked.itemList, ['workflows/portrait.json'])
    assert.equal(asked.denyLabel, 'Close without saving')
    assert.equal(closed.length, 0, 'nothing closes before the user answers')
  }

  {
    const saved = []
    const { app, target, closed, closeCalls, events } = makeApp({
      modified: true,
      dialog: { confirm: async () => true },
      save: async workflow => { saved.push(workflow) },
    })
    assert.equal((await closeTab(app, { name: 'portrait' }, { sync: async () => { events.push('sync'); return true } })).status, 'awaiting-confirmation')
    await new Promise(resolve => setTimeout(resolve, 0))
    assert.deepEqual(saved, [target], 'confirming saves first')
    assert.deepEqual(closed, [target], 'and only then closes')
    assert.equal(closeCalls[0].opts?.warnIfUnsaved, false, 'the answered save dialog is not repeated by the close')
    assert.deepEqual(events, ['close-start', 'close', 'sync'])
  }

  {
    const { app, closed, closeCalls, events } = makeApp({ modified: true, dialog: { confirm: async () => false } })
    await closeTab(app, { name: 'portrait' }, { sync: async () => { events.push('sync'); return true } })
    await new Promise(resolve => setTimeout(resolve, 0))
    assert.deepEqual(closed.map(workflow => workflow.filename), ['portrait'], 'closing without saving closes')
    assert.equal(closeCalls[0].opts?.warnIfUnsaved, false, 'answering "close without saving" is not asked again')
    assert.deepEqual(events, ['close-start', 'close', 'sync'])
  }

  {
    const { app, closed } = makeApp({ modified: true, dialog: { confirm: async () => null } })
    await closeTab(app, { name: 'portrait' }, { sync: async () => true })
    await new Promise(resolve => setTimeout(resolve, 0))
    assert.equal(closed.length, 0, 'cancelling keeps the tab')
  }

  {
    const { app } = makeApp({ modified: true, temporary: true })
    await assert.rejects(closeTab(app, { name: 'portrait' }, { sync: async () => true }), /no file to save/)
  }

  // A close ComfyUI refuses must not be reported as closed or synced.
  {
    const { app, closed, events } = makeApp({ close: false })
    let syncs = 0
    await assert.rejects(
      closeTab(app, { name: 'portrait' }, { sync: async () => { syncs += 1; events.push('sync'); return true } }),
      /The tab was not closed/,
    )
    assert.equal(syncs, 0, 'a tab that is still open is not mirrored as closed')
    assert.deepEqual(closed, [])
    assert.deepEqual(events, ['close-start'])
  }

  // A close that rejects is not synced either.
  {
    const { app, events } = makeApp({ close: new Error('close failed') })
    let syncs = 0
    await assert.rejects(
      closeTab(app, { name: 'portrait' }, { sync: async () => { syncs += 1; events.push('sync'); return true } }),
      /close failed/,
    )
    assert.equal(syncs, 0)
  }

  // The same refusal after the user answered the dialog closes nothing.
  {
    const { app, events } = makeApp({ modified: true, close: false, dialog: { confirm: async () => false } })
    let syncs = 0
    const quiet = console.error
    console.error = () => {}
    try {
      const result = await closeTab(app, { name: 'portrait' }, { sync: async () => { syncs += 1; events.push('sync'); return true } })
      assert.equal(result.status, 'awaiting-confirmation')
      await new Promise(resolve => setTimeout(resolve, 0))
    } finally {
      console.error = quiet
    }
    assert.equal(syncs, 0, 'an unanswered close is not mirrored')
  }

  // A frontend without a dialog cannot ask whether to save. Saying "awaiting
  // the user" there would be a lie: nobody was asked.
  {
    const { app, closed } = makeApp({ modified: true, dialog: null })
    await assert.rejects(
      closeTab(app, { name: 'portrait' }, { sync: async () => true }),
      /cannot ask whether to save/,
    )
    assert.equal(closed.length, 0)
  }

  // A save that fails must leave the tab open, not close over the work.
  {
    const { app, closed } = makeApp({
      modified: true,
      dialog: { confirm: async () => true },
      save: async () => { throw new Error('disk full') },
    })
    const quiet = console.error
    console.error = () => {}
    try {
      await closeTab(app, { name: 'portrait' }, { sync: async () => true })
      await new Promise(resolve => setTimeout(resolve, 0))
    } finally {
      console.error = quiet
    }
    assert.equal(closed.length, 0, 'a failed save leaves the tab open')
  }

  // The last tab: the editor loads its default workflow instead of keeping a
  // graph no tab owns.
  {
    const { app, target, closed } = makeApp({ single: true })
    let defaults = 0
    app.loadGraphData = async (...args) => {
      if (args.length === 0) defaults += 1
      app.rootGraphOrUndefined = { _nodes: [], links: new Map(), setDirtyCanvas() {} }
    }
    await closeTab(app, { name: 'portrait' }, { sync: async () => true })
    assert.equal(defaults, 1, 'closing the only tab falls back to the default workflow')
    assert.deepEqual(closed, [target])
  }
}

// A path addresses exactly one tab; a label two files share names the
// candidates instead of leaving the caller stuck.
{
  const { switchTab } = mod.__ops
  const first = { path: 'workflows/a/portrait.json', filename: 'portrait', isLoaded: true, activeState: { nodes: [], links: [] } }
  const second = { path: 'workflows/b/portrait.json', filename: 'portrait', isLoaded: true, activeState: { nodes: [], links: [] } }
  const app = {
    extensionManager: { workflow: { openWorkflows: [first, second], isActive: () => true } },
    async loadGraphData(workflow, clean, restore, owner) {
      app.owner = owner
      app.rootGraphOrUndefined = { _nodes: [], links: new Map(), setDirtyCanvas() {} }
    },
  }
  const hooks = { fit: async () => true, sync: async () => true }
  const byPath = await switchTab(app, { path: 'workflows/b/portrait.json' }, hooks)
  assert.equal(byPath.path, 'workflows/b/portrait.json')
  assert.equal(app.owner, second, 'a path picks the exact tab, not the first label match')
  await assert.rejects(
    switchTab(app, { name: 'portrait' }, hooks),
    /address one by its path instead: workflows\/a\/portrait\.json, workflows\/b\/portrait\.json/,
  )
  await assert.rejects(switchTab(app, { path: 'workflows/c/portrait.json' }, hooks), /No open tab has the path/)
}

// The editor's name is its file identity: the label ComfyUI shows and the path
// Save writes to. The panel reports it to the Host, and shows a Host-side name
// back once the file it names is known to exist (that check lives in
// `adoptWorkflowName`, which needs a page).
{
  const { workflowNameFromEditor, bindWorkflowLabel } = mod.__ops
  const editor = filename => ({
    extensionManager: { workflow: { activeWorkflow: { filename } } },
  })

  assert.equal(workflowNameFromEditor(editor('deepseek-chan-emoji.json')), 'deepseek-chan-emoji')
  assert.equal(workflowNameFromEditor(editor('sub/folder/pack.v2.json')), 'pack.v2')
  assert.equal(workflowNameFromEditor(editor(null)), null, 'an unsaved canvas has no name')
  assert.equal(workflowNameFromEditor(editor('')), null)
  // 1.57 writes ComfyUI's own "Unsaved Workflow" label into `filename` instead
  // of leaving it empty. It is a label, not a file: reporting it renamed the
  // session's workflow after every load made into a temporary tab.
  assert.equal(workflowNameFromEditor(editor('Unsaved Workflow')), null)
  assert.equal(workflowNameFromEditor(editor('workflows/Unsaved Workflow.json')), null)
  assert.equal(workflowNameFromEditor(editor('Unsaved Workflow (2)')), null, 'a duplicated draft keeps the label')
  assert.equal(workflowNameFromEditor(editor('Unsaved')), 'Unsaved', 'only the whole label is the placeholder')
  assert.equal(workflowNameFromEditor({}), null, 'a frontend without a workflow service has no name')
  assert.equal(workflowNameFromEditor(null), null)

  const unsaved = editor(null)
  assert.equal(bindWorkflowLabel(unsaved, 'portrait'), true)
  assert.equal(workflowNameFromEditor(unsaved), 'portrait', 'the tab now names the workflow')
  assert.equal(unsaved.extensionManager.workflow.activeWorkflow.path, 'workflows/portrait.json', 'Save keeps writing under workflows/')
  assert.equal(bindWorkflowLabel(unsaved, 'album/portrait'), true)
  assert.equal(unsaved.extensionManager.workflow.activeWorkflow.filename, 'portrait')
  assert.equal(workflowNameFromEditor(unsaved), 'album/portrait')

  // A tool load replaces the canvas, so the tab has to move with it: leaving
  // the old file name would make Save write the loaded graph over the old file.
  const saved = editor('other.json')
  assert.equal(bindWorkflowLabel(saved, 'portrait'), true)
  assert.equal(workflowNameFromEditor(saved), 'portrait')

  assert.equal(bindWorkflowLabel(editor(null), ''), false)
  assert.equal(bindWorkflowLabel({}, 'portrait'), false, 'no workflow service means nothing to rename')

  // The tab takes the frontend's own convention: `filename` without the
  // extension, `path` under `workflows/`. Anything else makes the store miss
  // the workflow and can send Save somewhere the tab does not name.
  {
    const draft = { filename: 'Unsaved Workflow', path: 'workflows/Unsaved Workflow.json' }
    assert.equal(bindWorkflowLabel({ extensionManager: { workflow: { activeWorkflow: draft } } }, 'portrait'), true)
    assert.equal(draft.filename, 'portrait', 'the tab shows the name, not the file name')
    assert.equal(draft.path, 'workflows/portrait.json')
  }
}

// `workflowFileExists` answers whether `workflows/<name>.json` is in the
// userdata listing at that moment. Right after `comfyui_workflow_save` the
// listing can still miss the file; caching that `false` forever meant the tab
// never adopted the name the Host already gave the session. Positive answers
// stay cached, negative answers expire after a short TTL, and a session switch
// during the lookup must not rename the new session's tab.
{
  const { createWorkflowFileChecker, adoptWorkflowFileName } = mod.__ops
  {
    let clock = 10_000
    let queries = 0
    let onDisk = false
    const checker = createWorkflowFileChecker({
      now: () => clock,
      negativeTtlMs: 4_000,
      check: async (win, name) => {
        queries += 1
        assert.equal(win.tag, 'iframe-win')
        assert.equal(name, 'portrait')
        return onDisk
      },
    })
    assert.equal(await checker.exists({ tag: 'iframe-win' }, 'portrait'), false)
    assert.equal(await checker.exists({ tag: 'iframe-win' }, 'portrait'), false)
    assert.equal(queries, 1, 'repeated pushes inside the negative TTL do not hammer userdata')

    // File appears before TTL expiry: still inside negative cache window.
    onDisk = true
    clock += 3_999
    assert.equal(await checker.exists({ tag: 'iframe-win' }, 'portrait'), false, 'negative cache holds only for its TTL')
    clock += 1
    assert.equal(await checker.exists({ tag: 'iframe-win' }, 'portrait'), true, 'once the TTL expires the new file is found')
    assert.equal(queries, 2, 'exactly one re-query after expiry')

    // Positive answers are cached without a TTL and never flip back.
    onDisk = false
    clock += 60_000
    assert.equal(await checker.exists({ tag: 'iframe-win' }, 'portrait'), true, 'a confirmed file stays cached')
    assert.equal(queries, 2)

    // `clear()` drops positive entries too (used on iframe reload).
    checker.clear()
    onDisk = true
    assert.equal(await checker.exists({ tag: 'iframe-win' }, 'portrait'), true)
    assert.equal(queries, 3)

    // Concurrent callers share one in-flight lookup.
    checker.clear()
    const [first, second] = await Promise.all([
      checker.exists({ tag: 'iframe-win' }, 'portrait'),
      checker.exists({ tag: 'iframe-win' }, 'portrait'),
    ])
    assert.deepEqual([first, second], [true, true])
    assert.equal(queries, 4, 'in-flight lookups for the same name are deduplicated')
    assert.equal(await checker.exists({ tag: 'iframe-win' }, ''), false, 'an empty name never queries')
  }

  {
    let existsNow = false
    const checker = createWorkflowFileChecker({
      negativeTtlMs: 0,
      check: async () => existsNow,
    })
    const active = { filename: 'old.json', path: 'workflows/old.json' }
    const app = { extensionManager: { workflow: { activeWorkflow: active } } }
    // First push: file does not exist yet -> not bound.
    assert.equal(await adoptWorkflowFileName({ checker, win: {}, app, name: 'portrait' }), false)
    assert.equal(active.filename, 'old.json')

    // File now exists, and `bindWorkflowLabel` binds it + `onAdopt` notifies the
    // loop that owned the push (not a newer loop that might replace `loopRef`).
    existsNow = true
    const adopted = []
    assert.equal(await adoptWorkflowFileName({
      checker, win: {}, app, name: 'portrait', onAdopt: name => adopted.push(name),
    }), true)
    assert.equal(active.filename, 'portrait')
    assert.equal(active.path, 'workflows/portrait.json')
    assert.deepEqual(adopted, ['portrait'])

    // Session switched while the file lookup was in flight: do not touch the
    // new session's editor and do not call `sync.adopt` on any loop.
    /** @type {(() => void) | undefined} */
    let releaseCheck
    const slowChecker = createWorkflowFileChecker({
      check: () => new Promise(resolve => { releaseCheck = () => resolve(true) }),
    })
    let stillHere = true
    const lateAdopted = []
    const pending = adoptWorkflowFileName({
      checker: slowChecker, win: {}, app, name: 'stale-session-name',
      isCurrent: () => stillHere,
      onAdopt: name => lateAdopted.push(name),
    })
    await Promise.resolve()
    stillHere = false
    releaseCheck?.()
    assert.equal(await pending, false, 'a stale async lookup does not bind its name')
    assert.equal(active.filename, 'portrait', 'the label bound earlier is untouched')
    assert.deepEqual(lateAdopted, [], 'no loop receives `adopt` from a stale lookup')
  }
}
