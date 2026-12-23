/** Pending question and approval interactions published by the Host UI. */

/** Same recommendation suffix the installed question card strips. */
const QUESTION_RECOMMENDED = /\s*(?:\((?:recommended|推荐)\)|（(?:recommended|推荐)）)\s*$/iu

/** @param {unknown} value @returns {value is Record<string, unknown>} */
export function questionRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * @param {unknown} raw - tool arguments, `{ questions }`, or the question array.
 * @returns {import('../../server/desk.js').DeskQuestion[] | null} a batch the card can render.
 */
export function parseClientQuestions(raw) {
  let parsed = raw
  if (typeof raw === 'string') {
    try { parsed = JSON.parse(raw) } catch { return null }
  }
  const list = Array.isArray(parsed) ? parsed : (questionRecord(parsed) && Array.isArray(parsed.questions) ? parsed.questions : null)
  if (list === null || list.length === 0) return null
  /** @type {import('../../server/desk.js').DeskQuestion[]} */
  const questions = []
  const ids = new Set()
  for (const item of list) {
    if (!questionRecord(item) || typeof item.id !== 'string' || item.id === '' || typeof item.question !== 'string' || item.question === '') return null
    if (ids.has(item.id) || (questionRecord(item.intent) && item.intent.kind === 'approval')) return null
    ids.add(item.id)
    /** @type {{ label: string, description?: string }[]} */
    const options = []
    if (item.options !== undefined) {
      if (!Array.isArray(item.options)) return null
      for (const option of item.options) {
        if (!questionRecord(option) || typeof option.label !== 'string' || option.label === '') return null
        /** @type {{ label: string, description?: string }} */
        const entry = { label: option.label }
        if (typeof option.description === 'string' && option.description !== '') entry.description = option.description
        options.push(entry)
      }
    }
    /** @type {import('../../server/desk.js').DeskQuestion} */
    const question = {
      id: item.id,
      question: item.question,
      multi: item.multi_select === true || item.multiSelect === true,
      options,
    }
    if (typeof item.header === 'string' && item.header !== '') question.header = item.header
    if (typeof item.detail === 'string' && item.detail !== '') question.detail = item.detail
    questions.push(question)
  }
  return questions
}

/** @param {string} label @returns {string} */
export function questionRecommendedLabel(label) {
  return QUESTION_RECOMMENDED.test(label) ? label.replace(QUESTION_RECOMMENDED, '') : label
}

/**
 * A question as the dock or the native pending card may spell it.
 * `multi` is the dock fold; `multiSelect` is the installed pending object.
 * @typedef {{ id: string, question: string, header?: string, detail?: string, multi?: boolean, multiSelect?: boolean, options?: { label: string, description?: string }[] }} ClientQuestion
 */

/**
 * @param {ClientQuestion} question
 * @param {string} label
 * @returns {string}
 */
export function questionSubmittedLabel(question, label) {
  const stripped = questionRecommendedLabel(label)
  return (question.options ?? []).some(option => option.label === stripped) ? label : stripped
}

/**
 * @param {ClientQuestion} question
 * @param {string} value
 * @returns {string}
 */
export function questionRecordedLabel(question, value) {
  const options = question.options ?? []
  return options.find(option => option.label === value)?.label
    ?? options.find(option => questionRecommendedLabel(option.label) === value)?.label
    ?? value
}

/**
 * @param {readonly ClientQuestion[]} questions
 * @param {readonly { selected?: string[], custom?: string, skipped?: boolean }[]} drafts
 * @returns {{ ok: true, answers: import('../../server/desk.js').DeskAnswer[] } | { ok: false, code: 'INCOMPLETE' }}
 */
export function questionDraftBatch(questions, drafts) {
  if (!Array.isArray(questions) || !Array.isArray(drafts) || drafts.length !== questions.length) {
    return { ok: false, code: 'INCOMPLETE' }
  }
  /** @type {import('../../server/desk.js').DeskAnswer[]} */
  const answers = []
  for (let index = 0; index < questions.length; index += 1) {
    const question = questions[index]
    const draft = questionRecord(drafts[index]) ? drafts[index] : {}
    const custom = typeof draft.custom === 'string' ? draft.custom.trim() : ''
    if (draft.skipped === true) {
      answers.push({ id: question.id, selected: [] })
      continue
    }
    const selected = Array.isArray(draft.selected) ? draft.selected.filter(item => typeof item === 'string') : []
    if (selected.length === 0 && custom === '') return { ok: false, code: 'INCOMPLETE' }
    /** @type {import('../../server/desk.js').DeskAnswer} */
    const answer = {
      id: question.id,
      selected: !(question.multi === true || question.multiSelect === true) && custom !== ''
        ? []
        : selected.map(label => questionSubmittedLabel(question, label)),
    }
    if (custom !== '') answer.custom = custom
    answers.push(answer)
  }
  return { ok: true, answers }
}

/**
 * @param {readonly ClientQuestion[]} questions
 * @param {readonly any[] | null | undefined} answers
 * @returns {{ selected: string[], custom: string, skipped: boolean }[]}
 */
export function initialQuestionDrafts(questions, answers) {
  /** @type {Map<string, import('../../server/desk.js').DeskAnswer>} */
  const byId = new Map()
  if (Array.isArray(answers)) {
    for (const item of answers) {
      if (questionRecord(item) && typeof item.id === 'string') {
        byId.set(item.id, /** @type {import('../../server/desk.js').DeskAnswer} */ (item))
      }
    }
  }
  return questions.map(question => {
    const recorded = byId.get(question.id)
    if (recorded !== undefined) {
      const custom = typeof recorded.custom === 'string' ? recorded.custom : ''
      const selected = Array.isArray(recorded.selected) ? recorded.selected.filter(item => typeof item === 'string') : []
      return {
        selected: selected.map(value => questionRecordedLabel(question, value)),
        custom,
        skipped: selected.length === 0 && custom.trim() === '',
      }
    }
    const options = question.options ?? []
    const pool = question.multi === true || question.multiSelect === true ? options : options.slice(0, 1)
    return {
      selected: pool.filter(option => option.label !== questionRecommendedLabel(option.label)).map(option => option.label),
      custom: '',
      skipped: false,
    }
  })
}

/**
 * @param {readonly import('../../server/desk.js').DeskQuestion[]} questions
 * @param {unknown} parsed
 * @returns {import('../../server/desk.js').DeskAnswer[] | null}
 */
export function questionAnswersMatching(questions, parsed) {
  if (!questionRecord(parsed) || !Array.isArray(parsed.answers) || parsed.answers.length !== questions.length) return null
  const ids = new Set(questions.map(question => question.id))
  const used = new Set()
  /** @type {import('../../server/desk.js').DeskAnswer[]} */
  const answers = []
  for (const item of parsed.answers) {
    if (!questionRecord(item) || typeof item.id !== 'string' || !ids.has(item.id) || used.has(item.id)) return null
    if (!Array.isArray(item.selected) || !item.selected.every(value => typeof value === 'string')) return null
    if (item.custom !== undefined && typeof item.custom !== 'string') return null
    used.add(item.id)
    /** @type {import('../../server/desk.js').DeskAnswer} */
    const answer = { id: item.id, selected: item.selected }
    if (typeof item.custom === 'string' && item.custom !== '') answer.custom = item.custom
    answers.push(answer)
  }
  return used.size === ids.size ? answers : null
}

/**
 * The observable that lists the session's live question.
 * Installed 0.3.0-rc.1 has `pendingInteractions`. A later build has
 * `sessionStatus` instead. Reading the one that is absent throws, so the
 * missing property is never touched after the first failure.
 * @param {any} ui - `ctx.get('uiSession')`.
 * @returns {{ getSnapshot: () => any, subscribe: (listener: () => void) => () => void } | null}
 */
export function questionFeed(ui) {
  if (ui == null) return null
  try {
    const source = ui.pendingInteractions
    if (typeof source?.getSnapshot === 'function' && typeof source.subscribe === 'function') return source
  } catch { /* this build has no pendingInteractions */ }
  try {
    const source = ui.sessionStatus
    if (typeof source?.getSnapshot === 'function' && typeof source.subscribe === 'function') return source
  } catch { /* this build has no sessionStatus */ }
  return null
}

/**
 * @param {any} entry - the map value: the card, or a status row that holds `pendingInteraction`.
 * @returns {any} the card object, or null.
 */
export function questionEntry(entry) {
  if (entry == null || typeof entry !== 'object') return null
  try {
    if (typeof entry.answer === 'function') return entry
  } catch { return null }
  try {
    return entry.pendingInteraction ?? null
  } catch { return null }
}

/**
 * The published question card for this desk session, if the official UI owns one.
 * Anything else — an approval, another session, a closed card — is left alone.
 * @param {any} interaction - one pending question card.
 * @param {string | null} sessionId - the desk session on screen.
 * @returns {any} the card, or null.
 */
export function questionInteraction(interaction, sessionId) {
  if (!questionRecord(interaction) || sessionId === null || interaction.sessionId !== sessionId) return null
  if (interaction.kind !== 'question' && interaction.kind !== 'plan-review') return null
  if (typeof interaction.answer !== 'function' || typeof interaction.subscribe !== 'function') return null
  if (!Array.isArray(interaction.questions) || interaction.questions.length === 0) return null
  const snap = typeof interaction.snapshot === 'function' ? interaction.snapshot() : null
  if (snap?.closed === true) return null
  return interaction
}

/**
 * The question card `uiSession` currently publishes for this desk session.
 * @param {string | null} sessionId - the desk session on screen.
 * @param {any} ctx - the client context, or null before `apply`.
 * @returns {any} that card, or null when none is published.
 */
export function readQuestionInteraction(sessionId, ctx) {
  let ui = null
  try { ui = ctx === null || ctx === undefined ? null : ctx.get('uiSession') } catch { ui = null }
  const source = questionFeed(ui)
  if (source === null) return null
  let map = null
  try { map = source.getSnapshot() } catch { return null }
  const entry = typeof map?.get === 'function' ? map.get(sessionId) : null
  return questionInteraction(questionEntry(entry), sessionId)
}

/**
 * One pending DSH approval interaction for this desk session.
 * Does not call delegate().
 * @param {any} interaction - one pending interaction from uiSession.
 * @param {string | null} sessionId - the desk session on screen.
 * @returns {any} the approval interaction, or null.
 */
export function approvalInteraction(interaction, sessionId) {
  if (!questionRecord(interaction) || sessionId === null || interaction.sessionId !== sessionId) return null
  if (interaction.kind !== 'approval') return null
  if (typeof interaction.answer !== 'function') return null
  if (interaction.answerable === false) return null
  if (typeof interaction.toolName !== 'string' || interaction.toolName === '') return null
  return interaction
}

/**
 * The tool row a live approval card belongs on.
 * @param {readonly any[]} rows - the rows on screen.
 * @param {any} approval - the published approval interaction.
 * @returns {any} the matching tool row, or null.
 */
export function approvalRowFor(rows, approval) {
  if (!Array.isArray(rows) || approval == null) return null
  if (typeof approval.callId !== 'string' || approval.callId === '') return null
  return rows.find(row => row?.role === 'tool' && typeof row.callId === 'string' && row.callId !== '' && row.callId === approval.callId) ?? null
}

/**
 * Whether cancelling a ComfyUI run should offer to stop a still-running assistant.
 * @param {boolean} cancelled
 * @param {boolean} assistantRunning
 * @returns {boolean}
 */
export function shouldOfferStopAssistant(cancelled, assistantRunning) {
  return cancelled === true && assistantRunning === true
}

/** @param {any} before @param {any} after @returns {boolean} */
export function confirmedInterrupt(before, after) {
  return before?.status === 'running' && before.cancel === 'busy' && !!before.promptId
    && after?.status === 'interrupted' && before.promptId === after.promptId
}

/**
 * A named call matches its id. A blocking card joins the latest unresolved
 * row whose question ids and text are the same.
 * @param {readonly any[]} rows - the rows on screen.
 * @param {any} live - the published question card.
 * @returns {any} the row, or null when the card has no row yet.
 */
export function questionRowFor(rows, live) {
  if (!Array.isArray(rows) || live == null || !Array.isArray(live.questions)) return null
  if (typeof live.callId === 'string' && live.callId !== '') {
    return rows.find(row => row?.callId === live.callId && Array.isArray(row.questions)) ?? null
  }
  const same = (left, right) => left?.id === right?.id && left?.question === right?.question
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index]
    if (!Array.isArray(row?.questions) || row.questions.length !== live.questions.length) continue
    if (row.questionState === 'settled' || row.questionState === 'error') continue
    if (row.questions.every((item, itemIndex) => same(item, live.questions[itemIndex]))) return row
  }
  return null
}

/**
 * @param {string | null} sessionId - the desk session on screen.
 * @param {string | null} callId - the tool call, when the row has one.
 * @param {any} ctx - the client context, or null before `apply`.
 * @returns {any} the live card for this call, after asking the official UI to show a hidden one.
 */
export function questionCardFor(sessionId, callId, ctx) {
  const read = () => {
    const card = readQuestionInteraction(sessionId, ctx)
    if (card === null) return null
    if (typeof callId === 'string' && typeof card.callId === 'string' && card.callId !== '' && card.callId !== callId) return null
    return card
  }
  const direct = read()
  if (direct !== null || typeof callId !== 'string' || ctx === null || ctx === undefined) return direct
  let panels = null
  try { panels = ctx.get('userQuestionPanels') } catch { panels = null }
  if (typeof panels?.reveal === 'function') panels.reveal(sessionId, callId)
  return read()
}
