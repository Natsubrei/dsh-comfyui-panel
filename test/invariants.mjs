/**
 * Mechanical invariants that used to live in prose (AGENTS.md, CODING_STANDARDS.md,
 * test/README.md). Each check fails with a message naming the fix.
 *
 * Part of `npm test`.
 */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { WORKFLOW_DOMAIN } from '../storage.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const failures = []

/** @param {string} message - actionable failure description. */
function fail(message) {
  failures.push(message)
}

/**
 * 1. Every Host route registered via `fetch.register(...)` must set
 * `requestBody: 'buffered'`, GET included, or DSH answers an empty 400.
 */
{
  const sourceText = readFileSync(join(ROOT, 'index.js'), 'utf8')
  const sf = ts.createSourceFile('index.js', sourceText, ts.ScriptTarget.ES2023, true)
  let routeCount = 0

  /** @param {ts.Node} node */
  function visit(node) {
    if (
      ts.isCallExpression(node)
      && ts.isPropertyAccessExpression(node.expression)
      && node.expression.name.text === 'register'
      && ts.isPropertyAccessExpression(node.expression.expression)
      && node.expression.expression.name.text === 'fetch'
      && node.arguments.length > 0
      && ts.isObjectLiteralExpression(node.arguments[0])
    ) {
      routeCount += 1
      let routePath = '<unknown>'
      let requestBody = null
      for (const prop of node.arguments[0].properties) {
        if (!ts.isPropertyAssignment(prop) || !ts.isIdentifier(prop.name)) continue
        if (prop.name.text === 'path' && ts.isStringLiteral(prop.initializer)) {
          routePath = prop.initializer.text
        }
        if (prop.name.text === 'requestBody' && ts.isStringLiteral(prop.initializer)) {
          requestBody = prop.initializer.text
        }
      }
      if (requestBody !== 'buffered') {
        fail(`index.js: route "${routePath}" must set requestBody: 'buffered' (GET included) or DSH answers an empty 400`)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  if (routeCount === 0) {
    fail('index.js: found 0 fetch.register() routes — invariant parser may be out of date')
  }
}

/**
 * 2. Client `apply(ctx)` must never resolve `remote.*` namespaces eagerly.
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
    throw new Error(`unexpected dependency "${dep}"`)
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
    fail(`client.js: apply(ctx) resolved ${eagerRemotes.join(', ')} eagerly; resolve remote.* namespaces at use time via deskRemote()/remoteNamespace()`)
  }
}

/**
 * 3. Every registered Host route and model tool must be covered in test/host-smoke.mjs.
 */
{
  const hostSmoke = readFileSync(join(ROOT, 'test/host-smoke.mjs'), 'utf8')
  const indexSrc = readFileSync(join(ROOT, 'index.js'), 'utf8')
  const routes = [...indexSrc.matchAll(/\bpath:\s*'(\/api\/comfyui[^']*)'/gu)].map(m => m[1])
  for (const route of routes) {
    if (!hostSmoke.includes(route)) {
      fail(`test/host-smoke.mjs: missing Host smoke coverage for route "${route}"`)
    }
  }
  const toolSources = ['index.js', 'execution.js', 'workflow-tools.js']
  for (const file of toolSources) {
    const src = readFileSync(join(ROOT, file), 'utf8')
    for (const match of src.matchAll(/\bname:\s*'(comfyui_[a-z0-9_]+)'/gu)) {
      const tool = match[1]
      if (!hostSmoke.includes(tool)) {
        fail(`test/host-smoke.mjs: missing Host smoke coverage for tool "${tool}" (defined in ${file})`)
      }
    }
  }
}

/**
 * 4. Plugin persistent state stays inside the Host's `dsh_comfyui` storage domain,
 * and only storage.js opens a storageDomain.
 */
{
  if (WORKFLOW_DOMAIN.name !== 'dsh_comfyui') {
    fail(`storage.js: WORKFLOW_DOMAIN.name is "${WORKFLOW_DOMAIN.name}"; keep plugin state in 'dsh_comfyui'`)
  }
  const topJs = readdirSync(ROOT).filter(name => name.endsWith('.js') && name !== 'storage.js')
  for (const file of topJs) {
    const src = readFileSync(join(ROOT, file), 'utf8')
    if (/\bstorageDomain\b/u.test(src)) {
      fail(`${file}: references storageDomain directly; route durable state through storage.js ('dsh_comfyui')`)
    }
  }
}

/**
 * 5. Every test/*.mjs file (outside explicit helpers) is wired into test/run.mjs,
 * and every top-level *.js, test/*.mjs, test/ui/*.mjs, and scripts/*.mjs file is
 * syntax-checked in package.json scripts.check.
 */
{
  const TEST_HELPERS = new Set(['run.mjs', 'dsh-contract.mjs', 'mock-comfyui.mjs', 'userdata.mjs'])
  const runSrc = readFileSync(join(ROOT, 'test/run.mjs'), 'utf8')
  const wiredTests = new Set([...runSrc.matchAll(/'(test\/[^']+\.mjs)'/gu)].map(m => m[1]))
  const testFiles = readdirSync(join(ROOT, 'test')).filter(name => name.endsWith('.mjs'))
  for (const name of testFiles) {
    if (TEST_HELPERS.has(name)) continue
    const rel = `test/${name}`
    if (!wiredTests.has(rel)) {
      fail(`test/run.mjs: ${rel} is not wired into any layer; add it to LAYERS in test/run.mjs`)
    }
  }

  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  const checked = new Set([...String(pkg.scripts?.check ?? '').matchAll(/node --check ([^\s&]+)/gu)].map(m => m[1]))
  const expected = [
    ...readdirSync(ROOT).filter(n => n.endsWith('.js')),
    ...testFiles.map(n => `test/${n}`),
    ...readdirSync(join(ROOT, 'test/ui')).filter(n => n.endsWith('.mjs')).map(n => `test/ui/${n}`),
    ...readdirSync(join(ROOT, 'scripts')).filter(n => n.endsWith('.mjs')).map(n => `scripts/${n}`),
  ]
  for (const rel of expected) {
    if (!checked.has(rel)) {
      fail(`package.json: scripts.check is missing "node --check ${rel}"`)
    }
  }
}

/**
 * 6. Client i18n parity and assistant tool label coverage:
 * - `en` and `zh` dictionaries in `client/main.js` have identical keys.
 * - Every translation key referenced in `client/assistant/tools.js` (`actions` and `t('...')`)
 *   exists in both `en` and `zh`.
 * - Every `comfyui_*` tool defined in `workflow-tools.js` has an entry in
 *   `client/assistant/tools.js` `actions`.
 */
{
  const mainSrc = readFileSync(join(ROOT, 'client/main.js'), 'utf8')
  const mainSf = ts.createSourceFile('client/main.js', mainSrc, ts.ScriptTarget.ES2023, true)
  /** @type {Map<string, Set<string>>} */
  const dicts = new Map()

  /** @param {ts.Node} node */
  function collectDicts(node) {
    if (
      ts.isVariableDeclaration(node)
      && ts.isIdentifier(node.name)
      && (node.name.text === 'en' || node.name.text === 'zh')
      && node.initializer !== undefined
      && ts.isObjectLiteralExpression(node.initializer)
    ) {
      const keys = new Set()
      for (const prop of node.initializer.properties) {
        if (!ts.isPropertyAssignment(prop)) continue
        if (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)) {
          keys.add(prop.name.text)
        }
      }
      dicts.set(node.name.text, keys)
    }
    ts.forEachChild(node, collectDicts)
  }
  collectDicts(mainSf)

  const enKeys = dicts.get('en')
  const zhKeys = dicts.get('zh')
  assert.ok(enKeys !== undefined && enKeys.size > 0, 'invariants: expected en dictionary in client/main.js')
  assert.ok(zhKeys !== undefined && zhKeys.size > 0, 'invariants: expected zh dictionary in client/main.js')

  for (const key of enKeys) {
    if (!zhKeys.has(key)) fail(`client/main.js: translation key "${key}" exists in en but is missing from zh`)
  }
  for (const key of zhKeys) {
    if (!enKeys.has(key)) fail(`client/main.js: translation key "${key}" exists in zh but is missing from en`)
  }

  const toolsSrc = readFileSync(join(ROOT, 'client/assistant/tools.js'), 'utf8')
  const toolsSf = ts.createSourceFile('client/assistant/tools.js', toolsSrc, ts.ScriptTarget.ES2023, true)
  /** @type {Set<string>} */
  const actionTools = new Set()
  /** @type {Set<string>} */
  const referencedI18nKeys = new Set()

  /** @param {ts.Node} node */
  function collectToolLabels(node) {
    if (
      ts.isVariableDeclaration(node)
      && ts.isIdentifier(node.name)
      && node.name.text === 'actions'
      && node.initializer !== undefined
      && ts.isObjectLiteralExpression(node.initializer)
    ) {
      for (const prop of node.initializer.properties) {
        if (!ts.isPropertyAssignment(prop)) continue
        const toolName = ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name) ? prop.name.text : null
        if (toolName !== null) actionTools.add(toolName)
        if (ts.isArrayLiteralExpression(prop.initializer)) {
          for (const el of prop.initializer.elements) {
            if (ts.isStringLiteral(el)) referencedI18nKeys.add(el.text)
          }
        }
      }
    }
    if (
      ts.isCallExpression(node)
      && ts.isIdentifier(node.expression)
      && node.expression.text === 't'
      && node.arguments.length > 0
      && ts.isStringLiteral(node.arguments[0])
    ) {
      referencedI18nKeys.add(node.arguments[0].text)
    }
    ts.forEachChild(node, collectToolLabels)
  }
  collectToolLabels(toolsSf)

  assert.ok(actionTools.size > 0, 'invariants: expected actions map in client/assistant/tools.js')
  for (const key of referencedI18nKeys) {
    if (!enKeys.has(key)) fail(`client/assistant/tools.js: references translation key "${key}" missing from client/main.js en`)
    if (!zhKeys.has(key)) fail(`client/assistant/tools.js: references translation key "${key}" missing from client/main.js zh`)
  }

  const wfSrc = readFileSync(join(ROOT, 'workflow-tools.js'), 'utf8')
  const wfSf = ts.createSourceFile('workflow-tools.js', wfSrc, ts.ScriptTarget.ES2023, true)
  /** @type {Set<string>} */
  const workflowToolNames = new Set()

  /** @param {ts.Node} node */
  function collectWorkflowTools(node) {
    if (
      ts.isPropertyAssignment(node)
      && ts.isIdentifier(node.name)
      && node.name.text === 'name'
      && ts.isStringLiteral(node.initializer)
      && node.initializer.text.startsWith('comfyui_')
    ) {
      workflowToolNames.add(node.initializer.text)
    }
    ts.forEachChild(node, collectWorkflowTools)
  }
  collectWorkflowTools(wfSf)

  assert.ok(workflowToolNames.size > 0, 'invariants: expected comfyui_* tools in workflow-tools.js')
  for (const toolName of workflowToolNames) {
    if (!actionTools.has(toolName)) {
      fail(`client/assistant/tools.js: missing actions label entry for workflow-tools.js tool "${toolName}"`)
    }
  }
}

/**
 * 7. Panel-command tools in `workflow-tools.js` route through `askPanel` rather than
 * calling `commands.ask` ad-hoc (which can bypass closed-panel and structured `unknown`
 * state handling). Only `askPanel` and the three legacy specialized callers (`editTool`,
 * `screenshotTool`, `workflowLoadTool`) may call `commands.ask` directly, and each must
 * check `commands.connected` and handle `answer.state === 'unknown'`.
 */
{
  const wfSrc = readFileSync(join(ROOT, 'workflow-tools.js'), 'utf8')
  const wfSf = ts.createSourceFile('workflow-tools.js', wfSrc, ts.ScriptTarget.ES2023, true)
  const ALLOWED_DIRECT_ASK = new Set(['askPanel', 'editTool', 'screenshotTool', 'workflowLoadTool'])
  let directAskCalls = 0

  /** @param {ts.Node} node @param {ts.FunctionDeclaration | null} ownerFn */
  function visitAsk(node, ownerFn) {
    const nextOwner = ts.isFunctionDeclaration(node) && node.name !== undefined && node.name.text !== 'createWorkflowTools'
      ? node
      : ownerFn
    if (
      ts.isCallExpression(node)
      && ts.isPropertyAccessExpression(node.expression)
      && ts.isIdentifier(node.expression.expression)
      && node.expression.expression.text === 'commands'
      && node.expression.name.text === 'ask'
    ) {
      directAskCalls += 1
      const ownerName = nextOwner?.name?.text ?? '<top-level>'
      if (!ALLOWED_DIRECT_ASK.has(ownerName)) {
        fail(`workflow-tools.js: ${ownerName} calls commands.ask() directly; route panel commands through askPanel() so closed-panel and structured unknown-state handling cannot be bypassed`)
      } else if (nextOwner !== null) {
        const fnText = wfSrc.slice(nextOwner.pos, nextOwner.end)
        if (!fnText.includes('commands.connected(')) {
          fail(`workflow-tools.js: ${ownerName} calls commands.ask() without checking commands.connected()`)
        }
        if (!/answer\.state\s*===\s*'unknown'/u.test(fnText)) {
          fail(`workflow-tools.js: ${ownerName} calls commands.ask() without handling answer.state === 'unknown'`)
        }
      }
    }
    ts.forEachChild(node, child => visitAsk(child, nextOwner))
  }
  visitAsk(wfSf, null)
  assert.ok(directAskCalls > 0, 'invariants: expected commands.ask calls in workflow-tools.js')
}

if (failures.length > 0) {
  for (const message of failures) console.error(`invariants: ${message}`)
  process.exit(1)
}
console.log('invariants test passed')
