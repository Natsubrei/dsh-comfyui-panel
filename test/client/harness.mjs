/**
 * Shared harness for the browser-half tests under test/client/.
 *
 * client.js cannot be imported as an ordinary module (it registers itself on
 * `window.__ModuleLoader__`), so this loads it behind a stub loader once and
 * exposes the module, its dictionaries and the text lookup to every feature
 * file, in the order test/client-ops.mjs imports them.
 */
import assert from 'node:assert/strict'

// The panel registers itself on a global the browser runtime installs; the
// node-side double only has to carry the one method `client.js` calls.
let registered = /** @type {any} */ (undefined)
globalThis.window = /** @type {any} */ ({ __ModuleLoader__: { load: module => { registered = module } } })
await import('../../client.js')
if (registered === undefined) throw new Error('client.js did not register a module')
assert.equal(registered.id, 'dsh-comfyui-panel')

const fakeReact = {
  // A tree instead of `null`: the stage overlay is asserted by rendering it,
  // since "shows a Start button" is the thing a spinner bug hides.
  createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
  useCallback: fn => fn,
  useEffect: () => {},
  useRef: value => ({ current: value }),
  useState: value => [value, () => {}],
}
const mod = registered.factory(dependency => {
  if (dependency === 'react') return fakeReact
  throw new Error(`unexpected dependency "${dependency}"`)
})
const { en, zh } = mod.__ops

/** Looks up a dictionary key and falls back to the key itself. */
const text = key => en[key] ?? key

export { mod, registered, en, zh, text }
