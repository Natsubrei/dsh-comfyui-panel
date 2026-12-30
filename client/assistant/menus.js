import { isComposingKey } from '../pages/controls.js'
import { modelEffortChoices, resolveProjectedModel } from './model.js'

/** @typedef {{kind: 'command' | 'skill', name: string, label: string, detail: string, glyph: string | null, action: 'claim' | 'run', more: boolean}} CommandRow */

/** Session-scoped model, permission and command pickers. */
export function createDockMenus({ React, icon, deskRemote, commandOutcome, commandGlyph, remoteCall }) {
  const { createElement: h, useCallback, useEffect, useRef, useState } = React
  return function useDockMenus({ sessionId, epoch, t, inputRef, setDraft, setSlashDismissed, setSlashIndex, setNote, slashOpen }) {
    /** Which menu is open: null, "model", or "preset". */
    const [menu, setMenu] = useState(null)
    /** ModelSelect's three panes: root rows, model list, or effort list. */
    const [modelPane, setModelPane] = useState('root')
    const [modelQuery, setModelQuery] = useState('')
    const [modelHighlight, setModelHighlight] = useState(0)
    const modelMenuRef = useRef(/** @type {HTMLDivElement | null} */ (null))
    const searchInputRef = useRef(/** @type {HTMLInputElement | null} */ (null))
    const modelCellRef = useRef(/** @type {HTMLButtonElement | null} */ (null))
    const effortCellRef = useRef(/** @type {HTMLButtonElement | null} */ (null))
    /** Full access waits for the same confirmation the native picker shows. */
    const [confirmPreset, setConfirmPreset] = useState(null)
    /** The model catalog and permission presets the menu offers. */
    const [options, setOptions] = useState(null)
    const [menuBusy, setMenuBusy] = useState(false)
    const [menuError, setMenuError] = useState("")
    const held = useRef({ model: null, preset: null })
    const generation = epoch.current
    function closeMenu() {
      setMenu(null)
      setConfirmPreset(null)
    }
    function resetMenu() {
      held.current = { model: null, preset: null }
      setOptions(null)
      setMenuBusy(false)
      setMenuError('')
      setModelPane('root')
      setModelQuery('')
      setModelHighlight(0)
      closeMenu()
    }

    const loadOptions = useCallback(async () => {
      const requestedEpoch = epoch.current
      const session = deskRemote('session')
      const models = deskRemote('models')
      const presets = deskRemote('permissionPresets')
      const commands = deskRemote('commands')
      const skills = deskRemote('skills')
      // Older DSH clients expose the catalog on the session namespace.
      const catalog = await remoteCall(() => models === null ? session?.modelCatalog() : models.catalog())
      const presetCatalog = presets === null ? null : await remoteCall(() => presets.catalog())
      const listed = sessionId === null || commands === null ? null : await remoteCall(() => commands.list(sessionId))
      // DSH's own skill menu reads the same session-scoped catalog; a Host
      // without the namespace reads as no skills instead of no menu.
      const listedSkills = sessionId === null || skills === null ? null : await remoteCall(() => skills.list({ sessionId }))
      // The catalog has no "current". The session projection does: `permissions`
      // is `{ currentValue }`, and `modelSelection` is the provider and model.
      const projected = session === null || sessionId === null
        ? null
        : await remoteCall(() => session.projections({ sessionId }))
      if (requestedEpoch !== epoch.current) return
      const values = projected?.ok === true && projected.value?.kind === 'sequenced'
        ? projected.value.values
        : null
      const projectedModel = resolveProjectedModel(values?.modelSelection)
      let model = projectedModel !== null
        ? projectedModel
        : (catalog?.ok === true ? catalog.value?.default ?? null : null)
      const heldModel = held.current.model
      if (heldModel !== null) {
        const same = model?.provider === heldModel.provider && model?.model === heldModel.model
          && (model?.reasoningEffort ?? undefined) === (heldModel.reasoningEffort ?? undefined)
        if (same) held.current.model = null
        else model = heldModel
      }
      let preset = typeof values?.permissions?.currentValue === 'string' ? values.permissions.currentValue : null
      if (held.current.preset !== null) {
        if (preset === held.current.preset) held.current.preset = null
        else preset = held.current.preset
      }
      setOptions({
        models: catalog?.ok === true && Array.isArray(catalog.value?.groups) ? catalog.value.groups : [],
        model,
        modelFailed: catalog === null || catalog.ok !== true,
        presets: presetCatalog?.ok === true && Array.isArray(presetCatalog.value?.options) ? presetCatalog.value.options : [],
        preset,
        presetFailed: presetCatalog === null || presetCatalog.ok !== true,
        commands: listed?.ok === true && Array.isArray(listed.value) ? listed.value : [],
        skills: listedSkills?.ok === true && Array.isArray(listedSkills.value?.skills) ? listedSkills.value.skills : [],
      })
    }, [sessionId])
    /**
     * Put a command that takes an argument into the composer, the way the
     * native menu does: the reader finishes the line and sends it.
     * @param {string} name - the command name without its slash.
     * @returns {void}
     */
    const claimCommand = name => {
      setDraft('/' + name + ' ')
      setSlashDismissed(true)
      setMenuError('')
      // The argument is the next thing typed, so the field takes the keyboard.
      setTimeout(() => inputRef.current?.focus(), 0)
    }

    /**
     * Take one row of the `/` menu: finish the line, or run what needs no
     * argument.
     * @param {CommandRow} row - the row that was chosen.
     * @returns {void}
     */
    const pickCommand = row => {
      setSlashDismissed(true)
      setSlashIndex(0)
      setMenuError('')
      if (row.action === 'claim') {
        claimCommand(row.name)
        return
      }
      runCommand('/' + row.name)
    }
    /**
     * Render one choice's result.
     * @param {any} result - the remote's `{ ok, value }`.
     * @param {'menu' | 'note' | 'stay'} where - a picker keeps its list open and reports
     *   inside it; a command that ran has closed its menu, so its answer and
     *   its refusal belong on the column's own line.
     * @returns {void}
     */
    const finishOption = (result, where = 'menu') => {
      if (result === null || result.ok !== true) {
        const message = result?.error?.message
        const text = typeof message === 'string' && message.length > 0 ? message : t('optionFailed')
        if (where === 'note') setNote({ tone: 'error', text })
        else setMenuError(text)
        return
      }
      // The menu closes on success, so the command's answer has to live
      // outside it or the reader sees a menu vanish and nothing else.
      const outcome = commandOutcome(result)
      if (outcome !== null) setNote(outcome)
      if (where !== 'stay') setMenu(null)
      void loadOptions()
    }
    const chooseModel = (provider, model, reasoningEffort = undefined, keepMenuOpen = false) => {
      setMenuBusy(true)
      setMenuError("")
      const session = deskRemote('session')
      if (session === null || sessionId === null) {
        setMenuBusy(false)
        finishOption(null)
        return
      }
      void remoteCall(() => session.selectModel({
        sessionId, provider, model,
        ...(typeof reasoningEffort === 'string' && reasoningEffort !== '' ? { reasoningEffort } : {}),
      }))
        .then(result => {
          if (generation !== epoch.current) return
          const selected = result?.ok === true ? (result.value?.selected ?? { provider, model }) : null
          if (selected !== null && typeof selected.provider === 'string') {
            held.current.model = selected
            setOptions(current => current === null ? current : { ...current, model: selected, modelFailed: false })
          }
          finishOption(result, keepMenuOpen ? 'stay' : 'menu')
          if (result?.ok === true && !keepMenuOpen) inputRef.current?.focus({ preventScroll: true })
        })
        .finally(() => { if (generation === epoch.current) setMenuBusy(false) })
    }
    const selectedModelEntry = () => {
      if (options?.model == null) return null
      for (const group of options.models) {
        if (group?.id !== options.model.provider || !Array.isArray(group.models)) continue
        const entry = group.models.find(item => item?.id === options.model.model)
        if (entry) return entry
      }
      return null
    }
    const effortChoices = () => {
      if (options?.model == null) return []
      return modelEffortChoices(selectedModelEntry(), String(options.model.provider), t)
    }
    const selectedModelName = () => {
      if (options?.model == null) return t('model')
      const entry = selectedModelEntry()
      return typeof entry?.name === 'string' && entry.name !== '' ? entry.name : String(options.model.model)
    }
    /**
     * DSH's ModelSelect trigger effort text: raw catalog effort `name`
     * (Off/Low/High/Max) or `Default` when the provider declares none.
     */
    const currentEffortText = () => {
      const entry = selectedModelEntry()
      if (entry === null) return undefined
      if (entry.reasoning === undefined) return options?.model?.reasoningEffort
      const effective = currentEffortId()
      if (effective === undefined) return t('effortDefault')
      const match = (entry.reasoning.efforts ?? []).find(level => level?.id === effective)
      return typeof match?.name === 'string' && match.name !== '' ? match.name : String(effective)
    }
    const currentEffortId = () => {
      const entry = selectedModelEntry()
      return options?.model?.reasoningEffort ?? entry?.reasoning?.defaultEffort
    }
    const chooseEffort = effortId => {
      if (options?.model == null) return
      // Same level DSH is already on closes without a round trip; a new level
      // selects with that effort and closes on ok, like ModelSelect.chooseEffort.
      if (currentEffortId() === effortId) {
        setMenu(null)
        inputRef.current?.focus({ preventScroll: true })
        return
      }
      chooseModel(options.model.provider, options.model.model, effortId, false)
    }
    const chooseModelEntry = (provider, model) => {
      if (options?.model != null && options.model.provider === provider && options.model.model === model) {
        setMenu(null)
        inputRef.current?.focus({ preventScroll: true })
        return
      }
      // ModelSelect passes no reasoningEffort when switching models: the new
      // model's default effort applies.
      chooseModel(provider, model, undefined, false)
    }
    const openModelMenu = () => {
      setOptions(null)
      void loadOptions()
      setModelPane('root')
      setModelQuery('')
      setModelHighlight(0)
      setMenu('model')
    }
    const closeModelMenu = focusInput => {
      setMenu(null)
      setModelPane('root')
      setModelQuery('')
      setModelHighlight(0)
      if (focusInput) inputRef.current?.focus({ preventScroll: true })
    }
    const drillModelPane = next => {
      setModelPane(next)
      setModelQuery('')
      setModelHighlight(0)
      requestAnimationFrame(() => {
        const container = modelMenuRef.current
        if (container === null) return
        if (next === 'model' && searchInputRef.current !== null) searchInputRef.current.focus()
        else {
          const checked = container.querySelector('button[role="menuitemradio"][aria-checked="true"]')
            ?? container.querySelector('button[role="menuitemradio"], button[role="menuitem"]')
          checked?.focus()
        }
      })
    }
    const backModelPane = () => {
      if (modelPane === 'root') {
        closeModelMenu(true)
        return
      }
      const previous = modelPane
      setModelPane('root')
      setModelQuery('')
      setModelHighlight(0)
      requestAnimationFrame(() => (previous === 'model' ? modelCellRef.current : effortCellRef.current)?.focus())
    }
    const choosePreset = value => {
      setMenuBusy(true)
      setMenuError("")
      const commands = deskRemote('commands')
      // The native picker submits `/permission <preset>`. There is no
      // `permissionPresets.set`. An unknown name comes back as `ok` with no value.
      if (commands === null || sessionId === null || !/^[A-Za-z0-9_-]+$/u.test(value)) {
        setMenuBusy(false)
        finishOption(null)
        return
      }
      void remoteCall(() => commands.execute(sessionId, '/permission ' + value, []))
        .then(result => {
          if (generation !== epoch.current) return
          const failed = result === null || result.ok !== true || result.value === undefined
          if (!failed) {
            held.current.preset = value
            setOptions(current => current === null ? current : { ...current, preset: value })
          }
          finishOption(failed ? { ok: false, error: { message: result?.error?.message || t('optionFailed') } } : result)
        })
        .finally(() => { if (generation === epoch.current) setMenuBusy(false) })
    }
    const runCommand = command => {
      setMenuBusy(true)
      setMenuError("")
      const commands = deskRemote('commands')
      if (commands === null || sessionId === null) {
        setMenuBusy(false)
        finishOption(null)
        return
      }
      void remoteCall(() => commands.execute(sessionId, command, []))
        .then(result => { if (generation === epoch.current) finishOption(result, 'note') })
        .finally(() => { if (generation === epoch.current) setMenuBusy(false) })
    }
    /**
     * The three modes the native permission picker shows, in its order.
     * Anything else the catalog returns (auto, custom) keeps the host's own name.
     */
    const PERMISSION_MODES = [
      ['read-only', 'preset.readOnly', 'preset.readOnlyDetail'],
      ['workspace-write', 'preset.workspaceWrite', 'preset.workspaceWriteDetail'],
      ['danger-full-access', 'preset.fullAccess', 'preset.fullAccessDetail'],
    ]
    const permissionCopy = option => {
      const known = PERMISSION_MODES.find(([value]) => value === option?.value)
      if (known !== undefined) return { label: t(known[1]), detail: t(known[2]) }
      const name = typeof option?.name === 'string' && option.name.length > 0 ? option.name : String(option?.value ?? '')
      const detail = typeof option?.description === 'string' ? option.description : ''
      return { label: name, detail }
    }
    const orderedPresets = presets => {
      const known = []
      const rest = []
      for (const option of presets) {
        const index = PERMISSION_MODES.findIndex(([value]) => value === option?.value)
        if (index >= 0) known[index] = option
        else rest.push(option)
      }
      return [...known.filter(option => option !== undefined), ...rest]
    }
    const presetLabel = () => {
      if (options === null || typeof options.preset !== 'string') return ''
      const found = options.presets.find(item => item?.value === options.preset)
      if (found === undefined) return permissionCopy({ value: options.preset, name: options.preset }).label
      return permissionCopy(found).label
    }
    const menuRow = (key, label, active, onClick) => h('button', {
      key,
      type: "button",
      className: "dsh-comfyui-dock-menu-item",
      "data-active": active,
      disabled: menuBusy,
      onClick,
    }, label)
    /**
     * One command row: its glyph, its name, and what it does.
     * @param {CommandRow} row - the row's face.
     * @returns {any} the button.
     */
    const menuCommand = (row, selected, onHover) => h('button', {
      key: row.kind + '-' + row.name,
      type: 'button',
      role: 'option',
      'aria-selected': selected === true,
      className: 'dsh-comfyui-dock-menu-item',
      'data-more': row.more === true,
      'data-selected': selected === true,
      disabled: menuBusy,
      // The keyboard belongs to the composer: a click must not take it, or the
      // next character would not land in the line being typed.
      onMouseDown: event => event.preventDefault(),
      onMouseEnter: typeof onHover === 'function' ? onHover : undefined,
      onClick: () => pickCommand(row),
    },
      row.glyph === null ? null : h('span', { className: 'dsh-comfyui-dock-menu-icon' }, commandGlyph(row.glyph)),
      h('span', { className: 'dsh-comfyui-dock-menu-choice' },
        h('span', { className: 'dsh-comfyui-dock-menu-label' }, row.label),
        row.detail.length > 0 ? h('span', { className: 'dsh-comfyui-dock-menu-detail', title: row.detail }, row.detail) : null))

    const modelCell = (key, ref, label, value, onClick) => h('button', {
      key,
      ref,
      type: 'button',
      role: 'menuitem',
      className: 'dsh-comfyui-dock-menu-cell',
      disabled: menuBusy,
      onClick,
    },
      h('span', { className: 'dsh-comfyui-dock-menu-cell-label' }, label),
      h('span', { className: 'dsh-comfyui-dock-menu-cell-value' }, value),
      h('span', { className: 'dsh-comfyui-dock-menu-cell-chevron', 'aria-hidden': true }, icon('right', 12)))
    const modelOption = (key, label, selected, onClick, extra = {}) => h('button', {
      key,
      type: 'button',
      role: 'menuitemradio',
      'aria-checked': selected ? 'true' : 'false',
      className: 'dsh-comfyui-dock-menu-option',
      'data-highlighted': extra.highlighted === true ? 'true' : undefined,
      title: typeof extra.title === 'string' ? extra.title : undefined,
      disabled: menuBusy,
      onFocus: typeof extra.onFocus === 'function' ? extra.onFocus : undefined,
      onClick,
    },
      h('span', { className: 'dsh-comfyui-dock-menu-option-name' }, label),
      h('span', { className: 'dsh-comfyui-dock-menu-option-check', 'aria-hidden': 'true' }, selected ? icon('check', 14) : null))

    const modelMenuProps = () => {
      if (menu !== 'model') return {}
      return {
        ref: modelMenuRef,
        role: 'menu',
        'aria-label': t('modelMenuAria'),
        onKeyDown: event => {
          if (event.defaultPrevented || isComposingKey(event.nativeEvent)) return
          const target = event.target
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            backModelPane()
            return
          }
          if (event.key === 'Tab' && event.shiftKey) {
            event.preventDefault()
            backModelPane()
            return
          }
          const inSearch = target === searchInputRef.current
          const container = modelMenuRef.current
          const radios = container === null ? [] : [...container.querySelectorAll('button[role="menuitem"]:not([disabled]), button[role="menuitemradio"]:not([disabled])')]
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            if (radios.length === 0) return
            event.preventDefault()
            if (inSearch) {
              const choices = modelFilteredChoices()
              if (choices.length === 0) return
              const next = (modelHighlight + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length
              setModelHighlight(next)
              return
            }
            const current = radios.indexOf(target)
            const next = current < 0
              ? (event.key === 'ArrowDown' ? 0 : radios.length - 1)
              : (current + (event.key === 'ArrowDown' ? 1 : -1) + radios.length) % radios.length
            radios[next]?.focus()
            return
          }
          if (inSearch && event.key === 'Enter' && !event.nativeEvent?.isComposing) {
            event.preventDefault()
            const choices = modelFilteredChoices()
            if (choices.length === 0) return
            const choice = choices[Math.min(modelHighlight, choices.length - 1)]
            if (choice) chooseModelEntry(choice.provider, String(choice.model?.id ?? ''))
            return
          }
          // ModelSelect: Tab from the search box picks the highlighted model;
          // with no matches the browser moves focus to the next control.
          if (inSearch && event.key === 'Tab' && event.shiftKey !== true) {
            const choices = modelFilteredChoices()
            if (choices.length === 0) return
            event.preventDefault()
            const choice = choices[Math.min(modelHighlight, choices.length - 1)]
            if (choice) chooseModelEntry(choice.provider, String(choice.model?.id ?? ''))
            return
          }
          if (event.key === 'Tab' && target?.getAttribute?.('role') === 'menuitemradio') {
            event.preventDefault()
            target.click()
          }
        },
      }
    }
    const modelFilteredRows = () => {
      if (options === null) return []
      const needle = modelQuery.trim().toLowerCase()
      return options.models
        .map(group => ({
          group: String(group?.id ?? ''),
          label: typeof group?.name === 'string' ? group.name : String(group?.id ?? ''),
          models: (Array.isArray(group?.models) ? group.models : [])
            .filter(item => needle === '' || String(item?.name ?? item?.id ?? '').toLowerCase().includes(needle)),
        }))
        .filter(group => group.models.length > 0)
    }
    // Flat model list that keeps each model's provider (search selection).
    const modelFilteredChoices = () => modelFilteredRows()
      .flatMap(group => group.models.map(model => ({ provider: group.group, model })))

    const menuRows = () => {
      if (menu === 'model') {
        if (options === null) return [h("p", { key: "load", className: "dsh-comfyui-dock-menu-empty" }, t("loading"))]
        if (options.modelFailed) return [h("p", { key: "fail", className: "dsh-comfyui-dock-menu-empty" }, t("optionsFailed"))]
        const modelLabel = options.model == null ? t('modelTriggerFallback') : selectedModelName()
        const effortText = currentEffortText()
        const efforts = effortChoices()
        if (modelPane === 'root') {
          const rows = [modelCell('cell-model', modelCellRef, t('model'), modelLabel, () => drillModelPane('model'))]
          if (efforts.length > 0 || selectedModelEntry()?.reasoning !== undefined) {
            rows.push(modelCell('cell-effort', effortCellRef, t('effort'), effortText ?? t('effortDefault'), () => drillModelPane('effort')))
          }
          return rows
        }
        if (modelPane === 'effort') {
          const activeEffort = currentEffortId()
          if (efforts.length === 0) return [h('p', { key: 'effort-none', className: 'dsh-comfyui-dock-menu-empty' }, t('effortEmpty'))]
          return efforts.map(item => modelOption(
            'e-' + (item.id ?? 'default'),
            item.label,
            activeEffort === item.id,
            () => chooseEffort(item.id),
          ))
        }
        const totalModels = options.models.reduce((sum, group) => sum + (Array.isArray(group?.models) ? group.models.length : 0), 0)
        const groups = modelFilteredRows()
        let modelIndex = 0
        const rows = []
        if (totalModels > 4) {
          rows.push(h('div', { key: 'model-search', className: 'dsh-comfyui-dock-menu-search' },
            h('input', {
              ref: searchInputRef,
              type: 'text',
              role: 'searchbox',
              className: 'dsh-comfyui-dock-menu-search-input',
              placeholder: t('modelSearch'),
              'aria-label': t('modelSearch'),
              value: modelQuery,
              onChange: event => { setModelQuery(event.target.value); setModelHighlight(0) },
            }),
            modelQuery !== '' ? h('button', {
              type: 'button',
              className: 'dsh-comfyui-dock-menu-search-clear',
              'aria-label': t('searchClear'),
              title: t('searchClear'),
              onClick: () => { setModelQuery(''); searchInputRef.current?.focus() },
            }, icon('clear', 12)) : null))
        }
        for (const group of groups) {
          rows.push(h('p', { key: 'g-' + group.group, className: 'dsh-comfyui-dock-menu-head' }, group.label))
          for (const item of group.models) {
            const modelId = String(item?.id ?? '')
            const active = options.model?.provider === group.group && options.model?.model === item?.id
            const label = typeof item?.name === 'string' && item.name !== '' ? item.name : modelId
            const flatIndex = modelIndex++
            rows.push(modelOption('m-' + group.group + '-' + modelId, label, active, () => chooseModelEntry(group.group, modelId), {
              title: label,
              highlighted: flatIndex === modelHighlight,
              onFocus: () => { if (modelHighlight !== flatIndex) setModelHighlight(flatIndex) },
            }))
          }
        }
        if (groups.length === 0) {
          rows.push(h('p', { key: 'none', className: 'dsh-comfyui-dock-menu-empty' }, totalModels === 0 ? t('modelEmpty') : t('modelSearchEmpty')))
        }
        return rows
      }
      if (menu === 'preset') {
        if (options === null) return [h("p", { key: "load", className: "dsh-comfyui-dock-menu-empty" }, t("loading"))]
        if (options.presetFailed) return [h("p", { key: "fail", className: "dsh-comfyui-dock-menu-empty" }, t("optionsFailed"))]
        if (confirmPreset !== null) {
          return [
            h('p', { key: 'title', className: 'dsh-comfyui-dock-menu-head' }, t('confirmFullTitle')),
            h('p', { key: 'body', className: 'dsh-comfyui-dock-menu-detail' }, t('confirmFullBody')),
            menuRow('cancel', t('confirmCancel'), false, () => setConfirmPreset(null)),
            menuRow('enable', t('confirmFullEnable'), false, () => {
              const value = confirmPreset
              setConfirmPreset(null)
              choosePreset(value)
            }),
          ]
        }
        const rows = orderedPresets(options.presets).map(option => {
          const value = String(option?.value ?? '')
          const copy = permissionCopy(option)
          const label = h('span', { className: 'dsh-comfyui-dock-menu-choice' },
            h('span', null, copy.label),
            copy.detail.length > 0 ? h('span', { className: 'dsh-comfyui-dock-menu-detail' }, copy.detail) : null)
          return menuRow('p-' + value, label, options.preset === option?.value, () => {
            if (value === 'danger-full-access' && options.preset !== value) {
              setConfirmPreset(value)
              return
            }
            choosePreset(value)
          })
        })
        if (rows.length === 0) rows.push(h("p", { key: "none", className: "dsh-comfyui-dock-menu-empty" }, t("optionsEmpty")))
        return rows
      }
      return []
    }
    useEffect(() => {
      if (menu === null) return undefined
      const close = event => {
        const target = event.target
        if (target instanceof Element && target.closest(".dsh-comfyui-dock-menu") !== null) return
        setConfirmPreset(null)
        setMenu(null)
      }
      document.addEventListener("pointerdown", close)
      return () => document.removeEventListener("pointerdown", close)
    }, [menu])
    useEffect(() => {
      // The chips under the log name the current model and preset, so the
      // options are read once on mount as well as when the menu opens.
      void loadOptions()
    }, [loadOptions, sessionId])
    // The catalog is what the menu draws, so opening it reads the catalog
    // once instead of showing an empty list until the next poll.
    useEffect(() => {
      if (!slashOpen) return undefined
      // The menu takes the surface a picker may be holding.
      setMenu(null)
      setMenuError('')
      void loadOptions()
      return undefined
    }, [slashOpen, loadOptions])
    const triggerModelLabel = options?.model == null ? t('modelTriggerFallback') : selectedModelName()
    const triggerEffortLabel = currentEffortText()
    const triggerTitle = triggerEffortLabel === undefined ? triggerModelLabel : `${triggerModelLabel} · ${triggerEffortLabel}`
    const triggerAria = t(triggerEffortLabel === undefined ? 'modelTriggerAria' : 'modelTriggerAriaEffort')
      .replace('{{model}}', triggerModelLabel).replace('{model}', triggerModelLabel)
      .replace('{{effort}}', triggerEffortLabel ?? '').replace('{effort}', triggerEffortLabel ?? '')
    const controls = h('div', {
        className: 'dsh-comfyui-dock-controls',
        // The chips read as placeholders until the remotes behind them answer.
        'data-ready': presetLabel().length > 0 && typeof options?.model?.model === 'string',
      },
        h('button', {
          type: 'button',
          className: 'dsh-comfyui-dock-chip',
          onClick: () => { setConfirmPreset(null); setOptions(null); void loadOptions(); setMenu('preset') },
        }, presetLabel() || t('permissions')),
        h('button', {
          type: 'button',
          className: 'dsh-comfyui-dock-chip',
          'data-kind': 'model',
          'aria-label': triggerAria,
          'aria-expanded': menu === 'model' ? 'true' : 'false',
          title: triggerTitle,
          onClick: () => {
            if (menu === 'model') closeModelMenu(false)
            else openModelMenu()
          },
        },
          h('span', { className: 'dsh-comfyui-dock-chip-model' }, triggerModelLabel),
          triggerEffortLabel === undefined ? null : h('span', { className: 'dsh-comfyui-dock-chip-effort' }, triggerEffortLabel)),
      )
    const picker = menu !== null
            ? h('div', { className: 'dsh-comfyui-dock-menu', ...modelMenuProps() },
              menuError.length > 0 ? h('p', { className: 'dsh-comfyui-dock-menu-error' }, menuError) : null,
              ...menuRows())
            : null
    return { resetMenu, closeMenu, menuOpen: menu !== null, controls, picker, commands: options?.commands, skills: options?.skills, menuCommand, pickCommand }
  }
}
