import {
  deleteConfirmMessage, deletableMediaName, mediaAccept, resolveMediaKind,
} from '../media-rules.js'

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

/** Stop playback and drop the media source so a closed dialog releases decoders. */
export function releaseMediaElement(node) {
  if (node === null || node === undefined) return
  try { node.pause?.() } catch {}
  try {
    node.removeAttribute?.('src')
    node.load?.()
  } catch {}
}

export function createPageControls({ React, icon }) {
  const { createElement: h, useEffect, useLayoutEffect, useRef, useState } = React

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
                : /12 MB|20 MB|50 MB|100 MB/.test(message) ? 'fileLimit'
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

  function FilePicker({ label, accept, images, kind = 'image', title, onFile, busy, primary = true, inputRef = null }) {
    const localRef = useRef(null)
    const ref = inputRef ?? localRef
    const resolvedAccept = accept ?? (images ? mediaAccept(kind) : '.json,.zip')
    return h(React.Fragment, null,
      h('input', { type: 'file', hidden: true, ref, accept: resolvedAccept,
        onChange: event => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) onFile(file)
        },
      }), h('button', { type: 'button', className: 'dsh-comfyui-button', 'data-primary': primary ? 'true' : undefined,
        title,
        onClick: () => ref.current?.click(), disabled: busy, 'aria-busy': busy ? 'true' : undefined }, icon('upload'), label),
    )
  }

  /** @param {{src: string, name: string, kind?: 'image' | 'video' | 'audio', onClose: () => void, t: (key: string) => string, run?: any, onReview?: () => void}} props */
  function MediaPreview({ src, name, kind, onClose, t, run, onReview }) {
    const ref = useRef(null)
    const mediaRef = useRef(null)
    const mediaSetter = useRef(null)
    if (mediaSetter.current === null) {
      mediaSetter.current = node => {
        const previous = mediaRef.current
        if (previous !== null && previous !== node) releaseMediaElement(previous)
        mediaRef.current = node
      }
    }
    const [size, setSize] = useState('')
    const [failed, setFailed] = useState(false)
    const [actual, setActual] = useState(false)
    const mediaKind = resolveMediaKind(kind, name)
    const isImage = mediaKind === 'image'
    const kindLabel = mediaKind === 'video' ? t('mediaVideo') : mediaKind === 'audio' ? t('mediaAudio') : ''
    const close = () => {
      releaseMediaElement(mediaRef.current)
      onClose()
    }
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
    useEffect(() => {
      setSize('')
      setFailed(false)
      setActual(false)
    }, [src])
    useEffect(() => () => releaseMediaElement(mediaRef.current), [])
    const stage = mediaKind === 'video'
      ? h('div', { className: 'dsh-comfyui-media-stage dsh-comfyui-media-video', tabIndex: -1 },
        h('video', {
          key: src, ref: mediaSetter.current, src, controls: true, playsInline: true, preload: 'metadata',
          'aria-label': `${t('mediaPreview')} · ${name}`, onError: () => setFailed(true),
        }))
      : mediaKind === 'audio'
        ? h('div', { className: 'dsh-comfyui-media-stage dsh-comfyui-media-audio', tabIndex: -1 },
          h('div', { className: 'dsh-comfyui-audio-stage' },
            h('span', { className: 'dsh-comfyui-audio-icon', 'aria-hidden': true }, icon('start', 30)),
            h('strong', { title: name }, name),
            h('span', { className: 'dsh-comfyui-sheet-hint' }, t('mediaAudioStage')),
            h('audio', {
              key: src, ref: mediaSetter.current, src, controls: true, preload: 'metadata',
              'aria-label': `${t('mediaPreview')} · ${name}`, onError: () => setFailed(true),
            })))
        : h('div', { className: 'dsh-comfyui-media-stage', 'data-actual': actual, tabIndex: actual ? 0 : -1 },
          h('img', {
            src, alt: name, onError: () => setFailed(true),
            onLoad: event => setSize(`${event.currentTarget.naturalWidth} × ${event.currentTarget.naturalHeight}`),
          }))
    return h('dialog', {
      ref, className: 'dsh-comfyui-media-dialog', 'aria-label': `${t('mediaPreview')} · ${name}`,
      onCancel: event => { event.preventDefault(); close() },
      onKeyDown: event => { if (event.key === 'Escape') event.stopPropagation() },
      onClick: event => { if (event.target === event.currentTarget) close() },
    }, h('header', null,
      h('strong', { title: name }, name), isImage && size && h('span', null, size),
      kindLabel && h('span', { className: 'dsh-comfyui-media-kind', 'data-kind': mediaKind }, kindLabel),
      isImage && size && libraryButton(t(actual ? 'mediaFit' : 'mediaActual'), () => setActual(!actual)),
      h('button', { type: 'button', className: 'dsh-comfyui-button', 'data-media-close': '', 'aria-label': t('mediaClose'), title: t('mediaClose'), onClick: close }, icon('clear'))),
    failed
      ? h('div', { className: 'dsh-comfyui-media-failure', role: 'alert' },
        h('p', null, t(isImage ? 'mediaFailed' : 'mediaPlaybackFailed')),
        h('a', { href: src, target: '_blank', rel: 'noreferrer', download: name, className: 'dsh-comfyui-button' }, t('mediaOpen')))
      : stage,
    run ? h('footer', null,
      onReview && !failed ? libraryButton(t('runReview'), onReview) : null,
      h('span', null, `${t('mediaSource')} · ${run.promptId}`),
      run.startedAt != null && h('span', null, new Date(run.startedAt).toLocaleString()),
      Object.entries(run.seeds ?? {}).map(([id, seed]) => seed?.field && !seed.overridden && h('code', { key: id }, `${id}.${seed.field} = ${seed.value}`)),
      run.overrides?.map(item => h('code', { key: `${item.nodeId}.${item.field}` }, `${item.nodeId}.${item.field} = ${JSON.stringify(item.to)}`)),
    ) : null)
  }

  /** One lazy thumbnail per asset. Only explicit preview loads the original. */
  function mediaTile({ name, url, t, onPreview, kind, output = false }) {
    const mediaKind = resolveMediaKind(kind, name)
    const image = mediaKind === 'image'
    const extension = name.includes('.') ? name.split('.').pop().toUpperCase() : ''
    const label = `${t('mediaPreview')} · ${name}`
    const kindText = `${t(mediaKind === 'video' ? 'mediaVideo' : 'mediaAudio')}${extension ? ` · ${extension}` : ''}`
    const thumbnail = image ? h('img', { src: `${url}&preview=webp`, alt: '', loading: 'lazy', decoding: 'async',
      // Dimensions describe the decoded preview. Read the original only when opened.
      onLoad: event => {
        const img = event.currentTarget
        const tile = img.closest('.dsh-comfyui-media-tile')
        if (tile) tile.dataset.size = `${img.naturalWidth} × ${img.naturalHeight}`
      },
      onError: event => { event.currentTarget.hidden = true } })
      : mediaKind === 'video' ? h('span', { className: 'dsh-comfyui-media-thumb' },
        h('span', { className: 'dsh-comfyui-media-thumb-icon', 'aria-hidden': true }, icon('start', 24)),
        h('video', {
          className: 'dsh-comfyui-media-video', src: url, muted: true, playsInline: true, preload: 'metadata',
          tabIndex: -1, 'aria-hidden': 'true', onError: event => { event.currentTarget.hidden = true },
        }),
        h('span', { className: 'dsh-comfyui-media-badge', 'aria-hidden': true }, icon('start', 12), kindText))
      : null
    // Video already has a play icon behind the preview if decoding fails.
    const fallback = mediaKind === 'video' ? null : h('span', { className: 'dsh-comfyui-media-fallback' },
      icon(image ? 'inputs' : 'library', 24),
      image ? t('mediaFailed') : kindText)
    const preview = { type: 'button', onClick: () => onPreview?.({ src: url, name, kind: mediaKind }), 'aria-label': label, title: label, 'aria-haspopup': 'dialog' }
    return h('div', { key: url, className: 'dsh-comfyui-media-tile' },
      output ? h('a', { className: 'dsh-comfyui-media-link', href: url, download: name,
        'aria-label': t('runDownload').replace('{{filename}}', () => name) },
      thumbnail, fallback, h('span', { className: 'dsh-comfyui-run-file' },
        h('span', { title: name }, name), h('span', null, t('download'))))
        : h('button', { ...preview, className: 'dsh-comfyui-media-link' }, thumbnail, fallback, h('strong', { title: name }, name)),
      output && onPreview ? h('button', { ...preview, className: 'dsh-comfyui-media-zoom' }, icon('search')) : null)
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
