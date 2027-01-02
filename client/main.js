/**
 * Browser half of the dsh-comfyui bundle.
 *
 * Source lives under client/; scripts/build-client.mjs bundles this entry into
 * the self-contained client.js that DSH serves. React stays a loader inject.
 */

import { createPanelHeader } from './panel/header.js'
import { createComfyPanel, createWorkflowFileChecker, adoptWorkflowFileName } from './panel/panel.js'
import {
  panelApp, frontendClientId,
  getCapabilities,
  workflowNameFromEditor, tabLabel, readTabs, bindWorkflowLabel,
  coerceWidgetValue, projectGraph, applyOperation, describeOperation,
  viewShowsAll, viewMatchesFit, fitCanvas, fitCanvasByBounds, frameLoadedGraph, keepFramed,
  captureGraph,
  applyWorkflowGraph,
  loadWorkflow, switchTab, closeTab,
  EditBatchError, WorkflowChangedError, AtomicSnapshotUnavailableError, liveGraphSignature, activeTabIdFromApp, assertEditTarget,
  executeOperations, finalizeEditorState, synchronizeResult, restoreEditSnapshot, applyEdits,
  readPreview, progressSummary, applyRunEvent, runLabel, cancelLabel, cancelRequested,
  mapApiEvent, relayEditorEvents,
  createEditorAdapter,
} from './editor/index.js'
import { refreshNodeDefs, isUntouchedBlank } from './editor/tabs.js'
import {
  createSync,
  unacceptedReceipts,
  flushCommandReceipts,
} from './bridge/index.js'
import { createIcons } from './icons.js'
import { en, zh } from './i18n.js'
import { panelFetch as fetch } from './connection.js'
import {
  barPlan, overlayPlan, serviceForm, servicePollMs, shouldReloadEditor,
} from './service-model.js'
import { dependencyDraft, libraryRequest } from './library.js'
import {
  deleteConfirmMessage, deleteOutputArgs, deletableMediaName, inputPageAfterDelete,
  outputPageAfterEmpty, outputRunAfterDelete, shouldReloadAfterClear,
} from './media-rules.js'
import { openCheckedWorkflow, openLibraryCopy } from './workflow-open.js'
import { modelEffortChoices, resolveProjectedModel } from './assistant/model.js'
import { createMarkdown } from './assistant/markdown.js'
import { createCommands } from './assistant/commands.js'
import { approvalInteraction, approvalRowFor, confirmedInterrupt, questionDraftBatch, questionEntry, questionFeed, questionInteraction, questionRowFor, shouldOfferStopAssistant } from './assistant/questions.js'
import { dockRowsFromRecords, dockView, watchDesk } from './assistant/history.js'
import { createPageControls, isComposingKey } from './pages/controls.js'
import { createLibraryPage } from './pages/library.js'
import { createOutputsPage } from './pages/outputs.js'
import { createAssistantDock } from './assistant/dock.js'
import { createTranscript, dockImageKey, dockImagesKey, loadDockImages } from './assistant/transcript.js'

import { layoutStyles } from './styles/layout.js'
import { resourcesStyles } from './styles/resources.js'
import { conversationStyles } from './styles/conversation.js'
import { workbenchStyles } from './styles/workbench.js'
import { mediaStyles } from './styles/media.js'
import { workflowStyles } from './styles/workflows.js'
import { assistantStyles } from './styles/assistant.js'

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
    const { commandSections, skillRows, slashMenu, lineCommand, commandGlyph, commandOutcome } = createCommands({ h })
    const { parseInline, parseMarkdown, renderInline, renderMarkdown, copyText, CopyRow } = createMarkdown({ h, useState })
    const NS = 'dshComfyUI'
    const PANEL_KEY = 'comfyui'
    const DESK_URL = '/api/comfyui/desk'
    const STATE_URL = '/api/comfyui/state'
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

    const controls = createPageControls({ React, icon })
    const { libraryButton, MediaPreview } = controls
    const { LibraryPage } = createLibraryPage({ React, icon, controls, copyText })
    const { OutputsPage, RunSummary } = createOutputsPage({ React, icon, controls, stateUrl: STATE_URL })
    const contextOf = () => deskCtx
    const transcript = createTranscript({ React, icon, deskRemote, context: contextOf, MediaPreview, renderMarkdown, CopyRow })
    const { DockRow, QuestionCard, ApprovalCard, DockImages } = transcript
    const { AssistantDock } = createAssistantDock({
      React, icon, contextOf, deskRemote, remoteNamespace, transcript, libraryButton,
      commandGlyph, commandOutcome, slashMenu, lineCommand, DESK_URL, DOCK_ID,
    })

    const CSS = [layoutStyles(DOCK_DEFAULT_WIDTH), resourcesStyles, conversationStyles,
      workbenchStyles, workflowStyles, mediaStyles, assistantStyles].join('\n')

    const { TopBar, StageOverlay } = createPanelHeader({ React, icon, PanelIcon, DOCK_ID })
    const ComfyPanel = createComfyPanel({ React, icon, controls, copyText, TopBar, StageOverlay, OutputsPage, LibraryPage, STATE_URL })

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
      const [review, setReview] = useState(null)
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
            reviewPending: review?.sessionId === sessionId, onReview: setReview, setCompactOpen,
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
          review: review?.sessionId === sessionId ? review : null,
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
        mapApiEvent, relayEditorEvents, readPreview, progressSummary, applyRunEvent, runLabel, cancelLabel, cancelRequested,
        TopBar, RunSummary, barPlan, overlayPlan, serviceForm, servicePollMs, shouldReloadEditor, StageOverlay,
        projectGraph, fitCanvas, fitCanvasByBounds, frameLoadedGraph, viewShowsAll, viewMatchesFit, keepFramed, describeOperation, en, zh, createSync,
        parseMarkdown, parseInline, renderInline, renderMarkdown, modelEffortChoices, resolveProjectedModel, commandOutcome, AssistantDock,
        ComfyPanel, DockRow, commandSections, skillRows, slashMenu, lineCommand, watchDesk, dockView, dockWidthBounds, isComposingKey,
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
