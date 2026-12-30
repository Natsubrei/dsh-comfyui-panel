/**
 * Dock rows and the composer menus: the message timestamp beside the bubble,
 * slash-command outcomes, the plus-menu sections and the slash filter.
 */
import assert from 'node:assert/strict'
import { mod, en, zh, text } from './harness.mjs'
import { assistantStyles } from '../../client/styles/assistant.js'
import { conversationStyles } from '../../client/styles/conversation.js'

// The time a message was sent is beside the bubble, not inside it, and it is
// there without hovering: a timestamp the reader has to point at to find is a
// timestamp the column may as well not carry.
{
  const { DockRow } = mod.__ops
  const walk = node => {
    if (node === null || node === undefined || typeof node !== 'object') return []
    if (Array.isArray(node)) return node.flatMap(walk)
    return [node, ...(node.children ?? []).flatMap(walk)]
  }
  const tree = walk(DockRow({ row: { id: 'r1', role: 'user', text: 'hello', at: 1_700_000_000_000 }, t: text }))
  const meta = tree.find(node => node?.props?.className === 'dsh-comfyui-dock-meta')
  const msg = tree.find(node => node?.props?.className === 'dsh-comfyui-dock-msg')
  assert.ok(meta !== undefined, 'the row carries a meta line')
  assert.ok(msg !== undefined, 'and a bubble')
  assert.equal(walk(msg).includes(meta), false, 'the time is not inside the bubble')
  const texts = node => Array.isArray(node)
    ? node.flatMap(texts)
    : typeof node === 'string' ? [node] : (node?.children ?? []).flatMap(texts)
  assert.equal(texts(meta).some(value => /^\d{2}:\d{2}$/u.test(value)), true, 'the clock is in that line')
  assert.ok(tree.find(node => node?.props?.['data-role'] === 'user') !== undefined, 'the row is the user turn')
}

// A line the agent is about to interrupt says so, and a pending line offers
// the queue edits the native panel does.
{
  const { DockRow } = mod.__ops
  const walk = node => {
    if (node === null || node === undefined || typeof node !== 'object') return []
    if (Array.isArray(node)) return node.flatMap(walk)
    return [node, ...(node.children ?? []).flatMap(walk)]
  }
  const labels = tree => walk(tree).filter(node => node?.props?.className === 'dsh-comfyui-dock-queue-action')
  const steer = DockRow({ row: { id: 's1', role: 'user', text: 'now', status: 'steering', messageId: 'm1' }, t: text })
  assert.equal(walk(steer).some(node => node?.children?.includes(text('assistantSteering'))), true, 'a steering row reads as steering')
  assert.equal(walk(steer).some(node => node?.children?.includes(text('assistantQueued'))), false, 'it is not labelled queued')
  assert.equal(labels(steer).some(node => node.children?.includes(text('dockQueueSteer'))), false, 'a steering row does not offer steering again')
  const queued = DockRow({
    row: { id: 'q1', role: 'user', text: 'later', status: 'queued', messageId: 'm2' },
    t: text,
    queueRunning: false,
    onEditQueue: () => {},
    onSteerQueue: () => {},
    onRemoveQueue: () => {},
  })
  const buttons = labels(queued)
  assert.equal(buttons.length, 3, 'a queued row offers edit, steer and remove')
  assert.equal(buttons.find(node => node.children?.includes(text('dockQueueSteer')))?.props?.disabled, true, 'steering a queued row waits for a running turn')
  const idle = DockRow({ row: { id: 'q1', role: 'user', text: 'later', status: 'queued', messageId: 'm2' }, t: text })
  assert.equal(labels(idle).length, 0, 'without handlers the row stays read-only')
}

// Tool calls follow the native DSH row: a flat disclosure line (leading glyph,
// title, dot, one-line summary, muted timing) instead of a bordered card.
{
  const { DockRow } = mod.__ops
  const walk = node => {
    if (node === null || node === undefined || typeof node !== 'object') return []
    if (Array.isArray(node)) return node.flatMap(walk)
    return [node, ...(node.children ?? []).flatMap(walk)]
  }
  const byClass = (tree, name) => walk(tree).filter(node => node?.props?.className === name)
  const bash = DockRow({ row: { id: 't1', role: 'tool', name: 'bash', status: 'done', args: '{"description":"List files","command":"ls"}', durationMs: 1200 }, t: text })
  assert.equal(byClass(bash, 'dsh-comfyui-dock-tool-row').length, 1, 'a tool row is a flat disclosure line')
  assert.equal(byClass(bash, 'dsh-comfyui-dock-card').length, 0, 'and no longer a bordered card')
  assert.deepEqual(byClass(bash, 'dsh-comfyui-dock-tool-title')[0].children, [text('toolTitleBash')], 'built-in tools use the native title')
  assert.deepEqual(byClass(bash, 'dsh-comfyui-dock-tool-summary')[0].children, ['List files'], 'the summary comes from the arguments')
  assert.deepEqual(byClass(bash, 'dsh-comfyui-dock-tool-meta')[0].children, ['1.2s'], 'timing stays a muted trailing fragment')
  const edit = DockRow({ row: { id: 't2', role: 'tool', name: 'comfyui_edit', status: 'done', result: '{"applied":1}' }, t: text })
  assert.match(byClass(edit, 'dsh-comfyui-dock-tool-title')[0].children[0], /^Applied changes/u, 'comfyui tools keep their outcome label')
  assert.equal(byClass(edit, 'dsh-comfyui-dock-tool-summary').length, 0, 'no summary slot without argument text')
  const failed = DockRow({ row: { id: 't3', role: 'tool', name: 'bash', status: 'error', result: '{"ok":false}' }, t: text })
  assert.equal(failed.props['data-status'], 'error')
  assert.equal(byClass(failed, 'dsh-comfyui-dock-tool-summary')[0].children[0], text('toolFailed'), 'a failed row without arguments shows its status')
}

// Reasoning and injected context use the same flat disclosure row: a Think
// title with the first line as summary, and a context title with the producer
// label, never a bordered card.
{
  const { DockRow } = mod.__ops
  const walk = node => {
    if (node === null || node === undefined || typeof node !== 'object') return []
    if (Array.isArray(node)) return node.flatMap(walk)
    return [node, ...(node.children ?? []).flatMap(walk)]
  }
  const byClass = (tree, name) => walk(tree).filter(node => node?.props?.className === name)
  const think = DockRow({ row: { id: '4-reasoning', role: 'reasoning', text: '**Plan** the edit\nsecond line' }, t: text })
  assert.equal(think.props['data-role'], 'reasoning')
  assert.equal(byClass(think, 'dsh-comfyui-dock-tool-row').length, 1, 'a reasoning row is a flat disclosure line')
  assert.equal(byClass(think, 'dsh-comfyui-dock-card').length, 0, 'and not a card')
  assert.deepEqual(byClass(think, 'dsh-comfyui-dock-tool-title')[0].children, [text('dockThink')], 'the title is Think')
  assert.deepEqual(byClass(think, 'dsh-comfyui-dock-tool-summary')[0].children, ['Plan the edit'], 'the settled summary is the first line without bold markers')
  const streaming = DockRow({ row: { id: 'live-reasoning', role: 'reasoning', text: 'first para\n\nsecond line still', status: 'running' }, t: text })
  assert.deepEqual(byClass(streaming, 'dsh-comfyui-dock-tool-summary')[0].children, ['first para'], 'a streaming summary tracks the latest completed paragraph')
  assert.equal(streaming.props['data-status'], 'running')
  const injected = DockRow({ row: { id: '2', role: 'context', text: 'AGENTS.md contents', label: 'agent' }, t: text })
  assert.equal(injected.props['data-role'], 'context')
  assert.deepEqual(byClass(injected, 'dsh-comfyui-dock-tool-title')[0].children, [text('dockContextInjection')], 'injected context reads as context injection')
  assert.deepEqual(byClass(injected, 'dsh-comfyui-dock-tool-summary')[0].children, ['agent'], 'the producer label is the summary')
  const recall = DockRow({ row: { id: '5', role: 'context', text: 'notes', label: 'docs/spec.md', recall: true }, t: text })
  assert.deepEqual(byClass(recall, 'dsh-comfyui-dock-tool-title')[0].children, [text('dockContextRecall')], 'a session reference reads as session recall')
  assert.deepEqual(byClass(recall, 'dsh-comfyui-dock-tool-summary')[0].children, ['docs/spec.md'])
}

// The dock text follows the DSH font-size preference instead of the plugin's fixed sizes.
{
  assert.match(assistantStyles, /\.dsh-comfyui-dock \.dsh-comfyui-md \{[^}]*font-size: var\(--dsh-content-font-size, 14px\)/u, 'dock body uses the DSH content size')
  assert.match(assistantStyles, /\.dsh-comfyui-dock-tool-title \{[^}]*font-size: var\(--dsh-content-font-size-secondary, 13px\)/u, 'tool rows use the DSH secondary size')
  assert.match(assistantStyles, /\.dsh-comfyui-dock \.dsh-comfyui-md-table \{[^}]*font-size: var\(--dsh-content-font-size-secondary, 13px\)/u, 'tables use the DSH secondary size')
  assert.match(assistantStyles, /\.dsh-comfyui-dock \.dsh-comfyui-md-pre \{[^}]*font-size: var\(--dsh-code-font-size, 11px\)/u, 'code blocks use the DSH code size')
  assert.match(assistantStyles, /\.dsh-comfyui-dock \.dsh-comfyui-md-code-head \{[^}]*font-size: var\(--dsh-code-font-size, 11px\)/u, 'code headers use the DSH code size')
  assert.match(assistantStyles, /\.dsh-comfyui-dock-think-body \{[^}]*padding: 4px 0 4px calc\(22px \+ var\(--dsh-content-font-delta, 0px\)\)/u, 'the reasoning body indents under the disclosure leading')
  assert.match(assistantStyles, /\.dsh-comfyui-dock-context-body \{[^}]*max-height: 141px/u, 'the context body matches the DSH context card')
  assert.match(assistantStyles, /\.dsh-comfyui-dock-older-button \{[^}]*padding: 4px 12px/u, 'the load-earlier button matches the DSH button')
  assert.match(conversationStyles, /\.dsh-comfyui-dock-input \{[^}]*font-size: var\(--dsh-content-font-size, 14px\)/u, 'the composer uses the DSH content size')
  assert.match(conversationStyles, /\.dsh-comfyui-send \{[^}]*width: calc\(32px \+ var\(--dsh-content-font-delta, 0px\)\)/u, 'the send button grows with the DSH content size')
}

// A slash command answers on the session, not on this column, so its own text
// is the only place its outcome can show up. Every shape the Host may answer
// with has to end up on that line, including the refusals.
{
  const { commandOutcome } = mod.__ops
  assert.deepEqual(
    commandOutcome({ ok: true, value: { commandId: 'c1', result: { kind: 'success', text: 'Compacted 3 history items.' } } }),
    { tone: 'ok', text: 'Compacted 3 history items.' },
  )
  assert.deepEqual(
    commandOutcome({ ok: true, value: { result: { kind: 'error', text: 'Usage: /compact (no arguments)' } } }),
    { tone: 'error', text: 'Usage: /compact (no arguments)' },
    'a refused command is reported as one',
  )
  assert.deepEqual(
    commandOutcome({ ok: true, value: { kind: 'success', text: 'Goal set.' } }),
    { tone: 'ok', text: 'Goal set.' },
    'a forwarded result is understood too',
  )
  assert.equal(commandOutcome({ ok: true, value: undefined }), null, 'an unresolved name says nothing')
  assert.equal(commandOutcome({ ok: true, value: { result: { kind: 'success', text: '' } } }), null)
  assert.equal(commandOutcome({ ok: false, error: { message: 'nope' } }), null, 'a transport failure is the menu error, not a note')
  assert.equal(commandOutcome(null), null)
}

// The plus menu is the native composer's menu: two sections, and a command
// that declares an argument is put into the composer instead of being run as
// it stands. Running them all was why every argument-taking command answered
// with its own usage line.
{
  const { commandSections } = mod.__ops
  const t = key => en[key] ?? key
  const sections = commandSections([
    { name: 'compact', description: 'Compact older conversation history' },
    { name: 'goal', description: 'Set or view the goal', input: { hint: 'text' } },
    { name: 'feedback', description: 'Record feedback', input: { hint: 'text' } },
    { name: 'permission', description: 'Switch the permission preset', input: { hint: 'preset' } },
    { name: 'rewind', description: 'Go back one turn' },
    { name: '', description: 'nameless rows are dropped' },
  ], t)
  assert.deepEqual(sections.map(section => section.title), [en.sectionAdd, en.sectionCommands])
  assert.deepEqual(sections[0].rows.map(row => row.name), ['goal'], 'a command that takes text is added, not run')
  assert.equal(sections[0].rows[0].label, en.commandGoal, 'built-in rows carry the native menu wording')
  assert.equal(sections[0].rows[0].glyph, 'goal')
  assert.equal(sections[0].rows[0].action, 'claim')
  assert.equal(sections[0].rows[0].more, true, 'a row that does not run yet says so')
  // The model and the permission are the chips beside the field, and feedback
  // is about the session: none of the three is a row here, though all three
  // still run when the line is typed.
  assert.deepEqual(sections[1].rows.map(row => row.name), ['compact', 'rewind'])
  assert.equal(sections[1].rows[0].label, en.commandCompact)
  // A command this file does not know keeps the catalog description as its
  // detail, so a plugin's row still explains itself.
  assert.equal(sections[1].rows[1].label, 'rewind')
  assert.equal(sections[1].rows[1].detail, 'Go back one turn')
  assert.equal(sections[1].rows[1].glyph, null)
  // A session with no argument-taking commands shows one section, not an empty one.
  const one = commandSections([{ name: 'compact', description: '' }], t)
  assert.deepEqual(one.map(section => section.title), [en.sectionCommands])
  assert.deepEqual(commandSections(undefined, key => key), [], 'no catalog is no menu')
}

// Typing a slash opens the menu the way the native composer opens it: an
// empty query is the whole catalog in sections, and a typed one ranks the
// matches of each source under its own heading.
{
  const { slashMenu } = mod.__ops
  const catalog = [
    { name: 'compact', description: 'Compact history' },
    { name: 'feedback', description: 'Record feedback', input: { hint: 'text' } },
    { name: 'export', description: 'Download the log' },
    { name: 'goal', description: 'Set the goal', input: { hint: 'text' } },
    { name: 'plan', description: 'Plan mode', input: { hint: 'text' } },
  ]
  const skills = [
    { name: 'canvas-check', description: 'Check the canvas', modelInvocable: true },
    { name: 'comfyui-panel', description: 'Work with the panel', modelInvocable: false },
    { name: 'alpha', description: 'lorem ipsum' },
    { name: '', description: 'nameless skills are dropped' },
  ]
  const t = key => en[key] ?? key
  const all = slashMenu(catalog, '', t, skills)
  assert.deepEqual(all.map(section => section.title), [en.sectionAdd, en.sectionCommands, en.sectionSkills])
  const skillSection = all.find(section => section.title === en.sectionSkills)
  assert.deepEqual(skillSection.rows.map(row => row.name), ['canvas-check', 'comfyui-panel', 'alpha'])
  assert.equal(skillSection.rows[0].label, 'canvas-check')
  assert.equal(skillSection.rows[0].kind, 'skill')
  assert.equal(skillSection.rows[0].action, 'claim', 'a skill inserts /name, it never runs here')
  assert.equal(skillSection.rows[0].more, false)
  assert.equal(skillSection.rows[0].glyph, null)
  assert.equal(skillSection.rows[1].detail, `${en.menuUserOnly} · Work with the panel`)

  // A typed query keeps the source headings instead of flattening both
  // sources under one anonymous list.
  const named = slashMenu(catalog, 'co', t, skills)
  assert.deepEqual(named.map(section => section.title), [en.sectionCommands, en.sectionSkills])
  assert.deepEqual(named[0].rows.map(row => row.name), ['compact'], 'a name prefix matches')
  assert.deepEqual(named[1].rows.map(row => row.name), ['comfyui-panel'])

  // The label counts too: in Chinese the row says 目标, so 目 has to find it.
  const byLabel = slashMenu(catalog, '目', key => zh[key] ?? key, skills)
  assert.deepEqual(byLabel[0].rows.map(row => row.name), ['goal'])

  // Ranked, not alphabetical: a name prefix comes before a name-contains hit.
  const ranked = slashMenu([...catalog, { name: 'planning-notes', description: '' }], 'plan', t, skills)
  assert.deepEqual(ranked[0].rows.map(row => row.name), ['plan', 'planning-notes'])

  // Skills match on their name only; a word in the description is not a hit.
  assert.deepEqual(slashMenu(catalog, 'canvas', t, skills).map(section => [section.title, section.rows.length]), [
    [en.sectionSkills, 1],
  ])
  assert.deepEqual(slashMenu(catalog, 'lorem', t, skills), [], 'the description is not searched')

  // Every term has to match, a word-start subsequence matches like DSH's own
  // index, and width/case differences fold away.
  assert.deepEqual(slashMenu(catalog, 'com pa', t, skills)[0].rows.map(row => row.name), ['compact'])
  assert.deepEqual(slashMenu(catalog, 'cp', t, skills)[0].rows.map(row => row.name), ['compact'])
  assert.deepEqual(slashMenu(catalog, 'ＣＯ', t, skills)[0].rows.map(row => row.name), ['compact'])
  assert.deepEqual(slashMenu(catalog, 'history', t, skills), [], 'the command description is not searched')
  assert.deepEqual(slashMenu(catalog, 'zzz', t, skills), [], 'no match is no menu')
  assert.deepEqual(slashMenu(undefined, '', t), [], 'an unread catalog is no menu')
  assert.deepEqual(slashMenu(undefined, '', t, skills).map(section => section.title), [en.sectionSkills], 'a skill-only menu still opens')
}

// A leading `/name` is a command only when the catalog declares that canonical
// name; every other slash line stays a prompt so the Host can expand a skill.
{
  const { lineCommand } = mod.__ops
  const catalog = [{ name: 'compact' }, { name: 'goal', input: { hint: 'text' } }]
  assert.equal(lineCommand('/compact', catalog), 'compact')
  assert.equal(lineCommand('/goal a long task', catalog), 'goal')
  assert.equal(lineCommand('/skill-name do the thing', catalog), null, 'a skill line is a prompt')
  assert.equal(lineCommand('/unknown', catalog), null)
  assert.equal(lineCommand('please /compact', catalog), null, 'only a leading slash counts')
  assert.equal(lineCommand('/Compact', catalog), null, 'only canonical lowercase names count')
  assert.equal(lineCommand('/compactly', catalog), null, 'the whole token has to be the name')
  assert.equal(lineCommand('/compact', undefined), null, 'an unread catalog is no command')
}
