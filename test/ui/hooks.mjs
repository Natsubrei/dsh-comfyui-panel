/**
 * Minimal React hooks runner for testing a component function in Node without
 * a DOM or react-test-renderer. Each component instance owns its state/ref/effect
 * cells, looked up by its position in the tree (and `props.key` when present),
 * so nested function components get their own hook state and never shift a
 * parent's indices.
 *
 * Call `runner.render(Component, props)` to mount or re-render, `await
 * runner.flush()` to let promises and queued re-renders settle, and
 * `runner.unmount()` at the end so effect cleanups (AbortControllers, timers)
 * run and Node can exit.
 */
export function createHookRunner() {
  /** @type {Map<string, { key?: string, cells: any[], cursor: number, dirty: boolean }>} */
  const instances = new Map()
  const stack = []
  /** Component-instance counts per parent render, reset on every root render. */
  let ordinals = new Map()
  let visited = new Set()

  const currentInstance = () => {
    const entry = stack[stack.length - 1]
    if (entry === undefined) throw new Error('hook called outside render')
    return entry
  }

  const sameDeps = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length
    && a.every((value, index) => Object.is(value, b[index]))

  const useState = initial => {
    const instance = currentInstance()
    const index = instance.cursor++
    if (instance.cells.length <= index) {
      instance.cells.push({ value: typeof initial === 'function' ? initial() : initial })
    }
    const cell = instance.cells[index]
    const setState = next => {
      const value = typeof next === 'function' ? next(cell.value) : next
      if (Object.is(value, cell.value)) return
      cell.value = value
      instance.dirty = true
    }
    return [cell.value, setState]
  }

  const useRef = initial => {
    const instance = currentInstance()
    const index = instance.cursor++
    if (instance.cells.length <= index) instance.cells.push({ current: initial })
    return instance.cells[index]
  }

  const useMemo = (factory, deps) => {
    const instance = currentInstance()
    const index = instance.cursor++
    const cell = instance.cells[index]
    if (cell === undefined || !sameDeps(cell.deps, deps)) {
      const next = { value: factory(), deps }
      instance.cells[index] = next
      return next.value
    }
    return cell.value
  }

  const runEffect = (factory, deps) => {
    const instance = currentInstance()
    const index = instance.cursor++
    const cell = instance.cells[index]
    if (cell !== undefined && sameDeps(cell.deps, deps)) return
    instance.cells[index] = { deps, factory, cleanup: cell?.cleanup ?? null, pending: true }
  }

  function renderInstance(key, Component, props) {
    let instance = instances.get(key)
    if (instance === undefined) {
      instance = { key, cells: [], cursor: 0, dirty: false }
      instances.set(key, instance)
    }
    visited.add(key)
    instance.cursor = 0
    instance.dirty = false
    stack.push(instance)
    const prevOrdinals = ordinals
    ordinals = new Map()
    try {
      return Component(props)
    } finally {
      ordinals = prevOrdinals
      stack.pop()
    }
  }

  function createElement(type, props, ...children) {
    const nextProps = { ...(props ?? {}) }
    if (children.length === 1) nextProps.children = children[0]
    else if (children.length > 1) nextProps.children = children
    if (typeof type === 'function') {
      const parentKey = stack[stack.length - 1]?.key ?? 'root'
      const name = type.name || 'Anonymous'
      const ordinalKey = `${parentKey}/${name}`
      const ordinal = ordinals.get(ordinalKey) ?? 0
      ordinals.set(ordinalKey, ordinal + 1)
      const identity = nextProps.key !== undefined ? `k:${String(nextProps.key)}` : `i:${ordinal}`
      return renderInstance(`${ordinalKey}:${identity}`, type, nextProps)
    }
    return { type, props: nextProps, children }
  }

  function runEffects() {
    const allEffects = []
    for (const instance of instances.values()) {
      for (const cell of instance.cells) {
        if (cell && cell.pending === true) {
          cell.pending = false
          allEffects.push(cell)
        }
      }
    }
    for (const cell of allEffects) {
      if (typeof cell.cleanup === 'function') {
        cell.cleanup()
        cell.cleanup = null
      }
      const cleanup = cell.factory()
      cell.cleanup = typeof cleanup === 'function' ? cleanup : null
    }
  }

  function cleanupRemoved() {
    for (const [key, instance] of [...instances]) {
      if (visited.has(key)) continue
      cleanupInstance(instance)
      instances.delete(key)
    }
  }

  function cleanupInstance(instance) {
    for (const cell of instance.cells) {
      if (cell && typeof cell.cleanup === 'function') {
        try { cell.cleanup() } catch { /* best-effort teardown */ }
        cell.cleanup = null
      }
    }
  }

  let lastRoot = null
  function renderPass() {
    // The root component's own hook cells live under a fixed key regardless of props.
    const rootInstance = instances.get('$root') ?? { key: '$root', cells: [], cursor: 0, dirty: false }
    instances.set('$root', rootInstance)
    rootInstance.cursor = 0
    rootInstance.dirty = false
    visited = new Set(['$root'])
    stack.push(rootInstance)
    const prevOrdinals = ordinals
    ordinals = new Map()
    let tree
    try {
      tree = lastRoot.Component(lastRoot.props)
    } finally {
      ordinals = prevOrdinals
      stack.pop()
    }
    cleanupRemoved()
    runEffects()
    return tree
  }

  const React = {
    createElement,
    useState,
    useRef,
    useMemo,
    useCallback: (fn, deps) => useMemo(() => fn, deps),
    useEffect: (fn, deps) => runEffect(fn, deps),
    useLayoutEffect: (fn, deps) => runEffect(fn, deps),
    Fragment: 'fragment',
  }

  return {
    React,
    render(Component, props = {}) {
      lastRoot = { Component, props }
      let tree = renderPass()
      for (let round = 0; round < 20 && [...instances.values()].some(instance => instance.dirty); round += 1) {
        tree = renderPass()
      }
      return tree
    },
    async flush() {
      for (let turn = 0; turn < 30; turn += 1) {
        await new Promise(resolve => { setTimeout(resolve, 5) })
        const dirty = [...instances.values()].some(instance => instance.dirty)
        if (dirty) renderPass()
        // One extra microtask/timer cycle with nothing dirty settles chained promises.
        if (!dirty && turn >= 2) return
      }
    },
    unmount() {
      for (const instance of instances.values()) cleanupInstance(instance)
      instances.clear()
      lastRoot = null
    },
  }
}

/**
 * Walk a rendered element tree (including nested child arrays) and return every
 * non-null element node in depth-first order.
 * @param {any} root - tree from a hook runner render.
 * @returns {any[]} element nodes.
 */
export function elementNodes(root) {
  const out = []
  const walk = node => {
    if (node === null || node === undefined || typeof node !== 'object') return
    if (Array.isArray(node)) { node.forEach(walk); return }
    out.push(node)
    const children = node.children ?? node.props?.children ?? []
    for (const child of Array.isArray(children) ? children : [children]) walk(child)
  }
  walk(root)
  return out
}

/**
 * Concatenate the text children under one element node.
 * @param {any} root - element node.
 * @returns {string} visible text.
 */
export function nodeText(root) {
  if (root === null || root === undefined || typeof root === 'boolean') return ''
  if (typeof root !== 'object') return String(root)
  if (Array.isArray(root)) return root.map(nodeText).join('')
  const children = root.children ?? root.props?.children ?? []
  return (Array.isArray(children) ? children : [children]).map(nodeText).join('')
}
