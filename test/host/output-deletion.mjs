/**
 * Output deletion ownership, paging and polling.
 *
 * Pure in-memory checks: no real files, processes or ComfyUI services involved.
 */
import assert from 'node:assert/strict'

export async function runOutputDeletion() {
  {
    const { createLibrary } = await import('../../server/library.js')
    const { outputPage, createDeletedOutputTracker } = await import('../../server/execution.js')
    const names = Array.from({ length: 10 }, (_, i) => `file-${i}.png`)
    const run = {
      outputs: {
        1: { images: names.map(filename => ({ filename, subfolder: '', type: 'output' })) },
        2: { images: [{ filename: 'sub.png', subfolder: 'batch', type: 'output' }] },
      },
    }
    const page = outputPage(run, 0)
    const second = outputPage(run, 8)
    const idOf = name => [...page.items, ...second.items].find(item => item.filename === name)?.id
    const calls = []
    const lib = createLibrary({
      fetchJson: async () => { throw new Error('no network') },
      resolveKey: async () => undefined,
      checkDependencies: async () => { throw new Error('unused') },
      listLocal: async () => ({ items: [] }),
      localGraph: async () => ({}),
      save: async () => ({ name: 'unused' }),
      ownedRun: async (sessionId, promptId) => (sessionId === 's1' && promptId === 'p1' ? run : null),
      downloadOutputImage: async () => ({ reason: 'unused' }),
      deleteMedia: (scope, name) => { calls.push({ scope, name }); return { deleted: true, scope: String(scope), name: String(name) } },
    })
    const panel = args => lib.panel(new Request('http://host/api/comfyui/library', {
      method: 'POST', body: JSON.stringify({ sessionId: 's1', ...args }),
    }))
    // Wrong session's prompt, missing ids, mismatched name/id, and subfolder items never reach deleteMedia.
    const badRequests = [
      { action: 'delete-output', name: 'file-1.png', promptId: 'p-foreign', outputId: idOf('file-1.png') },
      { action: 'delete-output', name: 'file-1.png', outputId: idOf('file-1.png') },
      { action: 'delete-output', name: 'file-1.png', promptId: 'p1' },
      { action: 'delete-output', name: 'file-1.png', promptId: 'p1', outputId: idOf('file-2.png') },
      { action: 'delete-output', name: 'file-2.png', promptId: 'p1', outputId: idOf('file-1.png') },
      { action: 'delete-output', name: 'sub.png', promptId: 'p1', outputId: idOf('sub.png') },
    ]
    for (const args of badRequests) await assert.rejects(panel(args), /Select a top-level output/u)
    await assert.rejects(lib.panel(new Request('http://host/api/comfyui/library', {
      method: 'POST', body: JSON.stringify({ sessionId: 's2', action: 'delete-output', name: 'file-1.png', promptId: 'p1', outputId: idOf('file-1.png') }),
    })), /Select a top-level output/u)
    assert.deepEqual(calls, [], 'unowned or non-top-level requests never call deleteMedia')
    // Deletion failure propagates instead of being reported as deleted.
    const failingLib = createLibrary({
      fetchJson: async () => { throw new Error('no network') },
      resolveKey: async () => undefined,
      checkDependencies: async () => { throw new Error('unused') },
      listLocal: async () => ({ items: [] }),
      localGraph: async () => ({}),
      save: async () => ({ name: 'unused' }),
      ownedRun: async () => run,
      downloadOutputImage: async () => ({ reason: 'unused' }),
      deleteMedia: () => { throw new Error('disk busy') },
    })
    await assert.rejects(failingLib.panel(new Request('http://host/api/comfyui/library', {
      method: 'POST', body: JSON.stringify({ sessionId: 's1', action: 'delete-output', name: 'file-1.png', promptId: 'p1', outputId: idOf('file-1.png') }),
    })), /disk busy/u)
    // A valid top-level output calls deleteMedia once and never touches input scope.
    const ok = await panel({ action: 'delete-output', name: 'file-1.png', promptId: 'p1', outputId: idOf('file-1.png') })
    assert.deepEqual(ok, { deleted: true, scope: 'output', name: 'file-1.png' })
    assert.deepEqual(calls, [{ scope: 'output', name: 'file-1.png' }])

    // Polling filter + paging: deleted items stay gone from history-backed pages and
    // past-end offsets land on a non-empty page; regeneration revives the file.
    const onDisk = new Set(names)
    const tracker = createDeletedOutputTracker((_dir, name) => onDisk.has(name))
    const outputDir = '/virtual/output'
    for (const name of ['file-0.png', 'file-8.png', 'file-9.png']) {
      onDisk.delete(name)
      tracker.remember(outputDir, name)
    }
    const page0After = outputPage(run, 0, item => tracker.isDeleted(outputDir, item))
    assert.equal(page0After.total, 8)
    assert.deepEqual(page0After.items.map(item => item.filename), [...names.slice(1, 8), 'sub.png'])
    const fallback = outputPage(run, 8, item => tracker.isDeleted(outputDir, item))
    assert.ok(fallback.items.length > 0, 'past-end offset returns remaining items instead of an empty page')
    assert.ok(fallback.previousOffset === null || fallback.previousOffset < fallback.offset)
    assert.equal(fallback.nextOffset, null)
    // Empty run after deletions still yields well-formed offsets.
    const allGone = { outputs: { 1: { images: [{ filename: 'only.png', subfolder: '', type: 'output' }] } } }
    onDisk.delete('only.png')
    tracker.remember(outputDir, 'only.png')
    const emptyPage = outputPage(allGone, 8, item => tracker.isDeleted(outputDir, item))
    assert.deepEqual(emptyPage, { items: [], total: 0, offset: 0, previousOffset: null, nextOffset: null })
    // Subfolder items with a matching filename are not filtered by a top-level deletion.
    const subSame = { outputs: { 1: { images: [{ filename: 'file-0.png', subfolder: 'batch', type: 'output' }] } } }
    assert.equal(outputPage(subSame, 0, item => tracker.isDeleted(outputDir, item)).items.length, 1)
    // File regenerated on disk becomes visible again and clears its deletion mark.
    const marksBeforeRegen = tracker.size
    onDisk.add('file-0.png')
    assert.ok(outputPage(run, 0, item => tracker.isDeleted(outputDir, item)).items.some(item => item.filename === 'file-0.png'))
    assert.equal(tracker.size, marksBeforeRegen - 1, 'regenerated file clears only its own mark')
  }
}
