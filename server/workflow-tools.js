/**
 * Workflow agent tools: read, edit, load, save, tabs, and node info.
 */
import { MAX_NODES, layoutReport, projectFromWorkflow, projectGroups, queryProjection } from './projection.js'
import { FRONTEND_NODE_INFO } from './dependencies.js'
import { validWorkflowName } from './session-store.js'
import { MAX_WORKFLOW_BYTES, validateWorkflow } from './workflow-file.js'
import { constants } from 'node:fs'
import { lstat, mkdir, mkdtemp, open, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { randomUUID } from 'node:crypto'

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * @param {Record<string, any>} deps - collaborators from apply()
 */
export function createWorkflowTools(deps) {
  const {
    sessionStore, commands, store, fetchJson,
    objectInfoCache,
    textOutput, clamp,
    checkDependencies,
    turnOf,
  } = deps
  let workflowWrites = Promise.resolve()
  /** @type {Promise<string> | null} */
  let screenshotDirectory = null

  function graphReadTool(sessionId) {
    return {
      name: 'comfyui_graph_read',
      description: 'Read the ComfyUI workflow synced in this session: each node\'s id, class type, custom title, widget values, and inputs, plus the canvas groups. An input maps to "<sourceNodeId>:<outputSlot>". Pass layout=true for node ids, custom titles, canvas boxes, and groups only, or full=true for the raw UI workflow and API prompt. Optional filters narrow the projection: nodeIds, nodeTypes, search, upstreamDepth/downstreamDepth (BFS along links), includeWidgets, includeConnections, fullWidgets, and limit. Always returns revision for a later expectedRevision on comfyui_edit.',
      parameters: {
        type: 'object',
        properties: {
          full: { type: 'boolean', description: 'Return the raw UI workflow and API prompt instead of the projection.' },
          layout: { type: 'boolean', description: 'Return only node ids, types, custom titles, canvas pos/size, and groups — the cheap read before placing a node.' },
          nodeIds: {
            type: 'array',
            items: { type: 'integer' },
            description: 'Only these node ids (then expand with upstreamDepth/downstreamDepth when set).',
          },
          nodeTypes: {
            type: 'array',
            items: { type: 'string' },
            description: 'Only nodes whose class type is in this list.',
          },
          search: {
            type: 'string',
            description: 'Case-insensitive substring match on node type, title, widget names, and widget values.',
          },
          upstreamDepth: {
            type: 'integer',
            minimum: 0,
            maximum: 32,
            description: 'Include ancestors within this many link hops of the matched nodes.',
          },
          downstreamDepth: {
            type: 'integer',
            minimum: 0,
            maximum: 32,
            description: 'Include descendants within this many link hops of the matched nodes.',
          },
          includeWidgets: {
            type: 'boolean',
            description: 'Include widget values on each node (default true). Set false for id/type/inputs only.',
          },
          includeConnections: {
            type: 'boolean',
            description: 'Include the inputs map on each node (default true).',
          },
          fullWidgets: {
            type: 'boolean',
            description: 'Return untruncated widget strings and raw widgetsValues from the UI workflow when available.',
          },
          limit: {
            type: 'integer',
            minimum: 1,
            maximum: 600,
            description: 'Cap how many nodes are returned after filtering (default: all matched, up to 600).',
          },
        },
        additionalProperties: false,
      },
      output: textOutput(),
      async execute(args) {
        const state = sessionStore.get(sessionId)
        if (state === undefined) {
          throw new Error('No ComfyUI workflow has synced in this session. Return to ComfyUI and wait for Connected.')
        }
        if (args?.layout === true) {
          const sourceNodes = Array.isArray(state.workflow?.nodes) ? state.workflow.nodes : []
          const nodes = sourceNodes.slice(0, MAX_NODES)
          const projected = nodes.map(node => ({
            id: node?.id,
            type: node?.type,
            ...(typeof node?.title === 'string' && node.title.length > 0 ? { title: node.title.slice(0, 120) } : {}),
            pos: node?.pos,
            size: node?.size,
          }))
          // Boxes that share pixels are the one layout fault nobody can see in a
          // `pos` list, so the verdict travels with the boxes.
          const { overlaps, tight, missing, truncated: truncatedPairs } = layoutReport(projected)
          return {
            text: JSON.stringify({
              sessionId,
              revision: state.revision,
              name: state.name ?? null,
              nodes: projected,
              matched: sourceNodes.length,
              truncated: { nodes: sourceNodes.length > projected.length, overlaps: truncatedPairs.overlaps, tight: truncatedPairs.tight },
              groups: projectGroups(state.workflow),
              overlaps,
              tight,
              ...(missing.length > 0 ? { missing } : {}),
            }, null, 2),
          }
        }
        if (args?.full === true) {
          return {
            text: JSON.stringify({
              sessionId,
              revision: state.revision,
              name: state.name ?? null,
              updatedAt: state.updatedAt,
              workflow: state.workflow,
              prompt: state.prompt,
            }, null, 2),
          }
        }
        const semantic = state.semantic ?? projectFromWorkflow(state.workflow)
        const queried = queryProjection(semantic, state.workflow, {
          nodeIds: args?.nodeIds,
          nodeTypes: args?.nodeTypes,
          search: args?.search,
          upstreamDepth: args?.upstreamDepth,
          downstreamDepth: args?.downstreamDepth,
          includeWidgets: args?.includeWidgets,
          includeConnections: args?.includeConnections,
          fullWidgets: args?.fullWidgets,
          limit: args?.limit,
        })
        return {
          text: JSON.stringify({
            sessionId,
            revision: state.revision,
            name: state.name ?? null,
            updatedAt: state.updatedAt,
            projectedFrom: state.semantic === null ? 'workflow' : 'panel',
            ...(state.semantic === null
              ? { note: 'Widget names are unavailable without the panel; widgetsValues is positional.' }
              : {}),
            nodes: queried.nodes,
            groups: queried.groups,
            matched: queried.matched,
            truncated: queried.truncated,
            linkCount: queried.linkCount ?? state.links,
            selection: queried.selection ?? [],
            apiPrompt: {
              available: state.prompt !== null,
              nodes: isObject(state.prompt) ? Object.keys(state.prompt).length : 0,
            },
          }, null, 2),
        }
      },
    }
  }

  function editTool(sessionId) {
    return {
      name: 'comfyui_edit',
      description: 'Edit this session\'s synced workflow with its ComfyUI panel open. Supports node creation/removal/movement, widgets, connections, titles (set_title), execution modes (set_mode: always/mute/bypass), canvas groups (add_group/update_group/remove_group), and annotation nodes (Note/MarkdownNote via add_node). Call comfyui_graph_read first and pass the revision you read as expectedRevision so a concurrent change is rejected instead of applied on top of a stale plan. Call comfyui_node_info for class types and input names. Edits run in order and stop at the first failure. With atomic true, the panel snapshots first and restores the pre-edit canvas if any operation fails; if a snapshot cannot be taken, it returns ATOMIC_SNAPSHOT_UNAVAILABLE without changing the canvas. The default keeps partial applies. The panel syncs the resulting graph. A WORKFLOW_CHANGED result means the active graph moved after the read — re-read before planning another edit.',
      parameters: {
        type: 'object',
        properties: {
          expectedRevision: {
            type: 'integer',
            description: 'The revision returned by the last comfyui_graph_read (or status) for this session. When set, the Host rejects the edit if the mirrored graph has moved since that read. Omit only for callers that cannot supply it.',
          },
          atomic: {
            type: 'boolean',
            description: 'When true, snapshot the canvas before editing and restore it if any operation fails. If the snapshot cannot be taken, the edit is refused with ATOMIC_SNAPSHOT_UNAVAILABLE and the canvas is unchanged. Defaults to false.',
          },
          operations: {
            type: 'array',
            minItems: 1,
            maxItems: 128,
            description: 'Up to 128 edits to apply in order inside the ComfyUI editor.',
            items: {
              type: 'object',
              properties: {
                op: { type: 'string', enum: ['add_node', 'remove_node', 'move_node', 'set_widget', 'connect', 'disconnect', 'set_title', 'set_mode', 'add_group', 'update_group', 'remove_group'] },
                type: { type: 'string', description: 'Node class for add_node, e.g. KSampler, Note, or MarkdownNote.' },
                id: { type: 'integer', description: 'Node id: the target of remove_node, move_node, set_widget, set_title, set_mode, connect and disconnect (connect/disconnect also accept to.id), and the id to assign on add_node.' },
                pos: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: 'Canvas position: the new placement for move_node, or the initial one for add_node / add_group / update_group. Positions come from comfyui_graph_read layout=true.' },
                size: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: 'Canvas size [width, height] for add_node, move_node, add_group or update_group.' },
                title: { type: 'string', maxLength: 200, description: 'Title for set_title, add_node, add_group, or update_group.' },
                color: { type: 'string', maxLength: 9, description: 'Hex color for add_group or update_group (#RGB, #RGBA, #RRGGBB or #RRGGBBAA).' },
                group: { type: 'integer', description: 'Group id for update_group and remove_group (from comfyui_graph_read groups).' },
                nodes: { type: 'array', items: { type: 'integer' }, maxItems: 128, description: 'Node ids to wrap in add_group or update_group (auto-computes bounding box with padding).' },
                padding: { type: 'number', description: 'Padding in pixels around wrapped nodes for add_group or update_group.' },
                mode: { type: 'string', enum: ['always', 'mute', 'bypass'], description: 'Node execution mode for set_mode.' },
                widgets: { type: 'object', additionalProperties: { description: 'Initial widget value.' }, description: 'Widget values for add_node, keyed by widget name.' },
                name: { type: 'string', description: 'Widget name for set_widget.' },
                value: { description: 'New widget value for set_widget; coerced to the widget type.' },
                from: {
                  type: 'object',
                  properties: {
                    id: { type: 'integer' },
                    output: { type: 'integer', description: 'Output slot index on the source node.' },
                  },
                  required: ['id', 'output'],
                  additionalProperties: false,
                },
                to: {
                  type: 'object',
                  properties: {
                    id: { type: 'integer' },
                    input: { type: 'string', description: 'Input name on the target node.' },
                  },
                  required: ['id', 'input'],
                  additionalProperties: false,
                },
              },
              required: ['op'],
              additionalProperties: false,
            },
          },
        },
        required: ['operations'],
        additionalProperties: false,
      },
      output: textOutput(),
      async execute(args, exec) {
        const operations = Array.isArray(args?.operations) ? args.operations : []
        if (operations.length === 0) throw new Error('operations must contain at least one edit')
        const state = sessionStore.get(sessionId)
        if (state === undefined) {
          throw new Error('No ComfyUI workflow has synced in this session. Return to ComfyUI and wait for Connected.')
        }
        if (!commands.connected(sessionId)) {
          throw new Error('The ComfyUI editor is closed. Return to ComfyUI and retry.')
        }
        let expectedRevision = null
        if (args?.expectedRevision !== undefined) {
          if (!Number.isSafeInteger(args.expectedRevision) || args.expectedRevision < 0) {
            throw new Error('expectedRevision must be a non-negative integer returned by comfyui_graph_read.')
          }
          expectedRevision = args.expectedRevision
        }
        if (expectedRevision !== null && expectedRevision !== state.revision) {
          return {
            text: JSON.stringify({
              ok: false,
              code: 'WORKFLOW_CHANGED',
              message: 'The active graph changed after it was read.',
              retryable: false,
              expectedRevision,
              revision: state.revision,
            }, null, 2),
          }
        }
        const atomic = args?.atomic === true
        // Trusted turn identity comes from the Host session projection, never from tool arguments.
        const turn = turnOf?.(exec?.agent?.session)
        const turnId = Number.isSafeInteger(turn) && turn > 0 ? String(turn) : undefined
        const id = randomUUID()
        const answer = await commands.ask(sessionId, {
          id,
          ...(turnId === undefined ? {} : { turnId }),
          operations,
          atomic,
          targetConnectionId: commands.editingConnection(sessionId),
          targetTabId: state.activeTabId ?? null,
          targetGraphSignature: state.graphSignature,
          at: Date.now(),
        }, { timeoutMs: 20000, what: 'edit', signal: exec?.signal })
        const value = answer.value ?? null
        const ok = answer.ok === true
        if (value?.code === 'WORKFLOW_CHANGED' || (ok !== true && typeof answer.error === 'string' && answer.error.includes('changed after it was read'))) {
          return {
            text: JSON.stringify({
              ok: false,
              code: 'WORKFLOW_CHANGED',
              message: typeof value?.message === 'string' ? value.message : 'The active graph changed after it was read.',
              retryable: false,
            }, null, 2),
          }
        }
        if (value?.code === 'ATOMIC_SNAPSHOT_UNAVAILABLE' || (ok !== true && typeof answer.error === 'string' && answer.error.includes('could not snapshot the canvas'))) {
          return {
            text: JSON.stringify({
              ok: false,
              code: 'ATOMIC_SNAPSHOT_UNAVAILABLE',
              message: typeof value?.message === 'string' ? value.message : 'Atomic edit refused: the editor could not snapshot the canvas, so nothing was changed.',
              retryable: false,
            }, null, 2),
          }
        }
        if (answer.state === 'unknown') {
          return {
            text: JSON.stringify({
              id,
              sessionId,
              ok: false,
              state: 'unknown',
              retryable: false,
              error: answer.error ?? 'The edit result is unknown; check the editor before deciding whether to retry.',
              result: value,
            }, null, 2),
          }
        }
        if (!ok && !Number.isSafeInteger(value?.applied)) {
          throw new Error(`ComfyUI rejected the edit: ${answer.error ?? 'unknown error'}`)
        }
        return {
          text: JSON.stringify({
            id,
            sessionId,
            ok,
            applied: value?.applied ?? operations.length,
            failed: value?.failed ?? null,
            nodes: value?.nodes ?? null,
            links: value?.links ?? null,
            revision: value?.revision ?? null,
            syncError: value?.syncError ?? null,
            state: value?.state,
            error: ok ? undefined : answer.error,
            result: value,
          }, null, 2),
        }
      },
    }
  }

  function screenshotTool(sessionId) {
    return {
      name: 'comfyui_screenshot',
      description: 'Capture the ComfyUI panel exactly as it looks right now — nodes, links, zoom and pan — into a PNG on disk, and return its path. Open that path with read_image to see the graph. Use it after a layout edit instead of judging positions from coordinates. Requires the panel to be open in this session.',
      parameters: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
      output: textOutput(),
      async execute(_args, exec) {
        if (!commands.connected(sessionId)) {
          throw new Error('The ComfyUI editor is closed. Return to ComfyUI and retry.')
        }
        const id = randomUUID()
        const answer = await commands.ask(sessionId, { id, kind: 'screenshot', at: Date.now() }, { timeoutMs: 15000, what: 'screenshot', signal: exec?.signal })
        if (answer.state === 'unknown') {
          throw new Error(answer.error ?? 'The screenshot result is unknown; check the editor before deciding whether to retry.')
        }
        if (answer.ok !== true) throw new Error(`ComfyUI rejected the screenshot: ${answer.error ?? 'unknown error'}`)
        const value = answer.value ?? {}
        const dataUrl = typeof value.dataUrl === 'string' ? value.dataUrl : ''
        const comma = dataUrl.indexOf(',')
        if (!dataUrl.startsWith('data:image/png;base64,') || comma === -1) {
          throw new Error('The panel did not return a PNG. Update the plugin and reload the page so the panel learns the screenshot command.')
        }
        const bytes = Buffer.from(dataUrl.slice(comma + 1), 'base64')
        if (bytes.byteLength === 0) throw new Error('The panel returned an empty image')
        let directory = screenshotDirectory
        if (directory === null) {
          directory = mkdtemp(join(tmpdir(), 'dsh-comfyui-')).catch(error => {
            screenshotDirectory = null
            throw error
          })
          screenshotDirectory = directory
        }
        const file = join(await directory, `panel-${randomUUID()}.png`)
        const handle = await open(
          file,
          constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW || 0),
          0o600,
        )
        try {
          await handle.writeFile(bytes)
        } finally {
          await handle.close()
        }
        return {
          text: JSON.stringify({
            path: file,
            bytes: bytes.byteLength,
            width: value.width ?? null,
            height: value.height ?? null,
            hint: 'read_image on this path shows the graph as the panel renders it.',
          }, null, 2),
        }
      },
    }
  }

  async function objectInfo() {
    if (objectInfoCache.data !== null && Date.now() - objectInfoCache.at < 15_000) return objectInfoCache.data
    const response = await fetchJson('/object_info', 30000)
    if (response.ok !== true) throw new Error(`Could not load /object_info: ${response.error ?? `HTTP ${response.status}`}`)
    objectInfoCache.at = Date.now()
    objectInfoCache.data = response.data
    return objectInfoCache.data
  }
  
  function nodeInfoTool() {
    return {
      name: 'comfyui_node_info',
      description: 'Look up ComfyUI node classes: pass `type` for the exact class input/output schema, or `search` for matching class names. Also describes the frontend-only `Note` and `MarkdownNote` annotation nodes. Use it before comfyui_edit add_node to get the class_type and input names right.',
      parameters: {
        type: 'object',
        properties: {
          type: { type: 'string', description: 'Exact class_type, e.g. KSampler.' },
          search: { type: 'string', description: 'Case-insensitive substring to match class names.' },
          limit: { type: 'integer', minimum: 1, maximum: 100, description: 'Maximum matches for search (default 20).' },
        },
        additionalProperties: false,
      },
      output: textOutput(),
      async execute(args) {
        const wanted = typeof args?.type === 'string' ? args.type : ''
        if (wanted !== '' && Object.hasOwn(FRONTEND_NODE_INFO, wanted)) {
          const entry = FRONTEND_NODE_INFO[wanted]
          return {
            text: JSON.stringify({
              type: wanted,
              frontendOnly: entry.frontendOnly,
              category: entry.category,
              description: entry.description,
              input: entry.input,
              output: entry.output,
              output_name: entry.output_name,
            }, null, 2),
          }
        }
        const data = await objectInfo()
        if (wanted !== '') {
          const entry = Object.hasOwn(data, wanted) ? data[wanted] : undefined
          if (!isObject(entry)) throw new Error(`Unknown node type "${wanted}". Use search to find the right class_type.`)
          return {
            text: JSON.stringify({
              type: wanted,
              category: entry.category,
              description: entry.description,
              input: entry.input,
              output: entry.output,
              output_name: entry.output_name,
            }, null, 2),
          }
        }
        const needle = typeof args?.search === 'string' ? args.search.toLowerCase() : ''
        const allNames = [...new Set([...Object.keys(data), ...Object.keys(FRONTEND_NODE_INFO)])]
        const names = allNames
          .filter(name => needle === '' || name.toLowerCase().includes(needle))
          .slice(0, clamp(args?.limit ?? 20, 1, 100))
        return { text: JSON.stringify({ total: allNames.length, matches: names }, null, 2) }
      },
    }
  }
  
  // ── Saved workflows ─────────────────────────────────────────────────────
  // DSH mirrors the current canvas. Named workflows live in ComfyUI's user
  // directory and are shared by the editor, the panel and the session tools.

  /**
   * Validate an editor tab label.
   * @param {unknown} value - the requested name.
   * @returns {string} the trimmed name.
   */
  function workflowName(value) {
    if (typeof value !== 'string') throw new Error('name is required')
    const name = validWorkflowName(value)
    if (name === null) throw new Error('name must be 1-80 characters without control characters')
    return name
  }
  
  /**
   * Why historical DSH slots cannot be read, or null when the domain is open.
   * Call after a store read so an in-flight open is not reported as unavailable.
   * @returns {string | null}
   */
  function legacyStorageError() {
    if (store.backend === 'storage') return null
    return `Older DSH workflow slots are unavailable: ${store.reason ?? 'storage is not open'}`
  }
  
  /**
   * Read one historical DSH slot. Validates the stored graph and does not write the table.
   * A workflow supplied by the caller is ignored; the name selects the stored row.
   * @param {unknown} value - the slot name.
   * @returns {Promise<{name: string, workflow: any}>}
   */
  async function readLegacyWorkflow(value) {
    const name = workflowName(value)
    const record = await store.legacyWorkflow(name)
    const unavailable = legacyStorageError()
    if (unavailable !== null) throw new Error(unavailable)
    if (record == null) throw new Error(`No saved DSH workflow named "${name}".`)
    return { name, workflow: validateWorkflow(record.workflow) }
  }
  
  /**
   * Validate a name that may also name a file below ComfyUI's `workflows/`
   * directory. Slashes are allowed because a workflow file can live in a
   * subfolder; traversal, absolute paths, and backslashes never reach a URL.
   * @param {unknown} value - the requested name.
   * @returns {string} the trimmed name.
   */
  function loadableWorkflowName(value) {
    if (typeof value !== 'string') throw new Error('name is required')
    const name = value.trim()
    if (name.length === 0) throw new Error('name is required')
    if (/[\u0000-\u001f\u007f]/u.test(name)) throw new Error('name must not contain control characters')
    // ComfyUI unquotes a second time after its HTTP router decodes the path.
    if (/%[\da-f]{2}/iu.test(name)) throw new Error('name must not contain percent-encoded characters')
    if (name.includes('\\')) throw new Error('name must not contain a backslash')
    if (name.startsWith('/') || /^[a-zA-Z]:/u.test(name)) {
      throw new Error('name must be relative to ComfyUI\'s workflows directory')
    }
    if (name.split('/').some(segment => segment === '' || segment === '.' || segment === '..')) {
      throw new Error('name must not contain empty, "." or ".." path segments')
    }
    return name
  }
  
  /**
   * The `.json` workflows in ComfyUI's user data directory.
   * @returns {Promise<{ workflows: { name: string, size: number | null, modified: number | null }[], warning?: string }>}
   *   the readable files, or why they could not be read.
   */
  async function comfyuiWorkflows() {
    let response
    try {
      response = await fetchJson('/userdata?dir=workflows&recurse=true&full_info=true', 5000)
    } catch (error) {
      return { workflows: [], warning: `Could not list ComfyUI workflows: ${error instanceof Error ? error.message : String(error)}` }
    }
    // A user data directory that has never held a workflow has no `workflows/`
    // yet; ComfyUI answers 404, which its own workflow browser treats as empty.
    if (response.status === 404) return { workflows: [] }
    if (!response.ok) return { workflows: [], warning: `Could not list ComfyUI workflows: HTTP ${response.status}` }
    if (!Array.isArray(response.data)) {
      return { workflows: [], warning: 'Could not list ComfyUI workflows: the response was not an array' }
    }
    const workflows = []
    for (const entry of response.data) {
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue
      if (typeof entry.path !== 'string' || !entry.path.endsWith('.json') || entry.path === '.json') continue
      workflows.push({
        name: entry.path.slice(0, -'.json'.length),
        size: typeof entry.size === 'number' && Number.isFinite(entry.size) ? entry.size : null,
        modified: typeof entry.modified === 'number' && Number.isFinite(entry.modified) ? entry.modified : null,
      })
    }
    workflows.sort((left, right) => (right.modified ?? 0) - (left.modified ?? 0)
      || (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
    return { workflows }
  }
  
  /**
   * Read one UI workflow file from ComfyUI's user data directory.
   * @param {string} name - a loadable name below `workflows/`, without `.json`.
   * @returns {Promise<any>} the workflow object.
   */
  async function comfyuiWorkflow(name) {
    // `/userdata/{file}` matches one path segment and ComfyUI's own frontend
    // encodes the whole relative path, so a subfolder's slash travels as `%2F`
    // instead of becoming a route boundary.
    const path = `/userdata/${encodeURIComponent(`workflows/${name}.json`)}`
    let response
    try {
      response = await fetchJson(path, 15000)
    } catch (error) {
      throw new Error(`Could not read the ComfyUI workflow "${name}": ${error instanceof Error ? error.message : String(error)}`)
    }
    if (response.status === 404) {
      throw new Error(`No ComfyUI workflow named "${name}" under workflows/. Call comfyui_workflow_list to see the available names.`)
    }
    if (!response.ok) throw new Error(`Could not read the ComfyUI workflow "${name}": HTTP ${response.status}`)
    const workflow = response.data
    if (workflow === null || typeof workflow !== 'object' || Array.isArray(workflow) || !Array.isArray(workflow.nodes)) {
      throw new Error(`ComfyUI returned "${name}" as something other than a UI workflow (an object with a nodes array).`)
    }
    return workflow
  }
  
  /**
   * Directory that export/import paths resolve against.
   * @param {{ agent?: { session?: { header?: { cwd?: string } } } }} [exec] - tool execution context.
   * @returns {string} the session working directory, or the Host's cwd.
   */
  function sessionDirectory(exec) {
    const cwd = exec?.agent?.session?.header?.cwd
    return typeof cwd === 'string' && cwd.length > 0 ? cwd : process.cwd()
  }
  
  /**
   * @param {string} root - the session workspace root.
   * @param {string} [detail] - why the path was rejected.
   * @returns {Error} the boundary error.
   */
  function workspaceEscape(root, detail = '') {
    return new Error(`path must stay inside the session workspace (${root})${detail ? `; ${detail}` : ''}`)
  }

  /**
   * Resolve a path inside the session workspace.
   * Every existing component below the workspace root is checked with lstat so
   * a symlink cannot smuggle a read or write outside the workspace.
   * @param {string} value - the requested path.
   * @param {{ agent?: { session?: { header?: { cwd?: string } } } }} exec - tool execution context.
   * @param {boolean} [write] - create missing parent directories for an export.
   * @returns {Promise<{ root: string, target: string, base: string, resolved: string }>} the lexical and canonical locations.
   */
  async function resolveWorkspace(value, exec, write = false) {
    const root = resolve(sessionDirectory(exec))
    const target = resolve(root, value)
    const edge = relative(root, target)
    if (edge === '..' || edge.startsWith(`..${sep}`) || isAbsolute(edge)) throw workspaceEscape(root)
    const base = await realpath(root)
    const parts = edge === '' ? [] : edge.split(sep)
    let resolved = base
    for (let index = 0; index < parts.length; index++) {
      resolved = join(resolved, parts[index])
      let info
      try {
        info = await lstat(resolved)
      } catch (error) {
        if (/** @type {any} */ (error)?.code !== 'ENOENT') throw error
        if (!write || index === parts.length - 1) break
        try {
          await mkdir(resolved)
        } catch (mkdirError) {
          if (/** @type {any} */ (mkdirError)?.code !== 'EEXIST') throw mkdirError
        }
        info = await lstat(resolved)
      }
      if (info.isSymbolicLink()) throw workspaceEscape(root, 'symlinks are not allowed')
      if (index < parts.length - 1 && !info.isDirectory()) throw workspaceEscape(root)
    }
    return { root, target, base, resolved }
  }

  function defaultWorkflowName(label) {
    const safe = String(label).replace(/[^\p{L}\p{N}._ -]+/gu, '_').trim() || 'workflow'
    return `comfyui-${safe}.json`
  }

  function requestedWorkflowPath(value, label) {
    if (typeof value === 'string' && value.trim().length > 0) return value.trim()
    return defaultWorkflowName(label)
  }

  /**
   * Resolve a path inside the session workspace, rejecting symlinks below it.
   * @param {string} value - the requested path.
   * @param {{ agent?: { session?: { header?: { cwd?: string } } } }} exec - tool execution context.
   * @returns {Promise<string>} an absolute path inside the session workspace.
   */
  async function workspaceFile(value, exec) {
    return (await resolveWorkspace(value, exec)).target
  }

  /**
   * Resolve where an export should be written, defaulting inside the workspace.
   * @param {unknown} value - the requested `path`, if any.
   * @param {{ agent?: { session?: { header?: { cwd?: string } } } }} exec - tool execution context.
   * @param {string} label - fallback name for the default file.
   * @returns {Promise<string>} an absolute path inside the session workspace.
   */
  async function workflowFile(value, exec, label) {
    return workspaceFile(requestedWorkflowPath(value, label), exec)
  }
  
  /**
   * Save the UI graph alone. Never send prompts or session metadata to userdata.
   * @param {unknown} value - relative workflow name.
   * @param {object} workflow - ComfyUI UI graph.
   * @param {boolean} [overwrite] - allow a tool to replace an existing file.
   * @param {AbortSignal} [signal] - caller cancellation.
   * @returns {Promise<{name: string, replaced: boolean}>}
   */
  async function saveNamedWorkflow(value, workflow, overwrite, signal) {
    const name = loadableWorkflowName(typeof value === 'string' ? value.trim().replace(/\.json$/iu, '') : value)
    if (name.split('/').some(part => part.startsWith('.') || part.endsWith('.') || part !== part.trim() || /[:*?"<>|]/u.test(part))) {
      throw new Error('Invalid workflow filename. Choose a visible name without reserved characters.')
    }
    const file = `workflows/${name}.json`
    const body = JSON.stringify(validateWorkflow(workflow))
    if (Buffer.byteLength(body) > MAX_WORKFLOW_BYTES) throw new Error('Workflow file exceeds 12 MB')
    // ComfyUI checks for a collision before reading the body. Serialize panel
    // and tool writes so concurrent saves cannot both pass that check.
    const result = workflowWrites.then(async () => {
      const write = replace => fetchJson(`/userdata/${encodeURIComponent(file)}?overwrite=${replace}`, 15000, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal,
      })
      let response = await write(false)
      const replaced = response.status === 409
      if (replaced) {
        if (overwrite !== true) throw new Error('Workflow already exists. Choose another name.')
        response = await write(true)
      }
      if (!response.ok) throw new Error(`Could not save ComfyUI workflow "${name}": HTTP ${response.status}`)
      if (typeof response.data !== 'string' || response.data.replaceAll('\\', '/') !== file) {
        throw new Error(`ComfyUI did not confirm saving "${file}". Check the workflow list before retrying.`)
      }
      return { name, replaced }
    })
    workflowWrites = result.then(() => {}, () => {})
    return result
  }
  
  /**
   * Persistence of the session mirror, independent of ComfyUI's files.
   * @returns {{ backend: string, reason?: string | null }} the backend and, when persistence is off, why.
   */
  function persistence() {
    return { backend: store.backend, ...(store.reason === null ? {} : { reason: store.reason }) }
  }
  
  /**
   * Build the tool that saves this session's workflow under a name.
   * @param {string} sessionId - the session whose workflow is saved.
   * @returns {object} the tool definition.
   */
  function workflowSaveTool(sessionId) {
    return {
      name: 'comfyui_workflow_save',
      description: 'Save the synced canvas as a workflow file on the connected ComfyUI server.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Path relative to workflows/ without .json. Subfolders are allowed.' },
          overwrite: { type: 'boolean', description: 'Replace an existing file only when explicitly requested. Defaults to false.' },
        },
        required: ['name'],
        additionalProperties: false,
      },
      output: textOutput(),
      /**
       * @param {{ name?: unknown, overwrite?: boolean }} args
       * @param {{signal?: AbortSignal}} [exec]
       * @returns {Promise<{ text: string }>} the saved workflow facts.
       */
      async execute(args, exec) {
        const state = sessionStore.get(sessionId)
        if (state === undefined) {
          throw new Error('No ComfyUI workflow has synced in this session. Return to ComfyUI and wait for Connected.')
        }
        const { name, replaced } = await saveNamedWorkflow(args?.name, state.workflow, args?.overwrite, exec?.signal)
        if (validWorkflowName(name) !== null && sessionStore.get(sessionId) === state) sessionStore.rename(sessionId, name)
        return {
          text: JSON.stringify({
            saved: name,
            replaced,
            name,
            nodes: state.nodes,
            links: state.links,
            revision: state.revision,
          }, null, 2),
        }
      },
    }
  }
  
  /**
   * Build the tool that lists the workflows this session can load.
   * @param {string} sessionId - the session whose current workflow is flagged.
   * @returns {object} the tool definition.
   */
  function workflowListTool(sessionId) {
    return {
      name: 'comfyui_workflow_list',
      description: 'List up to 100 recently modified ComfyUI workflow files, marking the current workflow.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      output: textOutput(),
      /**
       * @returns {Promise<{ text: string }>} the ComfyUI files.
       */
      async execute() {
        const current = sessionStore.get(sessionId)?.name ?? null
        const files = await comfyuiWorkflows()
        const workflows = files.workflows.slice(0, 100).map(file => ({ ...file, current: file.name === current }))
        return {
          text: JSON.stringify({
            current,
            count: workflows.length,
            truncated: files.workflows.length > workflows.length,
            ...(files.warning === undefined ? {} : { warning: files.warning }),
            workflows,
          }, null, 2),
        }
      },
    }
  }
  
  /**
   * Build the tool that loads a workflow into this session's panel.
   * @param {string} sessionId - the session whose panel applies the load.
   * @returns {object} the tool definition.
   */
  function workflowLoadTool(sessionId) {
    return {
      name: 'comfyui_workflow_load',
      description: 'Load a ComfyUI workflow file into the open panel and sync it. Reuses an open draft tab and discards unsaved canvas changes.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'A name from comfyui_workflow_list.' },
        },
        required: ['name'],
        additionalProperties: false,
      },
      output: textOutput(),
      /**
       * @param {{ name?: unknown }} args - the workflow to load.
       * @param {{ signal?: AbortSignal }} [exec]
       * @returns {Promise<{ text: string }>} the loaded workflow facts.
       */
      async execute(args, exec) {
        const name = loadableWorkflowName(args?.name)
        const workflow = await comfyuiWorkflow(name)
        if (!commands.connected(sessionId)) {
          throw new Error('The ComfyUI editor is closed. Return to ComfyUI and retry.')
        }
        const state = sessionStore.get(sessionId)
        const id = randomUUID()
        // `name` rides along so the panel can load the graph into the tab that
        // already holds `workflows/<name>.json`. Without it the frontend opens a
        // temporary workflow beside that tab, and the sync that follows reports
        // its "Unsaved Workflow" label as a rename of the session's workflow.
        const answer = await commands.ask(
          sessionId,
          { id, kind: 'workflow', workflow, name, at: Date.now() },
          { timeoutMs: 20000, what: 'workflow load', signal: exec?.signal },
        )
        if (answer.state === 'unknown') {
          // The panel took the load but never confirmed it. Reporting a
          // rejection would invite a blind retry that could load it twice.
          return {
            text: JSON.stringify({
              id,
              sessionId,
              name,
              ok: false,
              state: 'unknown',
              retryable: false,
              error: answer.error ?? 'The workflow load result is unknown; check the editor before deciding whether to retry.',
            }, null, 2),
          }
        }
        if (answer.ok !== true) throw new Error(`ComfyUI rejected the workflow load: ${answer.error ?? 'unknown error'}`)
        const value = answer.value ?? {}
        // A page holding the previous client treats an unknown kind as an edit
        // with no operations and returns success; only a panel that ran the
        // load reports it.
        const loaded = Array.isArray(value.operations) && value.operations.some(operation => operation?.op === 'load_workflow')
        if (!loaded) {
          throw new Error('The panel did not confirm the workflow load. Hard-refresh the page so the panel learns the command, then retry.')
        }
        // The canvas now holds that workflow; the name follows it so a later
        // `comfyui_workflow_save` does not silently rename the session. A
        // ComfyUI file name can be longer than the session-name domain allows,
        // in which case only the editor's own name survives.
        const current = sessionStore.get(sessionId)
        const renamed = state !== undefined && current === state && validWorkflowName(name) !== null
        if (renamed) sessionStore.rename(sessionId, name)
        return {
          text: JSON.stringify({
            id,
            sessionId,
            name,
            nodes: value.nodes ?? workflow.nodes.length,
            links: value.links ?? workflow.links?.length ?? 0,
            revision: current?.revision ?? null,
            ...(renamed ? {} : { renamed: false }),
            ...(state !== undefined && current !== state
              ? { note: 'The session changed while the workflow load was confirming, so its name was left unchanged.' }
              : {}),
          }, null, 2),
        }
      },
    }
  }
  
  /**
   * Build the tool that switches the editor to another open tab.
   *
   * A switch loads that tab's own state, so it is the same graph the user sees
   * when they click the tab — not a re-read of the file, which may be older
   * than the unsaved edits the tab carries.
   * @param {string} sessionId - the session whose panel switches.
   * @returns {object} the tool definition.
   */
  function workflowSwitchTool(sessionId) {
    return {
      name: 'comfyui_workflow_switch',
      description: 'Switch this session\'s ComfyUI editor to another tab that is already open. Tabs come from `tabs` in comfyui_status; address one by `name`, or by `path` when two tabs share a label. A tab that is not open is an error — use comfyui_workflow_load to open a saved workflow. The graph this session mirrors follows the tab.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Label of an open tab, as comfyui_status reports it.' },
          path: { type: 'string', description: 'The tab\'s path from comfyui_status; exact, so it settles duplicate labels.' },
        },
        additionalProperties: false,
      },
      output: textOutput(),
      /**
       * @param {{ name?: unknown, path?: unknown }} args - the tab to switch to, by label or path.
       * @param {{ signal?: AbortSignal }} [exec]
       * @returns {Promise<{ text: string }>} the tab that is now active.
       */
      async execute(args, exec) {
        const target = tabTarget(args)
        const asked = await askPanel(sessionId, { kind: 'switch-tab', ...target }, 'tab switch', exec?.signal)
        if (asked.unknown !== undefined) return asked.unknown
        const { id, value } = asked
        if (typeof value.switched !== 'string' || typeof value.path !== 'string') {
          throw new Error('The panel did not confirm the tab switch. Hard-refresh the page so the panel learns the command, then retry.')
        }
        return {
          text: JSON.stringify({
            id,
            sessionId,
            name: value.switched,
            path: value.path,
            nodes: value.nodes ?? null,
            links: value.links ?? null,
            revision: sessionStore.get(sessionId)?.revision ?? null,
          }, null, 2),
        }
      },
    }
  }
  
  /**
   * Build the tool that closes one of the editor's tabs.
   *
   * Closing is the one destructive tab operation, so it demands two things the
   * model cannot supply on its own: `confirm: true`, which exists only after
   * the user asked for the close in the conversation, and — for a tab with
   * unsaved work — the user's answer to ComfyUI's own dialog, which decides
   * whether the tab is saved. The command returns as soon as that dialog is
   * open; the tab list in the next sync says what the user chose.
   * @param {string} sessionId - the session whose panel closes a tab.
   * @returns {object} the tool definition.
   */
  function workflowCloseTool(sessionId) {
    return {
      name: 'comfyui_workflow_close',
      description: 'Close one open tab in this session\'s ComfyUI editor. Only call this after the user has explicitly asked for that tab to be closed; pass confirm: true to say so. Address the tab by `name`, or by `path` when two tabs share a label. A tab with a file and unsaved changes opens ComfyUI\'s own save dialog and the user decides — this tool never chooses for them, and never force-closes. A temporary tab (no file) with unsaved changes is refused: only the user can decide to discard that work. The command returns while the dialog may still be open; comfyui_status shows the tabs that remain.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Label of an open tab, as comfyui_status reports it.' },
          path: { type: 'string', description: 'The tab\'s path from comfyui_status; exact, so it settles duplicate labels.' },
          confirm: { type: 'boolean', description: 'Set to true only when the user asked for this tab to be closed.' },
        },
        required: ['confirm'],
        additionalProperties: false,
      },
      output: textOutput(),
      /**
       * @param {{ name?: unknown, path?: unknown, confirm?: unknown }} args - the tab to close and the user's consent.
       * @param {{ signal?: AbortSignal }} [exec]
       * @returns {Promise<{ text: string }>} whether the tab closed or is waiting on the user.
       */
      async execute(args, exec) {
        const target = tabTarget(args)
        if (args?.confirm !== true) {
          throw new Error('Closing a tab needs confirm: true, and only after the user asked for it. Ask them first, then retry.')
        }
        const asked = await askPanel(sessionId, { kind: 'close-tab', ...target }, 'tab close', exec?.signal)
        if (asked.unknown !== undefined) return asked.unknown
        const { id, value } = asked
        if (typeof value.name !== 'string' || (value.status !== 'closed' && value.status !== 'awaiting-confirmation')) {
          throw new Error('The panel did not confirm the tab close. Hard-refresh the page so the panel learns the command, then retry.')
        }
        return {
          text: JSON.stringify({
            id,
            sessionId,
            name: value.name,
            path: value.path ?? null,
            status: value.status,
            ...(value.status === 'awaiting-confirmation'
              ? { note: 'ComfyUI is asking the user whether to save. The next comfyui_status shows whether the tab closed.' }
              : { remaining: Array.isArray(value.remaining) ? value.remaining : [] }),
          }, null, 2),
        }
      },
    }
  }
  
  /**
   * Validate a tab path from `comfyui_status`.
   *
   * A tab's path is its identity, so it is compared exactly. It is not a
   * filesystem path the Host joins anything onto, which is why the check is
   * about shape rather than containment.
   * @param {unknown} value - the reported path.
   * @returns {string} the trimmed path.
   */
  function tabPath(value) {
    if (typeof value !== 'string') throw new Error('path must be a string')
    const path = value.trim()
    if (path.length === 0 || path.length > 200) throw new Error('path must be 1-200 characters')
    if (/[\u0000-\u001f\u007f]/u.test(path)) throw new Error('path must not contain control characters')
    if (path.split('/').some(segment => segment === '' || segment === '.' || segment === '..')) {
      throw new Error('path must not contain empty, "." or ".." path segments')
    }
    return path
  }
  
  /**
   * Resolve which tab a command addresses.
   *
   * A label is what the user reads and what the model usually has; a path is
   * exact, and is the way out when two tabs share a label.
   * @param {{ name?: unknown, path?: unknown }} args - the tool arguments.
   * @returns {{ name: string | null, path: string | null }} the target.
   */
  function tabTarget(args) {
    const name = args?.name === undefined ? null : workflowName(args.name)
    const path = args?.path === undefined ? null : tabPath(args.path)
    if (name === null && path === null) throw new Error('name or path is required')
    return { name, path }
  }
  
  /**
   * Ask this session's panel to run one command and wait for its answer.
   *
   * Every tab command is the same round trip as a load: the panel is the only
   * side that can touch the editor, and a command that never arrives is an
   * error rather than a silent success.
   * @param {string} sessionId - the session whose panel runs the command.
   * @param {Record<string, unknown>} body - the command's `kind` and arguments.
   * @param {string} what - the operation's name, for the error messages.
   * @param {AbortSignal} [signal] - the tool cancellation signal.
   * @returns {Promise<{id: string, value: any, unknown?: { text: string }}>} the command id and what the panel answered, or a structured unknown result when the panel took the command but never confirmed it.
   */
  async function askPanel(sessionId, body, what, signal) {
    if (!commands.connected(sessionId)) {
      throw new Error('The ComfyUI editor is closed. Return to ComfyUI and retry.')
    }
    const id = randomUUID()
    const answer = await commands.ask(sessionId, { id, ...body, at: Date.now() }, { timeoutMs: 20000, what, signal })
    if (answer.state === 'unknown') {
      // Claimed but never confirmed: hand the caller a structured unknown
      // result instead of a rejection that reads like "it failed, retry".
      return {
        id,
        value: answer.value ?? {},
        unknown: {
          text: JSON.stringify({
            id,
            sessionId,
            ok: false,
            state: 'unknown',
            retryable: false,
            error: answer.error ?? `The ${what} result is unknown; check the editor before deciding whether to retry.`,
          }, null, 2),
        },
      }
    }
    if (answer.ok !== true) throw new Error(`ComfyUI rejected the ${what}: ${answer.error ?? 'unknown error'}`)
    return { id, value: answer.value ?? {} }
  }
  
  /**
   * Build the tool that exports a workflow to a file in the session workspace.
   * @param {string} sessionId - the session whose workflow may be exported.
   * @returns {object} the tool definition.
   */
  function workflowExportTool(sessionId) {
    return {
      name: 'comfyui_workflow_export',
      description: 'Write a ComfyUI UI workflow JSON file: the named saved workflow, or this session\'s workflow when no name is given. Returns the absolute path.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Saved workflow to write; omit for this session\'s workflow.' },
          path: { type: 'string', description: 'Path inside the session workspace; relative paths resolve there and paths outside it are rejected.' },
        },
        additionalProperties: false,
      },
      output: textOutput(),
      /**
       * @param {{ name?: unknown, path?: unknown }} args - the workflow name and output path.
       * @param {{ agent?: { session?: { header?: { cwd?: string } } } }} exec - tool execution context.
       * @returns {Promise<{ text: string }>} the written path and counts.
       */
      async execute(args, exec) {
        const name = args?.name === undefined ? null : loadableWorkflowName(args.name)
        let workflow
        let label
        let nodes
        let links
        if (name === null) {
          const state = sessionStore.get(sessionId)
          if (state === undefined) {
            throw new Error('No ComfyUI workflow has synced in this session. Return to ComfyUI and wait for Connected.')
          }
          workflow = state.workflow
          label = `session-${sessionId.slice(0, 8)}`
          nodes = state.nodes
          links = state.links
        } else {
          workflow = await comfyuiWorkflow(name)
          label = name
          nodes = workflow.nodes.length
          links = workflow.links?.length ?? 0
        }
        const { root, target, base, resolved } = await resolveWorkspace(requestedWorkflowPath(args?.path, label), exec, true)
        const text = `${JSON.stringify(workflow, null, 2)}\n`
        const parent = await realpath(dirname(resolved))
        const parentEdge = relative(base, parent)
        if (parentEdge === '..' || parentEdge.startsWith(`..${sep}`) || isAbsolute(parentEdge)) throw workspaceEscape(root)
        const handle = await open(
          resolved,
          constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | (constants.O_NOFOLLOW || 0),
          0o600,
        )
        try {
          await handle.writeFile(text)
        } finally {
          await handle.close()
        }
        return {
          text: JSON.stringify({
            path: target,
            bytes: Buffer.byteLength(text),
            nodes,
            links,
          }, null, 2),
        }
      },
    }
  }
  
  /**
   * Build the tool that checks a synced workflow or a ComfyUI file.
   * @param {string} sessionId - the session whose workflow is checked.
   */
  function workflowCheckTool(sessionId) {
    return {
      name: 'comfyui_workflow_check',
      description: 'Check the current or saved workflow for missing node types, model inputs, and input images in the input directory on the configured ComfyUI server. Reports checks that could not be verified.',
      parameters: {
        type: 'object',
        properties: { name: { type: 'string', description: 'Name from comfyui_workflow_list. Omit to check the synced canvas.' } },
        additionalProperties: false,
      },
      output: textOutput(),
      async execute(args, exec) {
        const graph = args?.name === undefined ? sessionStore.get(sessionId) : { workflow: await comfyuiWorkflow(loadableWorkflowName(args.name)) }
        if (graph == null) throw new Error('Sync the editor or choose a saved ComfyUI workflow.')
        const report = await checkDependencies(graph, exec?.signal)
        return { text: JSON.stringify(report, null, 2) }
      },
    }
  }
  
  function workflowImportTool() {
    return {
      name: 'comfyui_workflow_import',
      description: 'Import a workspace UI workflow JSON into the connected ComfyUI server and check its dependencies.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Path inside the session workspace; relative paths resolve there and paths outside it are rejected.' },
          name: { type: 'string', description: 'Path relative to workflows/ without .json. Defaults to the input filename stem.' },
          overwrite: { type: 'boolean', description: 'Replace an existing file only when explicitly requested. Defaults to false.' },
        },
        required: ['path'],
        additionalProperties: false,
      },
      output: textOutput(),
      /**
       * @param {{ path?: unknown, name?: unknown, overwrite?: boolean }} args - the input file and destination.
       * @param {{ signal?: AbortSignal, agent?: { session?: { header?: { cwd?: string } } } }} exec - tool execution context.
       * @returns {Promise<{ text: string }>} the imported workflow facts.
       */
      async execute(args, exec) {
        const requested = typeof args?.path === 'string' ? args.path.trim() : ''
        if (requested.length === 0) throw new Error('path is required')
        const { root, target, resolved } = await resolveWorkspace(requested, exec)
        let handle
        try {
          handle = await open(resolved, constants.O_RDONLY | (constants.O_NOFOLLOW || 0))
        } catch (error) {
          const code = /** @type {any} */ (error)?.code
          if (code === 'ENOENT' || code === 'EISDIR') throw new Error(`No file at ${target}`)
          if (code === 'ELOOP') throw workspaceEscape(root, 'symlinks are not allowed')
          throw error
        }
        let text
        try {
          const info = await handle.stat()
          if (!info.isFile()) throw new Error(`No file at ${target}`)
          if (info.size > MAX_WORKFLOW_BYTES) throw new Error(`Workflow file is larger than 12 MB: ${target}`)
          text = await handle.readFile('utf8')
        } finally {
          await handle.close()
        }
        let workflow
        try {
          workflow = JSON.parse(text)
        } catch {
          throw new Error(`Not JSON: ${target}`)
        }
        if (workflow === null || typeof workflow !== 'object' || Array.isArray(workflow) || !Array.isArray(workflow.nodes)) {
          throw new Error('Expected a ComfyUI UI workflow (an object with a nodes array), not an API prompt.')
        }
        const destination = args?.name ?? (/\.json$/iu.test(target) ? basename(target) : basename(target).replace(/\.[^.]+$/u, ''))
        const { name, replaced } = await saveNamedWorkflow(destination, workflow, args?.overwrite, exec?.signal)
        return {
          text: JSON.stringify({
            imported: name,
            path: target,
            nodes: workflow.nodes.length,
            links: workflow.links?.length ?? 0,
            replaced,
            dependencies: await checkDependencies({ workflow }, exec?.signal),
          }, null, 2),
        }
      },
    }
  }

  return {
    graphReadTool, editTool, screenshotTool, nodeInfoTool, objectInfo,
    workflowSaveTool, workflowListTool, workflowLoadTool, workflowSwitchTool, workflowCloseTool,
    workflowExportTool, workflowCheckTool, workflowImportTool,
    workflowName, legacyStorageError, readLegacyWorkflow, loadableWorkflowName,
    comfyuiWorkflows, comfyuiWorkflow, sessionDirectory, workspaceFile, workflowFile,
    saveNamedWorkflow, persistence, tabPath, tabTarget, askPanel,
  }
}
