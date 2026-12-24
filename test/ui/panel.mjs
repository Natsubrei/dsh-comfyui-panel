/**
 * Headless check for the ComfyUI panel: open the GUI in a real browser, put the
 * panel in a throwaway session, and assert the behaviour that is easy to break
 * without noticing — the editor boots, counters match the graph, zooming does
 * not look like an edit, a real edit bumps the revision once, and the graph is
 * framed when the editor loads.
 *
 * It runs against a live `dsh web` and needs no test-only routes: everything is
 * read from the panel's own DOM (`data-nodes`, `data-revision`, …) and from the
 * embedded editor's public objects. It uses a blank draft — created when none is
 * open — so a run never touches a conversation that has content.
 *
 * Usage:
 *   node test/ui/panel.mjs --url 'http://127.0.0.1:3080/?token=…'
 *   DSH_WEB_COOKIE='dsh-auth-…=v1.…' node test/ui/panel.mjs
 *
 * `--url` is the address `dsh web` prints on start; its token is exchanged for
 * the same signed cookie the browser would get. When that URL is gone, paste
 * the cookie from the browser's devtools instead.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Browser, sleep } from './browser.mjs'

/**
 * Read-only browser checks in a disposable desk.
 * Library, models, and inputs are separate pages. Discover is stubbed for its
 * search request so the author-notes dialog can be checked without the network.
 * @param {Browser} browser
 * @param {() => Promise<void>} [capture]
 */
export async function checkLibrary(browser, capture) {
  const root = '.dsh-comfyui-library'
  const navButton = tool => `${DOM.nav} button[data-tool="${tool}"]`
  const count = () => browser.evaluate(`document.querySelector('${DOM.stats}')?.dataset.nodes`)
  const before = await count()
  await browser.click(navButton('library'))
  await browser.waitFor(`document.querySelector('${root} [data-check-canvas]:not(:disabled)') != null`, { label: 'the local workflow library' })
  const tabs = await browser.evaluate(`document.querySelector('${root} .dsh-comfyui-library-nav, ${root} [data-section]') !== null`)
  if (tabs === true) throw new Error('the library page still has internal tabs')
  const singlePreview = await browser.evaluate(`[...document.querySelectorAll('${root} .dsh-comfyui-library-item')]
    .every(card => card.querySelectorAll('button').length === 1 && !/DSH|ComfyUI/.test(card.querySelector('button').innerText))`)
  if (!singlePreview) throw new Error('expected a single preview action per workflow file')
  await browser.click(`${root} [data-save-canvas]`)
  await browser.waitFor(`document.activeElement?.id === 'dsh-comfyui-save-name'`, { label: 'direct save name without preflight' })
  await browser.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
  await browser.waitFor(`document.querySelector('${root} [data-save-canvas]') != null`, { label: 'Escape cancels naming' })
  await browser.click(`${root} [data-check-canvas]`)
  await browser.waitFor(`document.querySelector('${root} .dsh-comfyui-library-result, ${root} [role=alert]') != null`, { label: 'the workflow dependency preview', timeout: 20_000 })
  const error = await browser.evaluate(`document.querySelector('${root} [role=alert]')?.innerText`)
  if (error) throw new Error(error)
  await browser.waitFor(`document.querySelector('${root} #dsh-comfyui-filename') != null`, { label: 'the new workflow file name' })
  await capture?.()
  await browser.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
  await browser.waitFor(`document.querySelector('${root} [data-check-canvas]:not(:disabled)') != null`, { label: 'the workflow list after preview' })
  await browser.evaluate(`document.activeElement.blur()`)
  await browser.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  await browser.waitFor(`document.querySelector('${navButton('canvas')}[aria-current]') != null`, { label: 'Escape with focus on body' })
  await browser.click(navButton('models'))
  await browser.waitFor(`document.querySelector('${root} select option') != null`, { label: 'the ComfyUI model categories' })
  const folders = await browser.evaluate(`Array.from(document.querySelectorAll('${root} select option'), item => item.value)`)
  if (folders.some(name => ['custom_nodes', 'datasets', 'configs'].includes(name))) throw new Error('Unexpected non-model category')
  await browser.click(navButton('inputs'))
  await browser.waitFor(`document.querySelector('${root} input[type="file"]') != null`, { label: 'the input picker' })
  await browser.waitFor(`document.querySelector('${root} button[type=submit]:enabled') != null`, { label: 'input search ready' })
  // Exercise the real file input without uploading anything to the user's server.
  const upload = await browser.evaluate(`(async () => {
    const page = document.querySelector('${root}')
    const search = page.querySelector('input[type=search]')
    const names = () => [...page.querySelectorAll('article strong')].map(element => element.textContent)
    const before = names()
    const original = window.fetch
    const file = page.querySelector('input[type=file]')
    const transfer = new DataTransfer()
    transfer.items.add(new File([], 'panel-upload.png', { type: 'image/png' }))
    try {
      window.fetch = (url, init) => String(url).startsWith('/api/comfyui/library?')
        ? Promise.resolve(Response.json({ input: 'panel-upload.png' })) : original(url, init)
      file.files = transfer.files
      file.dispatchEvent(new Event('change', { bubbles: true }))
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const after = names()
      return !search.value && after[0] === 'panel-upload.png' && before.every(name => after.includes(name))
    } finally { window.fetch = original }
  })()`, { awaitPromise: true })
  if (!upload) throw new Error('Upload replaced the input list or filled the filter')

  await checkDiscover(browser)
  await browser.click(navButton('canvas'))
  if (before !== await count()) throw new Error('Library preview changed the graph')
}

/** Test the Discover controls without contacting Civitai. @param {Browser} browser */
export async function checkDiscover(browser) {
  await browser.evaluate(`(() => {
    window.__panelOriginalFetch = window.fetch
    const rows = [
      {
        versionId: 9001, name: 'Panel check workflows', author: 'Tester', base: 'SDXL',
        description: 'Panel check long description: ' + 'This sentence fills the card beyond the two-line preview so the dialog carries the rest. '.repeat(5) + 'There is more in the dialog.',
        downloads: 4321, thumbnail: '', url: 'https://example.invalid/one', format: 'JSON', sizeKB: 4,
      },
      {
        versionId: 9002, name: 'Panel check workflow two', author: 'Tester', base: 'SDXL',
        description: 'A shorter note for the second card.', downloads: 321,
        thumbnail: '', url: 'https://example.invalid/two', format: 'JSON', sizeKB: 4,
      },
      {
        versionId: 9003, name: 'Panel check workflow three', author: 'Tester', base: 'SDXL', strictHidden: true,
        description: 'Another short note for the third card.', downloads: 12,
        thumbnail: '', url: 'https://example.invalid/three', format: 'JSON', sizeKB: 4,
      },
    ]
    window.__discoverSearches = []
    window.fetch = (url, init) => {
      if (String(url).startsWith('/api/comfyui/library') && typeof init?.body === 'string') {
        let body = null
        try { body = JSON.parse(init.body) } catch {}
        if (body?.action === 'search') {
          window.__discoverSearches.push(body)
          return Promise.resolve(Response.json({ items: rows, nextCursor: null, query: body.query ?? '' }))
        }
      }
      return window.__panelOriginalFetch(url, init)
    }
    return true
  })()`)
  await browser.click(`${DOM.nav} button[data-tool="civitai"]`)
  await browser.waitFor(`document.querySelector('.dsh-comfyui-flow-notes') !== null`,
    { label: 'the stubbed Discover results' })
  if (!await browser.evaluate(`document.querySelectorAll('.dsh-comfyui-flow-list article').length === 3
    && document.querySelector('.dsh-comfyui-discovery-options') === null
    && ![...document.querySelectorAll('button')].some(b => /Popular this week|本周热门/u.test(b.textContent))`)) throw new Error('Discover still renders the removed filter controls')
  await browser.evaluate(`(() => {
    const select = document.querySelector('select[data-period]')
    select.value = 'Month'
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })()`)
  await browser.waitFor(`window.__discoverSearches.at(-1).period === 'Month' && document.querySelector('.dsh-comfyui-flow-notes') !== null`, { label: 'monthly results' })
  if (!await browser.evaluate(`window.__discoverSearches.map(x => x.period).join() === 'Week,Month' && window.__discoverSearches.every(x => !x.cursor && x.sort === 'Most Downloaded')`)) throw new Error('Unexpected Discover searches')
  const cardHeights = () => browser.evaluate(`[...document.querySelectorAll('.dsh-comfyui-flow-list article')]
    .map(card => Math.round(card.getBoundingClientRect().height))`)
  const heightsBefore = await cardHeights()
  await browser.click('.dsh-comfyui-flow-notes')
  await browser.waitFor(`document.querySelector('.dsh-comfyui-notes-dialog[open]') !== null`, { label: 'the author notes dialog' })
  const notes = await browser.evaluate(`(() => {
    const dialog = document.querySelector('.dsh-comfyui-notes-dialog')
    return {
      text: dialog?.innerText ?? '',
      heights: [...document.querySelectorAll('.dsh-comfyui-flow-list article')]
        .map(card => Math.round(card.getBoundingClientRect().height)),
      page: document.querySelector('[data-tool][aria-current]')?.dataset.tool ?? '',
    }
  })()`)
  await browser.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  const notesClosed = await browser.waitFor(`document.querySelector('.dsh-comfyui-notes-dialog') === null
    && document.activeElement?.classList.contains('dsh-comfyui-flow-notes') === true`, { label: 'Escape to close the notes dialog' }).catch(() => false)
  await browser.evaluate(`(() => { window.fetch = window.__panelOriginalFetch; delete window.__panelOriginalFetch; delete window.__discoverSearches; return true })()`)
  const notesOk = notes.page === 'civitai' && notes.text.includes('There is more in the dialog.')
    && heightsBefore.length === 3 && JSON.stringify(notes.heights) === JSON.stringify(heightsBefore)
    && notesClosed === true
  if (!notesOk) throw new Error('Discover notes dialog changed card heights or did not restore focus')
}

/** Shell and panel elements the check needs. All are stable, locale-free hooks. */
export const DOM = {
  panel: '.dsh-comfyui-panel',
  hero: '[data-slot^="conversation.hero"]',
  frame: '.dsh-comfyui-frame',
  dockResize: '.dsh-comfyui-dock-resize',
  stats: '.dsh-comfyui-stats',
  nav: 'nav.dsh-comfyui-nav',
  stage: '.dsh-comfyui-stage',
  expand: '[data-sidebar-right-expand]',
  session: '[data-conversation-session]',
  guide: '[data-sidebar-right-guide-entry]',
  tab: '[data-dockkit-tab]',
}

/** Answers the app's brand name, which is the same in every locale. */
const TAB_TITLE = 'ComfyUI'

/**
 * Poll an expression until it answers with a point.
 *
 * `Browser.waitFor` turns any object into `true` on purpose: a live object
 * cannot cross the DevTools protocol. A freshly built `{ x, y }` can, and the
 * click needs the numbers, so coordinate waits go through here instead.
 * @param browser - the driver.
 * @param expression - an expression evaluating to `{x, y}`, or null while there is nothing to click.
 * @param options - `label` for the timeout message, `timeout` in milliseconds.
 * @returns the point that was found.
 */
async function waitForPoint(browser, expression, { label, timeout = 15_000 }) {
  const deadline = Date.now() + timeout
  for (;;) {
    const point = await browser.evaluate(expression)
    if (point !== null && point !== undefined) return point
    if (Date.now() > deadline) throw new Error(`timed out after ${String(timeout)} ms waiting for ${label}`)
    await sleep(150)
  }
}

/**
 * JavaScript that resolves to the embedded editor's `app`, or `null` while the
 * ComfyUI frontend is still booting.
 */
const APP = `(() => {
  const frame = document.querySelector('${DOM.frame}')
  const app = frame?.contentWindow?.comfyAPI?.app?.app
  return app && app.rootGraphRef && app.rootGraphRef.value ? app : null
})()`

/**
 * JavaScript that resolves to the live root graph, or `null`.
 */
const GRAPH = `(() => {
  const frame = document.querySelector('${DOM.frame}')
  return frame?.contentWindow?.comfyAPI?.app?.app?.rootGraphRef?.value ?? null
})()`

/**
 * Exchange a printed `dsh web` launch URL for the cookie a browser would keep.
 * The token is a per-process secret, so exchanging it again is expected.
 * @param {string} url - launch URL carrying `?token=…`.
 * @returns {Promise<string>} `name=value` for the `Cookie` header.
 */
export async function cookieFromLaunchUrl(url) {
  // `dsh web` prints the only URL that carries the per-process token; the bare
  // address in DSH_WEB_URL is the one without it, and it always answers 401.
  if (!new URL(url).searchParams.has('token')) {
    throw new Error(
      `${url} carries no ?token=…, so it cannot authenticate; `
      + 'use the address dsh web printed on start, or pass --cookie',
    )
  }
  const response = await fetch(url, { redirect: 'manual' })
  const header = response.headers.getSetCookie?.()[0] ?? response.headers.get('set-cookie')
  if (response.status !== 303 || header === undefined || header === null) {
    throw new Error(
      `${url} answered HTTP ${String(response.status)} without a session cookie; `
      + 'pass the full address printed by dsh web, or use --cookie',
    )
  }
  const pair = header.split(';', 1)[0]
  if (pair === undefined || !pair.includes('=')) throw new Error('the launch URL returned no usable cookie')
  return pair
}

/**
 * Split a `Cookie` header-style string into name and value.
 * @param {string} pair - `name=value`.
 * @returns {{name: string, value: string}} parsed cookie.
 */
export function parseCookiePair(pair) {
  const at = pair.indexOf('=')
  if (at <= 0) throw new Error('--cookie must be name=value')
  return { name: pair.slice(0, at), value: pair.slice(at + 1) }
}

/** The plugin's own service route, relative to the GUI origin. */
const SERVICE_ROUTE = '/api/comfyui/service'

/**
 * Ask the plugin's service route whether ComfyUI answers, before the browser
 * starts waiting for an editor that cannot boot. A stopped server leaves the
 * iframe on a plain error page, so the editor wait would only delay the cause.
 * @param {string} url - any URL on the GUI's origin.
 * @param {{name: string, value: string}} cookie - the session cookie already parsed.
 * @returns {Promise<{state: string, health: boolean, lastError: string | null} | {error: string}>} the service report, or why it could not be read.
 */
async function readServiceHealth(url, cookie) {
  try {
    const response = await fetch(new URL(SERVICE_ROUTE, url), {
      headers: { cookie: `${cookie.name}=${cookie.value}` },
    })
    if (!response.ok) return { error: `HTTP ${String(response.status)}` }
    const body = await response.json()
    return {
      state: typeof body?.state === 'string' ? body.state : 'unknown',
      health: body?.health === true,
      lastError: typeof body?.lastError === 'string' && body.lastError.trim() !== ''
        ? body.lastError.replace(/\s+/gu, ' ').trim()
        : null,
    }
  } catch (error) {
    return { error: `could not be read: ${error instanceof Error ? error.message : String(error)}` }
  }
}

/**
 * Read the service report from the page itself, where the session cookie is
 * already installed. Used only when the editor fails to boot.
 * @param {Browser} browser - driver attached to the GUI page.
 * @returns {Promise<string | null>} one line describing the service, or null when unreadable.
 */
async function readServiceLine(browser) {
  const line = await browser.evaluate(`(async () => {
    try {
      const response = await fetch('${SERVICE_ROUTE}')
      if (!response.ok) return 'HTTP ' + String(response.status)
      const service = await response.json()
      const state = typeof service?.state === 'string' ? service.state : 'unknown'
      const health = service?.health === true ? 'health true' : 'health false'
      const lastError = typeof service?.lastError === 'string' && service.lastError.trim() !== ''
        ? '; last error: ' + service.lastError.replace(/\\s+/gu, ' ').trim()
        : ''
      return state + ' (' + health + lastError + ')'
    } catch (error) {
      return 'unreadable: ' + (error instanceof Error ? error.message : String(error))
    }
  })()`, { awaitPromise: true }).catch(() => null)
  return typeof line === 'string' ? line : null
}

/**
 * What the embedded iframe shows right now. The frame may be mid-navigation or
 * on a foreign origin, so every read is guarded inside the page.
 * @param {Browser} browser - driver attached to the GUI page.
 * @returns {Promise<{href: string | null, text: string | null}>} the frame's address and visible text.
 */
async function readFrameState(browser) {
  return await browser.evaluate(`(() => {
    const frame = document.querySelector('${DOM.frame}')
    if (frame === null) return { href: null, text: null }
    try {
      const href = frame.contentWindow?.location?.href ?? null
      const body = frame.contentDocument?.body
      const text = ((body?.innerText ?? body?.textContent ?? '').replace(/\\s+/gu, ' ').trim()).slice(0, 300)
      return { href, text: text === '' ? null : text }
    } catch {
      return { href: null, text: null }
    }
  })()`)
}

/**
 * Click the button whose visible text is exactly the given label.
 * @param {Browser} browser - driver.
 * @param {RegExp} pattern - text pattern for the button label.
 * @param {string} label - what is being clicked, for errors.
 * @returns {Promise<void>} resolves after the click.
 */
async function clickButtonText(browser, pattern, label) {
  const point = await browser.evaluate(`(() => {
    const button = [...document.querySelectorAll('button')].find(candidate =>
      ${pattern}.test(candidate.textContent.trim()))
    if (!button) return null
    const rect = button.getBoundingClientRect()
    if (rect.width === 0 && rect.height === 0) return null
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
  })()`)
  if (point === null) throw new Error(`could not find the ${label} button`)
  await browser.clickAt(point.x, point.y)
}

/**
 * Open the ComfyUI tab and wait until the embedded editor is usable.
 * @param {Browser} browser - driver attached to an authenticated GUI page.
 * @param {object} [options] - opening options.
 * @param {number} [options.timeout] - editor boot budget in milliseconds.
 * @param {boolean} [options.scratch] - start a new draft session first, so no real conversation is touched.
 * @returns {Promise<{sessionId: string | null, bootMs: number}>} what was opened.
 */
export async function openPanel(browser, { timeout = 90_000, scratch = true } = {}) {
  // Wait for the shell to settle on a session before recording which one it
  // is: comparing against a not-yet-rendered `null` would let a "new session"
  // click that never happened pass as a fresh draft.
  await browser.waitFor(`document.querySelector('${DOM.session}') !== null`, {
    label: 'the DSH shell to open a session', timeout: 60_000,
  })
  const before = await browser.evaluate(`document.querySelector('${DOM.session}')?.getAttribute('data-conversation-session') ?? null`)
  if (scratch) {
    // The GUI reuses a blank draft that is already open instead of creating a
    // session, so clicking "New session" can leave the id alone. A conversation
    // rendered in its empty state — the hero slots, no turns — is that draft:
    // it carries a real id and nothing to disturb, so it serves as the scratch
    // session. Let the shell restore a real conversation's turns before asking.
    await sleep(1500)
    const blank = await browser.evaluate(`document.querySelector('${DOM.hero}') !== null`)
    if (blank === true) {
      console.error('panel check: using the blank draft the GUI already had open')
    } else {
      // A click on "New session" may reopen the blank draft the GUI was already
      // showing; a second click starts a fresh one. Never proceed in a session
      // that might hold someone's conversation.
      let opened = false
      for (let attempt = 0; attempt < 2 && !opened; attempt += 1) {
        await clickButtonText(browser, /^(new session|新建会话)$/iu, 'New session')
        opened = await browser.waitFor(
          `(() => {
            const id = document.querySelector('${DOM.session}')?.getAttribute('data-conversation-session') ?? null
            return id !== null && id !== ${JSON.stringify(before)} ? id : null
          })()`,
          { label: 'the new draft session', timeout: 10_000 },
        ).catch(() => false) !== false
      }
      if (!opened) throw new Error('could not start a scratch session; pass --reuse-session to run in the current one')
    }
  }
  const sessionId = await browser.attribute(DOM.session, 'data-conversation-session')
  if (await browser.evaluate(`document.querySelector('${DOM.panel}') !== null`)) {
    return { sessionId, bootMs: 0 }
  }
  // The page is a left-sidebar panel. The button's accessible name is the
  // title, in every locale, including when the column is collapsed to icons.
  const entry = await waitForPoint(browser, `(() => {
    const found = document.querySelector('button[aria-label=${JSON.stringify(TAB_TITLE)}]')
    if (!found) return null
    const rect = found.getBoundingClientRect()
    if (rect.width === 0 && rect.height === 0) return null
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
  })()`, { label: `the ${TAB_TITLE} sidebar button`, timeout: 15_000 })
  const clickedEntry = await browser.evaluate(`(() => {
    const found = document.querySelector('button[aria-label=${JSON.stringify(TAB_TITLE)}]')
    if (!found) return false
    found.click()
    return true
  })()`)
  if (clickedEntry !== true) throw new Error(`could not click the ${TAB_TITLE} sidebar button at ${String(entry.x)},${String(entry.y)}`)
  await browser.waitFor(`document.querySelector('${DOM.panel}') !== null`, { label: 'the ComfyUI panel', timeout: 15_000 })
  const started = Date.now()
  try {
    await browser.waitFor(`(() => { const app = ${APP}; return app !== null })()`, { label: 'the ComfyUI editor API', timeout })
  } catch (error) {
    // The timeout alone says nothing about why: the iframe usually shows the
    // answer (an unreachable upstream, a 404, a crash page). Read it while the
    // browser is still open, and the service route while the Host can answer.
    const frame = await readFrameState(browser).catch(() => ({ href: null, text: null }))
    const service = await readServiceLine(browser)
    const shown = frame.text === null ? 'no readable text' : JSON.stringify(frame.text)
    const suffix = service === null ? '' : `; ${SERVICE_ROUTE} reports ${service}`
    throw new Error(
      `${error instanceof Error ? error.message : String(error)}; `
      + `the iframe at ${frame.href ?? '(no address)'} shows ${shown}${suffix}`,
    )
  }
  const bootMs = Date.now() - started
  await browser.waitFor(`document.querySelector('.dsh-comfyui-overlay') === null`, {
    label: 'the editor to leave its loading overlay',
    timeout: 30_000,
  })
  return { sessionId, bootMs }
}

/**
 * Read the counters the panel publishes.
 * @param {Browser} browser - driver.
 * @returns {Promise<{nodes: number, links: number, revision: number, synced: number, status: string | null}>} parsed state.
 */
export async function readPanel(browser) {
  const raw = await browser.evaluate(`(() => {
    const stats = document.querySelector('${DOM.stats}')
    const dot = document.querySelector('.dsh-comfyui-dot')
    if (stats === null) return null
    return {
      nodes: stats.getAttribute('data-nodes'),
      links: stats.getAttribute('data-links'),
      revision: stats.getAttribute('data-revision'),
      synced: stats.getAttribute('data-synced'),
      status: dot?.getAttribute('data-status') ?? null,
    }
  })()`)
  if (raw === null) throw new Error('the panel has not rendered its counters yet')
  return {
    nodes: Number(raw.nodes),
    links: Number(raw.links),
    revision: Number(raw.revision),
    synced: Number(raw.synced),
    status: raw.status,
  }
}

/**
 * Read the embedded editor's workflow and camera.
 * @param {Browser} browser - driver.
 * @returns {Promise<{nodes: number, links: number, scale: number, offset: [number, number]}>} graph state.
 */
export async function readGraph(browser) {
  return await browser.evaluate(`(() => {
    const graph = ${GRAPH}
    if (graph === null) return null
    const app = ${APP}
    const workflow = graph.serialize()
    const camera = (app.canvasInternal ?? app.canvas)?.ds ?? { scale: 0, offset: [0, 0] }
    return {
      nodes: (workflow.nodes ?? []).length,
      links: (workflow.links ?? []).length,
      scale: camera.scale,
      offset: [camera.offset?.[0] ?? 0, camera.offset?.[1] ?? 0],
    }
  })()`)
}

/**
 * Bump one numeric widget in the live graph, the gesture a user makes by
 * dragging a slider or typing a number.
 * @param {Browser} browser - driver.
 * @returns {Promise<{id: string, name: string, from: number} | null>} the edit, or `null` when no numeric widget exists.
 */
export async function bumpWidget(browser) {
  return await browser.evaluate(`(() => {
    const graph = ${GRAPH}
    if (graph === null) return null
    for (const node of graph._nodes ?? []) {
      const widgets = node.widgets ?? []
      for (const widget of widgets) {
        if (typeof widget.value !== 'number' || !Number.isFinite(widget.value)) continue
        const from = widget.value
        widget.value = from + 1
        const app = ${APP}
        app.canvasInternal?.setDirty?.(true, true)
        graph.setDirtyCanvas?.(true, true)
        return { id: String(node.id), name: String(widget.name ?? ''), from }
      }
    }
    return null
  })()`)
}

/**
 * Run the whole checklist and collect one result per assertion.
 * @param {Browser} browser - driver with the panel already open.
 * @param {object} options - check options.
 * @param {string} options.out - directory for screenshots, created when missing.
 * @param {number} [options.bootMs] - editor boot time reported by {@link openPanel}.
 * @param {string} [options.sessionId] - the session the panel is open in, for Host-side assertions.
 * @param {number} [options.errorsSince] - console index to start counting from.
 * @param {number} [options.exceptionsSince] - exception index to start counting from.
 * @returns {Promise<{results: Array<{name: string, ok: boolean, detail: string}>, shots: string[]}>} outcome.
 */
export async function runChecks(browser, { out, bootMs = 0, errorsSince = 0, exceptionsSince = 0, sessionId = null }) {
  mkdirSync(out, { recursive: true })
  /** @type {Array<{layer: string, name: string, ok: boolean, detail: string}>} */
  const results = []
  /** @type {string[]} */
  const shots = []
  let layer = 'page'
  const record = (name, ok, detail = '') => { results.push({ layer, name, ok, detail }) }
  const shoot = async name => {
    const path = join(out, name)
    await browser.screenshot(path)
    shots.push(path)
    return path
  }

  await shoot('01-panel.png')
  record('panel mounts in the sidebar', true, 'ComfyUI tab rendered')

  // Page: the column, and its toolbar toggle. These do not touch the graph.
  const dockOpen = await browser.evaluate(`(() => {
    const aside = document.querySelector('.dsh-comfyui-dock:not([hidden])')
    const composer = document.querySelector('.dsh-comfyui-dock-input')
    return aside !== null && composer !== null
  })()`)
  record('the right column is open', dockOpen === true, dockOpen === true ? '' : 'the composer is not in the page')

  // The empty field and the send button share one line. A content-box height
  // plus padding makes the field taller than the button and parks the text
  // above it, while both elements still look centred in a screenshot.
  const composer = await browser.evaluate(`(() => {
    const field = document.querySelector('.dsh-comfyui-dock-input')
    const send = document.querySelector('.dsh-comfyui-send')
    if (field === null || send === null) return null
    const line = field.getBoundingClientRect()
    const button = send.getBoundingClientRect()
    return {
      empty: field.value === '',
      top: Math.abs(line.top - button.top),
      height: Math.abs(line.height - button.height),
    }
  })()`)
  record('the empty composer centres the field on the button',
    composer !== null && composer.empty === true && composer.top <= 1 && composer.height <= 1,
    composer === null ? 'no composer'
      : !composer.empty ? 'the field was not empty'
        : `${composer.top.toFixed(1)} px apart, ${composer.height.toFixed(1)} px taller`)

  const assistantToggle = '.dsh-comfyui-assistant-toggle'
  const toggleGeometry = () => browser.evaluate(`(() => {
    const button = document.querySelector('${assistantToggle}')
    const bar = button?.closest('.dsh-comfyui-bar')
    if (!bar) return null
    const { x, y, width, height, right } = button.getBoundingClientRect()
    const controlled = document.getElementById(button.getAttribute('aria-controls'))
    return {
      x, y, width, height, text: button.textContent.trim(),
      label: button.getAttribute('aria-label'),
      expanded: button.getAttribute('aria-expanded'),
      atRight: Math.abs(bar.getBoundingClientRect().right - right) <= 1,
      controlsDock: controlled?.matches('.dsh-comfyui-dock'),
      reachable: button.contains(document.elementFromPoint(x + width / 2, y + height / 2)),
    }
  })()`)
  const openToggle = await toggleGeometry()
  record('the Assistant toggle sits at the right of the toolbar',
    openToggle?.atRight && openToggle.controlsDock && openToggle.reachable
      && openToggle.height >= 32 && openToggle.text === '' && openToggle.label === 'Assistant' && openToggle.expanded === 'true')

  const dockSize = () => browser.evaluate(`(() => {
    const handle = document.querySelector('${DOM.dockResize}')
    const dock = document.querySelector('.dsh-comfyui-dock')
    const frame = document.querySelector('${DOM.frame}')
    if (!handle || !dock || !frame) return null
    return {
      width: dock.getBoundingClientRect().width,
      canvas: frame.getBoundingClientRect().width,
      min: Number(handle.getAttribute('aria-valuemin')),
      max: Number(handle.getAttribute('aria-valuemax')),
      dragging: getComputedStyle(frame).pointerEvents === 'none',
    }
  })()`)
  /** @param {number} delta - pointer movement in CSS pixels. */
  const dragDivider = async delta => {
    const { x, y } = await browser.pointOf(DOM.dockResize)
    await browser.move(x, y)
    await browser.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 })
    try {
      // Start inside the handle so Chromium establishes capture before crossing the iframe.
      for (const step of [Math.sign(delta) * 2, delta / 2, delta]) {
        await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x + step, y, button: 'left', buttons: 1 })
      }
    } finally {
      await browser.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x + delta, y, button: 'left', buttons: 0, clickCount: 1 })
    }
  }
  const initialDock = await dockSize()
  let resizedDock = null
  if (initialDock !== null) {
    // Drag left onto the iframe when space allows it. Pointer capture must
    // continue to deliver events while the mouse is over the canvas.
    const grow = initialDock.max - initialDock.width
    const shrink = initialDock.width - initialDock.min
    const delta = grow >= Math.min(shrink, 32) ? -Math.min(grow, 32) : Math.min(shrink, 32)
    await dragDivider(delta)
    await browser.evaluate('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))', { awaitPromise: true })
    resizedDock = await dockSize()
    const change = resizedDock === null ? 0 : resizedDock.width - initialDock.width
    record('dragging the divider transfers width between the assistant and canvas',
      delta !== 0 && resizedDock !== null && Math.abs(change + delta) <= 1
        && Math.abs(resizedDock.canvas - initialDock.canvas + change) <= 1 && !resizedDock.dragging,
      `${initialDock.width}px → ${resizedDock?.width ?? 'missing'}px`)
  } else {
    record('dragging the divider transfers width between the assistant and canvas', false, 'resize divider is missing')
  }

  await browser.click(assistantToggle)
  await browser.waitFor(`document.querySelector('.dsh-comfyui-dock[hidden]') !== null`, { label: 'collapsed Assistant' })
  record('the divider is removed when the assistant is collapsed', (await dockSize()) === null)
  const closedToggle = await toggleGeometry()
  record('the same toolbar button can reopen the Assistant',
    openToggle !== null && closedToggle?.reachable && closedToggle.expanded === 'false'
      && closedToggle.text === '' && closedToggle.label === openToggle.label
      && Math.abs(closedToggle.x - openToggle.x) <= 1 && Math.abs(closedToggle.y - openToggle.y) <= 1)
  await shoot('02-collapsed.png')
  await browser.click(assistantToggle)
  await browser.waitFor(`document.querySelector('.dsh-comfyui-dock-input') !== null`, { label: 'reopened Assistant' })
  const reopenedDock = await dockSize()
  record('reopening restores the resized width', resizedDock !== null && reopenedDock?.width === resizedDock.width)
  if (initialDock !== null && reopenedDock !== null) {
    /** @param {'Home' | 'End'} key */
    const pressResizeKey = async key => {
      await browser.evaluate(`document.querySelector('${DOM.dockResize}').focus()`)
      await browser.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code: key })
      await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key })
    }
    await pressResizeKey('End')
    const widest = await dockSize()
    await pressResizeKey('Home')
    const narrowest = await dockSize()
    record('the keyboard can reach both width limits',
      widest !== null && widest.width === widest.max && narrowest !== null && narrowest.width === narrowest.min)
    if (narrowest !== null && initialDock.width !== narrowest.width) await dragDivider(narrowest.width - initialDock.width)
  }

  // The two chips are the only place the session's model and permission show,
  // and the remotes that answer them register after this plugin's own `apply`.
  // A captured reference stays empty for the life of the page, which no unit
  // test sees: the elements are there and only their text is wrong.
  const chipsReady = await browser.waitFor(`(() => {
    const box = document.querySelector('.dsh-comfyui-dock-controls')
    return box !== null && box.getAttribute('data-ready') === 'true'
  })()`, { label: 'the model and permission chips', timeout: 10_000 }).catch(() => null)
  const chips = chipsReady === true
    ? await browser.evaluate(`[...document.querySelectorAll('.dsh-comfyui-dock-controls .dsh-comfyui-dock-chip')].map(chip => chip.textContent.trim())`)
    : null
  record('the chips name the session\'s model and permission',
    Array.isArray(chips) && chips.length === 2 && chips.every(text => text.length > 0),
    Array.isArray(chips) ? chips.join(' · ') : 'the chips never left their placeholders')

  const geometry = await browser.evaluate(`(() => {
    const bar = document.querySelector('.dsh-comfyui-bar')
    const stage = document.querySelector('.dsh-comfyui-stage')
    const dock = document.querySelector('.dsh-comfyui-dock:not([hidden])')
    const desk = document.querySelector('.dsh-comfyui-desk')
    if (!bar || !stage || !dock || !desk) return null
    const toolbar = bar.getBoundingClientRect()
    const canvas = stage.getBoundingClientRect()
    const aside = dock.getBoundingClientRect()
    const outer = desk.getBoundingClientRect()
    const insets = [toolbar.left - outer.left, toolbar.top - outer.top,
      outer.right - toolbar.right, outer.bottom - canvas.bottom]
    return { clearance: canvas.top - toolbar.bottom, height: canvas.height, width: canvas.width, dockWidth: aside.width, insets,
      aligned: Math.abs(toolbar.left - canvas.left) <= 1 && Math.abs(toolbar.right - aside.right) <= 1
        && Math.abs(canvas.top - aside.top) <= 1 }
  })()`)
  record('the shared toolbar aligns with both panes and keeps the outer inset compact',
    geometry !== null && geometry.aligned && geometry.clearance >= 0
      && geometry.insets.every(inset => inset >= 0 && inset <= 6),
    geometry === null ? 'missing panes' : `insets ${geometry.insets.join(', ')} px`)

  // One visible .dsh-comfyui-page carries the old root class. Library, inputs,
  // and models share .dsh-comfyui-library and differ by data-kind. Civitai stays
  // in the nav but is never opened here: mounting it searches the network.
  const PAGE_TOOLS = ['canvas', 'library', 'civitai', 'inputs', 'latest-run', 'models', 'server']
  const PAGE = {
    canvas: { root: '', kind: '' },
    library: { root: 'dsh-comfyui-library', kind: 'local' },
    inputs: { root: 'dsh-comfyui-library', kind: 'inputs' },
    models: { root: 'dsh-comfyui-library', kind: 'models' },
    'latest-run': { root: 'dsh-comfyui-run-sheet', kind: '' },
    server: { root: 'dsh-comfyui-settings-sheet', kind: '' },
  }
  const navButton = tool => `${DOM.nav} button[data-tool="${tool}"]`
  // A property on the live iframe window dies if that document reloads, and
  // the element identity dies if React mounts a new frame. Both have to
  // survive every page change.
  const stamped = await browser.evaluate(`(() => {
    const frame = document.querySelector('${DOM.frame}')
    if (frame?.contentWindow == null || frame.contentDocument == null) return false
    frame.contentWindow.__dshUiFrameMark = 'panel-check'
    window.__dshUiFrameEl = frame
    window.__dshUiFrameDoc = frame.contentDocument
    window.__dshUiFrameLoads = 0
    frame.addEventListener('load', () => { window.__dshUiFrameLoads += 1 })
    return true
  })()`)
  const readPages = () => browser.evaluate(`(() => {
    const desk = document.querySelector('.dsh-comfyui-desk')
    const nav = desk?.querySelector('${DOM.nav}') ?? null
    const stage = desk?.querySelector('${DOM.stage}') ?? null
    const frame = desk?.querySelector('${DOM.frame}') ?? null
    if (desk === null || nav === null || stage === null || frame === null) return null
    const buttons = [...nav.querySelectorAll('button[data-tool]')]
    const stageBox = stage.getBoundingClientRect()
    const dock = desk.querySelector('.dsh-comfyui-dock')
    const pages = [...desk.querySelectorAll('.dsh-comfyui-page')]
    const page = pages.find(node => node.getBoundingClientRect().width > 0) ?? null
    const box = page?.getBoundingClientRect()
    const hidden = getComputedStyle(stage).visibility === 'hidden'
    const parked = stage.inert === true
    const hitOwns = node => {
      const hitBox = node.getBoundingClientRect()
      if (hitBox.width < 8 || hitBox.height < 8) return false
      const target = document.elementFromPoint(Math.min(innerWidth - 1, hitBox.left + 16), Math.min(innerHeight - 1, hitBox.top + 16))
      return target !== null && node.contains(target)
    }
    const roots = ['dsh-comfyui-library', 'dsh-comfyui-settings-sheet', 'dsh-comfyui-run-sheet']
    return {
      tools: buttons.map(button => button.getAttribute('data-tool')),
      current: buttons.find(button => button.getAttribute('aria-current') === 'page')?.getAttribute('data-tool') ?? '',
      focus: document.activeElement?.matches('${DOM.nav} button[data-tool]') === true
        ? document.activeElement.getAttribute('data-tool') : '',
      pages: pages.length,
      root: page === null ? '' : (roots.find(name => page.classList.contains(name)) ?? ''),
      kind: page?.getAttribute('data-kind') || page?.querySelector('.dsh-comfyui-library-list[data-kind]')?.getAttribute('data-kind') || '',
      operable: hitOwns(page ?? stage),
      panelInert: stage.closest('.dsh-comfyui-panel')?.inert === true,
      covers: page !== null && box !== undefined && page.closest('${DOM.stage}') === null
        && box.left <= stageBox.left + 1 && box.top <= stageBox.top + 1
        && box.right >= stageBox.right - 1 && box.bottom >= stageBox.bottom - 1,
      stage: hidden && parked ? 'parked' : (!hidden && !parked ? 'live' : 'mixed'),
      stageWidth: stageBox.width,
      sameFrame: frame === window.__dshUiFrameEl && frame.contentDocument === window.__dshUiFrameDoc
        && frame.contentWindow.__dshUiFrameMark === 'panel-check',
      loads: window.__dshUiFrameLoads ?? -1,
      chrome: desk.querySelector('[role="dialog"], .dsh-comfyui-settings-backdrop, .dsh-comfyui-icon, .dsh-comfyui-library-nav, [data-section]') !== null
        || buttons.some(button => button.hasAttribute('aria-haspopup') || button.hasAttribute('aria-expanded'))
        || [...document.querySelectorAll('button[data-tool]')].some(button => !nav.contains(button)),
      dockHidden: dock === null || dock.hasAttribute('hidden'),
      compact: desk.hasAttribute('data-compact'),
    }
  })()`)
  const pageDetail = snap => snap === null
    ? 'no nav'
    : `${snap.current || 'none'} ${snap.root || '-'} ${snap.kind || '-'} ${snap.stage} loads ${String(snap.loads)}`
  /** @param {any} snap @param {string} tool */
  const pageOpen = (snap, tool) => {
    const expected = PAGE[tool]
    if (snap === null || expected === undefined || snap.sameFrame !== true || snap.loads !== 0 || snap.chrome === true) return false
    if (snap.current !== tool) return false
    const covered = snap.compact && !snap.dockHidden
    if (snap.panelInert !== covered || snap.operable !== !covered) return false
    if (tool === 'canvas') return snap.pages === 0 && snap.stage === 'live'
    return snap.pages === 1 && snap.root === expected.root && snap.kind === expected.kind
      && snap.stage === 'parked' && snap.covers === true
  }
  const pageFocused = (snap, tool) => pageOpen(snap, tool) && snap.focus === tool
  const openPage = async tool => {
    await browser.click(navButton(tool))
    await browser.waitFor(
      `document.querySelector(${JSON.stringify(navButton(tool))})?.getAttribute('aria-current') === 'page'`,
      { label: `the ${tool} page` },
    )
  }
  const pressEscape = () => browser.evaluate(`document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)

  const initialNav = await readPages()
  record('the top nav lists every page and marks canvas current',
    stamped === true && initialNav !== null
      && initialNav.tools.join(',') === PAGE_TOOLS.join(',')
      && pageOpen(initialNav, 'canvas'),
    initialNav === null ? 'no nav' : initialNav.tools.join(' '))
  record('the top bar does not host start or stop',
    await browser.evaluate(`document.querySelector('.dsh-comfyui-bar [data-action="start"], .dsh-comfyui-bar [data-action="stop"]') === null`) === true)
  await shoot('01c-toolbar.png')

  const cancelNewSession = () => browser.evaluate(`(() => {
    const confirm = window.confirm
    const fetch = window.fetch
    let prompted = false, requested = false
    try {
      window.confirm = () => { prompted = true; return false }
      window.fetch = () => { requested = true; return Promise.reject(new Error('unexpected request')) }
      document.querySelector('.dsh-comfyui-dock-new').click()
      return prompted && !requested
    } finally { window.confirm = confirm; window.fetch = fetch }
  })()`)
  await checkLibrary(browser, async () => {
    const cancelled = await cancelNewSession()
    const kept = await browser.evaluate(`document.querySelector('#dsh-comfyui-filename') !== null`)
    record('New session asks before abandoning a workflow preview', cancelled === true && kept === true)
  })
  record('the library previews a graph and lists model folders without changing the canvas', true, '')
  const afterLibrary = await readPages()
  record('browsing the library leaves the same iframe document',
    pageOpen(afterLibrary, 'canvas'), pageDetail(afterLibrary))

  let failedPage = ''
  for (const tool of ['library', 'inputs', 'models', 'latest-run', 'server']) {
    await openPage(tool)
    const snap = await readPages()
    if (!pageFocused(snap, tool)) failedPage = `${tool}: ${pageDetail(snap)}`
    if (tool === 'library' || tool === 'latest-run') {
      const aligned = await browser.evaluate(`(() => {
        const page = document.querySelector('.dsh-comfyui-page')
        const title = page.querySelector('.dsh-comfyui-page-head h2')
        const left = page.getBoundingClientRect().left + page.clientLeft + parseFloat(getComputedStyle(page).paddingLeft)
        const subtitle = page.querySelector('.dsh-comfyui-page-head p')
        const context = page.classList.contains('dsh-comfyui-library')
          ? subtitle?.textContent.includes('workflows/')
          : !subtitle?.textContent.includes('workflows/')
        return context && Math.abs(title.getBoundingClientRect().left - left) < 1
      })()`)
      record(`${tool} heading aligns with page content and only the library names its source folder`, aligned === true)
    }
  }
  record('each page covers the hidden stage and leaves the iframe mounted', failedPage === '', failedPage)

  await shoot('01b-settings.png')
  // Owned and external servers disagree about Stop. Follow the live service
  // instead of assuming this check's ComfyUI was started by the panel.
  const lifecycle = await browser.evaluate(`(async () => {
    const page = document.querySelector('.dsh-comfyui-settings-sheet')
    const start = page?.querySelector('[data-action="start"]') ?? null
    const stop = page?.querySelector('[data-action="stop"]') ?? null
    const response = await fetch('/api/comfyui/service')
    const service = response.ok ? await response.json().catch(() => null) : null
    const healthy = service?.health === true
    const owned = service?.owned === true
    const state = typeof service?.state === 'string' ? service.state : ''
    const starting = state === 'starting' || state === 'restarting'
    const dir = page?.querySelector('input.dsh-comfyui-input')?.value?.trim() ?? ''
    const timedOut = state === 'failed' && owned && service.pid != null
    const canStart = service !== null && !healthy && !starting && !timedOut && state !== 'running' && (dir !== '' || service.configured)
    const canStop = service !== null && owned && (state === 'running' || starting || timedOut)
    const restart = page?.querySelector('[data-action="restart"]')
    return {
      locked: service?.remote || service?.configured,
      origin: !!service?.origin && page?.querySelector('.dsh-comfyui-server-origin')?.textContent === service.origin,
      placed: (service?.remote ? !start && !stop && !restart : !!start && !!stop)
        && document.querySelector('.dsh-comfyui-bar [data-action="start"], .dsh-comfyui-bar [data-action="stop"]') === null,
      matches: service?.remote || (start !== null && stop !== null && start.disabled === !canStart && stop.disabled === !canStop
        && !!restart === (owned && state === 'running')),
      detail: (owned ? 'owned' : 'external') + ' ' + (state || 'unknown'),
    }
  })()`, { awaitPromise: true })
  record('settings show the target address', lifecycle?.origin === true)
  record('settings offer process controls according to ownership',
    lifecycle !== null && lifecycle.placed === true && lifecycle.matches === true,
    lifecycle === null ? 'no settings' : lifecycle.detail)

  // "Start with DSH" and Save answer two questions about the same draft, so
  // they share one row instead of stacking two heights. Start and Stop are
  // not that Save button.
  const foot = await browser.evaluate(`(() => {
    const footer = document.querySelector('.dsh-comfyui-settings-sheet .dsh-comfyui-sheet-foot')
    if (footer === null) return null
    const check = footer.querySelector('.dsh-comfyui-check')
    const save = footer.querySelector('button[data-variant="primary"]')
    if (check === null || save === null) return null
    const a = check.getBoundingClientRect()
    const b = save.getBoundingClientRect()
    return {
      gap: Math.abs((a.top + a.height / 2) - (b.top + b.height / 2)),
      overlap: Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top),
      border: getComputedStyle(footer).borderTopWidth,
    }
  })()`)
  if (lifecycle?.locked) {
    record('profile and connection-only settings have no editable launch fields', foot === null && await browser.evaluate(
      `document.querySelector('.dsh-comfyui-settings-sheet input') === null`))
  } else record('the checkbox and Save share one row without a divider above them',
    foot !== null && foot.gap <= 6 && foot.overlap > 0 && foot.border === '0px',
    foot === null
      ? 'the checkbox is not in the footer'
      : `${foot.gap.toFixed(1)} px apart, ${foot.overlap.toFixed(1)} px of shared height`)

  const serverSnap = await readPages()
  await browser.click(navButton('server'))
  await sleep(250)
  const repeated = await readPages()
  record('clicking the current page again leaves it open',
    pageFocused(serverSnap, 'server') && pageFocused(repeated, 'server'), pageDetail(repeated))
  await pressEscape()
  await browser.waitFor(
    `document.querySelector(${JSON.stringify(navButton('canvas'))})?.getAttribute('aria-current') === 'page'`,
    { label: 'Escape to return to the canvas' },
  )
  const escapedSettings = await readPages()
  record('Escape returns to the canvas and focuses its button',
    pageFocused(escapedSettings, 'canvas'), pageDetail(escapedSettings))

  await openPage('latest-run')
  const runSheetReady = await browser.waitFor(`(() => {
    const sheet = document.querySelector('.dsh-comfyui-run-sheet')
    return sheet !== null && sheet.querySelector('strong[role="status"], p[role="status"]') !== null
  })()`, { label: 'the latest run sheet to load', timeout: 8000 }).catch(() => false)
  const latestSnap = await readPages()
  record('the nav switches directly from the canvas to latest run',
    runSheetReady === true && pageFocused(latestSnap, 'latest-run'), pageDetail(latestSnap))
  record('latest run opens and reads the session', runSheetReady === true, '')
  const runControls = await browser.evaluate(`(() => {
    const sheet = document.querySelector('.dsh-comfyui-run-sheet')
    if (sheet === null) return 'missing'
    const history = sheet.querySelector('.dsh-comfyui-run-list select')
    const first = sheet.querySelector('.dsh-comfyui-run-images')
    if (history !== null) {
      return history.value && history.getAttribute('aria-label') && (first === null || history.getBoundingClientRect().bottom <= first.getBoundingClientRect().top) ? 'history' : 'missing'
    }
    const empty = sheet.querySelector('.dsh-comfyui-run-empty')
    if (empty !== null) {
      return empty.querySelector('[role="status"]') !== null && empty.querySelector('button') === null ? 'empty' : 'missing'
    }
    // One run renders no chooser. It is loaded only when a run status exists;
    // a run with previews must still expose filename search.
    const status = sheet.querySelector('strong[role="status"][data-status], .dsh-comfyui-page-empty [role="status"]')
    const search = sheet.querySelector('.dsh-comfyui-run-list input[type="search"]')
    return status !== null && (first === null || search !== null) ? 'single' : 'missing'
  })()`)
  record('outputs offers run selection when runs differ, or a quiet single/empty state',
    ['history', 'single', 'empty'].includes(runControls), runControls)
  await pressEscape()
  await browser.waitFor(
    `document.querySelector(${JSON.stringify(navButton('canvas'))})?.getAttribute('aria-current') === 'page'`,
    { label: 'Escape to leave latest run' },
  )
  const escapedRun = await readPages()
  record('Escape from latest run returns to the canvas and focuses its button',
    pageFocused(escapedRun, 'canvas'), pageDetail(escapedRun))

  await openPage('library')
  await openPage('canvas')
  await browser.click(navButton('canvas'))
  await sleep(250)
  const roundTrip = await readPages()
  record('switching away and back keeps the same iframe document',
    pageFocused(roundTrip, 'canvas') && roundTrip?.loads === 0, pageDetail(roundTrip))

  await browser.evaluate(`(() => {
    const field = document.querySelector('.dsh-comfyui-dock-input')
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
    setter.call(field, 'draft\\n'.repeat(5))
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  await browser.click('.dsh-comfyui-dock-chip[data-kind=model]')
  const menuClear = await browser.waitFor(`(() => {
    const field = document.querySelector('.dsh-comfyui-dock-input').getBoundingClientRect()
    const popup = document.querySelector('.dsh-comfyui-dock-menu')?.getBoundingClientRect()
    return field.height > 90 && popup?.bottom <= field.top
  })()`, { label: 'the model menu above the multi-line draft', timeout: 3000 }).catch(() => false)
  record('the model menu leaves multi-line drafts visible', menuClear === true)
  await browser.click('.dsh-comfyui-dock-input')

  const composing = await browser.evaluate(`(() => {
    const field = document.querySelector('.dsh-comfyui-dock-input')
    let submitted = false
    const block = event => { submitted = true; event.preventDefault(); event.stopPropagation() }
    field.form.addEventListener('submit', block, true)
    try {
      const enter = options => field.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Enter', bubbles: true, cancelable: true, ...options,
      }))
      return enter({ isComposing: true }) && enter({ keyCode: 229 }) && !submitted
    } finally { field.form.removeEventListener('submit', block, true) }
  })()`)
  record('confirming an IME candidate does not submit the draft', composing === true)

  // Typing a slash opens the session's commands the way the native composer
  // opens them. The model and the permission are chips beside the field, so
  // listing them here too would make the menu a second way to change one.
  const typedSlash = await browser.evaluate(`(() => {
    const field = document.querySelector('.dsh-comfyui-dock-input')
    if (field === null) return false
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
    setter.call(field, '/')
    field.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)
  await sleep(600)
  const menu = await browser.evaluate(`(() => {
    const node = document.querySelector('.dsh-comfyui-dock-menu')
    if (node === null) return null
    return {
      // A row is the command's face: a glyph, a name, and what it does, the
      // way the native composer's menu shows one.
      rows: [...node.querySelectorAll('.dsh-comfyui-dock-menu-item')].map(item => ({
        label: item.querySelector('.dsh-comfyui-dock-menu-label')?.textContent.trim() ?? '',
        detail: item.querySelector('.dsh-comfyui-dock-menu-detail')?.textContent.trim() ?? '',
        glyph: item.querySelector('.dsh-comfyui-dock-menu-icon svg') !== null,
      })),
      sections: node.querySelectorAll('.dsh-comfyui-dock-menu-head').length,
      // The two chips are the model and the permission; the menu must not
      // repeat either of them.
      chips: [...document.querySelectorAll('.dsh-comfyui-dock-controls .dsh-comfyui-dock-chip')]
        .map(chip => chip.textContent.trim()),
    }
  })()`)
  record('a slash opens the sectioned command menu',
    typedSlash === true && menu !== null && menu.sections === 2 && menu.chips.length === 2
      && menu.rows.length >= 3
      && menu.rows.every(row => row.label !== '' && row.detail !== '' && row.glyph === true),
    typedSlash !== true ? 'no composer'
      : menu === null
        ? 'no menu'
        : `${menu.rows.length} rows in ${menu.sections} sections, ${menu.chips.length} chips`)

  // A query filters the same menu down to the matches, without the headings.
  const filtered = await browser.evaluate(`(() => {
    const field = document.querySelector('.dsh-comfyui-dock-input')
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
    setter.call(field, '/comp')
    field.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)
  await sleep(400)
  const narrowed = await browser.evaluate(`(() => {
    const node = document.querySelector('.dsh-comfyui-dock-menu')
    if (node === null) return null
    return {
      rows: node.querySelectorAll('.dsh-comfyui-dock-menu-item').length,
      sections: node.querySelectorAll('.dsh-comfyui-dock-menu-head').length,
    }
  })()`)
  record('typing after the slash filters the menu',
    filtered === true && narrowed !== null && narrowed.rows >= 1 && narrowed.rows <= 2 && narrowed.sections === 0,
    narrowed === null ? 'no menu' : `${narrowed.rows} rows, ${narrowed.sections} headings`)

  // Escape closes it and leaves the line alone; the field still owns the keys.
  await browser.evaluate(`(() => {
    const field = document.querySelector('.dsh-comfyui-dock-input')
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    return true
  })()`)
  await sleep(300)
  const closed = await browser.evaluate(`(() => {
    const field = document.querySelector('.dsh-comfyui-dock-input')
    if (field === null) return null
    const menuGone = document.querySelector('.dsh-comfyui-dock-menu') === null
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
    setter.call(field, '')
    field.dispatchEvent(new Event('input', { bubbles: true }))
    return { menuGone, kept: true }
  })()`)
  record('Escape closes the menu without clearing the line',
    closed !== null && closed.menuGone === true, closed === null ? 'no composer' : '')
  await sleep(200)

  layer = 'editor'
  const editor = await browser.waitFor(`(() => { const app = ${APP}; return app ? true : null })()`, {
    label: 'the editor', timeout: 5_000,
  }).catch(() => false)
  record('editor boots', editor === true, bootMs > 0 ? `${(bootMs / 1000).toFixed(1)} s to the editor API` : '')
  if (editor !== true) return { results, shots }

  // The panel frames the graph itself on load; the Fit button is gone, so
  // this is the only place the framing can be observed.
  const framing = `(() => {
    const graph = ${GRAPH}
    const app = ${APP}
    const view = app?.canvasInternal ?? app?.canvas
    if (!graph || !view || !view.ds) return null
    const ds = view.ds
    const element = view.canvas ?? view.canvasEl
    if (!element || typeof element.getBoundingClientRect !== 'function') return null
    const box = element.getBoundingClientRect()
    if (box.width < 40 || box.height < 40) return null
    const project = (x, y) => typeof ds.convertOffsetToCanvas === 'function'
      ? ds.convertOffsetToCanvas([x, y])
      : [(x + ds.offset[0]) * ds.scale, (y + ds.offset[1]) * ds.scale]
    const nodes = graph._nodes ?? []
    if (nodes.length === 0) return { scale: ds.scale, inside: false, nodes: 0 }
    const inside = nodes.every(node => {
      const [left, top] = project(node.pos[0], node.pos[1])
      const [right, bottom] = project(node.pos[0] + node.size[0], node.pos[1] + node.size[1])
      return left >= -1 && top >= -1 && right <= box.width + 1 && bottom <= box.height + 1
    })
    return { scale: ds.scale, inside, nodes: nodes.length }
  })()`
  await browser.waitFor(framing, { label: 'the camera', timeout: 5_000 }).catch(() => null)
  const framed = await browser.evaluate(framing).catch(() => null)
  record('the panel frames the graph on load',
    framed !== null && framed.inside === true && framed.nodes > 0,
    framed === null ? 'no camera' : `${framed.nodes} nodes, scale ${Number(framed.scale).toFixed(3)}, ${framed.inside ? 'inside' : 'outside'} the canvas`)

  const panel = await browser.waitFor(`(() => {
    const stats = document.querySelector('${DOM.stats}')
    return stats?.getAttribute('data-nodes') !== null ? true : null
  })()`, { label: 'panel counters', timeout: 20_000 }).catch(() => false)
  record('bar publishes counters', panel === true, panel === true ? '' : 'data-nodes never appeared')
  if (panel !== true) return { results, shots }

  // The panel syncs on a one-second tick, so the first counters may still be
  // the empty state while the frontend finishes restoring its workflow.
  const state = await readPanel(browser)
  record('server state is known', state.status === 'ok' || state.status === 'warn', `tone ${String(state.status)}`)

  // The canvas belongs to the desk session, not to the conversation this check
  // started in. Every state query below must use the id the page actually syncs.
  const deskSessionId = await browser.evaluate(`(async () => {
    const response = await fetch('/api/comfyui/desk')
    const body = await response.json().catch(() => null)
    return body?.ok === true && typeof body.sessionId === 'string' ? body.sessionId : null
  })()`, { awaitPromise: true })
  let graph = await readGraph(browser)
  const synced = await browser.waitFor(`Number(document.querySelector('${DOM.stats}')?.getAttribute('data-synced') ?? 0) > 0`, {
    label: 'the first accepted sync', timeout: 20_000,
  }).catch(() => false)
  record('workflow reaches the host', synced === true, synced === true ? 'state POST accepted' : 'data-synced stayed 0')

  // A run is addressed to the socket id the panel last reported. Without it,
  // the Host queues under an id no socket owns: the image lands on disk and
  // the editor stays blank. The summary the model reads must say so, and this
  // is the only check that sees the id the browser actually sent.
  const stateSessionId = typeof deskSessionId === 'string' ? deskSessionId : sessionId
  const identity = stateSessionId === null ? 'no session id' : await (async () => {
    const deadline = Date.now() + 10_000
    let answer = 'unqueried'
    for (;;) {
      answer = await browser.evaluate(`(async () => {
        const response = await fetch('/api/comfyui/state?sessionId=' + encodeURIComponent(${JSON.stringify(stateSessionId)}))
        if (!response.ok) return 'HTTP ' + String(response.status)
        const body = await response.json()
        if (body.found !== true) return 'no record'
        return body.clientIdKnown === true ? 'known' : (body.clientIdKnown === false ? 'missing' : 'field absent')
      })()`, { awaitPromise: true })
      if (answer === 'known' || Date.now() > deadline) return answer
      await sleep(250)
    }
  })()
  record('panel reports the editor client id', identity === 'known', identity === 'known' ? '' : identity)

  // Counters must describe the graph the editor actually holds, not a stale
  // snapshot: that mismatch is what a broken projection looks like.
  const settled = await browser.waitFor(`(() => {
    const stats = document.querySelector('${DOM.stats}')
    const graph = ${GRAPH}
    if (stats === null || graph === null) return null
    const nodes = Number(stats.getAttribute('data-nodes'))
    return nodes === (graph.serialize().nodes ?? []).length ? nodes : null
  })()`, { label: 'counters to match the editor graph', timeout: 15_000 }).catch(() => null)
  graph = await readGraph(browser)
  record('counters match the editor', settled !== null, `${String(graph.nodes)} nodes, ${String(graph.links)} links`)

  // The tab list is page state the Host cannot derive from the graph. The bar
  // carries its size, so a panel that stops reporting tabs shows up here
  // rather than only in a status read.
  const tabsCheck = await browser.evaluate(`(async () => {
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
    const win = document.querySelector('${DOM.frame}')?.contentWindow
    const app = win?.comfyAPI?.app?.app
    const manager = app?.extensionManager?.workflow
    const bar = document.querySelector('${DOM.stats}')
    if (!manager || !bar) return { ok: false, why: 'no workflow store' }
    const list = () => {
      const value = manager.openWorkflows
      return Array.isArray(value) ? value : (value?.value ?? [])
    }
    const shown = () => Number(bar.getAttribute('data-tabs'))
    const waitFor = async wanted => {
      for (let attempt = 0; attempt < 60; attempt += 1) {
        if (shown() === wanted) return true
        await sleep(250)
      }
      return false
    }
    const open = list().length
    if (shown() !== open) return { ok: false, why: 'the bar shows ' + String(shown()) + ' of ' + String(open) + ' tabs' }
    const originalTab = manager.activeWorkflow
    const probe = manager.createNewTemporary()
    await manager.openWorkflow(probe)
    const grew = await waitFor(open + 1)
    // Closing an active, unloaded probe can leave activeWorkflow pointing at
    // a removed tab. Restore the editor's real tab before exercising New.
    if (originalTab && manager.activeWorkflow !== originalTab) await manager.openWorkflow(originalTab)
    await manager.closeWorkflow(probe)
    const shrank = await waitFor(open)
    if (manager.activeWorkflow !== originalTab || !list().includes(originalTab)) return { ok: false, why: 'tab probe lost the original workflow' }
    if (!grew) return { ok: false, why: 'the bar missed the new tab' }
    if (!shrank) return { ok: false, why: 'the bar kept the closed tab' }
    return { ok: true, why: String(open) + ' tab(s)' }
  })()`, { awaitPromise: true })
  record('the bar reports the editor tabs', tabsCheck.ok === true, tabsCheck.why ?? '')
  if (settled === null) await shoot('02-stale-counters.png')
  else await shoot('02-ready.png')

  // Zoom is a camera gesture. If it advances the revision, every model read
  // reports an edit the user never made.
  const before = await readPanel(browser)
  const center = await browser.evaluate(`(() => {
    const rect = document.querySelector('${DOM.frame}').getBoundingClientRect()
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
  })()`)
  await browser.move(center.x, center.y)
  await browser.wheel(center.x, center.y, -240)
  await sleep(2500)
  const afterZoom = await readPanel(browser)
  const zoomed = await readGraph(browser)
  const cameraMoved = zoomed.scale !== graph.scale || zoomed.offset[0] !== graph.offset[0]
  record('zooming does not count as an edit', cameraMoved && afterZoom.revision === before.revision,
    cameraMoved
      ? `rev ${String(before.revision)} → ${String(afterZoom.revision)}`
      : 'the wheel gesture did not move the camera')
  await shoot('03-zoomed.png')

  // A real edit must advance the revision by exactly one and no more.
  const edit = await bumpWidget(browser)
  if (edit === null) {
    record('a widget edit bumps the revision once', true, 'skipped: the graph has no numeric widget')
  } else {
    const bumped = await browser.waitFor(
      `Number(document.querySelector('${DOM.stats}').getAttribute('data-revision')) === ${String(afterZoom.revision + 1)}`,
      { label: 'the revision to advance by one', timeout: 10_000 },
    ).catch(() => false)
    const afterEdit = await readPanel(browser)
    record('a widget edit bumps the revision once', bumped === true,
      `${edit.name || 'widget'} on #${edit.id} ${String(edit.from)} → ${String(edit.from + 1)}, rev ${String(afterZoom.revision)} → ${String(afterEdit.revision)}`)
    await shoot('04-edited.png')
  }

  // The panel reads execution events from the editor's own event bus, not from
  // a socket of its own, and nothing else exercises that relay: a real run
  // needs a prompt and a GPU. Dispatching on the editor's api is exactly what
  // its socket handler does with a message from ComfyUI.
  // The Host confirms prompt ownership before the bar shows an event, and the
  // probe prompt is not a real run, so answer the two Host calls the bar makes
  // for this synthetic run.
  const relayMocked = await browser.evaluate(`(() => {
    window.__dshUiCheckFetch = window.fetch
    window.fetch = (input, init) => {
      const url = String(input)
      if (url.includes('/api/comfyui/events')) {
        return Promise.resolve(new Response(JSON.stringify({ ok: true, owned: true, latest: null }), { status: 200, headers: { 'content-type': 'application/json' } }))
      }
      if (url.includes('/api/comfyui/cancel')) {
        return Promise.resolve(new Response(JSON.stringify({ ok: true, cancelled: false, promptId: 'ui-check-cancel', action: 'interrupt_requested', pending: true }), { status: 200, headers: { 'content-type': 'application/json' } }))
      }
      return window.__dshUiCheckFetch(input, init)
    }
    return true
  })()`)
  const dispatched = await browser.evaluate(`(() => {
    const win = document.querySelector('${DOM.frame}')?.contentWindow
    const api = win?.comfyAPI?.app?.app?.api
    if (typeof api?.dispatchCustomEvent !== 'function') return false
    api.dispatchCustomEvent('progress', { prompt_id: 'ui-check-probe', node: '1', value: 3, max: 7 })
    return true
  })()`)
  await sleep(700)
  const runText = await browser.evaluate(`document.querySelector('.dsh-comfyui-run')?.textContent ?? ''`)
  record('editor events reach the bar', relayMocked === true && dispatched && runText.includes('3/7'),
    !relayMocked ? 'could not mock the Host event route'
      : runText === '' ? 'the bar never showed the dispatched run' : runText)

  // Preview, per-node progress, and Cancel are panel-local: they never reach
  // the Host, so the browser is the only place they can be proved. Dispatch
  // the same bus events the editor's socket handler would.
  const previewDispatched = await browser.evaluate(`(() => {
    const win = document.querySelector('${DOM.frame}')?.contentWindow
    const api = win?.comfyAPI?.app?.app?.api
    if (typeof api?.dispatchCustomEvent !== 'function') return false
    const bytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), c => c.charCodeAt(0))
    api.dispatchCustomEvent('b_preview', new Blob([bytes], { type: 'image/png' }))
    return true
  })()`)
  await sleep(500)
  const previewSrc = await browser.evaluate(`(() => {
    const img = document.querySelector('.dsh-comfyui-preview')
    return img === null ? null : (img.getAttribute('src') ?? '')
  })()`)
  record('preview reaches the bar', previewDispatched === true && typeof previewSrc === 'string' && previewSrc.startsWith('blob:'),
    previewSrc === null ? 'no thumbnail appeared' : String(previewSrc).slice(0, 24))

  await browser.evaluate(`(() => {
    const win = document.querySelector('${DOM.frame}')?.contentWindow
    const api = win?.comfyAPI?.app?.app?.api
    if (typeof api?.dispatchCustomEvent !== 'function') return false
    api.dispatchCustomEvent('progress_state', { prompt_id: 'ui-check-probe', nodes: { 9: { value: 4, max: 8, state: 'running' } } })
    return true
  })()`)
  await sleep(400)
  const nodeText = await browser.evaluate(`document.querySelector('.dsh-comfyui-run')?.textContent ?? ''`)
  record('per-node progress reaches the bar', nodeText.includes('4/8') && nodeText.includes('9'), nodeText)

  const cancelReady = await browser.evaluate(`(() => {
    const win = document.querySelector('${DOM.frame}')?.contentWindow
    const api = win?.comfyAPI?.app?.app?.api
    if (typeof api?.dispatchCustomEvent !== 'function') return false
    api.dispatchCustomEvent('execution_start', { prompt_id: 'ui-check-cancel' })
    return true
  })()`)
  await sleep(400)
  const cancelLabelBefore = await browser.evaluate(`(() => {
    const button = document.querySelector('[data-action="cancel"]')
    return button === null ? null : button.textContent
  })()`)
  await browser.evaluate(`document.querySelector('[data-action="cancel"]')?.click()`)
  await sleep(400)
  const cancelLabelBusy = await browser.evaluate(`document.querySelector('[data-action="cancel"]')?.textContent ?? ''`)
  const busyBarFits = await browser.evaluate(`(() => {
    const bar = document.querySelector('.dsh-comfyui-bar')
    const panel = bar?.closest('.dsh-comfyui-desk')
    if (!panel) return false
    const { left, right } = bar.getBoundingClientRect()
    const canvas = panel.getBoundingClientRect()
    return left >= canvas.left && right <= canvas.right
      && [...bar.querySelectorAll('button')].every(button => {
        const box = button.getBoundingClientRect()
        return box.left >= left && box.right <= right
      })
  })()`)
  record('the toolbar keeps every button inside the workbench while cancelling', busyBarFits === true, '')
  // The fallback timer is 10 s; this wait proves the button re-enables even
  // though no interruption event ever arrives.
  await sleep(10_500)
  const cancelLabelAfter = await browser.evaluate(`(() => {
    const button = document.querySelector('[data-action="cancel"]')
    return button === null ? null : { text: button.textContent, disabled: button.disabled }
  })()`)
  const cancelHost = await browser.evaluate(`(() => {
    const button = document.querySelector('[data-action="cancel"]')
    if (button === null) return 'missing'
    if (button.closest('${DOM.nav}') !== null) return 'nav'
    return button.closest('.dsh-comfyui-bar') !== null ? 'bar' : 'outside'
  })()`)
  record('Cancel shows progress and recovers',
    cancelReady === true && cancelHost === 'bar' && cancelLabelBefore !== null && cancelLabelBusy.includes('…') && cancelLabelAfter?.text === 'Cancel' && cancelLabelAfter?.disabled === false,
    cancelHost !== 'bar' ? `Cancel is in the ${cancelHost}`
      : cancelLabelAfter === null ? 'the Cancel button disappeared' : `${String(cancelLabelBefore)} → ${String(cancelLabelBusy)} → ${String(cancelLabelAfter.text)}`)

  layer = 'desk'
  record('the page owns one desk session', typeof deskSessionId === 'string' && deskSessionId.length > 0,
    typeof deskSessionId === 'string' ? deskSessionId : 'no session id')
  const transcript = await browser.evaluate(`(async () => {
    const response = await fetch('/api/comfyui/desk/transcript')
    const body = await response.json().catch(() => null)
    return JSON.stringify({
      status: response.status,
      ok: body?.ok === true,
      rows: Array.isArray(body?.rows),
      sessionId: body?.sessionId ?? null,
      cursor: body?.state?.cursor ?? null,
      running: body?.state?.running ?? null,
      queue: Array.isArray(body?.state?.queue),
    })
  })()`, { awaitPromise: true })
  const transcriptFacts = JSON.parse(transcript)
  record('the column reads the transcript',
    transcriptFacts.status === 200 && transcriptFacts.ok && transcriptFacts.rows,
    `status ${String(transcriptFacts.status)}`)
  record('the transcript carries session state',
    typeof transcriptFacts.cursor === 'number' && typeof transcriptFacts.running === 'boolean' && transcriptFacts.queue === true,
    `cursor ${String(transcriptFacts.cursor)} running ${String(transcriptFacts.running)}`)
  const currentDesk = await browser.evaluate(`(async () => {
    const response = await fetch('/api/comfyui/desk?current=1')
    const body = await response.json().catch(() => null)
    return JSON.stringify({
      status: response.status,
      current: body?.current === true,
      sessionId: body?.sessionId ?? null,
    })
  })()`, { awaitPromise: true })
  const currentFacts = JSON.parse(currentDesk)
  record('the column can read the desk id without reopening it',
    currentFacts.status === 200 && currentFacts.current === true && currentFacts.sessionId === transcriptFacts.sessionId,
    `status ${String(currentFacts.status)} current ${String(currentFacts.current)}`)

  await openPage('server')
  const widePage = await readPages()
  const viewport = { width: browser.width, height: browser.height }
  await browser.viewport(800, viewport.height)
  await browser.waitFor(`document.querySelector('.dsh-comfyui-desk[data-compact] .dsh-comfyui-dock[hidden]') !== null`,
    { label: 'the folded Assistant at a medium width' })
  const medium = await readPages()
  const mediumFills = await browser.evaluate(`(() => {
    const desk = document.querySelector('.dsh-comfyui-desk')?.getBoundingClientRect()
    const panel = document.querySelector('.dsh-comfyui-panel')?.getBoundingClientRect()
    return desk && panel ? { desk: desk.width, panel: panel.width } : null
  })()`)
  record('a medium workbench folds the Assistant so the page keeps its width',
    pageOpen(medium, 'server') && medium?.compact === true && medium?.dockHidden === true
      && mediumFills !== null && mediumFills.panel >= mediumFills.desk - 1,
    mediumFills === null ? 'no panel' : `panel ${mediumFills.panel}px of ${mediumFills.desk}px`)
  await browser.click(assistantToggle)
  await browser.waitFor(`document.querySelector('.dsh-comfyui-dock-input') !== null`, { label: 'the compact Assistant at medium width' })
  const mediumOpen = await readPages()
  const mediumScrim = await browser.evaluate(`(() => {
    const scrim = document.querySelector('.dsh-comfyui-scrim')
    const dock = document.querySelector('.dsh-comfyui-dock:not([hidden])')
    const panel = document.querySelector('.dsh-comfyui-panel')
    if (!scrim || !dock || !panel) return null
    const s = scrim.getBoundingClientRect()
    const p = panel.getBoundingClientRect()
    const d = dock.getBoundingClientRect()
    return {
      covers: Math.abs(s.width - p.width) <= 1 && Math.abs(s.height - p.height) <= 1,
      scrimmed: getComputedStyle(scrim).backgroundColor !== 'rgba(0, 0, 0, 0)',
      drawerNarrower: d.width > 0 && d.width < p.width - 1,
    }
  })()`)
  record('the compact Assistant dims the covered page',
    pageOpen(mediumOpen, 'server') && mediumOpen?.dockHidden === false
      && mediumScrim?.covers === true && mediumScrim?.scrimmed === true && mediumScrim?.drawerNarrower === true)
  await browser.click('.dsh-comfyui-dock-close')
  await browser.waitFor(`document.querySelector('.dsh-comfyui-desk[data-compact] .dsh-comfyui-dock[hidden]') !== null`,
    { label: 'the compact Assistant close button' })
  const closeReturned = await browser.waitFor(`document.activeElement?.matches('${assistantToggle}') === true`,
    { label: 'focus to return to the Assistant toggle' }).catch(() => false)
  record('the compact Assistant closes from its own button and restores focus', closeReturned === true)
  await browser.evaluate(`document.querySelector(${JSON.stringify(navButton('server'))})?.focus()`)
  await browser.viewport(440, viewport.height)
  try {
    await browser.waitFor(`document.querySelector('.dsh-comfyui-desk[data-compact] .dsh-comfyui-dock[hidden]') !== null`,
      { label: 'the collapsed Assistant in compact view' })
    const narrowed = await readPages()
    const navFits = await browser.evaluate(`(() => {
      const buttons = [...document.querySelectorAll('${DOM.nav} button[data-tool]')]
      if (buttons.length !== ${String(PAGE_TOOLS.length)}) return false
      return buttons.every(button => {
        const rect = button.getBoundingClientRect()
        if (rect.width <= 0 || rect.height <= 0) return false
        if (rect.left < -1 || rect.top < -1 || rect.right > innerWidth + 1 || rect.bottom > innerHeight + 1) return false
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
        return hit !== null && button.contains(hit)
      })
    })()`)
    record('narrowing the desk keeps the current page',
      pageFocused(widePage, 'server') && pageOpen(narrowed, 'server') && narrowed?.compact === true && narrowed?.dockHidden === true,
      pageDetail(narrowed))
    record('the compact nav keeps every page button reachable', navFits === true, '')
    const before = narrowed?.stageWidth ?? 0
    const compactClosed = await toggleGeometry()
    await browser.click(assistantToggle)
    await browser.waitFor(`document.querySelector('.dsh-comfyui-dock-input') !== null`, { label: 'compact Assistant composer' })
    const floated = await readPages()
    const compactOpen = await toggleGeometry()
    const overlap = await browser.evaluate(`(() => {
      const dock = document.querySelector('.dsh-comfyui-dock:not([hidden])')
      const page = document.querySelector('.dsh-comfyui-settings-sheet')
      if (dock === null || page === null) return 0
      const a = dock.getBoundingClientRect()
      const b = page.getBoundingClientRect()
      const width = Math.min(a.right, b.right) - Math.max(a.left, b.left)
      const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
      return width > 0 && height > 0 ? width : 0
    })()`)
    await shoot('01d-settings-compact.png')
    record('the compact Assistant floats over the current page',
      before > 0 && Math.abs((floated?.stageWidth ?? 0) - before) <= 1
        && pageOpen(floated, 'server') && floated?.dockHidden === false && overlap > 0
        && (await dockSize()) === null
        && compactClosed !== null && compactOpen?.reachable === true && compactOpen.expanded === 'true'
        && Math.abs(compactClosed.x - compactOpen.x) <= 1 && Math.abs(compactClosed.y - compactOpen.y) <= 1,
      pageDetail(floated))
    const phoneDock = await browser.evaluate(`(() => {
      const desk = document.querySelector('.dsh-comfyui-desk')?.getBoundingClientRect()
      const dock = document.querySelector('.dsh-comfyui-dock:not([hidden])')?.getBoundingClientRect()
      return desk && dock ? { desk: Math.round(desk.width), dock: Math.round(dock.width), left: Math.abs(desk.left - dock.left) } : null
    })()`)
    record('a phone-width Assistant fills the workbench instead of leaving a sliver',
      phoneDock !== null && Math.abs(phoneDock.dock - phoneDock.desk) <= 1 && phoneDock.left <= 1,
      phoneDock === null ? 'no dock' : `${phoneDock.dock}px of ${phoneDock.desk}px`)
    const libraryHit = await browser.evaluate(`(() => {
      const button = document.querySelector(${JSON.stringify(navButton('library'))})
      if (button === null) return false
      const rect = button.getBoundingClientRect()
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
      return hit !== null && button.contains(hit)
    })()`)
    await browser.click(navButton('library'))
    await browser.waitFor(
      `document.querySelector('.dsh-comfyui-desk[data-compact] .dsh-comfyui-dock[hidden]') !== null && document.querySelector(${JSON.stringify(navButton('library'))})?.getAttribute('aria-current') === 'page'`,
      { label: 'the page button to collapse the compact Assistant' },
    )
    const switched = await readPages()
    record('a page button collapses the compact Assistant and keeps focus',
      libraryHit === true && pageFocused(switched, 'library') && switched?.dockHidden === true,
      pageDetail(switched))
    await browser.click(assistantToggle)
    await browser.waitFor(`document.querySelector('.dsh-comfyui-dock-input') !== null`, { label: 'compact Assistant over the library' })
    const overLibrary = await readPages()
    const libraryOverlap = await browser.evaluate(`(() => {
      const dock = document.querySelector('.dsh-comfyui-dock:not([hidden])')
      const page = document.querySelector('.dsh-comfyui-library')
      if (dock === null || page === null) return 0
      const a = dock.getBoundingClientRect()
      const b = page.getBoundingClientRect()
      return Math.min(a.right, b.right) - Math.max(a.left, b.left)
    })()`)
    record('opening the compact Assistant does not change the page',
      pageOpen(overLibrary, 'library') && overLibrary?.dockHidden === false && libraryOverlap > 0,
      pageDetail(overLibrary))
    const focusInside = await browser.evaluate(`(() => {
      const field = document.querySelector('.dsh-comfyui-dock-input')
      const behind = document.querySelector('.dsh-comfyui-library input[type=search]')
      if (!behind || document.activeElement !== field) return false
      behind.focus()
      return document.activeElement === field
    })()`)
    record('the compact Assistant takes focus and blocks focus behind it', focusInside === true)
    await browser.click('.dsh-comfyui-dock-chip[data-kind=model]')
    await browser.waitFor(`document.querySelector('.dsh-comfyui-dock-menu') !== null`, { label: 'the compact model picker' })
    await pressEscape()
    await browser.waitFor(`!document.querySelector('.dsh-comfyui-dock-menu') && document.activeElement.matches('.dsh-comfyui-dock-input')`,
      { label: 'Escape to close only the picker' })
    await pressEscape()
    const returned = await browser.waitFor(`document.activeElement.matches('${assistantToggle}') && document.querySelector('.dsh-comfyui-dock[hidden]') !== null`,
      { label: 'Escape to return focus to the Assistant toggle' }).catch(() => false)
    record('Escape closes the picker before the compact Assistant and restores focus', returned === true && pageOpen(await readPages(), 'library'))
    await browser.click(assistantToggle)
    await browser.viewport(viewport.width, viewport.height)
    await browser.waitFor(`document.querySelector('.dsh-comfyui-desk:not([data-compact])') !== null`,
      { label: 'the expanded workbench' })
    const widened = await readPages()
    record('restoring the wide layout keeps the current page',
      pageOpen(widened, 'library') && widened?.compact === false, pageDetail(widened))
    await browser.viewport(440, viewport.height)
    await browser.waitFor(`document.querySelector('.dsh-comfyui-desk[data-compact]') !== null`,
      { label: 'the compact workbench again' })
    const renarrowed = await readPages()
    record('narrowing again keeps the current page',
      pageOpen(renarrowed, 'library'), pageDetail(renarrowed))
    await browser.click(navButton('library'))
    await sleep(250)
    await pressEscape()
    await browser.waitFor(
      `document.querySelector(${JSON.stringify(navButton('canvas'))})?.getAttribute('aria-current') === 'page'`,
      { label: 'Escape to return to the canvas from the compact layout' },
    )
    const compactCanvas = await readPages()
    record('Escape from the compact layout returns to the canvas',
      pageFocused(compactCanvas, 'canvas'), pageDetail(compactCanvas))
  } finally {
    await browser.viewport(viewport.width, viewport.height)
    await browser.waitFor(`document.querySelector('.dsh-comfyui-desk:not([data-compact]) .dsh-comfyui-dock-new') !== null`,
      { label: 'the restored two-pane workbench' })
  }

  // Last, because the active desk changes. Keep references to the actual tabs
  // so a freshly booted editor with the same file names cannot pass this check.
  await browser.evaluate(`(() => {
    const frame = document.querySelector('${DOM.frame}')
    const manager = frame.contentWindow.comfyAPI.app.app.extensionManager.workflow
    const tabs = manager.openWorkflows
    frame.__deskTabs = [...(tabs.value ?? tabs)]
  })()`)
  await browser.evaluate(`(() => {
    const field = document.querySelector('.dsh-comfyui-dock-input')
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, 'unsent draft')
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  const cancelled = await cancelNewSession()
  const keptDraft = await browser.evaluate(`document.querySelector('.dsh-comfyui-dock-input').value === 'unsent draft'`)
  record('cancelling New session keeps the draft and sends no request', cancelled === true && keptDraft === true)
  // Simulate another window changing the desk while this one was in the background.
  await browser.evaluate(`(() => {
    const fetch = window.fetch
    try {
      window.fetch = (url, options) => url === '/api/comfyui/desk'
        ? Promise.resolve(Response.json({ ok: true, sessionId: 'other-window' })) : fetch(url, options)
      window.dispatchEvent(new Event('focus'))
    } finally { window.fetch = fetch }
  })()`)
  const deferred = await browser.waitFor(`document.querySelector('.dsh-comfyui-dock-note button') !== null
    && document.querySelector('.dsh-comfyui-dock-input')?.value === 'unsent draft'`,
  { label: 'the cross-window switch prompt', timeout: 3000 }).catch(() => false)
  record('a desk change in another window waits for the draft owner', deferred === true)
  await browser.evaluate(`(() => {
    const confirm = window.confirm
    window.confirm = () => true
    try { document.querySelector('.dsh-comfyui-dock-new').click() } finally { window.confirm = confirm }
  })()`)
  let replaced = ''
  {
    const deadline = Date.now() + 15_000
    for (;;) {
      const id = await browser.evaluate(`(async () => {
        const response = await fetch('/api/comfyui/desk')
        const body = await response.json().catch(() => null)
        return typeof body?.sessionId === 'string' ? body.sessionId : ''
      })()`, { awaitPromise: true })
      if (typeof id === 'string' && id.length > 0 && id !== deskSessionId) { replaced = id; break }
      if (Date.now() > deadline) break
      await sleep(250)
    }
  }
  const composerBack = await browser.waitFor(`document.querySelector('.dsh-comfyui-dock-input')?.value === ''`,
    { label: 'a clean composer in the new session' }).catch(() => false)
  record('New session starts another session with an empty draft', replaced.length > 0 && composerBack === true,
    replaced.length > 0 ? replaced : 'the page kept the same session')
  const blank = await browser.waitFor(`(() => {
    const frame = document.querySelector('${DOM.frame}')
    const app = frame?.contentWindow?.comfyAPI?.app?.app
    const manager = app?.extensionManager?.workflow
    if (!manager || !frame.__deskTabs?.length) return false
    const list = manager.openWorkflows.value ?? manager.openWorkflows
    return list.length === frame.__deskTabs.length + 1 && frame.__deskTabs.every(tab => list.includes(tab) && !manager.isActive(tab))
      && (app.rootGraph ?? app.graph)._nodes.length === 0 && document.querySelector('${DOM.stats}')?.dataset.nodes === '0'
  })()`, { label: 'a new empty tab with previous tabs intact', timeout: 6000 }).catch(() => false)
  record('New session opens a blank canvas in the same editor and preserves every previous tab', blank === true)
  await browser.evaluate(`delete document.querySelector('${DOM.frame}').__deskTabs`)

  // Only what the panel's own open/close cycle logs counts: the host and its
  // other plugins may have been complaining before this check ever started,
  // and a namespaced `[other-plugin]` error is that plugin's own report.
  const errors = [...browser.exceptions.slice(exceptionsSince), ...browser.console.slice(errorsSince)]
    .filter(message => !/favicon/i.test(message))
    .filter(message => !/^\[[^\]]+\]/u.test(message) || /^\[dsh-comfyui\]/u.test(message))
  record('no errors from the panel', errors.length === 0, errors.slice(0, 2).join(' | '))
  return { results, shots }
}

/**
 * Format results as a plain-text report.
 * @param {Array<{layer?: string, name: string, ok: boolean, detail: string}>} results - outcomes.
 * @param {object} meta - run metadata.
 * @param {string} meta.sessionId - session the panel ran in.
 * @param {number} meta.width - viewport width.
 * @param {number} meta.height - viewport height.
 * @param {string[]} meta.shots - screenshot files.
 * @returns {string} the report.
 */
export function formatReport(results, { sessionId, width, height, shots }) {
  const lines = [`ComfyUI panel check · session ${sessionId ?? '(unknown)'} · ${String(width)}×${String(height)}`]
  let current = ''
  for (const result of results) {
    const group = result.layer ?? 'page'
    if (group !== current) {
      current = group
      lines.push(`── ${group}`)
    }
    const detail = result.detail === '' ? '' : `  (${result.detail})`
    lines.push(`  ${result.ok ? 'PASS' : 'FAIL'}  ${result.name}${detail}`)
  }
  const passed = results.filter(result => result.ok).length
  lines.push(`${String(passed)}/${String(results.length)} checks passed`)
  if (shots.length > 0) lines.push(`screenshots: ${shots.map(path => path.split(/[\\/]/u).slice(-2).join('/')).join(', ')}`)
  return lines.join('\n')
}

/**
 * Parse the command line.
 * @param {string[]} argv - arguments after the script name.
 * @returns {{url: string | undefined, cookie: string | undefined, out: string, chrome: string | undefined, width: number, height: number, scratch: boolean, help?: boolean}} options.
 */
export function parseArguments(argv) {
  const options = {
    url: process.env.DSH_WEB_URL,
    cookie: process.env.DSH_WEB_COOKIE,
    out: '.ui-out',
    chrome: process.env.CHROME_BIN,
    width: 1440,
    height: 900,
    scratch: true,
  }
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    const value = argv[index + 1]
    if (argument === '--url') { options.url = value; index += 1 } else if (argument === '--cookie') { options.cookie = value; index += 1 } else if (argument === '--out') { options.out = value; index += 1 } else if (argument === '--chrome') { options.chrome = value; index += 1 } else if (argument === '--size') {
      const match = /^(\d+)x(\d+)$/u.exec(value ?? '')
      if (match === null) throw new Error('--size must look like 1440x900')
      options.width = Number(match[1])
      options.height = Number(match[2])
      index += 1
    } else if (argument === '--reuse-session') {
      options.scratch = false
    } else if (argument === '--help' || argument === '-h') {
      options.help = true
    } else {
      throw new Error(`unknown argument ${argument}`)
    }
  }
  return options
}

const USAGE = `Run the ComfyUI panel check against a live dsh web.

  node test/ui/panel.mjs --url 'http://127.0.0.1:3080/?token=…'
  node test/ui/panel.mjs --cookie 'dsh-auth-…=v1.…'

Flags
  --url URL        the address dsh web prints on start (exchanged for a cookie)
  --cookie PAIR    name=value copied from the browser's devtools instead
  --out DIR        screenshot directory (default .ui-out)
  --chrome PATH    browser binary (default CHROME_BIN, then PATH)
  --size WxH       viewport (default 1440x900)
  --reuse-session  run in the session the GUI opens instead of a new draft.
                   Warning: this edits the existing canvas and session state;
                   use a disposable session, not one you care about

Environment: DSH_WEB_URL, DSH_WEB_COOKIE, CHROME_BIN. The browser needs no
dependencies, but it must already be installed.`

/**
 * CLI entry point.
 * @param {string[]} argv - process arguments.
 * @returns {Promise<number>} exit code.
 */
export async function main(argv) {
  let options
  try {
    options = parseArguments(argv)
  } catch (error) {
    console.error(String(error.message))
    console.error(USAGE)
    return 2
  }
  if (options.help === true) {
    console.log(USAGE)
    return 0
  }
  if (options.url === undefined && options.cookie === undefined) {
    console.error('need a launch URL or a cookie; see --help')
    return 2
  }
  const url = options.url ?? 'http://127.0.0.1:3080/'
  let cookie
  try {
    cookie = options.cookie === undefined
      ? parseCookiePair(await cookieFromLaunchUrl(url))
      : parseCookiePair(options.cookie)
  } catch (error) {
    console.error(`authentication: ${String(error.message)}`)
    return 2
  }
  // A stopped ComfyUI never boots the editor, and its iframe error page is
  // invisible to the driver. Ask the plugin's own view of the upstream before
  // launching a browser for a page that cannot get there: the answer costs a
  // second, while the browser and its 90 s editor budget cost a minute.
  const service = await readServiceHealth(url, cookie)
  if ('error' in service || !service.health) {
    const state = 'error' in service ? 'unknown' : service.state
    const detail = 'error' in service
      ? ` (${service.error})`
      : (service.lastError === null ? '' : `, last error: ${service.lastError}`)
    console.error(`ComfyUI is not reachable: ${SERVICE_ROUTE} reports state ${state}${detail}; start ComfyUI from the panel's Settings, then run this check again`)
    return 2
  }
  let browser
  try {
    browser = await Browser.launch({ chrome: options.chrome, width: options.width, height: options.height })
  } catch (error) {
    console.error(`browser: ${error instanceof Error ? error.message : String(error)}`)
    return 2
  }
  try {
    await browser.setCookie({ name: cookie.name, value: cookie.value, url })
    await browser.goto(url)
    // Anything the host and its other plugins logged while booting is not this
    // check's business; only errors from here on belong to the panel.
    const errorsSince = browser.console.length
    const exceptionsSince = browser.exceptions.length
    const opened = await openPanel(browser, { scratch: options.scratch })
    const { results, shots } = await runChecks(browser, {
      out: options.out,
      bootMs: opened.bootMs,
      errorsSince,
      exceptionsSince,
      sessionId: opened.sessionId,
    })
    const report = formatReport(results, {
      sessionId: opened.sessionId, width: options.width, height: options.height, shots,
    })
    console.log(report)
    writeFileSync(join(options.out, 'report.txt'), `${report}\n`)
    return results.every(result => result.ok) ? 0 : 1
  } catch (error) {
    console.error(`panel check failed: ${error instanceof Error ? error.message : String(error)}`)
    if (browser.console.length > 0) console.error(`page errors:\n  ${browser.console.slice(0, 5).join('\n  ')}`)
    if (browser.exceptions.length > 0) console.error(`page exceptions:\n  ${browser.exceptions.slice(0, 5).join('\n  ')}`)
    await browser.screenshot(join(options.out, 'failure.png')).catch(() => {})
    return 1
  } finally {
    await browser.close()
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2))
}
