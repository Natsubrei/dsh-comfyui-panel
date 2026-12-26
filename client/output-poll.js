// The editor reports success before the Host has collected the output files.
const idleStatuses = new Set(['completed', 'error', 'interrupted', 'cancelled', 'lost'])

/**
 * Poll only while visible. Abort on hide or navigation so late responses
 * cannot update the next view or schedule a second timer.
 * @param {(signal: AbortSignal) => Promise<string | null>} read
 * @param {Pick<Document, 'hidden' | 'addEventListener' | 'removeEventListener'>} [page]
 */
export function pollOutputs(read, page = document) {
  let controller = new AbortController()
  let timer

  /** @param {AbortSignal} signal */
  async function poll(signal) {
    const status = await read(signal)
    if (signal.aborted) return
    const idle = status === null || idleStatuses.has(status)
    timer = setTimeout(() => void poll(signal), idle ? 10_000 : 2000)
  }

  function stop() {
    controller.abort()
    clearTimeout(timer)
  }

  function resume() {
    stop()
    if (page.hidden) return
    controller = new AbortController()
    void poll(controller.signal)
  }

  page.addEventListener('visibilitychange', resume)
  resume()
  return () => {
    page.removeEventListener('visibilitychange', resume)
    stop()
  }
}
