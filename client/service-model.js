/** Server lifecycle, toolbar and overlay decisions as pure functions. */

// An unresponsive process can still have an editable, unsaved graph.
export function probeMissed(service) {
  return service?.state === 'running' && service.health === false
}

export function shouldReloadEditor(previous, current, hasEditor) {
  if (previous?.health !== false || current.health !== true) return false
  return !hasEditor || !probeMissed(previous) || previous.pid !== current.pid
}

/** A timed-out boot can still have a live child. */
export function timedOutProcess(service) {
  return service?.state === 'failed' && service.owned === true && service.pid != null
}

/** Merge only user edits, so late storage recovery can still fill untouched fields. */
export function serviceForm(service, edits) {
  const saved = service?.settings
  const defaults = {
    cwd: saved?.cwd ?? service?.detected ?? '', inputDir: saved?.inputDir ?? '', outputDir: saved?.outputDir ?? '',
    autoStart: saved?.autoStart === true, cpuMode: saved?.cpuMode === true,
  }
  const values = { ...defaults, ...edits }
  const dirty = Object.keys(edits).some(key => values[key] !== defaults[key])
  const editable = !!service && !service.remote && !service.configured
  return { values, dirty, editable, needsSave: editable && (dirty || !saved) }
}

/** Keep the toolbar status and the server controls on Settings in sync. */
export function barPlan({ status, service, busy = false, dir = '', t }) {
  const known = service !== null && service !== undefined
  const healthy = known && service.health === true
  const owned = known && service.owned === true
  const state = known ? service.state : null
  const pid = known && service.pid !== null && service.pid !== undefined ? String(service.pid) : ''
  const starting = state === 'starting' || state === 'restarting'
  const failed = state === 'failed'
  const checking = probeMissed(service)
  const needDir = String(dir).trim() === ''

  // A dead ComfyUI keeps its last bridge state until the iframe reloads, so
  // the backend leads: the bridge is only appended when the two disagree.
  let tone = 'idle'
  let label = t('barUnknown')
  let chipTitle = ''
  if (known && starting) {
    tone = 'warn'
    label = t('barStarting')
    chipTitle = t('serverStarting')
  } else if (known && failed) {
    tone = 'error'
    label = t('barFailed')
    chipTitle = t(timedOutProcess(service) ? 'serverTimeoutLive' : 'serverStartFailed')
  } else if (checking) {
    tone = 'warn'
    chipTitle = t('serverChecking')
  } else if (healthy) {
    // The server is up, so the bar says so. Whether the embedded editor has
    // exposed its API yet is the stage's business — it is already on screen
    // with its own clock — and "running · connecting" read as if the server
    // were the thing still connecting.
    tone = status === 'error' ? 'error' : 'ok'
    label = owned ? t('barRunning') : t('barExternal')
    chipTitle = owned
      ? t('serverRunning').replace('{{pid}}', pid === '' ? '?' : pid)
      : t('serverExternal')
    if (status === 'error') label = `${label} · ${t('error')}`
  } else if (known) {
    label = t(service.remote ? 'barDisconnected' : 'barStopped')
    chipTitle = service.remote ? t('remoteUnavailable') : needDir && !service.configured ? t('serverPick') : t('notRunning')
  }

  // One fixed set of controls, always in the same order and always present:
  // what changes is whether a button can be pressed, never whether it is
  // there, so controls stay in place under the pointer.
  const canStart = known && !service.remote && !busy && !healthy && !starting && !checking && !timedOutProcess(service) && (!needDir || service.configured)
  const canStop = known && !service.remote && owned && !busy && (state === 'running' || starting || timedOutProcess(service))
  const whyNotStart = () => {
    if (!known) return t('barUnknown')
    if (busy) return t('serverBusy')
    if (starting) return t('serverStarting')
    if (checking || timedOutProcess(service)) return chipTitle
    if (service.remote) return t('serverRemoteHint')
    if (healthy) return owned ? t('serverAlreadyRunning') : t('serverNotOwned')
    return t('serverPick')
  }
  const whyNotStop = () => {
    if (!known) return t('barUnknown')
    if (busy) return t('serverBusy')
    // A live server this plugin does not own, including `state: 'external'`.
    // A dead one still says nothing is running, even if the last snapshot
    // was external: the pid can outlive the process.
    if (healthy && !owned) return t('serverNotOwned')
    if (state === 'running') return t('serverNotOwned')
    return t('serverStopped')
  }
  const actions = /** @type {const} */ ([
    {
      action: 'start',
      label: t('serverStart'),
      disabled: !canStart,
      title: canStart ? t('serverStart') : whyNotStart(),
    },
    {
      action: 'stop',
      label: t('serverStop'),
      disabled: !canStop,
      title: canStop ? t('serverStop') : whyNotStop(),
    },
  ])

  return { tone, label, chipTitle, actions, healthy, owned }
}

// A ComfyUI that never hands over `comfyAPI.app` looks exactly like a slow
// one, so the spinner turns into an explanation with a way out after this.
const EDITOR_STALL_SECONDS = 45

/** Mirror `needsCpuMode` in server/supervisor.js without bundling Node dependencies. */
const CUDA_UNAVAILABLE = /not compiled with CUDA|Found no NVIDIA driver/i
const FAILURE_EXCEPTION = /([A-Za-z_][\w.]*(?:Error|Exception|Interrupt)):\s+\S/
const ROUTINE_LOG = /^\[(?:INFO|DEBUG|WARNING)\]|^(?:INFO|DEBUG|WARNING)\b/i

/**
 * Whether this PyTorch has neither CUDA nor ROCm. CPU mode then starts
 * ComfyUI slowly and leaves an NVIDIA or AMD GPU idle. Out-of-memory and
 * other device faults are not this.
 * @param {string | null | undefined} text - a failure message or log line.
 * @returns {boolean}
 */
export function needsCpuMode(text) {
  return CUDA_UNAVAILABLE.test(String(text ?? ''))
}

/**
 * What the failure card shows. A supervisor log is a traceback plus every
 * restart's INFO lines; the card keeps the exit summary and the exception,
 * and drops ANSI color, a word sliced in half, and the rest.
 * @param {string} error - lastError, with the log path already removed.
 * @returns {string}
 */
export function presentFailure(error) {
  const text = String(error ?? '')
    .replace(/\u001b(?:\[[0-9;?]*[ -/]*[@-~]|\][^\u0007]*(?:\u0007|\u001b\\))/g, '')
    .replace(/\[\d+(?:;\d+)*m/g, '')
    .trim()
  if (text === '') return ''
  const lines = text.split('\n').map(line => line.trim()).filter(line => line !== '')
  if (lines.length === 0) return ''
  let reason = ''
  for (let i = lines.length - 1; i >= 0; i--) {
    const match = FAILURE_EXCEPTION.exec(lines[i])
    if (match === null) continue
    const at = lines[i].lastIndexOf(`${match[1]}:`)
    reason = (at >= 0 ? lines[i].slice(at) : lines[i]).replace(/\s+/g, ' ').trim()
    break
  }
  if (reason !== '') {
    const summary = lines[0].replace(/\s+/g, ' ').trim()
    const head = summary.includes(':') ? summary.slice(0, summary.indexOf(':')).trim() : ''
    if (/^ComfyUI (exited|did not answer)\b/.test(head)) return `${head}: ${reason}`
    return reason.length > 280 ? `${reason.slice(0, 279)}…` : reason
  }
  if (text.length <= 280 && lines.length <= 4) return lines.join('\n')
  const kept = lines.filter(line => line.length >= 4 && !ROUTINE_LOG.test(line))
  const chosen = (kept.length > 0 ? kept : lines).slice(-2).join('\n')
  return chosen.length > 280 ? `${chosen.slice(0, 279)}…` : chosen
}

/**
 * The next step when a start failed for lack of CUDA, or '' when CPU mode
 * is already on or this failure is something else.
 * @param {{ settings?: { cpuMode?: boolean }, lastError?: string | null } | null | undefined} service - the supervisor snapshot.
 * @param {(key: string) => string} t - the locale.
 * @param {string} key - which sentence: the card points at Settings, the settings page points at the checkbox.
 * @returns {string}
 */
export function cpuModeFix(service, t, key) {
  if (service?.settings?.cpuMode === true) return ''
  if (!needsCpuMode(service?.lastError)) return ''
  return t(key)
}

/**
 * Which full-stage overlay the editor area shows, if any.
 *
 * Order is the fix for a panel that spun forever: while ComfyUI is stopped
 * the embedded frontend can never finish booting, so `status` stays
 * `'loading'` and a status-only rule painted a spinner over the whole tab.
 * The server snapshot leads, and the bridge status only decides what to say
 * while the server is believed to be up.
 */
export function overlayPlan({ status, service, bootSeconds = 0, dir = '', t }) {
  const known = service !== null && service !== undefined
  const state = known ? service.state : null
  const starting = state === 'starting' || state === 'restarting'
  const needDir = !service?.configured && String(dir ?? '').trim() === ''
  const idle = { stage: 'none', title: '', hint: '', seconds: 0, canStart: false, needDir, dir: '' }
  // Keep the editor usable during a missed probe on a running process.
  // `=== false`, not `!healthy`: a snapshot without a health field (an older
  // Host) must fall through to the spinner, not claim the server is down.
  if (known && service.health === false && !starting && !probeMissed(service)) {
    if (service.remote) return { ...idle, stage: 'stopped', origin: service.origin, title: t('remoteUnavailable'), hint: t('serverRemoteHint'), needDir: false }
    const failed = state === 'failed' || !!service.controllerError
    const error = failed ? String(service.controllerError || service.lastError || '').trim() : ''
    const log = failed && typeof service.logPath === 'string' ? service.logPath.trim() : ''
    // Keep compatibility with supervisor snapshots that append the log to the error.
    const suffix = `; see ${log}`
    const summary = log !== '' && error.endsWith(suffix) ? error.slice(0, -suffix.length) : error
    const shown = presentFailure(summary)
    const hint = failed
      ? shown || (log === '' ? '' : t('serverStartFailedHint'))
      : t(needDir ? 'notRunningPick' : 'notRunningHint')
    return {
      stage: 'stopped', failed, hint, log, origin: needDir ? service.origin : undefined,
      cpuHint: failed ? cpuModeFix(service, t, 'serverCpuModeFix') : '',
      title: failed ? t('serverStartFailed') : t('notRunning'),
      seconds: 0,
      canStart: !needDir && !timedOutProcess(service) && !service.controllerError,
      needDir,
      dir: failed ? '' : String(dir ?? '').trim(),
    }
  }
  if (starting) {
    return { stage: 'starting', title: t('serverStarting'), hint: '', seconds: bootSeconds, canStart: false, needDir, dir: '' }
  }
  if (status !== 'loading') return idle
  if (bootSeconds >= EDITOR_STALL_SECONDS) {
    return {
      stage: 'stalled',
      title: t('editorStalled'),
      hint: t('editorStalledHint'),
      seconds: bootSeconds,
      canStart: false,
      needDir,
      dir: '',
    }
  }
  return { stage: 'loading', title: t('editorLoading'), hint: '', seconds: bootSeconds, canStart: false, needDir, dir: '' }
}

/**
 * How often the bar re-reads the Host's server status.
 *
 * A start is the one transition the panel cannot see any other way, and the
 * supervisor flips `starting` to `running` within a second of its probe, so
 * the usual cadence would leave "Starting ComfyUI…" on screen long after
 * the editor is usable. Once the server is up only a crash changes the
 * answer, and a server the user stopped outside the panel has no supervisor
 * watching it: the poll is the only notice, so ten seconds keeps the badge
 * from lingering on a dead server. A missing or unhealthy probe stays fast,
 * because that is exactly when the panel has something to show.
 *
 * @param {{ state?: string, health?: boolean } | null} service - last snapshot, or null before the first read.
 * @returns {number} poll interval in milliseconds.
 */
export function servicePollMs(service) {
  if (service === null || service === undefined) return 5000
  if (service.state === 'starting' || service.state === 'restarting') return 1000
  return service.health === true ? 10000 : 5000
}
