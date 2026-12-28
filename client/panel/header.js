import { graphCounts } from '../pages/controls.js'
import { cancelLabel } from '../editor/events.js'

export function createPanelHeader({ React, icon, PanelIcon, DOCK_ID }) {
  const h = React.createElement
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

  /** @param {object} props - the current page, graph, run, and handlers. */
  function TopBar({ stats, syncLabel, syncAt, syncAlert, settingsDirty, runText, previewUrl, previewTitle, filesTitle, run, plan, page, canvasButton, assistantOpen, approvalPending, reviewPending, onPage, onCancel, onToggleAssistant, t }) {
    const hint = approvalPending ? t('approvalOpen') : reviewPending && !assistantOpen ? t('reviewOpen') : ''
    const assistantLabel = hint ? `${t('assistant')} · ${hint}` : t('assistant')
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
        'data-review': reviewPending && !assistantOpen && !approvalPending ? 'pending' : undefined,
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

  return { TopBar, StageOverlay }
}
