/**
 * Civitai search, download guards, and in-memory workflow reads. Fetch is stubbed.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { CivitaiAccessError, downloadCivitai, searchCivitai } from '../server/civitai.js'
import { createLibrary } from '../server/library.js'
import { MAX_WORKFLOW_BYTES, readWorkflows } from '../server/workflow-file.js'

const realFetch = globalThis.fetch
const calls = []
const signal = AbortSignal.timeout(8_000)
const ui = Buffer.from('{"nodes":[{"id":1,"type":"KSampler"}]}')
const hash = createHash('sha256').update(ui).digest('hex')
const key = 'civ-test-key'
const r2Host = 'civitai-delivery-worker-prod.5ac0637cfd0766c97916cefa3764fbdf.r2.cloudflarestorage.com'
const mix = Buffer.from('UEsDBBQAAAAAAAAAAAAfKKpnAgAAAAIAAAAJAAAAbm90ZXMudHh0bm9QSwMEFAAAAAAAAAAAAC6SREUrAAAAKwAAAAgAAABhcGkuanNvbnsiMSI6eyJjbGFzc190eXBlIjoiS1NhbXBsZXIiLCJpbnB1dHMiOnt9fX1QSwMEFAAAAAAAAAAAAPzAxokmAAAAJgAAABAAAABfX01BQ09TWC91aS5qc29ueyJub2RlcyI6W3siaWQiOjEsInR5cGUiOiJLU2FtcGxlciJ9XX1QSwMEFAAAAAAAAAAAAPzAxokmAAAAJgAAAA4AAABncmFwaHMvdWkuanNvbnsibm9kZXMiOlt7ImlkIjoxLCJ0eXBlIjoiS1NhbXBsZXIifV19UEsBAhQAFAAAAAAAAAAAAB8oqmcCAAAAAgAAAAkAAAAAAAAAAAAAAAAAAAAAAG5vdGVzLnR4dFBLAQIUABQAAAAAAAAAAAAukkRFKwAAACsAAAAIAAAAAAAAAAAAAAAAACkAAABhcGkuanNvblBLAQIUABQAAAAAAAAAAAD8wMaJJgAAACYAAAAQAAAAAAAAAAAAAAAAAHoAAABfX01BQ09TWC91aS5qc29uUEsBAhQAFAAAAAAAAAAAAPzAxokmAAAAJgAAAA4AAAAAAAAAAAAAAAAAzgAAAGdyYXBocy91aS5qc29uUEsFBgAAAAAEAAQA5wAAACABAAAAAA==', 'base64')
const slip = Buffer.from('UEsDBBQAAAAAAAAAAAD8wMaJJgAAACYAAAAKAAAALi4vdWkuanNvbnsibm9kZXMiOlt7ImlkIjoxLCJ0eXBlIjoiS1NhbXBsZXIifV19UEsBAhQAFAAAAAAAAAAAAPzAxokmAAAAJgAAAAoAAAAAAAAAAAAAAAAAAAAAAC4uL3VpLmpzb25QSwUGAAAAAAEAAQA4AAAATgAAAAAA', 'base64')

function model(type, nsfw, id, file, extra = {}) {
  return {
    id, name: 'Flow', type, nsfw, nsfwLevel: nsfw ? 8 : 1, tags: ['workflow'],
    creator: { username: 'ada' }, stats: { downloadCount: 9, thumbsUpCount: 4 },
    description: id === 1 ? '<p>Detail &amp; texture</p><script>bad()</script><img src="file"><p>2&#215;</p>' : null,
    modelVersions: [{ id: id * 10, description: 'Version notes', baseModel: 'SDXL 1.0', files: [{ primary: true, name: file, sizeKB: 3 }] }],
    ...extra,
  }
}
function json(value) {
  const body = JSON.stringify(value)
  return new Response(body, { headers: { 'content-length': String(Buffer.byteLength(body)) } })
}
function version(mode) {
  return {
    id: 42,
    nsfwLevel: mode === 'nsfw-level' ? 16 : 1,
    model: {
      name: mode === 'nsfw-name' ? 'Uncensored Pack' : 'Flow',
      type: mode === 'checkpoint' ? 'Checkpoint' : 'ComfyWorkflows',
      nsfw: mode === 'missing-flag' ? undefined : mode === 'nsfw',
      nsfwLevel: mode === 'nsfw-model-level' ? 4 : 1,
    },
    files: [{ primary: true, name: 'workflow.json', sizeKB: 1, hashes: { SHA256: mode === 'bad-hash' ? '00'.repeat(32) : hash }, downloadUrl: 'https://evil.example/direct' }],
  }
}

try {
  let mode = 'search'
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input))
    calls.push({ url, authorization: new Headers(init.headers).get('authorization') })
    if (!['civitai.com', 'b2.civitai.com', r2Host].includes(url.hostname)) throw new Error(`unexpected host ${url.hostname}`)
    if (url.pathname === '/api/v1/models') {
      return json({
        items: [
          model('ComfyWorkflows', false, 1, 'flow.json', { nsfwLevel: 1 }),
          model('Workflows', false, 2, 'flow.zip', { nsfwLevel: 2 }),
          model('Workflows', true, 3, 'nsfw.json'),
          model('Workflows', false, 6, 'r-rated.json', { nsfwLevel: 4 }),
          model('ComfyWorkflows', false, 7, 'xxx.json', { nsfwLevel: 17 }),
          model('Workflows', false, 8, 'missing-level.json', { nsfwLevel: undefined }),
          model('Workflows', false, 9, 'bad-tag.json', { tags: ['portrait', 'NSFW'] }),
          model('ComfyWorkflows', false, 10, 'bad-name.json', { name: '无码精修工作流' }),
          model('Workflows', undefined, 11, 'unknown.json'),
          model('Workflows', false, 12, 'mixed.json', { modelVersions: [{ id: 120, nsfwLevel: 7, images: [
            { type: 'image', nsfwLevel: 4, url: 'https://image.civitai.com/a/b/original=true/hidden.jpg' },
            { type: 'image', nsfwLevel: 1, url: 'https://image.civitai.com/a/b/original=true/safe.jpg' },
          ] }] }),
          model('Checkpoint', false, 4, 'model.safetensors'),
          model('Workflow', false, 5, 'singular.json'),
        ],
        metadata: { nextCursor: 'page-2', nextPage: 'https://evil.example/next' },
      })
    }
    if (url.pathname === '/api/v1/model-versions/42') return json(version(mode))
    if (url.pathname === '/api/download/models/42') {
      if (mode === '401') return new Response('unauthorized', { status: 401 })
      if (mode === '403') return new Response('forbidden', { status: 403 })
      if (mode === 'r2') return new Response(null, { status: 307, headers: { location: `https://${r2Host}/file/workflow.json?sig=abc` } })
      const location = mode === 'evil' ? 'https://evil.example/w' : 'https://b2.civitai.com/file/civitai-modelfiles/w'
      return new Response(null, { status: 307, headers: { location } })
    }
    if (mode === 'huge') return new Response(ui, { headers: { 'content-length': String(MAX_WORKFLOW_BYTES + 1) } })
    return new Response(ui)
  }

  const found = await searchCivitai({ query: ' flux ', sort: 'Newest' }, signal)
  const page = calls[0].url
  assert.deepEqual(page.searchParams.getAll('types'), ['ComfyWorkflows', 'Workflows'])
  assert.equal(page.searchParams.get('nsfw'), 'false')
  assert.equal(page.searchParams.get('limit'), '48')
  assert.equal(page.searchParams.get('sort'), 'Newest')
  assert.equal(page.searchParams.get('period'), 'AllTime')
  assert.equal(page.searchParams.get('query'), 'flux')
  assert.equal(page.searchParams.get('cursor'), null)
  assert.deepEqual(found.items.map(item => [item.versionId, item.format]), [[10, 'JSON'], [20, 'ZIP'], [60, 'JSON'], [70, 'JSON'], [80, 'JSON'], [90, 'JSON'], [100, 'JSON'], [120, null]], 'ratings, names and tags no longer hide results')
  assert.equal('hidden' in found, false)
  assert.equal(found.nextCursor, 'page-2')
  assert.equal('description' in found.items[0], false, 'tool responses stay concise')
  const unused = async () => { throw new Error('Unexpected ComfyUI call') }
  const library = createLibrary({ resolveKey: async () => key, fetchJson: unused, checkDependencies: unused,
    listLocal: unused, localGraph: unused, save: unused, ownedRun: unused, downloadOutputImage: unused })
  const panel = args => library.panel(new Request('https://panel.invalid/api/comfyui/library', {
    method: 'POST', body: JSON.stringify({ sessionId: 'test', ...args }), signal,
  }))
  const panelPage = await panel({ action: 'search', cursor: 'page-2', sort: 'Most Downloaded', period: 'Week' })
  assert.ok('nextCursor' in panelPage)
  assert.equal(panelPage.nextCursor, null)
  assert.equal('hidden' in panelPage, false)
  assert.deepEqual(panelPage.items.map(item => item.versionId), [10, 20, 60, 70, 80, 90, 100, 120])
  assert.deepEqual(panelPage.items.map(item => item.description), ['Detail & texture\n2×', 'Version notes', 'Version notes', 'Version notes', 'Version notes', 'Version notes', 'Version notes', ''])
  assert.equal(panelPage.items.at(-1).thumbnail, 'https://image.civitai.com/a/b/width=320/safe.jpg')
  assert.equal(calls[1].url.searchParams.get('cursor'), 'page-2')
  assert.equal(calls[1].url.searchParams.get('period'), 'Week')
  assert.equal(calls[1].url.searchParams.get('nsfw'), 'false')
  await assert.rejects(panel({ action: 'search', period: 'Forever' }), /Invalid Civitai search/)
  await assert.rejects(searchCivitai({ sort: 'Popular' }, signal), /Invalid Civitai search/)
  assert.equal(calls.length, 2)
  assert.ok(calls.every(call => call.url.hostname === 'civitai.com'))

  calls.length = 0
  mode = 'ok'
  const file = await downloadCivitai(42, async () => key, signal)
  assert.equal(file.name, 'workflow.json')
  assert.ok(file.bytes.equals(ui))
  assert.deepEqual(calls.map(call => call.authorization), [null, `Bearer ${key}`, null])
  assert.ok(calls.every(call => !call.url.href.includes(key) && !call.url.href.includes('evil.example')))

  calls.length = 0
  mode = 'r2'
  const r2File = await downloadCivitai(42, async () => key, signal)
  assert.equal(r2File.name, 'workflow.json')
  assert.ok(r2File.bytes.equals(ui))
  assert.deepEqual(calls.map(call => call.url.hostname), ['civitai.com', 'civitai.com', r2Host])
  assert.deepEqual(calls.map(call => call.authorization), [null, `Bearer ${key}`, null])

  mode = '401'
  await assert.rejects(downloadCivitai(42, async () => undefined, signal), error => {
    assert.ok(error instanceof CivitaiAccessError)
    assert.equal(error.code, 'civitai_access')
    assert.match(error.message, /Civitai requires access/)
    return true
  })
  mode = '403'
  await assert.rejects(downloadCivitai(42, async () => key, signal), error => {
    assert.ok(error instanceof CivitaiAccessError)
    assert.equal(error.code, 'civitai_access')
    assert.match(error.message, /Civitai requires access/)
    return true
  })

  mode = 'checkpoint'
  await assert.rejects(downloadCivitai(42, async () => { throw new Error('key used') }, signal), /public Civitai workflow/)
  mode = 'nsfw'
  await assert.rejects(downloadCivitai(42, async () => { throw new Error('key used') }, signal), /public Civitai workflow/)
  mode = 'missing-flag'
  await assert.rejects(downloadCivitai(42, async () => { throw new Error('key used') }, signal), /public Civitai workflow/)
  // Ratings, names and tags no longer block a download.
  mode = 'nsfw-level'
  const downloaded = await panel({ action: 'download', versionId: 42 })
  assert.ok('files' in downloaded)
  assert.equal(downloaded.files[0].workflow.nodes[0].type, 'KSampler')
  mode = 'nsfw-model-level'
  assert.ok((await downloadCivitai(42, async () => key, signal)).bytes.equals(ui))
  mode = 'nsfw-name'
  assert.ok((await downloadCivitai(42, async () => key, signal)).bytes.equals(ui))
  mode = 'evil'
  await assert.rejects(downloadCivitai(42, async () => key, signal), /Unsupported Civitai download host/)
  mode = 'huge'
  await assert.rejects(downloadCivitai(42, async () => key, signal), /larger than 12 MB/)
  mode = 'bad-hash'
  await assert.rejects(downloadCivitai(42, async () => key, signal), /checksum mismatch/)
  assert.ok(calls.every(call => ['civitai.com', 'b2.civitai.com', r2Host].includes(call.url.hostname)))

  assert.equal((await readWorkflows(ui, 'ui.json', signal))[0].workflow.nodes[0].type, 'KSampler')
  await assert.rejects(readWorkflows(Buffer.from('{"1":{"class_type":"KSampler","inputs":{}}}'), 'api.json', signal), /JSON or ZIP/)
  assert.deepEqual((await readWorkflows(mix, 'pack.zip', signal)).map(item => item.name), ['graphs/ui.json'])
  await assert.rejects(readWorkflows(Buffer.alloc(MAX_WORKFLOW_BYTES + 1), 'big.json', signal), /exceeds 12 MB/)
  await assert.rejects(readWorkflows(slip, 'slip.zip', signal), /invalid relative path/)
  console.log('civitai test passed')
} finally {
  globalThis.fetch = realFetch
}
