/**
 * Named workflows in ComfyUI's user directory: save, import, list, export,
 * load, switch and close through the panel channel.
 */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  SEEDED_WORKFLOW, addAgent, delay, execOf, host, mockUserdata, parse, storage, userdataFiles, userdataWrites, workflow,
} from './fixtures.mjs'
import { exec, s1 } from './graph-sync.mjs'

export async function runWorkflows() {
  // Named workflows live in ComfyUI's user directory. Save, import, list, and
  // export talk to that directory; only load needs the panel.
  {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-comfyui-workflows-'))
    const outsideDir = mkdtempSync(join(tmpdir(), 'dsh-comfyui-outside-'))
    const workflowExec = {
      agent: { session: { id: 's1', header: { cwd: dir } } },
      signal: new AbortController().signal,
    }
    const startPoll = () => host.fetches.get('/api/comfyui/commands/poll').fetch(new Request(
      'http://127.0.0.1/api/comfyui/commands/poll',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: 's1', connectionId: 'panel-pr2', timeoutMs: 1000 }) },
    ))
    const answerLoad = (command, nodes, links) => host.fetches.get('/api/comfyui/commands/result').fetch(new Request(
      'http://127.0.0.1/api/comfyui/commands/result',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId: 's1', id: command.id, ok: true, value: { applied: 1, nodes, links, operations: [{ op: 'load_workflow' }] } }),
      },
    ))
    const saveWorkflow = args => s1.tools.get('comfyui_workflow_save').execute(args, workflowExec)
    const importWorkflow = args => s1.tools.get('comfyui_workflow_import').execute(args, workflowExec)
    try {
      const saved = parse(await saveWorkflow({ name: 'portrait' }))
      assert.equal(saved.saved, 'portrait')
      assert.equal(saved.replaced, false)
      assert.equal(saved.name, 'portrait', 'saving names the session after the file')
      assert.equal(saved.nodes, 2)
      assert.equal(saved.links, 1)
      assert.equal('persistence' in saved, false)
      assert.equal('source' in saved, false)
      const posted = userdataWrites.at(-1)
      assert.equal(posted.file, 'workflows/portrait.json')
      assert.equal(posted.overwrite, 'false')
      assert.equal(posted.status, 200)
      assert.equal(posted.contentType, 'application/json')
      assert.equal(posted.url.split('?')[0], `/userdata/${encodeURIComponent('workflows/portrait.json')}`)
      const stored = JSON.parse(userdataFiles.get('workflows/portrait.json').body)
      assert.deepEqual(stored, workflow)
      assert.equal('prompt' in stored, false, 'userdata keeps the UI graph, not the session API prompt')
      assert.equal('semantic' in stored, false, 'userdata keeps the UI graph, not the session projection')
      assert.equal(storage.state.workflows.size, 0, 'a named workflow is not a DSH slot')

      const beforeRefuse = userdataWrites.length
      await assert.rejects(saveWorkflow({ name: 'portrait' }), /already exists/i)
      const forced = parse(await saveWorkflow({ name: 'portrait', overwrite: true }))
      assert.equal(forced.replaced, true, 'overwrite: true is what replaces the file')
      assert.equal(forced.saved, 'portrait')
      assert.deepEqual(
        userdataWrites.slice(beforeRefuse).map(write => [write.overwrite, write.status]),
        [['false', 409], ['false', 409], ['true', 200]],
      )
      assert.equal(userdataFiles.get('workflows/portrait.json').body, JSON.stringify(workflow))

      const listed = parse(await s1.tools.get('comfyui_workflow_list').execute({}, workflowExec))
      assert.equal(listed.current, 'portrait', 'the list says which file the session is editing')
      assert.equal(listed.count, 2)
      assert.equal(listed.truncated, false)
      assert.equal('persistence' in listed, false)
      assert.equal('warning' in listed, false)
      const portrait = listed.workflows.find(item => item.name === 'portrait')
      assert.ok(portrait, 'the saved file is listed')
      assert.deepEqual(Object.keys(portrait).sort(), ['current', 'modified', 'name', 'size'])
      assert.equal(portrait.current, true)
      assert.equal(portrait.size, Buffer.byteLength(JSON.stringify(workflow)))
      assert.equal(typeof portrait.modified, 'number')
      assert.match(mockUserdata.query, /dir=workflows/u)
      assert.match(mockUserdata.query, /recurse=true/u)
      assert.match(mockUserdata.query, /full_info=true/u)
      const seeded = listed.workflows.find(item => item.name === 'a')
      assert.ok(seeded, 'a .json file already in workflows/ is listed')
      assert.equal(seeded.size, Buffer.byteLength(JSON.stringify(SEEDED_WORKFLOW)))
      assert.equal(seeded.modified, 1_700_000_000_000)
      assert.equal(seeded.current, false)
      assert.equal(listed.workflows.some(item => item.name === 'b' || item.name === 'b.txt'), false, 'only .json files are listed')
      assert.equal(listed.workflows.some(item => 'source' in item), false, 'a file has no slot/comfyui source')

      const exportedPath = join(dir, 'portrait.json')
      const exported = parse(await s1.tools.get('comfyui_workflow_export').execute({ name: 'portrait', path: 'portrait.json' }, workflowExec))
      assert.equal(exported.path, exportedPath)
      assert.equal(exported.nodes, 2)
      assert.equal(exported.links, 1)
      assert.deepEqual(JSON.parse(readFileSync(exportedPath, 'utf8')), workflow)

      const defaultExport = parse(await s1.tools.get('comfyui_workflow_export').execute({}, workflowExec))
      assert.equal(defaultExport.path, join(dir, 'comfyui-session-s1.json'), 'the default export stays in the workspace')

      const pollSeed = startPoll()
      await delay(30)
      const seedPromise = s1.tools.get('comfyui_workflow_load').execute({ name: 'a' }, exec)
      const seedCommand = (await (await pollSeed).json()).command
      assert.equal(seedCommand.kind, 'workflow')
      assert.equal(seedCommand.workflow.nodes.length, 2, 'load reads the file under workflows/')
      assert.equal(seedCommand.workflow.nodes[0].type, 'CheckpointLoaderSimple')
      await answerLoad(seedCommand, 2, 1)
      const seedLoaded = parse(await seedPromise)
      assert.equal(seedLoaded.name, 'a')
      assert.equal(seedLoaded.nodes, 2)
      assert.equal(seedLoaded.links, 1)
      assert.equal('source' in seedLoaded, false)

      const checkedGraph = {
        nodes: [{ id: 1, type: 'CheckpointLoaderSimple', widgets_values: ['missing.safetensors'] }],
        links: [],
      }
      writeFileSync(join(dir, 'checked.json'), JSON.stringify(checkedGraph))
      const checked = parse(await importWorkflow({ path: 'checked.json' }))
      assert.equal(checked.imported, 'checked', 'the name defaults to the file stem')
      assert.equal(checked.nodes, 1)
      assert.equal(checked.links, 0)
      assert.equal(checked.replaced, false)
      assert.equal('persistence' in checked, false)
      assert.equal('source' in checked, false)
      const checkedReport = parse(await s1.tools.get('comfyui_workflow_check').execute({ name: 'checked' }, workflowExec))
      assert.equal(checkedReport.status, 'missing', 'a named check reads the ComfyUI file')
      assert.equal(checkedReport.missingModels[0].value, 'missing.safetensors')
      const checkedExport = join(dir, 'checked-out.json')
      const exportedCheck = parse(await s1.tools.get('comfyui_workflow_export').execute({ name: 'checked', path: 'checked-out.json' }, workflowExec))
      assert.equal(exportedCheck.path, checkedExport)
      assert.deepEqual(JSON.parse(readFileSync(checkedExport, 'utf8')), checkedGraph)

      const importPath = join(dir, 'imported.json')
      writeFileSync(importPath, JSON.stringify({ nodes: [{ id: 9, type: 'KSampler' }], links: [] }))
      const imported = parse(await importWorkflow({ path: 'imported.json' }))
      assert.equal(imported.imported, 'imported')
      assert.equal(imported.nodes, 1)
      assert.equal(imported.links, 0)
      assert.equal(imported.replaced, false)

      writeFileSync(join(dir, 'a.json'), JSON.stringify({ nodes: [{ id: 3, type: 'KSampler' }], links: [] }))
      await assert.rejects(importWorkflow({ path: 'a.json', name: 'a' }), /already exists/i)
      const replacedA = parse(await importWorkflow({ path: 'a.json', name: 'a', overwrite: true }))
      assert.equal(replacedA.imported, 'a')
      assert.equal(replacedA.replaced, true)
      assert.equal(replacedA.nodes, 1)
      assert.equal(JSON.parse(userdataFiles.get('workflows/a.json').body).nodes.length, 1, 'overwrite replaces the one file')
      await assert.rejects(
        s1.tools.get('comfyui_workflow_export').execute({ path: '../escape.json' }, workflowExec),
        /inside the session workspace/,
      )
      await assert.rejects(
        importWorkflow({ path: '../escape.json' }),
        /inside the session workspace/,
      )
      // A dot-prefixed name like `..notes.json` is a file inside the workspace,
      // not a parent-directory escape (`..` or `../...`).
      const dotName = '..notes.json'
      const dotTarget = join(dir, '..notes.json')
      const dotExported = parse(await s1.tools.get('comfyui_workflow_export').execute({ name: 'checked', path: dotName }, workflowExec))
      assert.equal(dotExported.path, dotTarget)
      assert.deepEqual(JSON.parse(readFileSync(dotTarget, 'utf8')), checkedGraph)
      // Import resolves `path` inside the workspace (saveNamedWorkflow still
      // enforces visible workflow names, so give it an explicit destination name).
      const dotImportName = 'notes-from-dotfile'
      const dotImported = parse(await importWorkflow({ path: dotName, name: dotImportName }))
      assert.equal(dotImported.path, dotTarget)
      assert.equal(dotImported.imported, dotImportName)
      assert.equal(dotImported.nodes, 1)
      assert.deepEqual(JSON.parse(userdataFiles.get(`workflows/${dotImportName}.json`).body), checkedGraph)
      await assert.rejects(importWorkflow({ path: dotName, name: '../escape' }), /\.\./u)
      const parentEscape = join(dir, '..', 'escape.json')
      await assert.rejects(
        s1.tools.get('comfyui_workflow_export').execute({ path: parentEscape }, workflowExec),
        /inside the session workspace/,
      )
      // A symlink below the workspace must not turn an export or import into a
      // read or write outside it. A normal Windows shell cannot create these.
      const outsideText = JSON.stringify({ nodes: [{ id: 7, type: 'Outside' }], links: [] })
      const outsideFile = join(outsideDir, 'outside.json')
      writeFileSync(outsideFile, outsideText)
      let symlinks = false
      try {
        symlinkSync(outsideFile, join(dir, 'linked.json'))
        symlinkSync(outsideDir, join(dir, 'linked-dir'), 'dir')
        symlinks = true
      } catch (error) {
        if (process.platform !== 'win32' || !['EPERM', 'EACCES', 'ENOSYS'].includes(error?.code)) throw error
      }
      if (symlinks) {
        await assert.rejects(
          s1.tools.get('comfyui_workflow_export').execute({ name: 'portrait', path: 'linked.json' }, workflowExec),
          /symlink/i,
        )
        assert.equal(readFileSync(outsideFile, 'utf8'), outsideText, 'export must not overwrite a file outside the workspace')
        await assert.rejects(importWorkflow({ path: 'linked.json' }), /symlink/i, 'import must not read a linked file outside the workspace')
        await assert.rejects(
          s1.tools.get('comfyui_workflow_export').execute({ name: 'portrait', path: 'linked-dir/new.json' }, workflowExec),
          /symlink/i,
          'export must not create files through a linked directory',
        )
        assert.equal(existsSync(join(outsideDir, 'new.json')), false)
        await assert.rejects(importWorkflow({ path: 'linked-dir/outside.json' }), /symlink/i, 'import must not traverse a linked directory')
        await assert.rejects(
          s1.tools.get('comfyui_workflow_export').execute({ name: 'portrait', path: 'linked-dir/outside.json' }, workflowExec),
          /symlink/i,
        )
        assert.equal(readFileSync(outsideFile, 'utf8'), outsideText)
      }

      const pollLoad = startPoll()
      await delay(30)
      const loadPromise = s1.tools.get('comfyui_workflow_load').execute({ name: 'imported' }, exec)
      const loadCommand = (await (await pollLoad).json()).command
      assert.equal(loadCommand.kind, 'workflow')
      assert.equal(loadCommand.workflow.nodes.length, 1)
      await answerLoad(loadCommand, 1, 0)
      const loaded = parse(await loadPromise)
      assert.equal(loaded.name, 'imported')
      assert.equal(loaded.nodes, 1)
      assert.equal('source' in loaded, false)
      assert.ok(s1.digest().includes('"imported"'), 'loading names the session after the file')

      const nested = parse(await saveWorkflow({ name: '目录/人像' }))
      assert.equal(nested.saved, '目录/人像')
      assert.equal(nested.name, '目录/人像')
      assert.equal(nested.replaced, false)
      assert.equal(nested.nodes, 2)
      assert.equal(nested.links, 1)
      const nestedPost = userdataWrites.at(-1)
      assert.equal(nestedPost.file, 'workflows/目录/人像.json')
      assert.equal(nestedPost.overwrite, 'false')
      assert.equal(nestedPost.url.split('?')[0], `/userdata/${encodeURIComponent('workflows/目录/人像.json')}`)
      const nestedList = parse(await s1.tools.get('comfyui_workflow_list').execute({}, workflowExec))
      assert.equal(nestedList.current, '目录/人像')
      assert.ok(nestedList.workflows.some(item => item.name === '目录/人像' && item.current === true))
      const pollNested = startPoll()
      await delay(30)
      const nestedPromise = s1.tools.get('comfyui_workflow_load').execute({ name: '目录/人像' }, exec)
      const nestedCommand = (await (await pollNested).json()).command
      assert.equal(nestedCommand.workflow.nodes.length, 2)
      await answerLoad(nestedCommand, 2, 1)
      const nestedLoaded = parse(await nestedPromise)
      assert.equal(nestedLoaded.name, '目录/人像')
      assert.equal('source' in nestedLoaded, false)
      assert.ok(s1.digest().includes('目录/人像'))

      const writesBeforeIllegal = userdataWrites.length
      const filesBeforeIllegal = userdataFiles.size
      /** @type {[string, RegExp][]} */
      const illegal = [
        ['../escape', /\.\./u],
        ['/etc/passwd', /relative/u],
        ['sub\\a', /backslash/u],
        ['%2e%2e/%2e%2e/secret', /percent-encoded/u],
        ['%252e%252e/secret', /percent-encoded/u],
        ['foo/%2E%2E/bar', /percent-encoded/u],
        ['.hidden', /Invalid workflow filename/u],
        ['foo//bar', /empty/u],
      ]
      for (const [name, pattern] of illegal) {
        await assert.rejects(saveWorkflow({ name }), pattern)
      }
      assert.equal(userdataWrites.length, writesBeforeIllegal, 'an illegal name never reaches userdata')
      assert.equal(userdataFiles.size, filesBeforeIllegal)
      await assert.rejects(s1.tools.get('comfyui_workflow_load').execute({ name: '../escape' }, exec), /\.\./u)
      await assert.rejects(s1.tools.get('comfyui_workflow_load').execute({ name: '/etc/passwd' }, exec), /relative/u)
      await assert.rejects(s1.tools.get('comfyui_workflow_load').execute({ name: 'sub\\a' }, exec), /backslash/u)
      await assert.rejects(s1.tools.get('comfyui_workflow_load').execute({ name: '%2e%2e/secret' }, exec), /percent-encoded/u)
      await assert.rejects(
        s1.tools.get('comfyui_workflow_load').execute({ name: 'not-there' }, exec),
        /No ComfyUI workflow named "not-there"/u,
      )
      assert.equal(userdataFiles.has('secret.json'), false, 'a double-encoded .. is not a file outside workflows/')

      // ComfyUI being unreadable is a warning and an empty list. Nothing is kept beside it.
      mockUserdata.fail = true
      try {
        const warned = parse(await s1.tools.get('comfyui_workflow_list').execute({}, workflowExec))
        assert.match(warned.warning, /Could not list ComfyUI workflows/u)
        assert.deepEqual(warned.workflows, [])
        assert.equal(warned.count, 0)
        assert.equal(warned.truncated, false)
      } finally {
        mockUserdata.fail = false
      }
      assert.equal(storage.state.workflows.size, 0)

      // A page with the previous client falls back to "edit with no operations"
      // and answers success; the tool must not accept that as a load.
      const pollOld = startPoll()
      await delay(30)
      const oldPromise = s1.tools.get('comfyui_workflow_load').execute({ name: 'imported' }, exec)
      const oldCommand = (await (await pollOld).json()).command
      await host.fetches.get('/api/comfyui/commands/result').fetch(new Request(
        'http://127.0.0.1/api/comfyui/commands/result',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId: 's1', id: oldCommand.id, ok: true, value: { applied: 0, nodes: 1, links: 0 } }),
        },
      ))
      await assert.rejects(oldPromise, /did not confirm/)

      // Switching and closing use the same channel as a load. The tool reports
      // what the panel answered, and a panel that refuses comes back as an error
      // instead of a success the model would believe.
      const pollSwitch = startPoll()
      await delay(30)
      const switchPromise = s1.tools.get('comfyui_workflow_switch').execute({ name: 'portrait' }, exec)
      const switchCommand = (await (await pollSwitch).json()).command
      assert.equal(switchCommand.kind, 'switch-tab')
      assert.equal(switchCommand.name, 'portrait')
      await host.fetches.get('/api/comfyui/commands/result').fetch(new Request(
        'http://127.0.0.1/api/comfyui/commands/result',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId: 's1', id: switchCommand.id, ok: true, value: { switched: 'portrait', path: 'workflows/portrait.json', nodes: 2, links: 1 } }),
        },
      ))
      const switched = parse(await switchPromise)
      assert.equal(switched.name, 'portrait')
      assert.equal(switched.nodes, 2)

      const pollNoTab = startPoll()
      await delay(30)
      const noTabPromise = s1.tools.get('comfyui_workflow_switch').execute({ name: 'nope' }, exec)
      const noTabCommand = (await (await pollNoTab).json()).command
      await host.fetches.get('/api/comfyui/commands/result').fetch(new Request(
        'http://127.0.0.1/api/comfyui/commands/result',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId: 's1', id: noTabCommand.id, ok: false, error: 'No open tab is named "nope"' }),
        },
      ))
      await assert.rejects(noTabPromise, /No open tab is named/)

      // Closing is destructive, so consent is checked before anything is queued.
      await assert.rejects(
        s1.tools.get('comfyui_workflow_close').execute({ name: 'portrait' }, exec),
        /needs confirm: true/,
      )
      const pollClose = startPoll()
      await delay(30)
      const closePromise = s1.tools.get('comfyui_workflow_close').execute({ name: 'portrait', confirm: true }, exec)
      const closeCommand = (await (await pollClose).json()).command
      assert.equal(closeCommand.kind, 'close-tab')
      assert.equal(closeCommand.name, 'portrait')
      await host.fetches.get('/api/comfyui/commands/result').fetch(new Request(
        'http://127.0.0.1/api/comfyui/commands/result',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId: 's1', id: closeCommand.id, ok: true, value: { status: 'closed', name: 'portrait', path: 'workflows/portrait.json', remaining: ['imported'] } }),
        },
      ))
      const closed = parse(await closePromise)
      assert.equal(closed.status, 'closed')
      assert.deepEqual(closed.remaining, ['imported'])

      // The save question can still be open when the command answers: that is a
      // result the model can report, not a failure it should retry.
      const pollAsk = startPoll()
      await delay(30)
      const askPromise = s1.tools.get('comfyui_workflow_close').execute({ name: 'portrait', confirm: true }, exec)
      const askCommand = (await (await pollAsk).json()).command
      await host.fetches.get('/api/comfyui/commands/result').fetch(new Request(
        'http://127.0.0.1/api/comfyui/commands/result',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId: 's1', id: askCommand.id, ok: true, value: { status: 'awaiting-confirmation', name: 'portrait', path: 'workflows/portrait.json' } }),
        },
      ))
      const asked = parse(await askPromise)
      assert.equal(asked.status, 'awaiting-confirmation')
      assert.match(asked.note, /save/)

      // Two tabs can share a label, so a path addresses one exactly; a command
      // with neither is refused before anything is queued.
      const pollPath = startPoll()
      await delay(30)
      const pathPromise = s1.tools.get('comfyui_workflow_switch').execute({ path: 'workflows/portrait.json' }, exec)
      const pathCommand = (await (await pollPath).json()).command
      assert.equal(pathCommand.kind, 'switch-tab')
      assert.equal(pathCommand.name, null)
      assert.equal(pathCommand.path, 'workflows/portrait.json')
      await host.fetches.get('/api/comfyui/commands/result').fetch(new Request(
        'http://127.0.0.1/api/comfyui/commands/result',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId: 's1', id: pathCommand.id, ok: true, value: { switched: 'portrait', path: 'workflows/portrait.json', nodes: 2, links: 1 } }),
        },
      ))
      assert.equal(parse(await pathPromise).path, 'workflows/portrait.json')
      await assert.rejects(
        s1.tools.get('comfyui_workflow_switch').execute({}, exec),
        /name or path is required/,
      )
      await assert.rejects(
        s1.tools.get('comfyui_workflow_switch').execute({ path: '../escape.json' }, exec),
        /path segments|control characters/,
      )

      // A command the panel claimed but never confirmed is unknown, not a
      // rejection: the tool says so and marks it not retryable, so the model
      // checks the editor instead of loading or switching again.
      const claimThenCancel = async (tool, args) => {
        const controller = new AbortController()
        const poll = startPoll()
        await delay(30)
        const pending = s1.tools.get(tool).execute(args, { ...exec, signal: controller.signal })
        const command = (await (await poll).json()).command
        assert.ok(command?.id, tool + ' hands its command to the panel')
        controller.abort()
        return { command, result: parse(await pending) }
      }
      {
        const { command, result } = await claimThenCancel('comfyui_workflow_load', { name: 'imported' })
        assert.equal(command.kind, 'workflow')
        assert.equal(result.state, 'unknown', 'a claimed load that is never confirmed is unknown')
        assert.equal(result.retryable, false)
        assert.equal(result.ok, false)
        assert.equal(result.id, command.id)
        assert.match(result.error, /unknown/)
        assert.doesNotMatch(result.error, /rejected/)
      }
      {
        const { result } = await claimThenCancel('comfyui_workflow_switch', { name: 'portrait' })
        assert.equal(result.state, 'unknown', 'a claimed tab switch that is never confirmed is unknown')
        assert.equal(result.retryable, false)
        assert.doesNotMatch(result.error, /rejected/)
      }
      {
        const { result } = await claimThenCancel('comfyui_workflow_close', { name: 'portrait', confirm: true })
        assert.equal(result.state, 'unknown', 'a claimed tab close that is never confirmed is unknown')
        assert.equal(result.retryable, false)
        assert.doesNotMatch(result.error, /rejected/)
      }
      // A panel that answers and refuses is still a rejection.
      {
        const poll = startPoll()
        await delay(30)
        const refused = s1.tools.get('comfyui_workflow_load').execute({ name: 'imported' }, exec)
        const command = (await (await poll).json()).command
        await host.fetches.get('/api/comfyui/commands/result').fetch(new Request(
          'http://127.0.0.1/api/comfyui/commands/result',
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId: 's1', id: command.id, ok: false, error: 'The editor refused the file' }),
          },
        ))
        await assert.rejects(refused, /ComfyUI rejected the workflow load: The editor refused the file/)
      }

      // A session that changed while the load was confirming must keep its own
      // name: renaming it to the file the tool picked would mislabel whatever
      // workflow is now synced.
      {
        const raceSession = 's-load-race'
        const raceScope = addAgent(host, raceSession)
        const postState = body => host.fetches.get('/api/comfyui/state').fetch(new Request(
          'http://127.0.0.1/api/comfyui/state',
          { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
        ))
        assert.equal((await postState({
          sessionId: raceSession,
          revision: 1,
          workflow: { nodes: [{ id: 1, type: 'EmptyImage' }], links: [] },
          prompt: null,
          name: 'before-race',
        })).status, 200)
        const pollRace = host.fetches.get('/api/comfyui/commands/poll').fetch(new Request(
          'http://127.0.0.1/api/comfyui/commands/poll',
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId: raceSession, connectionId: 'panel-race', timeoutMs: 3000 }),
          },
        ))
        await delay(30)
        const raceLoad = raceScope.tools.get('comfyui_workflow_load').execute({ name: 'portrait' }, execOf(raceSession))
        const raceCommand = (await (await pollRace).json()).command
        assert.equal((await postState({
          sessionId: raceSession,
          connectionId: 'panel-race',
          revision: 2,
          workflow: { nodes: [{ id: 2, type: 'KSampler' }], links: [] },
          prompt: null,
          name: 'after-race',
        })).status, 200)
        await host.fetches.get('/api/comfyui/commands/result').fetch(new Request(
          'http://127.0.0.1/api/comfyui/commands/result',
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              sessionId: raceSession,
              connectionId: 'panel-race',
              id: raceCommand.id,
              ok: true,
              value: { applied: 1, nodes: 2, links: 1, operations: [{ op: 'load_workflow' }] },
            }),
          },
        ))
        const raced = parse(await raceLoad)
        assert.equal(raced.name, 'portrait')
        assert.equal(raced.renamed, false)
        assert.match(raced.note, /changed while the workflow load was confirming/)
        assert.match(raceScope.digest(), /"after-race"/, 'the name the session gained during the load survives')
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
      rmSync(outsideDir, { recursive: true, force: true })
    }
  }
}
