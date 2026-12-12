/** In-memory ComfyUI workflow files shared by the two Host test suites. */
export function createUserdata() {
  /** @type {Map<string, {body: string, modified: number}>} */
  const files = new Map()
  /** @type {{file: string, url: string, overwrite: string | null, status: number, contentType: string}[]} */
  const writes = []
  const mock = { files, writes, query: '', fail: false, handle }

  /**
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {URL} url
   * @returns {boolean} whether this was a userdata request.
   */
  function handle(req, res, url) {
    const send = (status, data) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(data))
    }
    if (url.pathname === '/userdata') {
      mock.query = url.search
      if (mock.fail || !files.size) send(mock.fail ? 500 : 404, {})
      else send(200, [...files].map(([file, { body, modified }]) => ({
        path: file.slice('workflows/'.length), size: Buffer.byteLength(body), modified,
      })))
      return true
    }
    const match = url.pathname.match(/^\/userdata\/([^/]+)$/u)
    if (!match) return false
    const file = decodeURIComponent(match[1])
    if (req.method === 'GET') {
      const record = files.get(file)
      if (record) send(200, JSON.parse(record.body))
      else send(404, {})
      return true
    }
    if (req.method !== 'POST') return false
    // Like ComfyUI, check before reading the body. Only explicit false protects a file.
    const overwrite = url.searchParams.get('overwrite')
    const status = files.has(file) && overwrite === 'false' ? 409 : 200
    writes.push({ file, url: req.url, overwrite, status, contentType: req.headers['content-type'] })
    const chunks = []
    req.on('data', chunk => chunks.push(chunk))
    req.on('end', () => {
      if (status === 200) files.set(file, { body: Buffer.concat(chunks).toString(), modified: Date.now() })
      send(status, file)
    })
    return true
  }
  return mock
}
