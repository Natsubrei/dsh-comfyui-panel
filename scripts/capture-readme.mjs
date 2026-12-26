#!/usr/bin/env node
/**
 * Re-take the README screenshots from this checkout.
 *
 * The pictures in `assets/readme/` show the real panel, so they go stale whenever the
 * toolbar, the pages, or the surrounding DSH chrome change. Re-deriving the
 * capture by hand is slow and easy to get wrong: a fresh DSH home needs a
 * workspace before a session exists, `/object_info` style probes and a real
 * render need a reachable ComfyUI, and opening a workflow in the editor adds a
 * second tab.
 *
 * This script boots a throwaway DSH home that loads this checkout, starts a
 * dedicated ComfyUI when `--comfyui` names a checkout (a free port and its own
 * output directory, so a running instance and its files are left alone), or
 * connects to `--upstream` instead, drives a headless browser, and writes:
 *
 *   panel.png      the whole page at the native viewport (1440x900 by default)
 *   commands.png   the Assistant's slash menu when the sidebar is open
 *   library.png    the current canvas dependency preview
 *   settings.png   the server settings page (skipped with --upstream unless --settings)
 *   latest-run.png the outputs page
 *   social-preview.png the 1280x640 share card built from panel.png
 *
 * Usage:
 *   node scripts/capture-readme.mjs --workflow path/to/workflow.json \
 *     [--comfyui DIR] [--out assets/readme] [--size 1440x900] [--upstream URL]
 *     [--workspace DIR] [--dsh PATH] [--chrome PATH] [--keep] [--log FILE] [--settings]
 *
 * `--comfyui` defaults to a sibling `../ComfyUI` checkout when one exists. The
 * workflow is a ComfyUI *UI* workflow (not the API prompt) and is loaded into
 * the editor. With `--comfyui`, its outputs page is filled by running that
 * workflow once; its saved files go to the throwaway home and disappear with
 * it. With `--upstream`, the script skips the run and the outputs picture, and
 * leaves settings.png alone unless `--settings` is also passed.
 * The capture starts ComfyUI with its own user directory, so the pictures use
 * a clean profile: the installed frontend counts as seen (no release popup
 * over the graph) and nothing in the real ComfyUI user directory changes.
 * `--keep` keeps the throwaway home for debugging.
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Browser, sleep } from '../test/ui/browser.mjs'
import { DOM, cookieFromLaunchUrl, openPanel, parseCookiePair } from '../test/ui/panel.mjs'
import {
  chooseWorkspace, clickVisibleButton, collapseSidebar, dismissNotices,
} from './throwaway-host.mjs'

const ROOT = resolve(import.meta.dirname, '..')
const USAGE = `usage: node scripts/capture-readme.mjs [--workflow workflow.json] [--comfyui DIR]
  [--out assets/readme] [--size 1440x900] [--upstream http://127.0.0.1:8188/]
  [--workspace DIR] [--dsh PATH] [--chrome PATH] [--keep] [--log FILE] [--settings]`

/** Where the settings page's example directory points; never a real path. */
const EXAMPLE_DIRECTORY = '/opt/ComfyUI'
/** How long one run may take before the latest-run picture is skipped. */
const RUN_TIMEOUT_MS = 240_000

/**
 * @typedef {object} Options
 * @property {string} workflow - UI workflow JSON to load, or '' to skip.
 * @property {string} comfyui - ComfyUI checkout to start, or '' to use an existing upstream.
 * @property {string} out - directory for the PNGs.
 * @property {number[]} size - viewport width and height.
 * @property {string} upstream - ComfyUI base URL used when `comfyui` is ''.
 * @property {string} workspace - directory the throwaway DSH session opens.
 * @property {string} dsh - the `dsh` executable.
 * @property {string} [chrome] - browser binary.
 * @property {boolean} keep - keep the throwaway home and its ComfyUI output.
 * @property {string} [log] - file that keeps the throwaway Host's output.
 * @property {boolean} upstreamGiven - `--upstream` was passed, so do not start ComfyUI.
 * @property {boolean} settings - write settings.png even when `--upstream` was given.
 */

/** @param {string[]} argv - process arguments after the script name. @returns {Options} the options. */
function parseArgs(argv) {
  /** @type {any} */
  const options = {
    workflow: '',
    comfyui: existsSync(join(ROOT, '..', 'ComfyUI')) ? join(ROOT, '..', 'ComfyUI') : '',
    out: join(ROOT, 'assets', 'readme'),
    size: [1440, 900],
    upstream: 'http://127.0.0.1:8188/',
    workspace: ROOT,
    dsh: 'dsh',
    chrome: undefined,
    keep: false,
    log: undefined,
    upstreamGiven: false,
    settings: false,
  }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    const take = () => {
      const value = argv[index + 1]
      if (value === undefined || value.startsWith('--')) throw new Error(`${arg} needs a value\n${USAGE}`)
      index += 1
      return value
    }
    if (arg === '--workflow') options.workflow = take()
    else if (arg === '--comfyui') options.comfyui = take()
    else if (arg === '--out') options.out = take()
    else if (arg === '--upstream') {
      options.upstream = take()
      options.upstreamGiven = true
    }
    else if (arg === '--workspace') options.workspace = take()
    else if (arg === '--dsh') options.dsh = take()
    else if (arg === '--chrome') options.chrome = take()
    else if (arg === '--log') options.log = take()
    else if (arg === '--keep') options.keep = true
    else if (arg === '--settings') options.settings = true
    else if (arg === '--size') {
      const parts = take().split('x').map(Number)
      if (parts.length !== 2 || !parts.every(value => Number.isSafeInteger(value) && value > 0)) {
        throw new Error(`--size expects WIDTHxHEIGHT\n${USAGE}`)
      }
      options.size = parts
    } else if (arg === '--help' || arg === '-h') {
      console.log(USAGE)
      process.exit(0)
    } else throw new Error(`unknown argument ${arg}\n${USAGE}`)
  }
  return options
}

/**
 * Render `social-preview.png` from the template in `scripts/` and the
 * `panel.png` just captured, so the share card never drifts behind the panel.
 * Runs on a data: URL after all live-panel captures, leaving them untouched.
 * @param {Browser} browser - the page.
 * @param {string} outDir - directory holding `panel.png` and receiving `social-preview.png`.
 */
export async function captureSocialPreview(browser, outDir) {
  const template = await readFile(join(ROOT, 'scripts', 'social-preview.html'), 'utf8')
  const panelPng = await readFile(join(outDir, 'panel.png'))
  const html = template.replaceAll('__PANEL_IMAGE__', `data:image/png;base64,${panelPng.toString('base64')}`)
  await browser.viewport(1280, 640)
  await browser.goto('about:blank')
  await browser.evaluate(`document.open(), document.write(${JSON.stringify(html)}), document.close()`)
  await browser.waitFor(`(document.querySelector('.shot img')?.naturalWidth ?? 0) > 0`, { label: 'the social preview screenshot' })
  await sleep(200)
  await browser.screenshot(join(outDir, 'social-preview.png'))
}

/**
 * The port a ComfyUI supervised by the throwaway Host answers on.
 * @returns {Promise<number>} a free localhost port.
 */
async function freePort() {
  const server = createServer()
  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen)
    server.listen(0, '127.0.0.1', () => { resolveListen(undefined) })
  })
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  await new Promise(resolveClose => { server.close(() => { resolveClose(undefined) }) })
  if (port === 0) throw new Error('could not reserve a local port')
  return port
}

/**
 * Load a UI workflow into the editor as its single named tab.
 *
 * `loadGraphData` leaves the temporary tab next to the loaded graph, and a
 * picture with two "Unsaved Workflow" tabs is not what a user sees. Close the
 * extras and give the remaining tab the workflow's file name.
 * @param {Browser} browser - the page.
 * @param {string} file - workflow path; its stem names the tab.
 */
async function loadWorkflow(browser, file) {
  const workflow = JSON.parse(await readFile(file, 'utf8'))
  const stem = basename(file).replace(/\.json$/iu, '')
  await browser.evaluate(`(async () => {
    const app = document.querySelector('${DOM.frame}').contentWindow.comfyAPI.app.app
    await app.loadGraphData(${JSON.stringify(workflow)})
  })()`, { awaitPromise: true })
  // Let the editor settle the loaded graph before the tab list is touched;
  // closing the temporary tab first fits the camera to a stale canvas size.
  await sleep(1200)
  const tabs = await browser.evaluate(`(() => {
    const app = document.querySelector('${DOM.frame}').contentWindow.comfyAPI.app.app
    const manager = app.extensionManager.workflow
    const raw = manager.openWorkflows
    const list = Array.isArray(raw) ? [...raw] : Array.isArray(raw?.value) ? [...raw.value] : []
    const active = manager.activeWorkflow
    for (const workflow of list) {
      if (workflow === active) continue
      try { manager.closeWorkflow(workflow) } catch {}
    }
    if (active) {
      active.filename = ${JSON.stringify(stem)}
      active.path = ${JSON.stringify(`workflows/${stem}.json`)}
      active.isModified = false
    }
    return list.length
  })()`)
  await sleep(700)
  await browser.evaluate(`(async () => {
    const app = document.querySelector('${DOM.frame}').contentWindow.comfyAPI.app.app
    await app.extensionManager.command.execute('Comfy.Canvas.FitView')
  })()`, { awaitPromise: true })
  return tabs
}

/**
 * Queue the loaded graph through the editor's own connection, so the Host
 * receives the same client id and metadata a panel run has.
 * @param {Browser} browser - the page.
 * @returns {Promise<string>} the accepted prompt id.
 */
async function runWorkflow(browser) {
  const result = await browser.evaluate(`(async () => {
    const app = document.querySelector('${DOM.frame}').contentWindow.comfyAPI.app.app
    const clientId = app.api.clientId
    if (!clientId) throw new Error('the editor has no socket id')
    const graph = await app.graphToPrompt()
    const response = await fetch('/comfyui/prompt', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client_id: clientId, prompt: graph.output }),
    })
    const body = await response.json().catch(() => null)
    if (!response.ok) throw new Error('prompt HTTP ' + response.status + ' ' + JSON.stringify(body?.node_errors ?? body?.error ?? null))
    return body.prompt_id
  })()`, { awaitPromise: true })
  if (typeof result !== 'string' || result.length === 0) throw new Error('ComfyUI accepted no prompt id')
  return result
}

/**
 * Point the settings example field at the generic directory the README shows,
 * instead of whatever this machine uses, then clear the edit again so the
 * picture shows the saved settings rather than an "unsaved changes" warning.
 * @param {Browser} browser - the page.
 */
async function fillExampleDirectory(browser) {
  await browser.waitFor(`document.querySelector('.dsh-comfyui-server-mode') !== null`, { label: 'the server configuration source' })
  if (!await browser.evaluate(`!!document.querySelector('.dsh-comfyui-settings-sheet .dsh-comfyui-input')`)) return
  const setDirectory = value => browser.evaluate(`(() => {
    const field = document.querySelector('.dsh-comfyui-settings-sheet .dsh-comfyui-input')
    if (field === null) return
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, ${JSON.stringify(value)})
    field.dispatchEvent(new Event('input', { bubbles: true }))
    document.activeElement?.blur()
  })()`)
  await setDirectory(EXAMPLE_DIRECTORY)
  await browser.waitFor(`document.querySelector('.dsh-comfyui-settings-sheet .dsh-comfyui-input')?.value === ${JSON.stringify(EXAMPLE_DIRECTORY)}`, { label: 'the example directory', timeout: 5000 })
  // The example only stood in for the machine's real path. Restoring the saved
  // value clears the edit, so the settings page shows no unsaved-changes marker.
  await setDirectory('')
  await browser.waitFor(`!document.querySelector('.dsh-comfyui-settings-sheet .dsh-comfyui-unsaved')`, { label: 'the settings page to show saved values', timeout: 5000 })
}

/** Cut the release pictures. */
async function main() {
  const options = parseArgs(process.argv.slice(2))
  await mkdir(options.out, { recursive: true })
  const managed = !options.upstreamGiven && options.comfyui !== ''
  const port = managed ? await freePort() : 0
  const upstream = managed ? `http://127.0.0.1:${String(port)}/` : options.upstream
  const root = await realpath(await mkdtemp(join(tmpdir(), 'comfy-readme-shot-')))
  const comfyui = options.comfyui === '' ? '' : resolve(options.comfyui)
  /** @type {Browser | undefined} */
  let browser
  /** @type {import('node:child_process').ChildProcess | undefined} */
  let host
  /** @type {Promise<number | null> | undefined} */
  let exited
  let log = ''
  const state = { workflowLoaded: false, latestRun: false, managed }

  try {
    await mkdir(join(root, 'node_modules'))
    await mkdir(join(root, 'user', 'default'), { recursive: true })
    await symlink(ROOT, join(root, 'node_modules', 'dsh-comfyui-panel'), 'dir')
    const patch = join(root, 'capture.patch.json')
    /** @param {any} config - plugin config for the throwaway Host. */
    const pluginConfig = config => JSON.stringify([{ insert: [{ id: 'dsh-comfyui-panel', name: 'dsh-comfyui-panel', config }] }])
    const config = {
      upstream,
      prefix: '/comfyui',
      ...!managed ? {} : {
        supervise: {
          enabled: true,
          command: join(comfyui, '.venv', 'bin', 'python'),
          args: ['main.py', '--listen', '127.0.0.1', '--port', String(port),
            '--output-directory', join(root, 'output'), '--user-directory', join(root, 'user')],
          cwd: comfyui,
          logPath: join(root, 'comfyui.log'),
        },
      },
    }
    if (managed && !existsSync(config.supervise.command)) {
      throw new Error(`no Python at ${config.supervise.command}; pass a checkout with a .venv or drop --comfyui`)
    }
    await writeFile(patch, pluginConfig(config))
    host = spawn(options.dsh, ['web', '--patch', patch, '--host', '127.0.0.1', '--port', '0', '--no-open'], {
      cwd: root,
      env: {
        ...process.env,
        DSH_HOME: join(root, 'dsh'),
        DSH_AGENTS_HOME: join(root, 'agents'),
        DSH_TELEMETRY_DISABLED: '1',
        DEEPSEEK_BASE_URL: 'http://127.0.0.1:9',
        DEEPSEEK_API_KEY: 'local-screenshot-fixture',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    exited = new Promise(resolveExit => { host?.once('close', code => { resolveExit(code) }) })
    for (const stream of [host.stdout, host.stderr]) stream?.on('data', chunk => { log += chunk.toString() })
    let launch
    const deadline = Date.now() + 45_000
    while (launch === undefined && host.exitCode === null && Date.now() < deadline) {
      launch = log.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[a-z0-9_.~%-]+/iu)?.[0]
      if (launch === undefined) await sleep(150)
    }
    assert.ok(launch, `the throwaway Host printed no launch address:\n${log.slice(-2000)}`)
    const origin = new URL(launch).origin
    const cookie = parseCookiePair(await cookieFromLaunchUrl(launch))
    const cookieHeader = `${cookie.name}=${cookie.value}`
    const service = async () => {
      const response = await fetch(`${origin}/api/comfyui/service`, { headers: { Cookie: cookieHeader }, signal: AbortSignal.timeout(6000) })
      assert.equal(response.status, 200, 'the throwaway Host mounted the plugin')
      return response.json()
    }
    let status = await service()
    const healthDeadline = Date.now() + (state.managed ? 180_000 : 15_000)
    while (status.health !== true && Date.now() < healthDeadline) {
      if (status.state === 'failed') throw new Error(`ComfyUI failed to start: ${String(status.lastError ?? status.controllerError ?? 'unknown')}`)
      await sleep(1000)
      status = await service()
    }
    assert.equal(status.health, true, 'ComfyUI is reachable')
    console.log(`host: ${origin} · comfyui: ${state.managed ? status.state : `external at ${options.upstream}`}`)

    if (managed) {
      // Read the installed frontend version so the fresh profile does not treat
      // the run as an upgrade and open its release popup over the graph.
      const stats = await fetch(`http://127.0.0.1:${String(port)}/system_stats`, { signal: AbortSignal.timeout(6000) })
        .then(response => response.json()).catch(() => null)
      const installed = typeof stats?.system?.comfyui_frontend_version === 'string' ? stats.system.comfyui_frontend_version : null
      await writeFile(join(root, 'user', 'default', 'comfy.settings.json'), JSON.stringify({
        ...installed === null ? {} : { 'Comfy.InstalledVersion': installed },
        'Comfy.TutorialCompleted': true,
        'Comfy.Minimap.Visible': false,
        'Comfy.RightSidePanel.IsOpen': false,
      }, null, 2))
    }

    browser = await Browser.launch({ chrome: options.chrome, width: options.size[0], height: options.size[1], args: ['--lang=en-US'] })
    await browser.setCookie({ ...cookie, url: origin })
    await browser.goto(origin)
    await browser.waitFor(`document.body.innerText.length > 0`, { label: 'the DSH shell', timeout: 30_000 })
    await sleep(1800)
    await dismissNotices(browser)
    await sleep(600)
    if (await browser.evaluate(`document.querySelector('${DOM.session}') === null`)) await chooseWorkspace(browser, options.workspace)
    assert.ok(await browser.evaluate(`document.querySelector('${DOM.hero}') !== null`), 'the throwaway draft is blank')
    await collapseSidebar(browser)

    await openPanel(browser, { scratch: false, timeout: 60_000 })
    await browser.waitFor(`document.querySelector('${DOM.panel}') !== null`, { label: 'the ComfyUI panel', timeout: 20_000 })
    await browser.waitFor(`document.querySelector('${DOM.stats}')?.dataset.synced > 0`, { label: 'the editor sync', timeout: 30_000 })

    if (options.workflow === '') {
      console.log('no --workflow: the canvas stays blank and latest-run.png is not written')
    } else {
      const closed = await loadWorkflow(browser, options.workflow)
      if (closed > 1) console.log(`closed ${String(closed - 1)} extra editor tab(s)`)
      state.workflowLoaded = true
    }
    await browser.move(600, 700)
    await sleep(1500)
    // A fresh profile can still surface the release notes over the graph.
    const whatsNew = `document.querySelector('${DOM.frame}').contentDocument.querySelector('.whats-new-popup-container')`
    if (await browser.evaluate(`${whatsNew} !== null`)) {
      await browser.evaluate(`${whatsNew}?.querySelector('button[aria-label="Close"]')?.click()`)
      await browser.waitFor(`${whatsNew} === null`, { label: 'the what’s-new popup to close' })
    }
    // ComfyUI can show its template picker over the graph on first launch.
    const templates = `document.querySelector('${DOM.frame}').contentDocument.querySelector('[role="dialog"]')`
    if (await browser.evaluate(`${templates}?.innerText.includes('Templates') === true`)) {
      await browser.evaluate(`${templates}.querySelector('input')?.focus()`)
      await browser.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
      await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
      await browser.waitFor(`${templates} === null`, { label: 'the template picker to close' })
    }
    const layout = await browser.evaluate(`(() => {
      const frame = document.querySelector('${DOM.frame}')
      const app = frame?.contentWindow?.comfyAPI?.app?.app
      const bounds = selector => {
        const rect = document.querySelector(selector)?.getBoundingClientRect()
        return rect === undefined ? null : [rect.left, rect.top, rect.right, rect.bottom].map(Math.round)
      }
      return {
        width: innerWidth, height: innerHeight, dpr: devicePixelRatio,
        frame: bounds('${DOM.frame}'), bar: bounds('.dsh-comfyui-bar'),
        nodes: app?.rootGraph?._nodes?.length ?? 0,
        rows: document.querySelectorAll('.dsh-comfyui-dock-row').length,
      }
    })()`)
    assert.equal(layout.width, options.size[0], 'the viewport is the requested width')
    assert.equal(layout.height, options.size[1], 'the viewport is the requested height')
    assert.equal(layout.dpr, 1, 'the full-page capture runs at device scale 1')
    assert.ok(layout.frame !== null && layout.bar !== null, 'the panel and its bar are visible')
    if (state.workflowLoaded) assert.ok(layout.nodes > 0, 'the workflow reached the canvas')
    await browser.screenshot(join(options.out, 'panel.png'))
    console.log(`panel.png: ${String(layout.width)}x${String(layout.height)}`)

    const showCommands = await browser.evaluate(`document.querySelector('.dsh-comfyui-dock-input') !== null`)
    if (showCommands) {
      await browser.click('.dsh-comfyui-dock-input')
      await browser.send('Input.insertText', { text: '/' })
      await browser.waitFor(`document.querySelector('.dsh-comfyui-dock-menu [role="option"]') !== null`, { label: 'the slash commands' })
      await browser.screenshot(join(options.out, 'commands.png'))
      await browser.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', windowsVirtualKeyCode: 8 })
      await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', windowsVirtualKeyCode: 8 })
      await browser.waitFor(`document.querySelector('.dsh-comfyui-dock-input')?.value === ''`, { label: 'the cleared composer' })
    }

    await browser.click('[data-tool="library"]')
    await browser.waitFor(`document.querySelector('${DOM.stage}[inert]') && document.querySelector('[data-check-canvas]:enabled') !== null`, { label: 'the local workflow list' })
    // Capture the supplied example without publishing other local workflow names.
    await browser.click('[data-check-canvas]')
    await browser.waitFor(`document.querySelector('.dsh-comfyui-library-result') !== null`, { label: 'the workflow preview', timeout: 20_000 })
    await browser.move(200, 700)
    await browser.screenshot(join(options.out, 'library.png'))
    console.log('library.png: workflow preview')

    if (await browser.evaluate(`document.querySelector('.dsh-comfyui-assistant-toggle[aria-expanded="true"]') !== null`)) {
      await clickVisibleButton(browser, 'Assistant')
      await browser.waitFor(`document.querySelector('.dsh-comfyui-dock[hidden]') !== null`, { label: 'the collapsed Assistant' })
    }
    const settingsSelector = '.dsh-comfyui-settings-sheet'
    let wroteSettings = false
    if (options.upstreamGiven && !options.settings) {
      console.log('settings.png was not refreshed with --upstream (pass --settings to overwrite it)')
    } else {
      await clickVisibleButton(browser, 'Settings')
      await browser.waitFor(`document.querySelector('${settingsSelector}') !== null`, { label: 'the settings page', timeout: 10_000 })
      await fillExampleDirectory(browser)
      await browser.move(200, 700)
      await sleep(900)
      await browser.screenshot(join(options.out, 'settings.png'))
      wroteSettings = true
      console.log('settings.png: server settings')
      await browser.click('[data-tool="canvas"]')
      await browser.waitFor(`document.querySelector('${settingsSelector}') === null`, { label: 'the settings page to close', timeout: 5000 })
    }

    if (state.workflowLoaded && state.managed) {
      let promptId = ''
      try {
        promptId = await runWorkflow(browser)
        console.log(`run: ${promptId}`)
      } catch (error) {
        console.warn(`run skipped: ${error instanceof Error ? error.message : String(error)}`)
      }
      if (promptId !== '') {
        await browser.click('[data-tool="latest-run"]')
        try {
          await browser.waitFor(`document.querySelector('.dsh-comfyui-run-sheet a[download] img')?.naturalWidth > 0`, { label: 'the completed output preview', timeout: RUN_TIMEOUT_MS })
          await browser.move(200, 700)
          await sleep(900)
          await browser.screenshot(join(options.out, 'latest-run.png'))
          state.latestRun = true
          console.log('latest-run.png: run outputs')
        } catch (error) {
          console.warn(`latest-run.png skipped: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
    }

    if (!state.latestRun) {
      console.log('latest-run.png was not refreshed; run again once the workflow completes')
    }
    await captureSocialPreview(browser, options.out)
    console.log('social-preview.png: share card')
    console.log(`wrote ${2 + Number(showCommands) + Number(wroteSettings) + Number(state.latestRun) + 1} picture(s) to ${resolve(options.out)}`)
    if (options.log !== undefined) await writeFile(resolve(options.log), log)
  } finally {
    await browser?.close().catch(() => {})
    if (host !== undefined && host.exitCode === null) {
      host.kill('SIGTERM')
      const watchdog = setTimeout(() => { host?.kill('SIGKILL') }, 20_000)
      await exited?.catch(() => undefined)
      clearTimeout(watchdog)
    }
    if (options.log !== undefined) await writeFile(resolve(options.log), log)
    if (options.keep) {
      console.log(`kept the throwaway home at ${root}`)
      if (comfyui !== '' && existsSync(join(root, 'comfyui.log'))) console.log(`ComfyUI log: ${join(root, 'comfyui.log')}`)
    } else {
      await rm(root, { recursive: true, force: true })
    }
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main().then(() => 0).catch(error => {
    console.error(String(error?.stack ?? error).replace(/([?&]token=)[^\s&]+/gu, '$1[redacted]'))
    return 1
  })
}
