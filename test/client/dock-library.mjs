/**
 * Panel geometry and the output/input library rules: the dock's width bounds,
 * the library request transport, and the deletion rules mirrored from the
 * Host's file checks.
 */
import assert from 'node:assert/strict'
import { mod, en, zh } from './harness.mjs'
import { LIBRARY_TIMEOUT_MS, UPLOAD_TIMEOUT_MS } from '../../client/library.js'

const { dockWidthBounds } = mod.__ops

// The divider fits the desk, which can be narrower than the browser viewport.
assert.deepEqual(dockWidthBounds(1200), { min: 280, max: 720 })
assert.deepEqual(dockWidthBounds(760), { min: 280, max: 428 })
assert.deepEqual(dockWidthBounds(320), { min: 138, max: 154 })
assert.deepEqual(dockWidthBounds(0), { min: 0, max: 0 })

// A confirmed delete sends no caller signal; AbortSignal.any(undefined) used to
// throw before the request left the browser, so the trash button did nothing.
{
  const original = globalThis.fetch
  const calls = []
  globalThis.fetch = async (url, init) => {
    calls.push({
      url: String(url), signal: init.signal,
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
    })
    return Response.json({ ok: true })
  }
  try {
    assert.deepEqual(await mod.__ops.libraryRequest('s1', { action: 'delete-input', name: 'a.png' }), { ok: true })
    assert.equal(calls[0].url, '/api/comfyui/library')
    assert.equal(calls[0].signal instanceof AbortSignal, true)
    assert.deepEqual(calls[0].body, { sessionId: 's1', action: 'delete-input', name: 'a.png' })
    const cancelled = new AbortController()
    cancelled.abort()
    await assert.rejects(mod.__ops.libraryRequest('s1', { action: 'inputs' }, cancelled.signal))
    const originalTimeout = AbortSignal.timeout
    const budgets = []
    AbortSignal.timeout = milliseconds => {
      budgets.push(milliseconds)
      return originalTimeout(milliseconds)
    }
    try {
      await mod.__ops.libraryRequest('s1', { action: 'inputs' })
      await mod.__ops.libraryRequest('s1', { action: 'upload' }, undefined, { name: 'clip.mp4' })
      await mod.__ops.libraryRequest('s1', { action: 'reuse', promptId: 'p1', outputId: 'o1' })
      assert.deepEqual(budgets, [LIBRARY_TIMEOUT_MS, UPLOAD_TIMEOUT_MS, UPLOAD_TIMEOUT_MS])
      assert.ok(UPLOAD_TIMEOUT_MS > LIBRARY_TIMEOUT_MS)
    } finally { AbortSignal.timeout = originalTimeout }
  } finally { globalThis.fetch = original }
}

// Deletion rules mirror the Host's file checks: one plain, non-hidden filename
// at a directory root, in that scope's media types.
{
  const {
    deletableMediaName, deleteConfirmMessage, deleteOutputArgs,
    outputRunAfterDelete, outputPageAfterEmpty, inputPageAfterDelete, shouldReloadAfterClear,
  } = mod.__ops
  for (const name of [
    'a.png', 'B.JPG', 'c.jpeg', 'd.webp', 'e.gif', 'f.apng', 'g.avif',
    'h.mp4', 'i.webm', 'j.mkv', 'k.mov', 'l.avi',
    'm.mp3', 'n.wav', 'o.ogg', 'p.flac', 'q.m4a', 'r.aac',
  ]) {
    assert.equal(deletableMediaName(name, 'output'), true, `output accepts ${name}`)
    assert.equal(deletableMediaName(name, 'input'), true, `input accepts ${name}`)
  }
  for (const name of ['a.bmp', 'a.svg']) {
    assert.equal(deletableMediaName(name, 'input'), false, `input refuses ${name}`)
  }
  for (const name of ['.hidden.png', '..png', 'dir/a.png', 'dir\\a.png', 'a\u0001.png', `${'a'.repeat(252)}.png`, 'a.png ']) {
    assert.equal(deletableMediaName(name, 'output'), false, `output refuses ${JSON.stringify(name)}`)
  }
  assert.equal(deletableMediaName(`${'a'.repeat(251)}.png`, 'output'), true, '255 characters is the limit')
  assert.equal(deletableMediaName('a.bmp', 'output'), false, 'extensions outside server/outputs.js stay hidden')
  assert.equal(deletableMediaName(null, 'output'), false)

  const pattern = "a$&b$'c$`d.png"
  assert.equal(deleteConfirmMessage(key => en[key], pattern), en.confirmDeleteFile.replace('{{name}}', () => pattern), 'a filename stays literal in the confirm prompt')
  assert.ok(!deleteConfirmMessage(key => en[key], pattern).includes('{{name}}'))

  for (const key of ['noMatches', 'noPageMatches']) assert.ok(!en[key].toLowerCase().includes('category'), `${key} names no category`)
  assert.ok(!zh.noMatches.includes('分类') && !zh.noPageMatches.includes('分类'), 'zh no-match copy names no category')
  assert.ok(en.filterPage.toLowerCase().includes('page') && zh.filterPage.includes('当前页'), 'the outputs filter names its page scope')

  assert.deepEqual(deleteOutputArgs({ promptId: 'p1' }, { id: 'out1', filename: 'root.png' }),
    { action: 'delete-output', name: 'root.png', promptId: 'p1', outputId: 'out1' }, 'output delete carries prompt and output ownership')

  const target = { promptId: 'p1', offset: 8 }
  const current = { promptId: 'p1', offset: 8, items: [{ id: 'a' }, { id: 'b' }] }
  assert.deepEqual(outputRunAfterDelete(current, target, 'a').items, [{ id: 'b' }])
  const anotherPage = { promptId: 'p1', offset: 0, items: [{ id: 'a' }] }
  assert.equal(outputRunAfterDelete(anotherPage, target, 'a'), anotherPage, 'a stale delete leaves another page alone')
  const anotherRun = { promptId: 'p2', offset: 8, items: [{ id: 'a' }] }
  assert.equal(outputRunAfterDelete(anotherRun, target, 'a'), anotherRun, 'a stale delete leaves another run alone')

  assert.equal(outputPageAfterEmpty({ promptId: 'p1', offset: 8, previousOffset: 0, items: [] }), null, 'the second page returns to the first')
  assert.deepEqual(outputPageAfterEmpty({ promptId: 'p1', offset: 16, previousOffset: 8, items: [] }), { promptId: 'p1', offset: 8 })
  assert.equal(outputPageAfterEmpty({ promptId: 'p1', offset: 8, previousOffset: 0, items: [{ id: 'a' }] }), undefined)
  assert.equal(outputPageAfterEmpty({ promptId: 'p1', items: [] }), undefined, 'the first page stays')

  const inputs = Array.from({ length: 40 }, (_, index) => `input-${index}.png`)
  const loaded = { query: '', items: inputs, total: 41, nextOffset: 40 }
  const afterPageDelete = inputPageAfterDelete(loaded, [], 'input-0.png')
  assert.equal(afterPageDelete.items.length, 39)
  assert.equal(afterPageDelete.total, 40)
  assert.equal(afterPageDelete.nextOffset, 39, '41 inputs minus one pulls the next offset back so nothing is skipped')
  assert.equal(inputPageAfterDelete(loaded, ['input-0.png'], 'input-0.png').nextOffset, 39, 'deleting a pinned upload that is on the page pulls the offset back once')
  const pinnedOnly = inputPageAfterDelete(loaded, ['input-40.png'], 'input-40.png')
  assert.equal(pinnedOnly.items.length, 40, 'a pinned upload off the page leaves the loaded page intact')
  assert.equal(pinnedOnly.total, 40)
  assert.equal(pinnedOnly.nextOffset, null, 'and no next page remains after it is gone')
  assert.equal(inputPageAfterDelete({ ...loaded, total: 50 }, ['input-40.png'], 'input-40.png').nextOffset, 40, 'a pinned upload off a middle page does not pull the offset back')
  assert.equal(inputPageAfterDelete(loaded, [], 'missing.png'), loaded, 'deleting a name that was never shown changes nothing')

  assert.equal(shouldReloadAfterClear('', '', true, false), true)
  assert.equal(shouldReloadAfterClear('', '', true, true), false, 'clearing the filter waits for an in-flight delete instead of aborting it')
  assert.equal(shouldReloadAfterClear('', 'upload.png', true, false), false)
  assert.equal(shouldReloadAfterClear('', '', false, false), false)
  assert.equal(shouldReloadAfterClear('cat', '', true, false), false)
}
