import { fromBufferPromise } from 'yauzl'

export const MAX_WORKFLOW_BYTES = 12_000_000

/** @param {any} graph */
export function validateWorkflow(graph) {
  if (!Array.isArray(graph?.nodes) || (graph.links != null && !Array.isArray(graph.links)) || graph.nodes.length > 5000 || !graph.nodes.every(node =>
    node && (Number.isSafeInteger(node.id) || (typeof node.id === 'string' && node.id.length > 0 && node.id.length <= 128)) && typeof node.type === 'string' && node.type.trim() && node.type.length <= 256)) {
    throw new Error('Expected ComfyUI UI workflow JSON with at most 5000 nodes')
  }
  if (new Set(graph.nodes.map(node => String(node.id))).size !== graph.nodes.length) throw new Error('Duplicate workflow node IDs')
  if (new Set(graph.nodes.map(node => node.type)).size > 256) throw new Error('Too many node types')
  return graph
}

/** Read workflow candidates in memory only. Never extract paths, load code or execute a graph.
 * @param {Buffer} bytes @param {string} name @param {AbortSignal} signal */
export async function readWorkflows(bytes, name, signal) {
  if (bytes.length > MAX_WORKFLOW_BYTES) throw new Error('Workflow file exceeds 12 MB')
  const parse = data => validateWorkflow(JSON.parse(data.toString('utf8').replace(/^\uFEFF/u, '')))
  if (!bytes.subarray(0, 2).equals(Buffer.from('PK'))) {
    try { return [{ name, workflow: parse(bytes) }] } catch { throw new Error('Expected a ComfyUI UI workflow JSON or ZIP') }
  }
  const zip = await fromBufferPromise(bytes, { lazyEntries: true })
  const items = []
  let remaining = MAX_WORKFLOW_BYTES
  try {
    if (zip.entryCount > 256) throw new Error('Too many ZIP entries')
    for await (const entry of zip.eachEntry()) {
      signal.throwIfAborted()
      if (!/\.json$/iu.test(entry.fileName) || entry.fileName.startsWith('__MACOSX/')) continue
      if (entry.uncompressedSize > remaining || items.length >= 32) throw new Error('ZIP exceeds 12 MB of JSON or 32 workflows')
      const stream = await zip.openReadStreamPromise(entry)
      const chunks = []
      for await (const chunk of stream) {
        signal.throwIfAborted()
        remaining -= chunk.length
        if (remaining < 0) throw new Error('ZIP exceeds 12 MB of JSON')
        chunks.push(chunk)
      }
      try { items.push({ name: entry.fileName, workflow: parse(Buffer.concat(chunks)) }) } catch { /* Config or API prompt. */ }
    }
  } finally { zip.close() }
  if (!items.length) throw new Error('ZIP contains no ComfyUI UI workflow JSON')
  return items
}
