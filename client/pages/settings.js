import { diagnosticText } from '../diagnostics.js'
import { createAddressForm, panelFetch as fetch } from '../connection.js'
import { barPlan, cpuModeFix, overlayPlan, probeMissed, serviceForm, servicePollMs } from '../service-model.js'
import { graphCounts } from './controls.js'

const SERVICE_URL = '/api/comfyui/service'

/** Keep settings drafts and polling alive across page changes. */
export function createServiceSettings({ React, icon, controls, copyText }) {
  const { createElement: h, useCallback, useEffect, useRef, useState } = React
  const { pageHeading, libraryButton } = controls
  const AddressForm = createAddressForm({ h, useState, libraryButton })

  return function useServiceSettings({ page, status, stats, lastSyncAt, syncLabel, bootSeconds, lastError, t }) {
    const tRef = useRef(t)
    tRef.current = t
    const servicePoll = useRef(null)
    const [service, setService] = useState(null)
    const [serviceEdits, setServiceEdits] = useState({})
    const { values: form, dirty: settingsDirty, editable, needsSave } = serviceForm(service, serviceEdits)
    const [serviceReadError, setServiceReadError] = useState(false)
    const [copyResult, setCopyResult] = useState('')
    useEffect(() => {
      if (copyResult !== 'copied') return
      const timer = setTimeout(() => setCopyResult(''), 2000)
      return () => clearTimeout(timer)
    }, [copyResult])
    const [refreshing, setRefreshing] = useState(false)
    const [checkedPath, setCheckedPath] = useState(null)
    const [serviceBusy, setServiceBusy] = useState(false)
    /**
     * Feedback from the latest settings request, either an error, or the save that
     * landed. Null until one of them happens.
     */
    const [serviceNote, setServiceNote] = useState(
      /** @type {{ tone: 'ok' | 'error' | 'refresh', text: string, launch?: boolean } | null} */ (null),
    )
    // A save is answered once. Left in place it would still say "Saved" after
    // the next change, so it retires on its own; an error stays.
    useEffect(() => {
      if (!serviceNote || serviceNote.tone === 'error') return undefined
      const timer = setTimeout(() => setServiceNote(null), 2500)
      return () => clearTimeout(timer)
    }, [serviceNote])
    // Read by the panel's boot clock. The overlay recomputes the same two facts
    // through `overlayPlan` so the rule itself stays testable.
    const serverStarting = service !== null
      && (service.state === 'starting' || service.state === 'restarting')
    const serverStopped = service !== null && service.health === false && !serverStarting && !probeMissed(service)
    const dir = form.cwd.trim()
    const stage = overlayPlan({ status, service, bootSeconds, dir, t })
    // A number, not the snapshot: the interval must not be rebuilt by every
    // response, or each fetch would schedule the next one immediately.
    const servicePeriod = servicePollMs(service)

    const loadService = useCallback(async (manual = false) => {
      if (manual) {
        servicePoll.current?.abort()
        servicePoll.current = null
        setRefreshing(true)
      }
      if (servicePoll.current) return
      const request = new AbortController()
      servicePoll.current = request
      try {
        // A stalled Host request must release the poll slot for the next check.
        const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10_000)])
        const response = await fetch(SERVICE_URL, { signal, cache: 'no-store' })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const data = await response.json()
        signal.throwIfAborted()
        if (data?.ok !== true) throw new Error('Missing service status')
        setService(data)
        setServiceReadError(false)
        if (manual) setServiceNote({ tone: 'refresh', text: tRef.current('serverRefreshed') })
      } catch {
        if (!request.signal.aborted) {
          lastError.current = 'service-read'
          setServiceReadError(true)
        }
      } finally {
        if (servicePoll.current === request) servicePoll.current = null
        if (manual) setRefreshing(false)
      }
    }, [])

    const serviceAction = async action => {
      if (serviceBusy) return
      if (action === 'stop' && !window.confirm(t('serverConfirmStop'))) return
      if (action === 'restart' && !window.confirm(t('serverConfirmRestart'))) return
      servicePoll.current?.abort()
      setServiceBusy(true)
      setServiceNote(null)
      setCheckedPath(null)
      // Allow time for process shutdown and probes. Only status reads retry.
      const signal = AbortSignal.timeout(30_000)
      try {
        const body = { action }
        if (action === 'check' || action === 'save' || (action === 'start' && needsSave)) body.settings = form
        const response = await fetch(SERVICE_URL, {
          method: 'POST',
          signal,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })
        const data = await response.json().catch(() => ({}))
        signal.throwIfAborted()
        if (!response.ok || data?.ok !== true) throw new Error(data?.error ?? `HTTP ${response.status}`)
        if (action === 'check') {
          setCheckedPath({ cwd: form.cwd, command: data.command })
          return
        }
        setService(data)
        setServiceReadError(false)
        if (body.settings) setServiceEdits({})
        if (action === 'save' && data.durable !== false && !data.restartRequired) setServiceNote({ tone: 'ok', text: t('serverSaved') })
      } catch (error) {
        lastError.current = 'service-action'
        setServiceNote({
          tone: 'error',
          launch: action === 'start' || action === 'restart',
          text: signal.aborted ? t('serverTimedOut') : `${t(action === 'check' ? 'serverCheckFailed' : 'serverFailed')}: ${error instanceof Error ? error.message : String(error)}`,
        })
      } finally {
        setServiceBusy(false)
      }
    }

    useEffect(() => {
      if (serviceBusy) return
      void loadService()
      const timer = setInterval(() => {
        if (document.visibilityState === 'visible') void loadService()
      }, servicePeriod)
      return () => {
        servicePoll.current?.abort()
        servicePoll.current = null
        clearInterval(timer)
      }
    }, [loadService, servicePeriod, serviceBusy])

    const plan = barPlan({ status, service, busy: serviceBusy || serviceReadError, dir, t })
    const failure = serviceNote?.tone === 'error' ? serviceNote.text : stage.failed ? stage.hint : ''
    // The canvas shortcut must never implicitly save a settings draft.
    if (stage.stage === 'stopped') {
      if (needsSave || serviceNote?.launch || serviceReadError) stage.canStart = false
      if (serviceReadError || serviceNote?.launch) stage.hint = serviceReadError ? t('serverReadError') : failure
      else if (needsSave && !stage.needDir) stage.hint = t('serverPick')
    }
    const startAction = plan.actions.find(action => action.action === 'start')
    const libraryStart = stage.stage === 'stopped' && stage.canStart && startAction !== undefined
      ? { disabled: startAction.disabled, title: startAction.title, onClick: () => { void serviceAction('start') } }
      : null
    const serverReady = service?.health === true
    const mode = service?.remote ? 'serverRemote' : service?.configured ? 'serverProfile'
      : service?.attached ? 'serverAttached' : plan.healthy && !plan.owned ? 'barExternal' : null
    const cpuAdvice = cpuModeFix(service, t, 'serverCpuModeFixHere')
    const launchEdited = settingsDirty && Object.keys(serviceEdits).some(key => key !== 'autoStart')
    const nextStart = plan.healthy && launchEdited ? (plan.owned ? 'serverNext' : 'serverNextExternal')
      : service?.restartRequired && service.durable !== false ? 'serverPending' : null
    const editService = (key, value) => {
      setServiceNote(null)
      setCheckedPath(null)
      setServiceEdits(current => {
        const next = { ...current, [key]: value }
        if (value === serviceForm(service, {}).values[key]) delete next[key]
        return next
      })
    }
    const pathField = (key, label, placeholder) => h('label', { className: 'dsh-comfyui-field' },
      h('span', null, t(label)),
      h('input', { className: 'dsh-comfyui-input', name: key, value: form[key], placeholder: t(placeholder),
        required: key === 'cwd', 'aria-invalid': key === 'cwd' && settingsDirty && !dir ? true : undefined,
        'aria-describedby': key === 'cwd' && settingsDirty && !dir ? 'dsh-comfyui-dir-error' : undefined,
        spellCheck: false, disabled: serviceBusy, onChange: event => editService(key, event.target.value) }))
    const checkField = (key, label) => h('label', { className: 'dsh-comfyui-check' },
      h('input', { type: 'checkbox', name: key, checked: form[key], disabled: serviceBusy,
        onChange: event => editService(key, event.target.checked) }), t(label))
    const hint = text => h('div', { className: 'dsh-comfyui-sheet-hint' }, text)
    const settingsPage = page === 'server' && h('section', {
      className: 'dsh-comfyui-page dsh-comfyui-settings-sheet', 'aria-label': t('settings'),
    },
      pageHeading(t('serverTitle'), t('serverIntro'), settingsDirty && h('span', { role: 'status', className: 'dsh-comfyui-unsaved' }, t('serverDirty'))),
      h('div', { className: 'dsh-comfyui-server-card' },
        h('div', { className: 'dsh-comfyui-library-row' },
          h('strong', null, t('serverControls')),
          service && mode !== null && h('span', { className: 'dsh-comfyui-server-mode' }, t(mode)),
        ),
        h('div', { className: 'dsh-comfyui-library-row' },
          h('div', { style: { marginInlineEnd: 'auto', minWidth: 0 } },
            service && h('code', { className: 'dsh-comfyui-server-origin' }, service.connection?.address ?? service.origin),
            hint(serviceReadError ? t('serverReadError') : service ? plan.chipTitle : t('serverReading'))),
          h('div', { className: 'dsh-comfyui-library-row dsh-comfyui-service-actions' },
            libraryButton(t(refreshing ? 'serverReading' : 'serverRefresh'), () => { void loadService(true) }, serviceBusy || refreshing),
            !service?.remote && plan.actions.map(action => h('button', {
              key: action.action, className: 'dsh-comfyui-button', 'data-action': action.action, type: 'button',
              disabled: action.disabled, title: action.title, onClick: () => { void serviceAction(action.action) },
            }, icon(action.action, 15), action.action === 'start' && needsSave && !plan.healthy && !serverStarting ? t('serverSaveStart') : action.label)),
            !service?.remote && plan.owned && service.state === 'running' && h('button', {
              type: 'button', className: 'dsh-comfyui-button', 'data-action': 'restart',
              disabled: serviceBusy || settingsDirty || serviceReadError, title: settingsDirty ? t('serverDirty') : t('serverRestart'),
              onClick: () => { void serviceAction('restart') },
            }, t(service.restartRequired ? 'serverApply' : 'serverRestart'))),
        ),
        service?.remote ? hint(t('serverRemoteHint')) : plan.healthy && !plan.owned ? hint(t('serverExternalHint')) : null,
        serverStopped && !stage.failed && (service.remote || stage.needDir) && !service.connection && hint(t('serverAddressHint')),
        service?.configured && !service.remote && hint(t('serverProfileHint')),
        failure && h('div', { className: 'dsh-comfyui-sheet-message', role: 'alert' }, failure,
          stage.log && h('div', null, h('code', null, stage.log))),
        serviceNote?.tone === 'refresh' && h('span', { className: 'dsh-comfyui-sheet-saved', role: 'status' }, serviceNote.text),
        service?.durable === false && h('div', { className: 'dsh-comfyui-sheet-message', role: 'status' }, t('serverMemory')),
        h('div', { className: 'dsh-comfyui-library-row' },
          libraryButton(t('copyDiagnostics'), async () => {
            const report = diagnosticText(service, status, stats, lastError.current)
            setCopyResult(await copyText(report) ? 'copied' : report)
          }, false),
          copyResult === 'copied' && h('span', { role: 'status' }, t('copied'))),
        copyResult && copyResult !== 'copied' && h('div', { role: 'alert' },
          hint(t('diagnosticsManual')),
          h('textarea', { readOnly: true, rows: 6, style: { width: '100%', boxSizing: 'border-box' },
            'aria-label': t('diagnostics'), value: copyResult, onFocus: event => event.target.select() })),
        (service?.pid || service?.logPath || lastSyncAt > 0) && h('details', { className: 'dsh-comfyui-diagnostic' },
          h('summary', null, t('diagnostics')),
          service?.pid ? h('div', null, 'PID ', h('code', null, service.pid)) : null,
          service?.logPath && !stage.log && h('div', null, t('serverLogPath'), ' · ', h('code', null, service.logPath)),
          lastSyncAt > 0 && h('div', null, t('canvas'), ' · ', graphCounts(t, stats), ` · rev ${stats.revision} · `, syncLabel)),
      ),
      service?.connection && h(AddressForm, { key: service.connection.id, connection: service.connection,
        blocked: serviceBusy || settingsDirty || serviceReadError, t }),
      editable && h('div', { className: 'dsh-comfyui-server-card' },
        h('strong', null, t('directories')),
        h('div', { className: 'dsh-comfyui-library-row dsh-comfyui-path-row' },
          pathField('cwd', 'serverDir', 'serverDirHint'),
          libraryButton(t('serverCheck'), () => { void serviceAction('check') }, serviceBusy || !dir, false, !!serviceBusy),
        ),
        hint(t('serverDirHelp')),
        !dir && settingsDirty && h('div', { role: 'alert', id: 'dsh-comfyui-dir-error', className: 'dsh-comfyui-sheet-message' }, t('serverRequired')),
        checkedPath?.cwd === form.cwd && h('div', { className: 'dsh-comfyui-sheet-saved', role: 'status' },
          t('serverChecked'), ' · ', h('code', null, checkedPath.command)),
        cpuAdvice && hint(cpuAdvice),
        h('details', { key: cpuAdvice, open: cpuAdvice ? true : undefined },
          h('summary', null, t('serverAdvanced')),
          h('strong', { style: { display: 'block' } }, t('storagePaths')),
          hint(t('serverPathHelp')),
          pathField('inputDir', 'serverInputDir', 'serverInputDirHint'),
          pathField('outputDir', 'serverOutputDir', 'serverOutputDirHint'),
          h('strong', { style: { display: 'block' } }, t('processor')),
          checkField('cpuMode', 'serverCpuMode'), hint(t('serverCpuModeHint')),
        ),
        nextStart && h('div', { className: 'dsh-comfyui-callout', role: 'status', 'data-saved': nextStart === 'serverPending' }, t(nextStart)),
        h('div', { className: 'dsh-comfyui-sheet-foot' },
          checkField('autoStart', 'serverAutoStart'),
          serviceNote?.tone === 'ok' && h('span', { className: 'dsh-comfyui-sheet-saved', role: 'status' }, serviceNote.text),
          h('div', { className: 'dsh-comfyui-library-row' },
            settingsDirty && libraryButton(t('serverUndo'), () => {
              setServiceEdits({}); setServiceNote(null); setCheckedPath(null)
            }, serviceBusy),
            h('button', {
              className: 'dsh-comfyui-button', 'data-variant': 'primary', type: 'button',
              disabled: serviceBusy || !dir || (!needsSave && service.durable !== false),
              onClick: () => { void serviceAction('save') },
            }, t('serverSave'))),
        ),
      ),
    )

    return { settingsPage, service, serviceAction, settingsDirty, serverStarting, serverStopped, stage, plan, libraryStart, serverReady, serviceNote }
  }
}
