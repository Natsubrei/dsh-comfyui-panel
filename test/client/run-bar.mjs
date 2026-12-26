/**
 * The top bar and run summary tree: navigation, cancel and the thumbnail, run
 * history, search, and the empty/error states.
 */
import assert from 'node:assert/strict'
import { mod, en, text } from './harness.mjs'

// The bar is the only place Cancel and the thumbnail exist, and its tree is
// pure, so it renders without a browser: the button belongs to a running
// prompt, says what the request is doing, and goes away with the run.
{
  const { TopBar, RunSummary, barPlan, runLabel } = mod.__ops
  const walk = node => {
    if (node === null || node === undefined || typeof node !== 'object') return []
    if (Array.isArray(node)) return node.flatMap(walk)
    return [node, ...(node.children ?? []).flatMap(walk)]
  }
  const render = (run, extra = {}) => walk(TopBar({
    stats: { nodes: 2, links: 1, revision: 3, name: null },
    syncLabel: '',
    syncAt: 0,
    runText: runLabel(run, text, 1_700_000_010_000),
    previewUrl: '',
    previewTitle: '',
    filesTitle: '',
    run,
    plan: barPlan({
      status: 'ready',
      service: { health: true, owned: true, state: 'running', pid: 1 },
      dir: '/opt/ComfyUI',
      t: text,
    }),
    page: 'canvas',
    t: text,
    onPage() {},
    onCancel() {},
    ...extra,
  }))
  const buttons = tree => tree.filter(node => node.type === 'button')
  const cancel = tree => buttons(tree).find(button => button.props['data-action'] === 'cancel')
  const running = {
    status: 'running',
    promptId: 'p1',
    node: '12',
    value: 14,
    max: 20,
    startedAt: 1_700_000_005_000,
    files: [],
    preview: null,
    cancel: 'none',
  }

  // Exactly one destination is current and every page is reachable in one click.
  {
    assert.equal(render(null, { syncAt: 1 }).find(node => node.type === 'p').children[0], '2 nodes · 1 link')
    const visited = []
    const body = buttons(render(running, { page: 'latest-run', onPage: id => visited.push(id) }))
    const nav = body.filter(button => button.props['data-tool'])
    assert.deepEqual(nav.map(button => button.props['data-tool']), ['canvas', 'library', 'civitai', 'inputs', 'latest-run', 'models', 'server'])
    assert.deepEqual(nav.filter(button => button.props['aria-current'] === 'page').map(button => button.props['data-tool']), ['latest-run'])
    for (const button of nav) {
      assert.equal(button.children[0].type, 'svg')
      assert.ok(button.children[0].children[0].props.d)
      assert.ok(button.children[1].children[0])
      assert.equal(button.props['aria-haspopup'], undefined)
      button.props.onClick()
    }
    assert.deepEqual(visited, nav.map(button => button.props['data-tool']))
    assert.equal(body.at(-1)?.props['aria-label'], en.assistant)
    assert.equal(body.at(-1)?.children[0]?.type, 'svg')
  }
  {
    const destinations = []
    const tree = render({ ...running, status: 'error', node: '3:7' }, { onPage: (...args) => destinations.push(args) })
    const jump = buttons(tree).find(button => button.props.className === 'dsh-comfyui-run')
    assert.equal(jump.children[0], `${en.runFailed} · node 3:7`)
    jump.props.onClick()
    assert.deepEqual(destinations, [['latest-run', 'p1']])
  }
  {
    const drafts = []
    const runs = [{ promptId: 'latest' }, { promptId: 'old' }]
    const run = { status: 'error', promptId: 'old', node: '3:7', error: 'private path in exception', items: [] }
    const props = { t: text, run, runs, promptId: 'old', onDraft: value => drafts.push(value) }
    const diagnose = data => buttons(walk(RunSummary(data))).find(button => button.children[0] === en.runDiagnose)
    assert.equal(diagnose({ ...props, promptId: 'latest' }), undefined, 'a pending switch cannot target the previous run')
    assert.equal(diagnose({ ...props, run: { ...run, status: 'cancelled' } }), undefined)
    diagnose(props).props.onClick()
    assert.deepEqual(drafts, [`${en.runDiagnoseDraft}\nnode 3:7\ncomfyui_progress {"promptId":"old"}`])
    const previews = []
    const open = filename => {
      const items = [{ id: 'specific-image', filename, kind: 'image', subfolder: 'batch' }]
      const tree = walk(RunSummary({ ...props, run: { ...run, items, error: null, status: 'completed' }, onPreview: value => previews.push(value) }))
      buttons(tree).find(node => node.props.className === 'dsh-comfyui-media-zoom').props.onClick()
    }
    open('selected.PNG')
    assert.equal(drafts.length, 1, 'preview alone does not write a draft')
    assert.deepEqual(JSON.parse(previews[0].reviewDraft.split('\ncomfyui_outputs ')[1]), { promptId: 'old', outputIds: ['specific-image'], mode: 'attach' })
    open('animation.gif')
    assert.equal(previews[1].reviewDraft, undefined, 'the assistant cannot attach a GIF')
  }
  {
    const filename = 'Taipei & 東京 #1.png'
    const subfolder = 'day 1/選擇'
    const summary = walk(RunSummary({ run: {
      ...running, status: 'error', observation: 'unreachable', node: '3:7', error: '<renderer failure>', nextOffset: 8,
      items: [{ id: 'img', filename, subfolder, kind: 'image' }, { id: 'clip', filename: 'clip.mp4', subfolder, kind: 'video' }],
    }, runs: [], t: text, onSelect() {}, onMore() {} }))
    assert.equal(summary.find(node => node.props.role === 'status')?.children[0], en.runFailed)
    assert.ok(summary.some(node => node.children[0] === 'node 3:7'))
    assert.ok(summary.some(node => node.children[0] === '<renderer failure>'))
    assert.ok(summary.some(node => node.children[0] === en.runUnreachable))
    assert.ok(summary.some(node => node.children[0] === en.runMore))
    let offset
    const page = walk(RunSummary({ run: { ...running, previousOffset: 0, offset: 8, items: [] }, t: text, onMore: value => { offset = value } }))
    page.find(node => node.type === 'button' && node.children[0] === en.runPrevious).props.onClick()
    assert.equal(offset, 0)
    const submittedAt = 1_700_000_002_000
    const runs = [{ promptId: 'latest' }, { promptId: 'old', submittedAt }]
    const run = { ...running, promptId: 'old', items: [{ id: 'img', filename, subfolder, kind: 'image' }] }
    const selected = []
    const history = walk(RunSummary({ run, runs, t: text, promptId: 'old', onSelect: id => selected.push(id) }))
    const chooser = history.find(node => node.type === 'select')
    assert.equal(chooser.props['aria-label'], en.runHistory)
    assert.equal(chooser.props.value, 'old')
    assert.ok(history.find(node => node.props.value === 'old' && node.type === 'option').children[0].includes(new Date(submittedAt).toLocaleString(undefined, { hour12: false })))
    const follow = buttons(history).find(node => node.children[0] === en.runLatest)
    assert.ok(history.indexOf(chooser) < history.findIndex(node => node.type === 'img'))
    assert.ok(history.indexOf(follow) < history.findIndex(node => node.type === 'img'))
    chooser.props.onChange({ target: { value: 'old' } })
    chooser.props.onChange({ target: { value: 'latest' } })
    follow.props.onClick()
    assert.deepEqual(selected, ['old', '', ''], 'both latest controls resume following new outputs')
    const switching = walk(RunSummary({ run, runs, t: text, promptId: '', readFailed: true }))
    assert.equal(switching.find(node => node.type === 'select').props.value, 'latest')
    assert.ok(!switching.some(node => node.type === 'img'), 'failed switches keep history without showing the previous images')
    const pinned = walk(RunSummary({ run, runs: runs.slice(0, 1), t: text, promptId: 'old' }))
    assert.ok(pinned.some(node => node.type === 'option' && node.props.value === 'old'), 'a pinned run can leave the most recent list')
    const empty = walk(RunSummary({ run: null, t: text }))
    assert.equal(empty.find(node => node.props.role === 'status').children[0], en.runEmptyTitle)
    assert.ok(empty.some(node => node.children[0] === en.runEmptyHint))
    assert.equal(buttons(empty).length, 0, 'the empty run state stays a plain status prompt without buttons')

    // A single run needs no chooser. Files still offer filename search; an
    // empty run stays one quiet status without any toolbar.
    {
      const files = [
        { id: 'a', filename: 'Night_Landscape.png', subfolder: '', kind: 'image' },
        { id: 'b', filename: 'cat.png', subfolder: '', kind: 'image' },
      ]
      let emitted = ''
      let movedPage = 0
      const single = walk(RunSummary({
        run: { ...running, status: 'completed', items: files },
        runs: [{ promptId: 'p1' }], t: text, query: 'night', onQuery: value => { emitted = value },
        onSelect: () => { movedPage += 1 }, onMore: () => { movedPage += 1 },
      }))
      assert.equal(single.filter(node => node.type === 'select').length, 0, 'a single run has no selector')
      assert.equal(single.filter(node => node.type === 'img').length, 1, 'the filename filter matches case-insensitively')
      const search = single.find(node => typeof node.type === 'function' && node.props?.placeholder === en.filterPage)
      assert.ok(search, 'a run with files offers filename search')
      assert.equal(search.props.value, 'night')
      search.props.onChange('dog')
      assert.equal(emitted, 'dog', 'typing in the filter calls onQuery')
      assert.equal(movedPage, 0, 'filtering stays on the current page')
      const bare = walk(RunSummary({
        run: { ...running, status: 'completed', items: [] },
        runs: [{ promptId: 'p1' }], t: text,
      }))
      assert.equal(bare.filter(node => node.type === 'select').length, 0, 'one empty run has no selector')
      assert.ok(!bare.some(node => typeof node.type === 'function' && node.props?.placeholder === en.filterPage), 'a run without files has no filename search')
      assert.ok(!bare.some(node => String(node.props?.className ?? '').includes('dsh-comfyui-run-list')), 'no empty toolbar is left around the status')
      assert.equal(bare.find(node => node.props.role === 'status')?.children[0], en.runNoImages)
      const trailing = walk(RunSummary({
        run: { ...running, status: 'completed', offset: 8, previousOffset: 0, items: [] },
        runs: [{ promptId: 'p1' }], t: text,
      }))
      assert.equal(trailing.find(node => node.props.role === 'status')?.children[0], en.runCompleted, 'an empty trailing page does not claim the run saved no files')
      assert.ok(!trailing.some(node => node.children?.[0] === en.runNoImages), 'runNoImages is reserved for the first page')
      assert.ok(!trailing.some(node => node.children?.[0] === en.noPageMatches), 'an empty trailing page is not a filtered miss')
      const waiting = walk(RunSummary({ run: { ...running, status: 'running' }, runs: [{ promptId: 'p1' }], t: text }))
      assert.equal(waiting.find(node => node.props.role === 'status')?.children[0], en.runActive)
      assert.ok(waiting.some(node => typeof node.children?.[0] === 'string'
        && node.children[0].startsWith(`${en.runNode.replace('{{node}}', '12')} · 14/20`)), 'the waiting status keeps its progress line')
      const miss = walk(RunSummary({
        run: { ...running, status: 'completed', items: [files[1]] }, t: text, query: 'zzz',
      }))
      assert.equal(miss.filter(node => node.type === 'img').length, 0)
      assert.ok(miss.some(node => node.children?.[0] === en.noPageMatches), 'the miss hint is scoped to this page and names no category')
      assert.ok(!miss.some(node => node.children?.[0] === en.noMatches), 'the generic list miss copy is not reused for outputs')
      assert.ok(buttons(miss).some(node => node.children[0] === en.clearFilter), 'a missed search offers Clear filter')
    }

    // Multiple runs keep the chooser, even when the current run has no files.
    {
      const many = walk(RunSummary({
        run: { ...running, promptId: 'old', status: 'completed', items: [] },
        runs: [{ promptId: 'latest' }, { promptId: 'old' }], promptId: 'old', t: text,
      }))
      assert.ok(many.some(node => node.type === 'select'), 'multiple runs keep the chooser without files')
      assert.ok(!many.some(node => typeof node.type === 'function' && node.props?.placeholder === en.filterPage), 'and offer no filename search without files')
    }

    // Images render in one full-width gallery; the old status sidebar is gone.
    {
      const withImages = walk(RunSummary({
        run: { ...running, status: 'completed', items: [
          { id: 'a', filename: 'a.png', subfolder: '', kind: 'image' },
          { id: 'b', filename: 'b.png', subfolder: '', kind: 'image' },
        ] },
        t: text,
      }))
      assert.equal(withImages.filter(node => node.type === 'img').length, 2)
      const classes = withImages.flatMap(node => String(node.props?.className ?? '').split(' '))
      assert.ok(!classes.includes('dsh-comfyui-run-side'), 'no status sidebar beside the gallery')
      assert.ok(!classes.includes('dsh-comfyui-run-body'), 'and no two-column run wrapper')
    }

    // Delete resolves one legal media filename at the output root, so subfolder,
    // hidden, overlong and other non-media entries never offer it.
    {
      const deletable = walk(RunSummary({
        run: { ...running, status: 'completed', items: [
          { id: 'root', filename: 'root.png', subfolder: '', kind: 'image' },
          { id: 'nested', filename: 'nested.png', subfolder: 'batch', kind: 'image' },
          { id: 'clip', filename: 'clip.mkv', subfolder: '', kind: 'video' },
          { id: 'hidden', filename: '.secret.png', subfolder: '', kind: 'image' },
          { id: 'control', filename: 'bad\u0001.png', subfolder: '', kind: 'image' },
          { id: 'long', filename: `${'a'.repeat(252)}.png`, subfolder: '', kind: 'image' },
          { id: 'other', filename: 'note.txt', subfolder: '', kind: 'image' },
        ] },
        t: text, canDelete: true,
      }))
      const deletes = deletable.filter(node => typeof node.type === 'function'
        && node.props?.scope === 'output' && typeof node.props?.onDelete === 'function')
      assert.deepEqual(deletes.map(node => node.props.name), ['root.png', 'clip.mkv'], 'delete is offered for legal output-root files only')
    }

    // A `$&` in a filename is literal in the confirm prompt, and confirming
    // removes that item rather than a matched placeholder.
    {
      const filename = "a$&b$'c$`d.png"
      const item = { id: 'special', filename, subfolder: '', kind: 'image' }
      let removed = null
      const tree = walk(RunSummary({
        run: { ...running, status: 'completed', items: [item] },
        t: text, canDelete: true, onDelete: value => { removed = value },
      }))
      const node = tree.find(candidate => typeof candidate.type === 'function' && candidate.props?.scope === 'output')
      assert.ok(node, 'the special filename still gets a delete button')
      const original = globalThis.window.confirm
      let asked = ''
      globalThis.window.confirm = message => { asked = message; return true }
      try { node.type(node.props).props.onClick() } finally { globalThis.window.confirm = original }
      assert.equal(asked, en.confirmDeleteFile.replace('{{name}}', () => filename), 'the confirm prompt keeps the literal filename')
      assert.equal(removed, item, 'confirming removes that item')
    }

    // Unknown + missing is one state, so its observation is not repeated.
    {
      const unknown = walk(RunSummary({
        run: { ...running, status: 'unknown', observation: 'missing', items: [] }, t: text,
      }))
      assert.equal(unknown.find(node => node.props.role === 'status')?.children[0], en.runMissing)
      assert.equal(unknown.filter(node => node.children?.[0] === en.runMissing).length, 1, 'the observation appears once')
      assert.ok(!unknown.some(node => node.children?.[0] === en.runChecking))
    }
    assert.equal(summary.filter(node => node.type === 'img').length, 1, 'a video has a download without a preview')
    const link = summary.find(node => node.type === 'a')
    const original = new URL(link.props.href, 'http://dsh.local')
    const preview = new URL(summary.find(node => node.type === 'img').props.src, 'http://dsh.local')
    assert.equal(original.pathname, '/comfyui/view')
    assert.deepEqual(Object.fromEntries(original.searchParams), { filename, subfolder, type: 'output' })
    assert.equal(preview.searchParams.get('preview'), 'webp')
    assert.equal(link.props.download, filename)
    const caption = link.children.find(node => node?.props?.className === 'dsh-comfyui-run-file')
    assert.deepEqual(caption?.children?.map(node => node.children?.[0]), [filename, en.download], 'the filename and download stay on one row')
  }
  {
    const tree = render(running)
    assert.equal(cancel(tree)?.children[0], en.runCancel)
    assert.equal(cancel(tree)?.props.disabled, false)
    assert.equal(
      tree.find(node => node.props.className === 'dsh-comfyui-run')?.children[0],
      `${en.runNode.replace('{{node}}', '12')} · 14/20 · ${en.runSeconds.replace('{{seconds}}', '5')}`,
      'the bar line shows the node, the steps and the elapsed seconds',
    )
  }
  {
    const tree = render({ ...running, cancel: 'busy' })
    assert.equal(cancel(tree)?.children[0], en.runCancelling, 'the button names the request in flight')
    assert.equal(cancel(tree)?.props.disabled, true, 'and cannot be clicked twice')
  }
  {
    assert.equal(cancel(render({ ...running, status: 'success' })), undefined, 'a finished run has no Cancel')
    assert.equal(cancel(render(null)), undefined, 'and neither has no run at all')
  }
  {
    const tree = render(running, { previewUrl: 'blob:preview', previewTitle: 'a.png' })
    const image = tree.find(node => node.type === 'img')
    assert.equal(image?.props.src, 'blob:preview')
    assert.equal(image?.props.title, 'a.png')
    assert.equal(render(running).some(node => node.type === 'img'), false, 'no preview URL, no thumbnail')
  }
}
