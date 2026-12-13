/** Panel-side command receipt cache helpers (PR 1). */
export const COMMAND_RECEIPT_TTL_MS = 5 * 60_000

/**
 * Receipts the Host has not accepted yet, oldest first.
 *
 * A claimed command is never handed out again, so a receipt whose POST
 * failed cannot wait for its command to be redelivered. The poll loop
 * resends these after every successful poll instead. Expired entries are
 * dropped here; accepted ones stay until they expire so a command id that
 * did come back is answered from the cache rather than run again.
 *
 * @param {Map<string, { at: number, payload: any, accepted: boolean }>} cache - the panel's receipt cache.
 * @param {number} now - current time.
 * @param {number} ttlMs - how long a receipt is kept.
 * @returns {any[]} payloads still waiting for the Host.
 */
export function unacceptedReceipts(cache, now, ttlMs) {
  const pending = []
  for (const [id, entry] of [...cache.entries()].sort((a, b) => a[1].at - b[1].at)) {
    if (now - entry.at > ttlMs) {
      cache.delete(id)
      continue
    }
    if (entry.accepted !== true) pending.push(entry.payload)
  }
  return pending
}
/**
 * Resend every receipt the Host has not accepted, without running anything.
 * @param {Map<string, { at: number, payload: any, accepted: boolean }>} cache - the panel's receipt cache.
 * @param {(payload: any) => Promise<boolean>} post - sends one cached payload and reports whether the Host accepted it.
 * @param {number} [now] - current time.
 * @param {number} [ttlMs] - how long a receipt is kept.
 * @returns {Promise<number>} how many receipts the Host accepted this time.
 */
export async function flushCommandReceipts(cache, post, now = Date.now(), ttlMs = COMMAND_RECEIPT_TTL_MS) {
  let accepted = 0
  for (const payload of unacceptedReceipts(cache, now, ttlMs)) {
    let ok = false
    try {
      ok = await post(payload) === true
    } catch {
      ok = false
    }
    if (!ok) continue
    const entry = cache.get(payload.id)
    if (entry !== undefined) entry.accepted = true
    accepted += 1
  }
  return accepted
}
