/**
 * A second Host on the same storage medium: restored workflow, outputs,
 * library, legacy slots and the portable-bundle folder.
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../../index.js'
import {
  OUTPUT_IMAGES, PNG_BYTES, UPSTREAM_PORT, addAgent, createHost, createStorage, delay, fakeAttachments,
  fakeLlm, host, mock, parse, storage, userdataWrites,
} from './fixtures.mjs'
import { exec } from './graph-sync.mjs'
import { comfyRoot } from './service.mjs'

/** @type {ReturnType<typeof createHost>} */
export let host2
/** @type {ReturnType<typeof addAgent>} */
export let s1Again

export async function runRestoredHost() {
  // A second Host with the same medium restores the workflow and its tools.
  const storage2 = createStorage(storage.state)
  host2 = createHost(storage2)
  host2.services.set('attachments', fakeAttachments)
  host2.services.set('llm', fakeLlm)
  s1Again = addAgent(host2, 's1')
  apply(host2, { upstream: `http://127.0.0.1:${UPSTREAM_PORT}`, prefix: '/comfyui' })
  await delay(50)
  assert.ok(s1Again.tools.has('comfyui_graph_read'), 'a restored session should get tools')
  const restoredService = await (await host2.fetches.get('/api/comfyui/service').fetch(new Request('http://127.0.0.1/api/comfyui/service'))).json()
  assert.equal(restoredService.settings.cwd, comfyRoot)
  const restoredAgain = parse(await s1Again.tools.get('comfyui_graph_read').execute({}, exec))
  assert.ok(restoredAgain.revision >= 1)
  assert.equal(restoredAgain.nodes.find(node => node.id === 7).widgets.steps, 12)
  // Retrieve the earlier run by id after a Host restart, with no resubmission.
  mock.history.p1.outputs = { 7: { images: OUTPUT_IMAGES } }
  const outputs = s1Again.tools.get('comfyui_outputs')
  const earlierSubmissions = mock.queuedBodies.length
  const earlierDownloads = mock.viewRequests.length
  const metadata = parse(await outputs.execute({ promptId: 'p1', mode: 'metadata' }, exec))
  assert.equal(metadata.status, 'completed')
  assert.equal('outputs' in metadata, false)
  const raw = parse(await outputs.execute({ promptId: 'p1', mode: 'metadata', includeRaw: true }, exec))
  assert.deepEqual(raw.outputs[7].images, OUTPUT_IMAGES)
  assert.deepEqual(raw.items, metadata.items)
  assert.equal(mock.viewRequests.length, earlierDownloads)
  {
    const route = host2.fetches.get('/api/comfyui/library')
    assert.equal(route.requestBody, 'buffered')
    const request = (args, sessionId = 's1') => route.fetch(new Request('http://localhost/api/comfyui/library', {
      method: 'POST', body: JSON.stringify({ ...args, sessionId }),
    }))
    const tool = s1Again.tools.get('comfyui_library')
    const inputs = parse(await tool.execute({ action: 'inputs' }, exec))
    // The loader's own list decides which extensions it can open; the Host
    // only rejects unsafe path-like names.
    assert.deepEqual(inputs.items, ['one.png', 'two.jpg', 'three.txt'])
    assert.deepEqual(await (await request({ action: 'inputs' })).json(), inputs)
    const models = await (await request({ action: 'models', query: 'MODEL' })).json()
    assert.deepEqual(models.categories, ['ipadapter', 'checkpoints'])
    assert.equal(models.folder, 'checkpoints')
    assert.deepEqual(models.items, ['folder/model.safetensors'])
    const customModels = await (await request({ action: 'models', folder: 'ipadapter', query: 'FACE' })).json()
    assert.equal(customModels.folder, 'ipadapter')
    assert.deepEqual(customModels.items, ['plus/face.safetensors'])
    for (const folder of ['..', 'configs', 'custom_nodes', 'datasets', 'bad/name']) {
      const rejected = await request({ action: 'models', folder })
      assert.equal(rejected.status, 400)
      assert.equal((await rejected.json()).error, 'Unknown ComfyUI model folder')
    }
    const reuse = { action: 'reuse', promptId: 'p1', outputId: metadata.items[1].id }
    assert.equal((await request(reuse, 's2')).status, 400)
    assert.equal((await request({ ...reuse, outputId: 'unknown' })).status, 400)
    assert.equal(mock.viewRequests.length, earlierDownloads)
    assert.equal(parse(await tool.execute(reuse, exec)).input, 'reused (1).png')
    assert.equal(mock.viewRequests.at(-1).subfolder, 'batch')
    const graph = { nodes: [{ id: 1, type: 'CheckpointLoaderSimple', widgets_values: ['other.safetensors'] }] }
    const preview = await (await request({ action: 'preview', workflow: graph })).json()
    assert.equal(preview.dependencies.missingModels[0].value, 'other.safetensors')
    assert.equal(preview.source, undefined)
    const save = { action: 'save', name: 'From library', workflow: graph }
    const race = await Promise.all([request(save), request(save)])
    assert.deepEqual(race.map(res => res.status).sort(), [200, 400])
    const accepted = await race.find(res => res.status === 200).json()
    const rejectedSave = await race.find(res => res.status === 400).json()
    assert.deepEqual(accepted, { name: 'From library', replaced: false })
    assert.match(rejectedSave.error, /already exists/i)
    const named = await (await request({ action: 'preview', name: save.name })).json()
    assert.deepEqual(named.workflow, graph)
    assert.equal(named.source, undefined)
    assert.equal('persistence' in named, false)
    const local = await (await request({ action: 'local' })).json()
    assert.ok(local.items.some(item => item.name === 'From library'))
    assert.ok(local.items.every(item => Object.keys(item).join() === 'name'))
    const libraryWrites = userdataWrites.filter(write => write.file === 'workflows/From library.json')
    assert.ok(libraryWrites.length >= 2 && libraryWrites.every(write => write.overwrite === 'false'))
    assert.equal(libraryWrites.filter(write => write.status === 200).length, 1, 'the panel cannot overwrite')
    assert.equal((await request({ action: 'preview', workflow: { prompt: {} } })).status, 400)
    assert.equal(mock.queuedBodies.length, earlierSubmissions)
  }

  {
    // Historical DSH workflow rows stay in storage, but the panel no longer lists
    // or reads them. The model tool never gained action "legacy".
    const legacyGraph = { nodes: [{ id: 1, type: 'CheckpointLoaderSimple', widgets_values: ['other.safetensors'] }] }
    const oldSlot = {
      name: 'old-slot',
      workflow: legacyGraph,
      revision: 4,
      nodes: 1,
      links: 0,
      sourceSessionId: 'retired-session',
      createdAt: 10,
      updatedAt: 30,
    }
    storage.state.workflows.set(oldSlot.name, oldSlot)
    const route = host2.fetches.get('/api/comfyui/library')
    const request = args => route.fetch(new Request('http://localhost/api/comfyui/library', {
      method: 'POST', body: JSON.stringify({ sessionId: 's1', ...args }),
    }))
    const listed = await (await request({ action: 'local' })).json()
    assert.equal('legacy' in listed, false)
    assert.equal(listed.items.some(item => item.name === 'old-slot'), false)
    const removed = await request({ action: 'legacy', name: 'old-slot' })
    assert.equal(removed.status, 400)
    assert.match((await removed.json()).error, /Unknown library action/u)
    await assert.rejects(
      s1Again.tools.get('comfyui_library').execute({ action: 'legacy', name: 'old-slot' }, exec),
      /Unknown library action/u,
    )
    assert.equal(storage.state.workflows.get('old-slot'), oldSlot)
    assert.equal(storage2.puts.includes('workflows'), false)
  }

  const attachments = await outputs.execute({ promptId: 'p1' }, exec)
  assert.equal('outputs' in parse(attachments), false)
  assert.equal(attachments.images.length, 4)
  const outputWorkspace = mkdtempSync(join(tmpdir(), 'dsh-comfyui-output-test-'))
  try {
    const workspaceExec = { ...exec, agent: { ...exec.agent, session: { ...exec.agent.session, header: { cwd: outputWorkspace } } } }
    const copy = parse(await outputs.execute({ promptId: 'p1', mode: 'save' }, workspaceExec))
    assert.equal('outputs' in copy, false)
    assert.equal(copy.saved.length, 4)
    for (const file of copy.saved) {
      assert.ok(file.path.startsWith(join(outputWorkspace, 'comfyui-')))
      assert.deepEqual(readFileSync(file.path), PNG_BYTES)
    }
  } finally {
    rmSync(outputWorkspace, { recursive: true, force: true })
  }
  {
    // A separate prompt lets the restored Host fetch a fresh history entry;
    // the tool lists, saves, and refuses non-image attachment for the unified
    // image/video/audio output set.
    storage.state.run_owners.set('p-media', { sessionId: 's1' })
    mock.history['p-media'] = {
      status: { status_str: 'success', completed: true, messages: [] },
      outputs: {
        7: {
          images: [{ filename: 'frame_0001.png', subfolder: '', type: 'output' }],
          videos: [{ filename: 'clip_0001.mp4', subfolder: '', type: 'output' }],
          audios: [{ filename: 'voice_0001.mp3', subfolder: '', type: 'output' }],
        },
      },
    }
    const viewsBefore = mock.viewRequests.length
    const mixedMeta = parse(await outputs.execute({ promptId: 'p-media', mode: 'metadata' }, exec))
    assert.deepEqual(mixedMeta.items.map(item => [item.filename, item.kind, item.mediaType]), [
      ['frame_0001.png', 'image', 'image/png'],
      ['clip_0001.mp4', 'video', 'video/mp4'],
      ['voice_0001.mp3', 'audio', 'audio/mpeg'],
    ])
    assert.equal(mock.viewRequests.length, viewsBefore)
    const frame = mixedMeta.items.find(item => item.kind === 'image')
    // Exercise the registered tool without requiring optional host binaries:
    // requesting frames for an image is rejected before any download or ffmpeg call.
    await assert.rejects(
      () => s1Again.tools.get('comfyui_media').execute({
        action: 'frames', promptId: 'p-media', outputId: frame.id,
      }, exec),
      /Frame extraction is only available for video outputs, not image\./,
    )
    const mediaWorkspace = mkdtempSync(join(tmpdir(), 'dsh-comfyui-output-media-test-'))
    try {
      const mediaExec = { ...exec, agent: { ...exec.agent, session: { ...exec.agent.session, header: { cwd: mediaWorkspace } } } }
      const savedMedia = parse(await outputs.execute({ promptId: 'p-media', mode: 'save' }, mediaExec))
      assert.equal('outputs' in savedMedia, false)
      assert.deepEqual(savedMedia.saved.map(file => [file.filename, file.kind, file.mediaType]), [
        ['frame_0001.png', 'image', 'image/png'],
        ['clip_0001.mp4', 'video', 'video/mp4'],
        ['voice_0001.mp3', 'audio', 'audio/mpeg'],
      ])
      for (const file of savedMedia.saved) {
        assert.ok(file.path.startsWith(join(mediaWorkspace, 'comfyui-')))
        assert.deepEqual(readFileSync(file.path), PNG_BYTES)
      }
      assert.ok(savedMedia.saved.some(file => file.filename === 'clip_0001.mp4' && file.path.endsWith('.mp4')))
      assert.deepEqual(savedMedia.skippedImages, [])
      assert.deepEqual(savedMedia.skippedOutputs, [])
    } finally {
      rmSync(mediaWorkspace, { recursive: true, force: true })
    }
    const clipId = mixedMeta.items.find(item => item.kind === 'video').id
    await assert.rejects(
      outputs.execute({ promptId: 'p-media', mode: 'attach', outputIds: [clipId] }, exec),
      /Attach supports PNG, JPEG, and WebP/u,
    )
  }
  assert.equal(mock.queuedBodies.length, earlierSubmissions)

  // The persisted API prompt is still runnable without the panel.
  const rerun = parse(await s1Again.tools.get('comfyui_run').execute({}, exec))
  assert.equal(rerun.prompt_id, 'p1')

  // A portable build is unzipped into a folder holding ComfyUI/: saving that
  // folder stores the checkout inside it, which is where main.py really is.
  const bundleRoot = mkdtempSync(join(tmpdir(), 'dsh-comfyui-bundle-'))
  mkdirSync(join(bundleRoot, 'ComfyUI'), { recursive: true })
  writeFileSync(join(bundleRoot, 'ComfyUI', 'main.py'), '')
  const savedBundle = await (await host.fetches.get('/api/comfyui/service').fetch(new Request('http://127.0.0.1/api/comfyui/service', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'save', settings: { cwd: bundleRoot, autoStart: false } }),
  }))).json()
  assert.equal(savedBundle.ok, true)
  assert.equal(savedBundle.settings.cwd, join(bundleRoot, 'ComfyUI'))
  rmSync(bundleRoot, { recursive: true, force: true })
}
