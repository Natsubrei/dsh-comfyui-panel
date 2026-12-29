import { panelUrl as PANEL_URL } from '../connection.js'
import { libraryRequest } from '../library.js'
import {
  MEDIA_KINDS, deletableMediaName, inputPageAfterDelete, mediaAccept, mediaLimit,
  shouldReloadAfterClear, uploadKindMatches,
} from '../media-rules.js'
import { createWorkflowBrowser } from './workflows.js'

const KIND_KEYS = Object.freeze({
  image: {
    label: 'inputKindImage', upload: 'uploadImage', hint: 'uploadHintImage', format: 'imageFormat',
    empty: 'emptyInputImage', emptyTitle: 'emptyInputImageTitle',
  },
  video: {
    label: 'inputKindVideo', upload: 'uploadVideo', hint: 'uploadHintVideo', format: 'videoFormat',
    empty: 'emptyInputVideo', emptyTitle: 'emptyInputVideoTitle',
  },
  audio: {
    label: 'inputKindAudio', upload: 'uploadAudio', hint: 'uploadHintAudio', format: 'audioFormat',
    empty: 'emptyInputAudio', emptyTitle: 'emptyInputAudioTitle',
  },
})

/** @param {unknown} kind */
function kindKeys(kind) {
  if (kind === 'video') return KIND_KEYS.video
  if (kind === 'audio') return KIND_KEYS.audio
  return KIND_KEYS.image
}

/** Switching kinds aborts the browser's shared request task, so uploads keep the current tab pinned. */
export function canSwitchInputKind(nextKind, currentKind, uploading) {
  return nextKind !== currentKind && !uploading
}

export function createLibraryPage({ React, icon, controls, copyText }) {
  const { createElement: h, useEffect, useLayoutEffect, useRef, useState } = React
  const { useLibraryTask, SearchField, libraryButton, libraryStateBanner, libraryStartButton, pageHeading, FilePicker, MediaPreview, mediaTile, MediaDeleteButton } = controls
  const { WorkflowBrowser } = createWorkflowBrowser({ React, icon, controls })

  function ResourceBrowser({ t, sessionId, images, start, serverReady, addMedia, onDraft, canDelete = false }) {
    const { run, busy, feedback, error, setError } = useLibraryTask(t)
    const [kind, setKind] = useState('image')
    const [query, setQuery] = useState('')
    const [folder, setFolder] = useState(undefined)
    const [categories, setCategories] = useState(null)
    const [data, setData] = useState(null)
    const [notice, setNotice] = useState('')
    const [copied, setCopied] = useState('')
    const [uploads, setUploads] = useState({})
    const [preview, setPreview] = useState(null)
    const [uploading, setUploading] = useState('')
    const currentUploads = uploads[kind] ?? []
    const uploaded = currentUploads[0]
    const keys = kindKeys(kind)
    const results = useRef(null)
    // A clear requested while a request is in flight waits for it instead of
    // aborting it; the effect below reloads the unfiltered page afterwards.
    const pendingClear = useRef(false)
    useLayoutEffect(() => {
      if (results.current) results.current.scrollTop = 0
    }, [kind, uploaded, data?.query])
    const search = (target = folder, next = false, term = next ? data.query : query, keepNotice = false, nextKind = images ? kind : undefined) => {
      if (!next) pendingClear.current = false
      return run(async signal => {
        if (!next) {
          if (!keepNotice) setNotice('')
          setFolder(target)
          setData(null)
        }
        const args = images
          ? { action: 'inputs', kind: nextKind, folder: target, query: term, offset: next ? data.nextOffset : 0 }
          : { action: 'models', folder: target, query: term, offset: next ? data.nextOffset : 0 }
        const page = await libraryRequest(sessionId, args, signal)
        if (!images) {
          setCategories(page.categories)
          setFolder(page.folder)
        }
        setData({
          ...page,
          query: term,
          kind: images ? page.kind ?? nextKind : undefined,
          items: next ? [...new Set([...data.items, ...page.items])] : page.items,
        })
      })
    }
    // Initial load and every kind switch request that kind's page.
    useEffect(() => { void search(folder, false, query, false, kind) }, [kind])
    const selectKind = nextKind => {
      if (!canSwitchInputKind(nextKind, kind, uploading)) return
      pendingClear.current = false
      setPreview(null)
      setData(null)
      setKind(nextKind)
    }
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
    const pinned = data ? currentUploads.filter(name => name.toLowerCase().includes(data.query.trim().toLowerCase())) : []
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
      const uploadKind = kind
      const uploadKeys = kindKeys(uploadKind)
      if (!uploadKindMatches(file.name, uploadKind)) return setError(t(uploadKeys.format))
      if (file.size > mediaLimit(uploadKind)) return setError(t('fileLimit'))
      setUploading(file.name)
      void run(async signal => {
        const requested = file.name.split(/[\\/]/).pop()
        const known = new Set([...(data?.items ?? []), ...(uploads[uploadKind] ?? [])])
        const result = await libraryRequest(sessionId, { action: 'upload' }, signal, file)
        const input = result?.input
        if (typeof input !== 'string' || input.length === 0) throw new Error('Unexpected upload response')
        const storedKind = MEDIA_KINDS.includes(result.kind) ? result.kind : uploadKind
        // Pin the server's final filename independently of the paginated results.
        setUploads(previous => ({
          ...previous,
          [storedKind]: [input, ...(previous[storedKind] ?? []).filter(name => name !== input)],
        }))
        const label = input !== requested ? t('uploadCopy')
          : known.has(requested) ? t('uploadKept')
            : t('uploaded')
        setNotice(`${label} · ${input !== requested ? `${requested} → ` : ''}${input}`)
        setData(current => current ?? { kind: uploadKind, query, items: [], total: 0, nextOffset: null })
      }, 'mediaUploading').finally(() => { setUploading(current => current === file.name ? '' : current) })
    }
    const tileKind = images ? data?.kind ?? kind : undefined
    return h(React.Fragment, null,
      images ? h('div', { className: 'dsh-comfyui-kind-switch', role: 'group', 'aria-label': t('inputKindLabel') },
        MEDIA_KINDS.map(entry => h('button', {
          key: entry, type: 'button', 'data-kind': entry, 'aria-pressed': kind === entry ? 'true' : 'false',
          disabled: !!uploading,
          onClick: () => selectKind(entry),
        }, t(kindKeys(entry).label)))) : null,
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
        images ? h(FilePicker, {
          images, kind, busy, label: t(keys.upload), title: t(keys.hint),
          accept: mediaAccept(kind), onFile: upload,
        }) : null,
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
          data.query.trim() ? t('noMatchesTitle') : images ? t(keys.emptyTitle) : t('emptyModelsTitle')),
        h('p', { className: 'dsh-comfyui-sheet-hint' },
          data.query.trim() ? t('noMatches')
            : images ? t(keys.empty)
              : (folder ? t('emptyModelsPath').replace('{{folder}}', folder) : t('emptyModels')))) : null,
      !images && rows?.length ? h('p', { className: 'dsh-comfyui-sheet-hint dsh-comfyui-model-count' },
        `${t('mediaInstalled')} ${data.total ?? rows.length}`) : null,
      h('div', { ref: results, className: `dsh-comfyui-library-list ${images ? 'dsh-comfyui-gallery' : 'dsh-comfyui-models'}`, 'data-kind': images ? 'inputs' : 'models' },
        rows?.map(name => {
          if (images) return h('article', { className: 'dsh-comfyui-media-card', key: name, 'data-recent': notice && name === uploaded ? '' : undefined },
            mediaTile({ name, url: `${PANEL_URL}view?${new URLSearchParams({ type: 'input', filename: name })}`, kind: tileKind, t, onPreview: setPreview }),
            h('div', { className: 'dsh-comfyui-media-card-actions' },
              libraryButton(t('addMedia'), () => run(() => addMedia({ name, kind: tileKind })), busy),
              canDelete && deletableMediaName(name, 'input') ? h(MediaDeleteButton, {
                t, busy, name, scope: 'input',
                onDelete: fileName => {
                  const shownUploads = currentUploads
                  const deleteKind = tileKind
                  void run(async signal => {
                    await libraryRequest(sessionId, { action: 'delete-input', name: fileName }, signal)
                    setUploads(previous => ({
                      ...previous,
                      [deleteKind]: (previous[deleteKind] ?? []).filter(item => item !== fileName),
                    }))
                    setData(current => current && (current.kind ?? deleteKind) === deleteKind
                      ? inputPageAfterDelete(current, shownUploads, fileName) : current)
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

  function LibraryPage({ page, t, sessionId, start, serverReady, onOpen, onSaved, readCanvas, addMedia, canvasName, onDraft, discovery, canDelete }) {
    const [title, hint] = {
      inputs: ['inputTitle', 'inputHint'], models: ['modelTitle', 'modelHint'],
      civitai: ['findFlows', 'discoverIntro'], library: ['myFlows', 'localFolder'],
    }[page]
    const heading = pageHeading(t(title), hint && t(hint))
    return h('section', { className: 'dsh-comfyui-page dsh-comfyui-library', 'aria-label': t(title) },
      ['inputs', 'models'].includes(page)
        ? h(React.Fragment, null, heading, h(ResourceBrowser, { t, sessionId, images: page === 'inputs', start, serverReady, addMedia, onDraft, canDelete }))
        : h(WorkflowBrowser, { t, sessionId, online: page === 'civitai', start, serverReady, readCanvas, onOpen, onSaved, canvasName, onDraft, discovery, heading }),
    )
  }

  return { LibraryPage }
}
