import { needsCpuMode } from './supervisor.js'

/**
 * One row of `comfyui_status.diagnostics`. `ok: false` names a broken layer and
 * carries the next step in `action`; `warn: true` with `ok: true` marks a layer
 * that works but is degraded.
 * @typedef {{ layer: string, ok: boolean, warn?: boolean, detail: string, action?: string }} DiagnosticRow
 */

/**
 * One row per layer between the model and a ComfyUI run, in request order.
 * Every fact here is already held by this Host; the helper sends nothing and
 * probes nothing. `warn` marks a layer that still works but is degraded — an
 * unreported frontend version, or a synced workflow without an API prompt.
 *
 * @param {{
 *   health: {ok: boolean, status: number, data: any, error?: string},
 *   origin: string,
 *   frontend: ReturnType<typeof import('./service.js').frontendReport>,
 *   state: import('./session-store.js').SessionState | undefined,
 *   persistenceFacts: {backend: string, reason?: string},
 *   serviceFacts: ReturnType<ReturnType<typeof import('./service.js').createServiceController>['snapshot']>,
 *   panelConnected: boolean, commandWaiting: boolean
 * }} facts
 * @returns {DiagnosticRow[]}
 */
export function layerDiagnostics({ health, origin, frontend, state, persistenceFacts, serviceFacts, panelConnected, commandWaiting }) {
  const upstreamOk = health.ok === true
  const synced = state !== undefined
  const hasPrompt = synced && state.prompt !== null && state.prompt !== undefined
  const supervised = serviceFacts.owned === true
  const starting = serviceFacts.state === 'starting' || serviceFacts.state === 'restarting'
  const failure = health.status > 0 ? `HTTP ${health.status}` : (health.error ?? 'no response')
  const pid = Number.isInteger(serviceFacts.pid) ? ` (pid ${serviceFacts.pid})` : ''
  const startAdvice = serviceFacts.remote
    ? 'This address is connection-only. Check ComfyUI where it runs and verify the upstream address.'
    : serviceFacts.state === 'failed' && serviceFacts.owned && serviceFacts.pid != null
      ? `The process is still running${pid}. Wait for it to respond or stop it before starting again.`
      : 'Start ComfyUI from the panel, or point upstream at a running server.'

  /** @type {DiagnosticRow} */
  const supervisor = serviceFacts.state === 'failed' || (!upstreamOk && serviceFacts.controllerError)
    ? {
        layer: 'supervisor',
        ok: false,
        detail: `ComfyUI failed to start: ${serviceFacts.controllerError ?? serviceFacts.lastError ?? 'the supervisor stopped restarting it'}.`,
        action: serviceFacts.owned && serviceFacts.pid != null ? startAdvice
          : serviceFacts.configured ? 'Check the profile supervise command, working directory and log.'
          : needsCpuMode(serviceFacts.lastError) && serviceFacts.settings?.cpuMode !== true
          ? 'This PyTorch has no CUDA or ROCm, so an NVIDIA or AMD GPU stays unused. Run on CPU in Settings starts it slowly. Install the CUDA build for NVIDIA or the ROCm build for AMD (https://docs.comfy.org/installation), then leave Run on CPU off.'
          : 'Check the configured ComfyUI directory and its log, then start it again from the panel.',
      }
    : starting
      ? {
          layer: 'supervisor',
          ok: true,
          detail: `The panel is bringing ComfyUI up (${serviceFacts.state})${pid}.`,
        }
      : upstreamOk
        ? {
            layer: 'supervisor',
            ok: true,
            detail: supervised && serviceFacts.state !== 'external'
              ? `The panel manages the ComfyUI process${pid}.`
              : 'ComfyUI answers on its own; the panel does not manage this process.',
          }
        : supervised
          ? {
              layer: 'supervisor',
              ok: false,
              detail: serviceFacts.state === 'running'
                ? `The panel-managed ComfyUI process is not answering${pid}.`
                : 'The panel manages ComfyUI, but it is not running.',
              action: serviceFacts.state === 'running'
                ? 'Restart ComfyUI from the panel, or check its log.'
                : 'Start ComfyUI from the panel.',
            }
          : {
              layer: 'supervisor',
              ok: false,
              detail: 'ComfyUI is not running and the panel is not managing it.',
              action: startAdvice,
            }

  return [
    {
      layer: 'upstream',
      ok: upstreamOk,
      detail: upstreamOk
        ? `Upstream ${origin} answered /system_stats with HTTP ${health.status}.`
        : `Upstream ${origin} did not answer /system_stats: ${failure}.`,
      ...(upstreamOk ? {} : { action: startAdvice }),
    },
    {
      layer: 'frontend',
      ok: frontend.status !== 'mismatch',
      ...(frontend.status === 'verified' ? {} : { warn: true }),
      detail: frontend.status === 'verified'
        ? `ComfyUI reports the verified frontend ${frontend.expected}.`
        : frontend.status === 'mismatch'
          ? `ComfyUI reports frontend ${frontend.installed}, but this panel was verified against ${frontend.expected}.`
          : upstreamOk
            ? `ComfyUI did not report a frontend version; this panel was verified against ${frontend.expected}.`
            : 'The frontend version is unknown until the upstream answers.',
      ...(frontend.status === 'mismatch'
        ? { action: `Install the ${frontend.expected} frontend, or update this plugin for ${frontend.installed}.` }
        : {}),
    },
    {
      layer: 'panel',
      ok: panelConnected,
      detail: panelConnected
        ? 'The ComfyUI panel is connected in this session.'
        : 'The ComfyUI panel is not connected in this session.',
      ...(panelConnected ? {} : { action: 'Return to ComfyUI and wait for Connected.' }),
    },
    {
      layer: 'commandChannel',
      // `connected` covers a 15 s freshness window, so a connected panel with
      // no parked poll is usually between long-polls; that is a warning, not
      // a fault. A panel that stops polling altogether drops out of
      // `connected` within the window and fails this row.
      ok: commandWaiting || panelConnected,
      ...(panelConnected && !commandWaiting ? { warn: true } : {}),
      detail: commandWaiting
        ? 'The panel is waiting for commands.'
        : panelConnected
          ? 'The panel is connected; no command long-poll is parked right now.'
          : 'No panel is waiting for commands.',
      ...(panelConnected
        ? {}
        : { action: 'Return to ComfyUI so it can take commands.' }),
    },
    {
      layer: 'storage',
      ok: persistenceFacts.backend === 'storage',
      detail: persistenceFacts.backend === 'storage'
        ? 'Session drafts persist in the dsh_comfyui storage domain.'
        : `Session drafts are kept in memory only (${persistenceFacts.reason ?? 'the storage domain is unavailable'}).`,
      ...(persistenceFacts.backend === 'storage'
        ? {}
        : { action: 'Fix the storage backend, or export the workflow to a file with comfyui_workflow_export.' }),
    },
    supervisor,
    {
      layer: 'workflow',
      ok: synced,
      ...(synced && !hasPrompt ? { warn: true } : {}),
      detail: !synced
        ? 'No workflow has synced in this session.'
        : hasPrompt
          ? `Workflow revision ${state.revision} is synced with an API prompt for ${Object.keys(state.prompt).length} nodes.`
          : `Workflow revision ${state.revision} is synced, but no API prompt is available to run it.`,
      ...(synced
        ? hasPrompt
          ? {}
          : { action: 'Wait for the panel to finish syncing, or re-open the workflow in the editor so app.graphToPrompt() returns a prompt.' }
        : { action: 'Return to ComfyUI and wait for the workflow to sync.' }),
    },
  ]
}
