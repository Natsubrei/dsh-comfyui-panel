/**
 * Host smoke test. It exercises the proxy, the workflow/event bridges, the
 * session-scoped tools, persistence, and the process supervisor against mock
 * upstreams. It does not start a browser or a real ComfyUI.
 *
 * The checks live under test/host/, split by feature. This file stays the
 * entry point and runs them in their original order: state built by one step
 * (synced sessions, runs, settings, storage) is still there for the next.
 */
import { runRestoredSession, runGraphSync } from './host/graph-sync.mjs'
import { runProxy } from './host/proxy.mjs'
import { runRuns } from './host/runs.mjs'
import { runCancel } from './host/cancel.mjs'
import { runOutputs } from './host/outputs.mjs'
import { runLibraryMedia } from './host/library-media.mjs'
import { runMediaInspect } from './host/media-inspect.mjs'
import { runMediaTool } from './host/media-tool.mjs'
import { runRunTracking } from './host/run-tracking.mjs'
import { runEdit } from './host/edit.mjs'
import { runWorkflows } from './host/workflows.mjs'
import { runSessionLifecycle } from './host/session-lifecycle.mjs'
import { runPersistence } from './host/persistence.mjs'
import { runDesk } from './host/desk.mjs'
import { runService } from './host/service.mjs'
import { runRestoredHost } from './host/restored-host.mjs'
import { runSupervision } from './host/supervision.mjs'
import { runSeeds } from './host/seeds.mjs'
import { runConsistency } from './host/consistency.mjs'
import { runNodeInfo } from './host/node-info.mjs'
import { runOutputDeletion } from './host/output-deletion.mjs'
import { runOffline } from './host/offline.mjs'

await runRestoredSession()
await runProxy()
await runGraphSync()
await runRuns()
await runCancel()
await runOutputs()
await runLibraryMedia()
await runMediaInspect()
await runMediaTool()
await runRunTracking()
await runEdit()
await runWorkflows()
await runSessionLifecycle()
await runPersistence()
await runDesk()
await runService()
await runRestoredHost()
await runSupervision()
await runSeeds()
await runConsistency()
await runNodeInfo()
await runOutputDeletion()
await runOffline()
