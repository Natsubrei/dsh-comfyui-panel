/**
 * Service snapshots and the plan matrix shared by the bar and stage-overlay
 * tests.
 */
import { mod, text } from './harness.mjs'

const { barPlan } = mod.__ops

export const plan = (service, extra = {}) => barPlan({
  status: 'ready',
  service,
  busy: false,
  dir: '/opt/ComfyUI',
  t: text,
  ...extra,
})
export const running = { health: true, owned: true, state: 'running', pid: 2808 }
export const stopped = { health: false, owned: false, state: 'stopped', pid: null }
export const starting = { health: false, owned: true, state: 'starting', pid: 2808 }
export const external = { health: true, owned: false, state: 'running', pid: null }
export const failed = { health: false, owned: false, state: 'failed', pid: null }
export const matrix = result => result.actions.map(action => [action.action, action.disabled])
export const off = [['start', true], ['stop', true]]
