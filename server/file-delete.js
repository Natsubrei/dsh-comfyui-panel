import { lstatSync, realpathSync, statSync, unlinkSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, parse, resolve } from 'node:path'
import { outputMediaType } from './outputs.js'

/** Inputs are listed by `LoadImage`; only these three image formats can appear. */
const INPUT_MEDIA = /\.(?:png|jpe?g|webp)$/iu

/** Python interpreter flags that neither take a value nor choose another script. */
const SAFE_PYTHON_FLAGS = new Set([
  '-b', '-B', '-d', '-E', '-i', '-I', '-O', '-OO', '-P', '-q', '-s', '-S', '-u', '-v',
])

/**
 * A single top-level filename, never a path or hidden entry.
 *
 * Outputs follow the same media list as `outputs.js` (so every delete button
 * matches the files the Outputs page shows); Inputs are restricted to the
 * formats `LoadImage` lists.
 * @param {unknown} name - requested filename.
 * @param {'input' | 'output'} [scope] - media scope; defaults to Outputs.
 * @returns {boolean} whether it is a plain media filename for that scope.
 */
export function isDeletableMediaName(name, scope = 'output') {
  if (typeof name !== 'string' || name.length === 0 || name.length > 255) return false
  if (name === '.' || name === '..' || name.startsWith('.')) return false
  if (/[\\/\u0000-\u001f]/u.test(name)) return false
  if (scope === 'input') return INPUT_MEDIA.test(name)
  if (scope !== 'output') return false
  return outputMediaType(name) !== undefined
}

/** @param {string} dir @returns {boolean} whether `dir` is an existing directory. */
function isDirectory(dir) {
  try {
    return statSync(dir).isDirectory()
  } catch {
    return false
  }
}

/** @param {string} file @returns {boolean} whether `file` is an existing regular file. */
function isFile(file) {
  try {
    return statSync(file).isFile()
  } catch {
    return false
  }
}

/** @param {string} dir @returns {boolean} whether `dir` is a filesystem root. */
function isFilesystemRoot(dir) {
  const resolved = resolve(dir)
  return resolved === parse(resolved).root
}

/**
 * The last value of one ComfyUI long flag in a supervise args list.
 *
 * `undefined` means the flag is absent; `null` means it is present but cannot
 * be interpreted safely (empty/missing value or an argparse abbreviation).
 * The caller treats both an unsafe value and an abbreviation as "do not delete".
 * @param {unknown} args - supervise args.
 * @param {string} flag - exact long flag to find.
 * @returns {string | null | undefined} the last value, or an unavailable marker.
 */
function flagValue(args, flag) {
  if (!Array.isArray(args)) return undefined
  /** @type {string | null | undefined} */
  let value
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index]
    if (token === '--') break
    if (typeof token !== 'string' || !token.startsWith('--')) continue
    const eq = token.indexOf('=')
    const name = eq === -1 ? token : token.slice(0, eq)
    if (name === flag) {
      if (eq !== -1) {
        const inline = token.slice(eq + 1)
        value = inline.length > 0 ? inline : null
        continue
      }
      const next = args[index + 1]
      if (typeof next !== 'string' || next.length === 0 || next.startsWith('-')) {
        value = null
      } else {
        value = next
        index += 1
      }
      continue
    }
    // argparse accepts unique long-option abbreviations. An abbreviated
    // directory flag would change the roots behind this parser's back, so it
    // disables deletion instead of guessing which directory ComfyUI uses.
    if (name.length > 2 && flag.startsWith(name)) value = null
  }
  return value
}

/**
 * Whether the launch command looks like a Python interpreter. A custom
 * wrapper is not presumed to keep the ComfyUI checkout as its root.
 * @param {unknown} command - profile supervise command.
 * @returns {boolean}
 */
function isPythonCommand(command) {
  if (typeof command !== 'string') return false
  return /^(?:python|pythonw|py)(?:\d+(?:\.\d+)*)?(?:\.exe)?$/iu.test(basename(command))
}

/**
 * Whether a profile launch names this checkout's `main.py` as its script.
 *
 * Arbitrary wrappers (`bash -c ...`, `uv run ...`, another `main.py` path) are
 * not trusted. The standard `python main.py ...` form is accepted, including
 * only Python's safe flag-only options before the script (`-u`, `-O`, `-B`,
 * and the like). Any other preceding argument — including `-c`, `-m`, their
 * attached forms, and options that take values — is refused.
 * @param {unknown} args - profile supervise args.
 * @param {unknown} command - profile supervise command.
 * @param {string} checkout - resolved ComfyUI directory.
 * @returns {boolean}
 */
function hasMainPyEntry(args, command, checkout) {
  const mainFile = join(checkout, 'main.py')
  // The command itself may be the script (`.../main.py` with flags in args).
  if (typeof command === 'string' && command.length > 0 && resolve(checkout, command) === mainFile) return true
  const list = Array.isArray(args) ? args : []
  let entry = null
  for (const token of list) {
    if (token === '--') break
    if (typeof token !== 'string') return false
    if (token.startsWith('-')) {
      if (!SAFE_PYTHON_FLAGS.has(token)) return false
      continue
    }
    entry = token
    break
  }
  if (entry === null) return false
  if (resolve(checkout, entry) !== mainFile) return false
  return isPythonCommand(command)
}

/**
 * Unknown arguments after `--` are positional to ComfyUI; do not guess what
 * they mean for the roots.
 * @param {unknown} args - profile supervise args.
 * @returns {boolean}
 */
function hasTrailingArgsAfterSeparator(args) {
  if (!Array.isArray(args)) return false
  const index = args.indexOf('--')
  return index !== -1 && index < args.length - 1
}

/**
 * A denied result with the same shape as a successful one.
 * @param {string | null} cwd - the checkout, when one was confirmed.
 * @returns {{ allowed: false, cwd: string | null, inputDir: null, outputDir: null }} no deletion.
 */
function denied(cwd = null) {
  return { allowed: false, cwd, inputDir: null, outputDir: null }
}

/**
 * Resolve whether local media deletion is allowed, and where each folder is.
 *
 * Deletion is allowed only for a child this plugin started in the current
 * load and can still verify: `owned`, `state === 'running'`, not `attached`,
 * no pending `restartRequired`, and not a remote upstream. A directory already
 * serving files from an adopted/external process, a pending settings change, or
 * a discovered-but-unconfirmed folder all stay read-only.
 *
 * The checkout must contain `main.py`. For a panel-managed launch the roots are
 * the saved settings (`inputDir`/`outputDir`, both absolute) or the checkout's
 * `input`/`output`; for a profile `supervise` launch they follow ComfyUI's CLI:
 * `--base-directory` moves the default roots, `--input-directory` and
 * `--output-directory` override it, relative values resolve against the child
 * cwd, and a repeated flag takes its last value. A profile launch is accepted
 * only when its command/args name this checkout's `main.py` (through a Python
 * command or the script itself); wrappers, `--`-separated unknown args, and
 * upstream URLs with a path prefix or default port disable deletion.
 *
 * @param {object} options
 * @param {string | URL} options.upstream - configured upstream URL.
 * @param {{ owned?: boolean, state?: string, attached?: boolean, restartRequired?: boolean, remote?: boolean, configured?: boolean, settings?: { cwd?: string, inputDir?: string, outputDir?: string } | null, detected?: string | null } | null} options.serviceFacts - current service snapshot.
 * @param {{ enabled?: boolean, cwd?: string, command?: string, args?: unknown[] }} [options.supervise] - profile supervise config.
 * @param {(dir: string) => boolean} [options.isDir] - directory existence override for tests.
 * @param {(file: string) => boolean} [options.isMainPy] - `main.py` existence override for tests.
 * @returns {{ allowed: boolean, cwd: string | null, inputDir: string | null, outputDir: string | null }}
 */
export function resolveDeleteRoots({ upstream, serviceFacts = {}, supervise = {}, isDir = isDirectory, isMainPy = isFile }) {
  const origin = typeof upstream === 'string' ? upstream : upstream?.href
  if (!origin || !isLoopbackHttp(origin)) return denied()
  if (serviceFacts === null) return denied()
  const facts = serviceFacts
  if (facts.owned !== true || facts.state !== 'running' || facts.attached === true
    || facts.restartRequired === true || facts.remote === true) return denied()
  const settings = facts.settings
  if (settings !== undefined && settings !== null && (typeof settings !== 'object' || Array.isArray(settings))) return denied()
  const profile = facts.configured === true
  let cwd
  if (profile) {
    if (supervise?.enabled !== true) return denied()
    const superviseCwd = typeof supervise?.cwd === 'string' ? supervise.cwd : null
    const settingsCwd = typeof settings?.cwd === 'string' ? settings.cwd : null
    if (superviseCwd === null || (settingsCwd !== null && resolve(settingsCwd) !== resolve(superviseCwd))) return denied()
    cwd = superviseCwd
  } else {
    cwd = typeof settings?.cwd === 'string' ? settings.cwd : null
  }
  if (typeof cwd !== 'string' || !isAbsolute(cwd)) return denied()
  const checkout = resolve(cwd)
  if (isFilesystemRoot(checkout) || !isDir(checkout) || !isMainPy(join(checkout, 'main.py'))) return denied(checkout)
  try {
    // `main.py` must canonicalise into this checkout, not a symlink pointing
    // at another installation. Test overrides may not create real files.
    const canonicalCheckout = realpathSync(checkout)
    if (isFilesystemRoot(canonicalCheckout)
      || dirname(realpathSync(join(checkout, 'main.py'))) !== canonicalCheckout) return denied(checkout)
  } catch {
    // Real files are present in production; a hand-built test with overrides
    // still proceeds on the lexical check above.
  }

  let base = checkout
  let inputDir
  let outputDir
  if (profile) {
    const args = supervise?.args
    if (hasTrailingArgsAfterSeparator(args) || !hasMainPyEntry(args, supervise?.command, checkout)) return denied(checkout)
    const baseArg = flagValue(args, '--base-directory')
    const inputArg = flagValue(args, '--input-directory')
    const outputArg = flagValue(args, '--output-directory')
    if (baseArg === null || inputArg === null || outputArg === null) return denied(checkout)
    if (baseArg !== undefined) base = resolve(checkout, baseArg)
    if (isFilesystemRoot(base)) return denied(checkout)
    inputDir = inputArg === undefined ? join(base, 'input') : resolve(checkout, inputArg)
    outputDir = outputArg === undefined ? join(base, 'output') : resolve(checkout, outputArg)
  } else {
    const inputSetting = settings?.inputDir
    const outputSetting = settings?.outputDir
    if (inputSetting !== undefined && (typeof inputSetting !== 'string' || !isAbsolute(inputSetting))) return denied(checkout)
    if (outputSetting !== undefined && (typeof outputSetting !== 'string' || !isAbsolute(outputSetting))) return denied(checkout)
    inputDir = typeof inputSetting === 'string' ? resolve(inputSetting) : join(base, 'input')
    outputDir = typeof outputSetting === 'string' ? resolve(outputSetting) : join(base, 'output')
  }
  if (isFilesystemRoot(inputDir) || isFilesystemRoot(outputDir) || !isDir(inputDir) || !isDir(outputDir)) return denied(checkout)
  return { allowed: true, cwd: checkout, inputDir, outputDir }
}

/**
 * @param {string} origin - upstream URL.
 * @returns {boolean} whether the URL is a root plain-HTTP loopback endpoint.
 */
function isLoopbackHttp(origin) {
  try {
    const url = new URL(origin)
    if (url.protocol !== 'http:' || url.username || url.password || url.search || url.hash) return false
    if (url.pathname !== '/' || !(Number(url.port) > 0)) return false
    return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  } catch {
    return false
  }
}

/**
 * Physically delete one top-level media file from the resolved input or output
 * directory. Refuses symlinks, directories, subpaths, names outside the
 * scope's media list, and any base directory that is not absolute or is a
 * filesystem root.
 *
 * @param {{ roots: { allowed: boolean, inputDir: string | null, outputDir: string | null }, scope: unknown, name: unknown, unlink?: (file: string) => void }} options
 * @returns {{ deleted: true, scope: string, name: string }}
 */
export function deleteLocalMedia({ roots, scope, name, unlink = unlinkSync }) {
  if (roots.allowed !== true) {
    throw Object.assign(new Error('Deleting files is only available on a local ComfyUI folder on this machine.'), { code: 'DELETE_UNAVAILABLE' })
  }
  const kind = scope === 'input' ? 'input' : scope === 'output' ? 'output' : null
  if (kind === null) throw new Error('scope must be "input" or "output"')
  const baseDir = kind === 'input' ? roots.inputDir : roots.outputDir
  if (typeof baseDir !== 'string' || !isAbsolute(baseDir)) throw new Error('Refusing to delete outside an absolute media directory')
  if (isFilesystemRoot(baseDir)) throw new Error('Refusing to delete from a filesystem root')
  if (!isDeletableMediaName(name, kind)) {
    throw new Error(kind === 'input'
      ? 'Only a plain PNG, JPEG, or WebP filename can be deleted'
      : 'Only a plain image or video filename can be deleted')
  }
  const fileName = /** @type {string} */ (name)
  const file = join(resolve(baseDir), fileName)
  const stat = lstatSync(file)
  if (stat.isSymbolicLink() || !stat.isFile()) throw new Error('Refusing to delete a symlink or non-regular file')
  // Re-verify after realpath resolution that parent is the canonical base dir.
  const canonicalBase = realpathSync(resolve(baseDir))
  if (isFilesystemRoot(canonicalBase)) throw new Error('Refusing to delete from a filesystem root')
  const parent = realpathSync(dirname(file))
  if (parent !== canonicalBase) throw new Error('File resolves outside the allowed directory')
  unlink(file)
  return { deleted: true, scope: kind, name: fileName }
}
