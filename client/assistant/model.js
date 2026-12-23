/** Model selection and reasoning-effort labels from session projections. */

/** Human label for a reasoning effort id; falls back to the adapter name. */
export function effortLabel(id, fallback, t) {
  const map = {
    off: 'effortOff', low: 'effortLow', medium: 'effortMedium', high: 'effortHigh', max: 'effortMax',
  }
  const key = id === undefined || id === '' ? 'effortDefault' : map[id]
  return key !== undefined ? t(key) : (fallback || String(id || t('effortDefault')))
}

/** Providers whose own routes accept `off` but do not offer it in their picker. */
const OFF_HIDDEN_PROVIDERS = new Set(['deepseek-account', 'deepseek-official'])

/**
 * Current model selection from a session projection's `modelSelection`
 * value. DSH versions expose `{ next, lastUsed }` (older ones a bare
 * `{ provider, model }`); the pending `next` wins when present.
 * @param {any} value - the `values.modelSelection` projection value.
 * @returns {any | null} the resolved selection, or null.
 */
export function resolveProjectedModel(value) {
  const candidate = value?.next ?? value?.lastUsed ?? value
  return candidate !== null && typeof candidate === 'object' && typeof candidate.provider === 'string'
    ? candidate
    : null
}

/**
 * The effort choices offered for the current model entry.
 * @param {any} entry - the model catalog item (`item.reasoning` optional).
 * @param {string} provider - provider route id.
 * @param {(key: string) => string} t - locale.
 * @returns {{ id?: string, label: string }[]} choices; empty when the model has no effort levels.
 */
export function modelEffortChoices(entry, provider, t) {
  const efforts = Array.isArray(entry?.reasoning?.efforts) ? entry.reasoning.efforts : []
  if (efforts.length === 0) return []
  const defaultEffort = entry.reasoning.defaultEffort
  const hideOff = OFF_HIDDEN_PROVIDERS.has(String(provider))
  /** @type {{ id?: string, label: string }[]} */
  const rows = defaultEffort === undefined ? [{ id: undefined, label: t('effortDefault') }] : []
  for (const effort of efforts) {
    if (hideOff && effort?.id === 'off' && effort.id !== defaultEffort) continue
    rows.push({ id: String(effort.id), label: effortLabel(String(effort.id), effort?.name, t) })
  }
  return rows
}
