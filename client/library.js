/** Host library requests and the dependency-check draft copy. */
import { panelFetch } from './connection.js'

/** @param {string} sessionId @param {Record<string, any>} args @param {AbortSignal} [signal] @param {File} [file] */
export async function libraryRequest(sessionId, args, signal, file) {
  const query = file ? `?${new URLSearchParams({ file: file.name, action: args.action })}` : ''
  const timeout = AbortSignal.timeout(45_000)
  // Several callers (a confirmed delete, for one) have no caller signal;
  // `AbortSignal.any` rejects undefined, so fall back to the budget alone.
  const response = await panelFetch(`/api/comfyui/library${query}`, {
    method: 'POST', signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
    headers: { 'Content-Type': file ? 'application/octet-stream' : 'application/json' },
    body: file ?? JSON.stringify({ sessionId, ...args }),
  })
  const data = await response.json().catch(() => null)
  signal?.throwIfAborted()
  if (!response.ok || !data) {
    const err = new Error(data?.error ?? `HTTP ${response.status}`)
    if (typeof data?.code === 'string' && data.code !== '') /** @type {any} */ (err).code = data.code
    throw err
  }
  return data
}

/** Only explicit clicks place a quoted, bounded summary in the editable draft. */
export function dependencyDraft(t, entry, dependencies) {
  const details = {
    workflow: entry.name, versionId: entry.versionId,
    missingNodes: [...new Set(dependencies.missingNodes.map(node => node.type))].slice(0, 20),
    missingModels: [...new Set(dependencies.missingModels.map(item => item.value))].slice(0, 20),
    missingInputs: [...new Set((dependencies.missingInputs ?? []).map(item => item.value))].slice(0, 20),
    unverified: dependencies.unverified.length,
  }
  return `${t('draftCheck')}\n${JSON.stringify(details).slice(0, 3000)}`
}
