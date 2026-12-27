import { panelUrl as PANEL_URL } from '../connection.js'
import { libraryRequest } from '../library.js'
import { deletableMediaName, inputPageAfterDelete, shouldReloadAfterClear } from '../media-rules.js'
import { createWorkflowBrowser } from './workflows.js'

export function createLibraryPage({ React, icon, controls, copyText }) {
  const { createElement: h, useEffect, useLayoutEffect, useRef, useState } = React
  const { useLibraryTask, SearchField, libraryButton, libraryStateBanner, libraryStartButton, pageHeading, FilePicker, MediaPreview, mediaTile, MediaDeleteButton } = controls
  const { WorkflowBrowser } = createWorkflowBrowser({ React, icon, controls })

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

  return { LibraryPage }
}
