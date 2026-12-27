import { dependencyDraft, libraryRequest } from '../library.js'
import { graphCounts } from './controls.js'

export function createWorkflowBrowser({ React, icon, controls }) {
  const { createElement: h, useEffect, useLayoutEffect, useRef, useState } = React
  const { useLibraryTask, SearchField, libraryButton, libraryStateBanner, libraryStartButton, pageHeading } = controls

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

  return { WorkflowBrowser }
}
