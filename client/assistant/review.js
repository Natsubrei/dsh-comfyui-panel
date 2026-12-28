/** The latest canvas edit stays reachable even after the chat scrolls away. */
export function createReviewCard(React) {
  const { createElement: h, useEffect, useState } = React
  const value = item => item === undefined ? '—' : JSON.stringify(item)
  return function ReviewCard({ review, t, running, onDone }) {
    const [pending, setPending] = useState('')
    const [error, setError] = useState('')
    const [expanded, setExpanded] = useState(true)
    const [confirmUndo, setConfirmUndo] = useState(false)
    useEffect(() => setConfirmUndo(false), [review])
    const busy = pending !== ''
    const blocked = running || busy
    const act = async (action, id = undefined) => {
      if (busy) return
      setPending(action)
      setError('')
      try {
        const result = await review.act(action, id)
        if (['reviewKept', 'reviewUndone', 'reviewCopied'].includes(result)) onDone(t(result))
        else if (result) setError(result)
      } catch {
        setError('reviewUnavailable')
      } finally { setPending('') }
    }
    const button = (action, key, primary = false) => h('button', {
      className: 'dsh-comfyui-button', type: 'button', disabled: blocked,
      'data-review-action': action, 'data-primary': primary || undefined,
      'aria-busy': pending === action || undefined,
      onClick: () => {
        if (action === 'undo' && !confirmUndo) {
          setConfirmUndo(true)
          return
        }
        setConfirmUndo(false)
        void act(action)
      },
    }, t(key))
    const conflict = review.conflict || error === 'reviewConflict'
    const title = review.changes.length ? t('reviewCount').replace('{{n}}', String(review.changes.length)) : t('modelEdited')
    return h('section', { className: 'dsh-comfyui-review', 'aria-label': title },
      h('button', { type: 'button', className: 'dsh-comfyui-review-toggle',
        'aria-expanded': expanded, onClick: () => setExpanded(!expanded) },
        h('strong', null, title), h('span', { title: review.name }, review.name),
        h('span', { 'aria-hidden': true }, expanded ? '▾' : '▸')),
      expanded && h(React.Fragment, null,
        !!review.changes.length && h('ul', { className: 'dsh-comfyui-review-list' }, review.changes.map((change, index) => {
          const label = `#${change.id} ${change.label}`
          return h('li', { key: index },
            h('div', null, change.locate ? h('button', {
              type: 'button', disabled: busy, className: 'dsh-comfyui-review-node',
              title: t('reviewLocate'), 'aria-label': `${t('reviewLocate')} ${label}`,
              onClick: () => void act('locate', change.id),
            }, label, h('span', { className: 'dsh-comfyui-review-locate' }, t('reviewLocateShort'))) : label, ' · ', t(`review_${change.kind}`), change.field ? ` ${change.field}` : ''),
            (change.from !== undefined || change.to !== undefined) && h('div', { className: 'dsh-comfyui-review-values' },
              h('del', null, value(change.from)), ' → ', h('ins', null, value(change.to))))
        })),
        conflict && h('div', { role: 'alert' }, t('reviewConflict')),
        error && error !== 'reviewConflict' && h('div', { role: 'alert' }, t(error)),
        running && h('div', { role: 'status' }, t('reviewWait')),
        h('div', { className: 'dsh-comfyui-review-actions' },
          button('keep', 'reviewKeep'),
          !conflict && button('undo', review.singleBatch ? 'reviewUndoBatch' : 'reviewUndo'),
          button('copy', 'reviewCopy')),
        confirmUndo && h('div', { className: 'dsh-comfyui-review-confirm' },
          h('p', { role: 'status' }, t('reviewUndoConfirm')),
          h('div', { className: 'dsh-comfyui-review-actions' },
            h('button', { type: 'button', className: 'dsh-comfyui-button', 'data-review-action': 'confirm-undo',
              disabled: blocked, onClick: () => { setConfirmUndo(false); void act('undo') } }, t('reviewConfirmUndo')),
            h('button', { type: 'button', className: 'dsh-comfyui-button', 'data-review-action': 'cancel-undo',
              disabled: busy, onClick: () => setConfirmUndo(false) }, t('reviewCancel')))),
      ))
  }
}
