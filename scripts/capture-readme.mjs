#!/usr/bin/env node
/**
 * Re-take the README screenshots from this checkout.
 *
 * The pictures in `docs/` show the real panel, so they go stale whenever the
 * toolbar, the sheets, or the surrounding DSH chrome change. Re-deriving the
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
 *   library.png    dependency preview and toolbar controls, 2x region capture
 *   settings.png   the settings sheet and toolbar controls, 2x region capture
 *   latest-run.png the latest run sheet and toolbar controls, 2x region capture
 *
 * Usage:
 *   node scripts/capture-readme.mjs --workflow path/to/workflow.json \
 *     [--comfyui DIR] [--out docs] [--size 1440x900] [--upstream URL]
 *     [--workspace DIR] [--dsh PATH] [--chrome PATH] [--keep] [--log FILE]
 *
 * `--comfyui` defaults to a sibling `../ComfyUI` checkout when one exists. The
 * workflow is a ComfyUI *UI* workflow (not the API prompt) and is loaded into
 * the editor. With `--comfyui`, its latest run sheet is filled by running that
 * workflow once; its saved files go to the throwaway home and disappear with
 * it. With `--upstream`, the toolbar reports External and only the first three
 * pictures are written, because that server's files and port stay untouched.
 * `--keep` keeps the throwaway home for debugging.
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, writeFileSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, rmdir, stat, symlink, unlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { basename, join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Browser, sleep } from '../test/ui/browser.mjs'
import { DOM, checkLibrary, cookieFromLaunchUrl, openPanel, parseCookiePair } from '../test/ui/panel.mjs'

const ROOT = resolve(import.meta.dirname, '..')
const USAGE = `usage: node scripts/capture-readme.mjs [--workflow workflow.json] [--comfyui DIR]
  [--out docs] [--size 1440x900] [--upstream http://127.0.0.1:8188/]
  [--workspace DIR] [--dsh PATH] [--chrome PATH] [--keep] [--log FILE]`

/** Where the settings sheet's example directory points; never a real path. */
const EXAMPLE_DIRECTORY = '/opt/ComfyUI'
/** How long one run may take before the latest-run picture is skipped. */
const RUN_TIMEOUT_MS = 240_000
/** Region captures show dense UI at 2x, the same density as the existing ones. */
const REGION_SCALE = 2
/** Space around a region capture, in CSS pixels. */
const REGION_PAD = 14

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
 */

/** @param {string[]} argv - process arguments after the script name. @returns {Options} the options. */
function parseArgs(argv) {
  /** @type {any} */
  const options = {
    workflow: '',
    comfyui: existsSync(join(ROOT, '..', 'ComfyUI')) ? join(ROOT, '..', 'ComfyUI') : '',
    out: join(ROOT, 'docs'),
    size: [1440, 900],
    upstream: 'http://127.0.0.1:8188/',
    workspace: ROOT,
    dsh: 'dsh',
    chrome: undefined,
    keep: false,
    log: undefined,
    upstreamGiven: false,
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

/** @param {Browser} browser - the page. @param {string} label - what is being clicked. */
async function clickVisibleButton(browser, label) {
  const point = await browser.evaluate(`(() => {
    const isVisible = element => {
      const rect = element.getBoundingClientRect()
      const style = getComputedStyle(element)
      return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none'
    }
    const name = ${JSON.stringify(label)}
    const button = [...document.querySelectorAll('button, [role="dialog"] button')].find(item =>
      isVisible(item) && (item.getAttribute('aria-label') ?? item.textContent ?? '').trim() === name)
    if (button === undefined) return null
    const rect = button.getBoundingClientRect()
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
  })()`)
  if (point === null) throw new Error(`no visible button labelled "${label}"`)
  await browser.clickAt(point.x, point.y)
}

/**
 * A fresh DSH home shows the preview notice first. Dismiss it so the workspace
 * picker and the panel can be clicked.
 * @param {Browser} browser - the page.
 */
async function dismissNotices(browser) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const clicked = await browser.evaluate(`(() => {
      const isVisible = element => {
        const rect = element.getBoundingClientRect()
        const style = getComputedStyle(element)
        return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none'
      }
      const button = [...document.querySelectorAll('button')].find(item =>
        isVisible(item) && /^(continue|got it|继续|开始使用|知道了|我知道了)$/iu
          .test((item.getAttribute('aria-label') ?? item.textContent ?? '').trim()))
      if (button === undefined) return false
      button.click()
      return true
    })()`)
    if (clicked !== true) return
    await sleep(600)
  }
}

/**
 * Choose the workspace the throwaway session opens.
 *
 * A brand-new home has no workspace, and the composer stays disabled until one
 * is picked, which leaves the panel without a session to sync against. The
 * picker starts at the home directory and lists its folders, so walk the
 * remaining path segments and confirm.
 * @param {Browser} browser - the page.
 * @param {string} workspace - directory to pick.
 */
async function chooseWorkspace(browser, workspace) {
  const home = homedir()
  const target = resolve(workspace)
  if (!target.startsWith(`${home}${sep}`)) {
    throw new Error(`--workspace must be inside ${home}; the picker lists home folders`)
  }
  await clickVisibleButton(browser, 'Choose workspace')
  await browser.waitFor(`[...document.querySelectorAll('[role="dialog"] button')].some(item => (item.getAttribute('aria-label') ?? item.textContent ?? '').trim() === 'Open')`, { label: 'the workspace picker', timeout: 10_000 })
  await sleep(500)
  for (const segment of relative(home, target).split(sep).filter(Boolean)) {
    await clickVisibleButton(browser, segment)
    await sleep(500)
  }
  await clickVisibleButton(browser, 'Open')
  await browser.waitFor(`document.querySelector('${DOM.session}') !== null`, { label: 'the throwaway draft session', timeout: 20_000 })
  await sleep(1200)
}

/**
 * Collapse the workspace rail so the picture shows the panel, not the session
 * list, the way the README describes the layout.
 * @param {Browser} browser - the page.
 */
async function collapseSidebar(browser) {
  const clicked = await browser.evaluate(`(() => {
    const isVisible = element => {
      const rect = element.getBoundingClientRect()
      const style = getComputedStyle(element)
      return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none'
    }
    const button = [...document.querySelectorAll('button')].find(item => isVisible(item)
      && /^collapse (left )?sidebar$/iu.test(item.getAttribute('aria-label') ?? ''))
    if (button === undefined) return false
    button.click()
    return true
  })()`)
  if (clicked !== true) throw new Error('the DSH sidebar has no collapse button')
  await sleep(700)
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
 * Save the union of several elements as one 2x picture, padded on each side.
 * @param {Browser} browser - the page.
 * @param {string} path - destination PNG.
 * @param {string[]} selectors - elements to include.
 * @returns {Promise<{width: number, height: number}>} the CSS size before scaling.
 */
async function captureRegion(browser, path, selectors) {
  const rect = await browser.evaluate(`(() => {
    const rects = ${JSON.stringify(selectors)}
      .map(selector => document.querySelector(selector)?.getBoundingClientRect())
      .filter(item => item !== null && item !== undefined && item.width > 0)
    if (rects.length === 0) return null
    return {
      x: Math.min(...rects.map(item => item.left)),
      y: Math.min(...rects.map(item => item.top)),
      width: Math.max(...rects.map(item => item.right)) - Math.min(...rects.map(item => item.left)),
      height: Math.max(...rects.map(item => item.bottom)) - Math.min(...rects.map(item => item.top)),
    }
  })()`)
  assert.ok(rect !== null, `no region for ${selectors.join(' + ')}`)
  const clip = {
    x: Math.max(0, Math.round(rect.x - REGION_PAD)),
    y: Math.max(0, Math.round(rect.y - REGION_PAD)),
    width: Math.round(rect.width + REGION_PAD * 2),
    height: Math.round(rect.height + REGION_PAD * 2),
    scale: REGION_SCALE,
  }
  const shot = await browser.send('Page.captureScreenshot', { format: 'png', clip })
  writeFileSync(path, Buffer.from(shot.data, 'base64'))
  return { width: clip.width, height: clip.height }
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
 * instead of whatever this machine uses.
 * @param {Browser} browser - the page.
 */
async function fillExampleDirectory(browser) {
  await browser.evaluate(`(() => {
    const field = document.querySelector('.dsh-comfyui-settings-sheet .dsh-comfyui-input')
    if (field === null) return
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, ${JSON.stringify(EXAMPLE_DIRECTORY)})
    field.dispatchEvent(new Event('input', { bubbles: true }))
    document.activeElement?.blur()
  })()`)
  await browser.waitFor(`document.querySelector('.dsh-comfyui-settings-sheet .dsh-comfyui-input')?.value === ${JSON.stringify(EXAMPLE_DIRECTORY)}`, { label: 'the example directory', timeout: 5000 })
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
          args: ['main.py', '--listen', '127.0.0.1', '--port', String(port), '--output-directory', join(root, 'output')],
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

    await checkLibrary(browser, async () => {
      await browser.move(200, 700)
      await captureRegion(browser, join(options.out, 'library.png'), ['.dsh-comfyui-library', '.dsh-comfyui-bar-controls'])
      console.log('library.png: dependency preview')
    })

    // Use the same canvas width for the Settings and Latest run captures.
    if (await browser.evaluate(`document.querySelector('.dsh-comfyui-assistant-toggle[aria-expanded="true"]') !== null`)) {
      await clickVisibleButton(browser, 'Assistant')
      await browser.waitFor(`document.querySelector('.dsh-comfyui-dock[hidden]') !== null`, { label: 'the collapsed Assistant' })
    }
    await clickVisibleButton(browser, 'Settings')
    const settingsSelector = '.dsh-comfyui-settings-sheet'
    await browser.waitFor(`document.querySelector('${settingsSelector}') !== null`, { label: 'the settings sheet', timeout: 10_000 })
    await fillExampleDirectory(browser)
    await browser.move(200, 700)
    await sleep(900)
    const settings = await captureRegion(browser, join(options.out, 'settings.png'), [settingsSelector, '.dsh-comfyui-bar-controls', '.dsh-comfyui-assistant-toggle'])
    console.log(`settings.png: ${String(settings.width * REGION_SCALE)}x${String(settings.height * REGION_SCALE)} (2x region)`)
    await browser.click(`${settingsSelector} .dsh-comfyui-icon`)
    await browser.waitFor(`document.querySelector('${settingsSelector}') === null`, { label: 'the settings sheet to close', timeout: 5000 })

    if (state.workflowLoaded && state.managed) {
      let promptId = ''
      try {
        promptId = await runWorkflow(browser)
        console.log(`run: ${promptId}`)
      } catch (error) {
        console.warn(`run skipped: ${error instanceof Error ? error.message : String(error)}`)
      }
      if (promptId !== '') {
        await clickVisibleButton(browser, 'Latest run')
        try {
          await browser.waitFor(`document.querySelector('.dsh-comfyui-run-sheet a[download] img')?.naturalWidth > 0`, { label: 'the completed output preview', timeout: RUN_TIMEOUT_MS })
          await browser.move(200, 700)
          await sleep(900)
          const latest = await captureRegion(browser, join(options.out, 'latest-run.png'), ['.dsh-comfyui-run-sheet', '.dsh-comfyui-bar-controls'])
          state.latestRun = true
          console.log(`latest-run.png: ${String(latest.width * REGION_SCALE)}x${String(latest.height * REGION_SCALE)} (2x region)`)
        } catch (error) {
          console.warn(`latest-run.png skipped: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
    }

    if (!state.latestRun) {
      console.log('latest-run.png was not refreshed; run again once the workflow completes')
    }
    console.log(`wrote ${state.latestRun ? '4' : '3'} picture(s) to ${resolve(options.out)}`)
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

