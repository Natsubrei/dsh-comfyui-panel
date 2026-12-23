#!/usr/bin/env node
/**
 * Capture screenshots of the real panel from a throwaway DSH Host — without
 * starting ComfyUI, running a workflow, or touching the user's live `dsh web`.
 *
 * Use this after changing `client/styles/` or page markup to check light and
 * dark palettes, empty states (no upstream models), and narrow widths against
 * the real DOM rather than a hand-built HTML mock.
 *
 * Usage:
 *   node scripts/ui-preview.mjs [--out .ui-out/ui-preview] [--page all|canvas|library|civitai|inputs|latest-run|models|server]
 *     [--theme light|dark|both] [--size 1440x820] [--narrow 440x720] [--locale zh-CN|en-US]
 *     [--upstream http://127.0.0.1:8188/] [--workspace DIR] [--dsh PATH] [--chrome PATH] [--keep]
 *
 * `--narrow` (optional WIDTHxHEIGHT) also captures each requested page at a
 * phone-sized viewport so wrapped toolbars and navigation grids get checked.
 */
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Browser, sleep } from '../test/ui/browser.mjs'
import { DOM } from '../test/ui/panel.mjs'
import {
  ROOT, chooseWorkspace, collapseSidebar, dismissNotices, startThrowawayHost,
} from './throwaway-host.mjs'

const TOOLS = ['canvas', 'library', 'civitai', 'inputs', 'latest-run', 'models', 'server']
const USAGE = `usage: node scripts/ui-preview.mjs [--out DIR] [--page all|${TOOLS.join('|')}]
  [--theme light|dark|both] [--size WIDTHxHEIGHT] [--narrow WIDTHxHEIGHT] [--locale zh-CN|en-US]
  [--upstream URL] [--workspace DIR] [--dsh PATH] [--chrome PATH] [--keep]`

function size(value, flag) {
  const parts = value.split('x').map(Number)
  if (parts.length !== 2 || !parts.every(n => Number.isSafeInteger(n) && n > 0)) {
    throw new Error(`${flag} expects WIDTHxHEIGHT\n${USAGE}`)
  }
  return parts
}

export function parsePreviewArgs(argv) {
  const options = {
    out: resolve(ROOT, '.ui-out', 'ui-preview'),
    pages: [...TOOLS],
    /** @type {Array<'light' | 'dark'>} */
    themes: ['light'],
    size: [1440, 820],
    narrow: undefined,
    locale: 'zh-CN',
    upstream: 'http://127.0.0.1:8188/',
    workspace: ROOT,
    dsh: 'dsh',
    chrome: undefined,
    keep: false,
  }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    const take = () => {
      const value = argv[index + 1]
      if (value === undefined || value.startsWith('--')) throw new Error(`${arg} needs a value\n${USAGE}`)
      index += 1
      return value
    }
    if (arg === '--out') options.out = resolve(take())
    else if (arg === '--page') {
      const value = take()
      options.pages = value === 'all' ? [...TOOLS] : value.split(',').map(item => item.trim()).filter(Boolean)
      for (const page of options.pages) if (!TOOLS.includes(page)) throw new Error(`unknown page ${page}\n${USAGE}`)
    } else if (arg === '--theme') {
      const value = take()
      if (!['light', 'dark', 'both'].includes(value)) throw new Error(`--theme must be light, dark, or both\n${USAGE}`)
      options.themes = value === 'both' ? ['light', 'dark'] : [value]
    } else if (arg === '--size') options.size = size(take(), '--size')
    else if (arg === '--narrow') options.narrow = size(take(), '--narrow')
    else if (arg === '--locale') {
      const value = take()
      if (!['zh-CN', 'en-US'].includes(value)) throw new Error('--locale must be zh-CN or en-US')
      options.locale = value
    } else if (arg === '--upstream') options.upstream = take()
    else if (arg === '--workspace') options.workspace = take()
    else if (arg === '--dsh') options.dsh = take()
    else if (arg === '--chrome') options.chrome = take()
    else if (arg === '--keep') options.keep = true
    else if (arg === '--help' || arg === '-h') { console.log(USAGE); process.exit(0) }
    else throw new Error(`unknown argument ${arg}\n${USAGE}`)
  }
  return options
}

/**
 * Emulate light or dark colour scheme and reload so the theme service boots
 * into that preference (built-in default is `system`), then reopen the panel.
 * @param {Browser} browser - page.
 * @param {'light' | 'dark'} scheme - target scheme.
 * @param {string} origin - Host origin.
 */
async function applyTheme(browser, scheme, origin) {
  await browser.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] })
  await browser.goto(origin)
  await browser.waitFor(`document.querySelector('${DOM.session}') !== null`, { label: `the shell in ${scheme} mode`, timeout: 30_000 })
  await sleep(1500)
  await dismissNotices(browser)
  const panelButton = `[data-tool="canvas"]`
  if (await browser.evaluate(`document.querySelector(${JSON.stringify(panelButton)}) === null`)) {
    await browser.evaluate(`(() => {
      const found = [...document.querySelectorAll('button')].find(node =>
        /comfyui/iu.test(node.getAttribute('aria-label') ?? '') || /comfyui/iu.test(node.textContent ?? ''))
      found?.click()
      return true
    })()`)
    await browser.waitFor(`document.querySelector(${JSON.stringify(panelButton)}) !== null`, { label: 'the ComfyUI panel', timeout: 30_000 })
  }
  await browser.waitFor(`getComputedStyle(document.body).getPropertyValue('--dsw-alias-bg-base').trim() !== ''`, { label: 'theme tokens applied' })
  await collapseSidebar(browser)
}

/** Open one nav page and wait until its DOM settles (search or list request finished). */
async function openTool(browser, tool) {
  await browser.click(`.dsh-comfyui-nav button[data-tool="${tool}"]`)
  await browser.waitFor(`document.querySelector('.dsh-comfyui-nav button[data-tool="${tool}"]')?.getAttribute('aria-current') === 'page'`, { label: `the ${tool} page` })
  // Non-canvas tools mount a fresh LibraryPage or settings/outputs sheet. Give
  // in-flight library requests a short settle window and park the pointer away
  // from cards so hover-only actions do not cover screenshots unexpectedly.
  await browser.move(2, 2)
  await sleep(tool === 'civitai' ? 2500 : 900)
}

/** Capture the whole desk (top bar, pages, dock) or the clipped panel body. */
async function shoot(browser, file) {
  await browser.screenshot(file)
  return file
}

async function main() {
  const options = parsePreviewArgs(process.argv.slice(2))
  await mkdir(options.out, { recursive: true })
  let host
  /** @type {Browser | undefined} */
  let browser
  try {
    host = await startThrowawayHost({
      config: { upstream: options.upstream, prefix: '/comfyui' },
      dsh: options.dsh,
      keep: options.keep,
    })
    browser = await Browser.launch({ chrome: options.chrome, width: options.size[0], height: options.size[1], args: [`--lang=${options.locale}`] })
    await browser.setCookie({ ...host.cookie, url: host.origin })
    await browser.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `Object.defineProperty(navigator, 'languages', { get: () => ${JSON.stringify(options.locale === 'zh-CN' ? ['zh-CN', 'zh'] : [options.locale])}, configurable: true })`,
    })
    await browser.goto(host.origin)
    await browser.waitFor(`document.body.innerText.length > 0`, { label: 'the DSH shell', timeout: 30_000 })
    await sleep(1800)
    await dismissNotices(browser)
    await sleep(600)
    if (await browser.evaluate(`document.querySelector('${DOM.session}') === null`)) {
      await chooseWorkspace(browser, options.workspace)
    }
    await collapseSidebar(browser)

    for (const theme of options.themes) {
      await applyTheme(browser, theme, host.origin)
      for (const [label, dims] of [['', options.size], ...(options.narrow ? [['narrow-', options.narrow]] : [])]) {
        await browser.viewport(dims[0], dims[1])
        await sleep(450)
        for (const tool of options.pages) {
          await openTool(browser, tool)
          const name = `${theme}-${label}${tool}.png`
          await shoot(browser, resolve(options.out, name))
          console.log(`wrote ${resolve(options.out, name)}`)
        }
      }
    }
    console.log(`host stopped cleanly; screenshots in ${options.out}`)
  } finally {
    await browser?.close().catch(() => {})
    await host?.close()
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main().then(() => 0).catch(error => {
    console.error(String(error?.stack ?? error).replace(/([?&]token=)[^\s&]+/gu, '$1[redacted]'))
    return 1
  })
}
