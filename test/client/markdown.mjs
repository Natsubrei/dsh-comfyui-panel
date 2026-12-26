/**
 * Markdown for the dock: inline and block parsing, the safe-link guard, the
 * heading level, and the reasoning-effort choices beside the composer.
 */
import assert from 'node:assert/strict'
import { mod, zh } from './harness.mjs'

const {
  parseMarkdown, parseInline, renderInline, renderMarkdown, modelEffortChoices, resolveProjectedModel,
} = mod.__ops

// ── Markdown ─────────────────────────────────────────────────────────────
// The dock renders model replies, which are markdown. These cover the parser,
// not the tree: the tree is one createElement per block, and the harness fake
// already asserts the shape a caller needs.
{
  // Inline spans keep their order and their text.
  assert.deepEqual(parseInline('set **steps** to `20`'), [
    { type: 'text', text: 'set ' },
    { type: 'strong', text: 'steps' },
    { type: 'text', text: ' to ' },
    { type: 'code', text: '20' },
  ])
  assert.deepEqual(parseInline('[docs](https://example.com/a)'), [
    { type: 'link', text: 'docs', href: 'https://example.com/a' },
  ])
  // A markdown image is not a link with a bang in front of it. A workspace
  // path stays text the column can say; an http(s) URL is a picture.
  assert.deepEqual(parseInline('![结果图](comfyui-ZMHY1s/1-ComfyUI_00004_.png)'), [
    { type: 'image', text: '结果图', href: 'comfyui-ZMHY1s/1-ComfyUI_00004_.png' },
  ])
  assert.deepEqual(parseInline('![shot](https://example.com/a.png)'), [
    { type: 'image', text: 'shot', href: 'https://example.com/a.png' },
  ])
  {
    const file = renderInline(parseInline('![结果图](comfyui-ZMHY1s/1-ComfyUI_00004_.png)'))
    assert.equal(file[0].type, 'span')
    assert.equal(file[0].props.className, 'dsh-comfyui-md-file')
    assert.equal(file[0].children[0], '结果图: comfyui-ZMHY1s/1-ComfyUI_00004_.png')
    const picture = renderInline(parseInline('![shot](https://example.com/a.png)'))
    assert.equal(picture[0].type, 'img')
    assert.equal(picture[0].props.src, 'https://example.com/a.png')
    assert.equal(picture[0].props.alt, 'shot')
  }
  // An underscore is not an emphasis marker: tool names and paths are full of
  // snake_case, and italicising them makes every tool name look broken.
  assert.deepEqual(parseInline('comfyui_workflow_save'), [{ type: 'text', text: 'comfyui_workflow_save' }])
  assert.deepEqual(parseInline('*now* ~~before~~'), [
    { type: 'em', text: 'now' },
    { type: 'text', text: ' ' },
    { type: 'strike', text: 'before' },
  ])
  // Bold-italic, bare URLs, double backticks, and snake_case inside bold text.
  assert.deepEqual(parseInline('***精细***'), [{ type: 'strongEm', text: '精细' }])
  assert.deepEqual(parseInline('``a`b``'), [{ type: 'code', text: 'a`b' }])
  assert.deepEqual(parseInline('`a`'), [{ type: 'code', text: 'a' }])
  assert.deepEqual(parseInline('看 https://example.com/a_(1)。'), [
    { type: 'text', text: '看 ' },
    { type: 'link', text: 'https://example.com/a_(1)', href: 'https://example.com/a_(1)' },
    { type: 'text', text: '。' },
  ])
}

{
  // Blocks: a heading, a fenced block, both list kinds, a table, a quote, a rule.
  assert.deepEqual(parseMarkdown('# Steps\n\nDo it.'), [
    { type: 'heading', level: 1, text: 'Steps' },
    { type: 'paragraph', text: 'Do it.' },
  ])
  assert.deepEqual(parseMarkdown('```js\nconst a = 1\n```'), [
    { type: 'code', lang: 'js', text: 'const a = 1' },
  ])
  assert.deepEqual(parseMarkdown('- one\n- two'), [{ type: 'list', ordered: false, items: ['one', 'two'] }])
  assert.deepEqual(parseMarkdown('1. one\n2. two'), [{ type: 'list', ordered: true, items: ['one', 'two'] }])
  assert.deepEqual(parseMarkdown('| a | b |\n| --- | --- |\n| 1 | 2 |'), [
    { type: 'table', header: ['a', 'b'], rows: [['1', '2']] },
  ])
  assert.deepEqual(parseMarkdown('> note'), [{ type: 'quote', text: 'note' }])
  assert.deepEqual(parseMarkdown('---'), [{ type: 'hr' }])
  // A paragraph ends where a block begins, so a list under a line of text is
  // not swallowed into that line.
  assert.deepEqual(parseMarkdown('Intro\n- one'), [
    { type: 'paragraph', text: 'Intro' },
    { type: 'list', ordered: false, items: ['one'] },
  ])
  // CJK soft line wraps join without a spurious space, unlike Latin words.
  assert.deepEqual(parseMarkdown('第一句\n第二句'), [{ type: 'paragraph', text: '第一句第二句' }])
  assert.deepEqual(parseMarkdown('soft\nwrap'), [{ type: 'paragraph', text: 'soft wrap' }])
  // An indented continuation belongs to its numbered item, so numbering never restarts.
  const cont = parseMarkdown('1. one\n   continued here\n2. two')
  assert.equal(cont.length, 1)
  assert.deepEqual(cont[0].items, ['one', 'two'])
  assert.equal(cont[0].details[0].text, 'one continued here')
  // Task lists carry checked state on non-enumerable details.
  const tasks = parseMarkdown('- [x] done\n- [ ] todo')
  assert.deepEqual(tasks[0].items, ['done', 'todo'])
  assert.deepEqual(tasks[0].details, [{ text: 'done', checked: true }, { text: 'todo', checked: false }])
  // Table alignment rides along on non-enumerable align.
  const aligned = parseMarkdown('| a | b |\n| :--- | ---: |\n| 1 | 2 |')
  assert.deepEqual(aligned[0].header, ['a', 'b'])
  assert.deepEqual(aligned[0].align, ['left', 'right'])
  // User messages keep literal newlines.
  const plain = renderMarkdown('line 1\nline 2', key => key, true)
  assert.equal(plain.props.className, 'dsh-comfyui-md dsh-comfyui-md-plain')
  assert.equal(plain.children.length, 2)
}

{
  // Model reasoning effort resolution and offered levels.
  assert.deepEqual(
    resolveProjectedModel({ next: { provider: 'p', model: 'm1', reasoningEffort: 'high' }, lastUsed: { provider: 'p', model: 'm0' } }),
    { provider: 'p', model: 'm1', reasoningEffort: 'high' },
  )
  assert.deepEqual(resolveProjectedModel({ lastUsed: { provider: 'p', model: 'm0' } }), { provider: 'p', model: 'm0' })
  assert.equal(resolveProjectedModel({ next: null, lastUsed: null }), null)
  const efforts = [
    { id: 'off', name: 'Off' }, { id: 'low', name: 'Low' }, { id: 'high', name: 'High' },
  ]
  const zhLabel = key => zh[key] ?? key
  // Like DSH ModelSelect, labels are the catalog's own `name` (never 低/高),
  // and official DeepSeek routes hide `off` unless it is the default.
  assert.deepEqual(
    modelEffortChoices({ reasoning: { defaultEffort: 'high', efforts } }, 'deepseek-official', zhLabel),
    [{ id: 'low', label: 'Low' }, { id: 'high', label: 'High' }],
  )
  assert.deepEqual(
    modelEffortChoices({ reasoning: { defaultEffort: 'off', efforts } }, 'deepseek-official', zhLabel),
    [{ id: 'off', label: 'Off' }, { id: 'low', label: 'Low' }, { id: 'high', label: 'High' }],
    'off stays offered when it is the provider default',
  )
  assert.deepEqual(
    modelEffortChoices({ reasoning: { efforts } }, 'custom', zhLabel).map(item => item.id),
    [undefined, 'off', 'low', 'high'],
  )
  assert.deepEqual(modelEffortChoices({}, 'p', zhLabel), [])
}

{
  // A reply must not be able to ship a javascript: link onto the DSH page.
  const unsafe = renderInline([{ type: 'link', text: 'click', href: 'javascript:alert(1)' }])
  assert.equal(unsafe[0].type, 'span')
  assert.equal(unsafe[0].children[0], 'click')
  const safe = renderInline([{ type: 'link', text: 'docs', href: 'https://example.com' }])
  assert.equal(safe[0].type, 'a')
  assert.equal(safe[0].props.rel, 'noreferrer noopener')
  assert.equal(safe[0].props.target, '_blank')
}

{
  // A reply's "#" renders one step down: a single hash must not out-size the
  // column's own title.
  const tree = renderMarkdown('# Hi\n\n- a', key => key)
  assert.equal(tree.type, 'div')
  assert.equal(tree.children[0].type, 'h2')
  assert.equal(tree.children[1].type, 'ul')
}
