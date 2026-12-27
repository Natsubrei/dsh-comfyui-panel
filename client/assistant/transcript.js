import { dockTurnLabels } from './history.js'
import { initialQuestionDrafts, questionDraftBatch, questionCardFor, questionRecommendedLabel } from './questions.js'
import { describeTool, prettyDetail, toolDetail, toolSummary, toolTitle } from './tools.js'

/** How many decoded dock images (keyed by session + attachment) to keep. */
const DOCK_IMAGE_CACHE_MAX = 160

/**
 * Stable identity of one image attachment (`ImageAttachmentRef` carries
 * `attachmentId`, plus shape fields used when an id is absent).
 * @param {any} attachment - one entry of `row.images`.
 * @returns {string}
 */
export function dockImageKey(attachment) {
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
export function dockImagesKey(images) {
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
export async function loadDockImages({ images, sessionId, fetchAttachment, cache = dockImageCache, maxEntries = DOCK_IMAGE_CACHE_MAX, force = false }) {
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

/** @typedef {import('../../server/desk.js').DeskRow & { messageId?: string }} DockTranscriptRow */

export function createTranscript({ React, icon, deskRemote, context, MediaPreview, renderMarkdown, CopyRow }) {
  const { createElement: h, useEffect, useRef, useState } = React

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
      const card = (asked && typeof asked.answer === 'function' ? asked : null) ?? questionCardFor(sessionId, callId, context())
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

  return { TranscriptRow, DockRow, QuestionCard, ApprovalCard, DockImages }
}
