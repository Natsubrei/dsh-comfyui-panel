/** Model selection and reasoning-effort labels from session projections. */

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

/** Providers whose own routes accept `off` but do not offer it in their picker. */
const OFF_HIDDEN_PROVIDERS = new Set(['deepseek-account', 'deepseek-official'])

/**
 * The effort choices DSH's ModelSelect offers, with its labels: the catalog's
 * own `name` verbatim (Off / Low / High / Max), never a translated 低/高, and
 * `Default` when the provider declares no default effort. DeepSeek's own
 * routes hide `off` unless it is the model's default, the way DSH hides it.
 * @param {any} entry - the model catalog item (`item.reasoning` optional).
 * @param {string} provider - provider route id.
 * @param {(key: string) => string} t - locale.
 * @returns {{ id?: string, label: string }[]} choices; empty when the model has no effort levels.
 */
export function modelEffortChoices(entry, provider, t) {
  const reasoning = entry?.reasoning
  const efforts = Array.isArray(reasoning?.efforts) ? reasoning.efforts : []
  if (efforts.length === 0) return []
  const defaultEffort = reasoning.defaultEffort
  const hideOff = OFF_HIDDEN_PROVIDERS.has(String(provider))
  /** @type {{ id?: string, label: string }[]} */
  const rows = defaultEffort === undefined ? [{ id: undefined, label: t('effortDefault') }] : []
  for (const effort of efforts) {
    if (hideOff && effort?.id === 'off' && effort.id !== defaultEffort) continue
    const name = typeof effort?.name === 'string' && effort.name !== '' ? effort.name : String(effort.id)
    rows.push({ id: String(effort.id), label: name })
  }
  return rows
}
