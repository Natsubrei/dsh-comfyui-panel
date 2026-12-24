/**
 * Untouched blank drafts: detecting edits, honoring cancellation while a
 * modified tab loads, and closing a blank draft when another workflow loads.
 */
import assert from 'node:assert/strict'
import { mod } from './harness.mjs'

// --- isUntouchedBlank + loadWorkflow closing untouched blank drafts ---
{
  const { isUntouchedBlank, loadWorkflow } = mod.__ops

  const blankModifiedDraft = {
    filename: 'Unsaved Workflow',
    path: 'workflows/Unsaved Workflow.json',
    isTemporary: true,
    isModified: true,
    activeState: { nodes: [], groups: [] },
  }
  const nonEmptyDraft = {
    filename: 'Unsaved Workflow (2)',
    path: 'workflows/Unsaved Workflow (2).json',
    isTemporary: true,
    isModified: true,
    activeState: { nodes: [{ id: 1, type: 'Test' }], groups: [] },
  }
  const namedTab = {
    filename: 'demo',
    path: 'workflows/demo.json',
    isTemporary: false,
    isModified: false,
    activeState: { nodes: [], groups: [] },
  }
  const blankApp = {
    graph: { _nodes: [], _groups: [], links: new Map(), setDirtyCanvas() {} },
    extensionManager: {
      workflow: {
        activeWorkflow: blankModifiedDraft,
      },
    },
  }
  assert.equal(isUntouchedBlank(blankApp, blankModifiedDraft), true)
  assert.equal(isUntouchedBlank(blankApp, nonEmptyDraft), false)
  assert.equal(isUntouchedBlank(blankApp, namedTab), false)
  assert.equal(isUntouchedBlank(blankApp, {
    ...blankModifiedDraft, activeState: undefined, initialState: { nodes: [], groups: [] },
  }), false, 'a background draft with only its initial state is unverified')
  assert.equal(isUntouchedBlank(blankApp, {
    ...blankModifiedDraft, initialState: nonEmptyDraft.activeState,
  }), false, 'clearing a populated draft is an edit')

  // Opening a modified tab must honor cancellation while its state loads.
  {
    const controller = new AbortController()
    const tab = {
      ...namedTab, isModified: true, initialState: namedTab.activeState, activeState: undefined,
      async load() { controller.abort() },
    }
    const app = {
      extensionManager: { workflow: {
        openWorkflows: [blankModifiedDraft, tab], activeWorkflow: blankModifiedDraft,
        isActive: item => item === blankModifiedDraft, getWorkflowByPath: () => tab,
      } },
      async loadGraphData() { assert.fail('the modified tab must not be overwritten') },
    }
    const options = { name: 'demo', failure: 'tab missing', sync: async () => true }
    await assert.rejects(mod.__ops.openCheckedWorkflow(app, { nodes: [] }, {
      ...options, signal: controller.signal,
    }), { name: 'AbortError' })
    await assert.rejects(mod.__ops.openCheckedWorkflow(app, { nodes: [] }, options), /no graph to load/)
  }

  // Edits during refresh can reach the tracker before or after loadGraphData.
  // Both the tool and the preview must recheck the old draft before closing it.
  for (const viaPreview of [false, true]) {
    const draft = structuredClone(blankModifiedDraft)
    const target = { ...namedTab }
    const closed = []
    const manager = {
      activeWorkflow: draft,
      openWorkflows: [draft, target],
      isActive(tab) { return tab === this.activeWorkflow },
      getWorkflowByPath: () => target,
      async closeWorkflow(tab) { closed.push(tab) },
    }
    const app = {
      extensionManager: { workflow: manager },
      graph: { _nodes: [], _groups: [] },
      async reloadNodeDefs() {
        await Promise.resolve()
        if (!viaPreview) {
          app.graph._nodes.push({ id: 1, type: 'SaveImage' })
          draft.activeState.nodes = app.graph._nodes
        }
      },
      async loadGraphData(data) {
        if (viaPreview) draft.activeState.groups.push({ title: 'Keep me' })
        manager.activeWorkflow = target
        app.graph._nodes = data.nodes
      },
    }
    const hooks = { name: 'demo', sync: async () => true, fit: async () => {}, failure: 'tab missing' }
    const load = viaPreview ? mod.__ops.openCheckedWorkflow : loadWorkflow
    await load(app, { nodes: [] }, hooks)
    assert.equal(manager.activeWorkflow, target)
    assert.deepEqual(closed, [], 'the previous draft acquired content during the load')
  }

  // A live-only edit must survive even if the change tracker is unavailable.
  {
    const app = {
      ...blankApp,
      graph: { _nodes: [], _groups: [] },
      async reloadNodeDefs() { app.graph._nodes.push({ id: 7 }) },
      async loadGraphData() { assert.fail('unrecorded changes must stay on the canvas') },
    }
    await assert.rejects(mod.__ops.applyWorkflowGraph(app, { nodes: [] }, namedTab), /draft changed/)
    assert.deepEqual(app.graph._nodes, [{ id: 7 }])
  }

  // loadWorkflow closes untouched blank draft even when isModified: true.
  {
    const closed = []
    const events = []
    const targetTab = { filename: 'starter', path: 'workflows/starter.json', isTemporary: false, isModified: false }
    const app = {
      graph: { _nodes: [], _groups: [], links: new Map(), setDirtyCanvas() {} },
      async loadGraphData(wf, _clean, _view, target) {
        app.graph._nodes = wf.nodes
        app.extensionManager.workflow.activeWorkflow = target ?? targetTab
      },
      extensionManager: {
        workflow: {
          activeWorkflow: blankModifiedDraft,
          openWorkflows: [blankModifiedDraft, targetTab],
          getWorkflowByPath: path => (path === 'workflows/starter.json' ? targetTab : null),
          async closeWorkflow(tab, opts) {
            events.push('close-start')
            await Promise.resolve()
            closed.push({ tab, opts })
            events.push('close')
          },
        },
      },
    }
    await loadWorkflow(app, { nodes: [{ id: 1, type: 'KSampler' }], links: [] }, {
      fit: async () => { events.push('fit') },
      sync: async () => { events.push('sync'); return true },
      name: 'starter',
    })
    assert.equal(closed.length, 1)
    assert.equal(closed[0].tab, blankModifiedDraft)
    assert.equal(closed[0].opts?.warnIfUnsaved, false, 'the untouched draft closes without asking again')
    assert.deepEqual(events, ['close-start', 'close', 'fit', 'sync'], 'the draft close finishes before the Host is synced')
  }

  // loadWorkflow leaves non-empty draft intact.
  {
    const closed = []
    const targetTab = { filename: 'starter', path: 'workflows/starter.json', isTemporary: false, isModified: false }
    const app = {
      graph: { _nodes: [{ id: 1, type: 'Test' }], _groups: [], links: new Map(), setDirtyCanvas() {} },
      async loadGraphData(wf, _clean, _view, target) {
        app.graph._nodes = wf.nodes
        app.extensionManager.workflow.activeWorkflow = target ?? targetTab
      },
      extensionManager: {
        workflow: {
          activeWorkflow: nonEmptyDraft,
          openWorkflows: [nonEmptyDraft, targetTab],
          getWorkflowByPath: path => (path === 'workflows/starter.json' ? targetTab : null),
          async closeWorkflow(tab, opts) { closed.push({ tab, opts }) },
        },
      },
    }
    await loadWorkflow(app, { nodes: [{ id: 2, type: 'KSampler' }], links: [] }, {
      fit: async () => {},
      sync: async () => true,
      name: 'starter',
    })
    assert.equal(closed.length, 0, 'non-empty draft must not be closed')
  }
}
