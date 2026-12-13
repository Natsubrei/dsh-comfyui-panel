/** Capture the editor canvas as a PNG data URL for the Host. */
/**
 * Capture the editor canvas as a PNG data URL.
 *
 * The panel is the only place that can see the graph: the Host stores the
 * workflow JSON, not the pixels. LiteGraph paints every node, link, and
 * widget on one 2D canvas, so its `toDataURL` is exactly what the user is
 * looking at — zoom, pan and selection included.
 */
export function captureGraph(app) {
  const canvas = app?.canvas?.canvas
  if (canvas === undefined || canvas === null || typeof canvas.toDataURL !== 'function') {
    throw new Error('The editor canvas is not ready; if ComfyUI is stopped, start it from the panel and retry')
  }
  let dataUrl = canvas.toDataURL('image/png')
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/png')) {
    throw new Error('The editor canvas refused to serialize as PNG')
  }
  // The result route rejects a body over 1_000_000 characters before the
  // command is answered, and the panel used to swallow that 413. Shrink
  // until the data URL fits, with room for the JSON around it, and report
  // the size actually sent.
  const budget = 900_000
  let width = canvas.width
  let height = canvas.height
  let source = canvas
  while (dataUrl.length > budget && width > 1 && height > 1
    && typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const copy = document.createElement('canvas')
    width = Math.max(1, Math.round(width / 2))
    height = Math.max(1, Math.round(height / 2))
    copy.width = width
    copy.height = height
    copy.getContext('2d')?.drawImage(source, 0, 0, width, height)
    const next = copy.toDataURL('image/png')
    if (typeof next !== 'string' || !next.startsWith('data:image/png') || next.length >= dataUrl.length) break
    dataUrl = next
    source = copy
  }
  if (dataUrl.length > budget) {
    throw new Error('The screenshot is too large for the command channel; zoom out and retry')
  }
  return { kind: 'screenshot', dataUrl, width, height }
}
