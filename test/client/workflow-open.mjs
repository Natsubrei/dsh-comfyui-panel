/**
 * Opening checked workflow files: reusing a path's tab, keeping a modified
 * tab's draft, verifying the Host has the graph after a load, and the cases
 * that must not inherit the file's tab.
 */
import assert from 'node:assert/strict'
import { mod } from './harness.mjs'
import { makeGraph, makeNode } from './graph-fixtures.mjs'

// A library copy must not reuse a draft, even when the graph is unnamed.
{
  const { openLibraryCopy } = mod.__ops
  const draft = { path: 'draft', isModified: true }
  const copy = { path: 'copy', isModified: false }
  const message = mod.__ops.dependencyDraft(key => key, { name: 'test', versionId: 43 }, {
    missingNodes: [{ type: 'Custom' }, { type: 'Custom' }], missingModels: [{ value: 'q.safetensors' }], unverified: [],
    missingInputs: [{ value: 'background.png' }, { value: 'background.png' }],
  })
  assert.deepEqual(JSON.parse(message.split('\n')[1]), {
    workflow: 'test', versionId: 43, missingNodes: ['Custom'], missingModels: ['q.safetensors'], missingInputs: ['background.png'], unverified: 0,
  })
  const openWorkflows = [draft]
  const workflow = { nodes: [] }
  const app = {
    extensionManager: { workflow: { openWorkflows, isActive: tab => tab === openWorkflows.at(-1) } },
    async loadGraphData(graph, clean, restore, target) {
      assert.equal(target, null)
      assert.notEqual(graph, workflow)
      openWorkflows.push(copy)
    },
  }
  await assert.rejects(openLibraryCopy({}, workflow, async () => true, 'tab missing'), /tab missing/)
  await openLibraryCopy(app, workflow, async () => true, 'tab missing')
  assert.deepEqual(openWorkflows, [draft, copy])
  openWorkflows.pop()
  await assert.rejects(openLibraryCopy(app, workflow, async () => false, 'tab missing'), /Host did not confirm/)
  app.loadGraphData = async () => {}
  await assert.rejects(openLibraryCopy(app, workflow, async () => true, 'tab missing'), /tab missing/)
}

// Opening a checked file reuses that path's tab. A modified tab keeps its
// draft. An explicit copy and an external import never take the file's tab.
{
  const { openCheckedWorkflow, openLibraryCopy, workflowNameFromEditor } = mod.__ops
  const workflow = { nodes: [{ id: 2 }] }
  const draft = { path: 'workflows/Unsaved Workflow.json', filename: 'Unsaved Workflow', isTemporary: true, isModified: true }
  const file = {
    path: 'workflows/album/portrait.json', filename: 'portrait', isModified: false, isLoaded: true,
  }
  /** @type {any[]} */
  const open = [draft]
  /** @type {any} */
  let active = draft
  /** @type {{ data: any, target: any }[]} */
  const calls = []
  let indexed = false
  const manager = {
    openWorkflows: open,
    get activeWorkflow() { return active },
    isActive: tab => tab === active,
    syncWorkflows: async () => { indexed = true },
    getWorkflowByPath: path => (indexed && path === file.path ? file : null),
  }
  const app = {
    extensionManager: { workflow: manager },
    async loadGraphData(data, clean, restore, target) {
      calls.push({ data, target })
      if (target !== null && target !== undefined && typeof target === 'object') {
        active = target
        if (!open.includes(target)) open.push(target)
      } else {
        assert.equal(target, null)
        let n = 2
        let path = 'workflows/Unsaved Workflow.json'
        while (open.some(tab => tab.path === path)) {
          path = `workflows/Unsaved Workflow (${n}).json`
          n += 1
        }
        const tab = {
          path, filename: path.split('/').pop().replace(/\.json$/i, ''), isTemporary: true, isModified: false,
        }
        open.push(tab)
        active = tab
      }
      app.rootGraphOrUndefined = { _nodes: [], links: new Map(), setDirtyCanvas() {} }
    },
  }
  const sync = async () => true
  const cancelled = new AbortController()
  await assert.rejects(mod.__ops.openCheckedWorkflow({ ...app, reloadNodeDefs: async () => cancelled.abort() }, workflow, {
    label: 'Portrait', signal: cancelled.signal, sync: async () => assert.fail('stale sync'), failure: 'tab missing',
  }), { name: 'AbortError' })
  assert.equal(calls.length, 0, 'a workflow from a departed session must not reach loadGraphData')
  assert.equal(open.length, 1)
  assert.equal(open[0], draft)
  const opened = await openCheckedWorkflow(app, workflow, { name: 'album/portrait', sync, failure: 'tab missing' })
  assert.equal(indexed, true, 'a missing index is refreshed before the file tab is chosen')
  assert.equal(calls.at(-1).target, file, 'a closed file owns the loaded graph')
  assert.equal(file.filename, 'portrait', 'opening does not rewrite the store label')
  assert.equal(file.path, 'workflows/album/portrait.json')
  assert.equal(opened.path, file.path)
  assert.equal(opened.reused, false)
  assert.equal(opened.preserved, false)
  assert.equal(workflowNameFromEditor(app), 'album/portrait', 'the session name keeps the subfolder')
  assert.equal(open[0], draft, 'the draft beside the file stays open')

  calls.length = 0
  file.isModified = true
  file.activeState = { nodes: [{ id: 9 }], links: [] }
  active = draft
  const kept = await openCheckedWorkflow(app, workflow, { name: 'album/portrait', sync, failure: 'tab missing' })
  assert.equal(kept.reused, true)
  assert.equal(kept.preserved, true)
  assert.deepEqual(calls.at(-1).data, file.activeState, 'a modified tab loads its draft, not the checked file')
  assert.notDeepEqual(calls.at(-1).data, workflow)
  assert.equal(open.filter(tab => tab === file).length, 1, 'reusing the path does not open a second tab')

  calls.length = 0
  active = file
  const showing = await openCheckedWorkflow(app, workflow, { name: 'album/portrait', sync, failure: 'tab missing' })
  assert.equal(showing.preserved, true)
  assert.equal(calls.length, 0, 'the draft already on screen is not reloaded')

  file.isModified = false
  manager.createNewTemporary = (filename, graph) => {
    assert.notEqual(graph, workflow)
    const stem = String(filename).replace(/\.json$/i, '')
    let path = `workflows/${stem}.json`
    let n = 2
    while (open.some(tab => tab.path === path) || path === file.path) {
      const leaf = stem.split('/').pop()
      const dir = stem.slice(0, stem.length - leaf.length)
      path = `workflows/${dir}${leaf} (${n}).json`
      n += 1
    }
    return {
      path, filename: path.split('/').pop().replace(/\.json$/i, ''), isTemporary: true, isModified: false,
    }
  }
  const copied = await openLibraryCopy(app, workflow, sync, 'tab missing', 'album/portrait')
  assert.notEqual(calls.at(-1).target, file, 'an explicit copy does not reuse the file tab')
  assert.equal(copied.reused, false)
  assert.equal(copied.path, 'workflows/album/portrait (2).json')
  assert.equal(file.path, 'workflows/album/portrait.json')
  assert.equal(file.filename, 'portrait')
  assert.ok(open.includes(draft) && open.includes(file))

  const named = await openCheckedWorkflow(app, workflow, { label: 'from civitai', sync, failure: 'tab missing' })
  assert.equal(calls.at(-1).target.path, 'workflows/from civitai.json')
  assert.equal(named.path, 'workflows/from civitai.json')
  assert.equal(named.name, 'from civitai')
  assert.equal(named.reused, false)

  const blocked = await openLibraryCopy(app, workflow, sync, 'tab missing', '../escape')
  assert.equal(calls.at(-1).target, null, 'a label that leaves workflows/ stays unnamed')
  assert.equal(blocked.path, 'workflows/Unsaved Workflow (2).json')

  delete manager.createNewTemporary
  const unnamed = await openCheckedWorkflow(app, workflow, { label: 'Imported pack', sync, failure: 'tab missing' })
  assert.equal(calls.at(-1).target, null, 'without createNewTemporary the import stays an unnamed temporary')
  assert.equal(unnamed.path, 'workflows/Unsaved Workflow (3).json')
  assert.equal(file.filename, 'portrait')

  const lookup = manager.getWorkflowByPath
  manager.getWorkflowByPath = () => null
  calls.length = 0
  await assert.rejects(
    openCheckedWorkflow(app, workflow, { name: 'other', sync, failure: 'tab missing' }),
    /tab missing/,
  )
  assert.equal(calls.length, 0, 'a file the index does not know is not opened under a made-up path')
  manager.getWorkflowByPath = lookup

  app.loadGraphData = async () => { open.splice(0, open.length) }
  await assert.rejects(
    openCheckedWorkflow(app, workflow, { name: 'album/portrait', sync, failure: 'tab missing' }),
    /tab missing/,
  )
}

// The open file's tab is reused without replacing an edit that only the panel
// made: comfyui_workflow_load put the file in its own tab, comfyui_edit changed
// it, and Open workflow from the preflight must keep that draft.
{
  const { applyEdits, openCheckedWorkflow } = mod.__ops
  const { graph, nodes } = makeGraph()
  const widget = { name: 'color', value: 0 }
  nodes.set(4, makeNode(graph, 4, [], [widget]))
  const disk = { nodes: [{ id: 4, widgets_values: [0] }], links: [] }
  const tab = {
    path: 'workflows/v5-test-wf.json', filename: 'v5-test-wf', isModified: false, isLoaded: true,
    initialState: disk, activeState: disk,
  }
  tab.changeTracker = {
    captureCanvasState() {
      const live = { nodes: [{ id: 4, widgets_values: [widget.value] }], links: [] }
      if (JSON.stringify(live) === JSON.stringify(tab.activeState)) return
      tab.activeState = live
      tab.isModified = JSON.stringify(live) !== JSON.stringify(tab.initialState)
    },
  }
  const other = { path: 'workflows/other.json', filename: 'other', isModified: false, isLoaded: true, activeState: { nodes: [], links: [] } }
  /** @type {any} */
  let active = tab
  /** @type {{ data: any, target: any }[]} */
  const calls = []
  const manager = {
    openWorkflows: [other, tab],
    get activeWorkflow() { return active },
    isActive: entry => entry === active,
    getWorkflowByPath: path => [other, tab].find(entry => entry.path === path) ?? null,
  }
  const app = {
    rootGraph: graph,
    extensionManager: { workflow: manager },
    async loadGraphData(data, clean, restore, target) {
      calls.push({ data, target })
      active = target
      widget.value = data.nodes[0]?.widgets_values?.[0] ?? widget.value
    },
  }
  const sync = async () => true

  await applyEdits(app, [{ op: 'set_widget', id: 4, name: 'color', value: 255 }], { liteGraph: {}, sync: async () => 1 })
  const showing = await openCheckedWorkflow(app, disk, { name: 'v5-test-wf', sync, failure: 'tab missing' })
  assert.equal(showing.reused, true)
  assert.equal(showing.preserved, true, 'the panel edit counts as unsaved work')
  assert.equal(calls.length, 0, 'the edited tab on screen is not reloaded from the file')
  assert.equal(widget.value, 255, 'the unsaved edit stays on the canvas')

  active = other
  const back = await openCheckedWorkflow(app, disk, { name: 'v5-test-wf', sync, failure: 'tab missing' })
  assert.equal(back.preserved, true)
  assert.equal(calls.at(-1).target, tab, 'the file tab is reused, not a new one')
  assert.equal(calls.at(-1).data.nodes[0].widgets_values[0], 255, 'switching back shows the draft, not the file')
  assert.equal(manager.openWorkflows.length, 2)

  // An edit the tracker has not captured yet is recorded before the decision.
  calls.length = 0
  tab.isModified = false
  tab.initialState = tab.activeState = { nodes: [{ id: 4, widgets_values: [255] }], links: [] }
  widget.value = 7
  const pending = await openCheckedWorkflow(app, disk, { name: 'v5-test-wf', sync, failure: 'tab missing' })
  assert.equal(pending.preserved, true)
  assert.equal(calls.length, 0)
  assert.equal(widget.value, 7)

  // A tab with nothing to keep still shows the checked file.
  tab.isModified = false
  tab.initialState = tab.activeState = { nodes: [{ id: 4, widgets_values: [7] }], links: [] }
  const fresh = await openCheckedWorkflow(app, disk, { name: 'v5-test-wf', sync, failure: 'tab missing' })
  assert.equal(fresh.preserved, false)
  assert.equal(calls.at(-1).target, tab)
  assert.equal(widget.value, 0)
}

// The load is not done when the editor shows the graph: the Host has to have
// it. `syncNow` reports its own failure and returns, so the load must check the
// result or the tool reports success over a stale mirrored workflow.
{
  const { loadWorkflow } = mod.__ops
  const graph = {
    _nodes: [1, 2],
    links: new Map([[1, {}]]),
    setDirtyCanvas() {},
  }
  /** @type {any} */
  const app = {
    isGraphReady: true,
    async loadGraphData(workflow) {
      app.loadedNodes = workflow.nodes.length
      app.rootGraphOrUndefined = graph
    },
  }
  const fitted = []
  let syncCalls = 0
  const result = await loadWorkflow(app, { nodes: [1, 2], links: [] }, {
    fit: target => {
      fitted.push(target)
      return Promise.resolve(true)
    },
    sync: async () => {
      syncCalls += 1
      return true
    },
  })
  assert.deepEqual(result, { applied: 1, nodes: 2, links: 1, operations: [{ op: 'load_workflow' }] })
  assert.deepEqual(fitted, [app], 'the loaded graph is framed')
  assert.equal(syncCalls, 1)
  assert.equal(app.loadedNodes, 2)

  // The editor keeps an indexed file in its own tab. A file missing from the
  // frontend index can still open temporarily.
  {
    const owners = []
    const store = {
      isGraphReady: true,
      extensionManager: {
        workflow: {
          getWorkflowByPath: path => (path === 'workflows/portrait.json' ? { path } : undefined),
        },
      },
      async loadGraphData(workflow, clean, restore, owner) {
        owners.push(owner)
        store.rootGraphOrUndefined = graph
      },
    }
    const hooks = { fit: async () => true, sync: async () => true }
    await loadWorkflow(store, { nodes: [1], links: [] }, { ...hooks, name: 'portrait' })
    assert.equal(owners[0]?.path, 'workflows/portrait.json', 'the file tab owns the loaded graph')
    await loadWorkflow(store, { nodes: [1], links: [] }, { ...hooks, name: 'unindexed' })
    assert.equal(owners[1], null, 'an unindexed file can open as a temporary tab')
    await loadWorkflow(store, { nodes: [1], links: [] }, hooks)
    assert.equal(owners[2], null, 'a load without a name has no file to look up')
  }

  // A second load must not open another "Unsaved Workflow" beside the one
  // already showing. A known file still owns its own tab, and the unmodified
  // draft it replaces is closed. A modified draft and a different saved file
  // are left alone.
  {
    const owners = []
    const portrait = { path: 'workflows/portrait.json' }
    const graph = { _nodes: [1], links: new Map(), setDirtyCanvas() {} }
    const make = (active, open) => {
      const closed = []
      const app = {
        isGraphReady: true,
        rootGraphOrUndefined: { _nodes: [] },
        extensionManager: {
          workflow: {
            activeWorkflow: active,
            openWorkflows: open,
            getWorkflowByPath: path => (path === portrait.path ? portrait : undefined),
            closeWorkflow(workflow) { closed.push(workflow) },
          },
        },
        async loadGraphData(workflow, clean, restore, owner) {
          owners.push(owner)
          app.extensionManager.workflow.activeWorkflow = owner
          app.rootGraphOrUndefined = graph
        },
      }
      return { app, closed }
    }
    const hooks = { fit: async () => true, sync: async () => true }
    const draft = { path: 'workflows/Unsaved Workflow.json', filename: 'Unsaved Workflow', isTemporary: true, isModified: false, activeState: { nodes: [], groups: [] } }
    const replaced = make(draft, [draft])
    await loadWorkflow(replaced.app, { nodes: [1], links: [] }, { ...hooks, name: 'unindexed' })
    assert.equal(owners.at(-1), draft, 'an unindexed file reuses the open draft')
    assert.deepEqual(replaced.closed, [], 'the draft being loaded stays open')

    const renamed = { path: 'workflows/Unsaved Workflow.json', filename: 'unindexed', isTemporary: true, isModified: false }
    const byLabel = make(draft, [draft, renamed])
    await loadWorkflow(byLabel.app, { nodes: [1], links: [] }, { ...hooks, name: 'unindexed' })
    assert.equal(owners.at(-1), renamed, 'an open tab with that name is reused when the store has no file')
    assert.deepEqual(byLabel.closed, [], 'both tabs share a path, and the store would drop the one just loaded')

    const intoFile = make(draft, [draft])
    await loadWorkflow(intoFile.app, { nodes: [1], links: [] }, { ...hooks, name: 'portrait' })
    assert.equal(owners.at(-1), portrait, 'a known file still owns the load')
    assert.deepEqual(intoFile.closed, [draft], 'opening that file closes the unmodified draft')

    const dirty = { path: 'workflows/Unsaved Workflow (2).json', filename: 'Unsaved Workflow (2)', isTemporary: true, isModified: true }
    const kept = make(dirty, [dirty])
    await loadWorkflow(kept.app, { nodes: [1], links: [] }, { ...hooks, name: 'portrait' })
    assert.equal(owners.at(-1), portrait)
    assert.deepEqual(kept.closed, [], 'a modified draft is left for the user')

    const other = { path: 'workflows/other.json', filename: 'other', isTemporary: false, isModified: false }
    const saved = make(other, [other])
    await loadWorkflow(saved.app, { nodes: [1], links: [] }, { ...hooks, name: 'unindexed' })
    assert.equal(owners.at(-1), null, 'a different saved file is not overwritten')
    assert.deepEqual(saved.closed, [])

    const duplicateA = { path: 'workflows/a/unindexed.json', filename: 'unindexed', isTemporary: false }
    const duplicateB = { path: 'workflows/b/unindexed.json', filename: 'unindexed', isTemporary: false }
    const ambiguous = make(draft, [draft, duplicateA, duplicateB])
    await loadWorkflow(ambiguous.app, { nodes: [1], links: [] }, { ...hooks, name: 'unindexed' })
    assert.equal(owners.at(-1), draft, 'two tabs with the same label are not a guess')

    const samePath = { path: portrait.path, filename: 'Unsaved Workflow', isTemporary: true, isModified: false }
    const collided = make(samePath, [samePath])
    await loadWorkflow(collided.app, { nodes: [1], links: [] }, { ...hooks, name: 'portrait' })
    assert.equal(owners.at(-1), portrait)
    assert.deepEqual(collided.closed, [], 'the store drops every tab with that path, including the file just opened')

    const showing = make(draft, [draft])
    showing.app.extensionManager.workflow.isActive = workflow => workflow === draft
    await loadWorkflow(showing.app, { nodes: [1], links: [] }, { ...hooks, name: 'portrait' })
    assert.deepEqual(showing.closed, [], 'a draft that is still the active tab is not removed out from under the canvas')
  }

  // The editor accepted the workflow but the Host did not: the load rejects
  // rather than returning counts the Host's mirrored graph does not match.
  await assert.rejects(
    loadWorkflow(app, { nodes: [1, 2], links: [] }, {
      fit: async () => true,
      sync: async () => false,
    }),
    /did not receive it/,
  )
}
