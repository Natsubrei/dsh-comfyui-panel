/**
 * Mechanical invariants for the Host, the client, and the test wiring.
 * Each check fails with a message naming the fix. Checks read a syntax tree
 * built by the dependency-free parser below, so comments never satisfy a rule
 * and the file runs after npm ci --omit=dev (no typescript needed).
 *
 * Part of npm test.
 */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WORKFLOW_DOMAIN } from '../storage.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const failures = []

/** @param {string} message - actionable failure description. */
function fail(message) {
  failures.push(message)
}

/** Parse a repository file; a parse failure is an invariant failure, never a skip. */
function parseFile(rel) {
  const src = readFileSync(join(ROOT, rel), 'utf8')
  try {
    return parseJs(src, rel)
  } catch (error) {
    fail(String(error?.message ?? error))
    return { type: 'Program', body: [] }
  }
}

const isString = node => node?.type === 'Literal' && typeof node.value === 'string' && node.regex !== true
const isStaticTemplate = node => node?.type === 'TemplateLiteral' && node.expressions.length === 0
/** String value of a literal or substitution-free template, else null. */
function staticText(node) {
  if (isString(node)) return node.value
  if (isStaticTemplate(node)) return node.quasis[0].value.cooked
  return null
}
function propertyName(prop) {
  if (prop?.type !== 'Property' || prop.computed) return null
  if (prop.key.type === 'Identifier') return prop.key.name
  if (isString(prop.key)) return prop.key.value
  return null
}
function objectProperty(obj, name) {
  if (obj?.type !== 'ObjectExpression') return undefined
  for (const prop of obj.properties) {
    if (propertyName(prop) === name) return prop.value
  }
  return undefined
}
/** commands.<name> member expression */
function isCommandsMember(node, name) {
  return node?.type === 'MemberExpression' && !node.computed
    && node.object.type === 'Identifier' && node.object.name === 'commands'
    && node.property.type === 'Identifier' && node.property.name === name
}
// ── Minimal comment-aware JavaScript lexer and parser (no dependencies) ─────
// Produces an ESTree-shaped tree for the subset of syntax used by this repo.
// Comments never become nodes, so checks only see executable code.

const PUNCTUATORS = [
  '>>>=', '...', '===', '!==', '**=', '<<=', '>>=', '>>>', '&&=', '||=', '??=',
  '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '++', '--', '+=', '-=',
  '*=', '/=', '%=', '&=', '|=', '^=', '**', '<<', '>>',
  '{', '}', '(', ')', '[', ']', ';', ',', '<', '>', '+', '-', '*', '/', '%',
  '&', '|', '^', '!', '~', '?', ':', '=', '.', '@', '#',
].sort((a, b) => b.length - a.length)

const REGEX_PRECEDING_KEYWORDS = new Set([
  'return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw',
  'case', 'do', 'else', 'yield', 'await',
])

const IDENT_START = /[\p{ID_Start}$_]/u
const IDENT_PART = /[\p{ID_Continue}$\u200c\u200d]/u

/**
 * @param {string} src
 * @param {string} filename
 * @returns {{type: string, value: any, part?: string, start: number, end: number, newlineBefore?: boolean}[]}
 */
function lex(src, filename) {
  const tokens = []
  let i = 0
  let newlineBefore = false
  /** @type {{braces: number}[]} */
  const templateStack = []

  const fail = (message, at = i) => {
    throw new Error(filename + ': ' + message + ' at offset ' + at)
  }

  function readString(quote) {
    const start = i
    i += 1
    let value = ''
    while (i < src.length) {
      const c = src[i]
      if (c === quote) {
        i += 1
        return { type: 'string', value, start, end: i }
      }
      if (c === '\\') {
        const next = src[i + 1]
        i += 2
        if (next === 'n') value += '\n'
        else if (next === 't') value += '\t'
        else if (next === 'r') value += '\r'
        else if (next === '\n') { /* line continuation */ }
        else if (next === 'x') { value += String.fromCharCode(parseInt(src.slice(i, i + 2), 16)); i += 2 }
        else if (next === 'u') {
          if (src[i] === '{') {
            const close = src.indexOf('}', i)
            value += String.fromCodePoint(parseInt(src.slice(i + 1, close), 16))
            i = close + 1
          } else {
            value += String.fromCharCode(parseInt(src.slice(i, i + 4), 16))
            i += 4
          }
        } else value += next
        continue
      }
      if (c === '\n') fail('unterminated string')
      value += c
      i += 1
    }
    fail('unterminated string', start)
  }

  /** Read template text up to the next backtick or interpolation start. */
  function readTemplateChunk(kind) {
    const start = i
    i += 1
    let value = ''
    while (i < src.length) {
      const c = src[i]
      if (c === '\\') {
        value += src[i + 1] === 'n' ? '\n' : src[i + 1]
        i += 2
        continue
      }
      if (c === '`') {
        i += 1
        return { type: 'template', value, part: kind === 'head' ? 'noSub' : 'tail', start, end: i }
      }
      if (c === '$' && src[i + 1] === '{') {
        i += 2
        templateStack.push({ braces: 0 })
        return { type: 'template', value, part: kind === 'head' ? 'head' : 'middle', start, end: i }
      }
      value += c
      i += 1
    }
    fail('unterminated template', start)
  }

  if (src.startsWith('#!')) { while (i < src.length && src[i] !== '\n') i += 1 }
  while (i < src.length) {
    const c = src[i]
    if (c === '\n' || c === '\r' || c === '\u2028' || c === '\u2029') { newlineBefore = true; i += 1; continue }
    if (c === ' ' || c === '\t' || c === '\f' || c === '\v' || c === '\u00a0' || c === '\ufeff') { i += 1; continue }
    if (c === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i += 1
      continue
    }
    if (c === '/' && src[i + 1] === '*') {
      const close = src.indexOf('*/', i + 2)
      if (close === -1) fail('unterminated block comment')
      if (/[\n\r\u2028\u2029]/u.test(src.slice(i, close))) newlineBefore = true
      i = close + 2
      continue
    }
    const start = i
    let token
    if (c === "'" || c === '"') {
      token = readString(c)
    } else if (c === '`') {
      token = readTemplateChunk('head')
    } else if (c === '}' && templateStack.length > 0 && templateStack[templateStack.length - 1].braces === 0) {
      templateStack.pop()
      token = readTemplateChunk('middle')
    } else if (/[0-9]/u.test(c) || (c === '.' && /[0-9]/u.test(src[i + 1] ?? ''))) {
      const match = /^(?:0[xX][0-9a-fA-F_]+n?|0[oO][0-7_]+n?|0[bB][01_]+n?|(?:[0-9][0-9_]*(?:\.[0-9_]*)?|\.[0-9][0-9_]*)(?:[eE][+-]?[0-9_]+)?n?)/u.exec(src.slice(i))
      i += match[0].length
      token = { type: 'number', value: match[0], start, end: i }
    } else if (IDENT_START.test(c) || c === '\\') {
      if (c === '\\') i += 6
      else {
        i += 1
        while (i < src.length && IDENT_PART.test(src[i])) i += 1
      }
      token = { type: 'id', value: src.slice(start, i), start, end: i }
    } else if (c === '#' && IDENT_START.test(src[i + 1] ?? '')) {
      i += 2
      while (i < src.length && IDENT_PART.test(src[i])) i += 1
      token = { type: 'private', value: src.slice(start, i), start, end: i }
    } else {
      const punct = PUNCTUATORS.find(p => src.startsWith(p, i))
      if (punct === undefined) fail('unexpected character ' + JSON.stringify(c))
      if (punct === '/') {
        const prev = tokens[tokens.length - 1]
        const regexAllowed = prev === undefined
          || (prev.type === 'punct' && ![')', ']', '}', '++', '--'].includes(prev.value) && prev.value !== '?.')
          || (prev.type === 'id' && REGEX_PRECEDING_KEYWORDS.has(prev.value))
          || (prev.type === 'template' && false)
        if (regexAllowed) {
          i += 1
          let inClass = false
          while (i < src.length) {
            const r = src[i]
            if (r === '\\') { i += 2; continue }
            if (r === '\n') fail('unterminated regex', start)
            if (r === '[') inClass = true
            else if (r === ']') inClass = false
            else if (r === '/' && !inClass) break
            i += 1
          }
          i += 1
          while (i < src.length && /[a-z]/u.test(src[i])) i += 1
          token = { type: 'regex', value: src.slice(start, i), start, end: i }
        } else {
          i += punct.length
          token = { type: 'punct', value: punct, start, end: i }
        }
      } else {
        i += punct.length
        token = { type: 'punct', value: punct, start, end: i }
        if (punct === '{') for (const frame of templateStack) frame.braces += 1
        if (punct === '}') for (const frame of templateStack) frame.braces -= 1
      }
    }
    token.newlineBefore = newlineBefore
    newlineBefore = false
    tokens.push(token)
  }
  return tokens
}

/**
 * Parse JavaScript source into an ESTree-shaped tree.
 * @param {string} src
 * @param {string} filename
 */
function parseJs(src, filename) {
  const tokens = lex(src, filename)
  let pos = 0
  const peek = (offset = 0) => tokens[pos + offset]
  const at = (value, offset = 0) => {
    const t = tokens[pos + offset]
    return t !== undefined && (t.type === 'punct' || t.type === 'id') && t.value === value
  }
  const fail = message => {
    const t = peek()
    throw new Error(filename + ': parse error: ' + message + ' near offset ' + (t ? t.start : src.length))
  }
  const next = () => tokens[pos++]
  const expect = value => {
    if (!at(value)) fail('expected ' + JSON.stringify(value))
    return next()
  }
  const eat = value => {
    if (at(value)) { next(); return true }
    return false
  }
  const canEndHere = () => peek() === undefined || at('}') || at(';') || peek().newlineBefore

  function parseProgram() {
    const body = []
    while (peek() !== undefined) body.push(parseStatement())
    return { type: 'Program', body }
  }

  function parseBlock() {
    expect('{')
    const body = []
    while (!at('}')) {
      if (peek() === undefined) fail('unterminated block')
      body.push(parseStatement())
    }
    expect('}')
    return { type: 'BlockStatement', body }
  }

  function semicolon() {
    if (eat(';')) return
    if (canEndHere()) return
    fail('expected ;')
  }

  function parseStatement() {
    const t = peek()
    if (t === undefined) fail('unexpected end')
    if (at('{')) return parseBlock()
    if (at(';')) { next(); return { type: 'EmptyStatement' } }
    if (t.type === 'id') {
      switch (t.value) {
        case 'import':
          if (peek(1)?.type === 'punct' && (peek(1).value === '(' || peek(1).value === '.')) break
          return parseImport()
        case 'export': return parseExport()
        case 'var': case 'let': case 'const': {
          const decl = parseVariableDeclaration()
          semicolon()
          return decl
        }
        case 'function': return parseFunction(false)
        case 'async':
          if (peek(1)?.type === 'id' && peek(1).value === 'function' && !peek(1).newlineBefore) {
            next()
            return parseFunction(true)
          }
          break
        case 'class': return parseClass()
        case 'if': return parseIf()
        case 'for': return parseFor()
        case 'while': {
          next(); expect('(')
          const test = parseExpression()
          expect(')')
          return { type: 'WhileStatement', test, body: parseStatement() }
        }
        case 'do': {
          next()
          const body = parseStatement()
          expect('while'); expect('(')
          const test = parseExpression()
          expect(')')
          eat(';')
          return { type: 'DoWhileStatement', body, test }
        }
        case 'switch': return parseSwitch()
        case 'try': return parseTry()
        case 'return': {
          next()
          let argument = null
          if (!canEndHere()) argument = parseExpression()
          semicolon()
          return { type: 'ReturnStatement', argument }
        }
        case 'throw': {
          next()
          if (peek()?.newlineBefore) fail('newline after throw')
          const argument = parseExpression()
          semicolon()
          return { type: 'ThrowStatement', argument }
        }
        case 'break': case 'continue': {
          next()
          let label = null
          if (peek()?.type === 'id' && !peek().newlineBefore) label = next()
          semicolon()
          return { type: t.value === 'break' ? 'BreakStatement' : 'ContinueStatement', label }
        }
        case 'debugger': next(); semicolon(); return { type: 'DebuggerStatement' }
        case 'with': {
          next(); expect('(')
          const object = parseExpression()
          expect(')')
          return { type: 'WithStatement', object, body: parseStatement() }
        }
      }
      // labelled statement
      if (peek(1)?.type === 'punct' && peek(1).value === ':') {
        const label = next()
        next()
        return { type: 'LabeledStatement', label, body: parseStatement() }
      }
    }
    const expression = parseExpression()
    semicolon()
    return { type: 'ExpressionStatement', expression }
  }

  function parseImport() {
    next()
    const specifiers = []
    if (peek()?.type === 'string') {
      next()
      semicolon()
      return { type: 'ImportDeclaration', specifiers }
    }
    while (true) {
      if (peek()?.type === 'id') { specifiers.push({ type: 'ImportDefaultSpecifier', local: { type: 'Identifier', name: next().value } }) }
      if (at('*')) {
        next(); expect('as')
        specifiers.push({ type: 'ImportNamespaceSpecifier', local: { type: 'Identifier', name: next().value } })
      } else if (at('{')) {
        next()
        while (!at('}')) {
          const imported = next()
          let local = imported
          if (eat('as')) local = next()
          specifiers.push({ type: 'ImportSpecifier', imported: { type: 'Identifier', name: imported.value }, local: { type: 'Identifier', name: local.value } })
          if (!eat(',')) break
        }
        expect('}')
      }
      if (!eat(',')) break
    }
    if (peek()?.type === 'id' && peek().value === 'from') next()
    if (peek()?.type === 'string') next()
    if (peek()?.type === 'id' && (peek().value === 'with' || peek().value === 'assert') && at('{', 1) && !peek().newlineBefore) { next(); parseAssignment() }
    semicolon()
    return { type: 'ImportDeclaration', specifiers }
  }

  function parseExport() {
    next()
    if (eat('default')) {
      if (at('function') || (at('async') && peek(1)?.value === 'function')) {
        const isAsync = eat('async')
        return { type: 'ExportDefaultDeclaration', declaration: parseFunction(isAsync, true) }
      }
      if (at('class')) return { type: 'ExportDefaultDeclaration', declaration: parseClass(true) }
      const declaration = parseAssignment()
      semicolon()
      return { type: 'ExportDefaultDeclaration', declaration }
    }
    if (at('var') || at('let') || at('const')) return { type: 'ExportNamedDeclaration', declaration: parseVariableDeclarationAndSemi() }
    if (at('function') || (at('async') && peek(1)?.value === 'function')) {
      const isAsync = eat('async')
      return { type: 'ExportNamedDeclaration', declaration: parseFunction(isAsync) }
    }
    if (at('class')) return { type: 'ExportNamedDeclaration', declaration: parseClass() }
    if (eat('*')) {
      if (eat('as')) next()
      if (peek()?.value === 'from') { next(); next() }
      semicolon()
      return { type: 'ExportAllDeclaration', exported: null }
    }
    expect('{')
    const specifiers = []
    while (!at('}')) {
      const local = next()
      let exported = local
      if (eat('as')) exported = next()
      specifiers.push({ type: 'ExportSpecifier', local: { type: 'Identifier', name: local.value }, exported: { type: 'Identifier', name: exported.value } })
      if (!eat(',')) break
    }
    expect('}')
    if (peek()?.value === 'from') { next(); next() }
    semicolon()
    return { type: 'ExportNamedDeclaration', declaration: null, specifiers }
  }

  function parseVariableDeclarationAndSemi() {
    const decl = parseVariableDeclaration()
    semicolon()
    return decl
  }

  function parseVariableDeclaration() {
    const kind = next().value
    const declarations = []
    while (true) {
      const id = parsePattern()
      let init = null
      if (eat('=')) init = parseAssignment()
      declarations.push({ type: 'VariableDeclarator', id, init })
      if (!eat(',')) break
    }
    return { type: 'VariableDeclaration', kind, declarations }
  }

  function parseFunction(isAsync, allowAnonymous = false) {
    expect('function')
    eat('*')
    let id = null
    if (peek()?.type === 'id') id = { type: 'Identifier', name: next().value }
    else if (!allowAnonymous) fail('expected function name')
    const params = parseParams()
    const body = parseBlock()
    return { type: 'FunctionDeclaration', id, params, body, async: isAsync }
  }

  function parseParams() {
    expect('(')
    const params = []
    while (!at(')')) {
      params.push(parsePattern())
      if (eat('=')) parseAssignment()
      if (!eat(',')) break
    }
    expect(')')
    return params
  }

  function parseClass(allowAnonymous = false) {
    expect('class')
    let id = null
    if (peek()?.type === 'id' && peek().value !== 'extends') id = { type: 'Identifier', name: next().value }
    else if (!allowAnonymous && peek()?.type !== 'id') { /* anonymous class expression handled by caller */ }
    let superClass = null
    if (eat('extends')) superClass = parseLeftHandSide()
    expect('{')
    const body = []
    while (!at('}')) {
      if (eat(';')) continue
      let isStatic = false
      if (at('static') && !(peek(1)?.type === 'punct' && ['(', '=', ';', '}'].includes(peek(1).value))) {
        next(); isStatic = true
      }
      if (at('static') && at('{', 1)) { next(); const block = parseBlock(); body.push({ type: 'StaticBlock', body: block.body }); continue }
      let kind = 'method'
      const ahead = peek(1)
      if ((at('get') || at('set')) && ahead !== undefined && !(ahead.type === 'punct' && ['(', '=', ';', '}'].includes(ahead.value))) {
        kind = next().value
      }
      const isAsync = at('async') && peek(1) !== undefined && !peek(1).newlineBefore && !(peek(1).type === 'punct' && ['(', '=', ';', '}'].includes(peek(1).value))
      if (isAsync) next()
      eat('*')
      let key
      let computed = false
      if (eat('[')) { key = parseAssignment(); expect(']'); computed = true }
      else {
        const k = next()
        key = k.type === 'string' ? { type: 'Literal', value: k.value }
          : k.type === 'number' ? { type: 'Literal', value: Number(k.value) }
            : { type: k.type === 'private' ? 'PrivateIdentifier' : 'Identifier', name: k.value }
      }
      if (at('(')) {
        const params = parseParams()
        const fnBody = parseBlock()
        body.push({ type: 'MethodDefinition', key, computed, kind, static: isStatic, value: { type: 'FunctionExpression', id: null, params, body: fnBody, async: isAsync } })
        continue
      }
      let value = null
      if (eat('=')) value = parseAssignment()
      if (!eat(';') && !canEndHere()) fail('expected end of class field')
      body.push({ type: 'PropertyDefinition', key, computed, value, static: isStatic })
    }
    expect('}')
    return { type: 'ClassDeclaration', id, superClass, body: { type: 'ClassBody', body } }
  }

  function parseIf() {
    next(); expect('(')
    const test = parseExpression()
    expect(')')
    const consequent = parseStatement()
    let alternate = null
    if (at('else')) { next(); alternate = parseStatement() }
    return { type: 'IfStatement', test, consequent, alternate }
  }

  function parseFor() {
    next()
    eat('await')
    expect('(')
    let init = null
    if (!at(';')) {
      if (at('var') || at('let') || at('const')) init = parseVariableDeclaration()
      else if (!(at('in') || at('of'))) init = parseExpression(true)
    }
    if (at('in') || at('of')) {
      const kind = next().value
      const right = parseExpression()
      expect(')')
      const body = parseStatement()
      return { type: kind === 'in' ? 'ForInStatement' : 'ForOfStatement', left: init, right, body }
    }
    expect(';')
    const test = at(';') ? null : parseExpression()
    expect(';')
    const update = at(')') ? null : parseExpression()
    expect(')')
    return { type: 'ForStatement', init, test, update, body: parseStatement() }
  }

  function parseSwitch() {
    next(); expect('(')
    const discriminant = parseExpression()
    expect(')'); expect('{')
    const cases = []
    while (!at('}')) {
      let test = null
      if (eat('case')) test = parseExpression()
      else expect('default')
      expect(':')
      const consequent = []
      while (!at('}') && !at('case') && !at('default')) consequent.push(parseStatement())
      cases.push({ type: 'SwitchCase', test, consequent })
    }
    expect('}')
    return { type: 'SwitchStatement', discriminant, cases }
  }

  function parseTry() {
    next()
    const block = parseBlock()
    let handler = null
    if (eat('catch')) {
      let param = null
      if (eat('(')) { param = parsePattern(); expect(')') }
      handler = { type: 'CatchClause', param, body: parseBlock() }
    }
    let finalizer = null
    if (eat('finally')) finalizer = parseBlock()
    return { type: 'TryStatement', block, handler, finalizer }
  }

  // ── Patterns ──
  function parsePattern() {
    let pattern
    if (at('...')) { next(); return { type: 'RestElement', argument: parsePattern() } }
    if (at('[')) {
      next()
      const elements = []
      while (!at(']')) {
        if (eat(',')) { elements.push(null); continue }
        elements.push(parsePattern())
        if (!eat(',')) break
      }
      expect(']')
      pattern = { type: 'ArrayPattern', elements }
    } else if (at('{')) {
      next()
      const properties = []
      while (!at('}')) {
        if (at('...')) { next(); properties.push({ type: 'RestElement', argument: parsePattern() }); if (!eat(',')) break; continue }
        let key
        let computed = false
        if (eat('[')) { key = parseAssignment(); expect(']'); computed = true }
        else {
          const k = next()
          key = k.type === 'string' ? { type: 'Literal', value: k.value }
            : k.type === 'number' ? { type: 'Literal', value: Number(k.value) }
              : { type: 'Identifier', name: k.value }
        }
        let value
        let shorthand = false
        if (eat(':')) value = parsePattern()
        else { value = key; shorthand = true }
        if (eat('=')) value = { type: 'AssignmentPattern', left: value, right: parseAssignment() }
        properties.push({ type: 'Property', key, value, computed, shorthand, kind: 'init' })
        if (!eat(',')) break
      }
      expect('}')
      pattern = { type: 'ObjectPattern', properties }
    } else {
      const t = next()
      if (t === undefined || t.type !== 'id') fail('expected binding name')
      pattern = { type: 'Identifier', name: t.value }
    }
    return pattern
  }

  // ── Expressions ──
  function parseExpression(noIn = false) {
    const first = parseAssignment(noIn)
    if (!at(',')) return first
    const expressions = [first]
    while (eat(',')) expressions.push(parseAssignment(noIn))
    return { type: 'SequenceExpression', expressions }
  }

  const ASSIGN_OPS = new Set(['=', '+=', '-=', '*=', '/=', '%=', '**=', '<<=', '>>=', '>>>=', '&=', '|=', '^=', '&&=', '||=', '??='])

  function parseAssignment(noIn = false) {
    if (at('yield')) {
      next()
      const delegate = eat('*')
      let argument = null
      if (!canEndHere() && !at(')') && !at(']') && !at('}') && !at(',') && !at(':')) argument = parseAssignment(noIn)
      return { type: 'YieldExpression', argument, delegate }
    }
    const startPos = pos
    const left = parseConditional(noIn)
    const t = peek()
    if (t?.type === 'punct' && ASSIGN_OPS.has(t.value)) {
      next()
      const right = parseAssignment(noIn)
      return { type: 'AssignmentExpression', operator: t.value, left: toPattern(left), right }
    }
    // arrow functions
    if (at('=>') && !peek().newlineBefore) {
      next()
      const params = left.type === 'Identifier' || left.type === 'AssignmentPattern' ? [left]
        : left.type === 'SequenceExpression' ? left.expressions.map(toPattern)
          : [toPattern(left)]
      const body = at('{') ? parseBlock() : parseAssignment(noIn)
      return { type: 'ArrowFunctionExpression', id: null, params, body, expression: body.type !== 'BlockStatement' }
    }
    void startPos
    return left
  }

  function toPattern(node) {
    if (node.type === 'ArrayExpression') return { type: 'ArrayPattern', elements: node.elements.map(e => e === null ? null : toPattern(e)) }
    if (node.type === 'ObjectExpression') {
      return { type: 'ObjectPattern', properties: node.properties.map(p => p.type === 'SpreadElement' ? { type: 'RestElement', argument: p.argument } : { ...p, value: toPattern(p.value) }) }
    }
    if (node.type === 'SpreadElement') return { type: 'RestElement', argument: node.argument }
    return node
  }

  function parseConditional(noIn) {
    const test = parseBinary(0, noIn)
    if (!at('?')) return test
    next()
    const consequent = parseAssignment()
    expect(':')
    const alternate = parseAssignment(noIn)
    return { type: 'ConditionalExpression', test, consequent, alternate }
  }

  const BINARY_PRECEDENCE = {
    '??': 1, '||': 2, '&&': 3, '|': 4, '^': 5, '&': 6,
    '==': 7, '!=': 7, '===': 7, '!==': 7,
    '<': 8, '>': 8, '<=': 8, '>=': 8, 'in': 8, 'instanceof': 8,
    '<<': 9, '>>': 9, '>>>': 9,
    '+': 10, '-': 10, '*': 11, '/': 11, '%': 11, '**': 12,
  }

  function parseBinary(minPrec, noIn) {
    let left = parseUnary()
    while (true) {
      const t = peek()
      if (t === undefined) break
      if (t.type !== 'punct' && t.type !== 'id') break
      const op = t.value
      const prec = BINARY_PRECEDENCE[op]
      if (prec === undefined || prec < minPrec) break
      if (noIn && op === 'in') break
      if (t.type === 'id' && op !== 'in' && op !== 'instanceof') break
      next()
      const rightAssoc = op === '**'
      const right = parseBinary(rightAssoc ? prec : prec + 1, noIn)
      const logical = op === '&&' || op === '||' || op === '??'
      left = { type: logical ? 'LogicalExpression' : 'BinaryExpression', operator: op, left, right }
    }
    return left
  }

  function parseUnary() {
    const t = peek()
    if (t?.type === 'punct' && ['!', '~', '+', '-', '++', '--'].includes(t.value)) {
      next()
      return { type: 'UnaryExpression', operator: t.value, argument: parseUnary(), prefix: true }
    }
    if (t?.type === 'id' && ['typeof', 'void', 'delete'].includes(t.value)) {
      next()
      return { type: 'UnaryExpression', operator: t.value, argument: parseUnary(), prefix: true }
    }
    if (t?.type === 'id' && t.value === 'await') {
      next()
      return { type: 'AwaitExpression', argument: parseUnary() }
    }
    return parsePostfix()
  }

  function parsePostfix() {
    const expr = parseLeftHandSide()
    if (peek()?.type === 'punct' && (at('++') || at('--')) && !peek().newlineBefore) {
      const op = next().value
      return { type: 'UpdateExpression', operator: op, argument: expr, prefix: false }
    }
    return expr
  }

  function parseLeftHandSide() {
    let expr
    if (at('new')) {
      next()
      if (at('.')) { next(); next(); return { type: 'MetaProperty' } }
      const callee = parseLeftHandSideNoCalls()
      const args = at('(') ? parseArguments() : []
      expr = { type: 'NewExpression', callee, arguments: args }
    } else {
      expr = parsePrimary()
    }
    return parseCallSuffixes(expr)
  }

  function parseLeftHandSideNoCalls() {
    let expr
    if (at('new')) {
      next()
      const callee = parseLeftHandSideNoCalls()
      const args = at('(') ? parseArguments() : []
      expr = { type: 'NewExpression', callee, arguments: args }
    } else expr = parsePrimary()
    while (true) {
      if (at('.')) {
        next()
        const p = next()
        expr = { type: 'MemberExpression', object: expr, property: memberName(p), computed: false, optional: false }
      } else if (at('[')) {
        next()
        const property = parseExpression()
        expect(']')
        expr = { type: 'MemberExpression', object: expr, property, computed: true, optional: false }
      } else if (at('?.') && !at('(', 1)) {
        next()
        if (eat('[')) {
          const property = parseExpression()
          expect(']')
          expr = { type: 'MemberExpression', object: expr, property, computed: true, optional: true }
        } else {
          const p = next()
          expr = { type: 'MemberExpression', object: expr, property: memberName(p), computed: false, optional: true }
        }
      } else if (peek()?.type === 'template' && ['head', 'noSub'].includes(peek().part)) {
        expr = { type: 'TaggedTemplateExpression', tag: expr, quasi: parseTemplate() }
      } else break
    }
    return expr
  }

  function memberName(p) {
    if (p === undefined) fail('expected member name')
    if (p.type === 'private') return { type: 'PrivateIdentifier', name: p.value }
    return { type: 'Identifier', name: p.value }
  }

  function parseCallSuffixes(expr) {
    while (true) {
      if (at('.')) {
        next()
        const p = next()
        expr = { type: 'MemberExpression', object: expr, property: memberName(p), computed: false, optional: false }
      } else if (at('[')) {
        next()
        const property = parseExpression()
        expect(']')
        expr = { type: 'MemberExpression', object: expr, property, computed: true, optional: false }
      } else if (at('?.')) {
        next()
        if (eat('(')) expr = { type: 'CallExpression', callee: expr, arguments: parseArgumentList(), optional: true }
        else if (eat('[')) {
          const property = parseExpression()
          expect(']')
          expr = { type: 'MemberExpression', object: expr, property, computed: true, optional: true }
        } else {
          const p = next()
          expr = { type: 'MemberExpression', object: expr, property: memberName(p), computed: false, optional: true }
        }
      } else if (at('(')) {
        expr = { type: 'CallExpression', callee: expr, arguments: parseArguments(), optional: false }
      } else if (peek()?.type === 'template' && ['head', 'noSub'].includes(peek().part)) {
        expr = { type: 'TaggedTemplateExpression', tag: expr, quasi: parseTemplate() }
      } else break
    }
    return expr
  }

  function parseArguments() {
    expect('(')
    return parseArgumentList()
  }

  function parseArgumentList() {
    const args = []
    while (!at(')')) {
      if (at('...')) { next(); args.push({ type: 'SpreadElement', argument: parseAssignment() }) }
      else args.push(parseAssignment())
      if (!eat(',')) break
    }
    expect(')')
    return args
  }

  function parseTemplate() {
    const quasis = []
    const expressions = []
    let t = next()
    quasis.push({ type: 'TemplateElement', value: { cooked: t.value } })
    while (t.part === 'head' || t.part === 'middle') {
      expressions.push(parseExpression())
      t = next()
      if (t === undefined || t.type !== 'template') fail('expected template continuation')
      quasis.push({ type: 'TemplateElement', value: { cooked: t.value } })
    }
    return { type: 'TemplateLiteral', quasis, expressions }
  }

  function parsePrimary() {
    const t = peek()
    if (t === undefined) fail('unexpected end of input')
    if (t.type === 'number') { next(); return { type: 'Literal', value: Number(t.value) } }
    if (t.type === 'string') { next(); return { type: 'Literal', value: t.value } }
    if (t.type === 'regex') { next(); return { type: 'Literal', value: t.value, regex: true } }
    if (t.type === 'template') return parseTemplate()
    if (t.type === 'private') { next(); return { type: 'PrivateIdentifier', name: t.value } }
    if (t.type === 'id') {
      if (t.value === 'true' || t.value === 'false') { next(); return { type: 'Literal', value: t.value === 'true' } }
      if (t.value === 'null') { next(); return { type: 'Literal', value: null } }
      if (t.value === 'function') {
        next()
        eat('*')
        let id = null
        if (peek()?.type === 'id') id = { type: 'Identifier', name: next().value }
        const params = parseParams()
        const body = parseBlock()
        return { type: 'FunctionExpression', id, params, body, async: false }
      }
      if (t.value === 'async' && !peek(1)?.newlineBefore) {
        if (peek(1)?.type === 'id' && peek(1).value === 'function') {
          next(); next()
          eat('*')
          let id = null
          if (peek()?.type === 'id') id = { type: 'Identifier', name: next().value }
          const params = parseParams()
          const body = parseBlock()
          return { type: 'FunctionExpression', id, params, body, async: true }
        }
        if (peek(1)?.type === 'id' && peek(2)?.type === 'punct' && peek(2).value === '=>') {
          next()
          const param = { type: 'Identifier', name: next().value }
          next()
          const body = at('{') ? parseBlock() : parseAssignment()
          return { type: 'ArrowFunctionExpression', id: null, params: [param], body, expression: body.type !== 'BlockStatement', async: true }
        }
        if (peek(1)?.type === 'punct' && peek(1).value === '(') {
          const save = pos
          next()
          try {
            const params = parseParams()
            if (at('=>')) {
              next()
              const body = at('{') ? parseBlock() : parseAssignment()
              return { type: 'ArrowFunctionExpression', id: null, params, body, expression: body.type !== 'BlockStatement', async: true }
            }
          } catch { /* fall through to identifier */ }
          pos = save
        }
      }
      if (t.value === 'class') {
        next()
        pos -= 1
        const cls = parseClass(true)
        return { ...cls, type: 'ClassExpression' }
      }
      if (t.value === 'import' && peek(1)?.type === 'punct' && (peek(1).value === '(' || peek(1).value === '.')) {
        next()
        if (eat('.')) { next(); return { type: 'MetaProperty' } }
        return { type: 'Identifier', name: 'import' }
      }
      next()
      return { type: 'Identifier', name: t.value }
    }
    if (at('(')) {
      // Parenthesized arrow parameters, e.g. (a, ...rest) => ...
      let depth = 0
      let scan = pos
      for (; scan < tokens.length; scan += 1) {
        const v = tokens[scan].type === 'punct' ? tokens[scan].value : null
        if (v === '(' || v === '[' || v === '{') depth += 1
        else if (v === ')' || v === ']' || v === '}') { depth -= 1; if (depth === 0) break }
      }
      if (tokens[scan + 1]?.type === 'punct' && tokens[scan + 1].value === '=>') {
        const params = parseParams()
        expect('=>')
        const body = at('{') ? parseBlock() : parseAssignment()
        return { type: 'ArrowFunctionExpression', id: null, params, body, expression: body.type !== 'BlockStatement' }
      }
      next()
      let inner
      if (at(')')) inner = { type: 'SequenceExpression', expressions: [] }
      else inner = parseExpression()
      expect(')')
      return inner
    }
    if (at('[')) {
      next()
      const elements = []
      while (!at(']')) {
        if (eat(',')) { elements.push(null); continue }
        if (at('...')) { next(); elements.push({ type: 'SpreadElement', argument: parseAssignment() }) }
        else elements.push(parseAssignment())
        if (!eat(',')) break
      }
      expect(']')
      return { type: 'ArrayExpression', elements }
    }
    if (at('{')) return parseObject()
    fail('unexpected token ' + JSON.stringify(t.value))
  }

  function parseObject() {
    expect('{')
    const properties = []
    while (!at('}')) {
      if (at('...')) { next(); properties.push({ type: 'SpreadElement', argument: parseAssignment() }); if (!eat(',')) break; continue }
      let kind = 'init'
      const ahead = peek(1)
      if ((at('get') || at('set')) && ahead !== undefined && !(ahead.type === 'punct' && ['(', ':', ',', '}', '='].includes(ahead.value))) {
        kind = next().value
      }
      let isAsync = false
      if (at('async') && ahead !== undefined && !ahead.newlineBefore && !(ahead.type === 'punct' && ['(', ':', ',', '}', '='].includes(ahead.value))) {
        next(); isAsync = true
      }
      const generator = eat('*')
      let key
      let computed = false
      if (eat('[')) { key = parseAssignment(); expect(']'); computed = true }
      else {
        const k = next()
        if (k === undefined) fail('unexpected end in object')
        key = k.type === 'string' ? { type: 'Literal', value: k.value }
          : k.type === 'number' ? { type: 'Literal', value: Number(k.value) }
            : { type: 'Identifier', name: k.value }
      }
      if (at('(') || kind !== 'init' || generator || isAsync) {
        const params = parseParams()
        const body = parseBlock()
        properties.push({ type: 'Property', key, computed, kind, method: true, value: { type: 'FunctionExpression', id: null, params, body, async: isAsync } })
      } else if (eat(':')) {
        properties.push({ type: 'Property', key, computed, kind: 'init', method: false, shorthand: false, value: parseAssignment() })
      } else {
        let value = key
        if (eat('=')) value = { type: 'AssignmentPattern', left: key, right: parseAssignment() }
        properties.push({ type: 'Property', key, computed, kind: 'init', method: false, shorthand: true, value })
      }
      if (!eat(',')) break
    }
    expect('}')
    return { type: 'ObjectExpression', properties }
  }

  return parseProgram()
}

const FUNCTION_TYPES = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'])

/** Depth-first walk. visitor(node, ancestors) */
function walkAst(node, visitor, ancestors = []) {
  if (node === null || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const child of node) walkAst(child, visitor, ancestors)
    return
  }
  if (typeof node.type !== 'string') return
  visitor(node, ancestors)
  const nextAncestors = [...ancestors, node]
  for (const key of Object.keys(node)) {
    if (key === 'type') continue
    walkAst(node[key], visitor, nextAncestors)
  }
}


/** Name of a function node: its own id, or the variable/property it is assigned to. */
function functionName(fn, ancestors) {
  if (fn.id?.name) return fn.id.name
  const parent = ancestors[ancestors.length - 1]
  if (parent?.type === 'VariableDeclarator' && parent.init === fn && parent.id.type === 'Identifier') return parent.id.name
  if (parent?.type === 'Property' && parent.value === fn) return propertyName(parent)
  if (parent?.type === 'AssignmentExpression' && parent.right === fn && parent.left.type === 'Identifier') return parent.left.name
  return null
}

/**
 * 1. Every Host route registered via fetch.register(...) must set
 * requestBody: 'buffered', GET included, or DSH answers an empty 400.
 */
/** @type {string[]} */
const declaredRoutes = []
{
  const sf = parseFile('index.js')
  let routeCount = 0
  walkAst(sf, node => {
    if (
      node.type === 'CallExpression'
      && node.callee.type === 'MemberExpression'
      && node.callee.property.name === 'register'
      && node.callee.object.type === 'MemberExpression'
      && node.callee.object.property.name === 'fetch'
      && node.arguments.length > 0
      && node.arguments[0].type === 'ObjectExpression'
    ) {
      routeCount += 1
      const routePath = staticText(objectProperty(node.arguments[0], 'path')) ?? '<unknown>'
      if (routePath.startsWith('/api/comfyui')) declaredRoutes.push(routePath)
      const requestBody = staticText(objectProperty(node.arguments[0], 'requestBody'))
      if (requestBody !== 'buffered') {
        fail('index.js: route "' + routePath + '" must set requestBody: \'buffered\' (GET included) or DSH answers an empty 400')
      }
    }
  })
  if (routeCount === 0) {
    fail('index.js: found 0 fetch.register() routes; invariant parser may be out of date')
  }
}

/**
 * 2. Client apply(ctx) must never resolve remote.* namespaces eagerly.
 * The owning plugin may apply later, leaving a captured reference permanently null.
 */
{
  let registered = /** @type {any} */ (undefined)
  const prevWindow = globalThis.window
  globalThis.window = /** @type {any} */ ({
    __ModuleLoader__: { load: mod => { registered = mod } },
  })
  try {
    await import('../client.js')
  } finally {
    globalThis.window = prevWindow
  }
  assert.ok(registered !== undefined, 'client.js did not register a module')
  const fakeReact = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useCallback: fn => fn,
    useEffect: () => {},
    useRef: value => ({ current: value }),
    useState: value => [value, () => {}],
  }
  const mod = registered.factory(dep => {
    if (dep === 'react') return fakeReact
    throw new Error('unexpected dependency "' + dep + '"')
  })

  /** @type {string[]} */
  const eagerRemotes = []
  const spyCtx = {
    locale: {
      bind: () => key => key,
      register: () => () => {},
    },
    effect: fn => { fn() },
    slots: {
      inject: (_name, fn) => { fn() },
      register: () => () => {},
    },
    get(name) {
      if (typeof name === 'string' && name.startsWith('remote.')) {
        eagerRemotes.push(name)
      }
      return null
    },
  }
  mod.apply(spyCtx)
  if (eagerRemotes.length > 0) {
    fail('client.js: apply(ctx) resolved ' + eagerRemotes.join(', ') + ' eagerly; resolve remote.* namespaces at use time via deskRemote()/remoteNamespace()')
  }
}

/**
 * 3. Every registered Host route and model tool must be covered in test/host-smoke.mjs.
 * Coverage means executable code: a route counts only when a string or template
 * literal names exactly that path (optionally followed by ?query or #hash), so a
 * subroute such as /api/comfyui/desk/chat does not cover /api/comfyui/desk.
 * A tool counts only when its name is a string literal or identifier in code.
 */
{
  const smoke = parseFile('test/host-smoke.mjs')
  /** @type {string[]} literal texts, templates with substitutions shown as \u0000 */
  const literalTexts = []
  const names = new Set()
  walkAst(smoke, node => {
    if (isString(node)) literalTexts.push(node.value)
    if (node.type === 'TemplateLiteral') literalTexts.push(node.quasis.map(q => q.value.cooked).join('\u0000'))
    if (node.type === 'Identifier') names.add(node.name)
  })
  const escape = text => text.replace(/[.*+?^$()|[\]\\/]/gu, '\\$&')
  if (declaredRoutes.length === 0) fail('index.js: found 0 /api/comfyui routes; invariant parser may be out of date')
  for (const route of declaredRoutes) {
    const exact = new RegExp('(?:^|[^A-Za-z0-9_./\\-])' + escape(route) + '(?=$|[?#\\u0000]|[^A-Za-z0-9_./\\-])', 'u')
    if (!literalTexts.some(text => exact.test(text))) {
      fail('test/host-smoke.mjs: missing Host smoke coverage for route "' + route + '" (needs a request to exactly that path, not only a subroute; comments do not count)')
    }
  }
  const toolSources = ['index.js', 'execution.js', 'workflow-tools.js']
  for (const file of toolSources) {
    const sf = parseFile(file)
    const tools = new Set()
    walkAst(sf, node => {
      if (propertyName(node) === 'name') {
        const value = staticText(node.value)
        if (value !== null && /^comfyui_[a-z0-9_]+$/u.test(value)) tools.add(value)
      }
    })
    for (const tool of tools) {
      if (!names.has(tool) && !literalTexts.some(text => text === tool)) {
        fail('test/host-smoke.mjs: missing Host smoke coverage for tool "' + tool + '" (defined in ' + file + '; comments do not count)')
      }
    }
  }
}

/**
 * 4. Plugin persistent state stays inside the Host's dsh_comfyui storage domain,
 * and only storage.js opens a storageDomain. Only code tokens count; a comment
 * that mentions storageDomain is ignored.
 */
{
  if (WORKFLOW_DOMAIN.name !== 'dsh_comfyui') {
    fail('storage.js: WORKFLOW_DOMAIN.name is "' + WORKFLOW_DOMAIN.name + '"; keep plugin state in \'dsh_comfyui\'')
  }
  const topJs = readdirSync(ROOT).filter(name => name.endsWith('.js') && name !== 'storage.js')
  for (const file of topJs) {
    const sf = parseFile(file)
    let found = false
    walkAst(sf, node => {
      if (node.type === 'Identifier' && node.name === 'storageDomain') found = true
      if (isString(node) && /\bstorageDomain\b/u.test(node.value)) found = true
      if (node.type === 'TemplateLiteral' && node.quasis.some(q => /\bstorageDomain\b/u.test(q.value.cooked))) found = true
    })
    if (found) {
      fail(file + ': references storageDomain directly; route durable state through storage.js (\'dsh_comfyui\')')
    }
  }
  // Any storage domain opened anywhere, storage.js included, must be dsh_comfyui.
  const storageSf = parseFile('storage.js')
  walkAst(storageSf, node => {
    if (propertyName(node) === 'name' || propertyName(node) === 'domain') {
      const value = staticText(node.value)
      if (value !== null && /^dsh_/u.test(value) && value !== 'dsh_comfyui') {
        fail('storage.js: storage domain "' + value + '" is not dsh_comfyui')
      }
    }
  })
}

/**
 * 5. Every test/*.mjs file (outside explicit helpers) is wired into test/run.mjs,
 * and every top-level *.js, test/*.mjs, test/ui/*.mjs, and scripts/*.mjs file is
 * syntax-checked in package.json scripts.check.
 * Wiring is read from the LAYERS array itself, so a commented-out entry is not wired.
 */
{
  const TEST_HELPERS = new Set(['run.mjs', 'dsh-contract.mjs', 'mock-comfyui.mjs', 'userdata.mjs'])
  const runSf = parseFile('test/run.mjs')
  const wiredTests = new Set()
  let layersFound = false
  walkAst(runSf, node => {
    if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' && node.id.name === 'LAYERS') {
      let init = node.init
      while (init && (init.type === 'TSAsExpression' || init.type === 'ParenthesizedExpression')) init = init.expression
      if (init?.type !== 'ArrayExpression') return
      layersFound = true
      for (const layer of init.elements) {
        if (layer?.type !== 'ArrayExpression') continue
        const files = layer.elements[1]
        if (files?.type !== 'ArrayExpression') continue
        for (const el of files.elements) {
          const value = staticText(el)
          if (value !== null) wiredTests.add(value)
        }
      }
    }
  })
  if (!layersFound) fail('test/run.mjs: could not find the LAYERS array of [layer, [files]] entries')
  const testFiles = readdirSync(join(ROOT, 'test')).filter(name => name.endsWith('.mjs'))
  for (const name of testFiles) {
    if (TEST_HELPERS.has(name)) continue
    const rel = 'test/' + name
    if (!wiredTests.has(rel)) {
      fail('test/run.mjs: ' + rel + ' is not wired into any layer; add it to LAYERS in test/run.mjs (a commented-out entry does not run)')
    }
  }

  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  const checked = new Set([...String(pkg.scripts?.check ?? '').matchAll(/node --check ([^\s&]+)/gu)].map(m => m[1]))
  const expected = [
    ...readdirSync(ROOT).filter(n => n.endsWith('.js')),
    ...testFiles.map(n => 'test/' + n),
    ...readdirSync(join(ROOT, 'test/ui')).filter(n => n.endsWith('.mjs')).map(n => 'test/ui/' + n),
    ...readdirSync(join(ROOT, 'scripts')).filter(n => n.endsWith('.mjs')).map(n => 'scripts/' + n),
  ]
  for (const rel of expected) {
    if (!checked.has(rel)) {
      fail('package.json: scripts.check is missing "node --check ' + rel + '"')
    }
  }
}

/**
 * 6. Client i18n parity and assistant tool label coverage:
 * - en and zh dictionaries in client/main.js have identical keys and non-empty values.
 * - Every comfyui_* tool defined in workflow-tools.js has an entry in
 *   client/assistant/tools.js actions with both a running label (index 0) and a
 *   completed label (index 1), each a non-empty translation key.
 * - Every translation key referenced in client/assistant/tools.js (actions and t('...'))
 *   exists in both en and zh.
 */
{
  const mainSf = parseFile('client/main.js')
  /** @type {Map<string, Map<string, unknown>>} */
  const dicts = new Map()
  walkAst(mainSf, node => {
    if (
      node.type === 'VariableDeclarator'
      && node.id.type === 'Identifier'
      && (node.id.name === 'en' || node.id.name === 'zh')
      && node.init?.type === 'ObjectExpression'
    ) {
      const entries = new Map()
      for (const prop of node.init.properties) {
        const key = propertyName(prop)
        if (key !== null) entries.set(key, prop.value)
      }
      if (!dicts.has(node.id.name) || entries.size > dicts.get(node.id.name).size) dicts.set(node.id.name, entries)
    }
  })
  const enKeys = dicts.get('en')
  const zhKeys = dicts.get('zh')
  assert.ok(enKeys !== undefined && enKeys.size > 0, 'invariants: expected en dictionary in client/main.js')
  assert.ok(zhKeys !== undefined && zhKeys.size > 0, 'invariants: expected zh dictionary in client/main.js')

  for (const key of enKeys.keys()) {
    if (!zhKeys.has(key)) fail('client/main.js: translation key "' + key + '" exists in en but is missing from zh')
  }
  for (const key of zhKeys.keys()) {
    if (!enKeys.has(key)) fail('client/main.js: translation key "' + key + '" exists in zh but is missing from en')
  }

  const requireKey = (key, where) => {
    for (const [lang, dict] of /** @type {[string, Map<string, unknown>][]} */ ([['en', enKeys], ['zh', zhKeys]])) {
      if (!dict.has(key)) {
        fail(where + ': references translation key "' + key + '" missing from client/main.js ' + lang)
      } else {
        const value = staticText(dict.get(key))
        if (value !== null && value.trim() === '') fail('client/main.js: translation key "' + key + '" is empty in ' + lang)
      }
    }
  }

  const toolsSf = parseFile('client/assistant/tools.js')
  /** @type {Map<string, any>} */
  const actions = new Map()
  const referencedI18nKeys = new Set()
  let actionsFound = false
  walkAst(toolsSf, node => {
    if (
      node.type === 'VariableDeclarator'
      && node.id.type === 'Identifier'
      && node.id.name === 'actions'
      && node.init?.type === 'ObjectExpression'
    ) {
      actionsFound = true
      for (const prop of node.init.properties) {
        const toolName = propertyName(prop)
        if (toolName !== null) actions.set(toolName, prop.value)
        if (prop.type === 'Property' && prop.value.type === 'ArrayExpression') {
          for (const el of prop.value.elements) {
            const key = staticText(el)
            if (key !== null) referencedI18nKeys.add(key)
          }
        } else {
          const key = prop.type === 'Property' ? staticText(prop.value) : null
          if (key !== null) referencedI18nKeys.add(key)
        }
      }
    }
    if (
      node.type === 'CallExpression'
      && node.callee.type === 'Identifier'
      && node.callee.name === 't'
      && node.arguments.length > 0
    ) {
      const key = staticText(node.arguments[0])
      if (key !== null) referencedI18nKeys.add(key)
    }
  })
  assert.ok(actionsFound && actions.size > 0, 'invariants: expected actions map in client/assistant/tools.js')
  for (const key of referencedI18nKeys) requireKey(key, 'client/assistant/tools.js')

  const wfSf = parseFile('workflow-tools.js')
  const workflowToolNames = new Set()
  walkAst(wfSf, node => {
    if (propertyName(node) === 'name') {
      const value = staticText(node.value)
      if (value !== null && value.startsWith('comfyui_')) workflowToolNames.add(value)
    }
  })
  assert.ok(workflowToolNames.size > 0, 'invariants: expected comfyui_* tools in workflow-tools.js')
  const STATES = ['running', 'completed']
  for (const toolName of workflowToolNames) {
    if (!actions.has(toolName)) {
      fail('client/assistant/tools.js: missing actions label entry for workflow-tools.js tool "' + toolName + '"')
      continue
    }
    const value = actions.get(toolName)
    if (value?.type !== 'ArrayExpression') {
      fail('client/assistant/tools.js: actions.' + toolName + ' must be [runningKey, completedKey]')
      continue
    }
    for (const [index, state] of STATES.entries()) {
      const key = staticText(value.elements[index])
      if (key === null || key.trim() === '') {
        fail('client/assistant/tools.js: actions.' + toolName + ' is missing its ' + state + ' label (index ' + index + '); give every tool both a running and a completed label')
      }
    }
  }
}

/**
 * 7. Panel-command tools in workflow-tools.js route through askPanel rather than
 * calling commands.ask ad hoc (which can bypass closed-panel and structured unknown
 * state handling). Only askPanel and the three legacy specialized callers (editTool,
 * screenshotTool, workflowLoadTool) may call commands.ask directly, and each must
 * contain a real commands.connected(...) call and a real comparison with 'unknown'
 * in executable code (comments and strings do not count).
 */
{
  const wfSf = parseFile('workflow-tools.js')
  const ALLOWED_DIRECT_ASK = ['askPanel', 'editTool', 'screenshotTool', 'workflowLoadTool']
  /** @type {Map<string, any>} */
  const functions = new Map()
  const record = (name, fn) => { if (name && !functions.has(name)) functions.set(name, fn) }
  walkAst(wfSf, node => {
    if (node.type === 'FunctionDeclaration') record(node.id?.name, node)
    if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' && node.init && FUNCTION_TYPES.has(node.init.type)) record(node.id.name, node.init)
    if (node.type === 'Property' && node.value && FUNCTION_TYPES.has(node.value.type)) record(propertyName(node), node.value)
  })

  const isUnknownCheck = node => {
    if (node.type !== 'BinaryExpression' || !['===', '==', '!==', '!='].includes(node.operator)) return false
    const sides = [node.left, node.right]
    const hasUnknown = sides.some(s => staticText(s) === 'unknown')
    const hasState = sides.some(s => s.type === 'MemberExpression' && !s.computed && s.property.type === 'Identifier' && s.property.name === 'state')
    return hasUnknown && hasState
  }

  let directAskCalls = 0
  const owners = new Map()
  walkAst(wfSf, (node, ancestors) => {
    if (node.type === 'CallExpression' && isCommandsMember(node.callee, 'ask')) {
      directAskCalls += 1
      let owner = null
      for (let i = ancestors.length - 1; i >= 0; i -= 1) {
        const a = ancestors[i]
        if (!FUNCTION_TYPES.has(a.type)) continue
        const name = functionName(a, ancestors.slice(0, i))
        // Inner methods such as the tool's execute() belong to the tool function around them.
        if (name !== null && name !== 'createWorkflowTools' && name !== 'execute') { owner = name; break }
      }
      const ownerName = owner ?? '<top-level>'
      if (!ALLOWED_DIRECT_ASK.includes(ownerName)) {
        fail('workflow-tools.js: ' + ownerName + ' calls commands.ask() directly; route panel commands through askPanel() so closed-panel and structured unknown-state handling cannot be bypassed')
      } else {
        owners.set(ownerName, (owners.get(ownerName) ?? 0) + 1)
      }
    }
  })
  assert.ok(directAskCalls > 0, 'invariants: expected commands.ask calls in workflow-tools.js')

  for (const name of ALLOWED_DIRECT_ASK) {
    const fn = functions.get(name)
    if (fn === undefined) {
      fail('workflow-tools.js: expected function ' + name + ' (a direct commands.ask caller); update test/invariants.mjs if it was renamed')
      continue
    }
    let connected = false
    let unknown = false
    walkAst(fn.body, node => {
      if (node.type === 'CallExpression' && isCommandsMember(node.callee, 'connected')) connected = true
      if (isUnknownCheck(node)) unknown = true
    })
    if (!connected) fail('workflow-tools.js: ' + name + ' must call commands.connected(...) in executable code before asking the panel')
    if (!unknown) fail('workflow-tools.js: ' + name + ' must check <answer>.state === \'unknown\' in executable code')
  }
}

if (failures.length > 0) {
  for (const message of failures) console.error('invariants: ' + message)
  process.exit(1)
}
console.log('invariants test passed')
