#!/usr/bin/env node
/**
 * Real-browser integration check for the assistant edit review card.
 *
 * It boots the repository's throwaway DSH Host with a small HTTP mock as the
 * upstream ComfyUI, drives the real panel in Chrome, and simulates the Host
 * command channel (`poll` / `result`) by answering those two requests at the
 * network layer. The mock editor exposes just enough of the ComfyUI frontend
 * (`comfyAPI.app.app`, a serializable graph, one KSampler node) for the panel
 * to sync a workflow and apply `set_widget` operations.
 *
 * What is asserted, in one theme:
 *   - two `set_widget` commands with the same `turnId` merge into one review
 *     card with one list item per change (seed and steps);
 *   - the card appears in the dock, is reachable from the compact toggle on a
 *     narrow viewport, and opens with the undo confirmation step (`undo` then
 *     `confirm-undo`);
 *   - undo restores the pre-edit graph and clears the card;
 *   - a manual change after the assistant edit makes undo warn about a conflict
 *     instead of overwriting the canvas;
 *   - a manual change while a queued undo load is waiting cancels that load
 *     through ComfyUI's `isCurrent` hook and preserves the manual change.
 *
 * Usage:
 *   node test/ui/review.mjs [--out DIR] [--theme light|dark|both]
 *     [--size WIDTHxHEIGHT] [--narrow WIDTHxHEIGHT] [--locale zh-CN|en-US]
 *     [--dsh PATH] [--chrome PATH] [--keep]
 */
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Browser, sleep } from './browser.mjs'
import { DOM } from './panel.mjs'
import { en, zh } from '../../client/i18n.js'
import {
  ROOT, chooseWorkspace, collapseSidebar, dismissNotices, startThrowawayHost,
} from '../../scripts/throwaway-host.mjs'

const USAGE = 'usage: node test/ui/review.mjs [--out DIR] [--theme light|dark|both] [--size WIDTHxHEIGHT]'
  + ' [--narrow WIDTHxHEIGHT] [--locale zh-CN|en-US] [--dsh PATH] [--chrome PATH] [--keep]'
const CARD = '.dsh-comfyui-review'

const MOCK_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>ComfyUI review mock</title>
<style>
  html, body { margin: 0; height: 100%; background: #1f2023; color: #e8eaed; font: 13px/1.4 system-ui, sans-serif; }
  #graph { position: relative; height: 100%; overflow: hidden; }
  .node { position: absolute; width: 220px; border: 1px solid #5f6368; border-radius: 8px; background: #2d2f31; box-shadow: 0 6px 18px rgba(0, 0, 0, .35); }
  .node h2 { margin: 0; padding: 8px 10px; font-size: 13px; background: #3c4043; border-radius: 8px 8px 0 0; }
  .node .row { display: flex; justify-content: space-between; padding: 6px 10px; border-top: 1px solid #3c4043; }
  .node .name { color: #9aa0a6; }
</style>
</head>
<body>
<div id="graph"></div>
<script>
(function () {
  'use strict'
  var WIDGETS = {
    KSampler: [
      { name: 'seed', value: 0 },
      { name: 'steps', value: 8 },
      { name: 'cfg', value: 2.5 }
    ]
  }
  var graphEl = document.getElementById('graph')
  var nodes = [
    { id: 1, type: 'KSampler', title: 'KSampler', pos: [48, 48], size: [220, 136],
      widgets: WIDGETS.KSampler.map(function (widget) { return { name: widget.name, value: widget.value } }) }
  ]
  var links = new Map()
  var activeWorkflow = {
    path: 'workflows/review-test.json',
    filename: 'review-test.json',
    isTemporary: false,
    isModified: false,
    activeState: { nodes: [{ id: 1 }], links: [] },
    changeTracker: {
      captureCanvasState: function () {},
      checkState: function () { return true }
    }
  }
  function stateOf(node) {
    return {
      id: node.id, type: node.type, title: node.title,
      pos: node.pos.slice(), size: node.size.slice(), mode: node.mode || 0,
      inputs: [], outputs: [],
      widgets_values: node.widgets.map(function (widget) { return widget.value })
    }
  }
  function buildNode(state) {
    var schema = WIDGETS[state.type] || []
    var named = state.widgets_values_named || {}
    var values = Array.isArray(state.widgets_values) ? state.widgets_values : []
    return {
      id: Number(state.id),
      type: state.type,
      title: state.title || state.type,
      pos: Array.isArray(state.pos) ? state.pos.slice() : [48, 48],
      size: Array.isArray(state.size) ? state.size.slice() : [220, 136],
      mode: 0,
      inputs: [],
      outputs: [],
      widgets: schema.map(function (widget, index) {
        var value = named[widget.name] !== undefined ? named[widget.name]
          : values[index] !== undefined ? values[index] : widget.value
        return { name: widget.name, value: value }
      })
    }
  }
  function render() {
    graphEl.textContent = ''
    nodes.forEach(function (node) {
      var box = document.createElement('div')
      box.className = 'node'
      box.style.left = node.pos[0] + 'px'
      box.style.top = node.pos[1] + 'px'
      box.style.width = node.size[0] + 'px'
      var heading = document.createElement('h2')
      heading.textContent = node.title
      box.appendChild(heading)
      node.widgets.forEach(function (widget) {
        var row = document.createElement('div')
        row.className = 'row'
        row.setAttribute('data-widget', widget.name)
        var name = document.createElement('span')
        name.className = 'name'
        name.textContent = widget.name
        var value = document.createElement('span')
        value.className = 'value'
        value.textContent = String(widget.value)
        row.appendChild(name)
        row.appendChild(value)
        box.appendChild(row)
      })
      graphEl.appendChild(box)
    })
  }
  var graph = {
    get _nodes() { return nodes },
    get links() { return links },
    serialize: function () {
      return {
        nodes: nodes.map(stateOf),
        links: [],
        groups: [],
        config: {},
        extra: { ds: { scale: 1, offset: [0, 0] } },
        version: 0.4
      }
    },
    setDirtyCanvas: function () { render() },
    getNodeById: function (id) {
      for (var i = 0; i < nodes.length; i += 1) {
        if (String(nodes[i].id) === String(id)) return nodes[i]
      }
      return null
    }
  }
  var app = {
    rootGraphRef: { value: graph },
    get rootGraph() { return graph },
    get rootGraphOrUndefined() { return graph },
    get graph() { return graph },
    canvas: { selected_nodes: {} },
    api: { clientId: 'reviewmockclient01' },
    isGraphReady: function () { return true },
    extensionManager: {
      workflow: {
        activeWorkflow: activeWorkflow,
        openWorkflows: [activeWorkflow],
        isActive: function (workflow) { return workflow === activeWorkflow },
        syncWorkflows: function () { return Promise.resolve() }
      },
      command: { execute: function () { return Promise.resolve() } }
    },
    graphToPrompt: function () {
      var sampler = nodes.filter(function (node) { return node.type === 'KSampler' })[0]
      var inputs = {}
      ;(sampler ? sampler.widgets : []).forEach(function (widget) { inputs[widget.name] = widget.value })
      return Promise.resolve({ output: { 1: { class_type: 'KSampler', inputs: inputs } } })
    },
    loadGraphData: function (workflow, clean, restore, target, options) {
      function apply() {
        var list = workflow && Array.isArray(workflow.nodes) ? workflow.nodes : []
        nodes = list.map(buildNode)
        links = new Map()
        activeWorkflow.activeState = { nodes: list, links: [] }
        render()
        return true
      }
      function current() {
        return !options || typeof options.isCurrent !== 'function' || options.isCurrent() !== false
      }
      if (window.__reviewHoldLoad) {
        window.__reviewLoadStarted = true
        return new Promise(function (resolve) {
          window.__reviewReleaseLoad = function () {
            window.__reviewReleaseLoad = null
            window.__reviewHoldLoad = false
            if (!current()) {
              resolve(false)
              return
            }
            apply()
            if (!current()) {
              resolve(false)
              return
            }
            resolve(true)
          }
        })
      }
      if (!current()) return Promise.resolve(false)
      apply()
      if (!current()) return Promise.resolve(false)
      return Promise.resolve(true)
    }
  }
  window.LiteGraph = {}
  window.comfyAPI = { app: { app: app } }
  render()
})()
</script>
</body>
</html>`

/**
 * @param {string[]} argv - command line arguments.
 */
export function parseReviewArgs(argv) {
  /** @type {{out: string, themes: Array<'light' | 'dark'>, size: number[], narrow: number[], locale: string, dsh: string, chrome: string | undefined, keep: boolean}} */
  const options = {
    out: resolve(ROOT, '.ui-out', 'review'),
    themes: ['light', 'dark'],
    size: [1440, 900],
    narrow: [440, 760],
    locale: 'en-US',
    dsh: 'dsh',
    chrome: undefined,
    keep: false,
  }
  const size = (value, flag) => {
    const parts = value.split('x').map(Number)
    if (parts.length !== 2 || !parts.every(n => Number.isSafeInteger(n) && n > 0)) {
      throw new Error(`${flag} expects WIDTHxHEIGHT\n${USAGE}`)
    }
    return parts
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
    else if (arg === '--theme') {
      const value = take()
      if (!['light', 'dark', 'both'].includes(value)) throw new Error(`--theme must be light, dark, or both\n${USAGE}`)
      options.themes = value === 'both' ? ['light', 'dark'] : [/** @type {'light' | 'dark'} */ (value)]
    } else if (arg === '--size') options.size = size(take(), '--size')
    else if (arg === '--narrow') options.narrow = size(take(), '--narrow')
    else if (arg === '--locale') {
      const value = take()
      if (!['zh-CN', 'en-US'].includes(value)) throw new Error(`--locale must be zh-CN or en-US\n${USAGE}`)
      options.locale = value
    } else if (arg === '--dsh') options.dsh = take()
    else if (arg === '--chrome') options.chrome = take()
    else if (arg === '--keep') options.keep = true
    else if (arg === '--help' || arg === '-h') { console.log(USAGE); process.exit(0) }
    else throw new Error(`unknown argument ${arg}\n${USAGE}`)
  }
  return options
}

/** Answers the panel's command poll and result requests from memory. */
function createCommandChannel(browser) {
  /** @type {any[]} */
  const queue = []
  /** @type {Map<string, any>} */
  const receipts = new Map()
  const timers = new Set()
  /** @type {{requestId: string, timer: ReturnType<typeof setTimeout>, open: boolean} | null} */
  let idle = null
  const state = { sessionId: null, connectionId: null, closed: false }

  const fulfill = (requestId, value) => browser.send('Fetch.fulfillRequest', {
    requestId,
    responseCode: 200,
    responseHeaders: [{ name: 'content-type', value: 'application/json' }],
    body: Buffer.from(JSON.stringify(value)).toString('base64'),
  }).catch(() => {})

  const parseBody = params => {
    const raw = params.request.postData
    if (typeof raw !== 'string' || raw.length === 0) return null
    try { return JSON.parse(raw) } catch { return null }
  }

  const answerPoll = (requestId, command) => {
    void fulfill(requestId, { ok: true, command, editing: true })
  }

  const offer = command => {
    const entry = idle
    idle = null
    if (entry === null || !entry.open) return false
    entry.open = false
    clearTimeout(entry.timer)
    timers.delete(entry.timer)
    answerPoll(entry.requestId, command)
    return true
  }

  const handle = async params => {
    const pathname = new URL(params.request.url).pathname
    if (pathname.endsWith('/api/comfyui/commands/poll')) {
      const payload = parseBody(params)
      if (typeof payload?.sessionId === 'string') state.sessionId = payload.sessionId
      if (typeof payload?.connectionId === 'string') state.connectionId = payload.connectionId
      const next = queue.shift()
      if (next !== undefined) { answerPoll(params.requestId, next); return }
      /** @type {{requestId: string, timer: ReturnType<typeof setTimeout>, open: boolean}} */
      const entry = { requestId: params.requestId, timer: setTimeout(() => {
        timers.delete(entry.timer)
        entry.open = false
        if (state.closed) return
        if (idle === entry) idle = null
        answerPoll(entry.requestId, null)
      }, 350), open: true }
      timers.add(entry.timer)
      idle = entry
      return
    }
    if (pathname.endsWith('/api/comfyui/commands/result')) {
      const payload = parseBody(params)
      if (payload !== null && typeof payload.id === 'string') receipts.set(payload.id, payload)
      await fulfill(params.requestId, {
        ok: true, accepted: true, late: false,
        state: payload?.ok === true ? 'completed' : 'failed',
      })
      return
    }
    await browser.send('Fetch.continueRequest', { requestId: params.requestId }).catch(() => {})
  }

  const off = browser.on('Fetch.requestPaused', params => {
    if (state.closed) return
    handle(params).catch(() => {
      void browser.send('Fetch.continueRequest', { requestId: params.requestId }).catch(() => {})
    })
  })

  return {
    receipts,
    get connectionId() { return state.connectionId },
    enqueue(command) {
      if (offer(command)) return
      queue.push(command)
    },
    close() {
      state.closed = true
      for (const timer of timers) clearTimeout(timer)
      timers.clear()
      if (idle !== null) { idle.open = false; idle = null }
      off()
    },
  }
}

/**
 * @param {() => Promise<any> | any} check - predicate polled until truthy.
 * @param {string} label - what is being awaited.
 * @param {number} [timeout] - milliseconds before failing.
 */
const waitUntil = async (check, label, timeout = 15_000) => {
  const deadline = Date.now() + timeout
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`)
    await sleep(100)
  }
}

/** @param {Browser} browser */
async function applyTheme(browser, scheme, origin) {
  await browser.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] })
  await browser.goto(origin)
  await browser.waitFor(`document.querySelector('${DOM.session}') !== null`, { label: `the shell in ${scheme} mode`, timeout: 30_000 })
  await sleep(1500)
  await dismissNotices(browser)
  const panelButton = '[data-tool="canvas"]'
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

/** @param {Browser} browser */
async function waitForPanelReady(browser) {
  const app = 'document.querySelector(\'.dsh-comfyui-frame\')?.contentWindow?.comfyAPI?.app?.app ?? null'
  await browser.waitFor(`(() => { const app = ${app}; return app !== null && !!app.rootGraphRef?.value })()`, { label: 'the mock editor behind the panel', timeout: 40_000 })
  await browser.waitFor(`(() => {
    const stats = document.querySelector('${DOM.stats}')
    return stats !== null && Number(stats.getAttribute('data-nodes')) > 0 && Number(stats.getAttribute('data-synced')) > 0
  })()`, { label: 'the panel to sync the mock graph', timeout: 30_000 })
  await browser.waitFor(`document.querySelector('.dsh-comfyui-overlay') === null`, { label: 'the panel to leave its loading overlay', timeout: 30_000 })
}

/** @param {Browser} browser @param {any} channel @param {any} command */
async function deliver(browser, channel, command) {
  channel.enqueue(command)
  const receipt = await waitUntil(() => channel.receipts.get(command.id) ?? null, `the receipt for ${command.id}`)
  if (receipt.ok !== true) throw new Error(`command ${command.id} failed: ${receipt.error ?? JSON.stringify(receipt)}`)
  return receipt
}

/** @param {any} connectionId @param {{id: string, turnId: string, name: string, value: number}} edit */
const makeEdit = (connectionId, { id, turnId, name, value }) => ({
  id, turnId, at: Date.now(),
  operations: [{ op: 'set_widget', id: 1, name, value }],
  atomic: true,
  targetConnectionId: connectionId,
  targetTabId: null,
  targetGraphSignature: null,
})

/** @param {Browser} browser */
async function readWidgets(browser) {
  const values = await browser.evaluate(`(() => {
    const frame = document.querySelector('.dsh-comfyui-frame')
    const app = frame?.contentWindow?.comfyAPI?.app?.app
    const node = app?.rootGraph?._nodes?.find(item => item.type === 'KSampler')
    if (!node) return null
    const widgets = {}
    for (const widget of node.widgets ?? []) widgets[widget.name] = widget.value
    return widgets
  })()`)
  if (values === null) throw new Error('the mock editor has no KSampler node')
  return values
}

/** @param {Browser} browser @param {Record<string, any>} expected @param {string} label */
async function expectWidgets(browser, expected, label) {
  const deadline = Date.now() + 15_000
  let last = {}
  for (;;) {
    last = await readWidgets(browser)
    if (Object.entries(expected).every(([key, value]) => last[key] === value)) return last
    if (Date.now() > deadline) throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(last)}`)
    await sleep(120)
  }
}

/** @param {Browser} browser @param {number} count */
async function expectReviewItems(browser, count) {
  await browser.waitFor(`document.querySelectorAll('${CARD} .dsh-comfyui-review-list li').length === ${count}`, {
    label: `the review list with ${count} change(s)`, timeout: 15_000,
  })
}

/** @param {Browser} browser */
const readReviewValues = browser => browser.evaluate(`[...document.querySelectorAll('${CARD} .dsh-comfyui-review-list li .dsh-comfyui-review-values')].map(item => item.textContent)`)

/** @param {Browser} browser @param {string} selector @param {string} label */
async function clickWhenReady(browser, selector, label) {
  await browser.waitFor(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)})
    if (element === null || element.disabled) return false
    const rect = element.getBoundingClientRect()
    return rect.width > 0 && rect.height > 0
  })()`, { label, timeout: 15_000 })
  await browser.click(selector)
  await sleep(100)
}

/** @param {Browser} browser @param {string} theme @param {any} options @param {any} channel */
async function checkTheme(browser, theme, options, channel) {
  const origin = options.origin
  await applyTheme(browser, theme, origin)
  await waitForPanelReady(browser)
  const connectionId = await waitUntil(() => channel.connectionId, 'the panel connectionId on its command poll')
  assert.equal(typeof connectionId, 'string')

  const undo = `${CARD} [data-review-action="undo"]`
  const confirm = `${CARD} [data-review-action="confirm-undo"]`
  const cancel = `${CARD} [data-review-action="cancel-undo"]`

  // Two assistant edits with the same turnId must merge into one review card.
  await deliver(browser, channel, makeEdit(connectionId, { id: 'cmd-review-seed', turnId: 'turn-review', name: 'seed', value: 12345 }))
  await expectWidgets(browser, { seed: 12345, steps: 8 }, 'after the seed edit')
  await expectReviewItems(browser, 1)
  await deliver(browser, channel, makeEdit(connectionId, { id: 'cmd-review-steps', turnId: 'turn-review', name: 'steps', value: 12 }))
  await expectWidgets(browser, { seed: 12345, steps: 12 }, 'after the steps edit')
  await expectReviewItems(browser, 2)
  await sleep(250)

  const sectionLabel = await browser.attribute(CARD, 'aria-label')
  assert.ok(
    [en.reviewCount, zh.reviewCount].map(text => text.replace('{{n}}', '2')).includes(sectionLabel),
    `unexpected review card label: ${String(sectionLabel)}`,
  )
  const items = await browser.evaluate(`[...document.querySelectorAll('${CARD} .dsh-comfyui-review-list li > div:first-child')].map(item => item.textContent)`)
  assert.equal(items.length, 2, 'the merged list must show both change rows')
  for (const [index, field] of ['seed', 'steps'].entries()) {
    const expected = [en, zh].map(dict => `#1 KSampler${dict.reviewLocateShort} · ${dict.review_widget} ${field}`)
    assert.ok(expected.includes(items[index]), `row ${String(index)}: ${String(items[index])}`)
  }
  assert.deepEqual(await readReviewValues(browser), ['0 → 12345', '8 → 12'])
  assert.ok([en.reviewUndo, zh.reviewUndo].includes(await browser.text(undo)), 'undo should be labelled as a turn undo')
  assert.equal(await browser.evaluate(`document.querySelector('${confirm}') === null`), true, 'undo confirmation must start hidden')
  assert.equal(await browser.evaluate(`document.querySelector('${CARD} .dsh-comfyui-review-node') !== null`), true, 'the node button should be visible')
  assert.equal(await browser.evaluate(`document.querySelectorAll('${CARD} [data-review-action="keep"]').length`), 1)
  assert.equal(await browser.evaluate(`document.querySelectorAll('${CARD} [data-review-action="copy"]').length`), 1)

  await browser.move(2, 2)
  await sleep(250)
  await browser.screenshot(resolve(options.out, `${theme}-merged.png`))

  // Narrow: the dock starts closed; the toggle marks pending review and opens it.
  await browser.viewport(options.narrow[0], options.narrow[1])
  await sleep(700)
  assert.equal(await browser.evaluate(`document.querySelector('${CARD}') === null`), true, 'the compact dock should start closed')
  assert.equal(await browser.attribute('.dsh-comfyui-assistant-toggle', 'data-review'), 'pending', 'while closed, the toggle should mark a pending review')
  await clickWhenReady(browser, '.dsh-comfyui-assistant-toggle', 'the compact assistant toggle')
  await browser.waitFor(`(() => {
    const card = document.querySelector('${CARD}')
    if (card === null) return false
    const rect = card.getBoundingClientRect()
    return rect.width > 0 && rect.height > 0
  })()`, { label: 'the review card in the compact dock', timeout: 15_000 })
  await expectReviewItems(browser, 2)
  await browser.move(2, 2)
  await sleep(250)
  await browser.screenshot(resolve(options.out, `${theme}-narrow.png`))

  await browser.viewport(options.size[0], options.size[1])
  await sleep(700)
  await expectReviewItems(browser, 2)

  // Undo now asks for confirmation: undo -> cancel -> undo -> confirm.
  await clickWhenReady(browser, undo, 'the undo button')
  await browser.waitFor(`document.querySelector('${confirm}') !== null`, { label: 'the undo confirmation' })
  assert.ok([en.reviewUndoConfirm, zh.reviewUndoConfirm].includes(await browser.text(`${CARD} .dsh-comfyui-review-confirm p`)))
  assert.ok([en.reviewConfirmUndo, zh.reviewConfirmUndo].includes(await browser.text(confirm)))
  assert.deepEqual({ seed: (await readWidgets(browser)).seed, steps: (await readWidgets(browser)).steps }, { seed: 12345, steps: 12 })
  await clickWhenReady(browser, cancel, 'the cancel undo button')
  await browser.waitFor(`document.querySelector('${confirm}') === null`, { label: 'the confirmation to close after cancel' })
  assert.equal(await browser.evaluate(`document.querySelector('${undo}') !== null`), true, 'cancel must keep the undo button')
  await clickWhenReady(browser, undo, 'the undo button again')
  await browser.waitFor(`document.querySelector('${confirm}') !== null`, { label: 'the undo confirmation again' })
  await clickWhenReady(browser, confirm, 'the confirm undo button')
  await browser.waitFor(`document.querySelector('${CARD}') === null`, { label: 'the review card to clear after undo', timeout: 15_000 })
  await expectWidgets(browser, { seed: 0, steps: 8 }, 'after undo')
  await browser.waitFor(`[...document.querySelectorAll('.dsh-comfyui-dock-note')].some(node => ${JSON.stringify([en.reviewUndone, zh.reviewUndone])}.includes(node.textContent))`, { label: 'the undo confirmation notice', timeout: 6000 })

  // A manual change after the edit must block undo with a conflict warning.
  await deliver(browser, channel, makeEdit(connectionId, { id: 'cmd-review-conflict', turnId: 'turn-review-conflict', name: 'seed', value: 777 }))
  await expectWidgets(browser, { seed: 777, steps: 8 }, 'after the conflict-test edit')
  await expectReviewItems(browser, 1)
  await sleep(200)
  const handEdited = await browser.evaluate(`(() => {
    const frame = document.querySelector('.dsh-comfyui-frame')
    const app = frame?.contentWindow?.comfyAPI?.app?.app
    const node = app?.rootGraph?._nodes?.find(item => item.type === 'KSampler')
    const widget = node?.widgets?.find(item => item.name === 'steps')
    if (!widget) return null
    widget.value = 5
    app.rootGraph.setDirtyCanvas?.(true, true)
    return widget.value
  })()`)
  assert.equal(handEdited, 5, 'the manual edit should reach the mock graph')
  await clickWhenReady(browser, undo, 'the undo button for the conflicted edit')
  await browser.waitFor(`document.querySelector('${confirm}') !== null`, { label: 'the undo confirmation for the conflicted edit' })
  await clickWhenReady(browser, confirm, 'the confirm undo button for the conflicted edit')
  await browser.waitFor(`document.querySelector('${CARD} [role=alert]') !== null`, { label: 'the conflict warning', timeout: 15_000 })
  const alert = await browser.text(`${CARD} [role=alert]`)
  assert.ok([en.reviewConflict, zh.reviewConflict].includes(alert), `unexpected conflict alert: ${String(alert)}`)
  assert.equal(await browser.evaluate(`document.querySelectorAll('${CARD} [data-review-action="undo"]').length`), 0, 'undo must disappear once the conflict is shown')
  assert.equal(await browser.evaluate(`document.querySelectorAll('${CARD} [data-review-action="confirm-undo"]').length`), 0, 'the confirmation must close on conflict')
  assert.equal(await browser.evaluate(`document.querySelectorAll('${CARD} [data-review-action="copy"]').length`), 1, 'the copy action must stay reachable')
  const conflicted = await readWidgets(browser)
  assert.deepEqual({ seed: conflicted.seed, steps: conflicted.steps }, { seed: 777, steps: 5 }, 'a conflicted undo must not change the canvas')
  assert.equal(await browser.evaluate(`document.querySelectorAll('${CARD} .dsh-comfyui-review-list li').length`), 1, 'the conflict card should keep the edit list')
  await browser.move(2, 2)
  await sleep(250)
  await browser.screenshot(resolve(options.out, `${theme}-conflict.png`))

  // A manual edit during a queued restore must cancel the load, not be overwritten.
  await deliver(browser, channel, makeEdit(connectionId, { id: 'cmd-review-delayed', turnId: 'turn-review-delayed', name: 'seed', value: 880 }))
  await expectWidgets(browser, { seed: 880, steps: 5 }, 'after the delayed-conflict edit')
  await expectReviewItems(browser, 1)
  await browser.evaluate(`(() => {
    const mock = document.querySelector('.dsh-comfyui-frame').contentWindow
    mock.__reviewLoadStarted = false
    mock.__reviewHoldLoad = true
  })()`)
  await clickWhenReady(browser, undo, 'the undo button for the delayed load')
  await browser.waitFor(`document.querySelector('${confirm}') !== null`, { label: 'the delayed-load undo confirmation' })
  await clickWhenReady(browser, confirm, 'the confirm undo button for the delayed load')
  await browser.waitFor(`document.querySelector('.dsh-comfyui-frame').contentWindow.__reviewLoadStarted === true`, {
    label: 'the queued undo load to start', timeout: 15_000,
  })
  const editedDuringLoad = await browser.evaluate(`(() => {
    const frame = document.querySelector('.dsh-comfyui-frame')
    const app = frame?.contentWindow?.comfyAPI?.app?.app
    const node = app?.rootGraph?._nodes?.find(item => item.type === 'KSampler')
    const widget = node?.widgets?.find(item => item.name === 'steps')
    if (!widget) return null
    widget.value = 6
    app.rootGraph.setDirtyCanvas?.(true, true)
    return widget.value
  })()`)
  assert.equal(editedDuringLoad, 6, 'the manual edit during the load should reach the mock graph')
  await browser.evaluate(`document.querySelector('.dsh-comfyui-frame').contentWindow.__reviewReleaseLoad?.()`)
  await browser.waitFor(`document.querySelector('${CARD} [role=alert]') !== null`, {
    label: 'the delayed-load conflict warning', timeout: 15_000,
  })
  assert.ok([en.reviewConflict, zh.reviewConflict].includes(await browser.text(`${CARD} [role=alert]`)))
  const delayed = await readWidgets(browser)
  assert.deepEqual({ seed: delayed.seed, steps: delayed.steps }, { seed: 880, steps: 6 }, 'the cancelled load must keep the manual edit')
  assert.equal(await browser.evaluate(`document.querySelectorAll('${CARD} [data-review-action="undo"]').length`), 0, 'undo must disappear after the cancelled load')
  await browser.move(2, 2)
  await sleep(250)
  await browser.screenshot(resolve(options.out, `${theme}-delayed-conflict.png`))
  console.log(`review checks passed for the ${theme} theme`)
}

function createMockUpstream() {
  return createServer((request, response) => {
    const { pathname } = new URL(request.url ?? '/', 'http://127.0.0.1')
    if (request.method === 'GET' && (pathname === '/' || pathname.endsWith('/') || pathname.endsWith('/index.html'))) {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      response.end(MOCK_PAGE)
      return
    }
    if (pathname.endsWith('/system_stats')) {
      response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      response.end(JSON.stringify({
        system: { os: 'linux', comfyui_version: '0.23.0-review-mock' },
        devices: [{ name: 'cpu', type: 'cpu', vram_total: 0, vram_free: 0 }],
      }))
      return
    }
    response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    response.end('{}')
  })
}

async function main() {
  const options = parseReviewArgs(process.argv.slice(2))
  await mkdir(options.out, { recursive: true })
  /** @type {import('node:http').Server | undefined} */
  let server
  /** @type {Awaited<ReturnType<typeof startThrowawayHost>> | undefined} */
  let host
  /** @type {Browser | undefined} */
  let browser
  /** @type {ReturnType<typeof createCommandChannel> | undefined} */
  let channel
  try {
    server = createMockUpstream()
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    assert.ok(address !== null && typeof address === 'object')
    const upstream = `http://127.0.0.1:${String(address.port)}/`
    host = await startThrowawayHost({
      config: { upstream, prefix: '/comfyui' },
      dsh: options.dsh,
      keep: options.keep,
    })
    browser = await Browser.launch({ chrome: options.chrome, width: options.size[0], height: options.size[1], args: [`--lang=${options.locale}`] })
    await browser.setCookie({ ...host.cookie, url: host.origin })
    await browser.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `Object.defineProperty(navigator, 'languages', { get: () => ${JSON.stringify(options.locale === 'zh-CN' ? ['zh-CN', 'zh'] : [options.locale])}, configurable: true })`,
    })
    await browser.send('Fetch.enable', { patterns: [{ urlPattern: '*/api/comfyui/commands/*', requestStage: 'Request' }] })
    channel = createCommandChannel(browser)
    await browser.goto(host.origin)
    await browser.waitFor(`document.body.innerText.length > 0`, { label: 'the DSH shell', timeout: 30_000 })
    await sleep(1800)
    await dismissNotices(browser)
    await sleep(600)
    if (await browser.evaluate(`document.querySelector('${DOM.session}') === null`)) {
      await chooseWorkspace(browser, ROOT)
    }
    await collapseSidebar(browser)
    for (const theme of options.themes) {
      await checkTheme(browser, theme, { ...options, origin: host.origin }, channel)
    }
    assert.deepEqual(browser.exceptions, [], `the page threw: ${browser.exceptions.join(' | ')}`)
    if (browser.console.length > 0) console.log(`page console errors: ${browser.console.join(' | ')}`)
    console.log(`wrote screenshots to ${options.out}`)
  } finally {
    channel?.close()
    await browser?.close().catch(() => {})
    await host?.close()
    if (server !== undefined) {
      server.closeAllConnections?.()
      server.close()
      await once(server, 'close').catch(() => {})
    }
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main().then(() => 0).catch(error => {
    console.error(String(error?.stack ?? error).replace(/([?&]token=)[^\s&]+/gu, '$1[redacted]'))
    return 1
  })
}
