/**
 * Optional ComfyUI process supervision.
 *
 * When `supervise.enabled` is true the Host starts ComfyUI itself and keeps it
 * alive, so reopening the panel does not wait for a cold boot and a crashed
 * backend comes back without a shell. An already-running external ComfyUI is
 * adopted instead of duplicated: the supervisor only spawns when the upstream
 * health probe fails.
 *
 * The child is owned by the plugin lifetime: unloading the plugin (or a Host
 * shutdown) stops it. A Host crash leaves the child behind — ComfyUI is a
 * long-lived server, not a request-scoped job — and the next start adopts it.
 */
import { execFileSync, spawn } from 'node:child_process'
import { closeSync, mkdirSync, openSync, readFileSync, readSync, statSync } from 'node:fs'
import { dirname } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

/** Whether a pid is still running, without signaling it. */
function alive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/**
 * A stable identity for one running process, so a reused pid is not signalled.
 * Linux exposes the start time in field 22 of `/proc/<pid>/stat`; macOS has no
 * `/proc`, so `ps` supplies the start timestamp. Platforms with neither return
 * null and fall back to pid-only handling.
 * @param {number} pid - the process to inspect.
 * @returns {string | null} an identity string, or null when unavailable.
 */
function readProcessIdentity(pid) {
  if (process.platform === 'linux') {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
      const close = stat.lastIndexOf(')')
      if (close === -1) return null
      // After the parenthesized command name, state is field 3 and starttime
      // (field 22) is the token at index 19.
      const starttime = stat.slice(close + 2).split(' ')[19]
      return typeof starttime === 'string' && starttime.length > 0 ? `linux:${starttime}` : null
    } catch {
      return null
    }
  }
  if (process.platform === 'darwin') {
    try {
      const started = execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], {
        encoding: 'utf8',
        timeout: 2000,
      }).trim()
      return started.length > 0 ? `darwin:${started}` : null
    } catch {
      return null
    }
  }
  return null
}

/** Default log file: inside the DSH home so it survives plugin reinstalls. */
export function defaultLogPath() {
  const home = process.env.DSH_HOME ?? `${process.env.HOME ?? '.'}/.dsh`
  return `${home}/comfyui/comfyui.log`
}

/**
 * How far back to look for the line that killed the process. The panel shows
 * that line, not this window: five restarts of ComfyUI logging bury it.
 */
const LOG_TAIL_BYTES = 65536

/** A Python exception line. The frames above it repeat on every restart. */
const EXCEPTION_LINE = /([A-Za-z_][\w.]*(?:Error|Exception|Interrupt)):\s+\S/

/**
 * Drop ComfyUI's ANSI color, including a `[32m` left behind when the ESC byte
 * was already lost. Routine log lines are not part of the failure.
 * @param {string} text - raw log text.
 * @returns {string} the same text without color sequences.
 */
function stripAnsi(text) {
  return String(text ?? '')
    .replace(/\u001b(?:\[[0-9;?]*[ -/]*[@-~]|\][^\u0007]*(?:\u0007|\u001b\\))/g, '')
    .replace(/\[\d+(?:;\d+)*m/g, '')
}

/**
 * The one line from a ComfyUI log that says why it stopped.
 *
 * The file holds a traceback, ANSI color, and every restart's INFO lines. The
 * panel and the model need the exception, not that transcript. A byte window
 * can start mid-word; that fragment is not a sentence.
 * @param {string} text - the log tail, not necessarily from the start of a line.
 * @param {boolean} [partial] - true when `text` begins after the first byte of the file.
 * @returns {string} the exception line, or the last line that is not routine logging.
 */
export function explainFailure(text, partial = false) {
  let lines = stripAnsi(text).replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')
  lines = lines.map(line => line.trim()).filter(line => line !== '')
  if (partial && lines.length > 1) lines.shift()
  for (let i = lines.length - 1; i >= 0; i--) {
    const match = EXCEPTION_LINE.exec(lines[i])
    if (match === null) continue
    const at = lines[i].lastIndexOf(`${match[1]}:`)
    return clip(at >= 0 ? lines[i].slice(at) : lines[i])
  }
  const routine = /^\[(?:INFO|DEBUG|WARNING)\]|^(?:INFO|DEBUG|WARNING)\b/i
  for (let i = lines.length - 1; i >= 0; i--) {
    if (routine.test(lines[i])) continue
    return clip(lines[i])
  }
  return ''
}

/**
 * @param {string} text - one log line.
 * @returns {string} the line as a single sentence, clipped.
 */
function clip(text) {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length <= 240 ? flat : `${flat.slice(0, 239)}…`
}

/**
 * Whether this PyTorch has neither CUDA nor ROCm. `--cpu` then starts ComfyUI
 * slowly and leaves the GPU idle, NVIDIA or AMD. It is not how an AMD card is
 * enabled: a ROCm build speaks `torch.cuda` and needs no extra flag. Out of
 * memory and other device faults are not this.
 * @param {string | null | undefined} text - a failure message or log line.
 * @returns {boolean}
 */
export function needsCpuMode(text) {
  return /not compiled with CUDA|Found no NVIDIA driver/i.test(String(text ?? ''))
}

/**
 * The tail of the supervisor log. Python tracebacks live in stderr, which the
 * supervisor redirects into this file.
 * @param {string} path - the log file.
 * @returns {{ text: string, partial: boolean }} the tail, and whether it starts mid-line.
 */
function readLogTail(path) {
  let fd = null
  try {
    const { size } = statSync(path)
    const start = Math.max(0, size - LOG_TAIL_BYTES)
    const length = size - start
    if (length <= 0) return { text: '', partial: false }
    fd = openSync(path, 'r')
    const buffer = Buffer.alloc(length)
    const bytes = readSync(fd, buffer, 0, length, start)
    return { text: buffer.subarray(0, bytes).toString('utf8'), partial: start > 0 }
  } catch {
    return { text: '', partial: false }
  } finally {
    if (fd !== null) closeSync(fd)
  }
}

/**
 * A start-failure message: what happened, the one log line that explains it,
 * and where to read more. Every path that latches `failed` builds it the same
 * way, so the panel renders one shape whichever failure it is shown.
 * @param {string} summary - the one-line reason.
 * @param {string} log - the log file the child wrote to.
 * @returns {string} the message the panel shows and the logger records.
 */
function failureMessage(summary, log) {
  const { text, partial } = readLogTail(log)
  const detail = explainFailure(text, partial)
  return `${summary}${detail === '' ? '' : `: ${detail}`}; see ${log}`
}

/**
 * Create the supervisor.
 * @param {object} options - the supervisor's collaborators.
 * @param options.config - normalized `supervise` config.
 * @param options.probe - resolves true when the upstream answers `/system_stats`.
 * @param options.logger - host logger.
 * @param [options.spawnChild] - process factory for isolated supervision tests.
 * @param [options.isAlive] - whether a pid is running; injectable for tests.
 * @param [options.kill] - signal sender; injectable for tests.
 * @param [options.processIdentity] - process identity reader; injectable for tests.
 * @param [options.stopGraceMs] - how long an adopted pid gets after SIGTERM.
 * @returns start/stop controls plus a status snapshot.
 */
export function createSupervisor({
  config,
  probe,
  logger,
  spawnChild = spawn,
  isAlive = alive,
  kill = (pid, signal) => process.kill(pid, signal),
  processIdentity = readProcessIdentity,
  stopGraceMs = 5000,
}) {
  const logPath = config.logPath ?? defaultLogPath()
  const status = {
    enabled: true,
    state: 'idle',
    pid: null,
    attached: false,
    restarts: 0,
    lastExit: null,
    lastError: null,
    startedAt: null,
    logPath,
  }
  let child = null
  let stopping = false
  let startTimer = null
  let monitorTimer = null
  let bootTimer = null
  let healthyMisses = 0
  let attachedIdentity = null

  const clearTimers = () => {
    if (startTimer !== null) {
      clearTimeout(startTimer)
      startTimer = null
    }
    if (monitorTimer !== null) {
      clearInterval(monitorTimer)
      monitorTimer = null
    }
    if (bootTimer !== null) {
      clearInterval(bootTimer)
      bootTimer = null
    }
  }

  // Detaching must also invalidate probes already waiting for the server.
  const cancel = () => {
    stopping = true
    clearTimers()
  }

  const schedule = (delayMs, action) => {
    if (startTimer !== null) clearTimeout(startTimer)
    startTimer = setTimeout(() => {
      startTimer = null
      action()
    }, delayMs)
  }

  const restart = () => {
    if (stopping) return
    if (status.restarts >= config.maxRestarts) {
      status.state = 'failed'
      status.lastError = failureMessage(
        `ComfyUI exited ${status.restarts} times (last code ${status.lastExit?.code ?? 'null'})`,
        logPath,
      )
      logger?.warn(`dsh-comfyui: ${status.lastError}`)
      keepProbing()
      return
    }
    status.restarts += 1
    status.state = 'restarting'
    logger?.warn(`dsh-comfyui: restarting ComfyUI in ${config.restartDelayMs}ms (attempt ${status.restarts}/${config.maxRestarts})`)
    schedule(config.restartDelayMs, () => { void launch() })
  }

  const monitor = () => {
    if (stopping || monitorTimer !== null) return
    const timer = setInterval(() => {
      void (async () => {
        if (stopping) return
        const healthy = await probe().catch(() => false)
        if (stopping || monitorTimer !== timer) return
        if (healthy) {
          healthyMisses = 0
          if (status.state === 'starting') status.state = child === null ? 'external' : 'running'
          else if (status.state === 'failed' || status.state === 'stopped' || status.state === 'restarting') {
            status.state = child === null ? 'external' : 'running'
            status.restarts = 0
            // The latch is cleared: the failure it describes is history now.
            // The controller's snapshot() also clears this on a healthy read,
            // so the panel never shows a stale failure even between probes.
            status.lastError = null
          }
          return
        }
        // The restart budget is spent; a later healthy probe adopts again.
        if (status.state === 'failed') return
        if (child === null) {
          // An adopted server went away, or the first probe found nothing:
          // take ownership and bring one up after a short grace period, so a
          // single slow probe does not race a healthy generation. An adopted
          // pid that is still alive is not replaced: it is busy or its health
          // is flapping, and spawning a second ComfyUI would fight over the
          // port and lose the original process.
          healthyMisses += 1
          if (healthyMisses >= 3) {
            healthyMisses = 0
            if (status.attached && status.pid != null && isAlive(status.pid)) {
              logger?.warn(`dsh-comfyui: adopted ComfyUI pid ${status.pid} is alive but not answering health probes; not starting another`)
              return
            }
            void launch()
          }
          return
        }
        healthyMisses += 1
        if (healthyMisses >= 3) {
          healthyMisses = 0
          logger?.warn('dsh-comfyui: ComfyUI stopped answering health probes; restarting it')
          child.kill('SIGTERM')
        }
      })()
    }, config.probeIntervalMs)
    monitorTimer = timer
    monitorTimer.unref?.()
  }

  /**
   * Keep the monitor running after a start failure. A server that answers
   * later — a slow cold start, a manually launched ComfyUI — must clear the
   * latch, or the panel reports "start failed" while a server is healthy.
   */
  const keepProbing = () => { monitor() }

  /**
   * Poll health every second until the fresh child answers or the budget runs
   * out. A ComfyUI cold start takes seconds to tens of seconds; the panel shows
   * its own boot progress meanwhile.
   */
  const waitForHealthy = () => {
    if (bootTimer !== null) return
    const deadline = Date.now() + config.startTimeoutMs
    const timer = setInterval(() => {
      void (async () => {
        if (stopping) return
        const healthy = await probe().catch(() => false)
        if (stopping || bootTimer !== timer) return
        if (healthy) {
          clearInterval(bootTimer)
          bootTimer = null
          healthyMisses = 0
          status.state = 'running'
          status.startedAt = Date.now()
          monitor()
          return
        }
        if (Date.now() > deadline) {
          clearInterval(bootTimer)
          bootTimer = null
          status.state = 'failed'
          status.lastError = failureMessage(
            `ComfyUI did not answer /system_stats within ${config.startTimeoutMs}ms`,
            logPath,
          )
          logger?.warn(`dsh-comfyui: ${status.lastError}`)
          keepProbing()
        }
      })()
    }, 1000)
    bootTimer = timer
    bootTimer.unref?.()
  }

  const launch = async () => {
    if (stopping || child !== null) return
    // Boot probes are the only monitor until this particular child is ready.
    clearTimers()
    let log = null
    try {
      mkdirSync(dirname(logPath), { recursive: true })
      log = openSync(logPath, 'a')
    } catch (error) {
      logger?.warn(`dsh-comfyui: cannot open ${logPath}: ${String(error)}`)
    }
    status.state = 'starting'
    status.lastError = null
    let proc
    try {
      proc = spawnChild(config.command, config.args, {
        cwd: config.cwd,
        env: { ...process.env, ...config.env },
        stdio: ['ignore', log ?? 'ignore', log ?? 'ignore'],
      })
    } catch (error) {
      if (log !== null) closeSync(log)
      status.state = 'failed'
      status.lastError = error instanceof Error ? error.message : String(error)
      logger?.error(`dsh-comfyui: could not start ComfyUI: ${status.lastError}`)
      keepProbing()
      return
    }
    if (log !== null) closeSync(log)
    child = proc
    // A spawned child is owned again, even when the pid it replaces was only
    // adopted: unload must stop what this plugin started, and nothing else.
    status.attached = false
    attachedIdentity = null
    status.pid = proc.pid ?? null
    status.state = 'starting'
    logger?.info(`dsh-comfyui: started ComfyUI pid ${proc.pid} (log ${logPath})`)
    proc.once('error', error => {
      if (stopping || child !== proc) return
      status.lastError = error instanceof Error ? error.message : String(error)
      logger?.error(`dsh-comfyui: ComfyUI process error: ${status.lastError}`)
      // A spawn failure (no pid) never emits 'exit'; report it instead of
      // waiting out the boot budget on a process that does not exist.
      if (proc.pid === undefined) {
        child = null
        status.pid = null
        status.state = 'failed'
        status.lastExit = { code: null, signal: null, at: Date.now() }
        clearTimers()
        keepProbing()
      }
    })
    proc.once('exit', (code, signal) => {
      if (child !== proc) return
      child = null
      status.pid = null
      status.startedAt = null
      clearTimers()
      status.lastExit = { code, signal, at: Date.now() }
      if (stopping) {
        status.state = 'stopped'
        return
      }
      logger?.warn(`dsh-comfyui: ComfyUI exited (code ${code ?? 'null'}, signal ${signal ?? 'none'})`)
      restart()
    })
    waitForHealthy()
  }

  /** Terminate an adopted pid, escalating to SIGKILL when it outlives the grace. */
  const stopAttached = async pid => {
    const forget = () => {
      attachedIdentity = null
      status.pid = null
      status.startedAt = null
      status.attached = false
      status.state = 'stopped'
    }
    const stillAdopted = () => attachedIdentity === null || processIdentity(pid) === attachedIdentity
    if (!stillAdopted()) {
      logger?.warn(`dsh-comfyui: pid ${pid} is no longer the adopted ComfyUI process; not signalling it`)
      forget()
      return
    }
    try {
      kill(pid, 'SIGTERM')
    } catch {
      // Gone between adoption and now.
    }
    const deadline = Date.now() + stopGraceMs
    while (Date.now() < deadline && isAlive(pid)) await delay(100)
    if (isAlive(pid)) {
      if (!stillAdopted()) {
        logger?.warn(`dsh-comfyui: pid ${pid} is no longer the adopted ComfyUI process; not signalling it`)
        forget()
        return
      }
      try {
        kill(pid, 'SIGKILL')
      } catch {
        // Exited while the SIGKILL was in flight.
      }
    }
    forget()
  }

  return {
    /** Unload monitoring without signalling a process we only adopted. */
    cancel,
    /**
     * Begin supervising. A healthy port that this supervisor did not spawn is
     * left external; the controller adopts a checkout it may stop before
     * calling this. Otherwise a child is started and the probe has to answer
     * before the state is `running`.
     */
    async start() {
      if (stopping || child !== null || status.attached) return
      const healthy = await probe().catch(() => false)
      if (stopping || child !== null || status.attached) return
      if (healthy) {
        if (status.state === 'running') return
        status.state = 'external'
        logger?.info(`dsh-comfyui: ComfyUI is already running upstream; supervising it in place`)
        monitor()
        return
      }
      await launch()
    },
    /**
     * Adopt a ComfyUI that is already listening but was not spawned here — a
     * reloaded plugin finding its own surviving child, or a checkout the user
     * started by hand. The caller is responsible for checking that the pid
     * really serves this checkout before attaching; from then on Stop and
     * Restart control it like any spawned child.
     */
    attach(pid) {
      if (stopping || child !== null || status.state === 'running') return { ...status }
      attachedIdentity = processIdentity(pid)
      status.pid = pid
      status.attached = true
      status.startedAt = Date.now()
      status.state = 'running'
      logger?.info(`dsh-comfyui: adopted running ComfyUI pid ${pid}`)
      monitor()
      return { ...status }
    },
    /** Stop the owned child, or the adopted pid, and every timer. Idempotent. */
    async stop() {
      cancel()
      if (child === null) {
        if (status.pid !== null) await stopAttached(status.pid)
        else status.state = status.state === 'failed' ? 'failed' : 'stopped'
        return
      }
      const proc = child
      await new Promise(resolve => {
        const force = setTimeout(() => {
          proc.kill('SIGKILL')
          resolve()
        }, 5000)
        force.unref?.()
        proc.once('exit', () => {
          clearTimeout(force)
          resolve()
        })
        proc.kill('SIGTERM')
      })
      child = null
      status.pid = null
      status.state = 'stopped'
    },
    /** Current supervisor status for `comfyui_status`. */
    snapshot() {
      return { ...status }
    },
  }
}
