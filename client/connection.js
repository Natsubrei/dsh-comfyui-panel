// Bind the page to the server that opened its desk, including other browser tabs.
let serverId = ''
export let panelUrl = '/comfyui/'
export async function panelFetch(url, options = {}) {
  const response = await fetch(url, serverId ? {
    ...options, headers: { ...options.headers, 'x-comfyui-server': serverId },
  } : options)
  const id = response.headers?.get?.('x-comfyui-server')
  if (response.headers?.get?.('x-comfyui-stale') || (serverId && id && id !== serverId)) {
    window.location.reload()
    throw new Error('ComfyUI server changed')
  }
  if (id && !serverId) {
    serverId = id
    panelUrl = `${response.headers.get('x-comfyui-prefix')}/`
  }
  return response
}

export function createAddressForm({ h, useState, libraryButton }) {
  return function AddressForm({ connection, blocked, t }) {
    const [address, setAddress] = useState(connection.address)
    const [trusted, setTrusted] = useState(false)
    const [pending, setPending] = useState('')
    const [result, setResult] = useState(null)
    const value = address.trim()
    const remote = URL.canParse(value) && !['localhost', '127.0.0.1', '[::1]'].includes(new URL(value).hostname)
    const disabled = !!pending || !value || (remote && !trusted)
    function change(next) {
      setAddress(next)
      setResult(null)
      setTrusted(false)
    }
    async function submit(action) {
      if (action === 'connect' && !window.confirm(t('addressConfirm'))) return
      setPending(action)
      setResult(null)
      try {
        const response = await panelFetch('/api/comfyui/service', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, address: value, expectedId: connection.id, trusted }),
          signal: AbortSignal.timeout(action === 'connect' ? 30000 : 8000),
        })
        const data = await response.json()
        if (data.ok && action === 'connect' && data.id !== connection.id) return window.location.reload()
        setResult(data)
      } catch {
        setResult({ error: action === 'connect' ? 'unknown' : 'unreachable' })
      } finally {
        setPending('')
      }
    }
    const errorKey = {
      invalid_address: 'addressInvalid', invalid_response: 'addressInvalidResponse', unreachable: 'addressOffline',
      stale: 'addressStale', busy: 'addressStale', read_only: 'addressLocked', trust_required: 'addressTrust', unknown: 'addressUnknown',
    }[result?.error] ?? 'addressFailed'
    return h('div', { className: 'dsh-comfyui-server-card' },
      h('label', { className: 'dsh-comfyui-field' }, h('strong', null, t('addressTitle')),
        h('input', { className: 'dsh-comfyui-input', type: 'url', name: 'upstream', value: address,
          autoComplete: 'off', spellCheck: false, disabled: !!pending, onChange: event => change(event.target.value) })),
      remote && h('label', { className: 'dsh-comfyui-check' },
        h('input', { type: 'checkbox', checked: trusted, disabled: !!pending, onChange: event => setTrusted(event.target.checked) }), t('addressTrust')),
      !connection.editable && h('div', { className: 'dsh-comfyui-sheet-hint' }, t('addressLocked')),
      h('div', { className: 'dsh-comfyui-library-row' },
        libraryButton(t('addressTest'), () => submit('probe'), disabled, false, pending === 'probe'),
        libraryButton(t('addressDefault'), () => change('http://127.0.0.1:8188'), !!pending, false, false),
        libraryButton(t('addressSave'), () => submit('connect'), disabled || blocked || !connection.editable || value === connection.address, true, pending === 'connect')),
      result && (result.ok ? h('div', { role: 'status', className: 'dsh-comfyui-sheet-hint' },
        `ComfyUI ${result.backend} · ${t('addressFrontend')} ${result.frontend ?? '—'} · ${result.device ?? '—'} · ${result.latencyMs} ms`)
        : h('div', { role: 'alert', className: 'dsh-comfyui-sheet-message' }, t(errorKey))))
  }
}
