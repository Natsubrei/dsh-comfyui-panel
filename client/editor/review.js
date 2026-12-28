/** One local undo point for the latest turn. Snapshots never enter tool receipts. */
import { projectGraph } from './graph-ops.js'
import { locateReviewNode } from './layout.js'
import { workflowNameFromEditor } from './names.js'
import { liveGraphSignature, restoreEditSnapshot, WorkflowChangedError } from './transaction.js'
import { reviewDiff } from './review-diff.js'
import { openCheckedWorkflow } from '../workflow-open.js'

function snapshot(app, signature = liveGraphSignature(app)) {
  const workflow = JSON.parse(signature)
  if (!Array.isArray(workflow?.nodes)) throw new WorkflowChangedError()
  return { workflow, project: projectGraph(app, true), signature }
}

const activeTab = app => app?.extensionManager?.workflow?.activeWorkflow ?? null

export function createEditReview({ sessionId, readApp, canEdit, sync, publish, showCanvas }) {
  let latest = null
  let busy = false
  let lifetime = new AbortController()

  function clear() {
    lifetime.abort()
    lifetime = new AbortController()
    latest = null
    publish(null)
  }

  // Capture the actual post-edit graph synchronously, before graphToPrompt or
  // the Host can yield to a hand edit. A rejected atomic batch leaves no diff.
  function begin(app, command) {
    const tab = activeTab(app)
    const turnId = command.turnId || command.id
    const { signal } = lifetime
    const before = snapshot(app, command.targetGraphSignature || undefined)
    return () => {
      if (signal.aborted || app !== readApp() || tab !== activeTab(app)) return
      const after = snapshot(app)
      if (before.signature === after.signature) return
      const prior = latest?.turnId === turnId && latest.app === app && latest.tab === tab ? latest : null
      // Never include intervening manual changes in the assistant's diff.
      const interrupted = !!prior && prior.after !== before.signature
      const base = interrupted ? before : prior?.base ?? before
      const changes = reviewDiff(base, after)
      const earlier = interrupted ? prior.changes : prior?.earlier ?? []
      const item = {
        turnId, app, tab, base, earlier, changes: [...earlier, ...changes], after: after.signature,
        original: prior?.original ?? before.workflow, conflict: interrupted || !!prior?.conflict,
      }
      if (!item.changes.length && !item.conflict && base.signature === after.signature) return clear()
      latest = item
      publish({
        sessionId, turnId, singleBatch: !command.turnId, name: workflowNameFromEditor(app), changes: item.changes, conflict: item.conflict,
        act: (action, id) => act(item, action, id),
      })
    }
  }

  async function act(item, action, id) {
    if (item !== latest || busy) return 'reviewBusy'
    if (action === 'keep') {
      clear()
      return 'reviewKept'
    }
    const { app, tab } = item
    const { signal } = lifetime
    const current = () => !signal.aborted && item === latest && app === readApp()
    const sameTab = () => current() && tab === activeTab(app)
    if (!current()) return 'editorNeeded'
    if (action === 'locate') {
      if (!sameTab()) return 'reviewTab'
      if (!locateReviewNode(app, id)) return 'reviewMissing'
      showCanvas()
      return null
    }
    if (action !== 'undo' && action !== 'copy') return 'reviewUnavailable'
    if (!canEdit()) return 'viewOnly'
    const copy = action === 'copy'
    const conflict = () => !tab || item.conflict || !sameTab() || liveGraphSignature(app) !== item.after
    busy = true
    try {
      if (!copy && conflict()) return 'reviewConflict'
      // A second window may have taken over since the last long poll.
      if (!await sync() || !current() || !canEdit()) return 'reviewNoSync'
      const workflow = structuredClone(item.original)
      if (copy) {
        await openCheckedWorkflow(app, workflow, {
          copy: true, preserveBlank: true, signal, failure: 'reviewCopyFailed',
          sync: () => current() && canEdit() && sync(),
        })
      } else {
        if (conflict()) return 'reviewConflict'
        let blocked = false
        const allowed = () => {
          if (current() && canEdit() && !conflict()) return true
          blocked = true
          return false
        }
        const restored = await restoreEditSnapshot(app, workflow, () => {
          if (!allowed()) throw new WorkflowChangedError()
        }, allowed)
        if (blocked || !current()) return 'reviewConflict'
        if (!await sync()) return 'reviewSyncFailed'
        if (!restored) return 'reviewUndoFailed'
      }
      if (!current()) return 'reviewBusy'
      clear()
      showCanvas()
      return copy ? 'reviewCopied' : 'reviewUndone'
    } catch {
      return copy ? 'reviewCopyFailed' : 'reviewUndoFailed'
    } finally {
      busy = false
    }
  }

  return { begin, clear, get busy() { return busy } }
}
