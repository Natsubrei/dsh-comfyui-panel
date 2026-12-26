/**
 * DSH's composer submission policy (ui-conversation/input/submission-policy.ts):
 * the live `busyEnter` preference (queue or steer while a turn runs), the
 * gesture-to-mode mapping, and the empty-draft accelerated-Enter gesture that
 * steers every queued message into the running turn.
 */
export const DEFAULT_BUSY_ENTER = 'queue'

export function normalizeBusyEnter(value) {
  return value === 'steer' ? 'steer' : DEFAULT_BUSY_ENTER
}

export function resolveSubmitMode(preferred, running, gesture, steeringAvailable) {
  if (!running || !steeringAvailable) return 'queue'
  if (gesture === 'enter') return preferred
  return preferred === 'queue' ? 'steer' : 'queue'
}

function readStore(entry, sessionId) {
  if (typeof entry?.inject !== 'function') return null
  for (const argument of [sessionId ?? undefined, undefined]) {
    try {
      const store = entry.inject(argument)?.hooks?.busyEnter
      if (store && typeof store.getSnapshot === 'function' && typeof store.subscribe === 'function') {
        return store
      }
    } catch {
      // Try the next binding shape; session-free inject omits the argument.
    }
  }
  return null
}

/**
 * Subscribe to the Host's `busyEnter` SnapshotStore through the
 * `conversation.composer.bar` slot's inject face, the same source DSH's
 * InputBar reads. Falls back to `'queue'` (and keeps working without
 * `slots.entries`) when the slot registry is not composed.
 */
export function watchBusyEnter(ctx, sessionId, onChange) {
  let slots = null
  try { slots = ctx?.get?.('slots') } catch { slots = null }
  if (slots === null || slots === undefined) {
    onChange(DEFAULT_BUSY_ENTER)
    return () => {}
  }
  let store = null
  let unsubscribeStore = null
  const bind = () => {
    let next = null
    if (typeof slots.entries === 'function') {
      try {
        const entries = slots.entries('conversation.composer.bar') ?? []
        const preferred = entries.find(entry => entry?.locale === 'ui-conversation')
        next = (preferred && readStore(preferred, sessionId))
          || entries.map(entry => readStore(entry, sessionId)).find(Boolean)
          || null
      } catch {
        next = null
      }
    }
    if (next === store) {
      onChange(normalizeBusyEnter(store?.getSnapshot()))
      return
    }
    unsubscribeStore?.()
    unsubscribeStore = null
    store = next
    if (store !== null) {
      try {
        unsubscribeStore = store.subscribe(() => onChange(normalizeBusyEnter(store.getSnapshot())))
      } catch {
        unsubscribeStore = null
      }
    }
    onChange(normalizeBusyEnter(store?.getSnapshot()))
  }
  bind()
  let unsubscribeSlots = null
  if (typeof slots.subscribe === 'function') {
    try {
      unsubscribeSlots = slots.subscribe('conversation.composer.bar', bind)
    } catch {
      unsubscribeSlots = null
    }
  }
  return () => {
    unsubscribeStore?.()
    unsubscribeSlots?.()
  }
}
