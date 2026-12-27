import { deleteConfirmMessage, deletableMediaName } from '../media-rules.js'

/** Some IMEs end composition just before the confirming keydown.
 * @param {{isComposing?: boolean, keyCode?: number}} event @returns {boolean} */
export function isComposingKey(event) {
  return event.isComposing === true || event.keyCode === 229
}

/** @param {(key: string) => string} t @param {{nodes: number, links: number}} graph */
export function graphCounts(t, { nodes, links }) {
  return [t(nodes === 1 ? 'oneNode' : 'nodeCount').replace('{{n}}', String(nodes)),
    t(links === 1 ? 'oneLink' : 'linkCount').replace('{{n}}', String(links))].join(' · ')
}

export function createPageControls({ React, icon }) {
  const { createElement: h, useLayoutEffect, useRef, useState } = React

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

  /** Shared page headings keep the search controls and status messages in the same place. */
  function pageHeading(title, subtitle = '', actions = null) {
    return h('header', { className: 'dsh-comfyui-page-head' },
      h('div', null, h('h2', null, title), subtitle ? h('p', null, subtitle) : null), actions)
  }

  return { useLibraryTask, SearchField, libraryButton, libraryStateBanner, libraryStartButton, FilePicker, MediaPreview, mediaTile, MediaDeleteButton, pageHeading }
}
