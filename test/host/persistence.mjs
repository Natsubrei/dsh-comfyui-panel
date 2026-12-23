/**
 * Legacy workflow reads, revision changes and durable session persistence.
 */
import assert from 'node:assert/strict'
import {
  addAgent, delay, execOf, host, parse, semantic, storage, workflow,
} from './fixtures.mjs'

export async function runPersistence() {
  // An older panel (or a record persisted before projections) still reads:
  // widgets are positional, but links resolve to their source.
  const legacyPost = await host.fetches.get('/api/comfyui/state').fetch(new Request(
    'http://127.0.0.1/api/comfyui/state?sessionId=s-legacy',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sessionId: 's-legacy',
        revision: 1,
        workflow: {
          nodes: [
            { id: 1, type: 'KSampler', inputs: [{ name: 'latent_image', link: 5 }], widgets_values: [0, 'randomize', 8] },
            { id: 2, type: 'EmptyLatentImage', inputs: [], widgets_values: [1024, 1024, 1] },
          ],
          links: [[5, 2, 0, 1, 0, 'LATENT']],
        },
        prompt: null,
      }),
    },
  ))
  assert.equal(legacyPost.status, 200)
  const legacy = addAgent(host, 's-legacy')
  const legacyRead = parse(await legacy.tools.get('comfyui_graph_read').execute({}, execOf('s-legacy')))
  assert.equal(legacyRead.projectedFrom, 'workflow')
  assert.equal(legacyRead.nodes.find(node => node.id === 1).inputs.latent_image, '2:0')
  assert.ok(Array.isArray(legacyRead.nodes.find(node => node.id === 1).widgetsValues))
  assert.equal(legacyRead.apiPrompt.available, false)

  // A real edit still moves the revision forward, and view state around it
  // does not change that.
  const postChange = body => host.fetches.get('/api/comfyui/state').fetch(new Request(
    'http://127.0.0.1/api/comfyui/state?sessionId=s-change',
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
  ))
  const changeBody = semanticNow => ({
    sessionId: 's-change',
    revision: 1,
    workflow: { ...workflow, extra: { ds: { scale: 1, offset: [0, 0] } } },
    prompt: { 7: { class_type: 'KSampler', inputs: {} }, 4: { class_type: 'UNETLoader', inputs: {} } },
    semantic: semanticNow,
  })
  assert.equal((await (await postChange(changeBody(semantic))).json()).revision, 1)
  const editedSemantic = {
    ...semantic,
    nodes: semantic.nodes.map(node => node.id === 7
      ? { ...node, widgets: { ...node.widgets, steps: 20 } }
      : node),
  }
  assert.equal((await (await postChange({ ...changeBody(editedSemantic), revision: 2 })).json()).revision, 2)

  // ── Persistence ───────────────────────────────────────────────────────────

  await delay(2000)
  const persisted = storage.state.sessions.get('s1')
  assert.ok(persisted, 'the synced workflow should be persisted')
  assert.equal(persisted.semantic.nodes.find(node => node.id === 7).widgets.steps, 12)
  assert.equal(persisted.prompt[7].class_type, 'KSampler')
  assert.throws(
    () => storage.opened[0].tables.sessions.valueSchema.parse({ ...persisted, revision: -1 }),
    /revision/,
  )
}
