/**
 * Boot a throwaway DSH web Host that mounts this checkout, hand back a signed
 * browser session, and clean everything up when the caller finishes.
 *
 * Screenshots never touch a user's live `dsh web` instance or search for its
 * auth token: this process starts its own Host on port 0 with its own
 * `DSH_HOME`, reads the launch URL that Host prints on stdout, and exchanges
 * that URL for the same cookie the browser would get.
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join, relative, resolve, sep } from 'node:path'
import { Browser, sleep } from '../test/ui/browser.mjs'
import { DOM, cookieFromLaunchUrl, parseCookiePair } from '../test/ui/panel.mjs'

export const ROOT = resolve(import.meta.dirname, '..')

/** @param {Browser} browser - the page. @param {string} label - the button label or aria-label. */
export async function clickVisibleButton(browser, label) {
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
 * A fresh DSH home shows onboarding notices first. Dismiss them so the
 * workspace picker and the panel can be clicked.
 * @param {Browser} browser - the page.
 */
export async function dismissNotices(browser) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const clicked = await browser.evaluate(`(() => {
      const isVisible = element => {
        const rect = element.getBoundingClientRect()
        const style = getComputedStyle(element)
        return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none'
      }
      const labelOf = item => (item.getAttribute('aria-label') ?? item.textContent ?? '').trim()
      const button = [...document.querySelectorAll('button')].find(item =>
        isVisible(item) && /^(continue|got it|close|close dialog|继续|开始使用|知道了|我知道了|关闭)$/iu
          .test(labelOf(item)))
      if (button === undefined) return false
      button.click()
      return true
    })()`)
    if (clicked !== true) break
    await sleep(600)
  }
  // Fresh homes also show a "Get started" sign-in card whose only action is
  // signing in. Escape first, then hide its mask so the picker behind it is
  // reachable in this throwaway browser only.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const dismissed = await browser.evaluate(`(() => {
      const isVisible = element => {
        const rect = element.getBoundingClientRect()
        const style = getComputedStyle(element)
        return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none'
      }
      const modalText = element => element.innerText ?? element.textContent ?? ''
      const masks = [...document.querySelectorAll('div[class*="mask"], [role="dialog"]')].filter(isVisible)
      const signInMask = masks.find(item => /get started|sign in|log in|登录|开始使用/iu.test(modalText(item)))
      if (!signInMask) return 'clear'
      const close = [...signInMask.querySelectorAll('button')].find(item => {
        if (!isVisible(item)) return false
        const label = (item.getAttribute('aria-label') ?? '').trim()
        return /close|关闭|not now|稍后/iu.test(label) || item.className.includes('close')
      })
      if (close) { close.click(); return 'clicked' }
      return 'blocked'
    })()`)
    if (dismissed === 'clear') return
    if (dismissed === 'clicked') {
      await sleep(500)
      continue
    }
    for (const type of ['rawKeyDown', 'keyUp']) {
      await browser.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    }
    await sleep(400)
    const stillBlocking = await browser.evaluate(`(() => {
      const mask = [...document.querySelectorAll('div[class*="mask"], [role="dialog"]')].find(item => {
        const rect = item.getBoundingClientRect()
        return rect.width > 0 && rect.height > 0 && /get started|sign in|log in|登录|开始使用/iu.test(item.innerText ?? item.textContent ?? '')
      })
      if (!mask) return false
      const fixed = mask.closest('div[class*="mask"]') ?? mask
      fixed.style.display = 'none'
      return true
    })()`)
    if (!stillBlocking) return
    await sleep(200)
  }
}

/**
 * Trigger a DOM click on the first element matching `selector`, bypassing
 * overlapping overlays or off-viewport positions. Throws when nothing matches.
 * @param {Browser} browser - the page.
 * @param {string} selector - CSS selector.
 */
export async function domClick(browser, selector) {
  const clicked = await browser.evaluate(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)})
    if (!(element instanceof HTMLElement)) return false
    element.click()
    return true
  })()`)
  if (clicked !== true) throw new Error(`no element matching ${selector} to click`)
}

/**
 * Choose the workspace the throwaway session opens. The picker lists home
 * folders, so `workspace` must sit inside `homedir()`.
 * @param {Browser} browser - the page.
 * @param {string} workspace - directory to pick.
 */
export async function chooseWorkspace(browser, workspace) {
  const home = homedir()
  const target = resolve(workspace)
  if (!target.startsWith(`${home}${sep}`)) {
    throw new Error(`workspace must be inside ${home}; the picker lists home folders`)
  }
  const clickMatching = async pattern => {
    const clicked = await browser.evaluate(`(() => {
      const pattern = ${pattern}
      const button = [...document.querySelectorAll('button')].find(item => {
        const rect = item.getBoundingClientRect()
        if (rect.width === 0 || rect.height === 0) return false
        return pattern.test((item.getAttribute('aria-label') ?? item.textContent ?? '').trim())
      })
      if (!button) return false
      button.click()
      return true
    })()`)
    if (clicked !== true) throw new Error(`no visible button matching ${String(pattern)}`)
  }
  await clickMatching(/^(?:choose workspace|选择工作区|选择工作目录)$/iu)
  await sleep(600)
  await browser.waitFor(`[...document.querySelectorAll('[role="dialog"] button')].some(item => /^(?:open|打开)$/iu.test((item.getAttribute('aria-label') ?? item.textContent ?? '').trim()))`, { label: 'the workspace picker', timeout: 10_000 })
  await sleep(500)
  for (const segment of relative(home, target).split(sep).filter(Boolean)) {
    await clickVisibleButton(browser, segment)
    await sleep(500)
  }
  await clickMatching(/^(?:open|打开)$/iu)
  await browser.waitFor(`document.querySelector('${DOM.session}') !== null`, { label: 'the throwaway draft session', timeout: 20_000 })
  await sleep(1200)
}

/** Collapse the workspace rail so screenshots frame the plugin, not the session list. */
export async function collapseSidebar(browser) {
  await browser.waitFor(`document.querySelector('button[data-sidebar-toggle]') !== null`, { label: 'the DSH sidebar toggle', timeout: 10_000 })
  const clicked = await browser.evaluate(`(() => {
    const button = document.querySelector('button[data-sidebar-toggle]')
    const label = button?.getAttribute('aria-label') ?? ''
    if (!button || /^(?:open sidebar|打开侧边栏)$/iu.test(label)) return true // already collapsed
    button.click()
    return true
  })()`)
  if (clicked !== true) throw new Error('could not collapse the DSH sidebar')
  await sleep(700)
}

/**
 * Start an isolated `dsh web` on port 0 with `root` as its scratch directory.
 * `config` is the plugin config passed through the loader patch. The returned
 * `close()` stops the Host and removes `root` unless `keep` is true.
 *
 * @param {object} options
 * @param {any} options.config - plugin configuration object.
 * @param {string} [options.dsh] - `dsh` executable or path (defaults to `dsh` on PATH).
 * @param {boolean} [options.keep] - keep the throwaway home on close.
 * @param {boolean} [options.profile] - put the patch in the temporary editable web profile.
 * @param {string} [options.prefix] - temp directory name prefix.
 * @param {(log: string) => Promise<void> | void} [options.onCloseLog] - receives Host stdout/stderr on close.
 * @returns {Promise<{origin: string, launch: string, cookie: {name: string, value: string}, root: string, close: () => Promise<void>}>}
 */
export async function startThrowawayHost({ config, dsh = 'dsh', keep = false, profile = false, prefix = 'comfy-throwaway-', onCloseLog }) {
  const root = await realpath(await mkdtemp(join(tmpdir(), prefix)))
  await mkdir(join(root, 'node_modules'), { recursive: true })
  await symlink(ROOT, join(root, 'node_modules', 'dsh-comfyui-panel'), 'dir')
  const patch = profile ? join(root, 'dsh', 'profiles', 'web', 'cordis.patch.yml') : join(root, 'preview.patch.json')
  if (profile) await mkdir(join(root, 'dsh', 'profiles', 'web'), { recursive: true })
  await writeFile(patch, JSON.stringify([{ insert: [{ id: 'dsh-comfyui-panel', name: 'dsh-comfyui-panel', config }] }]))

  const host = spawn(dsh, ['web', ...(profile ? [] : ['--patch', patch]), '--host', '127.0.0.1', '--port', '0', '--no-open'], {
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
  const exited = new Promise(resolveExit => { host.once('close', code => { resolveExit(code) }) })
  let log = ''
  for (const stream of [host.stdout, host.stderr]) stream?.on('data', chunk => { log += chunk.toString() })

  const close = async () => {
    if (host.exitCode === null) {
      host.kill('SIGTERM')
      const watchdog = setTimeout(() => { host.kill('SIGKILL') }, 20_000)
      await exited.catch(() => undefined)
      clearTimeout(watchdog)
    }
    await onCloseLog?.(log)
    if (keep) console.log(`kept the throwaway home at ${root}`)
    else await rm(root, { recursive: true, force: true })
  }

  try {
    let launch
    const deadline = Date.now() + 45_000
    while (launch === undefined && host.exitCode === null && Date.now() < deadline) {
      launch = log.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[^\s'"`]+/u)?.[0]
      if (launch === undefined) await sleep(150)
    }
    assert.ok(launch, `the throwaway Host printed no launch address:\n${log.slice(-2000)}`)
    const origin = new URL(launch).origin
    const cookie = parseCookiePair(await cookieFromLaunchUrl(launch))
    return { origin, launch, cookie, root, close }
  } catch (error) {
    await close()
    throw error
  }
}
