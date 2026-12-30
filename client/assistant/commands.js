/** The slash-command menu: sections, ranked matches, glyphs and outcomes. */

/** Search copy of one key or query term, case-, width- and diacritic-insensitive. */
const PRINTABLE_ASCII = /^[\x20-\x7e]*$/u
const DIACRITIC = /[\u0300-\u036f]/gu
const STROKED = /** @type {Record<string, string>} */ ({
  'ø': 'o', 'Ø': 'O', 'ł': 'l', 'Ł': 'L', 'đ': 'd', 'Đ': 'D', 'ð': 'd', 'Ð': 'D', 'ı': 'i', 'ħ': 'h', 'Ħ': 'H', 'ŧ': 't', 'Ŧ': 'T',
})
const STROKED_CHAR = /[øØłŁđĐðÐıħĦŧŦ]/gu

/** @param {string} value @returns {string} */
function stripSearch(value) {
  if (PRINTABLE_ASCII.test(value)) return value
  return value.normalize('NFKD').replace(DIACRITIC, '').normalize('NFKC')
    .replace(STROKED_CHAR, char => STROKED[char])
}

/** @param {string} value @returns {string} */
function foldSearch(value) {
  return stripSearch(value).toLowerCase()
}

const WORD_CHAR = /[\p{L}\p{N}]/u
const UPPER_CHAR = /\p{Lu}/u
const LOWER_CHAR = /\p{Ll}/u
/** Scripts written without spaces between words: each of their characters starts a word. */
const UNSPACED_CHAR = /[\p{scx=Han}\p{scx=Hira}\p{scx=Kana}\p{scx=Hang}]/u

/** Whether the code point at `index` starts a word: after a separator, at a camel hump, or in an unspaced script. */
function searchWordStart(chars, index) {
  if (index === 0) return true
  const char = chars[index]
  const previous = chars[index - 1]
  return !WORD_CHAR.test(previous) || UNSPACED_CHAR.test(char) || (UPPER_CHAR.test(char) && LOWER_CHAR.test(previous))
}

/**
 * Best score in [0, 1) of `term` as a subsequence of `name` starting at a word
 * start, mirroring the fuzzy tier of DSH's TextSearchIndex. The exact score
 * only orders candidates inside that tier.
 */
function subsequenceScore(term, name) {
  const termChars = [...term]
  const nameChars = [...name]
  if (termChars.length === 0 || nameChars.length === 0) return undefined
  let best
  for (let start = 0; start < nameChars.length; start++) {
    if (!searchWordStart(nameChars, start)) continue
    if (nameChars[start].toLowerCase() !== termChars[0].toLowerCase()) continue
    let at = start + 1
    let matched = 1
    for (let i = 1; i < termChars.length; i++) {
      const target = termChars[i].toLowerCase()
      while (at < nameChars.length && nameChars[at].toLowerCase() !== target) at++
      if (at >= nameChars.length) break
      matched++
      at++
    }
    if (matched < termChars.length) continue
    const span = at - start
    const score = 0.85 * (termChars.length / span) + 0.1 * (1 - start / nameChars.length)
    best = best === undefined ? score : Math.max(best, score)
  }
  return best
}

/**
 * One term's best hit over the keys of a row, or undefined when none matches.
 * @param {{stripped: string, folded: string}} term - the folded term.
 * @param {{stripped: string, folded: string}[]} keys - the row's folded keys.
 * @returns {number | undefined} the best score, or undefined.
 */
function termScore(term, keys) {
  let best
  const take = score => { best = best === undefined ? score : Math.max(best, score) }
  for (const key of keys) {
    const at = key.folded.indexOf(term.folded)
    if (at === 0) take(4)
    else if (at > 0) take(3)
    else {
      const score = subsequenceScore(term.stripped, key.stripped)
      if (score !== undefined) take(2 + Math.min(score, 0.99))
    }
  }
  return best
}

/**
 * Rank items the way DSH's TextSearchIndex ranks slash-menu rows: every term
 * of the query has to match, a prefix beats a substring, and a word-start
 * subsequence comes last. Ties keep the input order.
 * @template T
 * @param {readonly T[]} items - candidates in display order.
 * @param {string} query - the text after the slash.
 * @param {(item: T) => (string | undefined)[]} keysOf - the keys one item offers.
 * @returns {T[]} matching items, best first.
 */
function searchRows(items, query, keysOf) {
  const terms = query.trim().split(/\s+/u)
    .map(term => ({ stripped: stripSearch(term), folded: foldSearch(term) }))
    .filter(term => term.folded !== '')
  if (terms.length === 0) return [...items]
  const ranked = []
  items.forEach((item, index) => {
    const keys = keysOf(item)
      .filter(value => typeof value === 'string' && value !== '')
      .map(value => ({ stripped: stripSearch(/** @type {string} */ (value)), folded: foldSearch(/** @type {string} */ (value)) }))
    let score = 0
    for (const term of terms) {
      const hit = termScore(term, keys)
      if (hit === undefined) return
      score += hit
    }
    ranked.push({ item, index, score })
  })
  ranked.sort((left, right) => right.score - left.score || left.index - right.index)
  return ranked.map(entry => entry.item)
}

export function createCommands({ h }) {
  /**
   * One row of the `/` menu.
   * @typedef {{kind: 'command' | 'skill', name: string, label: string, detail: string, glyph: string | null, action: 'claim' | 'run', more: boolean}} CommandRow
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
        kind: /** @type {'command'} */ ('command'),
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
   * The skill catalog as `/` menu rows. The Host already filtered to
   * user-invocable skills; a skill the model cannot invoke says so in its
   * detail, the way DSH's own menu marks it.
   * @param {any} skills - the session's skill catalog.
   * @param {(key: string) => string} t - the locale.
   * @returns {CommandRow[]} the skill rows.
   */
  function skillRows(skills, t) {
    if (!Array.isArray(skills)) return []
    /** @type {CommandRow[]} */
    const rows = []
    for (const skill of skills) {
      const name = typeof skill?.name === 'string' ? skill.name : ''
      if (name.length === 0) continue
      const description = typeof skill?.description === 'string' ? skill.description : ''
      const detail = skill?.modelInvocable === false
        ? (description.length > 0 ? `${t('menuUserOnly')} · ${description}` : t('menuUserOnly'))
        : description
      rows.push({
        kind: /** @type {'skill'} */ ('skill'),
        name,
        label: name,
        detail,
        // A skill inserts its literal `/name ` reference; the Host expands it
        // when the line is sent, so it is claimed, never run here.
        glyph: null,
        action: 'claim',
        more: false,
      })
    }
    return rows
  }

  /**
   * The rows the `/` menu offers for one query.
   *
   * An empty query is the whole catalog in the native menu's sections: Add,
   * Commands, then Skills. A typed one is the ranked matches of each source
   * under its own heading, the way DSH groups the command and skill sources.
   * @param {any} commands - the session's command catalog.
   * @param {string} query - what the reader typed after the slash.
   * @param {(key: string) => string} t - the locale.
   * @param {any} skills - the session's skill catalog.
   * @returns {{title: string | null, rows: CommandRow[]}[]} the sections to draw.
   */
  function slashMenu(commands, query, t, skills) {
    const sections = commandSections(commands, t)
    const skillList = skillRows(skills, t)
    if (query.length === 0) {
      return [...sections, { title: t('sectionSkills'), rows: skillList }]
        .filter(section => section.rows.length > 0)
    }
    const commandRows = searchRows(
      sections.flatMap(section => section.rows),
      query,
      row => [row.name, row.label],
    )
    const matchedSkills = searchRows(skillList, query, row => [row.name])
    return [
      { title: t('sectionCommands'), rows: commandRows },
      { title: t('sectionSkills'), rows: matchedSkills },
    ].filter(section => section.rows.length > 0)
  }

  /**
   * The command a line names, or null when the line is a prompt.
   *
   * DSH lets a name shared with a command resolve to the command; any other
   * `/name` line is a plain prompt so the Host can expand a skill reference.
   * Only canonical lowercase command names count, matching the Host parser.
   * @param {string} message - the composer line.
   * @param {any} commands - the session's command catalog.
   * @returns {string | null} the catalog command name, or null.
   */
  function lineCommand(message, commands) {
    if (!Array.isArray(commands) || typeof message !== 'string') return null
    const match = /^\/([a-z][a-z0-9_-]*)(?=$|[\t\n\r ])/u.exec(message.trim())
    if (match === null) return null
    const name = match[1]
    return commands.some(command => command?.name === name) ? name : null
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
  return { commandSections, skillRows, slashMenu, lineCommand, commandGlyph, commandOutcome }
}
