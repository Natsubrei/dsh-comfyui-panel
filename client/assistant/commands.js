/** The slash-command menu: sections, ranked matches, glyphs and outcomes. */

export function createCommands({ h }) {
  /**
   * One row of the `/` menu.
   * @typedef {{name: string, label: string, detail: string, glyph: string | null, action: 'claim' | 'run', more: boolean}} CommandRow
   */

  /**
   * Rows the menu leaves out. The model and the permission are the chips
   * beside the field — one place to change each — and feedback is about the
   * session rather than the canvas this page shows. Every one of them still
   * runs when the line is typed.
   */
  const HIDDEN_COMMANDS = new Set(['feedback', 'permission', 'model'])

  /**
   * The menu face of one built-in Host command: its two dictionary keys and
   * the glyph that goes with them.
   */
  const COMMAND_FACES = {
    goal: { label: 'commandGoal', detail: 'commandGoalDetail', glyph: 'goal' },
    plan: { label: 'commandPlan', detail: 'commandPlanDetail', glyph: 'plan' },
    compact: { label: 'commandCompact', detail: 'commandCompactDetail', glyph: 'compact' },
    export: { label: 'commandExport', detail: 'commandExportDetail', glyph: 'export' },
  }


  /**
   * The `/` menu's two sections, split the way the native composer splits
   * them: a command that declares an argument is put into the composer so the
   * argument can be typed, and one that takes none runs where it is.
   *
   * Picking a command used to execute it as it stood, so every command that
   * needs text answered with its own usage line and nothing else happened.
   * @param {any} commands - the session's command catalog.
   * @param {(key: string) => string} t - the locale.
   * @returns {{title: string, rows: CommandRow[]}[]} non-empty sections.
   */
  function commandSections(commands, t) {
    // Nothing to draw before the catalog is read: a menu holding only the
    // contributed model row would claim the session has one command.
    if (!Array.isArray(commands)) return []
    const add = []
    const run = []
    for (const command of commands) {
      const name = typeof command?.name === 'string' ? command.name : ''
      if (name.length === 0 || HIDDEN_COMMANDS.has(name)) continue
      const face = COMMAND_FACES[name]
      const row = {
        name,
        label: face === undefined ? name : t(face.label),
        detail: face === undefined
          ? (typeof command?.description === 'string' ? command.description : '')
          : t(face.detail),
        glyph: face === undefined ? null : face.glyph,
        // Only the native menu's own rule sends a row to Add: it puts something
        // into the line. A declared input is that rule's signal.
        /** @type {'claim' | 'run'} */
        action: command?.input !== undefined && command?.input !== null ? 'claim' : 'run',
        more: command?.input !== undefined && command?.input !== null,
      }
      if (row.action === 'claim') add.push(row)
      else run.push(row)
    }
    return [
      { title: t('sectionAdd'), rows: add },
      { title: t('sectionCommands'), rows: run },
    ].filter(section => section.rows.length > 0)
  }

  /**
   * The rows the `/` menu offers for one query.
   *
   * An empty query is the whole catalog in the native menu's two sections; a
   * typed one is a single ranked list — a name that starts with the query,
   * then a name or a label that contains it — because two headings over three
   * filtered rows read as more structure than there is.
   * @param {any} commands - the session's command catalog.
   * @param {string} query - what the reader typed after the slash.
   * @param {(key: string) => string} t - the locale.
   * @returns {{title: string | null, rows: CommandRow[]}[]} the sections to draw.
   */
  function slashMenu(commands, query, t) {
    const sections = commandSections(commands, t)
    if (query.length === 0) return sections
    const needle = query.toLowerCase()
    const ranked = []
    for (const row of sections.flatMap(section => section.rows)) {
      const name = row.name.toLowerCase()
      const label = row.label.toLowerCase()
      const rank = name.startsWith(needle) ? 0 : label.includes(needle) ? 1 : name.includes(needle) ? 2 : -1
      if (rank >= 0) ranked.push({ row, rank })
    }
    return ranked.length === 0
      ? []
      : [{ title: null, rows: ranked.sort((left, right) => left.rank - right.rank).map(entry => entry.row) }]
  }

  /** 16px line glyphs for the built-in commands, drawn like the column's own. */
  function commandGlyph(kind) {
    /** @type {Record<string, string[]>} */
    const paths = {
      goal: ['M8 1.6a6.4 6.4 0 1 0 0 12.8A6.4 6.4 0 0 0 8 1.6Z', 'M8 4.8a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 0 0 0-6.4Z', 'M8 7.4v1.2'],
      plan: ['M3 4.4h10', 'M3 8h10', 'M3 11.6h5.5'],
      compact: ['M2.6 6h10.8', 'M2.6 10h10.8'],
      export: ['M8 2.6v7.2', 'M5.2 7.2 8 10l2.8-2.8', 'M3 12.4h10'],
    }
    const list = paths[kind]
    if (list === undefined) return null
    return h('svg', {
      width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none',
      stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round', strokeLinejoin: 'round',
      'aria-hidden': 'true',
    }, ...list.map((d, index) => h('path', { key: String(index), d })))
  }

  /**
   * What one command execution answered, or null when it said nothing.
   *
   * A slash command runs on the session, not on this column: `/compact`
   * rewrites history the column does not draw, so the command's own text is
   * the only place its outcome can show up here.
   * @param {any} result - the remote's `{ ok, value }` for one execution.
   * @returns {{ tone: 'ok' | 'error', text: string } | null} the message to show.
   */
  function commandOutcome(result) {
    if (result?.ok !== true) return null
    const value = result.value
    // The Host answers `{ commandId, result: { kind, text } }`; a shell that
    // forwarded only the result itself is accepted too.
    const outcome = value?.result ?? value
    if (typeof outcome?.text !== 'string' || outcome.text.length === 0) return null
    return { tone: outcome.kind === 'error' ? 'error' : 'ok', text: outcome.text }
  }
  return { commandSections, slashMenu, commandGlyph, commandOutcome }
}
