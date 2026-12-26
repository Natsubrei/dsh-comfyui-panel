// The clipboard can end up in a public issue. Never spread service or graph data.
export function diagnosticText(service, status, stats, lastError) {
  const info = service?.diagnostics
  const version = value => typeof value === 'string' && /^v?\d{1,6}\.\d{1,6}\.\d{1,6}(?:-(?:alpha|beta|rc)\.\d{1,6})?$/u.test(value) ? value : null
  const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null
  const management = !service ? null : service.remote ? 'connection-only' : service.configured ? 'profile'
    : service.attached ? 'adopted' : service.health && !service.pid ? 'external' : 'panel'
  return JSON.stringify({
    plugin: version(info?.plugin), dsh: version(info?.dsh),
    platform: ['linux', 'win32', 'darwin', 'freebsd', 'android'].includes(info?.platform) ? info.platform : null,
    comfyui: version(info?.backend), frontend: version(service?.frontend?.installed),
    online: typeof service?.health === 'boolean' ? service.health : null,
    management,
    storage: ['storage', 'memory'].includes(info?.storage) ? info.storage : null,
    sync: ['loading', 'syncing', 'ready', 'error'].includes(status) ? status : null,
    nodes: count(stats?.nodes), links: count(stats?.links), revision: count(stats?.revision),
    lastError: ['service-read', 'service-action', 'sync'].includes(lastError) ? lastError : null,
  }, null, 2)
}
