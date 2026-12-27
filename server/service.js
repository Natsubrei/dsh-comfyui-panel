/**
 * Panel-managed ComfyUI process control.
 *
 * The plugin is self-contained: it can adopt, start, restart, and stop ComfyUI
 * from the panel without editing the DSH profile configuration. Settings are
 * limited to the ComfyUI directory and an auto-start flag — the executable and
 * arguments are derived from that directory and the configured upstream port,
 * so the panel cannot be turned into an arbitrary command runner.
 *
 * Advanced setups (custom command, arguments, timing) still use the plugin's
 * `supervise` config block. When enabled it owns the launch plan for the
 * lifetime of the plugin. Remote and proxied upstreams are connection-only.
 */
import { execFile } from 'node:child_process'
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, posix, resolve, win32 } from 'node:path'
import { createSupervisor, defaultLogPath } from './supervisor.js'

/** Whether a directory looks like a ComfyUI checkout (`main.py` at its root). */
export function isComfyUiDir(directory) {
  if (typeof directory !== 'string' || directory.length === 0) return false
  try {
    if (!statSync(directory).isDirectory()) return false
    return existsSync(join(directory, 'main.py'))
  } catch {
    return false
  }
}

/**
 * The checkout a folder stands for.
 *
 * A portable Windows build is unzipped as one folder holding `ComfyUI/` and
 * `python_embeded/`, and that outer folder is what the user sees and picks. The
 * checkout is the directory inside it; accepting only the inner one made the
 * obvious choice fail with "does not contain main.py".
 * @param {string} directory - what the settings field holds.
 * @param {{ isCheckout?: (directory: string) => boolean }} [options] - override for tests.
 * @returns {string | null} the checkout, or null when neither level has `main.py`.
 */
export function checkoutDir(directory, { isCheckout = isComfyUiDir } = {}) {
  if (typeof directory !== 'string' || directory.length === 0) return null
  if (isCheckout(directory)) return directory
  const nested = join(directory, 'ComfyUI')
  return isCheckout(nested) ? nested : null
}

/**
 * The path flavor of a named platform.
 *
 * A function that answers "where does that platform keep this file" must build
 * the path the way that platform does. The Host's own `join` does not: run on
 * Windows, it would turn a Linux home into a backslash path.
 * @param {string} platform - `process.platform`.
 * @returns {typeof posix} that platform's path flavor.
 */
function pathFor(platform) {
  return platform === 'win32' ? win32 : posix
}

/**
 * Where comfy-cli keeps `config.ini`. These are its own paths
 * (`comfy_cli/constants.py`, `DEFAULT_CONFIG`), not ones this plugin invented.
 * @param {string} home - the user's home directory.
 * @param {string} platform - `process.platform`.
 * @returns {string} the config file.
 */
export function comfyCliConfigPath(home, platform) {
  const p = pathFor(platform)
  if (platform === 'win32') return p.join(home, 'AppData', 'Local', 'comfy-cli', 'config.ini')
  if (platform === 'darwin') return p.join(home, 'Library', 'Application Support', 'comfy-cli', 'config.ini')
  return p.join(home, '.config', 'comfy-cli', 'config.ini')
}

/**
 * The single directory comfy-cli creates when nobody names one
 * (`DEFAULT_COMFY_WORKSPACE`). Linux is `~/comfy/ComfyUI`; macOS and Windows
 * are `~/Documents/comfy/ComfyUI`.
 * @param {string} home - the user's home directory.
 * @param {string} platform - `process.platform`.
 * @returns {string} that directory.
 */
export function comfyCliDefaultInstall(home, platform) {
  const p = pathFor(platform)
  if (platform === 'win32' || platform === 'darwin') return p.join(home, 'Documents', 'comfy', 'ComfyUI')
  return p.join(home, 'comfy', 'ComfyUI')
}

/**
 * The workspaces a comfy-cli `config.ini` records, in its own preference:
 * `default_workspace` (what `comfy set-default` saved), then `recent_workspace`
 * (the last launch). A missing key, a blank value, and a malformed line are
 * skipped; the file is configparser's `key = value` shape.
 * @param {string} text - the file, or `''` when it cannot be read.
 * @returns {string[]} absolute-looking values, default first.
 */
export function comfyCliWorkspaces(text) {
  /** @type {Record<string, string>} */
  const found = {}
  if (typeof text !== 'string') return []
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (line === '' || line.startsWith('#') || line.startsWith(';') || line.startsWith('[')) continue
    const eq = line.indexOf('=')
    if (eq < 1) continue
    const key = line.slice(0, eq).trim()
    const value = line.slice(eq + 1).trim()
    if ((key === 'default_workspace' || key === 'recent_workspace') && value !== '') found[key] = value
  }
  return [found.default_workspace, found.recent_workspace].filter(value => typeof value === 'string')
}

/**
 * The checkout to pre-fill when the user has not saved one. Saved settings
 * always win over this; this only runs while `settings` is null.
 *
 * The order is what the official tools already record, never a list of folders
 * this plugin hopes for: `COMFYUI_HOME`, then comfy-cli's `default_workspace`,
 * then its `recent_workspace`, then the one directory comfy-cli itself
 * installs into. The first that contains `main.py` wins. ComfyUI Desktop does
 * not publish a path file — it asks once — so there is nothing of its to read.
 * @param {{ env?: NodeJS.ProcessEnv, home?: string, platform?: string, isCheckout?: (directory: string) => boolean, readText?: (path: string) => string }} [options] - overrides for tests. Omitted, it reads this machine.
 * @returns {{ cwd: string | null, candidates: string[] }} the chosen directory and everything that was considered.
 */
export function discoverComfyUi({
  env = process.env,
  home = homedir(),
  platform = process.platform,
  isCheckout = isComfyUiDir,
  readText = path => {
    try {
      return readFileSync(path, 'utf8')
    } catch {
      return ''
    }
  },
} = {}) {
  const p = pathFor(platform)
  const candidates = []
  if (typeof env.COMFYUI_HOME === 'string' && env.COMFYUI_HOME.length > 0) {
    candidates.push(p.resolve(env.COMFYUI_HOME))
  }
  for (const recorded of comfyCliWorkspaces(readText(comfyCliConfigPath(home, platform)))) {
    if (p.isAbsolute(recorded)) candidates.push(p.resolve(recorded))
  }
  candidates.push(comfyCliDefaultInstall(home, platform))
  for (const candidate of candidates) {
    if (isCheckout(candidate)) return { cwd: p.resolve(candidate), candidates }
  }
  return { cwd: null, candidates }
}

/** The ComfyUI frontend build this panel was verified against. */
export const VERIFIED_FRONTEND = '1.61.13'

/**
 * The interpreter the panel will spawn for a checkout.
 *
 * Portable Windows builds keep their interpreter beside the checkout rather
 * than inside it: `ComfyUI_windows_portable/ComfyUI/main.py` next to
 * `ComfyUI_windows_portable/python_embeded/python.exe`. A checkout's own venv
 * still wins.
 * @param {string} cwd - the ComfyUI directory.
 * @param {{ exists: (path: string) => boolean, platform: string }} options - filesystem and platform, so a test does not depend on this machine.
 * @returns {string} an absolute venv or portable interpreter, or `python` / `python3` on `PATH`.
 */
export function pythonCommand(cwd, { exists, platform }) {
  const candidates = platform === 'win32'
    ? [join(cwd, '.venv', 'Scripts', 'python.exe'), join(dirname(cwd), 'python_embeded', 'python.exe')]
    : [join(cwd, '.venv', 'bin', 'python')]
  for (const candidate of candidates) {
    if (exists(candidate)) return candidate
  }
  return platform === 'win32' ? 'python' : 'python3'
}

/**
 * Whether a command is the interpreter a portable Windows build ships.
 * @param {string} command - what `pythonCommand` returned.
 * @returns {boolean} true for the `python_embeded` beside a checkout.
 */
export function isPortable(command) {
  return command.includes('python_embeded')
}

/**
 * The working directory named by `lsof -Fn` output.
 * @param {string} listing - stdout of `lsof -a -p <pid> -d cwd -Fn`.
 * @returns {string | null} the path, or null when the listing does not name one.
 */
export function cwdFromLsof(listing) {
  if (typeof listing !== 'string') return null
  for (const line of listing.split('\n')) {
    if (line.startsWith('n') && line.length > 1) return line.slice(1)
  }
  return null
}

/**
 * Whether two directories are the same checkout after resolving symlinks.
 * @param {string | null} actual - a process working directory.
 * @param {string} directory - the configured ComfyUI checkout.
 * @returns {boolean} true when both exist and resolve to the same path.
 */
export function checkoutMatches(actual, directory) {
  if (typeof actual !== 'string' || actual.length === 0) return false
  if (typeof directory !== 'string' || directory.length === 0) return false
  try {
    return realpathSync(actual) === realpathSync(directory)
  } catch {
    return false
  }
}

/**
 * Read the installed frontend version from a `/system_stats` body.
 * Older ComfyUI builds omit the field; a commit hash is not a version.
 * @param {any} data - decoded `/system_stats` JSON, or null when the probe failed.
 * @returns {string | null} the installed `comfyui-frontend-package` version.
 */
export function installedFrontendVersion(data) {
  const system = data?.system
  if (system === null || typeof system !== 'object') return null
  const packages = system.comfy_package_versions
  if (Array.isArray(packages)) {
    const found = packages.find(pkg => pkg !== null && typeof pkg === 'object' && pkg.name === 'comfyui-frontend-package')
    if (typeof found?.installed === 'string' && /^\d+\.\d+\.\d+/.test(found.installed)) return found.installed
  }
  if (typeof system.comfyui_frontend_version === 'string' && /^\d+\.\d+\.\d+/.test(system.comfyui_frontend_version)) {
    return system.comfyui_frontend_version
  }
  return null
}

/**
 * Compare an upstream `/system_stats` body with the frontend this panel was verified against.
 * A missing version is not a mismatch.
 * @param {any} data - decoded `/system_stats` JSON, or null.
 * @returns {{ status: 'verified' | 'mismatch' | 'unreported', installed: string | null, expected: string, warning: string | null }} the report the panel and `comfyui_status` share. `unreported` means the upstream did not name a version; it is not a mismatch.
 */
export function frontendReport(data) {
  const installed = installedFrontendVersion(data)
  if (installed === null) {
    return { status: 'unreported', installed: null, expected: VERIFIED_FRONTEND, warning: null }
  }
  if (installed === VERIFIED_FRONTEND) {
    return { status: 'verified', installed, expected: VERIFIED_FRONTEND, warning: null }
  }
  return {
    status: 'mismatch',
    installed,
    expected: VERIFIED_FRONTEND,
    warning: `ComfyUI frontend ${installed} is not the verified ${VERIFIED_FRONTEND}. The panel may miss runs, edits, or the graph.`,
  }
}

/**
 * The working directory to compare with the checkout.
 * A `/proc` answer is authoritative, including a mismatch. `lsof` is only the fallback when `/proc` cannot name one.
 * @param {string | null} procCwd - realpath of `/proc/<pid>/cwd`, or null.
 * @param {string | null} lsofCwd - path from `lsof`, or null. Ignored when `procCwd` is set.
 * @returns {string | null} the path to compare, or null when neither tool named one.
 */
export function adoptDirectory(procCwd, lsofCwd) {
  return procCwd !== null ? procCwd : lsofCwd
}

/**
 * Normalize one optional directory setting: `~` expands, an empty value means
 * "the ComfyUI default" (null), and anything that is not a non-empty string
 * is rejected so a mistyped path never disappears without a word.
 * @param {unknown} raw - the raw setting value.
 * @returns {string | null} the resolved absolute path, or null for empty.
 * @throws when the value is neither a string nor absent.
 */
function sanitizeOptionalDir(raw) {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string') throw new Error('The input and output directories must be paths.')
  if (raw.trim().length === 0) return null
  let dir = raw.trim()
  if (dir === '~' || dir.startsWith('~/')) dir = join(homedir(), dir.slice(1))
  if (!isAbsolute(dir)) throw new Error(`"${dir}" is not an absolute path; the input and output directories must be absolute.`)
  return resolve(dir)
}

/** Keep only the panel-editable settings. */
export function sanitizeServiceSettings(raw) {
  if (raw === null || typeof raw !== 'object') return null
  let cwd = typeof raw.cwd === 'string' && raw.cwd.trim().length > 0 ? raw.cwd.trim() : null
  if (cwd === null) return null
  if (cwd === '~' || cwd.startsWith('~/')) cwd = join(homedir(), cwd.slice(1))
  if (!isAbsolute(cwd)) return null
  const clean = { cwd: resolve(cwd), autoStart: raw.autoStart === true }
  const inputDir = sanitizeOptionalDir(raw.inputDir)
  if (inputDir !== null) clean.inputDir = inputDir
  const outputDir = sanitizeOptionalDir(raw.outputDir)
  if (outputDir !== null) clean.outputDir = outputDir
  if (raw.cpuMode === true) clean.cpuMode = true
  return clean
}

/**
 * Local controls require a direct endpoint the launcher can bind. A URL with
 * no port may be a gateway on 80/443 and must never fall back to local 8188.
 * @param {string | URL} upstream - configured upstream URL.
 * @returns {URL | null} direct local endpoint, or null for connection-only.
 */
function localEndpoint(upstream) {
  const url = new URL(upstream)
  return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    && Number(url.port) > 0 && url.pathname === '/' && !url.username && !url.password && !url.search && !url.hash
    ? url : null
}

const CONNECTION_ONLY = 'This ComfyUI upstream is connection-only. Manage the server where it runs.'

/**
 * Turn panel settings into a supervisor config.
 * @param settings - saved `{ cwd, autoStart, inputDir?, outputDir?, cpuMode? }`.
 * @param upstream - the plugin's upstream URL, which supplies the port.
 * @param {{ exists?: (path: string) => boolean, platform?: string }} [options] - overrides for tests.
 * @returns the normalized supervisor config.
 * @throws when the directory is missing or is not a ComfyUI checkout.
 */
export function planFromSettings(settings, upstream, { exists = existsSync, platform = process.platform } = {}) {
  const endpoint = localEndpoint(upstream)
  if (endpoint === null) throw new Error(CONNECTION_ONLY)
  if (settings === null || typeof settings.cwd !== 'string') {
    throw new Error('Choose the ComfyUI directory first (the folder that contains main.py).')
  }
  const given = resolve(settings.cwd)
  const cwd = checkoutDir(given)
  if (cwd === null) throw new Error(`"${given}" does not contain main.py. Pick the ComfyUI folder, or the folder a portable build was unzipped into.`)
  const listen = endpoint.hostname === '[::1]' ? '::1' : '127.0.0.1'
  const command = pythonCommand(cwd, { exists, platform })
  const dirs = []
  if (typeof settings.inputDir === 'string' && settings.inputDir.length > 0) dirs.push('--input-directory', settings.inputDir)
  if (typeof settings.outputDir === 'string' && settings.outputDir.length > 0) dirs.push('--output-directory', settings.outputDir)
  // --cpu is the slow fallback when this PyTorch has no CUDA and no ROCm.
  // An AMD GPU uses a ROCm build, which ComfyUI drives without this flag.
  const cpu = settings.cpuMode === true ? ['--cpu'] : []
  return {
    enabled: true,
    command,
    // The flag the portable launcher passes for its own layout; the panel does
    // not infer it for any other install.
    args: ['main.py', '--listen', listen, '--port', endpoint.port, ...dirs, ...cpu, ...(isPortable(command) ? ['--windows-standalone-build'] : [])],
    cwd,
    env: {},
    restartDelayMs: 5000,
    maxRestarts: 5,
    probeIntervalMs: 20000,
    startTimeoutMs: 120000,
    logPath: defaultLogPath(),
  }
}

/**
 * Whether unloading the plugin may stop this process.
 *
 * Only a child this supervisor spawned qualifies. An adopted pid belongs to
 * whoever launched it — the plugin closed its handle to its own survivor after
 * a reload, and cannot tell that survivor from a server the user started by
 * hand — so unloading leaves it running and the panel's Stop stays the only
 * way to end it.
 *
 * @param {{state: string, attached?: boolean, pid?: number | null} | undefined} snapshot - supervisor snapshot, if there is one.
 * @returns {boolean} true when the process is the plugin's to stop.
 */
export function stopsOnUnload(snapshot) {
  if (snapshot === undefined || snapshot.attached === true) return false
  return snapshot.state === 'running' || snapshot.state === 'starting' || (snapshot.state === 'failed' && snapshot.pid != null)
}

/** Different processes may bind the same port on different addresses.
 * @param {string} listing - ss process rows or lsof's one PID per line.
 * @returns {number | null} the only unambiguous listener.
 */
export function uniqueListener(listing) {
  const pids = new Set()
  for (const line of listing.trim().split('\n')) {
    const row = line.trim()
    const matches = /^\d+$/u.test(row) ? [row] : [...row.matchAll(/\bpid=(\d+)/gu)].map(match => match[1])
    if (!matches.length) return null
    for (const id of matches) pids.add(Number(id))
  }
  const [pid] = pids
  return pids.size === 1 && Number.isSafeInteger(pid) && pid > 0 ? pid : null
}

/**
 * Run a short-lived discovery command without blocking the Host event loop.
 * @param {string} command - the executable to run.
 * @param {string[]} args - its arguments.
 * @returns {Promise<string | null>} stdout, or null when the command fails.
 */
function runTool(command, args) {
  return new Promise(resolve => {
    execFile(command, args, { encoding: 'utf8', timeout: 2000 }, (error, stdout) => {
      resolve(error ? null : stdout)
    })
  })
}

/**
 * The pid listening on `port`, or null when the platform will not name it.
 * `ss` is Linux's; `lsof` covers macOS and everything else.
 * @param {number} port - the upstream port.
 * @returns {Promise<number | null>} the unique listener pid, or null.
 */
async function listenerPid(port) {
  const listing = await runTool('ss', ['-ltnpH', `sport = :${port}`])
  if (listing !== null && listing.trim()) return uniqueListener(listing)
  const fallback = await runTool('lsof', ['-tiTCP:' + port, '-sTCP:LISTEN'])
  return fallback === null ? null : uniqueListener(fallback)
}

/**
 * The process working directory from Linux `/proc`.
 * @param {number} pid - the listener.
 * @returns {string | null} the real path, or null when this platform has no `/proc` or the pid is gone.
 */
function readProcCwd(pid) {
  try {
    return realpathSync(`/proc/${pid}/cwd`)
  } catch {
    return null
  }
}

/**
 * The process working directory from `lsof`.
 * @param {number} pid - the listener.
 * @returns {Promise<string | null>} the path, or null when `lsof` cannot name it.
 */
async function readLsofCwd(pid) {
  const listing = await runTool('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'])
  return listing === null ? null : cwdFromLsof(listing)
}

/**
 * Whether `pid` runs with `directory` as its working directory.
 * `/proc` is authoritative when it names a directory, so a mismatch does not spawn `lsof`.
 * @param {number} pid - the listener.
 * @param {string} directory - the configured ComfyUI checkout.
 * @returns {Promise<boolean>} true when the named working directory is that checkout.
 */
async function servesDirectory(pid, directory) {
  const fromProc = readProcCwd(pid)
  const fromLsof = fromProc !== null ? null : await readLsofCwd(pid)
  return checkoutMatches(adoptDirectory(fromProc, fromLsof), directory)
}

/**
 * Create the panel-facing service controller.
 * @param {object} options - the controller's collaborators.
 * @param options.upstream - the ComfyUI upstream URL.
 * @param options.config - normalized `supervise` config from the plugin row.
 * @param options.probe - resolves true when the upstream answers `/system_stats`.
 * @param options.logger - host logger.
 * @param [options.findListener] - pid listening on a port; injectable for tests.
 * @param [options.serves] - whether a pid runs a checkout; injectable for tests.
 * @param [options.makeSupervisor] - supervisor factory; injectable for tests.
 * @returns the controller used by the service route, tools, and shutdown.
 */
export function createServiceController({
  upstream,
  config,
  probe,
  logger,
  findListener = listenerPid,
  serves = servesDirectory,
  makeSupervisor = createSupervisor,
}) {
  const endpoint = localEndpoint(upstream)
  const remote = endpoint === null
  const configured = config.enabled === true
  /** Panel-owned settings; null until saved or detected. */
  let settings = configured && !remote ? { cwd: config.cwd, autoStart: true } : null
  const configuredPlan = configured ? { ...config, logPath: config.logPath ?? defaultLogPath() } : null
  let supervisor = null
  let launchSettings = null
  let closed = false
  let generation = 0
  let lastError = null
  /** A healthy server this controller cannot prove it may manage. */
  let externalPid = null
  /**
   * The same state when the platform cannot name the listener. Windows has no
   * `ss`, `lsof`, or `/proc`, so every external server lands here with no pid.
   */
  let externalUnnamed = false
  /** When the external-listener decision was last checked. */
  let externalCheckedAt = 0
  const EXTERNAL_RECHECK_MS = 30_000

  // A failed boot can still have a live child awaiting Stop or a late probe.
  /** @param {{state: string, pid?: number | null}} current */
  const managed = current => current.state !== 'stopped' && current.state !== 'external'
    && (current.state !== 'failed' || current.pid != null)

  /**
   * The supervisor snapshot plus controller-owned fields.
   *
   * A late healthy probe can recover a timed-out child still owned by this
   * supervisor. A recovered server without a live child is external.
   * @param {boolean} [healthy] - whether the upstream answered; omitted means
   *   the caller has not probed, and the latch is left as the supervisor left it.
   * @returns {object} the snapshot.
   */
  const snapshot = (healthy) => {
    const base = supervisor?.snapshot() ?? {
      enabled: !remote,
      state: healthy === true || externalPid !== null || externalUnnamed ? 'external' : 'stopped',
      pid: externalPid,
      restarts: 0,
      lastExit: null,
      lastError: null,
    }
    const cleared = healthy === true && base.state === 'failed'
    const state = cleared ? (base.pid == null ? 'external' : 'running') : base.state
    const owned = supervisor !== null && managed(base)
    const restartRequired = owned && !configured && launchSettings !== null
      && ['cwd', 'inputDir', 'outputDir', 'cpuMode'].some(key => launchSettings[key] !== settings?.[key])
    return {
      ...base,
      ...(cleared ? { lastError: null, restarts: 0 } : {}),
      state,
      attached: base.attached === true,
      settings,
      configured,
      remote,
      restartRequired,
      detected: !remote && settings === null ? discoverComfyUi().cwd : null,
      owned,
      controllerError: lastError,
    }
  }

  const requireLocal = () => {
    if (remote) throw new Error(CONNECTION_ONLY)
    if (closed) throw new Error('ComfyUI service controller has been unloaded.')
  }

  const requireEditable = () => {
    requireLocal()
    if (configured) throw new Error('ComfyUI startup is managed by the profile. Edit its supervise configuration.')
  }

  const ensureSupervisor = () => {
    if (supervisor !== null) return supervisor
    const plan = configuredPlan ?? planFromSettings(settings, upstream)
    supervisor = makeSupervisor({ config: plan, probe, logger })
    launchSettings = settings
    return supervisor
  }

  return {
    remote,
    /** Current settings, for persistence comparisons. */
    get settings() { return settings },
    /** Restore saved settings at start-up. */
    restore(saved) {
      if (remote || configured || closed) return
      // A stored record with a bad optional directory must not take the whole
      // restore down: drop only the field that fails and keep the other one.
      try {
        const clean = sanitizeServiceSettings(saved)
        if (clean !== null) settings = clean
        return
      } catch {
        // One of the optional fields is invalid; restore each on its own below.
      }
      const clean = sanitizeServiceSettings({ ...(saved ?? {}), inputDir: undefined, outputDir: undefined })
      if (clean === null) return
      for (const key of ['inputDir', 'outputDir']) {
        try {
          const dir = sanitizeOptionalDir(saved?.[key])
          if (dir !== null) clean[key] = dir
        } catch (error) {
          logger?.warn?.(`dsh-comfyui: ignoring invalid saved ${key}: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      settings = clean
    },
    /** Health plus supervisor state for the panel and `comfyui_status`. */
    async status() {
      const health = await probe().catch(() => false)
      // An upstream that stopped answering must not stay reported as external.
      if (health !== true) {
        externalPid = null
        externalUnnamed = false
        externalCheckedAt = 0
      }
      return { ...snapshot(health), health }
    },
    /** Status without an extra health probe (tools that already probed). */
    snapshot: (healthy) => snapshot(healthy),
    /**
     * Adopt a ComfyUI that is already listening on the upstream port. A plugin
     * reload drops the child handle while the ComfyUI process keeps running;
     * adopting it back by pid keeps Stop and Restart working instead of
     * leaving a server no button can touch. Only a process running the
     * configured checkout is adopted — anything else stays external.
     *
     * It may run more than once: a reload or a late start can leave a healthy
     * server unowned, so the status path calls this whenever it sees one.
     * @param healthy - a probe result the caller already has, to avoid a second request.
     * @param {{ cached?: boolean }} [options] - `cached` reuses a recent external-listener decision.
     */
    async adopt(healthy, { cached = false } = {}) {
      const before = generation
      const reachable = healthy ?? await probe().catch(() => false)
      if (remote || closed || before !== generation || reachable !== true) return snapshot(reachable)
      if (supervisor !== null) {
        if (managed(supervisor.snapshot())) return snapshot(reachable)
        // A stopped, failed-without-pid, or external supervisor no longer owns
        // anything. Keeping it here would make ownership false forever after a
        // Stop or a spent restart budget, even when a healthy ComfyUI returns.
        supervisor.cancel?.()
        supervisor = null
      }
      let plan
      try {
        plan = configuredPlan ?? planFromSettings(settings, upstream)
      } catch {
        return snapshot(reachable)
      }
      const port = endpoint.port
      if (cached && (externalPid !== null || externalUnnamed) && Date.now() - externalCheckedAt < EXTERNAL_RECHECK_MS) {
        return snapshot(true)
      }
      const pid = await findListener(port)
      if (closed || before !== generation) return snapshot(reachable)
      const matched = pid !== null && await serves(pid, plan.cwd)
      if (closed || before !== generation) return snapshot(reachable)
      if (pid === null || !matched) {
        const changed = pid !== externalPid || (pid === null) !== externalUnnamed
        externalPid = pid
        // A platform that cannot name the listener still has a server there.
        // Reporting "stopped" would tell the panel the port is empty.
        externalUnnamed = pid === null
        externalCheckedAt = Date.now()
        if (changed) logger?.info(`dsh-comfyui: ComfyUI is listening upstream but was not started from ${plan.cwd}; leaving it external`)
        return snapshot(true)
      }
      const target = ensureSupervisor()
      if (typeof target.attach === 'function') target.attach(pid)
      externalPid = null
      externalUnnamed = false
      externalCheckedAt = 0
      return snapshot(true)
    },
    /** Validate and normalize a candidate without changing the active settings. */
    prepare(raw) {
      requireEditable()
      const clean = sanitizeServiceSettings(raw)
      if (clean === null) throw new Error('The ComfyUI directory must be an absolute path.')
      const cwd = checkoutDir(clean.cwd)
      if (cwd === null) throw new Error(`"${clean.cwd}" does not contain main.py.`)
      return { ...clean, cwd }
    },
    /** Apply the prepared settings after persistence, without reading the disk again. */
    commitSettings(clean) {
      requireEditable()
      settings = { ...clean }
      lastError = null
      externalPid = null
      externalUnnamed = false
      externalCheckedAt = 0
      return snapshot()
    },
    /** Save panel settings; does not start anything. */
    save(raw) {
      return this.commitSettings(this.prepare(raw))
    },
    /**
     * Start (or adopt) ComfyUI. A start while a managed process is already
     * running is a no-op.
     */
    async start() {
      requireLocal()
      externalPid = null
      externalUnnamed = false
      externalCheckedAt = 0
      const snap = supervisor?.snapshot()
      if (snap && managed(snap)) return snapshot()
      supervisor?.cancel?.()
      supervisor = null
      const before = ++generation
      lastError = null
      try {
        // Stop, shutdown or another start can supersede a slow probe.
        const healthy = await probe().catch(() => false)
        if (closed || generation !== before || supervisor !== null) return snapshot()
        if (healthy === true) return await this.adopt(true)
        await ensureSupervisor().start()
        return snapshot()
      } catch (error) {
        if (!closed && generation === before) lastError = error instanceof Error ? error.message : String(error)
        throw error
      }
    },
    /** Stop a process this controller started. */
    async stop() {
      requireLocal()
      generation += 1
      const snap = supervisor?.snapshot()
      if (snap === undefined) {
        if (externalPid !== null || externalUnnamed) throw new Error('ComfyUI was started outside the plugin, so the plugin will not stop it. Stop it where it was launched.')
        return snapshot()
      }
      if (snap.state === 'external') {
        throw new Error('ComfyUI was started outside the plugin, so the plugin will not stop it. Stop it where it was launched.')
      }
      if (!managed(snap)) return snapshot()
      await supervisor.stop()
      return snapshot()
    },
    /** Restart an owned process; adopts an external one again if it is gone. */
    async restart() {
      requireLocal()
      const snap = supervisor?.snapshot()
      if (snap === undefined && (externalPid !== null || externalUnnamed)) {
        throw new Error('ComfyUI was started outside the plugin; restart it where it was launched.')
      }
      if (snap?.state === 'external') throw new Error('ComfyUI was started outside the plugin; restart it where it was launched.')
      const before = ++generation
      if (snap && managed(snap)) await supervisor.stop()
      if (closed || generation !== before) return snapshot()
      return this.start()
    },
    /**
     * Stop a child on plugin unload. An adopted server keeps running: the
     * plugin did not spawn it, and a reload cannot tell its own survivor from
     * a server the user launched, so unloading leaves both alone.
     */
    async shutdown() {
      if (closed) return
      closed = true
      generation += 1
      const snap = supervisor?.snapshot()
      supervisor?.cancel?.()
      if (stopsOnUnload(snap)) await supervisor.stop().catch(() => {})
    },
  }
}
