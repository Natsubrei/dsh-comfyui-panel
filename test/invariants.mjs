/** Host registrations are checked in host-smoke.mjs and test scheduling in run.mjs. */
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WORKFLOW_DOMAIN } from '../server/storage.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = rel => readFileSync(join(ROOT, rel), 'utf8')
const topJs = readdirSync(ROOT).filter(name => name.endsWith('.js'))
const modulesIn = dir => readdirSync(join(ROOT, dir), { recursive: true, encoding: 'utf8' })
  .filter(name => /\.m?js$/u.test(name))
  .map(name => `${dir}/${name.replaceAll('\\', '/')}`)
const runtimeJs = [...topJs, ...modulesIn('server')]

assert.equal(WORKFLOW_DOMAIN.name, 'dsh_comfyui', 'Keep plugin state in dsh_comfyui')

const pkg = JSON.parse(read('package.json'))
assert.equal(pkg.scripts.check, 'node scripts/check-syntax.mjs', 'scripts.check delegates to scripts/check-syntax.mjs')
const { syntaxTargets } = await import('../scripts/check-syntax.mjs')
const covered = new Set(syntaxTargets())
const expected = [...runtimeJs, ...['test', 'scripts', 'client'].flatMap(modulesIn)]
for (const file of expected) {
  assert.ok(covered.has(file), `syntaxTargets() is missing ${file}`)
}

// A remote namespace can be mounted after apply(). Capturing it here would
// leave the client with a null reference for the rest of the session.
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
assert.ok(registered, 'client.js did not register a module')
const fakeReact = {
  createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
  useCallback: fn => fn,
  useEffect: () => {},
  useRef: value => ({ current: value }),
  useState: value => [value, () => {}],
}
const mod = registered.factory(dep => {
  assert.equal(dep, 'react')
  return fakeReact
})
const eagerRemotes = []
mod.apply({
  locale: { bind: () => key => key, register: () => () => {} },
  effect: fn => { fn() },
  slots: { inject: (_name, fn) => { fn() }, register: () => () => {} },
  get(name) {
    if (typeof name === 'string' && name.startsWith('remote.')) eagerRemotes.push(name)
    return null
  },
})
assert.deepEqual(eagerRemotes, [], 'Resolve remote.* at use time instead of in apply(ctx)')

// Check the actual dictionaries shipped to DSH, even without dev dependencies.
const { en, zh } = mod.__ops
assert.ok(Object.keys(en).length > 0, 'Expected client dictionaries')
assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort(), 'en and zh must have the same keys')
for (const [lang, dict] of Object.entries({ en, zh })) {
  for (const [key, text] of Object.entries(dict)) {
    assert.ok(typeof text === 'string' && text.trim(), `Empty translation ${lang}.${key}`)
  }
}

// Like the bundle check, the source checks run in CI and local development.
// A production-only installation does not ship a JavaScript parser.
if (existsSync(join(ROOT, 'node_modules/typescript'))) {
  const { default: ts } = await import('typescript')
  checkSources(ts)
} else {
  console.log('invariants: TypeScript not installed, skipping storage references, tool labels and panel command AST checks')
}
console.log('invariants test passed')

/** @param {typeof import('typescript')} ts */
function checkSources(ts) {
  /** @param {string} file */
  function parse(file) {
    return ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  }

  /** @param {import('typescript').Node} node @param {(node: import('typescript').Node) => void} visit */
  function walk(node, visit) {
    visit(node)
    ts.forEachChild(node, child => walk(child, visit))
  }

  /** @param {import('typescript').Node | undefined} node */
  function literal(node) {
    return node && ts.isStringLiteralLike(node) ? node.text : undefined
  }

  /** @param {import('typescript').PropertyName} name */
  function propertyName(name) {
    if (ts.isIdentifier(name)) return name.text
    return literal(ts.isComputedPropertyName(name) ? name.expression : name)
  }

  const workflow = parse('server/workflow-tools.js')
  for (const file of runtimeJs) {
    const source = file === 'server/workflow-tools.js' ? workflow : parse(file)
    walk(source, node => {
      if (file === 'server/storage.js') {
        if (ts.isPropertyAssignment(node) && ['name', 'domain'].includes(propertyName(node.name))) {
          const value = literal(node.initializer)
          if (value?.startsWith('dsh_')) assert.equal(value, WORKFLOW_DOMAIN.name, 'Unexpected storage domain')
        }
        return
      }
      if (ts.isIdentifier(node) || ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) {
        assert.doesNotMatch(node.text, /\bstorageDomain\b/u, `${file} must use server/storage.js for durable state`)
      }
    })
  }

  /** @param {string} key */
  function requireTranslation(key) {
    assert.ok(Object.hasOwn(en, key), `client/assistant/tools.js references missing translation "${key}"`)
  }

  const actions = new Set()
  walk(parse('client/assistant/tools.js'), node => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 't') {
      const key = literal(node.arguments[0])
      if (key !== undefined) requireTranslation(key)
    }
    if (!ts.isVariableDeclaration(node) || !ts.isIdentifier(node.name) || node.name.text !== 'actions') return
    assert.ok(node.initializer && ts.isObjectLiteralExpression(node.initializer), 'Expected an actions object')
    for (const prop of node.initializer.properties) {
      if (!ts.isPropertyAssignment(prop)) continue
      const name = propertyName(prop.name)
      assert.ok(ts.isArrayLiteralExpression(prop.initializer), `Expected a pair of labels for ${name}`)
      const keys = prop.initializer.elements
      actions.add(name)
      for (const [index, state] of ['running', 'completed'].entries()) {
        const key = literal(keys[index])
        assert.ok(key?.trim(), `${name} is missing its ${state} label`)
        requireTranslation(key)
      }
    }
  })

  const directCallers = new Set(['askPanel', 'editTool', 'screenshotTool', 'workflowLoadTool'])
  const seen = new Set()
  let toolCount = 0
  walk(workflow, node => {
    if (ts.isPropertyAssignment(node) && propertyName(node.name) === 'name') {
      const name = literal(node.initializer)
      if (name?.startsWith('comfyui_')) {
        toolCount++
        assert.ok(actions.has(name), `Add ${name} to actions in client/assistant/tools.js`)
      }
    }
    if (!isCommand(node, 'ask')) return
    checkCaller(node)
  })
  assert.ok(toolCount > 0, 'Expected comfyui_* tools in server/workflow-tools.js')
  assert.deepEqual(seen, directCallers, 'Review direct commands.ask callers in server/workflow-tools.js')

  /** @param {import('typescript').Node} node */
  function checkCaller(node) {
    // A tool's execute method belongs to its factory. Check the guards in the
    // method itself so sibling functions cannot satisfy them.
    const fn = ts.findAncestor(node, ts.isFunctionLike)
    const owner = fn && ts.isMethodDeclaration(fn) && propertyName(fn.name) === 'execute'
      ? ts.findAncestor(fn.parent, ts.isFunctionLike) : fn
    const name = owner && ts.isFunctionDeclaration(owner) ? owner.name?.text : undefined
    assert.ok(name && directCallers.has(name), `${name ?? node.getText()} must use askPanel instead of commands.ask`)
    seen.add(name)
    let connected = false
    let unknown = false
    walk(fn, child => {
      if (child.pos < node.pos && isCommand(child, 'connected') && ts.findAncestor(child, ts.isFunctionLike) === fn) {
        connected = true
      }
      if (child.pos <= node.pos || !ts.isBinaryExpression(child) || child.operatorToken.kind !== ts.SyntaxKind.EqualsEqualsEqualsToken) return
      const { left, right } = child
      if (ts.isPropertyAccessExpression(left) && left.name.text === 'state' && literal(right) === 'unknown'
        && ts.findAncestor(child, ts.isFunctionLike) === fn) unknown = true
    })
    assert.ok(connected, `${name} must call commands.connected() before commands.ask()`)
    assert.ok(unknown, `${name} must check answer.state === 'unknown' after commands.ask()`)
  }

  /** @param {import('typescript').Node} node @param {string} method */
  function isCommand(node, method) {
    if (!ts.isCallExpression(node)) return false
    const callee = node.expression
    if (!ts.isPropertyAccessExpression(callee) && !ts.isElementAccessExpression(callee)) return false
    return ts.isIdentifier(callee.expression) && callee.expression.text === 'commands'
      && (ts.isPropertyAccessExpression(callee) ? callee.name.text : literal(callee.argumentExpression)) === method
  }
}
