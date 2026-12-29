import { panelFetch as fetch, panelUrl as PANEL_URL } from '../connection.js'
import { libraryRequest } from '../library.js'
import { pollOutputs } from '../output-poll.js'
import { runLabel } from '../editor/events.js'
import {
  deletableMediaName, deleteOutputArgs, outputPageAfterEmpty, outputRunAfterDelete, resolveMediaKind,
} from '../media-rules.js'

const COPY_LABEL_KEYS = Object.freeze({
  image: 'copyingImage',
  video: 'copyingVideo',
  audio: 'copyingAudio',
})

const MEDIA_LABEL_KEYS = Object.freeze({
  image: 'mediaImage',
  video: 'mediaVideo',
  audio: 'mediaAudio',
})

export function createOutputsPage({ React, icon, controls, stateUrl }) {
  const { createElement: h, useEffect, useLayoutEffect, useRef, useState } = React
  const { useLibraryTask, SearchField, libraryButton, libraryStateBanner, pageHeading, MediaPreview, mediaTile, MediaDeleteButton } = controls

  /**
   * @param {{run: any, runs?: {promptId: string, submittedAt?: number}[], t: (key: string) => string, promptId?: string, query?: string, onQuery?: (value: string) => void, canDelete?: boolean, onDelete?: (item: any) => void, onSelect?: (id: string) => void, onMore?: (offset: number) => void, onReuse?: (item: any) => void, onPreview?: (preview: {src: string, name: string, kind?: string, reviewDraft?: string}) => void, onDraft?: (text: string) => void, busy?: boolean, readFailed?: boolean}} props - the selected run and its siblings.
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
              const kind = resolveMediaKind(item.kind, item.filename)
              // Image attachments and review drafts only understand image
              // outputs; every media kind can still preview and copy to inputs.
              const supportedImage = kind === 'image' && /\.(png|jpe?g|webp)$/i.test(item.filename)
              const reusable = Boolean(props.onReuse)
              // Delete resolves a filename at the output root only, so a
              // subfolder item with that same filename must not offer it.
              const deletable = props.canDelete && !item.subfolder && deletableMediaName(item.filename, 'output')
              return h('li', { key: item.id, className: 'dsh-comfyui-media-card' },
                mediaTile({ name: item.filename, url, kind, t, output: true,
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
                    onClick: () => props.onReuse(item),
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
          const response = await fetch(`${stateUrl}?${params}`, { cache: 'no-store', signal })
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
      activeCopy?.input ? h('span', { className: 'dsh-comfyui-sheet-saved', role: 'status' },
        `${t('copiedInput')} · ${t(MEDIA_LABEL_KEYS[activeCopy.kind] ?? 'mediaFile')} · ${activeCopy.input}`) : null,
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
          onReuse: item => {
            const kind = resolveMediaKind(item.kind, item.filename)
            return run(async signal => {
              setCopy({ promptId: body.run.promptId, kind })
              const result = await libraryRequest(sessionId, { action: 'reuse', promptId: body.run.promptId, outputId: item.id }, signal)
              const storedKind = Object.hasOwn(MEDIA_LABEL_KEYS, result?.kind) ? result.kind : kind
              setCopy({ promptId: body.run.promptId, input: result.input, kind: storedKind })
            }, COPY_LABEL_KEYS[kind] ?? 'waitingLibrary')
          },
        }),
    )
    return h('section', { className: 'dsh-comfyui-page dsh-comfyui-run-sheet', ref: sheet, 'aria-label': t('outputs') },
      pageHeading(t('outputTitle'), t('outputIntro'), body?.run ? libraryButton(t('runCanvas'), onCanvas, false) : null), content,
      preview && h(MediaPreview, { ...preview, onClose: () => setPreview(null), t,
        onReview: preview.reviewDraft && (() => { setPreview(null); onDraft(preview.reviewDraft) }),
      }))
  }

  return { OutputsPage, RunSummary }
}
