/**
 * Browser half of the dsh-comfyui P0 bundle.
 *
 * Source lives under client/; scripts/build-client.mjs bundles this entry into
 * the self-contained client.js that DSH serves. React stays a loader inject.
 */

import { pollOutputs } from './output-poll.js'
import {
  panelApp, frontendClientId,
  getCapabilities,
  workflowNameFromEditor, tabLabel, readTabs, bindWorkflowLabel, workflowFileExists,
  findNode, coerceWidgetValue, projectGraph, applyOperation, describeOperation,
  visibleRect, nodeBounds, viewShowsAll, fitCanvas, frameLoadedGraph, flashNodes,
  captureGraph,
  applyWorkflowGraph,
  loadWorkflow, switchTab, closeTab,
  EditBatchError, WorkflowChangedError, AtomicSnapshotUnavailableError, liveGraphSignature, activeTabIdFromApp, assertEditTarget,
  executeOperations, finalizeEditorState, synchronizeResult, restoreEditSnapshot, applyEdits,
  readPreview, progressSummary, applyRunEvent, runLabel, cancelLabel, cancelRequested,
  offerRelayEvent, mapApiEvent, relayEditorEvents,
  createEditorAdapter, refreshWorkflowFiles,
} from './editor/index.js'
import { refreshNodeDefs, isUntouchedBlank } from './editor/tabs.js'
import {
  createSync,
  unacceptedReceipts,
  flushCommandReceipts,
} from './bridge/index.js'
import { describeTool, prettyDetail, toolDetail, toolSummary, toolTitle } from './assistant/tools.js'
import { createIcons } from './icons.js'
import { en, zh } from './i18n.js'
import { diagnosticText } from './diagnostics.js'
import { createAddressForm, panelFetch as fetch, panelUrl as PANEL_URL } from './connection.js'
import {
  barPlan, cpuModeFix, overlayPlan, probeMissed, serviceForm, servicePollMs, shouldReloadEditor,
} from './service-model.js'
import { dependencyDraft, libraryRequest } from './library.js'
import {
  deleteConfirmMessage, deleteOutputArgs, deletableMediaName, inputPageAfterDelete,
  outputPageAfterEmpty, outputRunAfterDelete, shouldReloadAfterClear,
} from './media-rules.js'
import { openCheckedWorkflow, openLibraryCopy } from './workflow-open.js'
import { modelEffortChoices, resolveProjectedModel } from './assistant/model.js'
import { DEFAULT_BUSY_ENTER, resolveSubmitMode, watchBusyEnter } from './assistant/submission.js'
import { createMarkdown } from './assistant/markdown.js'
import { createCommands } from './assistant/commands.js'
import {
  approvalInteraction, approvalRowFor, confirmedInterrupt, initialQuestionDrafts,
  questionCardFor, questionDraftBatch, questionEntry, questionFeed, questionInteraction,
  questionRecommendedLabel, questionRowFor, shouldOfferStopAssistant,
} from './assistant/questions.js'
import {
  createDockHistory, dockRowsFromRecords, dockTurnLabels, dockView, watchDesk,
} from './assistant/history.js'

import { layoutStyles } from './styles/layout.js'
import { resourcesStyles } from './styles/resources.js'
import { conversationStyles } from './styles/conversation.js'
import { workbenchStyles } from './styles/workbench.js'
import { mediaStyles } from './styles/media.js'
import { workflowStyles } from './styles/workflows.js'
import { assistantStyles } from './styles/assistant.js'

/** How long a "file missing" answer is reused before checking userdata again. */
const WORKFLOW_FILE_NEGATIVE_TTL_MS = 4_000
/** How many decoded dock images (keyed by session + attachment) to keep. */
const DOCK_IMAGE_CACHE_MAX = 160

/**
 * Cache answers to `workflowFileExists` without turning a transient miss into
 * a permanent verdict: positive answers are reused, negative answers expire
 * after a short TTL so a file saved moments later is still found, and a burst
 * of pushes inside the TTL makes at most one userdata request per name.
 * @param {{ check: (win: any, name: string) => Promise<boolean>, negativeTtlMs?: number, now?: () => number, maxEntries?: number }} options - lookup and clock.
 */
function createWorkflowFileChecker({ check, negativeTtlMs = WORKFLOW_FILE_NEGATIVE_TTL_MS, now = () => Date.now(), maxEntries = 200 }) {
  /** @type {Map<string, { exists: boolean, expiresAt: number }>} */
  const cache = new Map()
  /** @type {Map<string, Promise<boolean>>} */
  const inflight = new Map()
  return {
    clear() {
      cache.clear()
    },
    /**
     * @param {any} win - the editor iframe's window.
     * @param {string} name - workflow name relative to `workflows/`, without `.json`.
     * @returns {Promise<boolean>}
     */
    async exists(win, name) {
      if (win === null || win === undefined || typeof name !== 'string' || name.length === 0) return false
      const entry = cache.get(name)
      if (entry !== undefined && (entry.exists || now() < entry.expiresAt)) return entry.exists
      const pending = inflight.get(name)
      if (pending !== undefined) return pending
      const run = (async () => {
        const exists = (await check(win, name)) === true
        cache.set(name, { exists, expiresAt: exists ? Infinity : now() + negativeTtlMs })
        while (cache.size > maxEntries) cache.delete(cache.keys().next().value)
        return exists
      })().finally(() => { inflight.delete(name) })
      inflight.set(name, run)
      return run
    },
  }
}

/**
 * Adopt a Host-held workflow name into the editor tab once its file exists.
 * `isCurrent` is re-checked after the async file lookup so an answer arriving
 * after a session switch or iframe reload never renames (or adopts into) the
 * new session's editor.
 * @param {{ checker: ReturnType<typeof createWorkflowFileChecker>, win: any, app: any, name: string, isCurrent?: () => boolean, onAdopt?: (name: string) => void }} options - lookup and guards.
 * @returns {Promise<boolean>} whether the editor's label changed.
 */
async function adoptWorkflowFileName({ checker, win, app, name, isCurrent = () => true, onAdopt }) {
  if (win === null || win === undefined || typeof name !== 'string' || name.length === 0) return false
  if (!isCurrent()) return false
  const exists = await checker.exists(win, name)
  if (!exists || !isCurrent()) return false
  if (!bindWorkflowLabel(app, name)) return false
  onAdopt?.(name)
  return true
}

/**
 * Stable identity of one image attachment (`ImageAttachmentRef` carries
 * `attachmentId`, plus shape fields used when an id is absent).
 * @param {any} attachment - one entry of `row.images`.
 * @returns {string}
 */
function dockImageKey(attachment) {
  if (attachment !== null && typeof attachment === 'object' && typeof attachment.attachmentId === 'string' && attachment.attachmentId !== '') {
    return attachment.attachmentId
  }
  return JSON.stringify(attachment ?? null)
}

/**
 * Content key for a `row.images` list. Polling rebuilds the row and image
 * objects every 2s; depending on this key (not the array reference) keeps
 * unchanged images from re-running the attachment effect.
 * @param {readonly any[] | null | undefined} images - row image references.
 * @returns {string}
 */
function dockImagesKey(images) {
  return JSON.stringify(Array.isArray(images) ? images.map(dockImageKey) : [])
}

/** First line of a reasoning block; the settled disclosure summary. */
function dockFirstLine(text) {
  const newline = text.indexOf('\n')
  return newline === -1 ? text : text.slice(0, newline)
}

/** Latest paragraph whose first line is complete; the streaming summary. */
function dockLatestCompletedParagraphFirstLine(text) {
  let summary = ''
  let paragraphStart = 0
  const separator = /\r?\n(?:[\t ]*\r?\n)+/g
  while (true) {
    const nextParagraph = separator.exec(text)
    const paragraphEnd = nextParagraph === null ? text.length : nextParagraph.index + nextParagraph[0].indexOf('\n')
    const newline = text.indexOf('\n', paragraphStart)
    if (newline !== -1 && newline <= paragraphEnd) {
      const candidate = text.slice(paragraphStart, newline).trim()
      if (candidate !== '') summary = candidate
    }
    if (nextParagraph === null) return summary
    paragraphStart = nextParagraph.index + nextParagraph[0].length
  }
}

/**
 * Collapsed reasoning summary: first line once settled, the latest completed
 * paragraph's first line while streaming, with Markdown bold markers removed.
 * @param {string} text - reasoning text.
 * @param {boolean} running - whether the block is still streaming.
 * @returns {string}
 */
function dockReasoningSummary(text, running) {
  const source = typeof text === 'string' ? text : ''
  const summary = running ? dockLatestCompletedParagraphFirstLine(source) : dockFirstLine(source)
  return summary.replaceAll('**', '')
}

/** Shared across mounted `DockImages` instances; keys include `sessionId`. */
const dockImageCache = new Map()

/**
 * Resolve `row.images` into `data:` URLs through the session attachment RPC.
 * Only non-empty image data URLs are cached (keyed by session + attachment
 * identity, bounded by `maxEntries` with LRU eviction), so a failed read is
 * retried on the next attempt while already-loaded images are not fetched
 * again. `force: true` bypasses cache hits for callers that must re-read all.
 * @param {{ images?: readonly any[] | null, sessionId: string | null, fetchAttachment: (attachment: any, index: number) => Promise<any>, cache?: Map<string, string>, maxEntries?: number, force?: boolean }} options - inputs and transport.
 * @returns {Promise<string[]>} one entry per input image (`''` when unread).
 */
async function loadDockImages({ images, sessionId, fetchAttachment, cache = dockImageCache, maxEntries = DOCK_IMAGE_CACHE_MAX, force = false }) {
  if (!Array.isArray(images)) return []
  return Promise.all(images.map(async (attachment, index) => {
    const key = sessionId === null || sessionId === undefined ? null : `${sessionId}\u0000${dockImageKey(attachment)}`
    if (!force && key !== null) {
      const cached = cache.get(key)
      if (typeof cached === 'string' && cached !== '') {
        // Touch for LRU order.
        cache.delete(key)
        cache.set(key, cached)
        return cached
      }
    }
    try {
      const result = await fetchAttachment(attachment, index)
      const value = result?.ok === true ? result.value : result
      const data = value?.data
      const media = value?.attachment?.mediaType ?? attachment?.mediaType
      if (typeof data !== 'string' || data === '' || !/^image\/(?:png|jpeg|webp|gif)$/u.test(String(media ?? ''))) return ''
      const src = `data:${media};base64,${data}`
      if (key !== null && maxEntries > 0) {
        cache.delete(key)
        cache.set(key, src)
        while (cache.size > maxEntries) cache.delete(cache.keys().next().value)
      }
      return src
    } catch {
      return ''
    }
  }))
}

window.__ModuleLoader__.load({
  id: 'dsh-comfyui-panel',
  /**
   * @param {(id: string) => any} require - the loader's dependency resolver, not
   *   the CommonJS global: React arrives as a dependency, not an installed module.
   */
  factory(require) {
    // React is injected by the Host's loader, not installed, so this local
    // alias keeps the type checker from looking for its package.
    /** @type {(id: string) => any} */
    const load = require
    const React = load('react')
    const h = React.createElement
    const { useCallback, useEffect, useLayoutEffect, useRef, useState } = React
    const { icon, PanelIcon } = createIcons({ h })
    const { commandSections, slashMenu, commandGlyph, commandOutcome } = createCommands({ h })
    const { parseInline, parseMarkdown, renderInline, renderMarkdown, copyText, CopyRow } = createMarkdown({ h, useState })
    /** @typedef {import('../server/desk.js').DeskRow & { messageId?: string }} DockTranscriptRow */
    /** @typedef {{ id: string, text: string, accepted: boolean }} DockSubmission */
    /** @typedef {{ rows: DockTranscriptRow[], queue: DockTranscriptRow[], live: string, liveReasoning: string, running: boolean, reconnecting: boolean, truncated: boolean, observed: Set<string>, baseSeq?: number }} DockView */
    /** @typedef {{name: string, label: string, detail: string, glyph: string | null, action: 'claim' | 'run', more: boolean}} CommandRow */

    const NS = 'dshComfyUI'
    const PANEL_KEY = 'comfyui'
    const AddressForm = createAddressForm({ h, useState, libraryButton })
    const DESK_URL = '/api/comfyui/desk'
    const DESK_CHAT_URL = '/api/comfyui/desk/chat'
    const DESK_TRANSCRIPT_URL = '/api/comfyui/desk/transcript'
    const CANCEL_URL = '/api/comfyui/cancel'
    /** How long a successful Cancel waits for its event before re-enabling. */
    const CANCEL_FALLBACK_MS = 10_000
    const STATE_URL = '/api/comfyui/state'
    const EVENT_URL = '/api/comfyui/events'
    const COMMAND_POLL_URL = '/api/comfyui/commands/poll'
    const COMMAND_RESULT_URL = '/api/comfyui/commands/result'
    /** How many times to resend a cached command receipt after a failed POST. */
    const COMMAND_RECEIPT_RETRIES = 2
    /** Keep panel-side receipts briefly so a reconnect can resend without re-running. */
    const COMMAND_RECEIPT_TTL_MS = 5 * 60_000
    const COMMAND_RECEIPT_CACHE_MAX = 128
    const SERVICE_URL = '/api/comfyui/service'
    const DOCK_ID = 'dsh-comfyui-assistant'
    const DOCK_HANDLE_WIDTH = 12
    const DOCK_DEFAULT_WIDTH = 336
    const DOCK_MIN_WIDTH = 280
    const DOCK_MAX_WIDTH = 720
    const CANVAS_MIN_WIDTH = 320
    // Below this width the default two-pane plan leaves ComfyUI's own toolbar
    // clipped. Fold the Assistant over the page until the canvas has room.
    const DESK_SPLIT_MIN_WIDTH = 900
    const DOCK_KEY_STEP = 16

    const CSS = [layoutStyles(DOCK_DEFAULT_WIDTH), resourcesStyles, conversationStyles,
      workbenchStyles, workflowStyles, mediaStyles, assistantStyles].join('\n')

    /**
     * What covers the canvas until the editor can paint.
     *
     * A stopped server and a failed start use the centered card. The directory
     * and the log path are lines in that card, not controls in the toolbar. A
     * stalled editor offers Reload. The markup follows `overlayPlan`, so
     * `test/client/stage-overlay.mjs` can render it without a browser.
     *
     * @param {{ stage: any, t: (key: string) => string, onReload: () => void, onRecover: () => void, startDisabled: boolean }} props - the plan, the locale, and the recovery action a stalled editor needs.
     * @returns {any} the overlay, or `null` when the editor is up.
     */
    function StageOverlay({ stage, t, onReload, onRecover, startDisabled }) {
      if (stage.stage === 'none') return null
      if (stage.stage === 'loading' || stage.stage === 'starting') {
        return h('div', { className: 'dsh-comfyui-overlay' },
          h('div', { className: 'dsh-comfyui-loading' },
            h('span', { className: 'dsh-comfyui-spinner' }),
            h('span', null, stage.seconds > 0 ? `${stage.title} ${stage.seconds}s` : stage.title),
          ),
        )
      }
      const stopped = stage.stage === 'stopped'
      const note = stopped && typeof stage.dir === 'string' && stage.dir !== '' ? stage.dir : ''
      return h('div', { className: 'dsh-comfyui-overlay dsh-comfyui-empty' },
        h('div', { className: 'dsh-comfyui-empty-card' },
          h('span', { className: 'dsh-comfyui-empty-mark' }, h(PanelIcon, { size: 20 })),
          h('h2', { className: 'dsh-comfyui-empty-title' }, stage.title),
          stopped && !stage.failed && stage.origin ? h('code', { className: 'dsh-comfyui-empty-note' }, stage.origin) : null,
          stage.hint === '' ? null : h('p', { className: 'dsh-comfyui-empty-hint' }, stage.hint),
          typeof stage.cpuHint === 'string' && stage.cpuHint !== ''
            ? h('p', { className: 'dsh-comfyui-empty-hint' },
              stage.cpuHint, ' ',
              h('a', {
                className: 'dsh-comfyui-empty-link',
                href: 'https://docs.comfy.org/installation',
                target: '_blank',
                rel: 'noreferrer',
              }, t('installTorchLink')))
            : null,
          stopped && stage.needDir
            ? h('p', { className: 'dsh-comfyui-empty-hint' },
              t('installHint'), ' ',
              h('a', {
                className: 'dsh-comfyui-empty-link',
                href: 'https://docs.comfy.org/installation',
                target: '_blank',
                rel: 'noreferrer',
              }, t('installLink')))
            : null,
          note === '' ? null : h('code', { className: 'dsh-comfyui-empty-note' }, note),
          typeof stage.log === 'string' && stage.log !== ''
            ? h('code', { className: 'dsh-comfyui-empty-log' }, stage.log)
            : null,
          h('div', { className: 'dsh-comfyui-empty-actions' },
            h('button', {
              className: 'dsh-comfyui-button',
              'data-variant': 'primary',
              type: 'button',
              onClick: stopped ? onRecover : onReload,
              disabled: stopped && stage.canStart && startDisabled,
            }, t(stopped ? (stage.canStart ? 'serverStart' : 'settings') : 'reload')),
          ),
        ),
      )
    }

    const pages = {
      canvas: 'canvas', library: 'local', civitai: 'discoverNav', inputs: 'inputs',
      'latest-run': 'outputs', models: 'models', server: 'settings',
    }
    /** @param {(key: string) => string} t @param {{nodes: number, links: number}} graph */
    function graphCounts(t, { nodes, links }) {
      return [t(nodes === 1 ? 'oneNode' : 'nodeCount').replace('{{n}}', String(nodes)),
        t(links === 1 ? 'oneLink' : 'linkCount').replace('{{n}}', String(links))].join(' · ')
    }

    /** @param {object} props - the current page, graph, run, and handlers. */
    function TopBar({ stats, syncLabel, syncAt, syncAlert, settingsDirty, runText, previewUrl, previewTitle, filesTitle, run, plan, page, canvasButton, assistantOpen, approvalPending, onPage, onCancel, onToggleAssistant, t }) {
      const assistantLabel = approvalPending ? `${t('assistant')} · ${t('approvalOpen')}` : t('assistant')
      const counts = graphCounts(t, stats)
      const name = typeof stats.name === 'string' ? stats.name : ''
      // Revision stays in the tooltip alongside the synced graph name.
      const statTitle = `${counts} · rev ${stats.revision}`
      const failed = run?.status === 'error' && run.promptId && page !== 'latest-run'
      const failureLabel = run?.node == null ? runText : `${runText} · ${t('runNode').replace('{{node}}', () => String(run.node))}`
      const canCancel = run !== null && run !== undefined
        && run.status === 'running'
        && typeof run.promptId === 'string' && run.promptId.length > 0
      return h('header', { className: 'dsh-comfyui-bar' },
        h('details', {
          className: 'dsh-comfyui-bar-title',
          onBlur: event => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false },
          onKeyDown: event => {
            if (event.key !== 'Escape' || !event.currentTarget.open) return
            event.preventDefault()
            event.stopPropagation()
            event.currentTarget.open = false
            event.currentTarget.querySelector('summary').focus()
          },
        },
          h('summary', { title: [name, t('graphDetails'), statTitle, syncLabel].filter(Boolean).join(' · ') },
            h('span', { className: 'dsh-comfyui-bar-mark' }, h(PanelIcon, { size: 18 })),
            h('span', { className: 'dsh-comfyui-current' }, name || t('title')),
            icon('down', 13),
            syncAlert && h('span', { className: 'dsh-comfyui-sync-alert', role: 'status' }, syncAlert),
          ),
          h('div', { className: 'dsh-comfyui-graph-info' },
            h('strong', null, name || t('graphDetails')),
            syncAt > 0 && h('p', { style: { margin: 0 } }, counts, ` · rev ${stats.revision}`),
            h('span', null, syncLabel || plan.label),
          ),
        ),
        h('nav', { className: 'dsh-comfyui-nav', 'aria-label': t('title'), onKeyDown: event => {
          const buttons = Array.from(event.currentTarget.querySelectorAll('button'))
          const i = buttons.indexOf(event.target)
          const target = { ArrowLeft: (i + buttons.length - 1) % buttons.length, ArrowRight: (i + 1) % buttons.length,
            Home: 0, End: buttons.length - 1 }[event.key]
          if (target === undefined || event.altKey || event.ctrlKey || event.metaKey) return
          event.preventDefault()
          buttons[target].focus()
        } },
          ...Object.entries(pages).map(([id, key]) => h('button', {
            key: id, type: 'button', 'data-tool': id, ref: id === 'canvas' ? canvasButton : undefined,
            'aria-current': page === id ? 'page' : undefined, title: id === 'civitai' ? t('findOnline') : id === 'canvas' ? `${t(key)} · Esc` : t(key),
            onClick: () => onPage(id),
          }, icon(/** @type {keyof typeof pages} */ (id), 16), h('span', null, t(key)),
          id === 'server' && settingsDirty && h('span', { className: 'dsh-comfyui-dirty', title: t('serverDirty'), 'aria-label': t('serverDirty') }))),
        ),
        h('div', { className: 'dsh-comfyui-bar-controls' },
          h('div', { className: 'dsh-comfyui-status', title: plan.chipTitle },
            h('button', { type: 'button', className: 'dsh-comfyui-state-chip', 'data-tone': plan.tone,
              title: `${plan.chipTitle} · ${t('settings')}`, onClick: () => onPage('server') },
              h('span', { className: 'dsh-comfyui-dot', 'data-status': plan.tone, 'aria-hidden': 'true' }),
              h('span', { className: 'dsh-comfyui-state' }, plan.label),
            ),
            failed ? h('button', {
              className: 'dsh-comfyui-run', type: 'button', 'data-tone': 'error',
              title: `${failureLabel} · ${t('outputs')}`, 'aria-label': `${failureLabel} · ${t('outputs')}`,
              onClick: () => onPage('latest-run', run.promptId),
            }, failureLabel) : runText === '' ? null : h('span', {
              className: 'dsh-comfyui-run',
              'data-tone': run?.status === 'error' || run?.cancel === 'failed' ? 'error' : undefined,
              title: filesTitle === '' ? runText : filesTitle,
            }, runText),
            previewUrl ? h('button', {
              type: 'button', className: 'dsh-comfyui-preview-link', 'aria-label': t('outputs'),
              title: previewTitle || t('outputs'), onClick: () => onPage('latest-run'),
            }, h('img', { className: 'dsh-comfyui-preview', src: previewUrl, alt: '', title: previewTitle })) : null,
          ),
          canCancel ? h('button', {
            className: 'dsh-comfyui-button', 'data-action': 'cancel', type: 'button',
            disabled: run.cancel === 'busy', onClick: onCancel,
          }, cancelLabel(run, t)) : null,
        ),
        h('button', {
          type: 'button',
          className: 'dsh-comfyui-button dsh-comfyui-assistant-toggle',
          'data-active': assistantOpen ? 'true' : 'false',
          'aria-controls': DOCK_ID,
          'aria-expanded': assistantOpen,
          'data-approval': approvalPending && !assistantOpen ? 'pending' : undefined,
          'aria-label': assistantLabel,
          title: assistantLabel,
          onClick: onToggleAssistant,
        }, icon('assistant', 18)),
        // The browser check reads these attributes without parsing localized text.
        h('span', {
          className: 'dsh-comfyui-stats dsh-comfyui-visually-hidden',
          'aria-hidden': 'true',
          title: statTitle,
          'data-workflow-name': name,
          'data-nodes': String(stats.nodes),
          'data-links': String(stats.links),
          'data-revision': String(stats.revision),
          'data-tabs': String(stats.tabs ?? 0),
          'data-synced': String(syncAt),
        }),
      )
    }

    /** One request at a time per mounted browser. A newer query supersedes the previous response. */
    function useLibraryTask(t) {
      const pending = useRef(null)
      const [busy, setBusy] = useState('')
      const [error, setErrorState] = useState('')
      const [errorCode, setErrorCode] = useState('')
      const setError = value => {
        setErrorState(value)
        setErrorCode('')
      }
      useLayoutEffect(() => () => pending.current?.abort(), [])
      const run = async (operation, label = 'waitingLibrary') => {
        pending.current?.abort()
        const controller = new AbortController()
        pending.current = controller
        setBusy(label)
        setErrorState('')
        setErrorCode('')
        try { await operation(controller.signal) } catch (failure) {
          if (controller.signal.aborted) return
          const code = typeof failure?.code === 'string' ? failure.code : ''
          setErrorCode(code)
          const message = failure instanceof Error ? failure.message : String(failure)
          const key = code === 'civitai_access' || /CIVITAI_API_KEY/.test(message) ? 'loginDownload'
            : /Workflow already exists/.test(message) ? 'duplicateWorkflow'
              : /^(Invalid workflow filename|name (must|is required))/.test(message) ? 'invalidName'
                : /12 MB|20 MB/.test(message) ? 'fileLimit'
                  : /workflow JSON|end of central directory/i.test(message) ? 'invalidGraph'
                    : /fetch failed|Failed to fetch|timed out|^(?:ComfyUI )?HTTP 50[234]$/i.test(message) ? 'offlineLibrary' : null
          setErrorState(key ? t(key) : message)
        } finally {
          if (!controller.signal.aborted) setBusy('')
        }
      }
      const feedback = error ? h('div', { className: 'dsh-comfyui-sheet-message', role: 'alert' }, error)
        : busy ? h('div', { className: 'dsh-comfyui-sheet-hint', role: 'status' }, t(busy)) : null
      return { run, busy: !!busy, feedback, error, errorCode, setError }
    }

    function SearchField({ value, onChange, placeholder, t }) {
      const field = useRef(null)
      const clear = () => { onChange(''); field.current?.focus() }
      return h('div', { className: 'dsh-comfyui-filter' }, icon('search', 16),
        h('input', { type: 'search', ref: field, value, placeholder, 'aria-label': placeholder,
          onChange: event => onChange(event.target.value),
          onKeyDown: event => {
            if (event.key !== 'Escape' || !value || isComposingKey(event.nativeEvent)) return
            event.preventDefault(); event.stopPropagation(); clear()
          } }),
        value && h('button', { type: 'button', title: t('clearFilter'), 'aria-label': t('clearFilter'), onClick: clear }, icon('clear', 15)))
    }

    /**
     * @param {string} label
     * @param {() => void | Promise<void>} onClick
     * @param {boolean} [disabled]
     * @param {boolean} [primary]
     * @param {boolean} [loading] In-flight spinner. Defaults to `disabled`; pass false when disabled is not a request.
     */
    function libraryButton(label, onClick, disabled = false, primary = false, loading = undefined) {
      const busy = loading === undefined ? !!disabled : !!loading
      return h('button', {
        type: 'button', className: 'dsh-comfyui-button', disabled, 'data-primary': primary ? 'true' : undefined,
        'aria-busy': busy ? 'true' : undefined, onClick,
      }, label)
    }

    /**
     * One compact row for a page that could not load, so recovery actions stay
     * beside the message instead of stretching across the page.
     * @param {string} message - the failure text.
     * @param {any[]} actions - buttons, in display order.
     * @returns {any} the banner.
     */
    function libraryStateBanner(message, actions = []) {
      return h('div', { className: 'dsh-comfyui-state-banner', role: 'alert' },
        h('span', { className: 'dsh-comfyui-state-text' }, message),
        actions.length > 0 ? h('div', { className: 'dsh-comfyui-state-actions' }, ...actions) : null,
      )
    }

    /**
     * @param {{ disabled?: boolean, title?: string, onClick: () => void } | null | undefined} start - a stopped server's start control, when it can run.
     * @param {(key: string) => string} t - locale.
     * @returns {any} the button, or null.
     */
    function libraryStartButton(start, t) {
      if (start === null || start === undefined) return null
      return h('button', {
        type: 'button', className: 'dsh-comfyui-button', 'data-action': 'start',
        disabled: start.disabled === true, title: start.title, onClick: start.onClick,
      }, icon('start', 15), t('serverStart'))
    }

    function FilePicker({ label, images, onFile, busy, primary = true, inputRef = null }) {
      const localRef = useRef(null)
      const ref = inputRef ?? localRef
      return h(React.Fragment, null,
        h('input', { type: 'file', hidden: true, ref, accept: images ? '.png,.jpg,.jpeg,.webp' : '.json,.zip',
          onChange: event => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) onFile(file)
          },
        }), h('button', { type: 'button', className: 'dsh-comfyui-button', 'data-primary': primary ? 'true' : undefined,
          onClick: () => ref.current?.click(), disabled: busy, 'aria-busy': busy ? 'true' : undefined }, icon('upload'), label),
      )
    }

    /** Show the checked graph, including the selected member in multi-workflow archives. */
    function WorkflowPreview({ t, sessionId, selection, onBack, onOpen, onSaved, onDraft }) {
      const { run, busy, feedback, error, setError } = useLibraryTask(t)
      const invalid = error === t('duplicateWorkflow') || error === t('invalidName')
      const [index, setIndex] = useState(0)
      const [report, setReport] = useState(null)
      const [saved, setSaved] = useState('')
      const [name, setName] = useState('')
      const entry = selection.files[index]
      const check = () => run(async signal => {
        const result = await libraryRequest(sessionId, { action: 'preview', workflow: entry.workflow, name: entry.name }, signal)
        setReport(result)
      }, 'checkingLibrary')
      useEffect(() => {
        const base = entry.workflow && !selection.canvas ? entry.name.split('/').pop().replace(/\.json$/i, '') : entry.name
        setName(!entry.workflow || (selection.canvas && selection.named) ? `${base} (2)` : base)
        setSaved('')
        setReport(null)
        void check()
      }, [entry])
      const save = () => run(async signal => {
        const result = await libraryRequest(sessionId, { action: 'save', name, workflow: report.workflow }, signal)
        setSaved(result.name)
        onSaved(result.name)
      }, 'savingWorkflow')
      const open = (copy = false) => run(async signal => {
        const file = saved || (entry.workflow ? null : entry.name)
        if (file) {
          const current = await libraryRequest(sessionId, { action: 'preview', name: file }, signal)
          if (JSON.stringify(current.workflow) !== JSON.stringify(report.workflow)) {
            setReport(current)
            setError(t('workflowChanged'))
            return
          }
        }
        const label = copy ? `${file.split('/').pop()} (${t('copyLabel')})` : name.trim()
        await onOpen(report.workflow, file, { label, copy, signal })
      }, 'openingLibrary')
      const deps = report?.dependencies
      const types = deps && [...new Set(deps.missingNodes.map(item => item.type))]
      const nodeTypes = [...new Set((report?.workflow?.nodes ?? []).map(node => node?.type).filter(type => typeof type === 'string'))]
      const source = selection.source
      const hasFile = !!saved || !entry.workflow
      const canSave = !busy && !invalid && !!name.trim() && name.trim() !== saved
      return h(React.Fragment, null,
        h('div', { className: 'dsh-comfyui-library-row' },
          h('button', { type: 'button', autoFocus: true, 'data-back': true, className: 'dsh-comfyui-button', onClick: onBack, disabled: busy && !!report }, icon('back'), t('backList')),
          selection.files.length > 1 ? h('select', { 'aria-label': t('chooseEntry'), value: index,
            onChange: e => { setReport(null); setIndex(Number(e.target.value)) }, disabled: busy },
          selection.files.map((item, i) => h('option', { key: i, value: i }, item.name))) : null,
        ),
        pageHeading(entry.name, t('checkTitle'), source && h('a', { className: 'dsh-comfyui-flow-source', href: source.url, target: '_blank', rel: 'noopener noreferrer' }, t('sourcePage'), icon('external', 14))),
        source?.description && h('details', { className: 'dsh-comfyui-author-notes' },
          h('summary', null, t('authorNotes')), h('p', { dir: 'auto' }, source.description)),
        feedback,
        !report ? (busy ? null : libraryButton(t('retry'), check)) : h(React.Fragment, null,
          h('div', { className: 'dsh-comfyui-server-card dsh-comfyui-flow-review-card' },
            source && h('div', { className: 'dsh-comfyui-sheet-hint' }, [source.name, source.author, source.base, source.format].filter(Boolean).join(' · ')),
            h('div', { className: 'dsh-comfyui-library-result', 'data-status': deps.status },
              h('strong', null, t(deps.status === 'clear' ? 'checkClear' : deps.status === 'missing' ? 'checkMissing' : 'checkUnknown')),
              h('p', null, graphCounts(t, report)),
              deps.status === 'clear' ? null : libraryButton(t('askLibrary'), () => onDraft(dependencyDraft(t, entry, deps))),
              types.length ? h('p', null, t('missingTypes'), ' · ', types.join(', ')) : null,
              ...[...deps.missingModels, ...(deps.missingInputs ?? [])].map(item => h('div', { key: `${item.nodeId}-${item.input}` },
                t(item.input === 'image' ? 'missingImages' : 'missingFiles'), ` · #${item.nodeId} ${item.value}`,
                item.candidates.length ? h('details', { open: deps.missingModels.length + (deps.missingInputs?.length ?? 0) === 1 }, h('summary', null, t('installedOptions')), item.candidates.join(', ')) : null)),
              deps.unverified.length ? h('details', null, h('summary', null, `${t('unchecked')} (${deps.unverified.length})`),
                deps.unverified.map((item, i) => h('p', { key: i }, [item.type, item.input, item.reason].filter(Boolean).join(' · ')))) : null,
            ),
            nodeTypes.length > 0 && h('details', { className: 'dsh-comfyui-card-fold' }, h('summary', null, `${t('flowNodeTypes')} (${nodeTypes.length})`),
              h('div', { className: 'dsh-comfyui-flow-types' }, nodeTypes.map(type => h('span', { key: type }, type)))),
            h('p', { className: 'dsh-comfyui-sheet-hint' }, t(selection.canvas || !entry.workflow ? 'canvasHint' : 'reviewHint')),
          ),
          h('div', { className: 'dsh-comfyui-server-card dsh-comfyui-flow-actions-card' },
            saved ? h('strong', { className: 'dsh-comfyui-sheet-saved', role: 'status' }, t('savedWorkflow'), ` · workflows/${saved}.json`) : null,
            h(entry.workflow ? React.Fragment : 'details', null,
              !entry.workflow && h('summary', null, t('saveWorkflow')),
              h('form', { className: 'dsh-comfyui-library-row', onSubmit: event => { event.preventDefault(); if (canSave) void save() } },
                h('label', { className: 'dsh-comfyui-sheet-hint', htmlFor: 'dsh-comfyui-filename' }, t('fileName')),
                h('input', { id: 'dsh-comfyui-filename', placeholder: t('fileName'), value: name, disabled: busy,
                  'aria-invalid': invalid, 'aria-describedby': 'dsh-comfyui-flow-save-hint', onChange: event => { setName(event.target.value); if (invalid) setError('') } }),
                h('button', { type: 'submit', className: 'dsh-comfyui-button', 'data-primary': !hasFile, disabled: !canSave }, icon('save'), t('saveWorkflow')),
              ),
              h('span', { id: 'dsh-comfyui-flow-save-hint', className: 'dsh-comfyui-sheet-hint' }, t('flowSaveHint')),
            ),
            !selection.canvas && h('div', { className: 'dsh-comfyui-library-row' },
              hasFile && h('span', { className: 'dsh-comfyui-sheet-hint' }, t('flowCopyHint')),
              hasFile && libraryButton(t('openCopy'), () => open(true), busy),
              libraryButton(t(hasFile ? 'openWorkflow' : 'flowDraft'), () => open(), busy, hasFile),
            ),
          ),
        ),
      )
    }

    function WorkflowBrowser({ t, sessionId, online, start, serverReady, onOpen, onSaved, readCanvas, canvasName, onDraft, discovery, heading }) {
      const { run, busy, feedback, error, errorCode, setError } = useLibraryTask(t)
      const [blockedItem, setBlockedItem] = useState(null)
      const fileInputRef = useRef(null)
      const [importing, setImporting] = useState(false)
      const invalid = error === t('duplicateWorkflow') || error === t('invalidName')
      // Retain public search results when comparing a workflow with installed models.
      const previous = online ? discovery.current : null
      const [query, setQuery] = useState(previous?.query ?? '')
      const [sort, setSort] = useState(previous?.sort ?? (online ? 'Most Downloaded' : 'name'))
      const [period, setPeriod] = useState(previous?.period ?? 'Week')
      const [filter, setFilter] = useState(previous?.filter ?? '')
      const [result, setResult] = useState(previous?.result ?? null)
      const [selection, setSelection] = useState(null)
      const [notes, setNotes] = useState(null)
      const [saveTarget, setSaveTarget] = useState(null)
      const [savedName, setSavedName] = useState('')
      const list = useRef(null)
      const scroll = useRef(previous?.scroll ?? 0)
      useLayoutEffect(() => () => {
        if (online) discovery.current = { query, sort, period, filter, result, scroll: selection ? scroll.current : list.current?.scrollTop }
      }, [online, query, sort, period, filter, result, selection])
      const trigger = useRef(null)
      const saveButton = useRef(null)
      const restoreSaveFocus = useRef(false)
      useLayoutEffect(() => {
        if (busy || saveTarget || !restoreSaveFocus.current) return
        restoreSaveFocus.current = false
        const target = trigger.current?.isConnected ? trigger.current : saveButton.current
        target?.focus({ preventScroll: true })
      }, [busy, saveTarget])
      const request = (args, signal, file = undefined) => libraryRequest(sessionId, args, signal, file)
      const startSave = () => {
        trigger.current = document.activeElement
        setError('')
        setSavedName('')
        setSaveTarget({ name: canvasName ? `${canvasName} (2)` : '' })
      }
      const endSave = () => {
        setError('')
        setSaveTarget(null)
        restoreSaveFocus.current = true
      }
      const afterSave = name => {
        onSaved()
        if (online) return
        setQuery('')
        setFilter('')
        setSavedName(name)
        void search()
      }
      const saveFile = event => {
        event.preventDefault()
        if (busy || invalid || !saveTarget.name.trim()) return
        void run(async signal => {
          const { name } = saveTarget
          const workflow = readCanvas()
          const file = await request({ action: 'save', name, workflow }, signal)
          endSave()
          afterSave(file.name)
        }, 'savingWorkflow')
      }
      const search = (next = false, { order = sort, input = query, range = period } = {}) => run(async signal => {
        setBlockedItem(null)
        // A cursor belongs to one successful search. A failed replacement
        // leaves the new filters in place with a retry, never stale cards.
        if (online && !next) setResult(null)
        const term = next ? result.query : input.trim()
        const data = await request(online ? { action: 'search', query: term, sort: order, period: range, cursor: next ? result.nextCursor : '' } : { action: 'local' }, signal)
        const combined = next ? [...result.items, ...data.items] : data.items
        const items = online ? [...new Map(combined.map(item => [item.versionId, item])).values()] : combined
        setResult({ ...data, query: term, items })
        if (!next && list.current) list.current.scrollTop = 0
      })
      // Disable the preview actions before the first paint while the list loads.
      useLayoutEffect(() => { if (!result) void search() }, [])
      const choose = (loadFiles, canvas = false, source = null) => {
        trigger.current = document.activeElement
        setSavedName('')
        setBlockedItem(null)
        return run(async signal => {
          try {
            const files = await loadFiles(signal)
            signal.throwIfAborted()
            scroll.current = list.current?.scrollTop ?? 0
            setSelection({ files, canvas, named: !!canvasName, source })
          } catch (failure) {
            if (!signal.aborted && source && failure?.code === 'civitai_access') {
              setBlockedItem(source)
            }
            throw failure
          }
        })
      }
      useLayoutEffect(() => {
        if (selection || !list.current) return
        list.current.scrollTop = scroll.current
        trigger.current?.focus?.({ preventScroll: true })
      }, [selection])
      const items = result?.items ?? []
      const term = query.trim().toLowerCase()
      const folderOf = item => item.name.slice(0, item.name.lastIndexOf('/') + 1)
      const titleOf = item => item.name.slice(folderOf(item).length)
      const supported = item => !!item.format && item.sizeKB * 1024 <= 12_000_000
      const { compare } = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
      const folders = online ? [] : [...new Set(items.map(item => `workflows/${folderOf(item)}`))].sort(compare)
      const rows = online
        ? items.filter(item => !filter || (filter === 'preview' ? supported(item) : item.format === filter))
        : items.filter(item => (!filter || `workflows/${folderOf(item)}` === filter) && item.name.toLowerCase().includes(term))
          .sort((a, b) => sort === 'folder' ? compare(a.name, b.name)
            : compare(titleOf(a), titleOf(b)) * (sort === 'desc' ? -1 : 1) || compare(a.name, b.name))
      useLayoutEffect(() => {
        if (selection || busy || !savedName) return
        list.current?.querySelector('[data-recent]')?.scrollIntoView({ block: 'nearest' })
      }, [selection, busy, savedName, result])
      const top = () => { if (list.current) list.current.scrollTop = 0 }
      const updateQuery = value => {
        setQuery(value.slice(0, 120))
        if (!online) top()
        else if (!value && (result?.query || !result)) void search(false, { input: '' })
      }
      const reset = () => {
        setFilter('')
        if (!online || !items.length) updateQuery('')
        top()
      }
      const onlineError = online && error && (
        /Civitai HTTP 40[13]/.test(error) || (!result && error === t('loginDownload')) ? t('flowAccess')
          : /Civitai HTTP 429/.test(error) ? t('flowSlow')
            : error === t('offlineLibrary') || /Civitai HTTP 5|Invalid Civitai (response|results)/.test(error) ? t('flowOffline') : '')
      const loadError = !result && error ? (onlineError || error) : ''
      const loadBanner = loadError || (!online && result?.warning ? t('localWarning') : '')
      const wasReady = useRef(serverReady)
      useEffect(() => {
        const was = wasReady.current
        wasReady.current = serverReady
        // Starting ComfyUI from the banner should reveal the list, not leave
        // the error until the user presses Retry a second time.
        if (!online && serverReady && !was && loadBanner && !busy) void search()
      }, [serverReady])
      const pick = file => {
        if (file.size > 12_000_000) return setError(t('fileLimit'))
        setImporting(true)
        void choose(async signal => (await request({ action: 'file' }, signal, file)).files)
          .then(() => setImporting(false))
      }
      return h(React.Fragment, null,
        h('input', { type: 'file', hidden: true, ref: fileInputRef, accept: '.json,.zip',
          onChange: event => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) pick(file)
          },
        }),
        h('div', { className: 'dsh-comfyui-contents', style: { display: selection ? 'none' : 'contents' } },
          heading,
          saveTarget ? h('form', { key: 'save', className: 'dsh-comfyui-library-row dsh-comfyui-callout', onSubmit: saveFile },
            h('label', { htmlFor: 'dsh-comfyui-save-name' }, t('saveCanvas')),
            h('input', { id: 'dsh-comfyui-save-name', autoFocus: true, value: saveTarget.name, placeholder: t('fileName'), disabled: busy,
              'aria-invalid': invalid, 'aria-describedby': invalid ? 'dsh-comfyui-save-error' : undefined,
              onFocus: e => e.target.select(), onChange: e => { setError(''); setSaveTarget({ ...saveTarget, name: e.target.value }) } }),
            h('button', { type: 'button', className: 'dsh-comfyui-button', 'data-back': true, onClick: endSave, disabled: busy }, t('confirmCancel')),
            h('button', { type: 'submit', className: 'dsh-comfyui-button', 'data-primary': true, disabled: busy || invalid || !saveTarget.name.trim() }, icon('save'), t('saveWorkflow')),
            !invalid && h('span', { className: 'dsh-comfyui-sheet-hint dsh-comfyui-flow-note' }, t('flowSaveHint')),
            invalid && h('div', { className: 'dsh-comfyui-sheet-message', id: 'dsh-comfyui-save-error', role: 'alert' }, error),
          ) : h('form', { key: 'search', className: 'dsh-comfyui-flow-tools', onSubmit: e => { e.preventDefault(); if (online) void search() } },
            h('div', { className: 'dsh-comfyui-library-row' },
              h(SearchField, { value: query, onChange: updateQuery, placeholder: t(online ? 'findOnline' : 'findLocal'), t }),
              online ? h('button', { className: 'dsh-comfyui-button', type: 'submit', 'data-primary': true }, icon('search'), t('search'))
                : h('button', { className: 'dsh-comfyui-button', type: 'button', 'data-check-canvas': true, disabled: busy, 'aria-busy': busy ? 'true' : undefined,
                  onClick: () => choose(() => [{ name: canvasName || t('title'), workflow: readCanvas() }], true),
                }, icon('canvas'), t('checkCanvas')),
              !online && h('button', { type: 'button', className: 'dsh-comfyui-button',
                disabled: importing, 'aria-busy': importing ? 'true' : undefined,
                onClick: () => fileInputRef.current?.click() }, icon('upload'), t('selectFile')),
              !online && h('button', { type: 'button', className: 'dsh-comfyui-button', 'data-primary': 'true', 'data-save-canvas': true,
                ref: saveButton, disabled: busy, 'aria-busy': busy ? 'true' : undefined, onClick: startSave }, icon('save'), t('saveCanvas')),
            ),
            h('div', { className: 'dsh-comfyui-library-row dsh-comfyui-flow-sort' },
              h('span', { role: 'status', className: 'dsh-comfyui-sheet-hint' }, result && !result.warning && [
                online && result.query ? t('flowResults').replace('{{query}}', () => result.query) : '',
                `${t(online ? 'flowLoaded' : 'local')} ${rows.length === items.length ? items.length : `${rows.length} / ${items.length}`}`,
              ].filter(Boolean).join(' · ')),
              online && h('select', { 'aria-label': t('flowPeriod'), 'data-period': '', value: period, onChange: e => {
                setPeriod(e.target.value)
                void search(false, { range: e.target.value })
              } }, [['Day', 'flowDay'], ['Week', 'flowWeek'], ['Month', 'flowMonth'], ['Year', 'flowYear'], ['AllTime', 'flowAllTime']]
                .map(([value, key]) => h('option', { key: value, value }, t(key)))),
              h('select', { 'aria-label': t('sortBy'), value: sort, onChange: e => {
                setSort(e.target.value)
                if (online) void search(false, { order: e.target.value })
                else top()
              } }, (online ? [['Most Downloaded', 'byDownloads'], ['Highest Rated', 'byRating'], ['Newest', 'byDate']]
                : [['name', 'flowNameAsc'], ['desc', 'flowNameDesc'], ['folder', 'flowPath']]).map(([value, label]) => h('option', { key: value, value }, t(label)))),
              (online || folders.length > 1 || filter) && h('select', { 'aria-label': t(online ? 'flowFilter' : 'flowFolders'), value: filter,
                onChange: e => { setFilter(e.target.value); top() } },
                h('option', { value: '' }, t(online ? 'flowAll' : 'flowFolders')),
                online && h('option', { value: 'preview' }, t('flowReady')),
                (online ? ['JSON', 'ZIP'] : folders).map(value => h('option', { key: value, value }, value))),
              !online && h('button', { type: 'button', className: 'dsh-comfyui-button', 'aria-label': t('flowRefresh'), title: t('flowRefresh'), disabled: busy,
                'aria-busy': busy ? 'true' : undefined,
                onClick: () => { setFilter(''); setSavedName(''); void search() } },
                h('svg', { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
                  h('path', { d: 'M20 5v6h-6M20 11a8 8 0 1 0-1.3 5.5' }))),
            ),
          ),
          saveTarget && invalid ? null
            : online && blockedItem && errorCode === 'civitai_access' && !busy ? h('div', { className: 'dsh-comfyui-civitai-access', role: 'alert' },
              h('p', { className: 'dsh-comfyui-civitai-access-title' }, t('civitaiLoginTitle'), ' · ', h('bdi', null, blockedItem.name)),
              h('div', { className: 'dsh-comfyui-civitai-access-actions' },
                h('a', { className: 'dsh-comfyui-button', 'data-primary': 'true', href: blockedItem.url, target: '_blank', rel: 'noopener noreferrer' }, t('openSourcePage'), icon('external', 14)),
                h('button', { type: 'button', className: 'dsh-comfyui-button', disabled: importing, 'aria-busy': importing ? 'true' : undefined,
                  onClick: () => fileInputRef.current?.click() }, icon('upload'), t('importLocalFile')),
              ),
              h('details', null,
                h('summary', null, t('civitaiKeySummary')),
                h('p', null, t('civitaiKeyHelp')),
              ),
            )
            : loadBanner && !busy ? libraryStateBanner(loadBanner, [
              libraryButton(t('retry'), () => search()),
              !online ? libraryStartButton(start, t) : null,
            ].filter(Boolean))
              : feedback,
          savedName && h('span', { className: 'dsh-comfyui-sheet-saved', role: 'status' }, `${t('savedWorkflow')} · workflows/${savedName}.json`),
          h('div', { ref: list, className: 'dsh-comfyui-library-list dsh-comfyui-flow-list', 'aria-busy': busy, 'data-kind': online ? 'search' : 'local', inert: saveTarget ? 'inert' : undefined },
            result && !result.warning && !rows.length && !busy ? h('div', { className: 'dsh-comfyui-flow-empty' },
              icon(items.length || online ? 'search' : 'library', 28),
              h('span', null, t(online ? items.length ? 'flowNoneLoaded' : 'flowNoResults' : items.length ? 'noMatches' : 'emptyLocal')),
              (filter || term || (online && result.query)) && libraryButton(t('flowReset'), reset),
            ) : null,
            ...rows.map((item, index) => {
              if (!online) return h('article', { key: item.name, className: 'dsh-comfyui-library-item', 'data-recent': savedName === item.name ? '' : undefined },
                h('span', { className: 'dsh-comfyui-art', 'aria-hidden': true }, icon('canvas', 20)),
                h('div', null, h('strong', { title: item.name }, titleOf(item)),
                  h('span', { className: 'dsh-comfyui-sheet-hint', title: `workflows/${item.name}.json` }, `workflows/${folderOf(item)}`)),
                h('button', { type: 'button', className: 'dsh-comfyui-button', 'aria-label': `${t('checkFlow')} ${item.name}`, disabled: busy,
                  'aria-busy': busy ? 'true' : undefined,
                  onClick: () => choose(() => [item]) }, t('checkFlow'), icon('right', 14)),
              )
              const info = [item.author, item.base]
              return h('article', { key: item.versionId ?? index, className: 'dsh-comfyui-library-item' },
                h('span', { className: 'dsh-comfyui-art', 'aria-hidden': true }, icon('canvas', 36),
                  item.thumbnail ? h('img', { src: item.thumbnail, alt: '', loading: 'lazy', referrerPolicy: 'no-referrer', crossOrigin: 'anonymous', onError: e => { e.target.hidden = true } }) : null),
                h('div', null, h('strong', { title: item.name }, item.name),
                  h('span', { className: 'dsh-comfyui-sheet-hint dsh-comfyui-flow-meta', title: info.filter(Boolean).join(' · ') }, info.filter(Boolean).join(' · ')),
                  item.description && h('button', {
                    type: 'button', className: 'dsh-comfyui-flow-notes', title: t('authorNotes'),
                    'aria-haspopup': 'dialog', onClick: () => setNotes(item),
                  }, h('span', { dir: 'auto' }, item.description), icon('right', 14)),
                  h('span', { className: 'dsh-comfyui-sheet-hint' }, `${item.downloads.toLocaleString()} ${t('downloads')}`),
                  h('div', { className: 'dsh-comfyui-library-row' },
                    supported(item) ? h('button', { type: 'button', className: 'dsh-comfyui-button', 'aria-label': `${t('checkFlow')} ${item.name}`, disabled: busy,
                      'aria-busy': busy ? 'true' : undefined,
                      onClick: () => choose(async signal => (await request({ action: 'download', versionId: item.versionId }, signal)).files.map(file => ({ ...file, versionId: item.versionId })), false, item) }, t('checkFlow'))
                      : h('span', { className: 'dsh-comfyui-sheet-hint' }, t(item.format ? 'tooLarge' : 'sourceOnly')),
                    h('a', { href: item.url, target: '_blank', rel: 'noopener noreferrer' }, t('sourcePage'), icon('external', 14)),
                  ),
                ),
              )
            }),
            result?.nextCursor ? libraryButton(t('moreResults'), () => search(true), busy || query.trim() !== result.query, false, !!busy) : null,
          ),
        ),
        selection ? h(WorkflowPreview, { t, sessionId, selection, onBack: () => setSelection(null), onOpen, onDraft,
          onSaved: afterSave,
        }) : null,
        notes !== null && selection === null ? h(AuthorNotesDialog, {
          item: notes, onClose: () => setNotes(null), t,
        }) : null,
      )
    }

    /**
     * The full author description in a modal, so opening it does not stretch
     * one card and the rest of its Discover row.
     * @param {{ item: { name: string, description: string }, onClose: () => void, t: (key: string) => string }} props - the result and close action.
     * @returns {any} the dialog.
     */
    function AuthorNotesDialog({ item, onClose, t }) {
      const ref = useRef(null)
      useLayoutEffect(() => {
        const dialog = ref.current
        const trigger = document.activeElement
        dialog.showModal()
        dialog.querySelector('[data-notes-close]')?.focus({ preventScroll: true })
        return () => {
          dialog.close()
          if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true })
        }
      }, [])
      return h('dialog', {
        ref, className: 'dsh-comfyui-notes-dialog', 'aria-label': `${t('authorNotes')} · ${item.name}`,
        onCancel: event => { event.preventDefault(); onClose() },
        onKeyDown: event => { if (event.key === 'Escape') event.stopPropagation() },
        onClick: event => { if (event.target === event.currentTarget) onClose() },
      },
        h('header', null,
          h('div', { className: 'dsh-comfyui-notes-heading' },
            h('span', null, t('authorNotes')),
            h('strong', { title: item.name }, item.name)),
          h('button', {
            type: 'button', className: 'dsh-comfyui-button dsh-comfyui-notes-close',
            'data-notes-close': '', 'aria-label': t('close'), title: t('close'), onClick: onClose,
          }, icon('clear', 16)),
        ),
        h('div', { className: 'dsh-comfyui-notes-body', dir: 'auto', tabIndex: 0 }, item.description),
      )
    }

    /** @param {{src: string, name: string, onClose: () => void, t: (key: string) => string, run?: any, onReview?: () => void}} props */
    function MediaPreview({ src, name, onClose, t, run, onReview }) {
      const ref = useRef(null)
      const [size, setSize] = useState('')
      const [failed, setFailed] = useState(false)
      const [actual, setActual] = useState(false)
      useLayoutEffect(() => {
        const dialog = ref.current
        const trigger = document.activeElement
        dialog.showModal()
        dialog.querySelector('[data-media-close]')?.focus({ preventScroll: true })
        return () => {
          dialog.close()
          if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true })
        }
      }, [])
      return h('dialog', {
        ref, className: 'dsh-comfyui-media-dialog', 'aria-label': `${t('mediaPreview')} · ${name}`,
        onCancel: event => { event.preventDefault(); onClose() },
        onKeyDown: event => { if (event.key === 'Escape') event.stopPropagation() },
        onClick: event => { if (event.target === event.currentTarget) onClose() },
      }, h('header', null,
        h('strong', { title: name }, name), size && h('span', null, size),
        size && libraryButton(t(actual ? 'mediaFit' : 'mediaActual'), () => setActual(!actual)),
        h('button', { type: 'button', className: 'dsh-comfyui-button', 'data-media-close': '', 'aria-label': t('mediaClose'), title: t('mediaClose'), onClick: onClose }, icon('clear'))),
      failed ? h('p', { role: 'alert' }, t('mediaFailed')) : h('div', { className: 'dsh-comfyui-media-stage', 'data-actual': actual, tabIndex: actual ? 0 : -1 },
        h('img', {
          src, alt: name, onError: () => setFailed(true),
          onLoad: event => setSize(`${event.currentTarget.naturalWidth} × ${event.currentTarget.naturalHeight}`),
        })),
      run ? h('footer', null,
        onReview && !failed ? libraryButton(t('runReview'), onReview) : null,
        h('span', null, `${t('mediaSource')} · ${run.promptId}`),
        run.startedAt != null && h('span', null, new Date(run.startedAt).toLocaleString()),
        Object.entries(run.seeds ?? {}).map(([id, seed]) => seed?.field && !seed.overridden && h('code', { key: id }, `${id}.${seed.field} = ${seed.value}`)),
        run.overrides?.map(item => h('code', { key: `${item.nodeId}.${item.field}` }, `${item.nodeId}.${item.field} = ${JSON.stringify(item.to)}`)),
      ) : null)
    }

    /** One lazy thumbnail per asset. Only explicit preview loads the original. */
    function mediaTile({ name, url, t, onPreview, kind = 'image', output = false }) {
      const image = kind === 'image'
      const label = `${t('mediaPreview')} · ${name}`
      const thumbnail = image ? h('img', { src: `${url}&preview=webp`, alt: '', loading: 'lazy', decoding: 'async',
        // Dimensions describe the decoded preview. Read the original only when opened.
        onLoad: event => {
          const img = event.currentTarget
          const tile = img.closest('.dsh-comfyui-media-tile')
          if (tile) tile.dataset.size = `${img.naturalWidth} × ${img.naturalHeight}`
        },
        onError: event => { event.currentTarget.hidden = true } }) : null
      const fallback = h('span', { className: 'dsh-comfyui-media-fallback' },
        icon(image ? 'inputs' : kind === 'video' ? 'start' : 'library', 24),
        image ? t('mediaFailed') : `${t(kind === 'video' ? 'mediaVideo' : 'mediaFile')} · ${name.split('.').pop().toUpperCase()}`)
      const preview = { type: 'button', onClick: () => onPreview({ src: url, name }), 'aria-label': label, title: label, 'aria-haspopup': 'dialog' }
      return h('div', { key: url, className: 'dsh-comfyui-media-tile' },
        output ? h('a', { className: 'dsh-comfyui-media-link', href: url, download: name,
          'aria-label': t('runDownload').replace('{{filename}}', () => name) },
        thumbnail, fallback, h('span', { className: 'dsh-comfyui-run-file' },
          h('span', { title: name }, name), h('span', null, t('download'))))
          : h('button', { ...preview, className: 'dsh-comfyui-media-link' }, thumbnail, fallback, h('strong', { title: name }, name)),
        output && image && onPreview ? h('button', { ...preview, className: 'dsh-comfyui-media-zoom' }, icon('search')) : null)
    }

    /** @param {{ t: (key: string) => string, busy: boolean, name: string, scope: 'input' | 'output', onDelete: (name: string) => void }} props */
    function MediaDeleteButton({ t, busy, name, scope, onDelete }) {
      if (!deletableMediaName(name, scope)) return null
      return h('button', {
        type: 'button', className: 'dsh-comfyui-button dsh-comfyui-icon-button dsh-comfyui-media-delete',
        title: t('deleteFile'), 'aria-label': `${t('deleteFile')}: ${name}`,
        'data-delete-file': scope, disabled: busy,
        onClick: () => { if (!busy && window.confirm(deleteConfirmMessage(t, name))) void onDelete(name) },
      }, icon('trash', 15))
    }

    function ResourceBrowser({ t, sessionId, images, start, serverReady, addImage, onDraft, canDelete = false }) {
      const { run, busy, feedback, error, setError } = useLibraryTask(t)
      const [query, setQuery] = useState('')
      const [folder, setFolder] = useState(undefined)
      const [categories, setCategories] = useState(null)
      const [data, setData] = useState(null)
      const [notice, setNotice] = useState('')
      const [copied, setCopied] = useState('')
      const [uploads, setUploads] = useState([])
      const [preview, setPreview] = useState(null)
      const [uploading, setUploading] = useState('')
      const uploaded = uploads[0]
      const results = useRef(null)
      // A clear requested while a request is in flight waits for it instead of
      // aborting it; the effect below reloads the unfiltered page afterwards.
      const pendingClear = useRef(false)
      useLayoutEffect(() => {
        if (results.current) results.current.scrollTop = 0
      }, [uploads, data?.query])
      const search = (target = folder, next = false, term = next ? data.query : query, keepNotice = false) => {
        if (!next) pendingClear.current = false
        return run(async signal => {
          if (!next) {
            if (!keepNotice) setNotice('')
            setFolder(target)
            setData(null)
          }
          const page = await libraryRequest(sessionId, { action: images ? 'inputs' : 'models', folder: target, query: term, offset: next ? data.nextOffset : 0 }, signal)
          if (!images) {
            setCategories(page.categories)
            setFolder(page.folder)
          }
          setData({ ...page, query: term, items: next ? [...new Set([...data.items, ...page.items])] : page.items })
        })
      }
      useEffect(() => { void search() }, [])
      const clear = () => { setQuery(''); void search(folder, false, '', !!uploaded) }
      useEffect(() => {
        if (!copied) return undefined
        const timer = setTimeout(() => setCopied(''), 1600)
        return () => clearTimeout(timer)
      }, [copied])
      useEffect(() => {
        if (busy || uploading || !pendingClear.current) return
        pendingClear.current = false
        if (!error && query === '' && data?.query) clear()
      }, [busy, uploading, error, query, data?.query, folder, uploaded])
      const pinned = data ? uploads.filter(name => name.toLowerCase().includes(data.query.trim().toLowerCase())) : []
      const rows = pinned.length ? [...new Set([...pinned, ...data.items])] : data?.items
      const initialError = !data && error && !busy ? error : ''
      const wasReady = useRef(serverReady)
      useEffect(() => {
        const was = wasReady.current
        wasReady.current = serverReady
        if (serverReady && !was && initialError && !busy) void search()
      }, [serverReady])
      const upload = file => {
        setNotice('')
        if (!/\.(png|jpe?g|webp)$/i.test(file.name)) return setError(t('imageFormat'))
        if (file.size > 20 * 1024 * 1024) return setError(t('fileLimit'))
        setUploading(file.name)
        void run(async signal => {
          const requested = file.name.split(/[\\/]/).pop()
          const known = new Set([...(data?.items ?? []), ...uploads])
          const { input } = await libraryRequest(sessionId, { action: 'upload' }, signal, file)
          // Pin the server's final filename independently of the paginated results.
          setUploads(previous => [input, ...previous.filter(name => name !== input)])
          const label = input !== requested ? t('uploadCopy')
            : known.has(requested) ? t('uploadKept')
              : t('uploaded')
          setNotice(`${label} · ${input !== requested ? `${requested} → ` : ''}${input}`)
          if (!data) setData({ query, items: [], nextOffset: null })
        }, 'mediaUploading').finally(() => setUploading(''))
      }
      return h(React.Fragment, null,
        h('form', { className: 'dsh-comfyui-library-row dsh-comfyui-media-tools', onSubmit: event => { event.preventDefault(); if (!busy) void search() } },
          categories ? h('select', { value: folder, 'aria-label': t('pickFolder'), title: t('pickFolder'), disabled: busy, onChange: event => { if (!busy) void search(event.target.value) } },
            categories.map(name => h('option', { key: name, value: name }, name))) : null,
          h(SearchField, { value: query, placeholder: t('filterFiles'), t, onChange: value => {
            setQuery(value.slice(0, 120))
            if (value !== '') pendingClear.current = false
            else if (shouldReloadAfterClear(value, uploading, !!data?.query, busy)) clear()
            else if (busy || uploading) pendingClear.current = true
          } }),
          h('button', { className: 'dsh-comfyui-button', type: 'submit', disabled: busy, 'aria-busy': busy ? 'true' : undefined, 'data-primary': !images ? 'true' : undefined }, icon('search'), t('search')),
          !images ? h('button', {
            className: 'dsh-comfyui-button dsh-comfyui-icon-button', type: 'button', disabled: busy,
            title: t('modelRefresh'), 'aria-label': t('modelRefresh'),
            onClick: () => { void search(folder) },
          }, icon('refresh')) : null,
          images ? h(FilePicker, { images, busy, label: t('uploadInput'), onFile: upload }) : null,
        ),
        uploading ? h('div', { className: 'dsh-comfyui-media-upload', role: 'status' },
          h('progress', { 'aria-label': t('mediaUploading') }), h('span', null, `${t('mediaUploading')} ${uploading}`))
          : initialError ? libraryStateBanner(initialError, [
            libraryButton(t('retry'), () => search()),
            libraryStartButton(start, t),
          ].filter(Boolean))
            : feedback,
        notice ? h('div', { role: 'status', className: 'dsh-comfyui-library-row' },
          h('span', { className: 'dsh-comfyui-sheet-saved' }, notice),
          data && uploaded && !pinned.includes(uploaded) ? h(React.Fragment, null,
            h('span', { className: 'dsh-comfyui-sheet-hint' }, t('hiddenInput')), libraryButton(t('showInput'), clear, busy)) : null) : null,
        data && !rows.length && !busy ? h('div', { className: 'dsh-comfyui-page-empty', role: 'status' },
          h('p', { className: 'dsh-comfyui-empty-title' },
            data.query.trim() ? t('noMatchesTitle') : images ? t('emptyInputsTitle') : t('emptyModelsTitle')),
          h('p', { className: 'dsh-comfyui-sheet-hint' },
            data.query.trim() ? t('noMatches')
              : images ? t('emptyInputs')
                : (folder ? t('emptyModelsPath').replace('{{folder}}', folder) : t('emptyModels')))) : null,
        !images && rows?.length ? h('p', { className: 'dsh-comfyui-sheet-hint dsh-comfyui-model-count' },
          `${t('mediaInstalled')} ${data.total ?? rows.length}`) : null,
        h('div', { ref: results, className: `dsh-comfyui-library-list ${images ? 'dsh-comfyui-gallery' : 'dsh-comfyui-models'}`, 'data-kind': images ? 'inputs' : 'models' },
          rows?.map(name => {
            if (images) return h('article', { className: 'dsh-comfyui-media-card', key: name, 'data-recent': notice && name === uploaded ? '' : undefined },
              mediaTile({ name, url: `${PANEL_URL}view?${new URLSearchParams({ type: 'input', filename: name })}`, t, onPreview: setPreview }),
              h('div', { className: 'dsh-comfyui-media-card-actions' },
                libraryButton(t('addImage'), () => run(() => addImage(name)), busy),
                canDelete && deletableMediaName(name, 'input') ? h(MediaDeleteButton, {
                  t, busy, name, scope: 'input',
                  onDelete: fileName => {
                    const shownUploads = uploads
                    void run(async signal => {
                      await libraryRequest(sessionId, { action: 'delete-input', name: fileName }, signal)
                      setUploads(previous => previous.filter(item => item !== fileName))
                      setData(current => inputPageAfterDelete(current, shownUploads, fileName))
                      setNotice('')
                    })
                  },
                }) : null))
            const parts = name.split(/[\\/]/)
            const filename = parts.pop()
            const path = [data.folder, ...parts].join('/')
            const isCopied = copied === name
            return h('article', { className: 'dsh-comfyui-model-row', key: name },
              icon('models', 17),
              h('div', { title: `${data.folder}/${name}` }, h('strong', null, filename), h('span', null, path)),
              h('button', {
                className: 'dsh-comfyui-button dsh-comfyui-icon-button dsh-comfyui-model-copy', type: 'button',
                title: isCopied ? t('copiedName') : `${t('copyName')} · ${name}`,
                'aria-label': `${t('copyName')} · ${filename}`,
                onClick: async () => {
                  setNotice('')
                  setError('')
                  if (await copyText(name)) setCopied(name)
                  else setError(t('copyFailed'))
                },
              }, icon(isCopied ? 'check' : 'copy')))
          }),
          data?.nextOffset != null ? libraryButton(t('moreResults'), () => search(folder, true), busy) : null,
        ),
        preview && h(MediaPreview, { ...preview, onClose: () => setPreview(null), t }),
      )
    }

    /** Shared page headings keep the search controls and status messages in the same place. */
    function pageHeading(title, subtitle = '', actions = null) {
      return h('header', { className: 'dsh-comfyui-page-head' },
        h('div', null, h('h2', null, title), subtitle ? h('p', null, subtitle) : null), actions)
    }

    function LibraryPage({ page, t, sessionId, start, serverReady, onOpen, onSaved, readCanvas, addImage, canvasName, onDraft, discovery, canDelete }) {
      const [title, hint] = {
        inputs: ['inputTitle', 'inputHint'], models: ['modelTitle', 'modelHint'],
        civitai: ['findFlows', 'discoverIntro'], library: ['myFlows', 'localFolder'],
      }[page]
      const heading = pageHeading(t(title), hint && t(hint))
      return h('section', { className: 'dsh-comfyui-page dsh-comfyui-library', 'aria-label': t(title) },
        ['inputs', 'models'].includes(page)
          ? h(React.Fragment, null, heading, h(ResourceBrowser, { t, sessionId, images: page === 'inputs', start, serverReady, addImage, onDraft, canDelete }))
          : h(WorkflowBrowser, { t, sessionId, online: page === 'civitai', start, serverReady, readCanvas, onOpen, onSaved, canvasName, onDraft, discovery, heading }),
      )
    }

    /**
     * @param {{run: any, runs?: {promptId: string, submittedAt?: number}[], t: (key: string) => string, promptId?: string, query?: string, onQuery?: (value: string) => void, canDelete?: boolean, onDelete?: (item: any) => void, onSelect?: (id: string) => void, onMore?: (offset: number) => void, onReuse?: (id: string) => void, onPreview?: (preview: {src: string, name: string, reviewDraft?: string}) => void, onDraft?: (text: string) => void, busy?: boolean, readFailed?: boolean}} props - the selected run and its siblings.
     */
    function RunSummary(props) {
      const { run, t, onSelect = () => {}, onMore = () => {} } = props
      const query = props.query ?? ''
      if (run === null) return h('div', { className: 'dsh-comfyui-run-empty' },
        h('span', { className: 'dsh-comfyui-empty-icon', 'aria-hidden': true }, icon('latest-run', 26)),
        h('p', { className: 'dsh-comfyui-empty-title', role: 'status' }, t('runEmptyTitle')),
        h('p', { className: 'dsh-comfyui-sheet-hint' }, t('runEmptyHint')))
      const status = {
        queued: 'queued', running: 'runActive', success: 'runCompleted', completed: 'runCompleted',
        error: 'runFailed', interrupted: 'runInterrupted', cancelled: 'runCancelled', lost: 'runLost', unknown: 'runChecking',
      }
      const observation = { unreachable: 'runUnreachable', missing: 'runMissing' }
      const node = run.node == null ? '' : t('runNode').replace('{{node}}', () => String(run.node))
      const progress = run.status === 'running' ? runLabel(run, t) : run.status === 'error' ? node : ''
      const notice = Object.hasOwn(observation, run.observation) ? t(observation[run.observation]) : ''
      const listed = Array.isArray(props.runs) ? props.runs : []
      const latest = listed[0]?.promptId
      const selected = (props.promptId ?? run.promptId) || latest || run.promptId
      // A pinned run can age out of the ten most recent submissions.
      const choices = listed.some(item => item.promptId === selected) ? listed : [...listed, { promptId: selected, submittedAt: run.startedAt }]
      const allItems = Array.isArray(run.items) ? run.items : []
      const hasFiles = allItems.length > 0
      const formatTime = time => time == null ? '' : new Date(time).toLocaleString(undefined, { hour12: false })
      // Two submissions in the same second share a timestamp; add a short id
      // only to the labels that would otherwise read the same.
      const historyChoices = choices.map(item => {
        const time = formatTime(item.submittedAt)
        return {
          item, time,
          label: [item.promptId === latest ? t('runNewest') : '', time || item.promptId.slice(0, 8)].filter(Boolean).join(' · '),
        }
      })
      const labelCounts = new Map()
      for (const { label } of historyChoices) labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1)
      const history = h('div', { className: 'dsh-comfyui-library-row dsh-comfyui-run-list' },
        hasFiles ? h(SearchField, {
          value: query, placeholder: t('filterPage'), t,
          onChange: value => props.onQuery?.(value),
        }) : null,
        choices.length > 1 ? h('select', {
          className: 'dsh-comfyui-input', 'aria-label': t('runHistory'), value: selected,
          onChange: event => onSelect(event.target.value === latest ? '' : event.target.value),
        }, historyChoices.map(({ item, time, label }) => {
          const shortId = item.promptId.slice(0, 8)
          return h('option', { key: item.promptId, value: item.promptId, title: item.promptId },
            labelCounts.get(label) > 1 && time ? `${label} · ${shortId}` : label)
        })) : null,
        props.promptId && latest ? libraryButton(t('runLatest'), () => onSelect('')) : null,
      )
      // Keep the chooser usable on a failed switch without labeling old images as the new run.
      if (selected !== run.promptId) return h('div', { className: 'dsh-comfyui-sheet-body' }, history,
        props.readFailed ? null : h('span', { className: 'dsh-comfyui-sheet-hint', role: 'status' }, t('runLoading')))
      const needle = query.trim().toLowerCase()
      const items = needle === '' ? allItems : allItems.filter(item => String(item.filename ?? '').toLowerCase().includes(needle))
      const complete = run.status === 'completed' || run.status === 'success'
      const label = run.status === 'unknown' && notice ? notice
        : complete && !hasFiles && (run.offset ?? 0) === 0 ? t('runNoImages')
          : t(Object.hasOwn(status, run.status) ? status[run.status] : 'runUnknown')
      const submitted = choices.find(item => item.promptId === selected)?.submittedAt ?? run.startedAt
      const details = h('details', { className: 'dsh-comfyui-media-details', key: run.promptId },
        h('summary', null, t('mediaDetails')),
        submitted == null ? null : h('span', null, formatTime(submitted)),
        h('code', { className: 'dsh-comfyui-run-id', title: 'prompt_id' }, run.promptId))
      const info = h('div', { className: hasFiles ? 'dsh-comfyui-run-info' : 'dsh-comfyui-page-empty' },
        hasFiles ? null : h('span', { className: 'dsh-comfyui-empty-icon', 'aria-hidden': true }, icon('latest-run', 26)),
        h('strong', { className: hasFiles ? 'dsh-comfyui-run-result' : 'dsh-comfyui-empty-title', role: 'status', 'data-status': run.status }, label),
        notice && notice !== label ? h('span', { className: 'dsh-comfyui-sheet-hint' }, notice) : null,
        progress ? h('span', { className: 'dsh-comfyui-sheet-hint' }, progress) : null,
        details)
      return h(React.Fragment, null,
        hasFiles || choices.length > 1 || (props.promptId && latest) ? history : null,
        info,
        run.status === 'error' && props.onDraft && run.promptId
          ? libraryStateBanner(run.error || label, [libraryButton(t('runDiagnose'), () => {
            // Fetch details by identity. Exception text can contain paths, prompts or arbitrary node output.
            const target = { promptId: run.promptId }
            props.onDraft([t('runDiagnoseDraft'), node, `comfyui_progress ${JSON.stringify(target)}`].filter(Boolean).join('\n'))
          })])
          : run.error ? h('div', { className: 'dsh-comfyui-sheet-message', role: 'alert' }, run.error) : null,
        Array.isArray(run.overrides) && run.overrides.length > 0
          ? h('span', { className: 'dsh-comfyui-sheet-hint', role: 'status' }, t('runOverrides').replace('{{fields}}', () => run.overrides.map(item => `${item.nodeId}.${item.field}`).join(', ')))
          : null,
        hasFiles ? h('div', { className: 'dsh-comfyui-run-main' },
          items.length > 0
            ? h('ul', { className: 'dsh-comfyui-run-images dsh-comfyui-gallery' },
              items.map(item => {
                const url = `${PANEL_URL}view?${new URLSearchParams({ filename: item.filename, subfolder: item.subfolder, type: 'output' })}`
                const supportedImage = item.kind === 'image' && /\.(png|jpe?g|webp)$/i.test(item.filename)
                const reusable = props.onReuse && supportedImage
                // Delete resolves a filename at the output root only, so a
                // subfolder item with that same filename must not offer it.
                const deletable = props.canDelete && !item.subfolder && deletableMediaName(item.filename, 'output')
                return h('li', { key: item.id, className: 'dsh-comfyui-media-card' },
                  mediaTile({ name: item.filename, url, kind: item.kind, t, output: true,
                    onPreview: props.onPreview && (preview => {
                      // The gallery may follow a newer run while the dialog is open.
                      const target = { promptId: run.promptId, outputIds: [item.id], mode: 'attach' }
                      const reviewDraft = supportedImage && item.id && run.promptId
                        ? `${t('runReviewDraft')}\ncomfyui_outputs ${JSON.stringify(target)}` : undefined
                      props.onPreview({ ...preview, reviewDraft })
                    }),
                  }),
                  reusable || deletable ? h('div', { className: 'dsh-comfyui-media-card-actions' },
                    reusable ? h('button', {
                      className: 'dsh-comfyui-button dsh-comfyui-reuse', type: 'button', disabled: props.busy,
                      'aria-busy': props.busy ? 'true' : undefined,
                      onClick: () => props.onReuse(item.id),
                    }, t('copyInput')) : null,
                    deletable ? h(MediaDeleteButton, {
                      t, busy: props.busy, name: item.filename, scope: 'output',
                      onDelete: () => props.onDelete?.(item),
                    }) : null) : null)
              }))
            : h('div', { className: 'dsh-comfyui-page-empty' },
              h('p', { className: 'dsh-comfyui-sheet-hint', role: 'status' }, t('noPageMatches')),
              libraryButton(t('clearFilter'), () => props.onQuery?.(''))),
        ) : null,
        run.previousOffset == null && run.nextOffset == null ? null : h('div', { className: 'dsh-comfyui-run-pages' },
          run.previousOffset != null ? libraryButton(t('runPrevious'), () => onMore(run.previousOffset)) : h('span'),
          run.nextOffset != null ? libraryButton(t('runMore'), () => onMore(run.nextOffset)) : null),
      )
    }

    /** @param {{sessionId: string, t: (key: string) => string, onCanvas: () => void, onDraft: (text: string) => void, initialPromptId: string, canDelete?: boolean}} props */
    function OutputsPage({ sessionId, t, onCanvas, onDraft, initialPromptId, canDelete = false }) {
      const { run, busy, feedback, setError } = useLibraryTask(t)
      const sheet = useRef(null)
      const [preview, setPreview] = useState(null)
      const [copy, setCopy] = useState(null)
      const [promptId, setPromptId] = useState(initialPromptId)
      const [query, setQuery] = useState('')
      const [page, setPage] = useState(null)
      const [body, setBody] = useState(undefined)
      const [readFailed, setReadFailed] = useState(false)
      const [refresh, setRefresh] = useState(0)
      const revalidate = useRef(true)
      // Reset only after navigation succeeds. Regular status polls must preserve the reader's position.
      useLayoutEffect(() => {
        if (sheet.current) sheet.current.scrollTop = 0
      }, [body?.run?.promptId, body?.run?.offset])
      useEffect(() => {
        return pollOutputs(async lifetime => {
          try {
            const params = new URLSearchParams({ sessionId })
            if (revalidate.current) {
              params.set('refresh', '1')
              revalidate.current = false
            }
            if (promptId !== '') params.set('promptId', promptId)
            if (page) {
              params.set('offset', String(page.offset))
              params.set('pageFor', page.promptId)
            }
            const signal = AbortSignal.any([lifetime, AbortSignal.timeout(5000)])
            const response = await fetch(`${STATE_URL}?${params}`, { cache: 'no-store', signal })
            if (!response.ok) throw new Error(`HTTP ${response.status}`)
            const next = await response.json()
            if (next?.ok !== true || !Array.isArray(next.runs) || (next.run !== null && !Array.isArray(next.run?.items))) {
              throw new Error('Missing run state')
            }
            if (!lifetime.aborted) {
              if (page && next.run?.promptId !== page.promptId) setPage(null)
              setBody(next)
              setReadFailed(false)
            }
            return next.run === null ? null : next.run.status ?? 'unknown'
          } catch {
            if (!lifetime.aborted) setReadFailed(true)
            return 'unknown'
          }
        })
      }, [page, promptId, sessionId, refresh])
      // A non-first page left empty by a delete falls back to the page before
      // it instead of showing an empty tail.
      useEffect(() => {
        if (!page || body?.run?.promptId !== page.promptId || (body.run.offset ?? 0) !== page.offset) return
        const turn = outputPageAfterEmpty(body.run)
        if (turn !== undefined) setPage(turn)
      }, [body, page])
      const activeCopy = copy?.promptId === body?.run?.promptId ? copy : null
      const content = h(React.Fragment, null,
        feedback,
        activeCopy?.input ? h('span', { className: 'dsh-comfyui-sheet-saved', role: 'status' }, `${t('copiedInput')} · ${activeCopy.input}`) : null,
        readFailed ? h('div', { className: 'dsh-comfyui-sheet-message', role: 'status' }, t('runReadFailed')) : null,
        body === undefined
          ? (readFailed ? null : h('div', { className: 'dsh-comfyui-sheet-hint', role: 'status' }, t('runLoading')))
          : h(RunSummary, {
            run: body.run, runs: body.runs, t, busy, promptId, readFailed, query, onQuery: setQuery, canDelete, onDraft,
            onDelete: item => {
              const target = body.run
              return run(async signal => {
                await libraryRequest(sessionId, deleteOutputArgs(target, item), signal)
                setBody(current => {
                  if (!current?.run) return current
                  const nextRun = outputRunAfterDelete(current.run, target, item.id)
                  return nextRun === current.run ? current : { ...current, run: nextRun }
                })
                // Refetch the page right away so shifted items and page
                // boundaries come from the Host's deleted-aware listing.
                revalidate.current = true
                setRefresh(value => value + 1)
              })
            },
            onPreview: item => setPreview({ ...item, run: body.run }),
            onSelect: id => { revalidate.current = true; setPromptId(id); setPage(null); setCopy(null); setError('') },
            onMore: offset => setPage(offset ? { promptId: body.run.promptId, offset } : null),
            onReuse: outputId => run(async signal => {
              setCopy({ promptId: body.run.promptId })
              const result = await libraryRequest(sessionId, { action: 'reuse', promptId: body.run.promptId, outputId }, signal)
              setCopy({ promptId: body.run.promptId, input: result.input })
            }),
          }),
      )
      return h('section', { className: 'dsh-comfyui-page dsh-comfyui-run-sheet', ref: sheet, 'aria-label': t('outputs') },
        pageHeading(t('outputTitle'), t('outputIntro'), body?.run ? libraryButton(t('runCanvas'), onCanvas, false) : null), content,
        preview && h(MediaPreview, { ...preview, onClose: () => setPreview(null), t,
          onReview: preview.reviewDraft && (() => { setPreview(null); onDraft(preview.reviewDraft) }),
        }))
    }





    /** The bar's run state before any event. */





    /** Event kinds the editor's bus dispatches that the Host records. */














    /** The command ComfyUI's own "zoom to fit" button runs. */

    /** Graph-space bounds of every node, ignoring anything without geometry. */

    /** Whether the current camera already shows every node. */


    /** Local fallback: fit the nodes' bounding box into the visible area. */

    /** Gap before a load checks whether the frontend restored another camera. */



    /** One short, human-readable line per model edit, for the panel toast. */


    /** Apply one host edit inside the iframe's LiteGraph editor. */


















    /** @param {any} app - editor at the instant New session is clicked. @returns {boolean} */

    /** 0-node graph used when the frontend does not publish `blankGraph`. */




















    function ComfyPanel({ sessionId, t, compact, assistantOpen, approvalPending, onToggleAssistant, onDraft, onRunCancelled, onSession, onContext }) {
      const iframeRef = useRef(null)
      const appRef = useRef(null)
      const lastForcedAtRef = useRef(0)
      /** Set by an iframe load: the next tick must post even if it looks unchanged. */
      const forceNextRef = useRef(false)
      const fittedRef = useRef(false)
      /** Caches workflow file existence (positive answers sticky, misses on a short TTL). */
      const workflowFileCheckerRef = useRef(createWorkflowFileChecker({ check: workflowFileExists }))
      const [status, setStatus] = useState('loading')
      const [bootSeconds, setBootSeconds] = useState(0)
      const [stats, setStats] = useState({ nodes: 0, links: 0, revision: 0, name: null, tabs: 0 })
      const [message, setMessage] = useState('')
      const [run, setRun] = useState(null)
      const runRef = useRef(null)
      runRef.current = run
      /** Pending fallback for a successful Cancel; see `cancelRun`. */
      const cancelTimerRef = useRef(null)
      /** Bumped once a second while a run with a start time is on screen. */
      const [runClock, setRunClock] = useState(0)
      const [previewUrl, setPreviewUrl] = useState('')
      const [lastSyncAt, setLastSyncAt] = useState(0)
      const [notice, setNotice] = useState(null)
      const [editingWindow, setEditingWindow] = useState(true)
      // connectionIdRef is created with the panel so sync can name this window.
      const eventRef = useRef({ pending: null, timer: null, sentAt: 0, waiters: new Map() })
      /**
       * Prompt ids the Host confirmed belong to the session on screen.
       *
       * The iframe's ComfyUI socket is shared by every DSH session, so its
       * execution events can describe another session's prompt. Only a prompt
       * id confirmed through the Host event route may drive the run bar.
       */
      const confirmedRef = useRef(new Set())
      const sessionRef = useRef(sessionId)
      sessionRef.current = sessionId
      const servicePoll = useRef(null)
      /** Bumped by `reload()`: a new key is a new iframe element. */
      const [frameKey, setFrameKey] = useState(0)
      const previousService = useRef(null)
      const [service, setService] = useState(null)
      const [page, setPage] = useState('canvas')
      const [outputTarget, setOutputTarget] = useState(null)
      useLayoutEffect(() => { setNotice(null) }, [sessionId, frameKey])
      const canvasButton = useRef(/** @type {HTMLButtonElement | null} */ (null))
      // Clicks on page whitespace and disappearing controls can leave focus on body.
      // Listen after menus and the Assistant have had a chance to consume Escape.
      useEffect(() => {
        if (page === 'canvas' || (compact && assistantOpen)) return undefined
        const escape = event => {
          if (event.key !== 'Escape' || event.defaultPrevented || event.repeat || isComposingKey(event)) return
          const desk = canvasButton.current?.closest('.dsh-comfyui-desk')
          if (!desk?.getClientRects().length || desk.closest('[inert], [aria-hidden="true"]')) return
          if (event.target !== document.body && event.target !== document && !desk.contains(event.target)) return
          if (document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return
          event.preventDefault()
          event.stopPropagation()
          const back = /** @type {HTMLButtonElement | null} */ (desk.querySelector('.dsh-comfyui-library [data-back]'))
          if (back) return back.click()
          setPage('canvas')
          canvasButton.current?.focus()
        }
        document.addEventListener('keydown', escape)
        return () => document.removeEventListener('keydown', escape)
      }, [page, compact, assistantOpen])
      const discovery = useRef(null)
      const [serviceEdits, setServiceEdits] = useState({})
      const { values: form, dirty: settingsDirty, editable, needsSave } = serviceForm(service, serviceEdits)
      const [serviceReadError, setServiceReadError] = useState(false)
      const lastError = useRef(null)
      const [copyResult, setCopyResult] = useState('')
      useEffect(() => {
        if (copyResult !== 'copied') return
        const timer = setTimeout(() => setCopyResult(''), 2000)
        return () => clearTimeout(timer)
      }, [copyResult])
      const [refreshing, setRefreshing] = useState(false)
      const [checkedPath, setCheckedPath] = useState(null)
      const [serviceBusy, setServiceBusy] = useState(false)
      /**
       * Feedback from the latest settings request, either an error, or the save that
       * landed. Null until one of them happens.
       */
      const [serviceNote, setServiceNote] = useState(
        /** @type {{ tone: 'ok' | 'error' | 'refresh', text: string, launch?: boolean } | null} */ (null),
      )
      // A save is answered once. Left in place it would still say "Saved" after
      // the next change, so it retires on its own; an error stays.
      useEffect(() => {
        if (!serviceNote || serviceNote.tone === 'error') return undefined
        const timer = setTimeout(() => setServiceNote(null), 2500)
        return () => clearTimeout(timer)
      }, [serviceNote])
      // Read by the boot clock below; the overlay recomputes the same two facts
      // through `overlayPlan` so the rule itself stays testable.
      const serverStarting = service !== null
        && (service.state === 'starting' || service.state === 'restarting')
      const serverStopped = service !== null && service.health === false && !serverStarting && !probeMissed(service)
      const dir = form.cwd.trim()
      const stage = overlayPlan({ status, service, bootSeconds, dir, t })
      // A stopped local server is waiting for Start, even if an old bridge error remains.
      const connectionIssue = serverStopped ? service.remote || stage.failed || serviceNote?.launch : status === 'error' && !serverStarting
      const context = connectionIssue ? 'connection'
        : !serverStarting && service?.health && editingWindow && lastSyncAt && status !== 'loading'
          ? stats.nodes > 0 ? 'workflow' : 'blank' : null
      useLayoutEffect(() => { onContext?.(context) }, [context, onContext])
      // A number, not the snapshot: the interval must not be rebuilt by every
      // response, or each fetch would schedule the next one immediately.
      const servicePeriod = servicePollMs(service)

      const readApp = useCallback(() => {
        const app = panelApp(iframeRef.current?.contentWindow)
        if (app === null) return null
        appRef.current = app
        return app
      }, [])

      const readEditor = useCallback(() => {
        const app = readApp()
        return app === null ? null : createEditorAdapter(app, iframeRef.current?.contentWindow)
      }, [readApp])

      // One loop per session: it owns the last signature, both names and the
      // revision, which have to survive every re-render.
      const loopRef = useRef(null)
      // Kept in refs so the loop always calls the current locale-bound `post`
      // and translator without being rebuilt when the locale changes.
      const tRef = useRef(t)
      tRef.current = t
      const postRef = useRef(null)
      const post = useCallback(async payload => {
        // The body names the session the push captured. An in-flight push from
        // the previous session must not be retargeted by the query string.
        const id = typeof payload?.sessionId === 'string' && payload.sessionId.length > 0 ? payload.sessionId : sessionId
        const response = await fetch(`${STATE_URL}?sessionId=${encodeURIComponent(id)}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        })
        if (!response.ok) throw new Error(`${t('syncFailed')} HTTP ${response.status}`)
        return response.json().catch(() => null)
      }, [sessionId, t])
      postRef.current = post
      if (loopRef.current === null || loopRef.current.sessionId !== sessionId) {
        // Cancel pending reads before the next conversation takes over the canvas.
        loopRef.current?.sync.reset()
        loopRef.current = {
          sessionId,
          sync: createSync({
            sessionId,
            allow: () => loopRef.current?.sync === loop,
            editor: readEditor,
            post: payload => postRef.current(payload),
            now: () => Date.now(),
            connectionId: () => connectionIdRef.current,
            onPost: () => {
              // A post makes this graph the known one, so an iframe load's
              // pending invalidation is satisfied.
              forceNextRef.current = false
              setStatus('syncing')
              setMessage('')
            },
            bridgeError: () => tRef.current('bridgeUnavailable'),
          }),
        }
      }
      const loop = loopRef.current.sync

      const loadService = useCallback(async (manual = false) => {
        if (manual) {
          servicePoll.current?.abort()
          servicePoll.current = null
          setRefreshing(true)
        }
        if (servicePoll.current) return
        const request = new AbortController()
        servicePoll.current = request
        try {
          // A stalled Host request must release the poll slot for the next check.
          const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10_000)])
          const response = await fetch(SERVICE_URL, { signal, cache: 'no-store' })
          if (!response.ok) throw new Error(`HTTP ${response.status}`)
          const data = await response.json()
          signal.throwIfAborted()
          if (data?.ok !== true) throw new Error('Missing service status')
          setService(data)
          setServiceReadError(false)
          if (manual) setServiceNote({ tone: 'refresh', text: tRef.current('serverRefreshed') })
        } catch {
          if (!request.signal.aborted) {
            lastError.current = 'service-read'
            setServiceReadError(true)
          }
        } finally {
          if (servicePoll.current === request) servicePoll.current = null
          if (manual) setRefreshing(false)
        }
      }, [])

      const serviceAction = async action => {
        if (serviceBusy) return
        if (action === 'stop' && !window.confirm(t('serverConfirmStop'))) return
        if (action === 'restart' && !window.confirm(t('serverConfirmRestart'))) return
        servicePoll.current?.abort()
        setServiceBusy(true)
        setServiceNote(null)
        setCheckedPath(null)
        // Allow time for process shutdown and probes. Only status reads retry.
        const signal = AbortSignal.timeout(30_000)
        try {
          const body = { action }
          if (action === 'check' || action === 'save' || (action === 'start' && needsSave)) body.settings = form
          const response = await fetch(SERVICE_URL, {
            method: 'POST',
            signal,
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          })
          const data = await response.json().catch(() => ({}))
          signal.throwIfAborted()
          if (!response.ok || data?.ok !== true) throw new Error(data?.error ?? `HTTP ${response.status}`)
          if (action === 'check') {
            setCheckedPath({ cwd: form.cwd, command: data.command })
            return
          }
          setService(data)
          setServiceReadError(false)
          if (body.settings) setServiceEdits({})
          if (action === 'save' && data.durable !== false && !data.restartRequired) setServiceNote({ tone: 'ok', text: t('serverSaved') })
        } catch (error) {
          lastError.current = 'service-action'
          setServiceNote({
            tone: 'error',
            launch: action === 'start' || action === 'restart',
            text: signal.aborted ? t('serverTimedOut') : `${t(action === 'check' ? 'serverCheckFailed' : 'serverFailed')}: ${error instanceof Error ? error.message : String(error)}`,
          })
        } finally {
          setServiceBusy(false)
        }
      }

      /**
       * Adopt a name the Host holds for this session.
       *
       * The bar always shows it. The editor's tab follows only when the file
       * really exists, so a stale session label cannot redirect Save.
       * @param {any} app - the editor's `comfyAPI.app.app`.
       * @param {string} name - the Host's name for this session's workflow.
       * @returns {Promise<boolean>} whether the editor's label changed.
       */
      const adoptWorkflowName = useCallback(async (app, name) => {
        const win = iframeRef.current?.contentWindow
        const startedSession = sessionRef.current
        const startedLoop = loopRef.current?.sync
        return adoptWorkflowFileName({
          checker: workflowFileCheckerRef.current,
          win,
          app,
          name,
          // The lookup is async: by the time it resolves the session, loop, or
          // iframe document may already belong to someone else.
          isCurrent: () => sessionRef.current === startedSession
            && loopRef.current?.sync === startedLoop
            && startedLoop !== undefined
            && iframeRef.current?.contentWindow === win
            && panelApp(win) === app,
          // The editor now carries the name, so the next sync must not report
          // it back as if it were a rename the user just made.
          onAdopt: adoptedName => { startedLoop.adopt(adoptedName) },
        })
      }, [])

      /**
       * Render one push's decision.
       *
       * These updates used to sit inside the push callback; keeping them here
       * leaves the loop free of React while both callers (the timer and the
       * manual sync) still show the same result.
       * @param {any} app - the editor the push read.
       * @param {any} result - the object `sync.push` resolved with.
       * @returns {void}
       */
      const applySync = useCallback((app, result) => {
        if (result.reason === 'unstable') {
          setStatus('syncing')
          return
        }
        if (result.posted !== true) return
        // A snapshot the Host refused because this window is not the editor
        // was not stored. Do not show it as a successful sync.
        if (result.accepted === false) {
          setStatus(current => current === 'syncing' ? 'ready' : current)
          return
        }
        setStats({ nodes: result.nodes, links: result.links, revision: result.revision, name: result.name, tabs: result.tabs })
        // A tool can name the session (save, load) while the panel is open; the
        // editor's tab follows when the file it names really exists.
        if (result.adoptName !== null) void adoptWorkflowName(app, result.adoptName)
        setLastSyncAt(result.at)
        setStatus('ready')
        // A fresh editor opens at ComfyUI's default camera, which leaves parts
        // of the graph off-screen. Frame it once. A later sync must not jump
        // the camera out from under the user.
        if (!fittedRef.current && visibleRect(app.canvas) !== null
          && nodeBounds(app.rootGraph ?? app.graph) !== null) {
          fittedRef.current = true
          void frameLoadedGraph(app).catch(() => {})
        }
      }, [adoptWorkflowName])

      const pushNow = useCallback(async (force) => {
        const app = readApp()
        if (app === null) {
          // An initial sync can precede both the service probe and iframe boot.
          // The stage already handles stopped, starting and stalled editors.
          setStatus('loading')
          setMessage('')
          return { posted: false }
        }
        try {
          const result = await loop.push(force)
          applySync(app, result)
          return result
        } catch (error) {
          lastError.current = 'sync'
          setStatus('error')
          setMessage(error instanceof Error ? error.message : String(error))
          throw error
        }
      }, [applySync, loop, readApp, t])

      const syncNow = useCallback(async (force = true) => {
        try {
          const result = await pushNow(force)
          return result.posted === true && result.accepted !== false
        } catch {
          return false
        }
      }, [pushNow])

      // Conversations share the visible canvas: switching or creating a session
      // never opens or switches editor tabs. Push the current canvas into the new
      // session's mirror right away so its assistant reads and edits this graph.
      useLayoutEffect(() => {
        setStats(loop.snapshot())
        setLastSyncAt(0)
      }, [loop])
      useEffect(() => {
        let cancelled = false
        void (async () => {
          try {
            await loop.settled()
            if (cancelled) return
            await pushNow(true)
          } catch {
            // The 1.2s tick retries while the editor is reachable.
          }
        })()
        return () => {
          cancelled = true
          loop.reset()
        }
      }, [sessionId, loop, pushNow])

      const editorHooks = useCallback(() => ({
        liteGraph: iframeRef.current?.contentWindow?.LiteGraph,
        sync: async () => (await pushNow(true)).hostRevision ?? null,
      }), [pushNow])

      const applyOperations = useCallback(async (app, operations, options = {}) => {
        const adapter = createEditorAdapter(app, iframeRef.current?.contentWindow, editorHooks())
        return adapter.applyEdits(operations, {
          atomic: options.atomic === true,
          onApplied: options.onApplied ?? ((summary, touched) => {
            setNotice({ text: `${t('modelEdited')}: ${summary}`, at: Date.now() })
            flashNodes(app, touched)
          }),
        })
      }, [editorHooks, t])

      const applyWorkflow = useCallback((app, workflow, name) => {
        const adapter = createEditorAdapter(app, iframeRef.current?.contentWindow, {
          sync: async () => syncNow(true),
        })
        return adapter.loadWorkflow(workflow, {
          fit: () => adapter.frameLoadedGraph(),
          name,
        })
      }, [syncNow])

      const switchToTab = useCallback((app, target) => {
        const adapter = createEditorAdapter(app, iframeRef.current?.contentWindow, {
          sync: async () => syncNow(true),
        })
        return adapter.switchTab(target, { fit: () => adapter.frameLoadedGraph() })
      }, [syncNow])

      const closeEditorTab = useCallback((app, target) => {
        const adapter = createEditorAdapter(app, iframeRef.current?.contentWindow, {
          sync: async () => syncNow(true),
        })
        return adapter.closeTab(target)
      }, [syncNow])

      const runCommand = useCallback(async (app, command) => {
        if (command.kind === 'screenshot') {
          return createEditorAdapter(app, iframeRef.current?.contentWindow).captureScreenshot()
        }
        if (command.kind === 'workflow') return applyWorkflow(app, command.workflow, command.name)
        if (command.kind === 'switch-tab') return switchToTab(app, { name: command.name, path: command.path })
        if (command.kind === 'close-tab') return closeEditorTab(app, { name: command.name, path: command.path })
        // Edit commands carry the Host's view of connection, tab and graph so a
        // user change during the sync interval is caught even before revision moves.
        assertEditTarget(app, command, connectionIdRef.current)
        return applyOperations(app, command.operations ?? [], { atomic: command.atomic === true })
      }, [applyOperations, applyWorkflow, switchToTab, closeEditorTab])

      const commandRef = useRef(null)
      commandRef.current = runCommand
      const connectionIdRef = useRef(
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `panel-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      )
      const receiptCacheRef = useRef(new Map())

      const rememberReceipt = useCallback((payload) => {
        const cache = receiptCacheRef.current
        const now = Date.now()
        for (const [id, entry] of cache) {
          if (now - entry.at > COMMAND_RECEIPT_TTL_MS) cache.delete(id)
        }
        // A resend keeps the first stamp, so retrying cannot keep an entry alive forever.
        const previous = cache.get(payload.id)
        cache.set(payload.id, { at: previous?.at ?? now, payload, accepted: false })
        if (cache.size <= COMMAND_RECEIPT_CACHE_MAX) return
        const ordered = [...cache.entries()].sort((a, b) => a[1].at - b[1].at)
        const excess = ordered.length - COMMAND_RECEIPT_CACHE_MAX
        for (let i = 0; i < excess; i += 1) cache.delete(ordered[i][0])
      }, [])

      const markReceiptAccepted = (id) => {
        const entry = receiptCacheRef.current.get(id)
        if (entry !== undefined) entry.accepted = true
      }

      /**
       * POST one receipt. `retries` is the number of immediate resends; the
       * background flush uses 0 and relies on the next poll cycle instead.
       */
      const postCommandResult = useCallback(async (payload, retries = COMMAND_RECEIPT_RETRIES) => {
        const body = {
          ...payload,
          connectionId: connectionIdRef.current,
        }
        rememberReceipt(body)
        let lastError = null
        for (let attempt = 0; attempt <= retries; attempt += 1) {
          try {
            const response = await fetch(COMMAND_RESULT_URL, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(body),
            })
            if (response.ok) {
              markReceiptAccepted(body.id)
              return true
            }
            lastError = new Error(`command result HTTP ${response.status}`)
          } catch (error) {
            lastError = error
          }
        }
        if (retries > 0) console.warn('dsh-comfyui: failed to post command result; it will be resent on the next poll', lastError)
        return false
      }, [rememberReceipt])

      useEffect(() => {
        if (sessionId === undefined || sessionId === null) return undefined
        let disposed = false
        const abort = new AbortController()
        const loop = async () => {
          while (!disposed) {
            try {
              const response = await fetch(COMMAND_POLL_URL, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                  sessionId,
                  timeoutMs: 20000,
                  connectionId: connectionIdRef.current,
                }),
                signal: abort.signal,
              })
              if (!response.ok) throw new Error(`command poll HTTP ${response.status}`)
              const data = await response.json()
              if (!disposed && sessionRef.current === sessionId && typeof data?.editing === 'boolean') {
                setEditingWindow(data.editing)
                // Confirmation, not the initial editingWindow=true default.
                // If this window was rejected as not_editor before it held
                // edit rights, post the current graph now.
                loopRef.current?.sync?.setEditing?.(data.editing)
              }
              // The Host answered, so the result route is reachable again:
              // resend receipts that failed earlier, one attempt each.
              await flushCommandReceipts(receiptCacheRef.current, payload => postCommandResult(payload, 0))
              const command = data?.command
              if (command === undefined || command === null) continue
              const cached = typeof command.id === 'string' ? receiptCacheRef.current.get(command.id) : undefined
              if (cached !== undefined) {
                await postCommandResult(cached.payload)
                continue
              }
              if (disposed) {
                await postCommandResult({
                  sessionId,
                  id: command.id,
                  ok: false,
                  error: 'The ComfyUI editor is closed. Return to ComfyUI and retry.',
                })
                break
              }
              let payload
              try {
                const app = readApp()
                if (app === null) throw new Error('The ComfyUI panel is still loading')
                const value = await commandRef.current(app, command)
                payload = { sessionId, id: command.id, ok: true, value }
              } catch (error) {
                if (error instanceof WorkflowChangedError || error?.code === 'WORKFLOW_CHANGED') {
                  payload = {
                    sessionId,
                    id: command.id,
                    ok: false,
                    error: error instanceof Error ? error.message : 'The active graph changed after it was read.',
                    value: {
                      ok: false,
                      code: 'WORKFLOW_CHANGED',
                      message: error instanceof Error ? error.message : 'The active graph changed after it was read.',
                      retryable: false,
                    },
                  }
                } else if (error instanceof AtomicSnapshotUnavailableError || error?.code === 'ATOMIC_SNAPSHOT_UNAVAILABLE') {
                  payload = {
                    sessionId,
                    id: command.id,
                    ok: false,
                    error: error instanceof Error ? error.message : 'Atomic edit refused: the editor could not snapshot the canvas, so nothing was changed.',
                    value: {
                      ok: false,
                      code: 'ATOMIC_SNAPSHOT_UNAVAILABLE',
                      message: error instanceof Error ? error.message : 'Atomic edit refused: the editor could not snapshot the canvas, so nothing was changed.',
                      retryable: false,
                    },
                  }
                } else {
                  payload = {
                    sessionId,
                    id: command.id,
                    ok: false,
                    error: error instanceof Error ? error.message : String(error),
                    ...(error instanceof EditBatchError ? { value: error.receipt } : {}),
                  }
                }
              }
              await postCommandResult(payload)
            } catch {
              if (disposed) break
              await new Promise(resolve => setTimeout(resolve, 3000))
            }
          }
        }
        void loop()
        return () => {
          disposed = true
          abort.abort()
        }
      }, [postCommandResult, readApp, sessionId])

      /**
       * Forward one relayed event to the Host and report whether this session
       * owns it.
       *
       * Resolves false when the Host says the prompt belongs elsewhere, and
       * false when the session changed before the reply landed: a late reply
       * must never confirm a prompt for the session now on screen. A missing
       * JSON body or a network failure keeps the old optimistic behaviour
       * (true) so a Host hiccup does not blank the bar for a run the old
       * code would have shown; the event still has to be in the confirmed set
       * before the bar applies it, which only this function adds.
       * @param {any} payload - the mapped event being posted.
       * @returns {Promise<boolean>} whether the event may be applied locally.
       */
      const postEvent = useCallback((event) => {
        if (sessionId === undefined || sessionId === null) return Promise.resolve(false)
        const box = eventRef.current
        const send = payload => fetch(EVENT_URL, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId, event: payload }),
        }).then(async response => {
          let body = null
          try { body = await response.json() } catch { body = null }
          if (sessionRef.current !== sessionId) return false
          const owned = body === null || typeof body !== 'object'
            ? true
            : (body.ok === true && body.owned !== false)
          if (owned && typeof payload.promptId === 'string' && payload.promptId.length > 0) {
            confirmedRef.current.add(payload.promptId)
          }
          return owned
        }).catch(() => sessionRef.current === sessionId)

        const start = payload => {
          const resolve = box.waiters.get(payload)
          box.waiters.delete(payload)
          void send(payload).then(owned => { if (resolve !== undefined) resolve(owned) })
        }
        return new Promise(resolve => {
          const previous = box.pending
          const displaced = offerRelayEvent(box, event)
          if (displaced !== null) {
            const oldResolve = box.waiters.get(displaced)
            box.waiters.delete(displaced)
            if (oldResolve !== undefined) void send(displaced).then(owned => oldResolve(owned))
            box.waiters.set(event, resolve)
          } else {
            if (previous !== null && previous !== event) {
              // The same-kind newer event replaced this pending one. Fail the
              // dropped event closed so its stale state is never applied.
              const staleResolve = box.waiters.get(previous)
              box.waiters.delete(previous)
              if (staleResolve !== undefined) staleResolve(false)
            }
            box.waiters.set(event, resolve)
          }
          if (box.timer !== null) return
          const wait = Math.max(0, 200 - (Date.now() - box.sentAt))
          box.timer = setTimeout(() => {
            box.timer = null
            const payload = box.pending
            box.pending = null
            if (payload === null) return
            box.sentAt = Date.now()
            start(payload)
          }, wait)
        })
      }, [sessionId])

      /**
       * Apply one event to the bar, only when this session owns it.
       *
       * Events with a prompt id need the Host's confirmation first. Previews
       * carry no ownership answer (they never reach the Host), so a preview
       * applies only while the confirmed run is running, and only to that run
       * when it names a prompt. A bare preview without an id is attributed to
       * the running run, whose prompt id itself came from a confirmed event.
       * @param {any} event - mapped event or preview envelope.
       * @returns {void}
       */
      const applyEvent = useCallback((event) => {
        if (event?.kind === 'preview') {
          const previewPromptId = typeof event.preview?.promptId === 'string' && event.preview.promptId.length > 0
            ? event.preview.promptId
            : null
          setRun(current => {
            if (current === null || current === undefined || current.status !== 'running') return current
            if (previewPromptId !== null && previewPromptId !== current.promptId) return current
            return applyRunEvent(current, event, Date.now())
          })
          return
        }
        const promptId = typeof event?.promptId === 'string' && event.promptId.length > 0 ? event.promptId : null
        if (promptId !== null && !confirmedRef.current.has(promptId)) return
        setRun(current => applyRunEvent(current, event, Date.now()))
      }, [])

      /**
       * Drop the fallback timer a successful Cancel armed, if any.
       * @returns {void}
       */
      const clearCancelTimer = useCallback(() => {
        if (cancelTimerRef.current === null) return
        clearTimeout(cancelTimerRef.current)
        cancelTimerRef.current = null
      }, [])

      // The shared iframe socket can deliver another session's run at any
      // time. Switching sessions drops the bar, the fallback timer, any
      // queued event, and every ownership confirmation the old session had,
      // so the new session never shows or trusts the previous session's run.
      useEffect(() => {
        confirmedRef.current = new Set()
        clearCancelTimer()
        setRun(null)
        const box = eventRef.current
        if (box.timer !== null) {
          clearTimeout(box.timer)
          box.timer = null
        }
        box.pending = null
        for (const resolve of box.waiters.values()) resolve(false)
        box.waiters.clear()
      }, [sessionId, clearCancelTimer])

      /**
       * Ask the Host to stop this session's prompt.
       *
       * The button is disabled while the request is in flight and returns on a
       * failure; a success waits for `execution_interrupted` / `execution_error`
       * to end the run. `/interrupt` stops whatever ComfyUI is running, so the
       * browser must not call it directly: the Host checks that the prompt
       * belongs to this session before touching the queue. If the terminal
       * event never arrives, the fallback re-enables the button after
       * `CANCEL_FALLBACK_MS`. A reply whose body is absent, unreadable, or not
       * one of the accepted outcomes is a failure: the bar says it could not
       * cancel rather than pretending the run is stopping.
       * @returns {Promise<void>} resolves when the request settles.
       */
      const cancelRun = useCallback(async () => {
        const current = runRef.current
        if (current === null || current === undefined || current.status !== 'running') return
        if (current.cancel === 'busy') return
        const promptId = typeof current.promptId === 'string' ? current.promptId : ''
        if (promptId === '') return
        clearCancelTimer()
        setRun(value => (value !== null && value.promptId === promptId && value.status === 'running')
          ? applyRunEvent(value, { kind: 'cancel', state: 'busy' })
          : value)
        try {
          const response = await fetch(CANCEL_URL, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ sessionId, promptId }),
          })
          if (!response.ok) throw new Error(`HTTP ${response.status}`)
          let body = null
          try { body = await response.json() } catch { body = null }
          if (!cancelRequested(body)) throw new Error('cancel was not accepted')
          if (sessionRef.current !== sessionId) return
          if (runRef.current?.promptId !== promptId || runRef.current.status !== 'running') return
          cancelTimerRef.current = setTimeout(() => {
            cancelTimerRef.current = null
            setRun(value => (value !== null && value.promptId === promptId && value.status === 'running' && value.cancel === 'busy')
              ? applyRunEvent(value, { kind: 'cancel', state: 'none' })
            : value)
          }, CANCEL_FALLBACK_MS)
        } catch {
          if (sessionRef.current !== sessionId) return
          clearCancelTimer()
          setRun(value => (value !== null && value.promptId === promptId && value.status === 'running')
            ? applyRunEvent(value, { kind: 'cancel', state: 'failed' })
            : value)
        }
      }, [clearCancelTimer, sessionId])

      // The fallback belongs to one run. A new prompt or a status change makes
      // it irrelevant; progress updates on the same running prompt leave it
      // armed, or a busy server would keep the button disabled forever.
      const cancelScope = run === null ? '' : `${run.promptId ?? ''}:${run.status ?? ''}`
      useEffect(() => clearCancelTimer, [cancelScope, clearCancelTimer])
      // A 200 from /interrupt also covers a prompt that has already finished.
      const previousRun = useRef(null)
      useEffect(() => {
        const before = previousRun.current
        previousRun.current = { sessionId, run }
        if (before?.sessionId === sessionId && confirmedInterrupt(before.run, run)) onRunCancelled?.()
      }, [run, sessionId, onRunCancelled])

      // Execution events follow the socket that queued the prompt, and that is
      // the editor's own. Reading them from its event bus is what lets the
      // Host's progress, the digest and `comfyui_progress` see a run at all: a
      // socket the panel opened for itself would receive nothing but `status`,
      // because no prompt ever queues under that id.
      useEffect(() => {
        if (sessionId === undefined || sessionId === null) return undefined
        let attached = null
        const detach = () => {
          if (attached === null) return
          attached.detach()
          attached = null
        }
        // The shim exposes the api inside the app; the namespace path is the
        // fallback for a frontend whose app object no longer carries it.
        const editorApi = () => {
          const win = iframeRef.current?.contentWindow
          for (const candidate of [win?.comfyAPI?.app?.app?.api, win?.comfyAPI?.api?.api]) {
            if (typeof candidate?.addEventListener === 'function') return candidate
          }
          return null
        }
        const attach = () => {
          const api = editorApi()
          if (api === null) return
          if (attached !== null && attached.api === api) return
          detach()
          attached = { api, detach: relayEditorEvents(api, { applyEvent, postEvent }) }
        }
        attach()
        // The iframe finishes booting after this effect runs, and every reload
        // brings a new api: keep checking until we are attached to the current
        // one, and re-attach when it changes.
        const timer = setInterval(attach, 1000)
        return () => {
          clearInterval(timer)
          detach()
        }
      }, [applyEvent, postEvent, sessionId])

      // One interval while a run with a start time is on screen; its cleanup
      // covers the run ending, a reload, and unmounting the panel.
      const runningStartedAt = run !== null && run.status === 'running' && typeof run.startedAt === 'number'
        ? run.startedAt
        : null
      useEffect(() => {
        if (runningStartedAt === null) return undefined
        const timer = setInterval(() => setRunClock(Date.now()), 1000)
        return () => clearInterval(timer)
      }, [runningStartedAt])

      // The preview Blob becomes an object URL only here. Replacing the
      // preview or ending the run runs this cleanup, which revokes the old URL,
      // so a run that produces dozens of previews leaks no object URLs.
      const previewBlob = run?.preview?.blob ?? null
      useEffect(() => {
        if (previewBlob === null) {
          setPreviewUrl('')
          return undefined
        }
        if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return undefined
        let url = ''
        try {
          url = URL.createObjectURL(previewBlob)
        } catch {
          setPreviewUrl('')
          return undefined
        }
        setPreviewUrl(url)
        return () => URL.revokeObjectURL(url)
      }, [previewBlob])

      useEffect(() => {
        if (sessionId === undefined || sessionId === null) return undefined
        let disposed = false
        let timer
        const tick = async () => {
          if (disposed) return
          if (document.visibilityState !== 'visible') return
          const app = readApp()
          if (app === null) {
            setStatus(current => current === 'ready' || current === 'syncing' ? 'loading' : current)
            return
          }
          try {
            const due = Date.now() - lastForcedAtRef.current > 30000
            if (due) lastForcedAtRef.current = Date.now()
            const force = forceNextRef.current || due
            forceNextRef.current = false
            applySync(app, await loop.push(force))
          } catch (error) {
            lastError.current = 'sync'
            setStatus('error')
            setMessage(error instanceof Error ? error.message : String(error))
          }
        }
        timer = setInterval(() => { void tick() }, 1200)
        void tick()
        return () => {
          disposed = true
          clearInterval(timer)
        }
      }, [applySync, loop, readApp, sessionId])

      useEffect(() => {
        if (serviceBusy) return
        void loadService()
        const timer = setInterval(() => {
          if (document.visibilityState === 'visible') void loadService()
        }, servicePeriod)
        return () => {
          servicePoll.current?.abort()
          servicePoll.current = null
          clearInterval(timer)
        }
      }, [loadService, servicePeriod, serviceBusy])

      // Remounting, not navigating: ComfyUI arms a beforeunload guard while the
      // workflow has unsaved changes, and assigning `src` makes the browser ask
      // "leave this page?" about a reload the user never asked for. Replacing
      // the element drops the old document without a navigation (pagehide, no
      // beforeunload), and the new one starts from the same URL.
      const reload = useCallback(() => {
        if (iframeRef.current === null) return
        // The new page fetches its own autosaved graph, so the signature and
        // the name the old one carried say nothing about it.
        loopRef.current?.sync.reset()
        appRef.current = null
        fittedRef.current = false
        workflowFileCheckerRef.current.clear()
        setRun(null)
        setStatus('loading')
        setMessage('')
        setFrameKey(key => key + 1)
      }, [sessionId])
      // Remember an actual stop/start through any missed probes during boot.
      useEffect(() => {
        if (service === null) return
        const previous = previousService.current
        if (probeMissed(service) && previous?.health === false) return
        previousService.current = service
        if (shouldReloadEditor(previous, service, !!appRef.current)) reload()
      }, [service, reload])

      useEffect(() => {
        // The boot clock also runs while the Host is starting the child process:
        // "Starting ComfyUI… 12s" is the difference between a progress report
        // and a spinner that looks hung. It must not run while the server is
        // stopped, or an hour of waiting would turn the first second of a real
        // start into "the editor did not load".
        const counting = !serverStopped && (status === 'loading' || serverStarting)
        if (!counting) {
          setBootSeconds(0)
          return undefined
        }
        setBootSeconds(0)
        const started = Date.now()
        const timer = setInterval(() => {
          setBootSeconds(Math.round((Date.now() - started) / 1000))
        }, 1000)
        return () => clearInterval(timer)
      }, [serverStarting, serverStopped, status])

      // A model edit is announced once and fades; it is a glance, not a log.
      useEffect(() => {
        if (notice === null) return undefined
        const timer = setTimeout(() => setNotice(null), 4500)
        return () => clearTimeout(timer)
      }, [notice])

      // Fixed 24-hour HH:MM: `toLocaleTimeString` can grow "12:59 PM" or a
      // localized 上午/下午 marker and wrap a narrow bar.
      const syncTime = new Date(lastSyncAt)
      const syncClock = `${String(syncTime.getHours()).padStart(2, '0')}:${String(syncTime.getMinutes()).padStart(2, '0')}`
      const syncBase = status === 'syncing'
        ? t('syncPending')
        : (lastSyncAt > 0 ? t('syncedAt').replace('{{time}}', syncClock) : '')
      const syncLabel = editingWindow
        ? syncBase
        : [syncBase, t('viewOnly')].filter(part => part !== '').join(' · ')
      // The label is one pure function so node, steps, seconds and cancel
      // failures cannot drift apart; the ticking clock is the only state it
      // reads beyond the run.
      const runText = runLabel(run, t, runningStartedAt === null ? Date.now() : Math.max(Date.now(), runClock))
      const filesTitle = run !== null && Array.isArray(run.files) && run.files.length > 0
        ? run.files.join(' · ')
        : ''
      const previewNode = run?.preview?.nodeId
      const previewTitle = previewNode === null || previewNode === undefined
        ? filesTitle
        : [t('runNode').replace('{{node}}', String(previewNode)), filesTitle].filter(part => part !== '').join(' · ')

      if (sessionId === undefined || sessionId === null) {
        return h('div', { className: 'dsh-comfyui-panel' },
          h('div', { className: 'dsh-comfyui-notice' }, t('noSession')),
        )
      }

      const plan = barPlan({ status, service, busy: serviceBusy || serviceReadError, dir, t })
      const failure = serviceNote?.tone === 'error' ? serviceNote.text : stage.failed ? stage.hint : ''
      // The canvas shortcut must never implicitly save a settings draft.
      if (stage.stage === 'stopped') {
        if (needsSave || serviceNote?.launch || serviceReadError) stage.canStart = false
        if (serviceReadError || serviceNote?.launch) stage.hint = serviceReadError ? t('serverReadError') : failure
        else if (needsSave && !stage.needDir) stage.hint = t('serverPick')
      }
      const startAction = plan.actions.find(action => action.action === 'start')
      const libraryStart = stage.stage === 'stopped' && stage.canStart && startAction !== undefined
        ? { disabled: startAction.disabled, title: startAction.title, onClick: () => { void serviceAction('start') } }
        : null
      const serverReady = service?.health === true
      const mode = service?.remote ? 'serverRemote' : service?.configured ? 'serverProfile'
        : service?.attached ? 'serverAttached' : plan.healthy && !plan.owned ? 'barExternal' : null
      const cpuAdvice = cpuModeFix(service, t, 'serverCpuModeFixHere')
      const navigate = (next, promptId = '') => {
        if (compact && assistantOpen) onToggleAssistant()
        if (next === 'latest-run' && page !== next) setOutputTarget({ sessionId, promptId })
        setPage(next)
        if (next === 'canvas') canvasButton.current?.focus()
      }
      const launchEdited = settingsDirty && Object.keys(serviceEdits).some(key => key !== 'autoStart')
      const nextStart = plan.healthy && launchEdited ? (plan.owned ? 'serverNext' : 'serverNextExternal')
        : service?.restartRequired && service.durable !== false ? 'serverPending' : null
      const editService = (key, value) => {
        setServiceNote(null)
        setCheckedPath(null)
        setServiceEdits(current => {
          const next = { ...current, [key]: value }
          if (value === serviceForm(service, {}).values[key]) delete next[key]
          return next
        })
      }
      const pathField = (key, label, placeholder) => h('label', { className: 'dsh-comfyui-field' },
        h('span', null, t(label)),
        h('input', { className: 'dsh-comfyui-input', name: key, value: form[key], placeholder: t(placeholder),
          required: key === 'cwd', 'aria-invalid': key === 'cwd' && settingsDirty && !dir ? true : undefined,
          'aria-describedby': key === 'cwd' && settingsDirty && !dir ? 'dsh-comfyui-dir-error' : undefined,
          spellCheck: false, disabled: serviceBusy, onChange: event => editService(key, event.target.value) }))
      const checkField = (key, label) => h('label', { className: 'dsh-comfyui-check' },
        h('input', { type: 'checkbox', name: key, checked: form[key], disabled: serviceBusy,
          onChange: event => editService(key, event.target.checked) }), t(label))
      const hint = text => h('div', { className: 'dsh-comfyui-sheet-hint' }, text)
      const settingsPage = page === 'server' && h('section', {
        className: 'dsh-comfyui-page dsh-comfyui-settings-sheet', 'aria-label': t('settings'),
      },
        pageHeading(t('serverTitle'), t('serverIntro'), settingsDirty && h('span', { role: 'status', className: 'dsh-comfyui-unsaved' }, t('serverDirty'))),
        h('div', { className: 'dsh-comfyui-server-card' },
          h('div', { className: 'dsh-comfyui-library-row' },
            h('strong', null, t('serverControls')),
            service && mode !== null && h('span', { className: 'dsh-comfyui-server-mode' }, t(mode)),
          ),
          h('div', { className: 'dsh-comfyui-library-row' },
            h('div', { style: { marginInlineEnd: 'auto', minWidth: 0 } },
              service && h('code', { className: 'dsh-comfyui-server-origin' }, service.connection?.address ?? service.origin),
              hint(serviceReadError ? t('serverReadError') : service ? plan.chipTitle : t('serverReading'))),
            h('div', { className: 'dsh-comfyui-library-row dsh-comfyui-service-actions' },
              libraryButton(t(refreshing ? 'serverReading' : 'serverRefresh'), () => { void loadService(true) }, serviceBusy || refreshing),
              !service?.remote && plan.actions.map(action => h('button', {
                key: action.action, className: 'dsh-comfyui-button', 'data-action': action.action, type: 'button',
                disabled: action.disabled, title: action.title, onClick: () => { void serviceAction(action.action) },
              }, icon(action.action, 15), action.action === 'start' && needsSave && !plan.healthy && !serverStarting ? t('serverSaveStart') : action.label)),
              !service?.remote && plan.owned && service.state === 'running' && h('button', {
                type: 'button', className: 'dsh-comfyui-button', 'data-action': 'restart',
                disabled: serviceBusy || settingsDirty || serviceReadError, title: settingsDirty ? t('serverDirty') : t('serverRestart'),
                onClick: () => { void serviceAction('restart') },
              }, t(service.restartRequired ? 'serverApply' : 'serverRestart'))),
          ),
          service?.remote ? hint(t('serverRemoteHint')) : plan.healthy && !plan.owned ? hint(t('serverExternalHint')) : null,
          serverStopped && !stage.failed && (service.remote || stage.needDir) && !service.connection && hint(t('serverAddressHint')),
          service?.configured && !service.remote && hint(t('serverProfileHint')),
          failure && h('div', { className: 'dsh-comfyui-sheet-message', role: 'alert' }, failure,
            stage.log && h('div', null, h('code', null, stage.log))),
          serviceNote?.tone === 'refresh' && h('span', { className: 'dsh-comfyui-sheet-saved', role: 'status' }, serviceNote.text),
          service?.durable === false && h('div', { className: 'dsh-comfyui-sheet-message', role: 'status' }, t('serverMemory')),
          h('div', { className: 'dsh-comfyui-library-row' },
            libraryButton(t('copyDiagnostics'), async () => {
              const report = diagnosticText(service, status, stats, lastError.current)
              setCopyResult(await copyText(report) ? 'copied' : report)
            }, false),
            copyResult === 'copied' && h('span', { role: 'status' }, t('copied'))),
          copyResult && copyResult !== 'copied' && h('div', { role: 'alert' },
            hint(t('diagnosticsManual')),
            h('textarea', { readOnly: true, rows: 6, style: { width: '100%', boxSizing: 'border-box' },
              'aria-label': t('diagnostics'), value: copyResult, onFocus: event => event.target.select() })),
          (service?.pid || service?.logPath || lastSyncAt > 0) && h('details', { className: 'dsh-comfyui-diagnostic' },
            h('summary', null, t('diagnostics')),
            service?.pid ? h('div', null, 'PID ', h('code', null, service.pid)) : null,
            service?.logPath && !stage.log && h('div', null, t('serverLogPath'), ' · ', h('code', null, service.logPath)),
            lastSyncAt > 0 && h('div', null, t('canvas'), ' · ', graphCounts(t, stats), ` · rev ${stats.revision} · `, syncLabel)),
        ),
        service?.connection && h(AddressForm, { key: service.connection.id, connection: service.connection,
          blocked: serviceBusy || settingsDirty || serviceReadError, t }),
        editable && h('div', { className: 'dsh-comfyui-server-card' },
          h('strong', null, t('directories')),
          h('div', { className: 'dsh-comfyui-library-row dsh-comfyui-path-row' },
            pathField('cwd', 'serverDir', 'serverDirHint'),
            libraryButton(t('serverCheck'), () => { void serviceAction('check') }, serviceBusy || !dir, false, !!serviceBusy),
          ),
          hint(t('serverDirHelp')),
          !dir && settingsDirty && h('div', { role: 'alert', id: 'dsh-comfyui-dir-error', className: 'dsh-comfyui-sheet-message' }, t('serverRequired')),
          checkedPath?.cwd === form.cwd && h('div', { className: 'dsh-comfyui-sheet-saved', role: 'status' },
            t('serverChecked'), ' · ', h('code', null, checkedPath.command)),
          cpuAdvice && hint(cpuAdvice),
          h('details', { key: cpuAdvice, open: cpuAdvice ? true : undefined },
            h('summary', null, t('serverAdvanced')),
            h('strong', { style: { display: 'block' } }, t('storagePaths')),
            hint(t('serverPathHelp')),
            pathField('inputDir', 'serverInputDir', 'serverInputDirHint'),
            pathField('outputDir', 'serverOutputDir', 'serverOutputDirHint'),
            h('strong', { style: { display: 'block' } }, t('processor')),
            checkField('cpuMode', 'serverCpuMode'), hint(t('serverCpuModeHint')),
          ),
          nextStart && h('div', { className: 'dsh-comfyui-callout', role: 'status', 'data-saved': nextStart === 'serverPending' }, t(nextStart)),
          h('div', { className: 'dsh-comfyui-sheet-foot' },
            checkField('autoStart', 'serverAutoStart'),
            serviceNote?.tone === 'ok' && h('span', { className: 'dsh-comfyui-sheet-saved', role: 'status' }, serviceNote.text),
            h('div', { className: 'dsh-comfyui-library-row' },
              settingsDirty && libraryButton(t('serverUndo'), () => {
                setServiceEdits({}); setServiceNote(null); setCheckedPath(null)
              }, serviceBusy),
              h('button', {
                className: 'dsh-comfyui-button', 'data-variant': 'primary', type: 'button',
                disabled: serviceBusy || !dir || (!needsSave && service.durable !== false),
                onClick: () => { void serviceAction('save') },
              }, t('serverSave'))),
          ),
        ),
      )

      return h(React.Fragment, null,
        h(TopBar, {
          stats,
          settingsDirty,
          syncAlert: !editingWindow ? t('viewOnly') : status === 'syncing' ? t('syncPending') : '',
          syncLabel,
          syncAt: lastSyncAt,
          runText,
          previewUrl,
          previewTitle,
          filesTitle,
          run,
          plan,
          page, canvasButton, onPage: navigate,
          assistantOpen, approvalPending, onToggleAssistant, t,
          onCancel: () => { void cancelRun() },
        }),
        h('div', { className: 'dsh-comfyui-panel', inert: compact && assistantOpen ? 'inert' : undefined },
          message === '' ? null : h('div', { className: 'dsh-comfyui-notice', 'data-tone': status === 'error' ? 'error' : 'info' }, message),
          // Keep the editor at its real size. React 18 forwards inert only as a string attribute.
          h('div', { className: 'dsh-comfyui-stage', inert: page === 'canvas' ? undefined : 'inert' },
            h('iframe', {
              key: frameKey,
              ref: iframeRef,
              className: 'dsh-comfyui-frame',
              title: t('title'),
              src: PANEL_URL,
              allow: 'clipboard-read; clipboard-write; fullscreen',
              onLoad: () => {
                loopRef.current?.sync.reset()
                forceNextRef.current = true
                appRef.current = null
                fittedRef.current = false
                setStatus('loading')
              },
            }),
            // The iframe paints ComfyUI's own splash first; without this the
            // panel looks stuck on a white rectangle while the frontend boots.
            // A stopped server, a starting one, and a stuck frontend each get
            // their own face: only the last untouched state is a bare spinner.
            h(StageOverlay, {
              stage,
              t,
              onReload: reload, startDisabled: plan.actions[0].disabled,
              onRecover: () => stage.canStart ? void serviceAction('start') : navigate('server'),
            }),
            notice === null ? null : h('div', { className: 'dsh-comfyui-toast' }, notice.text),
          ),
          settingsPage,
          page === 'latest-run' ? h(OutputsPage, { key: sessionId, sessionId, t, onDraft,
            initialPromptId: outputTarget?.sessionId === sessionId ? outputTarget.promptId : '',
            onCanvas: () => navigate('canvas'), canDelete: service?.deletable === true }) : null,
          ['library', 'civitai', 'inputs', 'models'].includes(page) ? h(LibraryPage, {
            key: `${sessionId}:${frameKey}:${page}`, page, sessionId, t, start: libraryStart, serverReady, canvasName: stats.name, discovery, onDraft,
            canDelete: service?.deletable === true,
            readCanvas: () => {
              const app = readApp()
              const graph = app?.rootGraph ?? app?.graph
              if (!graph?.serialize) throw new Error(t('editorNeeded'))
              return graph.serialize()
            },
            onSaved: () => { void refreshWorkflowFiles(readApp()).catch(() => {}) },
            onOpen: async (workflow, name, options) => {
              const app = readApp()
              if (!app) throw new Error(t('editorNeeded'))
              const opened = await openCheckedWorkflow(app, workflow, {
                name,
                label: typeof options?.label === 'string' ? options.label : null,
                copy: options?.copy === true,
                signal: options?.signal,
                sync: async () => (await pushNow(true)).hostRevision != null,
                failure: t('tabFailed'),
              })
              if (opened.preserved) setNotice({ text: t('draftKept') })
              setPage(current => current === page ? 'canvas' : current)
            },
            addImage: async name => {
              const app = readApp()
              if (!app) throw new Error(t('editorNeeded'))
              await refreshNodeDefs(app)
              const bounds = nodeBounds(app.rootGraph ?? app.graph)
              const pos = bounds ? [bounds.maxX + 80, bounds.minY] : [0, 0]
              await applyEdits(app, [{ op: 'add_node', type: 'LoadImage', widgets: { image: name }, pos }], {
                liteGraph: iframeRef.current?.contentWindow?.LiteGraph,
                sync: async () => (await pushNow(true)).hostRevision ?? null,
                onApplied: (_, ids) => {
                  // The editor cached its combo choices before this upload.
                  const node = findNode(app.rootGraph ?? app.graph, ids.values().next().value)
                  const values = node?.widgets?.find(widget => widget.name === 'image')?.options?.values
                  if (Array.isArray(values) && !values.includes(name)) values.push(name)
                  flashNodes(app, ids)
                },
              })
              await frameLoadedGraph(app).catch(() => {})
              setPage(current => current === page ? 'canvas' : current)
            },
          }) : null,
        ),
      )
    }

    /** Locale bound in `apply`. The main panel renders after that assignment. */
    let deskT = key => key
    /**
     * The client context, bound in `apply`. Remotes are read through it on
     * every use: the session and permission namespaces are registered by their
     * own plugins, and one that applies after this plugin would otherwise stay
     * missing for the life of the page — which is what an empty model and
     * permission chip looked like.
     */
    let deskCtx = null

    /**
     * One remote namespace, resolved now.
     * @param {string} name - the namespace, without the `remote.` prefix.
     * @returns {any} the namespace, or null before it exists.
     */
    function deskRemote(name) {
      return deskCtx === null ? null : remoteNamespace(deskCtx, `remote.${name}`)
    }

    /**
     * Read one remote namespace. A missing service leaves the menu empty
     * instead of taking the panel down.
     * @param {any} ctx - the client context.
     * @param {string} name - the Cordis service name.
     * @returns {any} the namespace, or null.
     */
    function remoteNamespace(ctx, name) {
      try {
        // A namespace that its own plugin has not registered yet reads as
        // absent, which is why callers resolve it per use instead of once.
        return ctx.get(name) ?? null
      } catch {
        return null
      }
    }

    /**
     * A clock label for one event time.
     * @param {number} at - epoch milliseconds.
     * @returns {string} HH:MM in the page zone.
     */
    function formatClock(at) {
      const date = new Date(at)
      return String(date.getHours()).padStart(2, "0") + ":" + String(date.getMinutes()).padStart(2, "0")
    }

    /**
     * A short duration for a finished tool call.
     * @param {number} ms - milliseconds.
     * @returns {string} "800ms", "1.2s", or "3m".
     */
    function formatDuration(ms) {
      if (ms < 1000) return Math.round(ms) + "ms"
      if (ms < 60000) return (ms / 1000).toFixed(ms < 10000 ? 1 : 0) + "s"
      return Math.round(ms / 60000) + "m"
    }

    /**
     * Pictures a tool attached, read through the session that owns them.
     * A missing read leaves the card's text; it does not show a broken image.
     * @param {{ images: any[], sessionId: string | null, t: (key:string)=>string }} props - references and the desk session.
     * @returns {any} the pictures, or null before they arrive.
     */
    function DockImages({ images, sessionId, t }) {
      const [srcs, setSrcs] = useState(null)
      const [preview, setPreview] = useState(null)
      const [attempt, setAttempt] = useState(0)
      // Polling rebuilds `row.images` on every response; only a content change
      // (or a manual retry) should read attachments again.
      const imagesKey = dockImagesKey(images)
      useEffect(() => {
        let cancelled = false
        const session = deskRemote('session')
        if (sessionId === null || session === null || typeof session.attachment !== 'function') { setSrcs([]); return undefined }
        void loadDockImages({
          images,
          sessionId,
          // Successful URLs are cached by session + attachment; failures are
          // not cached, so `attempt` retries only the failed entries.
          fetchAttachment: attachment => session.attachment({ sessionId, attachment }),
        }).then(loaded => {
          if (!cancelled) setSrcs(loaded)
        })
        return () => { cancelled = true }
      }, [imagesKey, sessionId, attempt])
      if (srcs === null) return h('div', { className: 'dsh-comfyui-dock-meta', role: 'status' }, t('loading'))
      const shown = srcs.flatMap((src, index) => {
        if (!src) return []
        const name = images[index]?.name || `image-${index + 1}.${src.slice(11, src.indexOf(';'))}`
        return [h('figure', { key: index },
          h('button', { type: 'button', title: t('dockPreview'), 'aria-label': `${t('dockPreview')} · ${name}`, onClick: () => setPreview({ src, name }) },
            h('img', { className: 'dsh-comfyui-dock-image', src, alt: name, loading: 'lazy' })),
          h('a', { href: src, download: name }, t('download')))]
      })
      return h('div', { className: 'dsh-comfyui-dock-images' }, shown,
        shown.length < images.length ? h('button', { type: 'button', className: 'dsh-comfyui-dock-retry', onClick: () => { setSrcs(null); setAttempt(n => n + 1) } }, t('dockImageError'), ' · ', t('retry')) : null,
        preview ? h(MediaPreview, { ...preview, onClose: () => setPreview(null), t }) : null)
    }

    /**
     * Drafts a card shows for the answers its row recorded.
     * An open card keeps the preselected default. A recorded answer set is
     * shown as it is, and a question the reply did not answer is left blank
     * instead of filled in with that default.
     * @param {readonly any[]} questions - the published questions.
     * @param {readonly any[] | null} recorded - the recorded answers, if any.
     * @returns {{ selected: string[], custom: string, skipped: boolean }[]}
     */
    function questionCardDrafts(questions, recorded) {
      const drafts = initialQuestionDrafts(questions, recorded)
      if (!Array.isArray(recorded)) return drafts
      const answered = new Set()
      for (const item of recorded) {
        if (item !== null && typeof item === 'object' && !Array.isArray(item) && typeof item.id === 'string') answered.add(item.id)
      }
      return questions.map((question, index) => answered.has(question.id)
        ? drafts[index]
        : { selected: [], custom: '', skipped: false })
    }

    /**
     * A stable identity for a recorded answer set. Re-polled rows carry new
     * objects with the same answers; only a real answer change resets the card.
     * @param {readonly any[] | null} recorded - the recorded answers, if any.
     * @returns {string | null}
     */
    function questionRecordedKey(recorded) {
      return Array.isArray(recorded) ? JSON.stringify(recorded) : null
    }

    /**
     * Select, type, or skip, then send through the official pending card.
     * The questions stay in the shape that card already published.
     * @param {{ questions: readonly any[], answers?: readonly any[] | null, state?: string, callId?: string | null, sessionId?: string | null, asked?: any, t: (key: string) => string }} props
     * @returns {any}
     */
    function QuestionCard({ questions, answers = null, state = 'open', callId = null, sessionId = null, asked = null, t }) {
      const recorded = answers ?? (Array.isArray(asked?.review) ? asked.review : null)
      const snap = typeof asked?.snapshot === 'function' ? asked.snapshot() : null
      const phase = state === 'settled' || state === 'error' ? state
        : snap?.state === 'continued' || state === 'continued' ? 'continued' : 'open'
      const [drafts, setDrafts] = useState(questionCardDrafts(questions, recorded))
      const [busy, setBusy] = useState(false)
      const [sent, setSent] = useState(false)
      const [fault, setFault] = useState('')
      const sentRef = useRef(false)
      const lock = useRef(false)
      // A row is replaced in place when its question is answered outside this
      // card. Follow the recorded answers so the settled card shows what was
      // chosen instead of the default draft it mounted with. The questions are
      // rebuilt by polling, so only the recorded answers may reset the draft.
      const recordedKey = questionRecordedKey(recorded)
      useEffect(() => {
        setDrafts(questionCardDrafts(questions, recorded))
        sentRef.current = false
        setSent(false)
      }, [recordedKey])
      const locked = phase === 'settled' || phase === 'error' || sent || asked?.review != null
      const frozen = locked || busy
      const statusKey = sent ? 'questionSent' : phase === 'settled' ? 'questionAnswered'
        : phase === 'error' ? 'questionFailed' : phase === 'continued' ? 'questionContinued' : 'questionOpen'
      const change = (index, next) => {
        asked?.engage?.()
        setDrafts(current => current.map((item, itemIndex) => itemIndex === index ? next : item))
      }
      const submit = event => {
        event.preventDefault()
        if (lock.current || sentRef.current || locked) return
        const batch = questionDraftBatch(questions, drafts)
        if (!batch.ok) { setFault(t('questionIncomplete')); return }
        const card = (asked && typeof asked.answer === 'function' ? asked : null) ?? questionCardFor(sessionId, callId, deskCtx)
        if (card === null) { setFault(t('questionUnavailable')); return }
        lock.current = true
        setBusy(true)
        setFault('')
        card.engage?.()
        void Promise.resolve(card.answer({ answers: batch.answers })).then(() => {
          sentRef.current = true
          setSent(true)
        }, error => {
          const code = error?.code ?? error?.cause?.code
          const message = typeof error?.message === 'string' ? error.message : ''
          if (code === 'REPLY_QUEUED' || message.includes('already queued')) {
            sentRef.current = true
            setSent(true)
          } else setFault(t('questionUnavailable'))
        }).finally(() => { lock.current = false; setBusy(false) })
      }
      return h('form', {
        className: 'dsh-comfyui-question',
        'data-call-id': callId ?? asked?.callId ?? '',
        'data-state': sent ? 'sent' : phase,
        onSubmit: submit,
      },
      h('div', { className: 'dsh-comfyui-question-kicker' },
        h('strong', null, t('questionTitle')),
        h('span', { 'data-question-status': '' }, t(statusKey))),
      questions.map((question, index) => {
        const draft = drafts[index] ?? { selected: [], custom: '', skipped: false }
        const multi = question.multi === true || question.multiSelect === true
        const options = Array.isArray(question.options) ? question.options : []
        return h('div', {
          key: question.id, className: 'dsh-comfyui-question-item', 'data-question-id': question.id,
          'data-skipped': draft.skipped ? 'true' : 'false',
        },
          typeof question.header === 'string' && question.header !== '' && question.header !== question.question
            ? h('p', { className: 'dsh-comfyui-question-header' }, question.header) : null,
          h('p', { className: 'dsh-comfyui-question-text' }, question.question),
          multi ? h('p', { className: 'dsh-comfyui-question-hint' }, t('questionMulti')) : null,
          typeof question.detail === 'string' && question.detail !== ''
            ? h('div', { className: 'dsh-comfyui-question-detail' }, renderMarkdown(question.detail, t)) : null,
          options.length === 0 ? null : h('div', { className: 'dsh-comfyui-question-options', role: multi ? 'group' : 'radiogroup' },
            options.map(option => {
              const checked = draft.selected.includes(option.label)
              const recommended = option.label !== questionRecommendedLabel(option.label)
              return h('button', {
                key: option.label, type: 'button', className: 'dsh-comfyui-question-option',
                'data-label': option.label, role: multi ? 'checkbox' : 'radio', 'aria-checked': checked, disabled: frozen,
                onClick: () => {
                  if (frozen) return
                  const selected = multi
                    ? (checked ? draft.selected.filter(label => label !== option.label) : [...draft.selected, option.label])
                    : [option.label]
                  change(index, { selected, custom: multi ? draft.custom : '', skipped: false })
                },
              },
              h('span', { className: 'dsh-comfyui-question-option-label' },
                questionRecommendedLabel(option.label),
                recommended ? h('span', { className: 'dsh-comfyui-question-badge' }, t('questionRecommended')) : null),
              typeof option.description === 'string' && option.description !== ''
                ? h('span', { className: 'dsh-comfyui-question-option-detail' }, option.description) : null)
            })),
          draft.skipped ? h('p', { className: 'dsh-comfyui-question-note', 'data-skipped-label': '' }, t('questionSkipped')) : null,
          !frozen || draft.custom !== '' ? h('textarea', {
            className: 'dsh-comfyui-question-custom', rows: 2, value: draft.custom, disabled: frozen,
            placeholder: t('questionCustom'), 'aria-label': t('questionCustom'),
            onChange: event => change(index, { selected: multi ? draft.selected : [], custom: event.target.value, skipped: false }),
          }) : null,
          frozen ? null : h('div', { className: 'dsh-comfyui-question-actions' },
            h('button', {
              type: 'button', className: 'dsh-comfyui-question-skip', 'data-action': 'skip',
              onClick: () => change(index, { selected: [], custom: '', skipped: true }),
            }, t('questionSkip'))))
      }),
      locked ? null : h('div', { className: 'dsh-comfyui-question-actions' },
        h('button', { type: 'submit', className: 'dsh-comfyui-question-submit', 'data-action': 'submit', disabled: busy, 'aria-busy': busy ? 'true' : undefined }, t('questionSubmit'))),
      fault === '' ? null : h('p', { className: 'dsh-comfyui-question-fault', role: 'alert' }, fault))
    }

    /**
     * Inline or standalone approval card for a pending DSH tool approval.
     * @param {{ approval: any, args?: any, t: (key: string, params?: any) => string, resolveText?: (value: any) => string }} props
     * @returns {any}
     */
    function ApprovalCard({ approval, args = null, t, resolveText }) {
      const [state, setState] = useState('open')
      const [busy, setBusy] = useState(false)
      const [fault, setFault] = useState('')
      const lockRef = useRef(false)
      useEffect(() => {
        lockRef.current = false
        setState('open')
        setBusy(false)
        setFault('')
      }, [approval])
      if (approval == null) return null
      const resolveTitle = () => {
        const display = approval.displayReason
        if (typeof display === 'string' && display.trim() !== '') return display.trim()
        if (display != null && typeof display === 'object') {
          if (typeof resolveText === 'function') {
            try {
              const resolved = resolveText(display)
              if (typeof resolved === 'string' && resolved.trim() !== '') return resolved.trim()
            } catch {}
          }
          const fallback = display.zh ?? display.en
          if (typeof fallback === 'string' && fallback.trim() !== '') return fallback.trim()
        }
        if (typeof approval.reason === 'string' && approval.reason.trim() !== '') return approval.reason.trim()
        return t('approvalEscalation', { tool: approval.toolName }).replace('{{tool}}', () => approval.toolName)
      }
      const rawArgs = typeof args === 'string'
        ? args.trim()
        : args != null ? toolDetail(args) : ''
      const formattedArgs = rawArgs && !/^\{\s*\}$/u.test(rawArgs) ? prettyDetail(rawArgs) : ''
      const answerable = approval.answerable !== false
      const respond = async decision => {
        if (lockRef.current || state === 'sent' || approval.answerable === false) return
        lockRef.current = true
        setBusy(true)
        setFault('')
        try {
          await approval.answer(decision)
          setState('sent')
        } catch {
          lockRef.current = false
          setState('error')
          setFault(t('approvalUnavailable'))
        } finally {
          setBusy(false)
        }
      }
      return h('div', {
        className: 'dsh-comfyui-approval',
        role: 'group',
        'aria-live': 'assertive',
        'data-state': state,
        'data-call-id': typeof approval.callId === 'string' && approval.callId !== '' ? approval.callId : undefined,
      },
        h('div', { className: 'dsh-comfyui-approval-head' },
          h('strong', null, state === 'sent' ? t('approvalSent') : t('approvalTitle')),
          h('code', { className: 'dsh-comfyui-approval-tool', title: approval.toolName }, approval.toolName),
        ),
        h('p', { className: 'dsh-comfyui-approval-title' }, resolveTitle()),
        formattedArgs !== '' ? h('details', { className: 'dsh-comfyui-approval-args', open: true },
          h('summary', null, t('toolArgs')),
          h('pre', null, formattedArgs),
        ) : null,
        answerable && state !== 'sent' && h('p', { className: 'dsh-comfyui-approval-hint' }, t(formattedArgs ? 'approvalHint' : 'approvalNoArgs')),
        answerable && state !== 'sent' ? h('div', { className: 'dsh-comfyui-approval-actions' },
          h('button', {
            type: 'button',
            className: 'dsh-comfyui-button',
            'data-action': 'reject',
            disabled: busy,
            'aria-busy': busy ? 'true' : undefined,
            onClick: () => { void respond('rejected') },
          }, t('approvalReject')),
          h('button', {
            type: 'button',
            className: 'dsh-comfyui-button',
            'data-primary': 'true',
            'data-action': 'allow',
            disabled: busy,
            'aria-busy': busy ? 'true' : undefined,
            onClick: () => { void respond('allowed-once') },
          }, t('approvalAllow')),
        ) : null,
        fault !== '' ? h('p', { className: 'dsh-comfyui-approval-fault', role: 'alert' }, fault) : null,
      )
    }

    /** @param {{row: DockTranscriptRow, t: (key: string) => string, sessionId?: string | null, asked?: any, approval?: any, resolveText?: (value: any) => string, queueRunning?: boolean, onEditQueue?: ((row: any) => void) | null, onSteerQueue?: ((row: any) => void) | null, onRemoveQueue?: ((row: any) => void) | null}} props */
    function DockRow({ row, t, sessionId = null, asked = null, approval = null, resolveText = undefined, queueRunning = false, onEditQueue = null, onSteerQueue = null, onRemoveQueue = null }) {
      const [expanded, setExpanded] = useState(false)
      const [preview, setPreview] = useState(null)
      const images = row.images?.length ? h(DockImages, { images: row.images, sessionId, t }) : null
      if (row.role === 'turn') {
        const label = dockTurnLabels.get(row.status)
        return h('div', { className: 'dsh-comfyui-dock-note', 'data-role': 'turn', 'data-status': row.status, 'data-tone': row.status === 'aborted' ? 'ok' : 'error' },
          label === undefined ? null : h('strong', null, t(label)),
          row.text === '' ? null : h('div', null, row.text))
      }
      if (row.role === 'tool' && Array.isArray(row.questions) && row.questions.length > 0) {
        return h(QuestionCard, {
          questions: row.questions,
          answers: row.answers ?? null,
          state: row.questionState ?? 'open',
          callId: row.callId ?? null,
          sessionId,
          asked: asked && (typeof asked.callId !== 'string' || asked.callId === '' || asked.callId === row.callId) ? asked : null,
          t,
        })
      }
      if (row.role === 'reasoning') {
        const running = row.status === 'running'
        const summary = dockReasoningSummary(row.text, running)
        return h('div', { className: 'dsh-comfyui-dock-row', 'data-role': 'reasoning', 'data-status': row.status },
          h('div', { className: 'dsh-comfyui-dock-tool', 'data-status': running ? 'running' : 'done' },
            h('button', {
              type: 'button',
              className: 'dsh-comfyui-dock-tool-row',
              title: `${t('dockThink')} · ${t('dockDetails')}`,
              'aria-expanded': expanded,
              onClick: () => setExpanded(value => !value),
            },
              h('span', { className: 'dsh-comfyui-dock-tool-leading', 'aria-hidden': true }, icon(expanded ? 'down' : 'right', 14)),
              h('span', { className: 'dsh-comfyui-dock-tool-title' }, t('dockThink')),
              summary !== '' ? h('span', { className: 'dsh-comfyui-dock-tool-sep', 'aria-hidden': true }) : null,
              summary !== '' ? h('span', { className: 'dsh-comfyui-dock-tool-summary' }, summary) : null,
            ),
            expanded ? h('div', { className: 'dsh-comfyui-dock-think-body' }, renderMarkdown(row.text, t, false)) : null,
          ),
        )
      }
      if (row.role === 'context') {
        const recall = row.recall === true
        const label = typeof row.label === 'string' ? row.label : ''
        const titleText = t(recall ? 'dockContextRecall' : 'dockContextInjection')
        return h('div', { className: 'dsh-comfyui-dock-row', 'data-role': 'context', 'data-recall': recall ? 'true' : undefined },
          h('div', { className: 'dsh-comfyui-dock-tool', 'data-status': 'done' },
            h('button', {
              type: 'button',
              className: 'dsh-comfyui-dock-tool-row',
              title: `${titleText}${label === '' ? '' : ' · ' + label} · ${t('dockDetails')}`,
              'aria-expanded': expanded,
              onClick: () => setExpanded(value => !value),
            },
              h('span', { className: 'dsh-comfyui-dock-tool-leading', 'aria-hidden': true }, icon(expanded ? 'down' : 'right', 14)),
              h('span', { className: 'dsh-comfyui-dock-tool-title' }, titleText),
              label !== '' ? h('span', { className: 'dsh-comfyui-dock-tool-sep', 'aria-hidden': true }) : null,
              label !== '' ? h('span', { className: 'dsh-comfyui-dock-tool-summary' }, label) : null,
            ),
            expanded ? h('div', { className: 'dsh-comfyui-dock-context-body' }, row.text) : null,
          ),
        )
      }
      if (row.role === "tool") {
        const info = describeTool(row, t)
        const title = toolTitle(row, info, t)
        const summary = toolSummary(row)
        const status = t(info.status === 'error' ? 'toolFailed' : info.status === 'done' ? 'toolDone' : 'toolRunning')
        const timing = typeof row.durationMs === 'number' ? formatDuration(row.durationMs) : ''
        const meta = info.status === 'running' ? status : timing
        const detail = summary !== '' || info.status === 'error'
        const body = expanded
          ? h("div", { className: "dsh-comfyui-dock-io" },
            h("div", { className: "dsh-comfyui-dock-io-section" },
              h("span", { className: "dsh-comfyui-dock-io-label" }, t("dockTool")),
              h("code", { className: "dsh-comfyui-dock-io-text" }, `${row.name ?? row.text} · ${status}`)),
            typeof row.args === "string"
              ? h("div", { className: "dsh-comfyui-dock-io-section" },
                h("span", { className: "dsh-comfyui-dock-io-label" }, t("toolArgs")),
                h("pre", { className: "dsh-comfyui-dock-io-text" }, prettyDetail(row.args)))
              : null,
            typeof row.result === "string"
              ? h("div", { className: "dsh-comfyui-dock-io-section" },
                h("span", { className: "dsh-comfyui-dock-io-label" }, t(info.status === 'error' ? 'dockError' : 'toolResult')),
                h("pre", { className: "dsh-comfyui-dock-io-text", "data-error": info.status === 'error' ? 'true' : undefined }, prettyDetail(row.result)))
              : null)
          : null
        return h("div", { className: "dsh-comfyui-dock-row", "data-role": "tool", "data-status": info.status },
          h("div", { className: "dsh-comfyui-dock-tool", "data-status": info.status },
            h("button", {
              type: "button",
              className: "dsh-comfyui-dock-tool-row",
              title: `${title} · ${status} · ${t('dockDetails')}`,
              "aria-expanded": expanded,
              onClick: () => setExpanded(value => !value),
            },
              h('span', { className: 'dsh-comfyui-dock-tool-leading', 'aria-hidden': true }, icon(expanded ? 'down' : 'right', 14)),
              h('span', { className: 'dsh-comfyui-dock-tool-title' }, title),
              detail ? h('span', { className: 'dsh-comfyui-dock-tool-sep', 'aria-hidden': true }) : null,
              detail ? h('span', { className: 'dsh-comfyui-dock-tool-summary' }, summary !== '' ? summary : status) : null,
              meta !== '' ? h('span', { className: 'dsh-comfyui-dock-tool-meta', 'aria-label': status }, meta) : null,
            ),
            images,
            info.changes.length ? h('div', { className: 'dsh-comfyui-dock-diff' }, t('dockOverrides'),
              info.changes.slice(0, expanded ? undefined : 3).map((change, index) => h('div', { key: index },
                h('code', null, `#${change.nodeId} ${change.field}`), ' ', h('del', null, JSON.stringify(change.from)), ' → ', h('ins', null, JSON.stringify(change.to))))) : null,
            body,
          ),
          approval && typeof row.callId === 'string' && row.callId === approval.callId
            ? h(ApprovalCard, { key: approval.key, approval, args: row.args ?? approval.args ?? approval.arguments ?? null, t, resolveText })
            : null)
      }
      const stamp = typeof row.at === "number" ? formatClock(row.at) : ""
      const tokens = typeof row.tokens === "number" ? t("tokens").replace("{{count}}", String(row.tokens)) : ""
      return h("div", { className: "dsh-comfyui-dock-row", "data-role": row.role, 'data-status': row.status },
        h('div', { className: 'dsh-comfyui-dock-msg', onClick: event => {
          const image = event.target
          if (image.matches?.('img.dsh-comfyui-md-image')) setPreview({ src: image.src, name: image.alt })
        } }, row.text ? renderMarkdown(row.text, t, row.role === 'user') : null, images),
        preview ? h(MediaPreview, { ...preview, onClose: () => setPreview(null), t }) : null,
        h("div", { className: "dsh-comfyui-dock-meta" },
          stamp.length > 0 ? h("span", null, stamp) : null,
          tokens.length > 0 ? h("span", null, tokens) : null,
          row.status === 'queued' ? h('span', null, t('assistantQueued')) : null,
          row.status === 'steering' ? h('span', null, t('assistantSteering')) : null,
          row.status === 'sending' ? h('span', null, t('assistantSending')) : null,
          (row.status === 'queued' || row.status === 'steering') && row.messageId && (onEditQueue || onRemoveQueue)
            ? h('span', { className: 'dsh-comfyui-dock-queue-actions' },
              onEditQueue
                ? h('button', { type: 'button', className: 'dsh-comfyui-dock-queue-action', onClick: () => onEditQueue(row) }, t('dockQueueEdit'))
                : null,
              row.status === 'queued' && onSteerQueue
                ? h('button', {
                  type: 'button',
                  className: 'dsh-comfyui-dock-queue-action',
                  disabled: !queueRunning,
                  title: queueRunning ? undefined : t('assistantSteerUnavailable'),
                  onClick: () => onSteerQueue(row),
                }, t('dockQueueSteer'))
                : null,
              onRemoveQueue
                ? h('button', { type: 'button', className: 'dsh-comfyui-dock-queue-action', onClick: () => onRemoveQueue(row) }, t('dockQueueRemove'))
                : null)
            : null,
          row.role === "assistant" && row.status !== 'streaming' ? h(CopyRow, { text: row.text, t }) : null))
    }

    // Committed rows keep their identity across stream frames. Re-render only
    // the live message, a changed receipt or a question with a new snapshot.
    const TranscriptRow = typeof React.memo === 'function' ? React.memo(DockRow) : DockRow

    /** Some IMEs end composition just before the confirming keydown.
     * @param {{isComposing?: boolean, keyCode?: number}} event @returns {boolean} */
    function isComposingKey(event) {
      return event.isComposing === true || event.keyCode === 229
    }

    /**
     * The session's composer. A line is admitted to the desk session, not answered here.
     * @param {{ t: (key: string) => string, sessionId: string | null, context?: string | null, open: boolean, floating: boolean, width: number | undefined, carry: { text: string, message: string } | null, draftRef: { current: ((text: string) => void) | null }, followRef: {current: ((id: string) => boolean) | null}, onSession: (sessionId: string, carry?: { text: string, message: string }) => void, onClose?: () => void, onApprovalChange: (pending: boolean) => void, assistantRef?: { current: { running: boolean, stop: (() => Promise<void>) | null } | null } | null, interruptHint?: boolean, onDismissInterruptHint?: () => void }} props - the dock's session and layout controls.
     * @returns {any} the column.
     */
    function AssistantDock({ t, sessionId, context, open, floating, width, carry, onSession, onClose, draftRef, followRef, assistantRef, onApprovalChange, interruptHint = false, onDismissInterruptHint }) {
      /** @type {[DockView, (view: DockView) => void]} */
      const [view, setView] = useState(() => dockView(createDockHistory().read(), null, false))
      /** @type {[DockSubmission[], (update: (items: DockSubmission[]) => DockSubmission[]) => void]} */
      const [pending, setPending] = useState([])
      const [draft, setDraft] = useState(carry?.text ?? '')
      const [attachment, setAttachment] = useState(null)
      const [attaching, setAttaching] = useState(false)
      const [stopping, setStopping] = useState(false)
      const [canStop, setCanStop] = useState(false)
      const contentRef = useRef(null)
      const following = useRef(true)
      /** Scroll position kept while "Load earlier" prepends an older page. */
      const olderAnchor = useRef(/** @type {null | { top: number, height: number, count: number, first: string | null }} */ (null))
      const [otherSession, setOtherSession] = useState(null)
      const [busy, setBusy] = useState(false)
      /** @type {[null | { message: string, text: string, requestId?: string, mode?: 'queue' | 'steer' }, any]} */
      const [error, setError] = useState(carry === null ? null : { message: carry.message, text: '' })
      /** DSH's `busyEnter` preference (queue or steer while a turn runs), read live from the Host. */
      const [busyEnter, setBusyEnter] = useState(/** @type {'queue' | 'steer'} */ (DEFAULT_BUSY_ENTER))
      /** DSH's own input machine for this session, when the host exposes it. */
      const [native, setNative] = useState(/** @type {null | { sessionId: string, input: any, session: any }} */ (null))
      /** Lines the native session reports as accepted but not yet in the transcript. */
      const [nativePending, setNativePending] = useState(/** @type {{ id: string, text: string, status: string }[]} */ ([]))
      const [inputBusy, setInputBusy] = useState(false)
      /** Native input machine's phase (`plain` while the shell holds a plain draft). */
      const [inputPhase, setInputPhase] = useState('plain')
      /** Whether an older page is in flight behind the "Load earlier" button. */
      const [olderBusy, setOlderBusy] = useState(false)
      /** Whether the log follows new turns; a reader who scrolled up keeps their place. */
      const [stick, setStick] = useState(true)
      /** Which menu is open: null, "model", or "preset". */
      const [menu, setMenu] = useState(null)
      /** ModelSelect's three panes: root rows, model list, or effort list. */
      const [modelPane, setModelPane] = useState('root')
      const [modelQuery, setModelQuery] = useState('')
      const [modelHighlight, setModelHighlight] = useState(0)
      const modelMenuRef = useRef(/** @type {HTMLDivElement | null} */ (null))
      const searchInputRef = useRef(/** @type {HTMLInputElement | null} */ (null))
      const modelCellRef = useRef(/** @type {HTMLButtonElement | null} */ (null))
      const effortCellRef = useRef(/** @type {HTMLButtonElement | null} */ (null))
      /** Full access waits for the same confirmation the native picker shows. */
      const [confirmPreset, setConfirmPreset] = useState(null)
      /** The model catalog and permission presets the menu offers. */
      const [options, setOptions] = useState(null)
      const [menuBusy, setMenuBusy] = useState(false)
      const [menuError, setMenuError] = useState("")
      /** What the last command answered: the only place its outcome is visible. */
      const [note, setNote] = useState(
        /** @type {{ tone: 'ok' | 'error', text: string } | null} */ (null),
      )
      useEffect(() => {
        if (note === null) return undefined
        const timer = setTimeout(() => setNote(null), 6000)
        return () => clearTimeout(timer)
      }, [note])
      const [questionLive, setQuestionLive] = useState(null)
      const [approvalLive, setApprovalLive] = useState(null)
      useEffect(() => { onApprovalChange?.(approvalLive != null) }, [approvalLive, onApprovalChange])
      const [questionTick, setQuestionTick] = useState(0)
      useEffect(() => {
        if (sessionId === null) return undefined
        let ui = null
        try { ui = deskCtx === null ? null : deskCtx.get('uiSession') } catch { ui = null }
        const source = questionFeed(ui)
        if (source === null) return undefined
        const read = () => {
          let map = null
          try { map = source.getSnapshot() } catch { map = null }
          const entry = questionEntry(typeof map?.get === 'function' ? map.get(sessionId) : null)
          setQuestionLive(questionInteraction(entry, sessionId))
          setApprovalLive(approvalInteraction(entry, sessionId))
        }
        read()
        return source.subscribe(read)
      }, [sessionId, open])
      useEffect(() => {
        if (typeof questionLive?.subscribe !== 'function') return undefined
        return questionLive.subscribe(() => setQuestionTick(value => value + 1))
      }, [questionLive])
      const logRef = useRef(null)
      const inputRef = useRef(/** @type {HTMLTextAreaElement | null} */ (null))
      useLayoutEffect(() => {
        if (floating) inputRef.current?.focus({ preventScroll: true })
      }, [floating])
      useLayoutEffect(() => {
        draftRef.current = text => {
          setDraft(current => current ? `${current}\n${text}` : text)
          requestAnimationFrame(() => {
            const field = inputRef.current
            if (!field) return
            field.focus({ preventScroll: true })
            field.setSelectionRange(field.value.length, field.value.length)
            field.scrollTop = field.scrollHeight
          })
        }
        return () => { draftRef.current = null }
      }, [draftRef])
      useLayoutEffect(() => {
        const field = inputRef.current
        if (field === null) return
        field.style.overflowY = 'hidden'
        field.style.height = 'auto'
        field.style.height = `${field.scrollHeight}px`
        field.style.overflowY = ''
      }, [draft, open, width])
      /** Which row of the `/` menu is highlighted, and whether Esc closed it. */
      const [slashIndex, setSlashIndex] = useState(0)
      const [slashDismissed, setSlashDismissed] = useState(false)
      const held = useRef({ model: null, preset: null })
      const follow = useRef(null)
      const busyRef = useRef(false)
      busyRef.current = busy
      const sentText = useRef('')
      const sentMode = useRef(/** @type {'queue' | 'steer'} */ ('queue'))
      const lastNotice = useRef(0)
      // Bumped when the session prop changes, so a frame already in flight from
      // the previous follow cannot publish into the next conversation.
      const epoch = useRef(0)
      // Drop the previous session's rows before paint. The first id arrives
      // with nothing local to discard; a later switch must not keep it, and a
      // carried draft is the line the session change failed to admit.
      const [boundSession, setBoundSession] = useState(sessionId)
      // Both focus and the desk watcher can discover a change in another tab.
      useLayoutEffect(() => {
        followRef.current = id => {
          if (id === sessionId) { setOtherSession(null); return false }
          if (busy) return false
          if (draft.trim() || attachment || attaching) {
            setOtherSession(id)
            return false
          }
          onSession(id)
          return true
        }
        return () => { followRef.current = null }
      }, [busy, draft, attachment, attaching, followRef, onSession, sessionId])
      if (boundSession !== sessionId) {
        const previous = boundSession
        setOtherSession(null)
        setBoundSession(sessionId)
        epoch.current += 1
        held.current = { model: null, preset: null }
        setAttaching(false)
        setStopping(false)
        setOlderBusy(false)
        setOptions(null)
        setNote(null)
        setQuestionLive(null)
        setApprovalLive(null)
        following.current = true
        if (previous !== null) {
          setAttachment(null)
          setView(dockView(createDockHistory().read(), null, false))
          setPending(() => [])
          setBusy(false)
          setInputBusy(false)
          setInputPhase('plain')
          setNative(null)
          setNativePending([])
          setStick(true)
          setSlashDismissed(false)
          setSlashIndex(0)
          setMenu(null)
          setModelPane('root')
          setModelQuery('')
          setConfirmPreset(null)
          if (carry !== null && carry !== undefined) {
            setDraft(typeof carry.text === 'string' ? carry.text : '')
            setError({ message: typeof carry.message === 'string' ? carry.message : '', text: '' })
          } else {
            setDraft('')
            setError(null)
          }
        }
      }
      useEffect(() => {
        if (sessionId === null) return undefined
        const generation = epoch.current
        const controller = new AbortController()
        const current = () => epoch.current === generation
        let identityProbe = true
        follow.current = watchDesk(sessionId, {
          lookup: () => deskRemote('session'),
          load: async (signal, beforeSeq, window) => {
            const params = new URLSearchParams()
            if (beforeSeq !== undefined) params.set('beforeSeq', String(beforeSeq))
            if (window !== undefined && typeof window.maxMessages === 'number') params.set('maxMessages', String(window.maxMessages))
            const query = params.toString()
            const url = query === '' ? DESK_TRANSCRIPT_URL : `${DESK_TRANSCRIPT_URL}?${query}`
            return (await fetch(url, { signal })).json()
          },
          publish: next => { if (current()) setView(next) },
          adopt: id => {
            if (!current() || busyRef.current) return false
            return followRef.current?.(id) ?? false
          },
          // `?current=1` reads the bound id. `current: true` marks a Host that
          // does not resume an agent for that read. An older answer stops the
          // poll; focus and a chat 409 still notice a switch.
          identify: async signal => {
            if (identityProbe === false) return null
            const body = await (await fetch(DESK_URL + '?current=1', { signal })).json()
            if (body?.current !== true) {
              identityProbe = false
              return null
            }
            return body?.ok === true && typeof body.sessionId === 'string' ? body.sessionId : null
          },
        }, controller.signal)
        return () => controller.abort()
      }, [sessionId, onSession])
      const loadOlderPage = useCallback(async () => {
        if (olderBusy) return
        const generation = epoch.current
        const log = logRef.current
        const wasFollowing = following.current
        // Prepending rows must keep the reader on the same line: remember the
        // scroll offset and restore it once the older page has been laid out.
        olderAnchor.current = log === null ? null : {
          top: log.scrollTop, height: log.scrollHeight, count: view.rows.length,
          first: view.rows.length > 0 ? view.rows[0].id : null,
        }
        following.current = false
        setStick(false)
        setOlderBusy(true)
        let loaded = false
        try { loaded = (await follow.current?.loadOlder?.()) === true }
        finally { if (epoch.current === generation) setOlderBusy(false) }
        // Nothing was paged in: give the reader back the follow state.
        if (!loaded && epoch.current === generation) {
          olderAnchor.current = null
          following.current = wasFollowing
          setStick(wasFollowing)
        }
      }, [olderBusy, view.rows.length])
      // The dock draws its own rows, but when the host exposes DSH's services
      // the native input machine still owns submission, queue edits and cancel.
      // Without them (older hosts, unit tests) every path falls back to HTTP.
      useEffect(() => {
        if (sessionId === null) {
          setNative(null)
          setNativePending([])
          setInputBusy(false)
          return undefined
        }
        const sessions = remoteNamespace(deskCtx, 'sessions')
        const conversation = remoteNamespace(deskCtx, 'conversation')
        if (sessions === null || typeof sessions.retain !== 'function' || typeof conversation?.input?.for !== 'function') {
          setNative(null)
          setNativePending([])
          setInputBusy(false)
          return undefined
        }
        let reference
        try {
          reference = sessions.retain(sessionId, { source: 'comfyuiDesk' })
        } catch {
          setNative(null)
          setNativePending([])
          setInputBusy(false)
          return undefined
        }
        let cancelled = false
        let teardown = () => {}
        const attach = binding => {
          if (cancelled) return
          try {
            const input = conversation.input.for(binding.ctx)
            if (typeof input?.submit !== 'function' || typeof input?.state?.subscribe !== 'function' || typeof input?.notices?.subscribe !== 'function') {
              throw new Error('native input unavailable')
            }
            const session = binding.session
            const publishPending = () => {
              let snapshot = null
              try { snapshot = session.getSnapshot?.() ?? null } catch { snapshot = null }
              const list = Array.isArray(snapshot?.pendingSubmissions) ? snapshot.pendingSubmissions : []
              setNativePending(list.map(item => ({
                id: String(item.requestId),
                text: typeof item.text === 'string' ? item.text : '',
                status: item.placement === 'steering' ? 'steering' : item.placement === 'queued' ? 'queued' : 'sending',
              })))
            }
            const stopState = input.state.subscribe(() => {
              const phase = input.state.getSnapshot()?.phase
              setInputBusy(phase === 'adjudicating' || phase === 'submitting' || phase === 'sending')
              setInputPhase(phase === 'plain' ? 'plain' : String(phase ?? 'plain'))
            })
            lastNotice.current = 0
            const stopNotices = input.notices.subscribe(() => {
              const notice = input.notices.getSnapshot()
              if (!notice || typeof notice.text !== 'string' || notice.seq === lastNotice.current) return
              lastNotice.current = notice.seq
              if (notice.level === 'error') {
                const text = sentText.current
                if (text !== '') setDraft(current => current.trim() === '' || current.trim() === text ? text : current)
                setError({ message: notice.text, text, mode: sentMode.current })
              } else {
                setNote({ tone: 'ok', text: notice.text })
              }
            })
            const stopSession = typeof session?.subscribe === 'function' ? session.subscribe(publishPending) : () => {}
            publishPending()
            teardown = () => {
              try { stopState?.() } catch { /* already unsubscribed */ }
              try { stopNotices?.() } catch { /* already unsubscribed */ }
              try { stopSession?.() } catch { /* already unsubscribed */ }
            }
            setNative({ sessionId, input, session })
            const phase = input.state.getSnapshot?.()?.phase
            setInputBusy(phase === 'adjudicating' || phase === 'submitting' || phase === 'sending')
            setInputPhase(phase === 'plain' ? 'plain' : String(phase ?? 'plain'))
          } catch {
            setNative(null)
            setNativePending([])
            setInputBusy(false)
            setInputPhase('plain')
          }
        }
        const fail = () => {
          if (cancelled) return
          setNative(null)
          setNativePending([])
          setInputBusy(false)
        }
        const ready = reference?.ready
        if (ready && typeof ready.then === 'function') ready.then(attach, fail)
        else if (reference?.binding) attach(reference.binding)
        else fail()
        return () => {
          cancelled = true
          teardown()
          try { reference?.release?.() } catch { /* already released */ }
          setNative(null)
          setNativePending([])
          setInputBusy(false)
          setInputPhase('plain')
        }
      }, [sessionId])
      const activeNative = native !== null && native.sessionId === sessionId ? native : null
      const steerable = view.running === true
      const pendingVisible = item => !view.observed.has(item.id) && !view.queue.some(row => row.rpcId === item.id)
      useEffect(() => {
        setPending(current => current.some(item => !pendingVisible(item)) ? current.filter(pendingVisible) : current)
      }, [view])
      const thinking = !view.reconnecting && view.running && questionLive == null && approvalLive == null
      const workingTool = view.rows.at(-1)?.status === 'running'
      useEffect(() => {
        const nativeStop = activeNative !== null && typeof activeNative.session?.cancel === 'function'
        if (view.running) setCanStop(typeof deskRemote('session')?.cancel === 'function' || nativeStop)
        else setCanStop(false)
      }, [view.running, sessionId, open, view.reconnecting, activeNative])
      useLayoutEffect(() => {
        const log = logRef.current
        if (!log || !open || !stick) return undefined
        const followBottom = () => { if (following.current) log.scrollTop = log.scrollHeight }
        followBottom()
        if (typeof ResizeObserver === 'undefined') return undefined
        const observer = new ResizeObserver(followBottom)
        observer.observe(log)
        observer.observe(contentRef.current)
        return () => observer.disconnect()
      }, [open, stick, sessionId])
      useLayoutEffect(() => {
        const log = logRef.current
        const anchor = olderAnchor.current
        if (anchor !== null) {
          const first = view.rows.length > 0 ? view.rows[0].id : null
          if (first === anchor.first && view.rows.length <= anchor.count) {
            // The older page has not arrived yet: a pending row or a status
            // change must not consume the anchor meant for the prepend.
            return
          }
          olderAnchor.current = null
          if (first !== anchor.first && view.rows.length > anchor.count && log !== null) {
            log.scrollTop = anchor.top + (log.scrollHeight - anchor.height)
          }
          return
        }
        if (log && following.current) log.scrollTop = log.scrollHeight
      }, [view, pending, questionLive, approvalLive])
      useLayoutEffect(() => {
        if (open && approvalLive) logRef.current?.querySelector('.dsh-comfyui-approval')?.scrollIntoView({ block: 'nearest' })
      }, [open, approvalLive])
      const onScroll = event => {
        const log = event.currentTarget
        following.current = log.scrollHeight - log.scrollTop - log.clientHeight < 24
        setStick(following.current)
      }
      const jumpToLatest = () => {
        const log = logRef.current
        following.current = true
        if (log !== null) log.scrollTop = log.scrollHeight
        setStick(true)
      }
      /**
       * Admit one line to the desk session.
       * @param {string} message - the trimmed text.
       * @param {{ retry?: boolean, requestId?: string, mode?: 'queue' | 'steer', source?: 'enter' | 'click' }} [options] - retries keep the draft and request identity.
       * @returns {Promise<void>}
       */
      const admit = useCallback(async (message, options = /** @type {{ retry?: boolean, requestId?: string, mode?: 'queue' | 'steer', source?: 'enter' | 'click' }} */ ({})) => {
        const { retry = false, requestId, mode: requestedMode, source = 'enter' } = options
        const generation = epoch.current
        const current = () => epoch.current === generation
        if (busy || inputBusy || message.length === 0) return
        if (sessionId === null) {
          setError({ message: t('assistantClosed'), text: message })
          return
        }
        // A line that starts with a slash is a command, not a prompt: the same
        // rule the native composer follows. Running it here is also what makes
        // the menu's claim rows work — they only put `/<name> ` in the composer.
        if (message.trim().startsWith('/')) {
          const commands = deskRemote('commands')
          if (commands === null) {
            setError({ message: t('commandFailed'), text: message })
            return
          }
          setBusy(true)
          setError(null)
          if (!retry) setDraft('')
          const result = await remoteCall(() => commands.execute(sessionId, message.trim(), []))
          if (!current()) return
          setBusy(false)
          const outcome = commandOutcome(result)
          if (outcome !== null) setNote(outcome)
          else {
            setError({ message: result?.error?.message ?? t('commandFailed'), text: message })
            setDraft(value => value || message)
          }
          void follow.current?.refresh()
          return
        }
        const mode = requestedMode === 'steer' && steerable ? 'steer' : 'queue'
        // When DSH's input machine is attached it owns the turn; the dock only
        // hands it the line. The shell is shared with the native composer, so
        // touch it only while it holds nothing the user owns: a plain phase,
        // no attachments, and an empty draft (or the same line on retry).
        let shellDraft = null
        if (activeNative !== null) {
          try {
            const shell = activeNative.input.state.getSnapshot?.()
            if (shell?.phase === 'plain' && (shell.attachmentIds?.length ?? 0) === 0
              && (shell.draft === '' || shell.draft === message)) shellDraft = shell.draft
          } catch { shellDraft = null }
        }
        if (activeNative !== null && shellDraft !== null) {
          sentText.current = message
          sentMode.current = mode
          let submitted = false
          try {
            if (shellDraft !== message) activeNative.input.setDraft(message)
            const ready = activeNative.input.state.getSnapshot?.()
            if (ready?.phase === 'plain' && ready?.draft === message && (ready?.attachmentIds?.length ?? 0) === 0) {
              activeNative.input.submit(mode, source)
              submitted = true
            }
          } catch {
            // Fall through to the HTTP bridge: the native machine refused the line.
          }
          if (submitted) {
            if (!retry) { setDraft(''); setAttachment(null) }
            else setDraft(value => value.trim() === message ? '' : value)
            setError(null)
            following.current = true
            setStick(true)
            void follow.current?.refresh()
            return
          }
          // Put back only what this attempt changed: shellDraft is '' here.
          if (shellDraft !== message) {
            try { activeNative.input.setDraft(shellDraft) } catch { /* best effort */ }
          }
        }
        const id = requestId ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
        const failed = detail => {
          setPending(current => current.filter(item => item.id !== id))
          setDraft(current => current === '' ? message : current)
          setError({ message: detail || t('assistantFailed'), text: message, requestId: id, mode })
        }
        setBusy(true)
        setError(null)
        following.current = true
        setStick(true)
        setPending(current => [...current, { id, text: message, accepted: false }])
        if (!retry) { setDraft(''); setAttachment(null) }
        else setDraft(value => value.trim() === message ? '' : value)
        try {
          const response = await fetch(DESK_CHAT_URL, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ message, sessionId, requestId: id, mode }),
          })
          if (!current()) return
          const body = await response.json().catch(() => null)
          if (!current()) return
          if (response.status === 409 && typeof body?.sessionId === 'string' && body.sessionId !== sessionId) {
            setPending(current => current.filter(item => item.id !== id))
            setDraft(current => current === '' ? message : current)
            setError({ message: t('assistantSessionChanged'), text: '', mode })
            if (inputRef.current?.value?.trim()) {
              setError(null)
              setOtherSession(body.sessionId)
            } else onSession(body.sessionId, { text: message, message: t('assistantSessionChanged') })
          } else if (body?.ok !== true) {
            failed(typeof body?.error === 'string' ? body.error : '')
          } else {
            setPending(current => current.map(item => item.id === id ? { ...item, accepted: true } : item))
            void follow.current?.refresh()
          }
        } catch {
          if (current()) failed('')
        } finally {
          if (current()) setBusy(false)
        }
      }, [activeNative, busy, inputBusy, onSession, sessionId, steerable, t])
      const remoteCall = async fn => {
        try {
          return await fn()
        } catch {
          return null
        }
      }
      const queueUpdate = useCallback(async (itemId, action) => {
        if (activeNative !== null && typeof activeNative.session?.updateQueue === 'function') {
          return remoteCall(() => activeNative.session.updateQueue(itemId, action))
        }
        const remote = deskRemote('session')
        if (remote === null || typeof remote.updateQueue !== 'function') return null
        return remoteCall(() => remote.updateQueue({ sessionId, itemId, action }))
      }, [activeNative, sessionId])
      const queueFailure = reply => {
        const code = reply?.error?.code
        if (code === 'session/queue-item-not-found') { void follow.current?.refresh(); return }
        if (code === 'session/steer-unavailable') {
          setNote({ tone: 'error', text: t('assistantSteerUnavailable') })
          void follow.current?.refresh()
          return
        }
        setError({ message: reply?.error?.message || t('dockQueueFailed'), text: '' })
      }
      const runQueueAction = useCallback(async (row, action, onDone) => {
        if (!row?.messageId) return
        const generation = epoch.current
        const reply = await queueUpdate(row.messageId, action)
        if (generation !== epoch.current) return
        if (reply?.ok !== true) { queueFailure(reply); return }
        if (onDone) onDone(row)
        else void follow.current?.refresh()
      }, [queueUpdate, t])
      const editQueueRow = useCallback(row => runQueueAction(row, { kind: 'remove' }, edited => {
        const text = typeof edited.text === 'string' ? edited.text : ''
        setDraft(current => current.trim() === '' ? text : `${current.trimEnd()}\n${text}`)
        setError(null)
        requestAnimationFrame(() => inputRef.current?.focus())
      }), [runQueueAction])
      const steerQueueRow = useCallback(async row => {
        await runQueueAction(row, { kind: 'steer' })
      }, [runQueueAction])
      const removeQueueRow = useCallback(async row => {
        await runQueueAction(row, { kind: 'remove' })
      }, [runQueueAction])
      const loadOptions = useCallback(async () => {
        const generation = epoch.current
        const session = deskRemote('session')
        const models = deskRemote('models')
        const presets = deskRemote('permissionPresets')
        const commands = deskRemote('commands')
        // Older DSH clients expose the catalog on the session namespace.
        const catalog = await remoteCall(() => models === null ? session?.modelCatalog() : models.catalog())
        const presetCatalog = presets === null ? null : await remoteCall(() => presets.catalog())
        const listed = sessionId === null || commands === null ? null : await remoteCall(() => commands.list(sessionId))
        // The catalog has no "current". The session projection does: `permissions`
        // is `{ currentValue }`, and `modelSelection` is the provider and model.
        const projected = session === null || sessionId === null
          ? null
          : await remoteCall(() => session.projections({ sessionId }))
        if (generation !== epoch.current) return
        const values = projected?.ok === true && projected.value?.kind === 'sequenced'
          ? projected.value.values
          : null
        const projectedModel = resolveProjectedModel(values?.modelSelection)
        let model = projectedModel !== null
          ? projectedModel
          : (catalog?.ok === true ? catalog.value?.default ?? null : null)
        const heldModel = held.current.model
        if (heldModel !== null) {
          const same = model?.provider === heldModel.provider && model?.model === heldModel.model
            && (model?.reasoningEffort ?? undefined) === (heldModel.reasoningEffort ?? undefined)
          if (same) held.current.model = null
          else model = heldModel
        }
        let preset = typeof values?.permissions?.currentValue === 'string' ? values.permissions.currentValue : null
        if (held.current.preset !== null) {
          if (preset === held.current.preset) held.current.preset = null
          else preset = held.current.preset
        }
        setOptions({
          models: catalog?.ok === true && Array.isArray(catalog.value?.groups) ? catalog.value.groups : [],
          model,
          modelFailed: catalog === null || catalog.ok !== true,
          presets: presetCatalog?.ok === true && Array.isArray(presetCatalog.value?.options) ? presetCatalog.value.options : [],
          preset,
          presetFailed: presetCatalog === null || presetCatalog.ok !== true,
          commands: listed?.ok === true && Array.isArray(listed.value) ? listed.value : [],
        })
      }, [sessionId])
      /**
       * Put a command that takes an argument into the composer, the way the
       * native menu does: the reader finishes the line and sends it.
       * @param {string} name - the command name without its slash.
       * @returns {void}
       */
      const claimCommand = name => {
        setDraft('/' + name + ' ')
        setSlashDismissed(true)
        setMenuError('')
        // The argument is the next thing typed, so the field takes the keyboard.
        setTimeout(() => inputRef.current?.focus(), 0)
      }

      /**
       * Take one row of the `/` menu: finish the line, or run what needs no
       * argument.
       * @param {CommandRow} row - the row that was chosen.
       * @returns {void}
       */
      const pickCommand = row => {
        setSlashDismissed(true)
        setSlashIndex(0)
        setMenuError('')
        if (row.action === 'claim') {
          claimCommand(row.name)
          return
        }
        runCommand('/' + row.name)
      }
      /**
       * Render one choice's result.
       * @param {any} result - the remote's `{ ok, value }`.
       * @param {'menu' | 'note' | 'stay'} where - a picker keeps its list open and reports
       *   inside it; a command that ran has closed its menu, so its answer and
       *   its refusal belong on the column's own line.
       * @returns {void}
       */
      const finishOption = (result, where = 'menu') => {
        if (result === null || result.ok !== true) {
          const message = result?.error?.message
          const text = typeof message === 'string' && message.length > 0 ? message : t('optionFailed')
          if (where === 'note') setNote({ tone: 'error', text })
          else setMenuError(text)
          return
        }
        // The menu closes on success, so the command's answer has to live
        // outside it or the reader sees a menu vanish and nothing else.
        const outcome = commandOutcome(result)
        if (outcome !== null) setNote(outcome)
        if (where !== 'stay') setMenu(null)
        void loadOptions()
      }
      const chooseModel = (provider, model, reasoningEffort = undefined, keepMenuOpen = false) => {
        setMenuBusy(true)
        setMenuError("")
        const session = deskRemote('session')
        if (session === null || sessionId === null) {
          setMenuBusy(false)
          finishOption(null)
          return
        }
        void remoteCall(() => session.selectModel({
          sessionId, provider, model,
          ...(typeof reasoningEffort === 'string' && reasoningEffort !== '' ? { reasoningEffort } : {}),
        }))
          .then(result => {
            const selected = result?.ok === true ? (result.value?.selected ?? { provider, model }) : null
            if (selected !== null && typeof selected.provider === 'string') {
              held.current.model = selected
              setOptions(current => current === null ? current : { ...current, model: selected, modelFailed: false })
            }
            finishOption(result, keepMenuOpen ? 'stay' : 'menu')
            if (result?.ok === true && !keepMenuOpen) inputRef.current?.focus({ preventScroll: true })
          })
          .finally(() => setMenuBusy(false))
      }
      const selectedModelEntry = () => {
        if (options?.model == null) return null
        for (const group of options.models) {
          if (group?.id !== options.model.provider || !Array.isArray(group.models)) continue
          const entry = group.models.find(item => item?.id === options.model.model)
          if (entry) return entry
        }
        return null
      }
      const effortChoices = () => {
        if (options?.model == null) return []
        return modelEffortChoices(selectedModelEntry(), String(options.model.provider), t)
      }
      const selectedModelName = () => {
        if (options?.model == null) return t('model')
        const entry = selectedModelEntry()
        return typeof entry?.name === 'string' && entry.name !== '' ? entry.name : String(options.model.model)
      }
      /**
       * DSH's ModelSelect trigger effort text: raw catalog effort `name`
       * (Off/Low/High/Max) or `Default` when the provider declares none.
       */
      const currentEffortText = () => {
        const entry = selectedModelEntry()
        if (entry === null) return undefined
        if (entry.reasoning === undefined) return options?.model?.reasoningEffort
        const effective = currentEffortId()
        if (effective === undefined) return t('effortDefault')
        const match = (entry.reasoning.efforts ?? []).find(level => level?.id === effective)
        return typeof match?.name === 'string' && match.name !== '' ? match.name : String(effective)
      }
      const currentEffortId = () => {
        const entry = selectedModelEntry()
        return options?.model?.reasoningEffort ?? entry?.reasoning?.defaultEffort
      }
      const chooseEffort = effortId => {
        if (options?.model == null) return
        // Same level DSH is already on closes without a round trip; a new level
        // selects with that effort and closes on ok, like ModelSelect.chooseEffort.
        if (currentEffortId() === effortId) {
          setMenu(null)
          inputRef.current?.focus({ preventScroll: true })
          return
        }
        chooseModel(options.model.provider, options.model.model, effortId, false)
      }
      const chooseModelEntry = (provider, model) => {
        if (options?.model != null && options.model.provider === provider && options.model.model === model) {
          setMenu(null)
          inputRef.current?.focus({ preventScroll: true })
          return
        }
        // ModelSelect passes no reasoningEffort when switching models: the new
        // model's default effort applies.
        chooseModel(provider, model, undefined, false)
      }
      const openModelMenu = () => {
        setOptions(null)
        void loadOptions()
        setModelPane('root')
        setModelQuery('')
        setModelHighlight(0)
        setMenu('model')
      }
      const closeModelMenu = focusInput => {
        setMenu(null)
        setModelPane('root')
        setModelQuery('')
        setModelHighlight(0)
        if (focusInput) inputRef.current?.focus({ preventScroll: true })
      }
      const drillModelPane = next => {
        setModelPane(next)
        setModelQuery('')
        setModelHighlight(0)
        requestAnimationFrame(() => {
          const container = modelMenuRef.current
          if (container === null) return
          if (next === 'model' && searchInputRef.current !== null) searchInputRef.current.focus()
          else {
            const checked = container.querySelector('button[role="menuitemradio"][aria-checked="true"]')
              ?? container.querySelector('button[role="menuitemradio"], button[role="menuitem"]')
            checked?.focus()
          }
        })
      }
      const backModelPane = () => {
        if (modelPane === 'root') {
          closeModelMenu(true)
          return
        }
        const previous = modelPane
        setModelPane('root')
        setModelQuery('')
        setModelHighlight(0)
        requestAnimationFrame(() => (previous === 'model' ? modelCellRef.current : effortCellRef.current)?.focus())
      }
      const choosePreset = value => {
        setMenuBusy(true)
        setMenuError("")
        const commands = deskRemote('commands')
        // The native picker submits `/permission <preset>`. There is no
        // `permissionPresets.set`. An unknown name comes back as `ok` with no value.
        if (commands === null || sessionId === null || !/^[A-Za-z0-9_-]+$/u.test(value)) {
          setMenuBusy(false)
          finishOption(null)
          return
        }
        void remoteCall(() => commands.execute(sessionId, '/permission ' + value, []))
          .then(result => {
            const failed = result === null || result.ok !== true || result.value === undefined
            if (!failed) {
              held.current.preset = value
              setOptions(current => current === null ? current : { ...current, preset: value })
            }
            finishOption(failed ? { ok: false, error: { message: result?.error?.message || t('optionFailed') } } : result)
          })
          .finally(() => setMenuBusy(false))
      }
      const runCommand = command => {
        setMenuBusy(true)
        setMenuError("")
        const commands = deskRemote('commands')
        if (commands === null || sessionId === null) {
          setMenuBusy(false)
          finishOption(null)
          return
        }
        void remoteCall(() => commands.execute(sessionId, command, []))
          .then(result => finishOption(result, 'note'))
          .finally(() => setMenuBusy(false))
      }
      /**
       * The three modes the native permission picker shows, in its order.
       * Anything else the catalog returns (auto, custom) keeps the host's own name.
       */
      const PERMISSION_MODES = [
        ['read-only', 'preset.readOnly', 'preset.readOnlyDetail'],
        ['workspace-write', 'preset.workspaceWrite', 'preset.workspaceWriteDetail'],
        ['danger-full-access', 'preset.fullAccess', 'preset.fullAccessDetail'],
      ]
      const permissionCopy = option => {
        const known = PERMISSION_MODES.find(([value]) => value === option?.value)
        if (known !== undefined) return { label: t(known[1]), detail: t(known[2]) }
        const name = typeof option?.name === 'string' && option.name.length > 0 ? option.name : String(option?.value ?? '')
        const detail = typeof option?.description === 'string' ? option.description : ''
        return { label: name, detail }
      }
      const orderedPresets = presets => {
        const known = []
        const rest = []
        for (const option of presets) {
          const index = PERMISSION_MODES.findIndex(([value]) => value === option?.value)
          if (index >= 0) known[index] = option
          else rest.push(option)
        }
        return [...known.filter(option => option !== undefined), ...rest]
      }
      const presetLabel = () => {
        if (options === null || typeof options.preset !== 'string') return ''
        const found = options.presets.find(item => item?.value === options.preset)
        if (found === undefined) return permissionCopy({ value: options.preset, name: options.preset }).label
        return permissionCopy(found).label
      }
      const menuRow = (key, label, active, onClick) => h('button', {
        key,
        type: "button",
        className: "dsh-comfyui-dock-menu-item",
        "data-active": active,
        disabled: menuBusy,
        onClick,
      }, label)
      /**
       * One command row: its glyph, its name, and what it does.
       * @param {CommandRow} row - the row's face.
       * @returns {any} the button.
       */
      const menuCommand = (row, selected) => h('button', {
        key: 'c-' + row.name,
        type: 'button',
        role: 'option',
        'aria-selected': selected === true,
        className: 'dsh-comfyui-dock-menu-item',
        'data-more': row.more === true,
        'data-selected': selected === true,
        disabled: menuBusy,
        // The keyboard belongs to the composer: a click must not take it, or the
        // next character would not land in the line being typed.
        onMouseDown: event => event.preventDefault(),
        onClick: () => pickCommand(row),
      },
        row.glyph === null ? null : h('span', { className: 'dsh-comfyui-dock-menu-icon' }, commandGlyph(row.glyph)),
        h('span', { className: 'dsh-comfyui-dock-menu-choice' },
          h('span', { className: 'dsh-comfyui-dock-menu-label' }, row.label),
          row.detail.length > 0 ? h('span', { className: 'dsh-comfyui-dock-menu-detail' }, row.detail) : null))

      const modelCell = (key, ref, label, value, onClick) => h('button', {
        key,
        ref,
        type: 'button',
        role: 'menuitem',
        className: 'dsh-comfyui-dock-menu-cell',
        disabled: menuBusy,
        onClick,
      },
        h('span', { className: 'dsh-comfyui-dock-menu-cell-label' }, label),
        h('span', { className: 'dsh-comfyui-dock-menu-cell-value' }, value),
        h('span', { className: 'dsh-comfyui-dock-menu-cell-chevron', 'aria-hidden': true }, icon('right', 12)))
      const modelOption = (key, label, selected, onClick, extra = {}) => h('button', {
        key,
        type: 'button',
        role: 'menuitemradio',
        'aria-checked': selected ? 'true' : 'false',
        className: 'dsh-comfyui-dock-menu-option',
        'data-highlighted': extra.highlighted === true ? 'true' : undefined,
        title: typeof extra.title === 'string' ? extra.title : undefined,
        disabled: menuBusy,
        onFocus: typeof extra.onFocus === 'function' ? extra.onFocus : undefined,
        onClick,
      },
        h('span', { className: 'dsh-comfyui-dock-menu-option-name' }, label),
        h('span', { className: 'dsh-comfyui-dock-menu-option-check', 'aria-hidden': 'true' }, selected ? icon('check', 14) : null))

      const modelMenuProps = () => {
        if (menu !== 'model') return {}
        return {
          ref: modelMenuRef,
          role: 'menu',
          'aria-label': t('modelMenuAria'),
          onKeyDown: event => {
            if (event.defaultPrevented || isComposingKey(event.nativeEvent)) return
            const target = event.target
            if (event.key === 'Escape') {
              event.preventDefault()
              event.stopPropagation()
              backModelPane()
              return
            }
            if (event.key === 'Tab' && event.shiftKey) {
              event.preventDefault()
              backModelPane()
              return
            }
            const inSearch = target === searchInputRef.current
            const container = modelMenuRef.current
            const radios = container === null ? [] : [...container.querySelectorAll('button[role="menuitem"]:not([disabled]), button[role="menuitemradio"]:not([disabled])')]
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              if (radios.length === 0) return
              event.preventDefault()
              if (inSearch) {
                const choices = modelFilteredChoices()
                if (choices.length === 0) return
                const next = (modelHighlight + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length
                setModelHighlight(next)
                return
              }
              const current = radios.indexOf(target)
              const next = current < 0
                ? (event.key === 'ArrowDown' ? 0 : radios.length - 1)
                : (current + (event.key === 'ArrowDown' ? 1 : -1) + radios.length) % radios.length
              radios[next]?.focus()
              return
            }
            if (inSearch && event.key === 'Enter' && !event.nativeEvent?.isComposing) {
              event.preventDefault()
              const choices = modelFilteredChoices()
              if (choices.length === 0) return
              const choice = choices[Math.min(modelHighlight, choices.length - 1)]
              if (choice) chooseModelEntry(choice.provider, String(choice.model?.id ?? ''))
              return
            }
            // ModelSelect: Tab from the search box picks the highlighted model;
            // with no matches the browser moves focus to the next control.
            if (inSearch && event.key === 'Tab' && event.shiftKey !== true) {
              const choices = modelFilteredChoices()
              if (choices.length === 0) return
              event.preventDefault()
              const choice = choices[Math.min(modelHighlight, choices.length - 1)]
              if (choice) chooseModelEntry(choice.provider, String(choice.model?.id ?? ''))
              return
            }
            if (event.key === 'Tab' && target?.getAttribute?.('role') === 'menuitemradio') {
              event.preventDefault()
              target.click()
            }
          },
        }
      }
      const modelFilteredRows = () => {
        if (options === null) return []
        const needle = modelQuery.trim().toLowerCase()
        return options.models
          .map(group => ({
            group: String(group?.id ?? ''),
            label: typeof group?.name === 'string' ? group.name : String(group?.id ?? ''),
            models: (Array.isArray(group?.models) ? group.models : [])
              .filter(item => needle === '' || String(item?.name ?? item?.id ?? '').toLowerCase().includes(needle)),
          }))
          .filter(group => group.models.length > 0)
      }
      // Flat model list that keeps each model's provider (search selection).
      const modelFilteredChoices = () => modelFilteredRows()
        .flatMap(group => group.models.map(model => ({ provider: group.group, model })))

      const menuRows = () => {
        if (menu === 'model') {
          if (options === null) return [h("p", { key: "load", className: "dsh-comfyui-dock-menu-empty" }, t("loading"))]
          if (options.modelFailed) return [h("p", { key: "fail", className: "dsh-comfyui-dock-menu-empty" }, t("optionsFailed"))]
          const modelLabel = options.model == null ? t('modelTriggerFallback') : selectedModelName()
          const effortText = currentEffortText()
          const efforts = effortChoices()
          if (modelPane === 'root') {
            const rows = [modelCell('cell-model', modelCellRef, t('model'), modelLabel, () => drillModelPane('model'))]
            if (efforts.length > 0 || selectedModelEntry()?.reasoning !== undefined) {
              rows.push(modelCell('cell-effort', effortCellRef, t('effort'), effortText ?? t('effortDefault'), () => drillModelPane('effort')))
            }
            return rows
          }
          if (modelPane === 'effort') {
            const activeEffort = currentEffortId()
            if (efforts.length === 0) return [h('p', { key: 'effort-none', className: 'dsh-comfyui-dock-menu-empty' }, t('effortEmpty'))]
            return efforts.map(item => modelOption(
              'e-' + (item.id ?? 'default'),
              item.label,
              activeEffort === item.id,
              () => chooseEffort(item.id),
            ))
          }
          const totalModels = options.models.reduce((sum, group) => sum + (Array.isArray(group?.models) ? group.models.length : 0), 0)
          const groups = modelFilteredRows()
          let modelIndex = 0
          const rows = []
          if (totalModels > 4) {
            rows.push(h('div', { key: 'model-search', className: 'dsh-comfyui-dock-menu-search' },
              h('input', {
                ref: searchInputRef,
                type: 'text',
                role: 'searchbox',
                className: 'dsh-comfyui-dock-menu-search-input',
                placeholder: t('modelSearch'),
                'aria-label': t('modelSearch'),
                value: modelQuery,
                onChange: event => { setModelQuery(event.target.value); setModelHighlight(0) },
              }),
              modelQuery !== '' ? h('button', {
                type: 'button',
                className: 'dsh-comfyui-dock-menu-search-clear',
                'aria-label': t('searchClear'),
                title: t('searchClear'),
                onClick: () => { setModelQuery(''); searchInputRef.current?.focus() },
              }, icon('clear', 12)) : null))
          }
          for (const group of groups) {
            rows.push(h('p', { key: 'g-' + group.group, className: 'dsh-comfyui-dock-menu-head' }, group.label))
            for (const item of group.models) {
              const modelId = String(item?.id ?? '')
              const active = options.model?.provider === group.group && options.model?.model === item?.id
              const label = typeof item?.name === 'string' && item.name !== '' ? item.name : modelId
              const flatIndex = modelIndex++
              rows.push(modelOption('m-' + group.group + '-' + modelId, label, active, () => chooseModelEntry(group.group, modelId), {
                title: label,
                highlighted: flatIndex === modelHighlight,
                onFocus: () => { if (modelHighlight !== flatIndex) setModelHighlight(flatIndex) },
              }))
            }
          }
          if (groups.length === 0) {
            rows.push(h('p', { key: 'none', className: 'dsh-comfyui-dock-menu-empty' }, totalModels === 0 ? t('modelEmpty') : t('modelSearchEmpty')))
          }
          return rows
        }
        if (menu === 'preset') {
          if (options === null) return [h("p", { key: "load", className: "dsh-comfyui-dock-menu-empty" }, t("loading"))]
          if (options.presetFailed) return [h("p", { key: "fail", className: "dsh-comfyui-dock-menu-empty" }, t("optionsFailed"))]
          if (confirmPreset !== null) {
            return [
              h('p', { key: 'title', className: 'dsh-comfyui-dock-menu-head' }, t('confirmFullTitle')),
              h('p', { key: 'body', className: 'dsh-comfyui-dock-menu-detail' }, t('confirmFullBody')),
              menuRow('cancel', t('confirmCancel'), false, () => setConfirmPreset(null)),
              menuRow('enable', t('confirmFullEnable'), false, () => {
                const value = confirmPreset
                setConfirmPreset(null)
                choosePreset(value)
              }),
            ]
          }
          const rows = orderedPresets(options.presets).map(option => {
            const value = String(option?.value ?? '')
            const copy = permissionCopy(option)
            const label = h('span', { className: 'dsh-comfyui-dock-menu-choice' },
              h('span', null, copy.label),
              copy.detail.length > 0 ? h('span', { className: 'dsh-comfyui-dock-menu-detail' }, copy.detail) : null)
            return menuRow('p-' + value, label, options.preset === option?.value, () => {
              if (value === 'danger-full-access' && options.preset !== value) {
                setConfirmPreset(value)
                return
              }
              choosePreset(value)
            })
          })
          if (rows.length === 0) rows.push(h("p", { key: "none", className: "dsh-comfyui-dock-menu-empty" }, t("optionsEmpty")))
          return rows
        }
        return []
      }
      useEffect(() => {
        if (menu === null) return undefined
        const close = event => {
          const target = event.target
          if (target instanceof Element && target.closest(".dsh-comfyui-dock-menu") !== null) return
          setConfirmPreset(null)
          setMenu(null)
        }
        document.addEventListener("pointerdown", close)
        return () => document.removeEventListener("pointerdown", close)
      }, [menu])
      useEffect(() => {
        // The chips under the log name the current model and preset, so the
        // options are read once on mount as well as when the menu opens.
        void loadOptions()
      }, [loadOptions, sessionId])
      // DSH's InputBar: `busyEnter` is the Host's queue/steer preference, read
      // live from the `conversation.composer.bar` slot's `hooks.busyEnter`.
      useEffect(() => watchBusyEnter(deskCtx, sessionId, setBusyEnter), [sessionId])
      const plainMessageDraft = draft.trim() !== '' && inputPhase === 'plain' && !draft.trimStart().startsWith('/')
      const primarySubmitMode = resolveSubmitMode(busyEnter, steerable, 'enter', steerable)
      // An empty draft cannot hold an open `/` menu, so no separate command-menu check is needed.
      const canSteerQueue = !busy && !inputBusy && !attaching && !attachment
        && draft.trim() === '' && steerable && view.queue.length > 0
      const steerAllQueued = useCallback(async () => {
        if (!steerable || draft.trim() !== '') return
        // Native DSH shell exposes `input.steerQueue()` (hub steers inbox next-turn).
        if (activeNative !== null && typeof activeNative.input?.steerQueue === 'function') {
          try { activeNative.input.steerQueue(); return } catch { /* fall back to per-item updates */ }
        }
        const queued = view.queue.filter(row => row.status === 'queued' && row.messageId)
        if (queued.length === 0) return
        const generation = epoch.current
        for (const row of queued) {
          const reply = await queueUpdate(row.messageId, { kind: 'steer' })
          if (generation !== epoch.current) return
          if (reply?.ok !== true) {
            const code = reply?.error?.code
            if (code === 'session/steer-unavailable' || code === 'session/queue-item-not-found') return
            setNote({ tone: 'error', text: t('queueSteerFailed') })
            return
          }
        }
        void follow.current?.refresh()
      }, [activeNative, draft, queueUpdate, steerable, t, view.queue])
      const send = (event, gesture = 'enter') => {
        event.preventDefault()
        if (attaching || busy || inputBusy) return
        if (attachment && draft.trimStart().startsWith('/')) { setError({ message: t('dockCommandFile'), text: '' }); return }
        const line = [draft.trim(), attachment?.body].filter(Boolean).join('\n\n')
        if (line.length > 4000) { setError({ message: t('dockLimit'), text: '' }); return }
        // Accelerated Enter on an empty draft steers everything already queued
        // into the running turn; otherwise Ctrl/Cmd+Enter flips queue vs steer.
        if (gesture === 'accelerated' && canSteerQueue) {
          void steerAllQueued()
          return
        }
        const mode = resolveSubmitMode(busyEnter, steerable, gesture === 'click' ? 'enter' : gesture, steerable)
        const source = gesture === 'click' ? 'click' : 'enter'
        void admit(line, error?.text === line ? { requestId: error.requestId, mode, source } : { mode, source })
      }
      const triggerModelLabel = options?.model == null ? t('modelTriggerFallback') : selectedModelName()
      const triggerEffortLabel = currentEffortText()
      const triggerTitle = triggerEffortLabel === undefined ? triggerModelLabel : `${triggerModelLabel} · ${triggerEffortLabel}`
      const triggerAria = t(triggerEffortLabel === undefined ? 'modelTriggerAria' : 'modelTriggerAriaEffort')
        .replace('{{model}}', triggerModelLabel).replace('{model}', triggerModelLabel)
        .replace('{{effort}}', triggerEffortLabel ?? '').replace('{effort}', triggerEffortLabel ?? '')
      /** @param {File} file */
      const attach = async file => {
        if (!file || attaching || busy) return
        const generation = epoch.current
        setAttaching(true)
        try {
          if (!/\.(?:txt|md|json)$/iu.test(file.name)) throw new Error(t('dockAttachmentError'))
          if (file.size > 16000) throw new Error(t('dockLimit'))
          const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
          if (!text.trim() || text.includes('\0')) throw new Error(t('dockAttachmentError'))
          const fence = '`'.repeat(Math.max(3, ...Array.from(text.matchAll(/`+/gu), match => match[0].length + 1)))
          const body = `[${file.name.replace(/[\r\n]/gu, ' ')}]\n${fence}\n${text}\n${fence}`
          if (body.length > 4000) throw new Error(t('dockLimit'))
          if (generation !== epoch.current) return
          setAttachment({ name: file.name, body })
          setError(null)
          inputRef.current?.focus()
        } catch (reason) {
          if (generation === epoch.current) setError({ message: reason instanceof Error && reason.message === t('dockLimit') ? reason.message : t('dockAttachmentError'), text: '' })
        } finally { if (generation === epoch.current) setAttaching(false) }
      }
      const stopResponse = async () => {
        if (!sessionId || stopping) return
        const generation = epoch.current
        setStopping(true)
        const nativeStop = activeNative !== null && typeof activeNative.session?.cancel === 'function'
        const reply = nativeStop
          ? await remoteCall(() => activeNative.session.cancel())
          : await remoteCall(() => deskRemote('session')?.cancel({ sessionId }))
        if (generation !== epoch.current) return
        setStopping(false)
        if (reply?.ok !== true) setNote({ tone: 'error', text: nativeStop ? t('dockStopFailed') : (reply?.error?.message || t('dockStopFailed')) })
        void follow.current?.refresh()
      }
      if (assistantRef) assistantRef.current = { running: view.running === true, stop: stopResponse }
      useEffect(() => {
        if (interruptHint && !view.running) onDismissInterruptHint?.()
      }, [interruptHint, view.running, onDismissInterruptHint])
      const startNew = () => {
        if (busy || inputBusy) return
        if ((draft.trim() || attachment || attaching) && !window.confirm(t('assistantNewConfirm'))) return
        const generation = epoch.current
        setBusy(true)
        setError(null)
        const fail = message => {
          if (epoch.current !== generation) return
          setError({ message: message || t('assistantFailed'), text: '' })
        }
        void (async () => {
          try {
            // New conversation only: the canvas on screen stays exactly as it is.
            const response = await fetch(DESK_URL, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ action: 'new' }),
            })
            const body = await response.json().catch(() => null)
            if (epoch.current !== generation) return
            if (body?.ok === true && typeof body.sessionId === 'string') onSession(body.sessionId)
            else {
              fail(typeof body?.error === 'string' && body.error.length > 0 ? body.error : t('assistantFailed'))
            }
          } catch {
            fail(t('assistantFailed'))
          } finally {
            if (epoch.current === generation) setBusy(false)
          }
        })()
      }
      const shown = [...view.rows]
      if (view.liveReasoning !== '') shown.push({ id: 'live-reasoning', role: 'reasoning', text: view.liveReasoning, status: 'running' })
      if (view.live !== '') shown.push({ id: 'live', role: 'assistant', text: view.live, status: 'streaming' })
      shown.push(...view.queue)
      for (const item of pending.filter(pendingVisible)) {
        shown.push({ id: 'pending-' + item.id, role: 'user', text: item.text, status: item.accepted ? 'queued' : 'sending' })
      }
      for (const item of nativePending.filter(pendingVisible)) {
        shown.push({ id: 'native-' + item.id, role: 'user', text: item.text, status: item.status })
      }
      const displayedError = error?.requestId !== undefined && !pendingVisible({ id: error.requestId }) ? null : error
      const waiting = questionLive != null
      const badge = view.reconnecting ? 'assistantReconnecting' : approvalLive != null ? 'approvalOpen' : waiting ? 'questionOpen' : thinking ? 'assistantWorking' : view.queue.length > 0 ? 'assistantQueued' : null
      const showStarter = !shown.length && !badge && sessionId && !busy && !inputBusy && !displayedError
        && !draft && !attachment && !attaching && inputPhase === 'plain'
      const suggestions = context === 'workflow'
        ? [['canvas', 'suggestExplain', 'draftExplain'], ['search', 'suggestCheck', 'draftCheckCanvas'], ['server', 'suggestTune', 'draftTune']]
        : context === 'connection' ? [['server', 'suggestConnect', 'draftConnect']]
          : context === 'blank' ? [['library', 'suggestBrowse', 'draftBrowse']] : []
      // The `/` menu is a leading-token trigger, the way the native composer's
      // is: it belongs to the command name being typed and closes when the
      // reader types past it into the argument.
      const leading = draft.trimStart()
      const slashQuery = leading.startsWith('/') && !/^\/\S*\s/u.test(leading) ? leading.slice(1) : null
      const slashOpen = slashQuery !== null && !slashDismissed && !attachment
      const title = (!view.truncated && view.rows.find(row => row.role === 'user' && row.text)?.text.split('\n')[0].slice(0, 100)) || t('assistant')
      const askedRow = questionRowFor(shown, questionLive)
      const approvalRow = approvalRowFor(shown, approvalLive)
      const resolveLocaleText = typeof deskCtx?.locale?.resolveText === 'function'
        ? value => deskCtx.locale.resolveText(value)
        : undefined
      const slashSections = slashOpen ? slashMenu(options?.commands, slashQuery, t) : []
      const slashRows = slashSections.flatMap(section => section.rows)
      const active = slashRows.length === 0 ? 0 : Math.min(slashIndex, slashRows.length - 1)
      // The catalog is what the menu draws, so opening it reads the catalog
      // once instead of showing an empty list until the next poll.
      useEffect(() => {
        if (!slashOpen) return undefined
        // The menu takes the surface a picker may be holding.
        setMenu(null)
        setMenuError('')
        void loadOptions()
        return undefined
      }, [slashOpen, loadOptions])
      return h('aside', {
        id: DOCK_ID,
        className: 'dsh-comfyui-dock',
        hidden: !open,
        style: { width },
        'aria-label': t('assistant'),
        onKeyDown: event => {
          if (event.key !== 'Escape' || event.defaultPrevented || isComposingKey(event.nativeEvent)) return
          if (!slashOpen && menu === null) return
          event.preventDefault()
          event.stopPropagation()
          if (slashOpen) setSlashDismissed(true)
          setConfirmPreset(null)
          setMenu(null)
          inputRef.current?.focus({ preventScroll: true })
        },
      },
        h('header', { className: 'dsh-comfyui-dock-head' },
          h('div', { className: 'dsh-comfyui-dock-title' },
            h('strong', { title, 'aria-label': `${t('assistant')} · ${title}` }, title),
            badge === null ? null : h('span', { className: 'dsh-comfyui-dock-badge', role: 'status' }, t(badge)),
          ),
          h('button', {
            type: 'button',
            className: 'dsh-comfyui-button dsh-comfyui-dock-new',
            disabled: busy || inputBusy || sessionId === null,
            onClick: startNew,
          }, t('assistantNew')),
          floating && h('button', {
            type: 'button',
            className: 'dsh-comfyui-button dsh-comfyui-dock-close',
            'aria-label': t('close'),
            title: t('close'),
            onClick: onClose,
          }, icon('clear', 16)),
        ),
        open ? h('div', { className: 'dsh-comfyui-dock-log', ref: logRef, onScroll, tabIndex: 0, 'aria-label': t('assistant') },
          h('div', { ref: contentRef, className: 'dsh-comfyui-dock-content' },
          showStarter ? h('div', { className: 'dsh-comfyui-dock-empty' },
            h('p', null, t(suggestions.length ? 'dockSuggestHint' : 'dockEmpty')),
            suggestions.map(([symbol, label, question]) => h('button', {
              type: 'button', key: question, className: 'dsh-comfyui-suggestion', title: t(question),
              onClick: () => draftRef.current?.(t(question)),
            }, icon(/** @type {'canvas' | 'search' | 'server' | 'library'} */ (symbol), 16), t(label), icon('right', 14))),
          ) : null,
          view.truncated && shown.length > 0
            ? h('div', { className: 'dsh-comfyui-dock-older' },
              h('button', {
                type: 'button',
                className: 'dsh-comfyui-dock-older-button',
                disabled: olderBusy,
                onClick: () => { void loadOlderPage() },
              }, olderBusy ? t('dockLoadingOlder') : t('dockLoadOlder')))
            : null,
          shown.map(row => h(TranscriptRow, {
            key: `${sessionId}:${row.id}`, row, t, sessionId,
            asked: askedRow?.id === row.id ? questionLive : null,
            approval: approvalRow?.id === row.id ? approvalLive : null,
            resolveText: approvalRow?.id === row.id ? resolveLocaleText : undefined,
            questionTick: askedRow?.id === row.id ? questionTick : 0,
            queueRunning: steerable,
            onEditQueue: editQueueRow,
            onSteerQueue: steerQueueRow,
            onRemoveQueue: removeQueueRow,
          })),
          questionLive && askedRow == null
            ? h(QuestionCard, {
              key: questionLive.key ?? questionLive.callId ?? 'live-question',
              questions: questionLive.questions,
              state: questionLive.snapshot?.().state === 'continued' ? 'continued' : 'open',
              callId: questionLive.callId ?? null,
              sessionId, asked: questionLive, t,
            })
            : null,
          approvalLive && approvalRow == null
            ? h(ApprovalCard, {
              key: approvalLive.key ?? approvalLive.callId ?? 'live-approval',
              approval: approvalLive,
              args: approvalLive.args ?? approvalLive.arguments ?? null,
              t,
              resolveText: resolveLocaleText,
            })
            : null,
          thinking && !workingTool && view.live === '' && view.liveReasoning === '' ? h('div', { className: 'dsh-comfyui-dock-row', 'data-role': 'assistant', 'data-thinking': 'true' },
            h('div', { className: 'dsh-comfyui-thinking' },
              h('span', { className: 'dsh-comfyui-thinking-dot' }),
              h('span', { className: 'dsh-comfyui-thinking-dot' }),
              h('span', { className: 'dsh-comfyui-thinking-dot' }),
              h('span', { className: 'dsh-comfyui-thinking-label' }, t('assistantThinking')))) : null,
        )) : null,
        open ? h('button', {
          type: 'button',
          className: 'dsh-comfyui-dock-jump',
          hidden: stick || shown.length === 0,
          onClick: jumpToLatest,
        }, t('assistantJump')) : null,
        open && interruptHint ? h('div', { className: 'dsh-comfyui-dock-note dsh-comfyui-dock-interrupt', role: 'status' },
          h('span', null, t('runInterruptedAssistantRunning')),
          h('div', { className: 'dsh-comfyui-dock-interrupt-actions' },
            canStop ? libraryButton(t('stopAssistantToo'), () => { onDismissInterruptHint?.(); void stopResponse() }, stopping) : null,
            h('button', { type: 'button', className: 'dsh-comfyui-dock-action', 'aria-label': t('dockDismiss'), onClick: () => onDismissInterruptHint?.() }, icon('clear', 14)),
          ),
        ) : null,
        open && otherSession && h('div', { className: 'dsh-comfyui-dock-note', role: 'status' },
          t('assistantOtherSession'), ' ', libraryButton(t('assistantSwitch'), () => {
            if (window.confirm(t('assistantSwitchConfirm'))) onSession(otherSession)
          }, busy)),
        open && note !== null
          ? h('div', { className: 'dsh-comfyui-dock-note', 'data-tone': note.tone }, note.text)
          : null,
        open && displayedError !== null ? h('div', { className: 'dsh-comfyui-dock-error', role: 'alert' },
          h('span', { className: 'dsh-comfyui-dock-error-text' }, displayedError.message),
          h('button', { type: 'button', className: 'dsh-comfyui-dock-action', 'aria-label': t('dockDismiss'), onClick: () => setError(null) }, icon('clear', 14)),
          displayedError.text.length > 0 && !busy && !inputBusy
            ? h('button', {
              type: 'button',
              className: 'dsh-comfyui-dock-retry',
              onClick: () => { void admit(displayedError.text, { retry: true, requestId: displayedError.requestId, mode: displayedError.mode }) },
            }, t('retry'))
            : null) : null,
        open ? h('div', {
          className: 'dsh-comfyui-dock-controls',
          // The chips read as placeholders until the remotes behind them answer.
          'data-ready': presetLabel().length > 0 && typeof options?.model?.model === 'string',
        },
          h('button', {
            type: 'button',
            className: 'dsh-comfyui-dock-chip',
            onClick: () => { setConfirmPreset(null); setOptions(null); void loadOptions(); setMenu('preset') },
          }, presetLabel() || t('permissions')),
          h('button', {
            type: 'button',
            className: 'dsh-comfyui-dock-chip',
            'data-kind': 'model',
            'aria-label': triggerAria,
            'aria-expanded': menu === 'model' ? 'true' : 'false',
            title: triggerTitle,
            onClick: () => {
              if (menu === 'model') closeModelMenu(false)
              else openModelMenu()
            },
          },
            h('span', { className: 'dsh-comfyui-dock-chip-model' }, triggerModelLabel),
            triggerEffortLabel === undefined ? null : h('span', { className: 'dsh-comfyui-dock-chip-effort' }, triggerEffortLabel)),
        ) : null,
        open && attachment ? h('div', { className: 'dsh-comfyui-dock-file' }, h('span', null, attachment.name),
          h('button', { type: 'button', 'aria-label': t('dockRemove'), className: 'dsh-comfyui-dock-action', onClick: () => setAttachment(null) }, icon('clear', 14))) : null,
        open ? h('form', { className: 'dsh-comfyui-dock-form', onSubmit: event => send(event, 'enter') },
          h('textarea', {
            ref: inputRef,
            title: t('dockSendHint'),
            className: 'dsh-comfyui-dock-input',
            rows: 1,
            value: draft,
            placeholder: canSteerQueue ? t('steerQueuePlaceholder') : t('assistantPlaceholder'),
            'aria-label': canSteerQueue ? t('steerQueuePlaceholder') : t('assistantPlaceholder'),
            onPaste: event => {
              const pasted = event.clipboardData?.files?.[0]
                ?? [...(event.clipboardData?.items ?? [])].find(item => item.kind === 'file')?.getAsFile()
              if (!pasted) return
              event.preventDefault()
              void attach(pasted)
            },
            onChange: event => {
              setDraft(event.target.value)
              setSlashIndex(0)
              setSlashDismissed(false)
            },
            onKeyDown: event => {
              if (isComposingKey(event.nativeEvent)) return
              if (slashOpen) {
                if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                  event.preventDefault()
                  if (slashRows.length > 0) {
                    const step = event.key === 'ArrowDown' ? 1 : -1
                    setSlashIndex((active + step + slashRows.length) % slashRows.length)
                  }
                  return
                }
                if (event.key === 'Enter' && !event.shiftKey && slashRows.length > 0) {
                  event.preventDefault()
                  pickCommand(slashRows[active])
                  return
                }
              }
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault()
                if (event.ctrlKey || event.metaKey) send(event, 'accelerated')
                else event.currentTarget.form?.requestSubmit()
              }
            },
          }),
          canStop && view.running && !draft.trim() && !attachment ? h('button', {
            type: 'button', className: 'dsh-comfyui-send', 'data-stop': true, disabled: stopping,
            onClick: stopResponse, title: t('dockStop'), 'aria-label': t('dockStop'),
          }, icon('stop', 16)) : h('button', {
            className: 'dsh-comfyui-send',
            type: 'button',
            disabled: busy || inputBusy || attaching || (!draft.trim() && !attachment),
            onClick: event => send(event, 'click'),
            'aria-label': busy || inputBusy
              ? t('dockSending')
              : steerable && plainMessageDraft
                ? t(primarySubmitMode === 'steer' ? 'dockSendSteer' : 'dockSendQueue')
                : t('dockSendDefault'),
            title: busy || inputBusy
              ? t('dockSending')
              : steerable && plainMessageDraft
                ? t(primarySubmitMode === 'steer' ? 'dockSendSteer' : 'dockSendQueue')
                : t('dockSendDefault'),
          }, icon('send', 17)),
          slashOpen
            ? h('div', {
              className: 'dsh-comfyui-dock-menu',
              role: 'listbox',
              'aria-label': t('sectionCommands'),
            },
              // Commands come from the session registry, so a plugin that adds
              // /rewind appears here without this file knowing it. An empty
              // query is the native menu's two sections; a typed one is the
              // ranked matches.
              slashSections.length === 0
                ? h('p', { key: 'none', className: 'dsh-comfyui-dock-menu-empty' }, t('optionsEmpty'))
                : slashSections.map((section, sectionIndex) => h('div', { key: 's' + String(sectionIndex) },
                  section.title === null
                    ? null
                    : h('p', { className: 'dsh-comfyui-dock-menu-head' }, section.title),
                  section.rows.map(row => menuCommand(row, slashRows[active] === row)))))
            : menu !== null
              ? h('div', { className: 'dsh-comfyui-dock-menu', ...modelMenuProps() },
                menuError.length > 0 ? h('p', { className: 'dsh-comfyui-dock-menu-error' }, menuError) : null,
                ...menuRows())
              : null,
        ) : null,
      )
    }
    /** @param {number} deskWidth @returns {{ min: number, max: number }} */
    function dockWidthBounds(deskWidth) {
      const available = Math.max(0, deskWidth - DOCK_HANDLE_WIDTH)
      const min = Math.min(DOCK_MIN_WIDTH, Math.floor(available * 0.45))
      // Reserve room for the canvas, scaling its minimum down on narrow desks.
      const canvasMin = Math.min(CANVAS_MIN_WIDTH, Math.floor(available / 2))
      return { min, max: Math.min(DOCK_MAX_WIDTH, available - canvasMin) }
    }

    /** Main column: the editor for the desk session, and that session's composer. */
    function Desk() {
      const [{ sessionId, carry }, setSession] = useState({ sessionId: null, carry: null })
      const draftRef = useRef(null)
      const followRef = useRef(null)
      const assistantRef = useRef({ running: false, stop: null })
      const [approvalPending, setApprovalPending] = useState(false)
      const [context, setContext] = useState(null)
      const [interruptHint, setInterruptHint] = useState(false)
      const dismissInterruptHint = useCallback(() => setInterruptHint(false), [])
      const opener = useRef(/** @type {HTMLElement | null} */ (null))
      const [wideOpen, setWideOpen] = useState(true)
      const [compactOpen, setCompactOpen] = useState(false)
      const [failed, setFailed] = useState(null)
      const [deskWidth, setDeskWidth] = useState(null)
      const [preferredWidth, setPreferredWidth] = useState(DOCK_DEFAULT_WIDTH)
      const [resizing, setResizing] = useState(false)
      const deskRef = useRef(/** @type {HTMLDivElement | null} */ (null))
      const drag = useRef(/** @type {{ id: number, x: number, width: number } | null} */ (null))
      const compact = deskWidth !== null && deskWidth < DESK_SPLIT_MIN_WIDTH
      const open = compact ? compactOpen : wideOpen
      const split = open && !compact
      const { min, max } = deskWidth === null
        ? { min: DOCK_MIN_WIDTH, max: DOCK_MAX_WIDTH }
        : dockWidthBounds(deskWidth)
      const width = Math.max(min, Math.min(max, preferredWidth))
      useLayoutEffect(() => {
        const desk = deskRef.current
        if (desk === null) return undefined
        const { paddingLeft, paddingRight } = getComputedStyle(desk)
        setDeskWidth(Math.floor(desk.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight)))
        const observer = new ResizeObserver(([entry]) => {
          const measuredWidth = Math.floor(entry.contentRect.width)
          if (measuredWidth < DESK_SPLIT_MIN_WIDTH && drag.current !== null) {
            drag.current = null
            setResizing(false)
          }
          setDeskWidth(measuredWidth)
        })
        observer.observe(desk)
        return () => observer.disconnect()
      }, [])
      /** @param {number} next */
      function resize(next) {
        setPreferredWidth(Math.max(min, Math.min(max, Math.round(next))))
      }
      /** @param {PointerEvent & { currentTarget: HTMLElement }} event */
      function startResize(event) {
        if (event.button !== 0 || drag.current !== null) return
        event.preventDefault()
        event.currentTarget.focus({ preventScroll: true })
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = { id: event.pointerId, x: event.clientX, width }
        setResizing(true)
      }
      /** @param {PointerEvent} event */
      function moveResize(event) {
        const start = drag.current
        if (start?.id === event.pointerId) resize(start.width + start.x - event.clientX)
      }
      function endResize() {
        drag.current = null
        setResizing(false)
      }
      function toggleAssistant() {
        endResize()
        if (compact && !open) {
          const active = document.activeElement
          opener.current = active instanceof HTMLElement && deskRef.current?.contains(active) ? active : null
        }
        if (compact) setCompactOpen(value => !value)
        else setWideOpen(value => !value)
      }
      function closeCompactAssistant() {
        setCompactOpen(false)
        // Restore focus after React removes inert from the underlying page.
        requestAnimationFrame(() => {
          const target = opener.current?.isConnected ? opener.current : deskRef.current?.querySelector('.dsh-comfyui-assistant-toggle')
          target?.focus({ preventScroll: true })
        })
      }
      /** @param {PointerEvent} event */
      function finishPointerResize(event) {
        if (drag.current?.id === event.pointerId) endResize()
      }
      /** @param {KeyboardEvent} event */
      function resizeWithKey(event) {
        switch (event.key) {
          case 'ArrowLeft': resize(width + DOCK_KEY_STEP); break
          case 'ArrowRight': resize(width - DOCK_KEY_STEP); break
          case 'Home': resize(min); break
          case 'End': resize(max); break
          default: return
        }
        event.preventDefault()
      }
      const onSession = useCallback((id, draft = null) => {
        setInterruptHint(false)
        setSession(current => current.sessionId === sessionId && id !== sessionId ? { sessionId: id, carry: draft } : current)
      }, [sessionId])
      useEffect(() => {
        const controller = new AbortController()
        const read = () => fetch(DESK_URL, { signal: controller.signal })
          .then(response => response.json())
          .then(body => {
            if (controller.signal.aborted) return
            if (body?.ok === true && typeof body.sessionId === 'string') followRef.current?.(body.sessionId)
            else setFailed(typeof body?.error === 'string' ? body.error : deskT('assistantFailed'))
          })
          .catch(() => { if (!controller.signal.aborted) setFailed(deskT('assistantFailed')) })
        if (sessionId === null) void read()
        window.addEventListener('focus', read)
        return () => {
          controller.abort()
          window.removeEventListener('focus', read)
        }
      }, [onSession, sessionId])
      return h('div', {
        className: 'dsh-comfyui-desk',
        ref: deskRef,
        onKeyDown: event => {
          if (!compact || !open || event.key !== 'Escape' || event.defaultPrevented || isComposingKey(event.nativeEvent)) return
          event.preventDefault()
          event.stopPropagation()
          closeCompactAssistant()
        },
        'data-compact': compact ? '' : undefined,
        'data-split': split ? '' : undefined,
        'data-resizing': resizing ? '' : undefined,
      },
        h('style', null, CSS),
        sessionId === null
          ? h('div', { className: 'dsh-comfyui-panel' },
            h('div', { className: 'dsh-comfyui-notice' }, failed ?? deskT('loading')),
          )
          : h(ComfyPanel, { sessionId, t: deskT, compact, assistantOpen: open, approvalPending, onToggleAssistant: toggleAssistant, onSession, onContext: setContext,
            onRunCancelled: () => {
              if (shouldOfferStopAssistant(true, assistantRef.current?.running === true)) setInterruptHint(true)
            },
            onDraft: text => {
              if (!open) toggleAssistant()
              draftRef.current?.(text)
            },
          }),
        compact && open ? h('div', {
          className: 'dsh-comfyui-scrim',
          'aria-hidden': 'true',
          onClick: closeCompactAssistant,
        }) : null,
        split ? h('div', {
          className: 'dsh-comfyui-dock-resize',
          role: 'separator',
          tabIndex: 0,
          'aria-label': deskT('assistantResize'),
          title: deskT('assistantResize'),
          'aria-orientation': 'vertical',
          'aria-controls': DOCK_ID,
          'aria-valuemin': min,
          'aria-valuemax': max,
          'aria-valuenow': width,
          onPointerDown: startResize,
          onPointerMove: moveResize,
          onPointerUp: finishPointerResize,
          onPointerCancel: finishPointerResize,
          onLostPointerCapture: finishPointerResize,
          onKeyDown: resizeWithKey,
        }) : null,
        h(AssistantDock, {
          draftRef, followRef, assistantRef, interruptHint, context, onApprovalChange: setApprovalPending,
          onDismissInterruptHint: dismissInterruptHint,
          t: deskT,
          sessionId,
          open,
          floating: compact && open,
          width: split ? width : undefined,
          carry,
          onSession,
          onClose: closeCompactAssistant,
        }),
      )
    }

    return {
      inject: {
        slots: { required: true },
        locale: { required: true },
        uiSession: { required: false },
        userQuestionPanels: { required: false },
      },
      // test/client/harness.mjs exposes these operations to the feature tests.
      // The Host loader reads only `inject` and `apply`.
      __ops: {
        libraryRequest, deletableMediaName, deleteConfirmMessage, deleteOutputArgs, outputRunAfterDelete, outputPageAfterEmpty, inputPageAfterDelete, shouldReloadAfterClear,
        confirmedInterrupt, createEditorAdapter, getCapabilities, unacceptedReceipts, flushCommandReceipts, dependencyDraft, openLibraryCopy, openCheckedWorkflow,
        applyOperation, applyEdits, executeOperations, finalizeEditorState, synchronizeResult, restoreEditSnapshot, liveGraphSignature, activeTabIdFromApp,
        assertEditTarget, WorkflowChangedError, AtomicSnapshotUnavailableError, EditBatchError, captureGraph, applyWorkflowGraph, loadWorkflow, switchTab,
        closeTab, readTabs, tabLabel, coerceWidgetValue, frontendClientId, panelApp, workflowNameFromEditor, bindWorkflowLabel,
        mapApiEvent, offerRelayEvent, relayEditorEvents, readPreview, progressSummary, applyRunEvent, runLabel, cancelLabel, cancelRequested,
        TopBar, RunSummary, barPlan, overlayPlan, serviceForm, servicePollMs, shouldReloadEditor, StageOverlay,
        projectGraph, fitCanvas, frameLoadedGraph, viewShowsAll, describeOperation, en, zh, createSync,
        parseMarkdown, parseInline, renderInline, renderMarkdown, modelEffortChoices, resolveProjectedModel, commandOutcome, AssistantDock,
        ComfyPanel, DockRow, commandSections, slashMenu, watchDesk, dockView, dockWidthBounds, isComposingKey,
        QuestionCard, questionFeed, questionEntry, questionDraftBatch, dockRowsFromRecords, questionRowFor, ApprovalCard, approvalInteraction,
        approvalRowFor, shouldOfferStopAssistant, questionInteraction, refreshNodeDefs, isUntouchedBlank,
        createWorkflowFileChecker, adoptWorkflowFileName, dockImageKey, dockImagesKey, loadDockImages, DockImages,
      },
      apply(ctx) {
        const t = ctx.locale.bind(NS)
        // A cordis context throws on an uninjected service property, and that
        // throw took the whole client plugin down with it. Both access paths
        // are tried, and a deployment without either leaves the menu empty
        // instead of removing the panel from the sidebar.
        deskCtx = ctx
        deskT = t
        ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'dsh-comfyui: dictionaries')
        ctx.effect(() => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_KEY,
          order: 7,
          label: () => t('title'),
        }, PanelIcon)), 'dsh-comfyui: sidebar entry')
        ctx.effect(() => ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_KEY,
        }, Desk)), 'dsh-comfyui: main panel')
      },
    }
  },
})
