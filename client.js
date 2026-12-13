// @ts-nocheck
(() => {
  // client/editor/access.js
  function frontendClientId(win, app) {
    const usable = (value) => typeof value === "string" && /^[0-9a-z]{8,64}$/i.test(value);
    if (usable(app?.api?.clientId)) return app.api.clientId;
    if (win === null || win === void 0) return null;
    try {
      if (usable(win.name)) return win.name;
      const stored = win.sessionStorage?.getItem("clientId");
      if (usable(stored)) return stored;
    } catch {
    }
    return null;
  }
  function panelApp(win) {
    const app = win?.comfyAPI?.app?.app;
    if (app === void 0 || app === null) return null;
    if (app.isGraphReady === false) return null;
    return app;
  }

  // client/editor/capabilities.js
  function getCapabilities(app) {
    const graph = app?.rootGraph ?? app?.graph;
    const canvas = app?.canvas?.canvas;
    const manager = app?.extensionManager?.workflow;
    return {
      graphRead: graph !== null && graph !== void 0 && typeof graph.serialize === "function",
      promptConversion: typeof app?.graphToPrompt === "function",
      workflowTabs: manager !== null && manager !== void 0,
      screenshot: canvas !== null && canvas !== void 0 && typeof canvas.toDataURL === "function",
      fitView: typeof app?.extensionManager?.command?.execute === "function",
      loadGraph: typeof app?.loadGraphData === "function"
    };
  }
  function isEditorReady(app) {
    if (app === null || app === void 0) return false;
    if (typeof app.isGraphReady === "function" && app.isGraphReady() !== true) return false;
    const caps = getCapabilities(app);
    return caps.graphRead === true;
  }

  // client/editor/names.js
  var UNSAVED_WORKFLOW = /^Unsaved Workflow(?: \(\d+\))?$/u;
  function workflowNameFromEditor(app) {
    const workflow = app?.extensionManager?.workflow?.activeWorkflow;
    const filename = typeof workflow?.filename === "string" ? workflow.filename : "";
    const base = filename.split(/[\\/]/).pop() ?? "";
    const name = base.replace(/\.json$/i, "").trim();
    if (name.length === 0 || UNSAVED_WORKFLOW.test(name)) return null;
    const path = workflow.path;
    if (typeof path === "string" && path.startsWith("workflows/") && path.endsWith(`/${name}.json`)) {
      return path.slice("workflows/".length, -5);
    }
    return name;
  }
  function openTabEntries(app) {
    const raw = app?.extensionManager?.workflow?.openWorkflows;
    const list = Array.isArray(raw) ? raw : Array.isArray(raw?.value) ? raw.value : [];
    return list.filter((workflow) => typeof workflow?.path === "string" && workflow.path.trim().length > 0);
  }
  function tabLabel(workflow) {
    const filename = typeof workflow?.filename === "string" ? workflow.filename : "";
    const base = filename.split(/[\\/]/).pop() ?? "";
    const label = base.replace(/\.json$/i, "").trim();
    return label.length > 0 ? label : null;
  }
  function readTabs(app) {
    const manager = app?.extensionManager?.workflow;
    return openTabEntries(app).map((workflow) => ({
      name: tabLabel(workflow),
      path: workflow.path,
      temporary: workflow?.isTemporary === true,
      modified: workflow?.isModified === true,
      active: typeof manager?.isActive === "function" ? manager.isActive(workflow) === true : false
    }));
  }
  function findTab(app, { name = null, path = null } = {}) {
    const entries = openTabEntries(app);
    const wantedPath = typeof path === "string" ? path.trim() : "";
    if (wantedPath.length > 0) {
      const byPath = entries.find((workflow) => workflow.path === wantedPath);
      if (byPath === void 0) throw new Error(`No open tab has the path "${wantedPath}"`);
      return byPath;
    }
    const wanted = typeof name === "string" ? name.trim() : "";
    const matches = entries.filter((workflow) => tabLabel(workflow) === wanted);
    if (matches.length === 0) {
      throw new Error(`No open tab is named "${wanted}"; read the tabs from the session's status first`);
    }
    if (matches.length > 1) {
      throw new Error(`More than one open tab is named "${wanted}"; address one by its path instead: ${matches.map((match) => match.path).join(", ")}`);
    }
    return matches[0];
  }
  function bindWorkflowLabel(app, name) {
    const workflow = app?.extensionManager?.workflow?.activeWorkflow;
    if (workflow === null || workflow === void 0) return false;
    if (typeof name !== "string" || name.length === 0) return false;
    workflow.filename = name.split("/").pop();
    workflow.path = `workflows/${name}.json`;
    return true;
  }
  async function workflowFileExists(win, name) {
    const api = win?.comfyAPI?.app?.app?.api ?? win?.comfyAPI?.api?.api;
    if (typeof api?.fetchApi !== "function") return false;
    try {
      const response = await api.fetchApi("/userdata?dir=workflows&recurse=true");
      if (response?.ok !== true) return false;
      const list = await response.json();
      return Array.isArray(list) && list.includes(`${name}.json`);
    } catch {
      return false;
    }
  }

  // client/editor/graph-ops.js
  function findNode(graph, id) {
    if (typeof graph.getNodeById === "function") return graph.getNodeById(id);
    const wanted = Number(id);
    return graph._nodes_by_id?.[id] ?? graph._nodes_by_id?.[wanted] ?? (Array.isArray(graph._nodes) ? graph._nodes.find((node) => Number(node.id) === wanted) : void 0);
  }
  function coerceWidgetValue(widget, value) {
    if (widget === void 0) return value;
    if (typeof widget.value === "number") {
      const number = typeof value === "number" ? value : Number(value);
      if (Number.isFinite(number)) return number;
    }
    if (typeof widget.value === "boolean") return value === true || value === "true";
    if (typeof widget.value === "string") return String(value);
    return value;
  }
  var MAX_VALUE_STRING = 240;
  var MAX_PROJECTED_ENTRIES = 64;
  function projectValue(value, depth = 0) {
    if (value === null || typeof value === "boolean") return value;
    if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
    if (typeof value === "string") return value.length > MAX_VALUE_STRING ? `${value.slice(0, MAX_VALUE_STRING)}\u2026` : value;
    if (depth >= 2) return "\u2026";
    if (Array.isArray(value)) return value.slice(0, MAX_PROJECTED_ENTRIES).map((item) => projectValue(item, depth + 1));
    if (typeof value === "object") {
      const out = /* @__PURE__ */ Object.create(null);
      for (const [key, item] of Object.entries(value).slice(0, MAX_PROJECTED_ENTRIES)) {
        if (key === "__proto__") continue;
        out[key] = projectValue(item, depth + 1);
      }
      return out;
    }
    return String(value);
  }
  function describeOperation(operation, result) {
    switch (operation?.op) {
      case "add_node":
        return `+${result?.type ?? operation.type ?? "?"} #${result?.id ?? "?"}`;
      case "remove_node":
        return `-${operation.id}`;
      case "set_widget":
        return `#${operation.id}.${operation.name}=${JSON.stringify(operation.value)}`;
      case "connect":
        return `#${operation.from?.id}:${operation.from?.output}\u2192#${operation.to?.id}.${operation.to?.input}`;
      case "disconnect":
        return `#${operation.to?.id}.${operation.to?.input} \xD7`;
      case "move_node": {
        const [x, y] = Array.isArray(result?.pos) ? result.pos : [];
        return `#${operation.id} @${x},${y}`;
      }
      default:
        return String(operation?.op ?? "?");
    }
  }
  function projectGraph(app) {
    const graph = app.rootGraph ?? app.graph;
    const nodes = Array.isArray(graph?._nodes) ? graph._nodes : [];
    const links = graph?.links instanceof Map ? graph.links : new Map(Object.entries(graph?.links ?? {}));
    const linkOf = (id) => links.get(id) ?? links.get(String(id));
    const projected = [];
    for (const node of nodes) {
      if (node === null || typeof node !== "object") continue;
      const id = Number(node.id);
      if (!Number.isSafeInteger(id) || typeof node.type !== "string") continue;
      const widgets = /* @__PURE__ */ Object.create(null);
      for (const widget of Array.isArray(node.widgets) ? node.widgets : []) {
        if (widget === null || typeof widget !== "object" || widget.value === void 0) continue;
        const name = typeof widget.name === "string" && widget.name.length > 0 ? widget.name : null;
        if (name === null || name === "__proto__") continue;
        widgets[name] = projectValue(widget.value);
      }
      const inputs = /* @__PURE__ */ Object.create(null);
      for (const input of Array.isArray(node.inputs) ? node.inputs : []) {
        if (input === null || typeof input !== "object") continue;
        if (input.link === null || input.link === void 0) continue;
        const link = linkOf(input.link);
        if (link === null || typeof link !== "object") continue;
        const originId = Number(link.origin_id);
        const originSlot = Number(link.origin_slot);
        if (!Number.isSafeInteger(originId) || !Number.isSafeInteger(originSlot)) continue;
        inputs[String(input.name)] = `${originId}:${originSlot}`;
      }
      const entry = { id, type: node.type, widgets, inputs };
      if (typeof node.title === "string" && node.title.length > 0 && node.title !== node.type) entry.title = node.title;
      if (node.mode === 2) entry.mode = "mute";
      else if (node.mode === 4) entry.mode = "bypass";
      projected.push(entry);
    }
    projected.sort((left, right) => left.id - right.id);
    const selected = Object.keys(app.canvas?.selected_nodes ?? {}).map(Number).filter(Number.isInteger);
    return {
      nodes: projected,
      linkCount: links.size,
      selection: selected
    };
  }
  function applyOperation({ graph, LiteGraph, app, operation }) {
    const op = operation?.op;
    if (op === "add_node") {
      const node2 = LiteGraph.createNode(operation.type);
      if (node2 === void 0 || node2 === null) throw new Error(`Unknown node type "${operation.type}"`);
      if (Array.isArray(operation.pos)) node2.pos = operation.pos;
      if (Number.isInteger(operation.id)) node2.id = operation.id;
      const widgets = Object.entries(operation.widgets ?? {});
      const requireWidget = (name) => {
        const widget = node2.widgets?.find((candidate) => candidate.name === name);
        if (widget === void 0) throw new Error(`Node ${node2.id} (${operation.type}) has no widget "${name}"`);
        return widget;
      };
      for (const [name] of widgets) requireWidget(name);
      graph.add(node2);
      if (findNode(graph, node2.id) !== node2) throw new Error(`ComfyUI did not add node ${node2.id} (${operation.type})`);
      for (const [name, value] of widgets) {
        const widget = requireWidget(name);
        widget.value = coerceWidgetValue(widget, value);
        widget.callback?.(widget.value, app?.canvas, node2);
      }
      graph.setDirtyCanvas?.(true, true);
      return { op, id: node2.id, type: node2.type };
    }
    const linking = op === "connect" || op === "disconnect";
    const targetId = linking && !Number.isInteger(operation.id) ? operation.to?.id : operation.id;
    const node = findNode(graph, targetId);
    if (node === void 0 || node === null) {
      throw new Error(linking ? `Target node ${targetId ?? "(missing)"} not found; ${op} needs "id" or "to.id"` : `Node ${operation.id} not found`);
    }
    if (op === "move_node") {
      const pos = operation.pos;
      if (!Array.isArray(pos) || pos.length < 2 || !Number.isFinite(Number(pos[0])) || !Number.isFinite(Number(pos[1]))) {
        throw new Error(`Node ${operation.id} needs "pos": [x, y]`);
      }
      node.pos = [Number(pos[0]), Number(pos[1])];
      graph.setDirtyCanvas?.(true, true);
      return { op, id: node.id, pos: node.pos };
    }
    if (op === "remove_node") {
      graph.remove(node);
      if (findNode(graph, node.id) != null) throw new Error(`ComfyUI did not remove node ${node.id}`);
      graph.setDirtyCanvas?.(true, true);
      return { op, id: operation.id };
    }
    if (op === "set_widget") {
      const widget = node.widgets?.find((candidate) => candidate.name === operation.name);
      if (widget === void 0) throw new Error(`Node ${operation.id} has no widget "${operation.name}"`);
      widget.value = coerceWidgetValue(widget, operation.value);
      widget.callback?.(widget.value, app?.canvas, node);
      return { op, id: operation.id, name: operation.name, value: widget.value };
    }
    if (op === "connect" || op === "disconnect") {
      const inputs = node.inputs ?? [];
      const slot = inputs.findIndex((input) => input.name === operation.to?.input);
      if (slot === -1) throw new Error(`Node ${node.id} has no input "${operation.to?.input}"`);
      if (op === "connect") {
        const source = findNode(graph, operation.from?.id);
        if (source === void 0 || source === null) throw new Error(`Source node ${operation.from?.id} not found`);
        const output = operation.from?.output ?? 0;
        if (typeof source.connect !== "function") throw new Error(`Source node ${source.id} cannot connect outputs`);
        const accepted = source.connect(output, node, slot);
        const connectedSlot = node.inputs?.findIndex((input) => input.name === operation.to?.input);
        const linkId = node.inputs?.[connectedSlot]?.link;
        const links = graph.links;
        const link = linkId == null ? void 0 : links?.get?.(linkId) ?? links?.get?.(String(linkId)) ?? links?.[linkId];
        if (!accepted || link == null || String(link.origin_id) !== String(source.id) || link.origin_slot !== output || String(link.target_id) !== String(node.id) || link.target_slot !== connectedSlot) {
          throw new Error(`ComfyUI did not connect ${source.id}:${output} to ${node.id}.${operation.to?.input}`);
        }
        return { op, from: operation.from, to: { id: node.id, input: operation.to?.input }, slot: connectedSlot };
      }
      if (typeof node.disconnectInput === "function") node.disconnectInput(slot);
      else if (inputs[slot]?.link !== null && inputs[slot]?.link !== void 0) graph.removeLink(inputs[slot].link);
      if (node.inputs?.find((input) => input.name === operation.to?.input)?.link != null) {
        throw new Error(`ComfyUI did not disconnect ${node.id}.${operation.to?.input}`);
      }
      graph.setDirtyCanvas?.(true, true);
      return { op, id: node.id, input: operation.to?.input };
    }
    throw new Error(`Unknown operation "${op}"`);
  }

  // client/editor/layout.js
  var FIT_COMMAND = "Comfy.Canvas.FitView";
  function visibleRect(canvas) {
    const ds = canvas?.ds;
    const element = canvas?.canvas;
    const width = element?.clientWidth ?? 0;
    const height = element?.clientHeight ?? 0;
    if (ds === null || ds === void 0 || width <= 0 || height <= 0) return null;
    const scale = Number(ds.scale) > 0 ? Number(ds.scale) : 1;
    const offsetX = Number(ds.offset?.[0]);
    const offsetY = Number(ds.offset?.[1]);
    if (!Number.isFinite(offsetX) || !Number.isFinite(offsetY)) return null;
    return {
      width,
      height,
      scale,
      left: -offsetX,
      top: -offsetY,
      right: width / scale - offsetX,
      bottom: height / scale - offsetY
    };
  }
  function nodeBounds(graph) {
    const nodes = Array.isArray(graph?._nodes) ? graph._nodes : [];
    const at = (pair, index) => pair !== null && pair !== void 0 ? Number(pair[index]) : Number.NaN;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const node of nodes) {
      const x = at(node?.pos, 0);
      const y = at(node?.pos, 1);
      const w = at(node?.size, 0);
      const h = at(node?.size, 1);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) continue;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x + w);
      maxY = Math.max(maxY, y + h);
    }
    if (!Number.isFinite(minX) || maxX <= minX || maxY <= minY) return null;
    return { minX, minY, maxX, maxY };
  }
  function viewShowsAll(app) {
    const view = visibleRect(app?.canvas);
    const bounds = nodeBounds(app?.rootGraph ?? app?.graph);
    if (view === null || bounds === null) return false;
    const margin = (view.right - view.left) * 0.02;
    return bounds.minX >= view.left + margin && bounds.maxX <= view.right - margin && bounds.minY >= view.top + margin && bounds.maxY <= view.bottom - margin;
  }
  async function fitCanvas(app) {
    if (nodeBounds(app?.rootGraph ?? app?.graph) === null) return false;
    const command = app?.extensionManager?.command;
    if (typeof command?.execute === "function") {
      try {
        await command.execute(FIT_COMMAND);
        return true;
      } catch {
      }
    }
    return fitCanvasByBounds(app);
  }
  function fitCanvasByBounds(app) {
    const canvas = app?.canvas;
    const ds = canvas?.ds;
    const view = visibleRect(canvas);
    const bounds = nodeBounds(app?.rootGraph ?? app?.graph);
    if (ds === null || ds === void 0 || view === null || bounds === null) return false;
    const graphWidth = bounds.maxX - bounds.minX;
    const graphHeight = bounds.maxY - bounds.minY;
    const scale = Math.min(view.width / graphWidth, view.height / graphHeight) * 0.9;
    ds.scale = Math.max(ds.min_scale ?? 0.1, Math.min(ds.max_scale ?? 10, scale));
    const centerX = (bounds.minX + bounds.maxX) / 2;
    const centerY = (bounds.minY + bounds.maxY) / 2;
    ds.offset = [
      view.width / (2 * ds.scale) - centerX,
      view.height / (2 * ds.scale) - centerY
    ];
    canvas.setDirty?.(true, true);
    return true;
  }
  var FRAME_SETTLE_MS = 700;
  async function frameGraphNow(app) {
    await fitCanvas(app);
    return fitCanvasByBounds(app);
  }
  async function frameLoadedGraph(app, options = {}) {
    const settleMs = Number.isFinite(options.settleMs) ? options.settleMs : FRAME_SETTLE_MS;
    const graph = () => app?.rootGraph ?? app?.graph;
    if (nodeBounds(graph()) === null) return false;
    if (!viewShowsAll(app)) await frameGraphNow(app);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, settleMs));
      if (nodeBounds(graph()) === null) return false;
      if (viewShowsAll(app)) return true;
      await frameGraphNow(app);
    }
    return viewShowsAll(app);
  }
  function flashNodes(app, ids) {
    if (ids === void 0 || ids.size === 0) return;
    const canvas = app.canvas;
    if (canvas === null || canvas === void 0 || typeof canvas.setDirty !== "function") return;
    const previous = canvas.onDrawForeground;
    const until = Date.now() + 1600;
    canvas.onDrawForeground = function drawEditHighlight(ctx, graph) {
      if (typeof previous === "function") previous.call(this, ctx, graph);
      if (Date.now() > until) {
        canvas.onDrawForeground = previous;
        return;
      }
      const scale = this.ds?.scale ?? 1;
      ctx.save();
      ctx.strokeStyle = "rgba(96, 165, 250, .95)";
      ctx.lineWidth = 3 / scale;
      for (const node of Array.isArray(graph?._nodes) ? graph._nodes : []) {
        if (!ids.has(Number(node.id))) continue;
        const x = Number(node.pos?.[0]);
        const y = Number(node.pos?.[1]);
        const w = Number(node.size?.[0]);
        const h = Number(node.size?.[1]);
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) continue;
        const pad = 5 / scale;
        ctx.strokeRect(x - pad, y - pad, w + pad * 2, h + pad * 2);
      }
      ctx.restore();
      this.setDirty(true, false);
    };
    canvas.setDirty(true, true);
  }

  // client/editor/state.js
  function captureEditorState(app) {
    const tracker = app?.extensionManager?.workflow?.activeWorkflow?.changeTracker;
    try {
      if (typeof tracker?.captureCanvasState === "function") tracker.captureCanvasState();
      else if (typeof tracker?.checkState === "function") tracker.checkState();
    } catch {
    }
  }

  // client/editor/screenshot.js
  function captureGraph(app) {
    const canvas = app?.canvas?.canvas;
    if (canvas === void 0 || canvas === null || typeof canvas.toDataURL !== "function") {
      throw new Error("The editor canvas is not ready; if ComfyUI is stopped, start it from the panel and retry");
    }
    let dataUrl = canvas.toDataURL("image/png");
    if (typeof dataUrl !== "string" || !dataUrl.startsWith("data:image/png")) {
      throw new Error("The editor canvas refused to serialize as PNG");
    }
    const budget = 9e5;
    let width = canvas.width;
    let height = canvas.height;
    let source = canvas;
    while (dataUrl.length > budget && width > 1 && height > 1 && typeof document !== "undefined" && typeof document.createElement === "function") {
      const copy = document.createElement("canvas");
      width = Math.max(1, Math.round(width / 2));
      height = Math.max(1, Math.round(height / 2));
      copy.width = width;
      copy.height = height;
      copy.getContext("2d")?.drawImage(source, 0, 0, width, height);
      const next = copy.toDataURL("image/png");
      if (typeof next !== "string" || !next.startsWith("data:image/png") || next.length >= dataUrl.length) break;
      dataUrl = next;
      source = copy;
    }
    if (dataUrl.length > budget) {
      throw new Error("The screenshot is too large for the command channel; zoom out and retry");
    }
    return { kind: "screenshot", dataUrl, width, height };
  }

  // client/editor/tabs.js
  var STATE_URL = "/api/comfyui/state";
  async function refreshWorkflowFiles(app) {
    await app?.extensionManager?.workflow?.syncWorkflows?.();
  }
  async function applyWorkflowGraph(app, workflow, target = null) {
    if (workflow === null || typeof workflow !== "object" || Array.isArray(workflow) || !Array.isArray(workflow.nodes)) {
      throw new Error("The saved workflow is not a ComfyUI UI workflow");
    }
    if (typeof app?.loadGraphData !== "function") {
      throw new Error("This ComfyUI frontend cannot load a workflow; reload the panel");
    }
    await app.loadGraphData(workflow, true, false, target);
    const graph = app.rootGraphOrUndefined ?? app.rootGraph ?? app.graph;
    graph?.setDirtyCanvas?.(true, true);
    const links = graph?.links instanceof Map ? graph.links.size : Object.keys(graph?.links ?? {}).length;
    return { nodes: graph?._nodes?.length ?? workflow.nodes.length, links };
  }
  function fileWorkflow(app, name) {
    if (typeof name !== "string" || name.length === 0) return null;
    const manager = app?.extensionManager?.workflow;
    if (typeof manager?.getWorkflowByPath !== "function") return null;
    return manager.getWorkflowByPath(`workflows/${name}.json`) ?? null;
  }
  function isDraftTab(workflow) {
    if (workflow === null || workflow === void 0) return false;
    if (workflow.isTemporary === true) return true;
    const label = tabLabel(workflow);
    return label !== null && UNSAVED_WORKFLOW.test(label);
  }
  function hasUnsavedWorkflow(app) {
    const active = app?.extensionManager?.workflow?.activeWorkflow;
    if (active?.isModified === true || openTabEntries(app).some((tab) => tab.isModified === true)) return true;
    return isDraftTab(active) && (app.rootGraph ?? app.graph)?._nodes?.length > 0;
  }
  var BLANK_WORKFLOW = {
    last_node_id: 0,
    last_link_id: 0,
    nodes: [],
    links: [],
    groups: [],
    config: {},
    extra: {},
    version: 0.4
  };
  function blankWorkflowGraph(win) {
    const source = win?.comfyAPI?.defaultGraph?.blankGraph;
    const candidate = source !== null && typeof source === "object" && !Array.isArray(source) ? source : BLANK_WORKFLOW;
    let copy;
    try {
      copy = JSON.parse(JSON.stringify(candidate));
    } catch {
      copy = JSON.parse(JSON.stringify(BLANK_WORKFLOW));
    }
    if (!Array.isArray(copy.nodes) || copy.nodes.length !== 0) copy = JSON.parse(JSON.stringify(BLANK_WORKFLOW));
    if (!Array.isArray(copy.links)) copy.links = [];
    return copy;
  }
  function liveNodeCount(app) {
    const graph = app?.rootGraphOrUndefined ?? app?.rootGraph ?? app?.graph;
    const nodes = graph?._nodes;
    return Array.isArray(nodes) ? nodes.length : null;
  }
  function sessionCanvasAction(known, summary) {
    if (known === true) return "restore";
    if (summary?.found === false) return "blank";
    if (summary?.found === true && summary.nodes === 0) return "blank";
    return "occupied";
  }
  async function readSessionMirror(sessionId) {
    if (typeof sessionId !== "string" || sessionId.length === 0) return null;
    try {
      const response = await fetch(`${STATE_URL}?sessionId=${encodeURIComponent(sessionId)}`, { cache: "no-store" });
      if (!response.ok) return null;
      const body = await response.json();
      if (body?.ok !== true) return null;
      return {
        found: body.found === true,
        nodes: typeof body.nodes === "number" ? body.nodes : null
      };
    } catch {
      return null;
    }
  }
  async function showOpenTab(app, tab) {
    if (app == null || tab == null) return false;
    if (!openTabEntries(app).includes(tab)) return false;
    const manager = app.extensionManager?.workflow;
    if (typeof manager?.isActive === "function" && manager.isActive(tab) === true) return true;
    await activateTab(app, tab);
    return typeof manager?.isActive !== "function" || manager.isActive(tab) === true;
  }
  async function closeIdleTab(app, tab, current) {
    if (tab == null || tab === current || tab.isModified === true) return;
    const manager = app?.extensionManager?.workflow;
    if (typeof manager?.closeWorkflow !== "function") return;
    if (typeof manager.isActive === "function" && manager.isActive(tab) === true) return;
    try {
      await manager.closeWorkflow(tab);
    } catch {
    }
  }
  async function openBlankTab(app, graph) {
    const workflow = graph ?? blankWorkflowGraph(null);
    if (!Array.isArray(workflow?.nodes) || workflow.nodes.length !== 0) {
      throw new Error("The blank workflow is not empty");
    }
    const manager = app?.extensionManager?.workflow;
    const previous = manager?.activeWorkflow ?? null;
    let backup = null;
    const live = app?.rootGraph ?? app?.graph;
    if (typeof live?.serialize === "function") {
      try {
        backup = JSON.parse(JSON.stringify(live.serialize()));
      } catch {
        backup = null;
      }
    }
    if (backup == null) {
      const state = previous?.activeState ?? previous?.initialState ?? null;
      if (state !== null && typeof state === "object") {
        try {
          backup = JSON.parse(JSON.stringify(state));
        } catch {
          backup = null;
        }
      }
    }
    const restore = async () => {
      if (previous != null && backup != null) {
        try {
          await applyWorkflowGraph(app, backup, previous);
        } catch {
        }
      }
    };
    let loaded;
    try {
      const managerCreate = manager?.createNewTemporary;
      const target = typeof managerCreate === "function" ? managerCreate.call(manager, void 0, workflow) : null;
      loaded = await applyWorkflowGraph(app, workflow, target ?? null);
    } catch (error) {
      await restore();
      throw error;
    }
    const nodes = liveNodeCount(app);
    const active = manager?.activeWorkflow ?? null;
    const previousKept = previous == null || openTabEntries(app).includes(previous);
    const openedNew = previous == null || active != null && active !== previous;
    if (nodes !== 0 || loaded.nodes !== 0 || !previousKept || !openedNew) {
      await restore();
      throw new Error(nodes !== 0 || loaded.nodes !== 0 ? "The new tab is not an empty graph" : "The current tab could not be kept");
    }
    return { previous, active, nodes: 0 };
  }
  async function adoptSessionCanvas(app, { sessionId, from, tabs, blank }) {
    const manager = app?.extensionManager?.workflow;
    const active = manager?.activeWorkflow ?? null;
    if (typeof from === "string" && from.length > 0 && from !== sessionId && active != null) tabs.set(from, active);
    const known = tabs.get(sessionId);
    try {
      if (known != null && openTabEntries(app).includes(known)) {
        if (await showOpenTab(app, known) !== true) throw new Error("The session tab did not become active");
        return { action: "restore", tab: known, nodes: liveNodeCount(app) ?? 0 };
      }
      const opened = await openBlankTab(app, blank ?? blankWorkflowGraph(null));
      if (opened.active != null) tabs.set(sessionId, opened.active);
      return { action: "blank", tab: opened.active, nodes: 0 };
    } catch (error) {
      const back = typeof from === "string" ? tabs.get(from) : null;
      if (back != null) await showOpenTab(app, back).catch(() => {
      });
      throw error;
    }
  }
  function namedOpenTab(app, name) {
    if (typeof name !== "string" || name.length === 0) return null;
    const matches = openTabEntries(app).filter((workflow) => tabLabel(workflow) === name);
    return matches.length === 1 ? matches[0] : null;
  }
  function loadTarget(app, name) {
    const file = fileWorkflow(app, name);
    if (file !== null && file !== void 0) return file;
    const named = namedOpenTab(app, name);
    if (named !== null) return named;
    const active = app?.extensionManager?.workflow?.activeWorkflow ?? null;
    if (isDraftTab(active)) return active;
    return null;
  }
  async function closeReplacedDraft(app, previous, target) {
    if (previous === null || previous === void 0 || previous === target) return;
    if (!isDraftTab(previous) || previous.isModified === true) return;
    if (typeof previous.path === "string" && previous.path === target?.path) return;
    const manager = app?.extensionManager?.workflow;
    if (typeof manager?.isActive === "function" && manager.isActive(previous) === true) return;
    if (typeof manager?.closeWorkflow !== "function") return;
    try {
      await manager.closeWorkflow(previous);
    } catch {
    }
  }
  async function loadWorkflow(app, workflow, { fit, sync, name = null }) {
    if (name && !fileWorkflow(app, name)) await refreshWorkflowFiles(app);
    const previous = app?.extensionManager?.workflow?.activeWorkflow ?? null;
    const target = loadTarget(app, name);
    const value = await applyWorkflowGraph(app, workflow, target);
    await closeReplacedDraft(app, previous, target);
    await fit(app).catch(() => {
    });
    if (!await sync()) {
      throw new Error("The workflow loaded, but the Host did not receive it; retry Sync");
    }
    return { applied: 1, nodes: value.nodes, links: value.links, operations: [{ op: "load_workflow" }] };
  }
  async function activateTab(app, workflow) {
    if (workflow?.isLoaded !== true && typeof workflow?.load === "function") await workflow.load();
    const state = workflow?.activeState ?? workflow?.initialState;
    if (state === null || state === void 0) throw new Error("That tab has no graph to load");
    return applyWorkflowGraph(app, JSON.parse(JSON.stringify(state)), workflow);
  }
  async function switchTab(app, target, { fit, sync }) {
    const workflow = findTab(app, target);
    const value = await activateTab(app, workflow);
    await fit(app).catch(() => {
    });
    if (!await sync()) throw new Error("The tab switched, but the Host did not receive it; retry Sync");
    return { switched: tabLabel(workflow) ?? workflow.path, path: workflow.path, nodes: value.nodes, links: value.links };
  }
  async function closeTab(app, target, { sync }) {
    const workflow = findTab(app, target);
    const label = tabLabel(workflow) ?? workflow.path;
    if (workflow.isModified === true) {
      if (workflow.isTemporary === true) {
        throw new Error(`The tab "${label}" has unsaved changes and no file to save them to; ask the user to close it in ComfyUI, or save it as a workflow first`);
      }
      const dialog = app?.extensionManager?.dialog;
      const manager = app?.extensionManager?.workflow;
      if (typeof dialog?.confirm !== "function" || typeof manager?.saveWorkflow !== "function") {
        throw new Error("This ComfyUI frontend cannot ask whether to save; close the tab in its own UI");
      }
      void closeModifiedTab(app, workflow, { dialog, sync }).catch((error) => {
        console.error("dsh-comfyui: closing the tab failed", error);
      });
      return { status: "awaiting-confirmation", name: label, path: workflow.path };
    }
    await performClose(app, workflow, { sync });
    return { status: "closed", name: label, path: workflow.path, remaining: readTabs(app).map((tab) => tab.name) };
  }
  async function closeModifiedTab(app, workflow, { dialog, sync }) {
    const manager = app?.extensionManager?.workflow;
    const label = tabLabel(workflow) ?? workflow.path;
    const answer = await dialog.confirm({
      title: "Close a workflow",
      message: `"${label}" has unsaved changes.`,
      type: "dirtyClose",
      itemList: [workflow.path],
      denyLabel: "Close without saving"
    });
    if (answer !== true && answer !== false) return;
    if (answer === true) {
      try {
        await manager.saveWorkflow(workflow);
      } catch (error) {
        console.error("dsh-comfyui: the workflow did not save, so its tab stays open", error);
        return;
      }
    }
    await performClose(app, workflow, { sync });
  }
  async function performClose(app, workflow, { sync }) {
    const manager = app?.extensionManager?.workflow;
    if (typeof manager?.closeWorkflow !== "function") {
      throw new Error("This ComfyUI frontend cannot close a tab; reload the panel");
    }
    const active = typeof manager.isActive === "function" && manager.isActive(workflow) === true;
    if (active) {
      const neighbour = openTabEntries(app).find((entry) => entry !== workflow);
      if (neighbour !== void 0) await activateTab(app, neighbour);
      else if (typeof app?.loadGraphData === "function") await app.loadGraphData();
    }
    manager.closeWorkflow(workflow);
    if (!await sync()) throw new Error("The tab closed, but the Host did not receive it; retry Sync");
  }

  // client/editor/transaction.js
  var EditBatchError = class extends Error {
    /** @param {EditReceipt} receipt */
    constructor(receipt) {
      const failure = receipt.failed;
      super([
        failure === null ? null : `Edit at index ${failure.index} failed: ${failure.error}`,
        receipt.syncError
      ].filter(Boolean).join(". "));
      this.receipt = receipt;
    }
  };
  var WorkflowChangedError = class extends Error {
    constructor(message = "The active graph changed after it was read.") {
      super(message);
      this.code = "WORKFLOW_CHANGED";
      this.retryable = false;
    }
  };
  var AtomicSnapshotUnavailableError = class extends Error {
    constructor(message = "Atomic edit refused: the editor could not snapshot the canvas, so nothing was changed.") {
      super(message);
      this.code = "ATOMIC_SNAPSHOT_UNAVAILABLE";
      this.retryable = false;
    }
  };
  function liveGraphSignature(app) {
    const graph = app?.rootGraph ?? app?.graph;
    if (graph === void 0 || graph === null || typeof graph.serialize !== "function") {
      throw new Error("ComfyUI graph is not ready");
    }
    const workflow = JSON.parse(JSON.stringify(graph.serialize()));
    if (workflow.extra !== null && typeof workflow.extra === "object" && !Array.isArray(workflow.extra)) {
      delete workflow.extra.ds;
      if (Object.keys(workflow.extra).length === 0) delete workflow.extra;
    }
    return JSON.stringify(workflow);
  }
  function activeTabIdFromApp(app) {
    const active = readTabs(app).find((tab) => tab.active === true);
    return typeof active?.path === "string" && active.path.length > 0 ? active.path : null;
  }
  function assertEditTarget(app, command, connectionId) {
    const targetConnectionId = typeof command?.targetConnectionId === "string" ? command.targetConnectionId : "";
    if (targetConnectionId.length > 0 && connectionId !== targetConnectionId) {
      throw new WorkflowChangedError();
    }
    const targetTabId = typeof command?.targetTabId === "string" ? command.targetTabId : "";
    if (targetTabId.length > 0 && activeTabIdFromApp(app) !== targetTabId) {
      throw new WorkflowChangedError();
    }
    const targetGraphSignature = typeof command?.targetGraphSignature === "string" ? command.targetGraphSignature : "";
    if (targetGraphSignature.length > 0 && liveGraphSignature(app) !== targetGraphSignature) {
      throw new WorkflowChangedError();
    }
  }
  function executeOperations(app, operations, liteGraph) {
    const graph = app.rootGraph ?? app.graph;
    if (graph === void 0 || graph === null || liteGraph == null) throw new Error("ComfyUI graph is not ready");
    const applied = [];
    const touched = /* @__PURE__ */ new Set();
    const parts = [];
    let failed = null;
    for (const [index, operation] of operations.entries()) {
      let result;
      try {
        result = applyOperation({ graph, LiteGraph: liteGraph, app, operation });
      } catch (error) {
        failed = { index, op: operation?.op ?? null, error: error instanceof Error ? error.message : String(error) };
        break;
      }
      applied.push(result);
      const ids = [operation?.id, result?.id, operation?.to?.id, operation?.from?.id];
      for (const id of ids) if (Number.isSafeInteger(Number(id))) touched.add(Number(id));
      parts.push(describeOperation(operation, result));
    }
    return {
      applied,
      failed,
      touched,
      parts,
      nodes: graph._nodes?.length ?? 0,
      links: graph.links?.size ?? Object.keys(graph.links ?? {}).length
    };
  }
  function finalizeEditorState(app, { applied, parts, touched, onApplied }) {
    const graph = app.rootGraph ?? app.graph;
    try {
      graph?.setDirtyCanvas?.(true, true);
      if (applied.length > 0) captureEditorState(app);
      if (parts.length > 0) onApplied?.(parts.join(" \xB7 "), touched);
    } catch {
    }
  }
  async function synchronizeResult(receipt, sync) {
    const unconfirmed = "The Host did not confirm the updated graph. Check the editor before retrying the edit";
    try {
      const revision = await sync();
      if (Number.isSafeInteger(revision)) receipt.revision = revision;
      else {
        receipt.syncError = unconfirmed;
        receipt.state = "sync_unconfirmed";
      }
    } catch (error) {
      receipt.syncError = `${unconfirmed} (${error instanceof Error ? error.message : String(error)})`;
      receipt.state = "sync_unconfirmed";
    }
    return receipt;
  }
  async function restoreEditSnapshot(app, snapshot) {
    const expected = JSON.stringify((() => {
      const copy = JSON.parse(JSON.stringify(snapshot));
      if (copy.extra !== null && typeof copy.extra === "object" && !Array.isArray(copy.extra)) {
        delete copy.extra.ds;
        if (Object.keys(copy.extra).length === 0) delete copy.extra;
      }
      return copy;
    })());
    try {
      const active = app?.extensionManager?.workflow?.activeWorkflow ?? null;
      await applyWorkflowGraph(app, snapshot, active);
      captureEditorState(app);
      return liveGraphSignature(app) === expected;
    } catch {
      return false;
    }
  }
  async function applyEdits(app, operations, { liteGraph, sync, onApplied, atomic = false }) {
    const graph = app.rootGraph ?? app.graph;
    if (graph === void 0 || graph === null || liteGraph == null) throw new Error("ComfyUI graph is not ready");
    let snapshot = null;
    if (atomic === true) {
      if (typeof graph.serialize !== "function") throw new AtomicSnapshotUnavailableError();
      try {
        snapshot = JSON.parse(JSON.stringify(graph.serialize()));
      } catch {
        snapshot = null;
      }
      if (snapshot === null) throw new AtomicSnapshotUnavailableError();
    }
    const batch = executeOperations(app, operations, liteGraph);
    if (batch.failed !== null && atomic === true) {
      const receipt2 = {
        applied: 0,
        nodes: batch.nodes,
        links: batch.links,
        operations: [],
        failed: batch.failed,
        revision: null,
        syncError: null,
        state: "rollback_failed"
      };
      if (snapshot !== null) {
        const restored = await restoreEditSnapshot(app, snapshot);
        if (restored) {
          receipt2.state = "rolled_back";
          receipt2.nodes = graph._nodes?.length ?? receipt2.nodes;
          receipt2.links = graph.links?.size ?? Object.keys(graph.links ?? {}).length;
          await synchronizeResult(receipt2, sync);
          throw new EditBatchError(receipt2);
        }
      }
      finalizeEditorState(app, { applied: batch.applied, parts: batch.parts, touched: batch.touched, onApplied });
      receipt2.applied = batch.applied.length;
      receipt2.operations = batch.applied;
      receipt2.nodes = graph._nodes?.length ?? receipt2.nodes;
      receipt2.links = graph.links?.size ?? Object.keys(graph.links ?? {}).length;
      await synchronizeResult(receipt2, sync);
      throw new EditBatchError(receipt2);
    }
    finalizeEditorState(app, { applied: batch.applied, parts: batch.parts, touched: batch.touched, onApplied });
    const receipt = {
      applied: batch.applied.length,
      nodes: graph._nodes?.length ?? batch.nodes,
      links: graph.links?.size ?? Object.keys(graph.links ?? {}).length,
      operations: batch.applied,
      failed: batch.failed,
      revision: null,
      syncError: null,
      state: batch.failed === null ? "completed" : "partial"
    };
    await synchronizeResult(receipt, sync);
    if (batch.failed !== null || receipt.syncError !== null) throw new EditBatchError(receipt);
    return receipt;
  }

  // client/editor/events.js
  function isBlob(value) {
    if (value === null || typeof value !== "object") return false;
    if (typeof value.size !== "number" || typeof value.type !== "string" || typeof value.slice !== "function") return false;
    const tag = Object.prototype.toString.call(value);
    return tag === "[object Blob]" || tag === "[object File]";
  }
  function readPreview(payload) {
    const id = (value) => typeof value === "string" && value.length > 0 ? value : Number.isSafeInteger(value) ? String(value) : null;
    if (isBlob(payload)) return { blob: payload, nodeId: null, promptId: null };
    if (payload === null || typeof payload !== "object") return null;
    if (!isBlob(payload.blob)) return null;
    return {
      blob: payload.blob,
      nodeId: id(payload.nodeId) ?? id(payload.node_id),
      promptId: id(payload.promptId) ?? id(payload.prompt_id)
    };
  }
  function progressSummary(payload) {
    const nodes = payload?.nodes;
    if (nodes === null || typeof nodes !== "object") return null;
    const candidates = [];
    for (const [id, entry] of Object.entries(nodes)) {
      if (entry === null || typeof entry !== "object") continue;
      const value = Number(entry.value);
      const max = Number(entry.max);
      if (!Number.isFinite(value) || !Number.isFinite(max) || max <= 0) continue;
      candidates.push({ node: String(id), value, max, running: entry.state === "running" });
    }
    if (candidates.length === 0) return null;
    const running = candidates.filter((candidate) => candidate.running);
    const pool = running.length > 0 ? running : candidates;
    pool.sort((left, right) => Number(left.node) - Number(right.node) || left.node.localeCompare(right.node));
    const chosen = pool[0];
    return { node: chosen.node, value: chosen.value, max: chosen.max };
  }
  function outputFiles(data) {
    const output = data?.output;
    if (output === null || typeof output !== "object") return [];
    const files = [];
    for (const entry of Object.values(output)) {
      if (!Array.isArray(entry)) continue;
      for (const item of entry) {
        if (typeof item?.filename === "string" && item.filename !== "") files.push(item.filename);
      }
    }
    return files.slice(0, 8);
  }
  function emptyRun() {
    return {
      status: null,
      promptId: null,
      node: null,
      value: null,
      max: null,
      startedAt: null,
      files: [],
      preview: null,
      cancel: "none"
    };
  }
  function applyRunEvent(run, event, now = Date.now()) {
    const base = run ?? emptyRun();
    switch (event?.kind) {
      case "execution_start":
        return { ...emptyRun(), status: "running", promptId: event.promptId ?? null, startedAt: now };
      case "executing": {
        if (event.node === null || event.node === void 0) return base;
        const sameNode = base.node === event.node;
        return {
          ...base,
          status: "running",
          promptId: event.promptId ?? base.promptId,
          node: event.node,
          value: sameNode ? base.value : null,
          max: sameNode ? base.max : null,
          startedAt: typeof base.startedAt === "number" ? base.startedAt : now
        };
      }
      case "progress":
      case "progress_state":
        return {
          ...base,
          status: "running",
          promptId: event.promptId ?? base.promptId,
          node: event.node ?? base.node,
          value: typeof event.value === "number" ? event.value : base.value,
          max: typeof event.max === "number" ? event.max : base.max,
          startedAt: typeof base.startedAt === "number" ? base.startedAt : now
        };
      case "executed": {
        const files = Array.isArray(event.files) ? event.files : [];
        const merged = files.length === 0 ? base.files : [.../* @__PURE__ */ new Set([...base.files, ...files])];
        return {
          ...base,
          promptId: event.promptId ?? base.promptId,
          node: event.node ?? base.node,
          files: merged.slice(-8)
        };
      }
      case "execution_success":
        return {
          ...base,
          status: "success",
          promptId: event.promptId ?? base.promptId,
          value: null,
          max: null,
          preview: null,
          cancel: "none"
        };
      case "execution_error":
        return {
          ...base,
          status: "error",
          promptId: event.promptId ?? base.promptId,
          error: event.error ?? null,
          preview: null,
          cancel: "none"
        };
      case "execution_interrupted":
        return {
          ...base,
          status: "interrupted",
          promptId: event.promptId ?? base.promptId,
          preview: null,
          cancel: "none"
        };
      case "preview": {
        const preview = readPreview(event.preview);
        if (preview === null) return base;
        return { ...base, preview, promptId: preview.promptId ?? base.promptId };
      }
      case "cancel":
        if (base.status !== "running") return base;
        return { ...base, cancel: event.state === "busy" ? "busy" : event.state === "failed" ? "failed" : "none" };
      default:
        return base;
    }
  }
  function runLabel(run, t, now = Date.now()) {
    if (run === null || run === void 0) return "";
    if (run.cancel === "failed") return t("runCancelFailed");
    if (run.status === "queued") return t("queued");
    if (run.status === "running") {
      const parts = [];
      if (run.node !== null && run.node !== void 0 && String(run.node) !== "") {
        parts.push(t("runNode").replace("{{node}}", String(run.node)));
      }
      if (typeof run.value === "number" && typeof run.max === "number" && run.max > 0) {
        parts.push(`${run.value}/${run.max}`);
      }
      if (typeof run.startedAt === "number" && Number.isFinite(run.startedAt)) {
        const seconds = Math.max(0, Math.floor((now - run.startedAt) / 1e3));
        parts.push(t("runSeconds").replace("{{seconds}}", String(seconds)));
      }
      return parts.join(" \xB7 ");
    }
    if (run.status === "error") return t("runFailed");
    if (run.status === "interrupted") return t("runInterrupted");
    return "";
  }
  function cancelLabel(run, t) {
    return run?.cancel === "busy" ? t("runCancelling") : t("runCancel");
  }
  var REPLACEABLE_RELAY_KINDS = /* @__PURE__ */ new Set(["progress", "status", "executing"]);
  function offerRelayEvent(box, event) {
    const pending = box.pending;
    if (pending !== null && pending.kind === event.kind && REPLACEABLE_RELAY_KINDS.has(event.kind)) {
      box.pending = event;
      return null;
    }
    if (pending !== null) {
      box.pending = event;
      return pending;
    }
    box.pending = event;
    return null;
  }
  var PANEL_EVENTS = [
    "status",
    "execution_start",
    "execution_cached",
    "executing",
    "progress",
    "executed",
    "execution_success",
    "execution_error",
    "execution_interrupted"
  ];
  var LOCAL_EVENTS = ["progress_state"];
  var PREVIEW_EVENTS = ["b_preview", "b_preview_with_metadata"];
  function mapApiEvent(kind, detail) {
    const data = detail !== null && typeof detail === "object" ? detail : {};
    const promptId = typeof data.prompt_id === "string" ? data.prompt_id : null;
    const node = typeof data.node === "string" ? data.node : null;
    switch (kind) {
      case "status":
        return { kind, queueRemaining: data?.exec_info?.queue_remaining ?? null };
      case "executing":
        return { kind, promptId, node: typeof detail === "string" ? detail : node };
      case "progress":
        return { kind, promptId, node, value: data.value ?? null, max: data.max ?? null };
      case "progress_state": {
        const summary = progressSummary(data);
        if (summary === null) return null;
        return { kind, promptId, node: summary.node, value: summary.value, max: summary.max };
      }
      case "executed":
        return { kind, promptId, node, files: outputFiles(data) };
      case "execution_error":
        return {
          kind,
          promptId,
          node: typeof data.node_id === "string" || Number.isSafeInteger(data.node_id) ? String(data.node_id) : node,
          error: typeof data.exception_message === "string" ? data.exception_message : typeof data.exception_type === "string" ? data.exception_type : "execution error"
        };
      case "execution_start":
      case "execution_cached":
      case "execution_success":
      case "execution_interrupted":
        return { kind, promptId };
      default:
        return null;
    }
  }
  function relayEditorEvents(api, { applyEvent, postEvent }) {
    const listeners = [];
    const listen = (kind, listener) => {
      try {
        api.addEventListener(kind, listener);
        listeners.push([kind, listener]);
      } catch {
      }
    };
    for (const kind of PANEL_EVENTS) {
      listen(kind, (event) => {
        const mapped = mapApiEvent(kind, event?.detail);
        if (mapped === null) return;
        applyEvent(mapped);
        postEvent(mapped);
      });
    }
    for (const kind of LOCAL_EVENTS) {
      listen(kind, (event) => {
        const mapped = mapApiEvent(kind, event?.detail);
        if (mapped !== null) applyEvent(mapped);
      });
    }
    for (const kind of PREVIEW_EVENTS) {
      listen(kind, (event) => {
        const preview = readPreview(event?.detail);
        if (preview !== null) applyEvent({ kind: "preview", preview });
      });
    }
    return () => {
      for (const [kind, listener] of listeners) {
        try {
          api.removeEventListener(kind, listener);
        } catch {
        }
      }
    };
  }

  // client/editor/adapter.js
  function createEditorAdapter(app, win, hooks = {}) {
    const disposers = [];
    const graphOf = () => app.rootGraph ?? app.graph;
    const adapter = {
      // --- read ---------------------------------------------------------------
      isReady: () => isEditorReady(app),
      getCapabilities: () => getCapabilities(app),
      /**
       * UI workflow, selection, name, and projection for one Host push / tool read.
       * @returns {{ workflow: any, selection: number[], name: string | null, project: any, tabs: any[] }}
       */
      readSnapshot: () => {
        const graph = graphOf();
        if (graph === null || graph === void 0 || typeof graph.serialize !== "function") {
          throw new Error("ComfyUI graph is not ready");
        }
        return {
          workflow: JSON.parse(JSON.stringify(graph.serialize())),
          selection: Object.keys(app.canvas?.selected_nodes ?? {}).map(Number).filter(Number.isInteger),
          name: workflowNameFromEditor(app),
          project: projectGraph(app),
          tabs: readTabs(app)
        };
      },
      getPrompt: () => {
        if (typeof app?.graphToPrompt !== "function") {
          throw new Error("This ComfyUI frontend cannot convert the graph to a prompt");
        }
        return app.graphToPrompt();
      },
      getTabs: () => readTabs(app),
      // --- modify -------------------------------------------------------------
      /**
       * Apply one LiteGraph operation on the live canvas.
       * Prefer `applyEdits` / command batches for Host-driven edits.
       */
      applyOperation: (operation) => {
        const liteGraph = hooks.liteGraph ?? /** @type {any} */
        win?.LiteGraph ?? /** @type {any} */
        globalThis.LiteGraph;
        return applyOperation({ graph: graphOf(), LiteGraph: liteGraph, app, operation });
      },
      /**
       * Apply an edit batch with the same protection as the Host command path.
       * @param {any[]} operations
       * @param {{ atomic?: boolean, liteGraph?: any, sync?: () => Promise<number | null>, onApplied?: Function }} [options]
       */
      applyEdits: (operations, options = {}) => {
        const liteGraph = options.liteGraph ?? hooks.liteGraph ?? /** @type {any} */
        win?.LiteGraph ?? /** @type {any} */
        globalThis.LiteGraph;
        const sync = options.sync ?? hooks.sync;
        if (typeof sync !== "function") throw new Error("EditorAdapter.applyEdits needs a sync hook");
        const onApplied = options.onApplied ?? hooks.onApplied;
        return applyEdits(app, operations, {
          liteGraph,
          sync: (
            /** @type {() => Promise<number | null>} */
            sync
          ),
          onApplied: onApplied ? (summary, touched) => {
            onApplied(summary, touched);
          } : void 0,
          atomic: options.atomic === true
        });
      },
      restoreSnapshot: (snapshot) => restoreEditSnapshot(app, snapshot),
      loadWorkflow: (workflow, options = {}) => {
        const sync = options.sync ?? hooks.sync;
        if (typeof sync !== "function") throw new Error("EditorAdapter.loadWorkflow needs a sync hook");
        return loadWorkflow(app, workflow, {
          fit: options.fit ?? (() => frameLoadedGraph(app)),
          sync: async () => Boolean(await sync()),
          name: options.name ?? null
        });
      },
      switchTab: (target, options = {}) => {
        const sync = options.sync ?? hooks.sync;
        if (typeof sync !== "function") throw new Error("EditorAdapter.switchTab needs a sync hook");
        return switchTab(app, target, {
          fit: options.fit ?? (() => frameLoadedGraph(app)),
          sync: async () => Boolean(await sync())
        });
      },
      closeTab: (target, options = {}) => {
        const sync = options.sync ?? hooks.sync;
        if (typeof sync !== "function") throw new Error("EditorAdapter.closeTab needs a sync hook");
        return closeTab(app, target, {
          sync: async () => Boolean(await sync())
        });
      },
      // --- helpers ------------------------------------------------------------
      captureEditorState: () => captureEditorState(app),
      captureScreenshot: () => captureGraph(app),
      fitCanvas: () => fitCanvas(app),
      frameLoadedGraph: (options) => frameLoadedGraph(app, options),
      flashNodes: (ids) => flashNodes(app, ids),
      /**
       * Subscribe to ComfyUI API events. Returns an unsubscribe function.
       * @param {{ applyEvent?: Function, postEvent?: Function }} [handlers]
       */
      subscribeEvents: (handlers = {}) => {
        const api = app?.api;
        if (api === null || api === void 0) return () => {
        };
        const dispose = relayEditorEvents(api, {
          applyEvent: handlers.applyEvent ?? hooks.applyEvent ?? (() => {
          }),
          postEvent: handlers.postEvent ?? hooks.postEvent ?? (() => {
          })
        });
        disposers.push(dispose);
        return dispose;
      },
      dispose: () => {
        while (disposers.length > 0) {
          try {
            disposers.pop()?.();
          } catch {
          }
        }
      },
      // --- legacy sync view (createSync) --------------------------------------
      graph: () => graphOf(),
      serialize: () => graphOf().serialize(),
      selection: () => Object.keys(app.canvas?.selected_nodes ?? {}).map(Number).filter(Number.isInteger),
      name: () => workflowNameFromEditor(app),
      tabs: () => readTabs(app),
      clientId: () => frontendClientId(win, app),
      project: () => projectGraph(app),
      toPrompt: () => app.graphToPrompt(),
      // --- escape hatches used by the panel while it migrates -----------------
      /** @deprecated Prefer adapter methods; exposed for command wiring. */
      app: () => app,
      win: () => win,
      liveGraphSignature: () => liveGraphSignature(app),
      activeTabId: () => activeTabIdFromApp(app),
      assertEditTarget: (command, connectionId) => assertEditTarget(app, command, connectionId),
      executeOperations: (operations, liteGraph) => executeOperations(app, operations, liteGraph),
      finalizeEditorState: (batch) => finalizeEditorState(app, batch),
      synchronizeResult: (receipt, sync) => synchronizeResult(receipt, sync),
      applyWorkflowGraph: (workflow, target) => applyWorkflowGraph(app, workflow, target)
    };
    return adapter;
  }

  // client/bridge/sync.js
  function createSync({
    sessionId,
    editor,
    post,
    now,
    onPost,
    bridgeError,
    allow,
    connectionId,
    debounceMs = 400,
    snapshotRetries = 3,
    setTimer = (fn, ms) => setTimeout(fn, ms),
    clearTimer = (handle) => clearTimeout(handle)
  }) {
    let revision = 0;
    let pushSeq = 0;
    let lastJson = "";
    let lastTabsJson = "";
    let lastClientId = null;
    let lastEditorName;
    let lastHostName;
    let displayName = null;
    let lastNodes = 0;
    let lastLinks = 0;
    let lastTabs = 0;
    let lastAt = 0;
    let owedToHost = false;
    let confirmedEditor = false;
    let catchUpScheduled = false;
    let catchUpRunning = false;
    let generation = 0;
    let latest = Promise.resolve({ posted: false });
    let debounceHandle = null;
    let debounceWait = null;
    function snapshot() {
      return { revision, name: displayName, nodes: lastNodes, links: lastLinks, tabs: lastTabs, at: lastAt };
    }
    function reset() {
      lastJson = "";
      lastTabsJson = "";
      lastEditorName = void 0;
      lastHostName = void 0;
    }
    function adopt(name) {
      lastEditorName = name;
    }
    function normalizeWorkflow(workflow) {
      if (workflow?.extra !== null && typeof workflow?.extra === "object" && !Array.isArray(workflow.extra)) {
        delete workflow.extra.ds;
        if (Object.keys(workflow.extra).length === 0) delete workflow.extra;
      }
      return workflow;
    }
    async function captureConsistent(view) {
      const attempts = Math.max(1, snapshotRetries);
      let last = null;
      for (let attempt = 0; attempt < attempts; attempt++) {
        const tabBefore = typeof view.activeTabId === "function" ? view.activeTabId() : null;
        const workflow = normalizeWorkflow(JSON.parse(JSON.stringify(view.serialize())));
        const sigBefore = JSON.stringify(workflow);
        const selection = view.selection();
        const editorName = view.name();
        const tabs = view.tabs();
        const tabsJson = JSON.stringify(tabs);
        const clientId = view.clientId();
        let semantic = null;
        try {
          semantic = view.project();
        } catch {
        }
        let prompt = null;
        try {
          const converted = await view.toPrompt();
          prompt = converted?.output ?? null;
        } catch {
        }
        const tabAfter = typeof view.activeTabId === "function" ? view.activeTabId() : null;
        const afterWorkflow = normalizeWorkflow(JSON.parse(JSON.stringify(view.serialize())));
        const sigAfter = JSON.stringify(afterWorkflow);
        const json = `${sigBefore}|${selection.join(",")}`;
        last = { workflow, prompt, selection, editorName, tabs, clientId, semantic, json, tabsJson, attempts: attempt + 1 };
        if (tabBefore === tabAfter && sigBefore === sigAfter) return last;
      }
      return last;
    }
    function clearDebounce() {
      if (debounceHandle !== null) {
        clearTimer(debounceHandle);
        debounceHandle = null;
      }
    }
    function hasPendingChange() {
      const view = editor();
      if (view === null || view === void 0) return false;
      const graph = view.graph();
      if (graph === null || graph === void 0 || typeof graph.serialize !== "function") return false;
      const clientId = view.clientId();
      if (clientId !== lastClientId) return true;
      const workflow = normalizeWorkflow(JSON.parse(JSON.stringify(view.serialize())));
      const selection = view.selection();
      const json = `${JSON.stringify(workflow)}|${selection.join(",")}`;
      const editorName = view.name();
      const tabsJson = JSON.stringify(view.tabs());
      const firstSync = lastEditorName === void 0;
      const renamed = firstSync ? editorName !== null : lastEditorName !== editorName;
      return json !== lastJson || renamed || tabsJson !== lastTabsJson;
    }
    function dropDebounce(result) {
      clearDebounce();
      if (debounceWait === null) return;
      const waiter = debounceWait;
      debounceWait = null;
      waiter.resolve(result);
    }
    async function push(force = false) {
      if (sessionId === void 0 || sessionId === null) return { posted: false, ...snapshot() };
      if (allow?.() === false) {
        const held = { posted: false, held: true, ...snapshot() };
        dropDebounce(held);
        return held;
      }
      if (force || debounceMs <= 0) {
        clearDebounce();
        if (debounceWait !== null) {
          const waiter = debounceWait;
          debounceWait = null;
          const run = pushOnce(force);
          run.then(waiter.resolve, waiter.reject);
          return run;
        }
        return pushOnce(force);
      }
      if (!hasPendingChange()) return { posted: false, ...snapshot() };
      return scheduleDebounced();
    }
    function scheduleDebounced() {
      if (debounceWait !== null) {
        clearDebounce();
        debounceHandle = setTimer(() => {
          void fireDebounce();
        }, debounceMs);
        return debounceWait.promise;
      }
      let resolve = () => {
      };
      let reject = () => {
      };
      const promise = new Promise((res, rej) => {
        resolve = res;
        reject = rej;
      });
      debounceWait = { promise, resolve, reject };
      debounceHandle = setTimer(() => {
        void fireDebounce();
      }, debounceMs);
      return promise;
    }
    async function fireDebounce() {
      debounceHandle = null;
      const waiter = debounceWait;
      debounceWait = null;
      if (waiter === null) return;
      if (allow?.() === false) {
        waiter.resolve({ posted: false, held: true, ...snapshot() });
        return;
      }
      try {
        waiter.resolve(await pushOnce(false));
      } catch (error) {
        waiter.reject(error);
      }
    }
    async function pushOnce(force) {
      const view = editor();
      if (view === null || view === void 0) throw new Error(bridgeError?.() ?? "The editor is not ready");
      const graph = view.graph();
      if (graph === null || graph === void 0 || typeof graph.serialize !== "function") {
        throw new Error(bridgeError?.() ?? "The editor is not ready");
      }
      const clientId = view.clientId();
      if (clientId !== lastClientId) {
        lastClientId = clientId;
        force = true;
      }
      const workflowPeek = normalizeWorkflow(JSON.parse(JSON.stringify(view.serialize())));
      const selectionPeek = view.selection();
      const jsonPeek = `${JSON.stringify(workflowPeek)}|${selectionPeek.join(",")}`;
      const editorNamePeek = view.name();
      const tabsPeek = view.tabs();
      const tabsJsonPeek = JSON.stringify(tabsPeek);
      const firstSync = lastEditorName === void 0;
      const renamedPeek = firstSync ? editorNamePeek !== null : lastEditorName !== editorNamePeek;
      if (!force && jsonPeek === lastJson && !renamedPeek && tabsJsonPeek === lastTabsJson) {
        return { posted: false, ...snapshot() };
      }
      const started = ++generation;
      const pushedAt = now() * 1e3 + pushSeq % 1e3;
      pushSeq += 1;
      let finish = () => {
      };
      let fail = () => {
      };
      const run = new Promise((resolve, reject) => {
        finish = resolve;
        fail = reject;
      });
      latest = run;
      const latestView = async (hostRevision = null) => ({ ...await latest, hostRevision });
      void send().then(finish, fail);
      return run;
      async function send() {
        const captured = await captureConsistent(view);
        let { workflow, prompt, selection, editorName, tabs, clientId: capturedClientId, semantic, json, tabsJson } = captured;
        if (capturedClientId !== lastClientId) lastClientId = capturedClientId;
        const renamed = lastEditorName === void 0 ? editorName !== null : lastEditorName !== editorName;
        if (!force && json === lastJson && !renamed && tabsJson === lastTabsJson) {
          return { posted: false, ...snapshot() };
        }
        if (started !== generation) return latestView();
        lastJson = json;
        lastTabsJson = tabsJson;
        onPost?.();
        revision += 1;
        const nodes = Array.isArray(workflow.nodes) ? workflow.nodes.length : 0;
        const links = Array.isArray(workflow.links) ? workflow.links.length : 0;
        try {
          const syncConnectionId = typeof connectionId === "function" ? connectionId() : connectionId;
          const saved = await post({
            sessionId,
            workflow,
            prompt,
            semantic,
            revision,
            clientId: capturedClientId,
            file: editorName,
            pushedAt,
            tabs,
            ...typeof syncConnectionId === "string" && syncConnectionId.length > 0 ? { connectionId: syncConnectionId } : {},
            ...renamed && editorName !== null ? { name: editorName } : {}
          });
          const savedRevision = Number.isSafeInteger(saved?.revision) ? saved.revision : null;
          const hostRevision = saved?.accepted === true ? savedRevision : null;
          if (started !== generation) return latestView(hostRevision);
          if (saved?.accepted === false) {
            if (saved?.reason === "not_editor") {
              owedToHost = true;
              if (confirmedEditor && !catchUpRunning) scheduleCatchUp();
              return {
                posted: true,
                accepted: false,
                reason: "not_editor",
                revision,
                hostRevision: null,
                name: displayName,
                nodes,
                links,
                tabs: lastTabs,
                at: lastAt,
                adoptName: null,
                snapshotAttempts: captured.attempts
              };
            }
            throw new Error("The Host already received a newer workflow snapshot");
          }
          revision = Math.max(revision, savedRevision ?? revision);
          lastEditorName = editorName;
          const hostName = typeof saved?.name === "string" && saved.name.length > 0 ? saved.name : null;
          const hostRenamed = lastHostName !== hostName;
          lastHostName = hostName;
          if (saved !== null && saved !== void 0) displayName = hostName;
          lastNodes = nodes;
          lastLinks = links;
          lastTabs = tabs.length;
          lastAt = now();
          owedToHost = false;
          return {
            posted: true,
            revision,
            hostRevision,
            name: displayName,
            nodes,
            links,
            tabs: lastTabs,
            at: lastAt,
            adoptName: hostRenamed && hostName !== null && hostName !== editorName ? hostName : null,
            snapshotAttempts: captured.attempts
          };
        } catch (error) {
          if (started !== generation) return latestView();
          lastJson = "";
          throw error;
        }
      }
    }
    function settled() {
      if (debounceWait !== null) return debounceWait.promise.then(() => latest);
      return latest;
    }
    function scheduleCatchUp() {
      if (catchUpScheduled || catchUpRunning || !owedToHost || !confirmedEditor) return;
      catchUpScheduled = true;
      queueMicrotask(() => {
        void runCatchUp();
      });
    }
    async function runCatchUp() {
      catchUpScheduled = false;
      if (!owedToHost || !confirmedEditor || catchUpRunning) return;
      catchUpRunning = true;
      try {
        await push(true);
      } catch {
      } finally {
        catchUpRunning = false;
      }
    }
    function setEditing(isEditor) {
      confirmedEditor = isEditor === true;
      if (confirmedEditor && owedToHost) scheduleCatchUp();
    }
    function owesHost() {
      return owedToHost;
    }
    return { push, snapshot, reset, adopt, settled, setEditing, owesHost };
  }

  // client/bridge/receipts.js
  var COMMAND_RECEIPT_TTL_MS = 5 * 6e4;
  function unacceptedReceipts(cache, now, ttlMs) {
    const pending = [];
    for (const [id, entry] of [...cache.entries()].sort((a, b) => a[1].at - b[1].at)) {
      if (now - entry.at > ttlMs) {
        cache.delete(id);
        continue;
      }
      if (entry.accepted !== true) pending.push(entry.payload);
    }
    return pending;
  }
  async function flushCommandReceipts(cache, post, now = Date.now(), ttlMs = COMMAND_RECEIPT_TTL_MS) {
    let accepted = 0;
    for (const payload of unacceptedReceipts(cache, now, ttlMs)) {
      let ok = false;
      try {
        ok = await post(payload) === true;
      } catch {
        ok = false;
      }
      if (!ok) continue;
      const entry = cache.get(payload.id);
      if (entry !== void 0) entry.accepted = true;
      accepted += 1;
    }
    return accepted;
  }

  // client/main.js
  window.__ModuleLoader__.load({
    id: "dsh-comfyui-panel",
    /**
     * @param {(id: string) => any} require - the loader's dependency resolver, not
     *   the CommonJS global: React arrives as a dependency, not an installed module.
     */
    factory(require2) {
      const load = require2;
      const React = load("react");
      const h = React.createElement;
      const { useCallback, useEffect, useLayoutEffect, useRef, useState } = React;
      const NS = "dshComfyUI";
      const PANEL_KEY = "comfyui";
      const PANEL_URL = "/comfyui/";
      const DESK_URL = "/api/comfyui/desk";
      const DESK_CHAT_URL = "/api/comfyui/desk/chat";
      const DESK_TRANSCRIPT_URL = "/api/comfyui/desk/transcript";
      const INTERRUPT_URL = `${PANEL_URL}interrupt`;
      const CANCEL_FALLBACK_MS = 1e4;
      const STATE_URL2 = "/api/comfyui/state";
      const EVENT_URL = "/api/comfyui/events";
      const COMMAND_POLL_URL = "/api/comfyui/commands/poll";
      const COMMAND_RESULT_URL = "/api/comfyui/commands/result";
      const COMMAND_RECEIPT_RETRIES = 2;
      const COMMAND_RECEIPT_TTL_MS2 = 5 * 6e4;
      const COMMAND_RECEIPT_CACHE_MAX = 128;
      const SERVICE_URL = "/api/comfyui/service";
      const DOCK_ID = "dsh-comfyui-assistant";
      const DOCK_HANDLE_WIDTH = 12;
      const DOCK_DEFAULT_WIDTH = 336;
      const DOCK_MIN_WIDTH = 280;
      const DOCK_MAX_WIDTH = 720;
      const CANVAS_MIN_WIDTH = 320;
      const DESK_SPLIT_MIN_WIDTH = CANVAS_MIN_WIDTH + DOCK_MIN_WIDTH + DOCK_HANDLE_WIDTH;
      const DOCK_KEY_STEP = 16;
      const en = {
        askLibrary: "Ask Assistant",
        draftCheck: "Help me check these workflow dependencies against my installed models. Suggest alternatives before making changes.",
        draftModel: "Use this installed model in the current workflow",
        sourceOnly: "Open the source for other formats",
        tooLarge: "Over 12 MB",
        canvas: "Canvas",
        discoverNav: "Discover",
        myFlows: "My workflows",
        findFlows: "Discover workflows",
        checkTitle: "Workflow preview",
        inputTitle: "Input images",
        outputTitle: "Run outputs",
        modelTitle: "Installed models",
        serverTitle: "Server settings",
        directories: "Startup settings",
        serverControls: "Connection",
        serverPanel: "Panel managed",
        serverAttached: "Adopted local process",
        serverProfile: "Managed by profile",
        serverRemote: "Connection only",
        serverRemoteHint: "Manage this server where it runs. Local process controls are unavailable for this address.",
        serverProfileHint: "The DSH profile controls startup. Edit supervise in the profile to change the command or startup options.",
        serverAdvanced: "Input, output and CPU options",
        serverPathHelp: "Use absolute paths on the DSH host. Leave input and output blank for the defaults.",
        serverCheck: "Check directory",
        serverChecked: "Found main.py. Python command",
        serverRefresh: "Refresh status",
        serverSaveStart: "Save and start",
        serverRestart: "Restart",
        serverUndo: "Discard changes",
        serverDirty: "Unsaved changes",
        serverPending: "Saved changes take effect on the next start.",
        serverNext: "Unsaved changes. Save first, then restart ComfyUI to apply them.",
        serverNextExternal: "These settings apply to the next panel launch. The external process keeps its own settings.",
        serverApply: "Restart to apply",
        serverMemory: "Settings are in memory only. They may be lost when DSH restarts.",
        serverTimeoutLive: "Startup timed out, but the process is still running. Wait or stop it before trying again.",
        serverConfirmStop: "Stop ComfyUI? This interrupts active jobs for all connected users.",
        serverConfirmRestart: "Restart ComfyUI with the saved settings? This interrupts active jobs and reloads the canvas. Save your work first.",
        serverReading: "Checking the connection\u2026",
        serverReadError: "Could not read server status. Retrying\u2026",
        serverRefreshed: "Status refreshed",
        serverCheckFailed: "Could not verify the startup settings",
        exploreCivitai: "Explore Civitai",
        canvasHint: "Checks node types and supported model loaders. A successful check does not guarantee a run.",
        local: "Workflows",
        discover: "Civitai",
        inputs: "Inputs",
        outputs: "Outputs",
        models: "Models",
        findLocal: "Filter workflows",
        findOnline: "Search Civitai workflows",
        search: "Search",
        filterFiles: "Filter filenames",
        selectFile: "Import JSON / ZIP",
        uploadInput: "Upload image",
        checkCanvas: "Check current canvas",
        fileLimit: "Choose a workflow up to 12 MB or an input image up to 20 MB.",
        workflowChanged: "The file changed after preview. Review the updated workflow before opening it.",
        imageFormat: "Choose a PNG, JPEG or WebP image.",
        emptyModels: "No models installed in this category.",
        emptyModelsPath: "Expected under models/{{folder}} on the connected ComfyUI.",
        emptyLocal: "No files in workflows/ yet. Save the current canvas or import a workflow.",
        saveCanvas: "Save current canvas",
        clearFilter: "Clear filter",
        uploaded: "Uploaded",
        uploadKept: "Existing image kept",
        uploadCopy: "Saved as a copy",
        showInput: "Show upload",
        localFolder: "Files in the connected ComfyUI workflows/ folder",
        emptyInputs: "Upload a PNG, JPEG or WebP, or copy an image from Outputs.",
        noMatches: "No matches. Try a different search or category.",
        moreResults: "Load more",
        sourcePage: "Source",
        byDownloads: "Most downloaded",
        byRating: "Highest rated",
        byDate: "Newest",
        sortBy: "Sort by",
        downloads: "downloads",
        likes: "likes",
        checkFlow: "Preview",
        backList: "Back to results",
        checkClear: "No missing nodes or models detected",
        checkMissing: "Missing dependencies",
        checkUnknown: "Some dependencies could not be verified",
        missingTypes: "Missing nodes",
        missingFiles: "Missing models",
        unchecked: "Unverified",
        installedOptions: "Installed options",
        reviewHint: "Review third-party workflows before running them. This check does not install or run anything.",
        waitingLibrary: "Loading\u2026",
        checkingLibrary: "Checking nodes and models\u2026",
        openingLibrary: "Opening in the editor\u2026",
        saveWorkflow: "Save as new file",
        fileName: "File name",
        openCopy: "Open copy",
        chooseEntry: "Workflow in ZIP",
        openWorkflow: "Open workflow",
        copyLabel: "copy",
        hiddenInput: "Hidden by the current filter",
        draftKept: "Switched to the open tab with your unsaved changes.",
        savedWorkflow: "Saved",
        savingWorkflow: "Saving\u2026",
        invalidName: "Enter a valid file name relative to workflows/.",
        duplicateWorkflow: "A file with that name already exists. Choose a different name.",
        loginDownload: "This download needs access. Set CIVITAI_API_KEY in DSH or use Source and import the downloaded file.",
        offlineLibrary: "Server unavailable. Check the connection and retry.",
        invalidGraph: "Select a ComfyUI UI workflow JSON, or a ZIP containing one.",
        localWarning: "Could not read the workflow directory. Check the ComfyUI connection.",
        copyInput: "Copy to inputs",
        copiedInput: "Available in Inputs",
        addImage: "Add LoadImage",
        copyName: "Copy name",
        pickFolder: "Model category",
        inputHint: "Add a LoadImage node to the canvas with the selected image.",
        modelHint: "Installed on the connected ComfyUI server.",
        modelAskHint: "Ask Assistant adds the name to your draft.",
        copyFailed: "Could not copy. Select the filename to copy it manually.",
        editorNeeded: "Wait for the ComfyUI editor to connect.",
        tabFailed: "Could not verify the new tab. Check the canvas before retrying.",
        title: "ComfyUI",
        description: "ComfyUI, shared with the model",
        loading: "Starting ComfyUI\u2026",
        ready: "Connected",
        syncing: "Syncing\u2026",
        error: "Bridge error",
        sync: "Sync",
        syncHint: "Push the current graph to the model now",
        reload: "Reload",
        modelEdited: "Model edit",
        syncedAt: "synced {{time}}",
        syncPending: "syncing\u2026",
        notRunning: "ComfyUI is not running",
        notRunningHint: "Click Start to launch ComfyUI. The editor appears when the server is ready.",
        notRunningPick: "Open ComfyUI, or choose its folder in Settings and click Start.",
        installHint: "No ComfyUI yet?",
        installLink: "Install it",
        editorStalled: "The editor did not load",
        editorStalledHint: "The server is responding, but the editor did not finish loading.",
        noSession: "No session",
        oneNode: "1 node",
        nodeCount: "{{n}} nodes",
        oneLink: "1 link",
        linkCount: "{{n}} links",
        editorLoading: "Loading the editor\u2026",
        bridgeUnavailable: "ComfyUI did not expose its editor API. Check that the panel is served from /comfyui/.",
        syncFailed: "Could not send the workflow to the Host.",
        viewOnly: "View only \u2014 another window is editing",
        // Not "Running": the server state already says that, and two "Running"
        // labels in one bar read as one contradictory sentence.
        queued: "Queued",
        runNode: "node {{node}}",
        runSeconds: "{{seconds}}s",
        runFailed: "Run failed",
        runInterrupted: "Run interrupted",
        runLoading: "Checking run outputs\u2026",
        runReadFailed: "Could not read run outputs. Retrying\u2026",
        runEmpty: "No runs in this session yet. Run a workflow on the canvas to see its outputs here.",
        runCanvas: "Go to canvas",
        runActive: "Workflow running",
        runCompleted: "Run completed",
        runCancelled: "Run cancelled",
        runLost: "ComfyUI no longer confirms this run",
        runUnknown: "Run status unavailable",
        runChecking: "Checking this run with ComfyUI\u2026",
        runUnreachable: "ComfyUI is not answering. Still checking\u2026",
        runMissing: "This run is not in the queue or history yet. Still checking\u2026",
        runNoImages: "This run has no saved PNG, JPEG, or WebP images.",
        runOverrides: "Temporary overrides: {{fields}}. The canvas and PNG workflow metadata were not changed.",
        runMore: "More outputs",
        runPrevious: "Previous page",
        runHistory: "Runs in this session",
        runLatest: "Follow latest",
        runFollowing: "Following latest",
        runDownload: "Download {{filename}}",
        runCancel: "Cancel",
        runCancelling: "Cancelling\u2026",
        runCancelFailed: "Could not cancel the run",
        serverRunning: "ComfyUI running (pid {{pid}})",
        serverExternal: "ComfyUI running (started outside the plugin)",
        serverStopped: "ComfyUI is not running",
        serverAlreadyRunning: "Already running",
        serverStarting: "Starting ComfyUI",
        serverDir: "ComfyUI directory",
        serverDirHint: "The folder that contains main.py",
        serverInputDir: "Input directory",
        serverInputDirHint: "Images the editor loads (default: ComfyUI/input)",
        serverOutputDir: "Output directory",
        serverOutputDirHint: "Images the editor saves (default: ComfyUI/output)",
        serverCpuMode: "Run on CPU",
        serverCpuModeHint: "Adds --cpu. It can start, slowly, with the GPU idle.",
        serverCpuModeFix: "This PyTorch has neither CUDA nor ROCm, so the GPU stays idle. Run on CPU can start it, slowly. Install the CUDA build for NVIDIA or the ROCm build for AMD, then turn this off.",
        serverCpuModeFixHere: "Run on CPU below can start it, slowly. Install the CUDA build for NVIDIA or the ROCm build for AMD, then leave this off.",
        installTorchLink: "PyTorch install guide",
        serverAutoStart: "Start with DSH",
        serverStart: "Start",
        serverStop: "Stop",
        serverBusy: "Waiting for the previous request",
        serverChecking: "ComfyUI is running. Retrying the connection\u2026",
        serverSave: "Save",
        serverSaved: "Saved",
        serverFailed: "Could not control ComfyUI",
        serverTimedOut: "The request timed out. The result is unknown. Check the service status before trying again.",
        serverStartFailed: "ComfyUI did not start",
        serverStartFailedHint: "Check the startup log for details.",
        serverExternalHint: "This ComfyUI was not started by the plugin, so Stop and Restart are unavailable. Restart it where it was launched.",
        serverNotOwned: "Not managed by this plugin",
        serverPick: "Pick the ComfyUI folder, then start it here.",
        settings: "Settings",
        barRunning: "Server online",
        barExternal: "External",
        barStopped: "Stopped",
        barStarting: "Starting",
        barFailed: "Start failed",
        barUnknown: "Checking",
        assistant: "Assistant",
        assistantResize: "Resize assistant sidebar",
        assistantNew: "New session",
        assistantNewConfirm: "A new session opens a blank canvas tab and a new conversation. The current tab stays open. An unsent message is cleared. Continue?",
        assistantPlaceholder: "Say what to change",
        assistantSend: "Send",
        assistantSending: "Sending\u2026",
        assistantFailed: "The assistant did not answer",
        assistantClosed: "The editor is still opening.",
        assistantSessionChanged: "The desk session changed. Send the draft when ready.",
        assistantOtherSession: "The active session changed elsewhere. Your edits are still here.",
        assistantSwitch: "Switch session",
        assistantSwitchConfirm: "Switch to the active session? Unsaved edits and drafts in this tab may be lost.",
        sectionAdd: "Add",
        sectionCommands: "Commands",
        commandGoal: "Goal",
        commandGoalDetail: "Set or view the goal for a long-running task",
        commandPlan: "Plan",
        commandPlanDetail: "Enter or leave plan mode",
        commandCompact: "Compact",
        commandCompactDetail: "Compact older conversation history",
        commandExport: "Export",
        commandExportDetail: "Download this session log as a ZIP archive",
        compact: "Compact",
        export: "Export log",
        rewind: "Rewind",
        undo: "Undo",
        commandFailed: "The command did not run",
        model: "Model",
        permissions: "Permissions",
        "preset.readOnly": "Read only",
        "preset.readOnlyDetail": "Look, but do not change files unless you approve it.",
        "preset.workspaceWrite": "Workspace write",
        "preset.workspaceWriteDetail": "Edit files in the workspace. Anything wider asks first.",
        "preset.fullAccess": "Full access",
        "preset.fullAccessDetail": "Skip the confirmations, including file changes and commands.",
        confirmFullTitle: "Enable Full access?",
        confirmFullBody: "Full access lets the agent do more without asking, including sensitive actions, file changes, and commands. Use it only when you trust this task.",
        confirmFullEnable: "Enable Full access",
        confirmCancel: "Cancel",
        optionFailed: "Could not change it",
        optionsFailed: "The choices could not be read",
        optionsEmpty: "Nothing to choose here",
        toolRunning: "Running",
        toolDone: "Done",
        toolFailed: "Failed",
        toolArgs: "Arguments",
        toolResult: "Result",
        questionTitle: "Question",
        questionOpen: "Waiting for your answer",
        questionContinued: "Work continued \u2014 you can still answer",
        questionAnswered: "Answered",
        questionSkipped: "Skipped",
        questionFailed: "The question failed",
        questionSent: "Answer sent",
        questionIncomplete: "Choose an option, type an answer, or skip.",
        questionUnavailable: "Could not send the answer. Try again.",
        questionCustom: "Your answer",
        questionSkip: "Skip",
        questionSubmit: "Submit",
        questionRecommended: "Recommended",
        questionMulti: "Choose any that apply",
        tokens: "{{count}} tokens",
        truncated: "Showing the latest 40 turns; earlier ones live in the session.",
        assistantThinking: "Thinking\u2026",
        assistantWorking: "Working",
        assistantQueued: "Queued",
        assistantReconnecting: "Reconnecting\u2026",
        assistantTurnFailed: "Turn failed",
        assistantTurnAborted: "Turn cancelled",
        assistantTurnBlocked: "Turn blocked",
        assistantTurnInterrupted: "Turn interrupted",
        assistantTurnMaxTokens: "Output limit reached",
        assistantJump: "Jump to latest",
        copy: "Copy",
        copied: "Copied",
        download: "Download",
        codeBlock: "code",
        retry: "Retry"
      };
      const zh = {
        askLibrary: "\u8BE2\u95EE\u52A9\u624B",
        draftCheck: "\u5E2E\u6211\u6838\u5BF9\u8FD9\u4E9B\u5DE5\u4F5C\u6D41\u4F9D\u8D56\u548C\u672C\u673A\u6A21\u578B\uFF0C\u5148\u5EFA\u8BAE\u66FF\u4EE3\u65B9\u6848\uFF0C\u6682\u65F6\u4E0D\u8981\u4FEE\u6539\u3002",
        draftModel: "\u5728\u5F53\u524D\u5DE5\u4F5C\u6D41\u4E2D\u4F7F\u7528\u8FD9\u4E2A\u5DF2\u5B89\u88C5\u7684\u6A21\u578B",
        sourceOnly: "\u5176\u4ED6\u683C\u5F0F\uFF0C\u8BF7\u524D\u5F80\u539F\u9875",
        tooLarge: "\u8D85\u8FC7 12 MB",
        canvas: "\u753B\u5E03",
        discoverNav: "\u53D1\u73B0",
        myFlows: "\u6211\u7684\u5DE5\u4F5C\u6D41",
        findFlows: "\u53D1\u73B0\u5DE5\u4F5C\u6D41",
        checkTitle: "\u5DE5\u4F5C\u6D41\u9884\u68C0",
        inputTitle: "\u8F93\u5165\u56FE\u7247",
        outputTitle: "\u8FD0\u884C\u8F93\u51FA",
        modelTitle: "\u5DF2\u5B89\u88C5\u6A21\u578B",
        serverTitle: "\u670D\u52A1\u8BBE\u7F6E",
        directories: "\u542F\u52A8\u914D\u7F6E",
        serverControls: "\u5F53\u524D\u8FDE\u63A5",
        serverPanel: "\u9762\u677F\u7BA1\u7406",
        serverAttached: "\u5DF2\u63A5\u7BA1\u672C\u673A\u8FDB\u7A0B",
        serverProfile: "\u7531 profile \u7BA1\u7406",
        serverRemote: "\u4EC5\u8FDE\u63A5",
        serverRemoteHint: "\u6B64\u5730\u5740\u53EA\u63D0\u4F9B\u8FDE\u63A5\u3002\u8BF7\u5728\u8FD0\u884C ComfyUI \u7684\u673A\u5668\u4E0A\u7BA1\u7406\u670D\u52A1\u3002",
        serverProfileHint: "\u542F\u52A8\u53C2\u6570\u7531 DSH profile \u7BA1\u7406\u3002\u5982\u9700\u4FEE\u6539\u542F\u52A8\u547D\u4EE4\u6216\u9009\u9879\uFF0C\u8BF7\u7F16\u8F91 profile \u4E2D\u7684 supervise \u914D\u7F6E\u3002",
        serverAdvanced: "\u8F93\u5165\u3001\u8F93\u51FA\u4E0E CPU \u9009\u9879",
        serverPathHelp: "\u8BF7\u586B\u5199 DSH \u6240\u5728\u673A\u5668\u4E0A\u7684\u7EDD\u5BF9\u8DEF\u5F84\u3002\u8F93\u5165\u548C\u8F93\u51FA\u76EE\u5F55\u7559\u7A7A\u65F6\u4F7F\u7528\u9ED8\u8BA4\u503C\u3002",
        serverCheck: "\u68C0\u6D4B\u76EE\u5F55",
        serverChecked: "\u5DF2\u627E\u5230 main.py\uFF0CPython \u542F\u52A8\u547D\u4EE4",
        serverRefresh: "\u5237\u65B0\u72B6\u6001",
        serverSaveStart: "\u4FDD\u5B58\u5E76\u542F\u52A8",
        serverRestart: "\u91CD\u542F",
        serverUndo: "\u64A4\u9500\u4FEE\u6539",
        serverDirty: "\u6709\u672A\u4FDD\u5B58\u7684\u4FEE\u6539",
        serverPending: "\u914D\u7F6E\u5DF2\u4FDD\u5B58\uFF0C\u4E0B\u6B21\u542F\u52A8\u65F6\u751F\u6548\u3002",
        serverNext: "\u4FEE\u6539\u5C1A\u672A\u4FDD\u5B58\u3002\u8BF7\u5148\u4FDD\u5B58\uFF0C\u914D\u7F6E\u5C06\u5728\u4E0B\u6B21\u542F\u52A8 ComfyUI \u65F6\u751F\u6548\u3002",
        serverApply: "\u91CD\u542F\u5E76\u5E94\u7528",
        serverNextExternal: "\u914D\u7F6E\u4EC5\u5728\u4E0B\u6B21\u7531\u9762\u677F\u542F\u52A8\u65F6\u751F\u6548\uFF0C\u5F53\u524D\u5916\u90E8\u8FDB\u7A0B\u4E0D\u53D7\u5F71\u54CD\u3002",
        serverMemory: "\u914D\u7F6E\u76EE\u524D\u4EC5\u4FDD\u5B58\u5728\u5185\u5B58\u4E2D\uFF0C\u91CD\u542F DSH \u540E\u53EF\u80FD\u4E22\u5931\u3002",
        serverTimeoutLive: "\u542F\u52A8\u8D85\u65F6\uFF0C\u8FDB\u7A0B\u4ECD\u5728\u8FD0\u884C\u3002\u53EF\u7EE7\u7EED\u7B49\u5F85\uFF0C\u6216\u5148\u505C\u6B62\u8FDB\u7A0B\u518D\u91CD\u8BD5\u3002",
        serverConfirmStop: "\u505C\u6B62 ComfyUI \u4F1A\u4E2D\u65AD\u6240\u6709\u7528\u6237\u6B63\u5728\u8FD0\u884C\u7684\u4EFB\u52A1\u3002\u786E\u5B9A\u505C\u6B62\u5417\uFF1F",
        serverConfirmRestart: "\u6309\u5DF2\u4FDD\u5B58\u7684\u914D\u7F6E\u91CD\u542F ComfyUI \u4F1A\u4E2D\u65AD\u6240\u6709\u7528\u6237\u6B63\u5728\u8FD0\u884C\u7684\u4EFB\u52A1\u5E76\u91CD\u65B0\u52A0\u8F7D\u753B\u5E03\u3002\u8BF7\u5148\u4FDD\u5B58\u5DE5\u4F5C\u3002\u786E\u5B9A\u91CD\u542F\u5417\uFF1F",
        serverReading: "\u6B63\u5728\u68C0\u67E5\u8FDE\u63A5\u2026",
        serverReadError: "\u6682\u65F6\u65E0\u6CD5\u8BFB\u53D6\u670D\u52A1\u72B6\u6001\uFF0C\u6B63\u5728\u91CD\u8BD5\u2026",
        serverRefreshed: "\u72B6\u6001\u5DF2\u5237\u65B0",
        serverCheckFailed: "\u65E0\u6CD5\u9A8C\u8BC1\u542F\u52A8\u914D\u7F6E",
        exploreCivitai: "\u6D4F\u89C8 Civitai",
        canvasHint: "\u68C0\u67E5\u8282\u70B9\u7C7B\u578B\u548C\u652F\u6301\u7684\u6A21\u578B\u52A0\u8F7D\u5668\u3002\u5B9E\u9645\u8FD0\u884C\u4ECD\u53EF\u80FD\u53D7\u5176\u4ED6\u4F9D\u8D56\u3001\u663E\u5B58\u7B49\u56E0\u7D20\u5F71\u54CD\u3002",
        local: "\u5DE5\u4F5C\u6D41",
        discover: "Civitai",
        inputs: "\u8F93\u5165",
        outputs: "\u8F93\u51FA",
        models: "\u6A21\u578B",
        findLocal: "\u7B5B\u9009\u672C\u5730\u5DE5\u4F5C\u6D41",
        findOnline: "\u641C\u7D22 Civitai \u5DE5\u4F5C\u6D41",
        search: "\u641C\u7D22",
        filterFiles: "\u6309\u6587\u4EF6\u540D\u7B5B\u9009",
        selectFile: "\u5BFC\u5165 JSON / ZIP",
        uploadInput: "\u4E0A\u4F20\u56FE\u7247",
        checkCanvas: "\u68C0\u67E5\u5F53\u524D\u753B\u5E03",
        fileLimit: "\u5DE5\u4F5C\u6D41\u6700\u5927 12 MB\uFF0C\u8F93\u5165\u56FE\u7247\u6700\u5927 20 MB\u3002",
        workflowChanged: "\u6587\u4EF6\u5728\u9884\u68C0\u540E\u6709\u53D8\u66F4\uFF0C\u5DF2\u66F4\u65B0\u9884\u68C0\u7ED3\u679C\u3002\u8BF7\u786E\u8BA4\u540E\u518D\u6B21\u6253\u5F00\u3002",
        imageFormat: "\u8BF7\u9009\u62E9 PNG\u3001JPEG \u6216 WebP \u56FE\u7247\u3002",
        emptyModels: "\u6B64\u5206\u7C7B\u4E0B\u8FD8\u6CA1\u6709\u5B89\u88C5\u6A21\u578B\u3002",
        emptyModelsPath: "\u53EF\u5728\u5DF2\u8FDE\u63A5\u7684 ComfyUI \u7684 models/{{folder}} \u4E0B\u67E5\u770B\u3002",
        emptyLocal: "workflows/ \u76EE\u5F55\u91CC\u8FD8\u6CA1\u6709\u6587\u4EF6\u3002\u53EF\u4EE5\u4FDD\u5B58\u5F53\u524D\u753B\u5E03\uFF0C\u6216\u5BFC\u5165\u5DE5\u4F5C\u6D41\u3002",
        saveCanvas: "\u4FDD\u5B58\u5F53\u524D\u753B\u5E03",
        clearFilter: "\u6E05\u9664\u7B5B\u9009",
        uploaded: "\u5DF2\u4E0A\u4F20",
        uploadKept: "\u672A\u91CD\u590D\u4FDD\u5B58\uFF0C\u6CBF\u7528\u5DF2\u6709\u56FE\u7247",
        uploadCopy: "\u5DF2\u53E6\u5B58\u4E3A\u526F\u672C",
        showInput: "\u67E5\u770B\u65B0\u56FE",
        localFolder: "\u5F53\u524D ComfyUI \u8FDE\u63A5\u4E0B\u7684 workflows/ \u76EE\u5F55",
        emptyInputs: "\u4E0A\u4F20 PNG\u3001JPEG \u6216 WebP\uFF0C\u4E5F\u53EF\u4EE5\u4ECE\u300C\u8F93\u51FA\u300D\u590D\u5236\u56FE\u7247\u5230\u8FD9\u91CC\u3002",
        noMatches: "\u6CA1\u6709\u5339\u914D\u7ED3\u679C\uFF0C\u8BD5\u8BD5\u5176\u4ED6\u5173\u952E\u8BCD\u6216\u5206\u7C7B\u3002",
        moreResults: "\u52A0\u8F7D\u66F4\u591A",
        sourcePage: "\u539F\u9875",
        byDownloads: "\u4E0B\u8F7D\u6700\u591A",
        byRating: "\u8BC4\u5206\u6700\u9AD8",
        byDate: "\u6700\u65B0\u53D1\u5E03",
        sortBy: "\u6392\u5E8F\u65B9\u5F0F",
        downloads: "\u6B21\u4E0B\u8F7D",
        likes: "\u4EBA\u70B9\u8D5E",
        checkFlow: "\u9884\u68C0",
        backList: "\u8FD4\u56DE\u5217\u8868",
        checkClear: "\u672A\u53D1\u73B0\u7F3A\u5931\u7684\u8282\u70B9\u6216\u6A21\u578B",
        checkMissing: "\u7F3A\u5C11\u4F9D\u8D56",
        checkUnknown: "\u90E8\u5206\u4F9D\u8D56\u65E0\u6CD5\u786E\u8BA4",
        missingTypes: "\u7F3A\u5C11\u8282\u70B9",
        missingFiles: "\u7F3A\u5C11\u6A21\u578B",
        unchecked: "\u672A\u80FD\u786E\u8BA4",
        installedOptions: "\u672C\u673A\u53EF\u9009\u9879",
        reviewHint: "\u8FD0\u884C\u524D\u8BF7\u68C0\u67E5\u7B2C\u4E09\u65B9\u5DE5\u4F5C\u6D41\u3002\u9884\u68C0\u4E0D\u4F1A\u5B89\u88C5\u4F9D\u8D56\u6216\u6267\u884C\u5DE5\u4F5C\u6D41\u3002",
        waitingLibrary: "\u6B63\u5728\u52A0\u8F7D\u2026",
        checkingLibrary: "\u6B63\u5728\u68C0\u67E5\u8282\u70B9\u548C\u6A21\u578B\u2026",
        openingLibrary: "\u6B63\u5728\u7F16\u8F91\u5668\u4E2D\u6253\u5F00\u2026",
        saveWorkflow: "\u4FDD\u5B58\u4E3A\u65B0\u6587\u4EF6",
        fileName: "\u6587\u4EF6\u540D",
        openCopy: "\u6253\u5F00\u526F\u672C",
        chooseEntry: "\u538B\u7F29\u5305\u4E2D\u7684\u5DE5\u4F5C\u6D41",
        openWorkflow: "\u6253\u5F00\u5DE5\u4F5C\u6D41",
        copyLabel: "\u526F\u672C",
        hiddenInput: "\u5F53\u524D\u7B5B\u9009\u5DF2\u9690\u85CF\u8FD9\u5F20\u56FE",
        draftKept: "\u5DF2\u5207\u56DE\u6253\u5F00\u7684\u6807\u7B7E\uFF0C\u4FDD\u7559\u4E86\u672A\u4FDD\u5B58\u7684\u4FEE\u6539\u3002",
        savedWorkflow: "\u5DF2\u4FDD\u5B58",
        savingWorkflow: "\u6B63\u5728\u4FDD\u5B58\u2026",
        invalidName: "\u8BF7\u8F93\u5165\u6709\u6548\u7684\u6587\u4EF6\u540D\uFF0C\u53EF\u5305\u542B workflows/ \u4E0B\u7684\u5B50\u76EE\u5F55\u3002",
        duplicateWorkflow: "\u5DF2\u6709\u540C\u540D\u6587\u4EF6\uFF0C\u672A\u8986\u76D6\u3002\u8BF7\u6362\u4E00\u4E2A\u540D\u79F0\u3002",
        loginDownload: "\u4E0B\u8F7D\u9700\u8981\u6388\u6743\u3002\u53EF\u5728 DSH \u914D\u7F6E CIVITAI_API_KEY\uFF0C\u6216\u524D\u5F80\u539F\u9875\u4E0B\u8F7D\u540E\u5BFC\u5165\u672C\u5730\u6587\u4EF6\u3002",
        offlineLibrary: "\u670D\u52A1\u6682\u65F6\u4E0D\u53EF\u7528\uFF0C\u8BF7\u68C0\u67E5\u8FDE\u63A5\u540E\u91CD\u8BD5\u3002",
        invalidGraph: "\u8BF7\u9009\u62E9 ComfyUI \u753B\u5E03\u5DE5\u4F5C\u6D41 JSON\uFF0C\u6216\u5305\u542B\u5B83\u7684 ZIP\u3002",
        localWarning: "\u65E0\u6CD5\u8BFB\u53D6\u5DE5\u4F5C\u6D41\u76EE\u5F55\uFF0C\u8BF7\u68C0\u67E5 ComfyUI \u8FDE\u63A5\u3002",
        copyInput: "\u590D\u5236\u5230\u8F93\u5165",
        copiedInput: "\u5DF2\u52A0\u5165\u8F93\u5165",
        addImage: "\u6DFB\u52A0 LoadImage",
        copyName: "\u590D\u5236\u540D\u79F0",
        pickFolder: "\u6A21\u578B\u5206\u7C7B",
        inputHint: "\u9009\u62E9\u56FE\u7247\uFF0C\u4E3A\u5F53\u524D\u753B\u5E03\u6DFB\u52A0\u4E00\u4E2A LoadImage \u8282\u70B9\u3002",
        modelHint: "\u8FD9\u91CC\u663E\u793A\u5DF2\u8FDE\u63A5\u7684 ComfyUI \u4E0A\u5B89\u88C5\u7684\u6A21\u578B\u3002",
        modelAskHint: "\u70B9\u300C\u8BE2\u95EE\u52A9\u624B\u300D\u53EF\u5C06\u540D\u79F0\u586B\u5165\u8349\u7A3F\u3002",
        copyFailed: "\u672A\u80FD\u590D\u5236\uFF0C\u8BF7\u9009\u4E2D\u6587\u4EF6\u540D\u624B\u52A8\u590D\u5236\u3002",
        editorNeeded: "\u8BF7\u7B49\u5F85 ComfyUI \u7F16\u8F91\u5668\u8FDE\u63A5\u3002",
        tabFailed: "\u65E0\u6CD5\u786E\u8BA4\u65B0\u6807\u7B7E\u662F\u5426\u6253\u5F00\uFF0C\u8BF7\u68C0\u67E5\u753B\u5E03\u540E\u518D\u8BD5\u3002",
        title: "ComfyUI",
        description: "\u4E0E\u6A21\u578B\u5171\u7528\u7684 ComfyUI",
        loading: "\u6B63\u5728\u542F\u52A8 ComfyUI\u2026",
        ready: "\u5DF2\u8FDE\u63A5",
        syncing: "\u540C\u6B65\u4E2D\u2026",
        error: "\u6865\u63A5\u9519\u8BEF",
        sync: "\u540C\u6B65",
        syncHint: "\u7ACB\u5373\u628A\u5F53\u524D\u5DE5\u4F5C\u6D41\u63A8\u7ED9\u6A21\u578B",
        reload: "\u91CD\u8F7D",
        modelEdited: "\u6A21\u578B\u4FEE\u6539",
        syncedAt: "\u5DF2\u540C\u6B65 {{time}}",
        syncPending: "\u540C\u6B65\u4E2D\u2026",
        notRunning: "ComfyUI \u672A\u8FD0\u884C",
        notRunningHint: "\u70B9\u51FB\u300C\u542F\u52A8\u300D\uFF0C\u670D\u52A1\u5C31\u7EEA\u540E\u5373\u53EF\u6253\u5F00\u7F16\u8F91\u5668\u3002",
        notRunningPick: "\u8BF7\u5148\u6253\u5F00 ComfyUI\uFF0C\u4E5F\u53EF\u4EE5\u5728\u300C\u8BBE\u7F6E\u300D\u91CC\u9009\u62E9\u76EE\u5F55\uFF0C\u518D\u70B9\u51FB\u300C\u542F\u52A8\u300D\u3002",
        installHint: "\u8FD8\u6CA1\u88C5 ComfyUI\uFF1F",
        installLink: "\u5B89\u88C5\u65B9\u5F0F",
        editorStalled: "\u7F16\u8F91\u5668\u6CA1\u6709\u52A0\u8F7D\u51FA\u6765",
        editorStalledHint: "ComfyUI \u670D\u52A1\u6709\u54CD\u5E94\uFF0C\u4F46\u7F16\u8F91\u5668\u672A\u5B8C\u6210\u52A0\u8F7D\u3002",
        noSession: "\u65E0\u4F1A\u8BDD",
        oneNode: "1 \u4E2A\u8282\u70B9",
        nodeCount: "{{n}} \u4E2A\u8282\u70B9",
        oneLink: "1 \u6761\u8FDE\u7EBF",
        linkCount: "{{n}} \u6761\u8FDE\u7EBF",
        editorLoading: "\u6B63\u5728\u52A0\u8F7D\u7F16\u8F91\u5668\u2026",
        bridgeUnavailable: "ComfyUI \u6CA1\u6709\u66B4\u9732\u7F16\u8F91\u5668 API\u3002\u8BF7\u786E\u8BA4\u9762\u677F\u662F\u901A\u8FC7 /comfyui/ \u540C\u6E90\u52A0\u8F7D\u7684\u3002",
        syncFailed: "\u5DE5\u4F5C\u6D41\u672A\u80FD\u53D1\u9001\u5230 Host\u3002",
        viewOnly: "\u53EA\u8BFB \u2014 \u53E6\u4E00\u4E2A\u7A97\u53E3\u6B63\u5728\u7F16\u8F91",
        queued: "\u6392\u961F\u4E2D",
        runNode: "\u8282\u70B9 {{node}}",
        runSeconds: "{{seconds}} \u79D2",
        runFailed: "\u8FD0\u884C\u5931\u8D25",
        runInterrupted: "\u8FD0\u884C\u5DF2\u4E2D\u65AD",
        runLoading: "\u6B63\u5728\u8BFB\u53D6\u8FD0\u884C\u8F93\u51FA\u2026",
        runReadFailed: "\u6682\u65F6\u8BFB\u4E0D\u5230\u8FD0\u884C\u8F93\u51FA\uFF0C\u6B63\u5728\u91CD\u8BD5\u2026",
        runEmpty: "\u672C\u4F1A\u8BDD\u6682\u65E0\u8FD0\u884C\u8BB0\u5F55\u3002\u5728\u753B\u5E03\u4E0A\u8FD0\u884C\u5DE5\u4F5C\u6D41\u540E\uFF0C\u53EF\u4EE5\u5728\u8FD9\u91CC\u67E5\u770B\u4EA7\u7269\u3002",
        runCanvas: "\u53BB\u753B\u5E03",
        runActive: "\u5DE5\u4F5C\u6D41\u8FD0\u884C\u4E2D",
        runCompleted: "\u8FD0\u884C\u5B8C\u6210",
        runCancelled: "\u8FD0\u884C\u5DF2\u53D6\u6D88",
        runLost: "ComfyUI \u5DF2\u65E0\u6CD5\u786E\u8BA4\u8FD9\u6B21\u8FD0\u884C",
        runUnknown: "\u8FD0\u884C\u72B6\u6001\u4E0D\u53EF\u7528",
        runChecking: "\u6B63\u5728\u5411 ComfyUI \u786E\u8BA4\u8FD9\u6B21\u8FD0\u884C\u2026",
        runUnreachable: "\u6682\u65F6\u8FDE\u4E0D\u4E0A ComfyUI\uFF0C\u6B63\u5728\u7EE7\u7EED\u786E\u8BA4\u2026",
        runMissing: "\u8FD9\u6B21\u8FD0\u884C\u76EE\u524D\u4E0D\u5728\u961F\u5217\u6216\u5386\u53F2\u91CC\uFF0C\u6B63\u5728\u7EE7\u7EED\u786E\u8BA4\u2026",
        runNoImages: "\u8FD9\u6B21\u8FD0\u884C\u6CA1\u6709\u4FDD\u5B58 PNG\u3001JPEG \u6216 WebP \u56FE\u7247\u3002",
        runOverrides: "\u672C\u6B21\u4F7F\u7528\u4E86\u4E34\u65F6\u8986\u76D6\u53C2\u6570\uFF1A{{fields}}\u3002\u753B\u5E03\u548C PNG \u4E2D\u7684\u5DE5\u4F5C\u6D41\u5143\u6570\u636E\u672A\u6539\u52A8\u3002",
        runMore: "\u66F4\u591A\u4EA7\u7269",
        runPrevious: "\u4E0A\u4E00\u9875",
        runHistory: "\u672C\u4F1A\u8BDD\u8FD0\u884C\u8BB0\u5F55",
        runLatest: "\u8DDF\u968F\u6700\u65B0\u8FD0\u884C",
        runFollowing: "\u6B63\u5728\u8DDF\u968F\u6700\u65B0\u8FD0\u884C",
        runDownload: "\u4E0B\u8F7D {{filename}}",
        runCancel: "\u53D6\u6D88",
        runCancelling: "\u6B63\u5728\u53D6\u6D88\u2026",
        runCancelFailed: "\u53D6\u6D88\u8FD0\u884C\u5931\u8D25",
        serverRunning: "ComfyUI \u8FD0\u884C\u4E2D\uFF08pid {{pid}}\uFF09",
        serverExternal: "ComfyUI \u5728\u8FD0\u884C\uFF08\u5916\u90E8\u542F\u52A8\uFF09",
        serverStopped: "ComfyUI \u672A\u8FD0\u884C",
        serverAlreadyRunning: "\u5DF2\u7ECF\u5728\u8FD0\u884C",
        serverStarting: "\u6B63\u5728\u542F\u52A8 ComfyUI",
        serverDir: "ComfyUI \u76EE\u5F55",
        serverDirHint: "\u5305\u542B main.py \u7684\u90A3\u4E2A\u76EE\u5F55",
        serverInputDir: "\u8F93\u5165\u76EE\u5F55",
        serverInputDirHint: "\u7F16\u8F91\u5668\u8BFB\u53D6\u7684\u56FE\u7247\uFF08\u9ED8\u8BA4\uFF1AComfyUI/input\uFF09",
        serverOutputDir: "\u8F93\u51FA\u76EE\u5F55",
        serverOutputDirHint: "\u7F16\u8F91\u5668\u4FDD\u5B58\u7684\u56FE\u7247\uFF08\u9ED8\u8BA4\uFF1AComfyUI/output\uFF09",
        serverCpuMode: "CPU \u6A21\u5F0F",
        serverCpuModeHint: "\u52A0\u4E0A --cpu\u3002\u80FD\u542F\u52A8\uFF0C\u4F46\u5F88\u6162\uFF0C\u663E\u5361\u95F2\u7F6E\u3002",
        serverCpuModeFix: "\u5F53\u524D PyTorch \u65E2\u6CA1\u6709 CUDA\uFF0C\u4E5F\u6CA1\u6709 ROCm\uFF0C\u663E\u5361\u7528\u4E0D\u4E0A\u3002\u53EF\u4EE5\u5148\u7528 CPU \u6A21\u5F0F\u542F\u52A8\uFF0C\u4F46\u5F88\u6162\u3002NVIDIA \u88C5 CUDA \u7248\uFF0CAMD \u88C5 ROCm \u7248\uFF0C\u88C5\u597D\u540E\u4E0D\u8981\u52FE\u9009\u3002",
        serverCpuModeFixHere: "\u663E\u5361\u7528\u4E0D\u4E0A\u3002\u53EF\u5148\u52FE\u9009\u4E0B\u65B9\u7684 CPU \u6A21\u5F0F\uFF0C\u4F46\u5F88\u6162\u3002NVIDIA \u88C5 CUDA \u7248\uFF0CAMD \u88C5 ROCm \u7248\uFF0C\u88C5\u597D\u540E\u4E0D\u8981\u52FE\u9009\u3002",
        installTorchLink: "PyTorch \u5B89\u88C5\u8BF4\u660E",
        serverAutoStart: "\u968F DSH \u542F\u52A8",
        serverStart: "\u542F\u52A8",
        serverStop: "\u505C\u6B62",
        serverBusy: "\u4E0A\u4E00\u6B21\u8BF7\u6C42\u8FD8\u6CA1\u7ED3\u675F",
        serverChecking: "ComfyUI \u8FDB\u7A0B\u4ECD\u5728\u8FD0\u884C\uFF0C\u6B63\u5728\u91CD\u8BD5\u8FDE\u63A5\u2026",
        serverSave: "\u4FDD\u5B58",
        serverSaved: "\u5DF2\u4FDD\u5B58",
        serverFailed: "\u65E0\u6CD5\u63A7\u5236 ComfyUI",
        serverTimedOut: "\u8BF7\u6C42\u8D85\u65F6\uFF0C\u6682\u65F6\u65E0\u6CD5\u786E\u8BA4\u64CD\u4F5C\u7ED3\u679C\u3002\u8BF7\u5148\u67E5\u770B\u670D\u52A1\u72B6\u6001\u518D\u51B3\u5B9A\u662F\u5426\u91CD\u8BD5\u3002",
        serverStartFailed: "\u542F\u52A8\u5931\u8D25",
        serverStartFailedHint: "\u8BF7\u67E5\u770B\u542F\u52A8\u65E5\u5FD7\u3002",
        serverExternalHint: "\u8FD9\u4E2A ComfyUI \u4E0D\u662F\u63D2\u4EF6\u542F\u52A8\u7684\uFF0C\u505C\u6B62\u548C\u91CD\u542F\u4E0D\u53EF\u7528\uFF1B\u8BF7\u5230\u542F\u52A8\u5B83\u7684\u5730\u65B9\u91CD\u542F\u3002",
        serverNotOwned: "\u4E0D\u5F52\u672C\u63D2\u4EF6\u7BA1\u7406",
        serverPick: "\u9009\u597D ComfyUI \u76EE\u5F55\u540E\uFF0C\u5728\u8FD9\u91CC\u542F\u52A8\u5B83\u3002",
        settings: "\u8BBE\u7F6E",
        barRunning: "\u670D\u52A1\u5728\u7EBF",
        barExternal: "\u5916\u90E8\u8FD0\u884C",
        barStopped: "\u672A\u542F\u52A8",
        barStarting: "\u542F\u52A8\u4E2D",
        barFailed: "\u542F\u52A8\u5931\u8D25",
        barUnknown: "\u68C0\u67E5\u4E2D",
        assistant: "\u52A9\u624B",
        assistantResize: "\u8C03\u6574\u52A9\u624B\u680F\u5BBD\u5EA6",
        assistantNew: "\u65B0\u5EFA\u4F1A\u8BDD",
        assistantNewConfirm: "\u65B0\u5EFA\u4F1A\u8BDD\u4F1A\u6253\u5F00\u7A7A\u767D\u753B\u5E03\u548C\u65B0\u5BF9\u8BDD\uFF0C\u5F53\u524D\u6807\u7B7E\u4ECD\u4FDD\u7559\u3002\u672A\u53D1\u9001\u7684\u6D88\u606F\u4F1A\u88AB\u6E05\u7A7A\u3002\u786E\u5B9A\u7EE7\u7EED\u5417\uFF1F",
        assistantPlaceholder: "\u8BF4\u8981\u6539\u4EC0\u4E48",
        assistantSend: "\u53D1\u9001",
        assistantSending: "\u53D1\u9001\u4E2D\u2026",
        assistantFailed: "\u52A9\u624B\u6CA1\u6709\u56DE\u590D",
        assistantClosed: "\u7F16\u8F91\u5668\u8FD8\u5728\u6253\u5F00\u3002",
        assistantSessionChanged: "\u5DE5\u4F5C\u53F0\u4F1A\u8BDD\u5DF2\u5207\u6362\uFF0C\u8349\u7A3F\u53EF\u91CD\u65B0\u53D1\u9001\u3002",
        assistantOtherSession: "\u5176\u4ED6\u7A97\u53E3\u5DF2\u5207\u6362\u4F1A\u8BDD\u3002\u5F53\u524D\u7F16\u8F91\u4ECD\u4FDD\u7559\u5728\u8FD9\u91CC\u3002",
        assistantSwitch: "\u5207\u6362\u4F1A\u8BDD",
        assistantSwitchConfirm: "\u5207\u6362\u5230\u6700\u65B0\u4F1A\u8BDD\u53EF\u80FD\u4E22\u5931\u672C\u9875\u672A\u4FDD\u5B58\u7684\u4FEE\u6539\u548C\u8349\u7A3F\u3002\u786E\u5B9A\u5207\u6362\u5417\uFF1F",
        sectionAdd: "\u6DFB\u52A0",
        sectionCommands: "\u6307\u4EE4",
        commandGoal: "\u76EE\u6807",
        commandGoalDetail: "\u8BBE\u7F6E\u6216\u67E5\u770B\u957F\u671F\u4EFB\u52A1\u76EE\u6807",
        commandPlan: "\u8BA1\u5212",
        commandPlanDetail: "\u8FDB\u5165\u6216\u9000\u51FA\u8BA1\u5212\u6A21\u5F0F",
        commandCompact: "\u538B\u7F29",
        commandCompactDetail: "\u538B\u7F29\u4EE5\u4E0A\u5BF9\u8BDD\u5185\u5BB9",
        commandExport: "\u4E0B\u8F7D\u65E5\u5FD7",
        commandExportDetail: "\u5C06\u5F53\u524D\u4F1A\u8BDD\u5185\u5BB9\u5BFC\u51FA\u4E3A ZIP",
        compact: "\u538B\u7F29",
        export: "\u4E0B\u8F7D\u65E5\u5FD7",
        rewind: "\u56DE\u9000",
        undo: "\u64A4\u9500",
        commandFailed: "\u547D\u4EE4\u6CA1\u6709\u6267\u884C",
        model: "\u6A21\u578B",
        permissions: "\u8BBF\u95EE\u6743\u9650",
        "preset.readOnly": "\u4EC5\u53EF\u67E5\u770B",
        "preset.readOnlyDetail": "\u4E0D\u80FD\u76F4\u63A5\u6539\u6587\u4EF6\uFF0C\u6539\u52A8\u90FD\u8981\u5148\u6279\u51C6\u3002",
        "preset.workspaceWrite": "\u5DE5\u4F5C\u533A\u5185\u4FEE\u6539",
        "preset.workspaceWriteDetail": "\u53EF\u4EE5\u6539\u5DE5\u4F5C\u533A\u91CC\u7684\u6587\u4EF6\uFF0C\u8D85\u51FA\u8303\u56F4\u4F1A\u5148\u95EE\u4F60\u3002",
        "preset.fullAccess": "\u5B8C\u5168\u6743\u9650",
        "preset.fullAccessDetail": "\u4E0D\u518D\u9010\u6B65\u786E\u8BA4\uFF0C\u53EF\u4EE5\u76F4\u63A5\u6539\u6587\u4EF6\u3001\u6267\u884C\u547D\u4EE4\u3002",
        confirmFullTitle: "\u786E\u8BA4\u542F\u7528\u5B8C\u5168\u6743\u9650\uFF1F",
        confirmFullBody: "\u542F\u7528\u5B8C\u5168\u6743\u9650\u540E\uFF0C\u667A\u80FD\u4F53\u5C06\u51CF\u5C11\u786E\u8BA4\u6B65\u9AA4\uFF0C\u5E76\u4E14\u53EF\u4EE5\u76F4\u63A5\u6267\u884C\u66F4\u591A\u64CD\u4F5C\uFF0C\u5305\u62EC\u654F\u611F\u64CD\u4F5C\u3001\u6587\u4EF6\u4FEE\u6539\u6216\u5916\u90E8\u547D\u4EE4\u3002\u4EC5\u5EFA\u8BAE\u5728\u4F60\u4FE1\u4EFB\u5F53\u524D\u4EFB\u52A1\u65F6\u4F7F\u7528\u3002",
        confirmFullEnable: "\u542F\u7528\u5B8C\u5168\u6743\u9650",
        confirmCancel: "\u53D6\u6D88",
        optionFailed: "\u5207\u6362\u5931\u8D25",
        optionsFailed: "\u8BFB\u4E0D\u5230\u53EF\u9009\u9879",
        optionsEmpty: "\u6CA1\u6709\u53EF\u9009\u9879",
        toolRunning: "\u8FD0\u884C\u4E2D",
        toolDone: "\u5B8C\u6210",
        toolFailed: "\u5931\u8D25",
        toolArgs: "\u53C2\u6570",
        toolResult: "\u7ED3\u679C",
        questionTitle: "\u63D0\u95EE",
        questionOpen: "\u7B49\u5F85\u56DE\u7B54",
        questionContinued: "\u5DF2\u7EE7\u7EED\u5DE5\u4F5C\uFF0C\u4ECD\u53EF\u56DE\u7B54",
        questionAnswered: "\u5DF2\u56DE\u7B54",
        questionSkipped: "\u5DF2\u8DF3\u8FC7",
        questionFailed: "\u63D0\u95EE\u5931\u8D25",
        questionSent: "\u56DE\u7B54\u5DF2\u53D1\u9001",
        questionIncomplete: "\u8BF7\u9009\u62E9\u3001\u586B\u5199\uFF0C\u6216\u8DF3\u8FC7\u3002",
        questionUnavailable: "\u56DE\u7B54\u6CA1\u6709\u9001\u51FA\uFF0C\u8BF7\u518D\u8BD5\u4E00\u6B21\u3002",
        questionCustom: "\u81EA\u5DF1\u7684\u56DE\u7B54",
        questionSkip: "\u8DF3\u8FC7",
        questionSubmit: "\u63D0\u4EA4",
        questionRecommended: "\u63A8\u8350",
        questionMulti: "\u53EF\u591A\u9009",
        tokens: "{{count}} token",
        truncated: "\u53EA\u663E\u793A\u6700\u8FD1 40 \u6761\uFF0C\u66F4\u65E9\u7684\u8BB0\u5F55\u5728\u4F1A\u8BDD\u91CC\u3002",
        assistantThinking: "\u6B63\u5728\u601D\u8003\u2026",
        assistantWorking: "\u5904\u7406\u4E2D",
        assistantQueued: "\u5DF2\u6392\u961F",
        assistantReconnecting: "\u6B63\u5728\u91CD\u8FDE\u2026",
        assistantTurnFailed: "\u672C\u8F6E\u5931\u8D25",
        assistantTurnAborted: "\u672C\u8F6E\u5DF2\u53D6\u6D88",
        assistantTurnBlocked: "\u672C\u8F6E\u88AB\u963B\u6B62",
        assistantTurnInterrupted: "\u672C\u8F6E\u5DF2\u4E2D\u65AD",
        assistantTurnMaxTokens: "\u5DF2\u8FBE\u8F93\u51FA\u4E0A\u9650",
        assistantJump: "\u56DE\u5230\u6700\u65B0",
        copy: "\u590D\u5236",
        copied: "\u5DF2\u590D\u5236",
        download: "\u4E0B\u8F7D",
        codeBlock: "\u4EE3\u7801",
        retry: "\u91CD\u8BD5"
      };
      const CSS = `
      .dsh-comfyui-panel {
        grid-area: 2 / 1;
        display: grid; grid-template: auto minmax(0, 1fr) / minmax(0, 1fr); min-width: 0; min-height: 0;
        container-type: inline-size;
        color: inherit;
        background: transparent;
        font: inherit;
      }
      .dsh-comfyui-bar {
        grid-area: 1 / 1 / 2 / -1;
        display: grid; grid-template-columns: minmax(150px, 1fr) auto minmax(140px, 1fr) auto;
        align-items: center; gap: 6px 8px;
        min-height: 56px; padding: 2px 0 8px;
        box-sizing: border-box;
        color: var(--ink);
        font-size: 13px; line-height: 18px;
      }
      .dsh-comfyui-bar-title {
        display: flex; align-items: center; gap: 11px;
        min-width: 0;
      }
      .dsh-comfyui-bar-mark {
        display: grid; place-items: center; flex: 0 0 auto;
        width: 30px; height: 34px; color: var(--ink);
      }
      .dsh-comfyui-bar-title h1 {
        margin: 0;
        font-size: 16px; line-height: 22px; font-weight: 650; letter-spacing: -.025em;
      }
      .dsh-comfyui-bar-title div { min-width: 0; }
      .dsh-comfyui-bar-title h1, .dsh-comfyui-bar-title p {
        overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      }
      .dsh-comfyui-bar-title p {
        margin: 2px 0 0;
        color: var(--ink2); font-size: 12px; line-height: 16px;
      }
      .dsh-comfyui-bar-controls {
        min-width: 0;
        display: flex; align-items: center; justify-content: flex-end; gap: 8px;
      }
      .dsh-comfyui-status {
        display: flex; align-items: center; gap: 7px;
        min-width: 0; max-width: 340px;
      }
      .dsh-comfyui-state-chip {
        --state-color: var(--dsw-alias-state-idle-primary);
        display: flex; align-items: center; gap: 7px;
        min-width: 0; min-height: 30px; padding: 0 10px;
        border-radius: 999px;
        background: color-mix(in srgb, var(--state-color) 11%, var(--surface));
      }
      .dsh-comfyui-state-chip[data-tone="ok"] { --state-color: var(--dsw-alias-state-success-primary); }
      .dsh-comfyui-state-chip[data-tone="warn"] { --state-color: var(--dsw-alias-state-warn-primary); }
      .dsh-comfyui-state-chip[data-tone="error"] { --state-color: var(--dsw-alias-state-error-primary); }
      .dsh-comfyui-nav {
        display: flex; align-items: center; gap: 3px; padding: 3px; min-width: 0;
        background: var(--surface); border: 1px solid var(--line); border-radius: 13px;
      }
      .dsh-comfyui-nav button, .dsh-comfyui-page .dsh-comfyui-button, .dsh-comfyui-assistant-toggle {
        display: inline-flex; align-items: center; justify-content: center; gap: 7px;
        font: inherit; font-weight: 500; border: 0; cursor: pointer; border-radius: 9px;
      }
      .dsh-comfyui-nav button {
        padding: 0 12px; height: 35px; background: transparent; color: var(--ink2); white-space: nowrap;
      }
      .dsh-comfyui-nav button svg { flex: none; }
      .dsh-comfyui-nav button:hover { background: var(--hover); color: var(--ink); }
      .dsh-comfyui-nav button[aria-current] { background: var(--primary); color: var(--on-primary); font-weight: 600; }
      .dsh-comfyui-nav button:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
      .dsh-comfyui-bar .dsh-comfyui-assistant-toggle {
        width: 36px; height: 36px; padding: 0; border: 1px solid var(--line); background: var(--surface);
      }
      .dsh-comfyui-bar .dsh-comfyui-assistant-toggle[aria-expanded="true"] { background: var(--active); color: var(--ink); }
      .dsh-comfyui-bar [data-action="cancel"] { color: var(--dsw-alias-state-error-primary); padding-inline: 6px; }
      @container (max-width: 1190px) {
        .dsh-comfyui-nav button { padding-inline: 8px; gap: 5px; }
        .dsh-comfyui-bar-title { gap: 6px; }
      }
      @container (max-width: 1050px) {
        .dsh-comfyui-bar { grid-template-columns: minmax(0, 1fr) minmax(0, max-content) auto; }
        .dsh-comfyui-nav { grid-area: 2 / 1 / 3 / -1; }
        .dsh-comfyui-nav button { flex: 1; }
      }
      @container (max-width: 660px) {
        .dsh-comfyui-nav { gap: 1px; }
        .dsh-comfyui-nav button { flex-direction: column; gap: 3px; height: 46px; padding: 0 2px; font-size: 11px; line-height: 14px; }
        .dsh-comfyui-bar-title p { font-size: 11px; }
        .dsh-comfyui-status { align-items: flex-end; flex-direction: column; gap: 1px; }
        .dsh-comfyui-status .dsh-comfyui-preview-link { display: none; }
        .dsh-comfyui-state-chip { min-height: 22px; padding-inline: 7px; font-size: 11px; }
        .dsh-comfyui-bar-controls { max-width: 44cqw; }
        .dsh-comfyui-status > span { max-width: 100%; box-sizing: border-box; }
      }
      @container (max-width: 380px) {
        .dsh-comfyui-nav { flex-wrap: wrap; }
        .dsh-comfyui-nav button { flex: 1 0 21%; flex-direction: row; height: 34px; }
        .dsh-comfyui-nav button svg { display: none; }
        .dsh-comfyui-bar-mark { display: none; }
      }
      .dsh-comfyui-visually-hidden {
        position: absolute; width: 1px; height: 1px; overflow: hidden;
        clip-path: inset(50%); white-space: nowrap;
      }
      .dsh-comfyui-dot {
        width: 7px; height: 7px; border-radius: 50%;
        background: var(--state-color);
        flex: 0 0 auto;
      }
      .dsh-comfyui-state, .dsh-comfyui-run {
        min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      }
      .dsh-comfyui-state { font-weight: 600; }
      .dsh-comfyui-run { color: var(--ink2); font-variant-numeric: tabular-nums; }
      .dsh-comfyui-run[data-tone="error"] { color: var(--dsw-alias-state-error-primary); font-weight: 500; }
      .dsh-comfyui-preview-link { display: flex; padding: 0; border: 0; background: none; cursor: pointer; }
      .dsh-comfyui-preview {
        width: 26px; height: 20px; flex: 0 0 auto;
        object-fit: cover; border-radius: 5px;
        border: 1px solid var(--line);
      }
      .dsh-comfyui-button {
        height: 32px; padding: 0 12px; border-radius: var(--r-md, 12px); cursor: pointer;
        flex: 0 0 auto;
        border: 0;
        background: transparent; color: var(--ink2, var(--dsw-alias-label-secondary));
        font: inherit;
      }
      .dsh-comfyui-button:hover:not(:disabled) {
        background: var(--hover, var(--dsw-alias-bg-layer-2));
        color: var(--ink, var(--dsw-alias-label-primary));
      }
      .dsh-comfyui-button:disabled { opacity: .45; cursor: default; }
      .dsh-comfyui-button[data-variant="primary"] {
        background: var(--primary, var(--dsw-alias-button-primary-fill));
        color: var(--on-primary, var(--dsw-alias-label-primary-foreground));
      }
      .dsh-comfyui-button[data-variant="primary"]:hover:not(:disabled) {
        background: var(--primary-hover, var(--dsw-alias-button-primary-hover));
        color: var(--on-primary, var(--dsw-alias-label-primary-foreground));
      }
      .dsh-comfyui-button:focus-visible {
        outline: 1px solid var(--dsw-alias-brand-primary);
        outline-offset: 2px;
      }
      .dsh-comfyui-stage, .dsh-comfyui-page { grid-area: 2 / 1; min-width: 0; min-height: 0; }
      .dsh-comfyui-stage[inert] { visibility: hidden; }
      .dsh-comfyui-stage {
        position: relative;
        flex: 1 1 auto; min-height: 0; display: flex;
        overflow: clip;
        border: 1px solid var(--line); border-radius: var(--r-lg);
        background: var(--surface);
      }
      .dsh-comfyui-frame { flex: 1 1 auto; width: 100%; height: 100%; min-height: 0; border: 0; background: var(--dsw-alias-bg-base); }
      .dsh-comfyui-overlay {
        position: absolute; inset: 0; z-index: 1;
        display: flex; align-items: center; justify-content: center; gap: 10px;
        color: var(--dsw-alias-label-secondary);
        background: var(--dsw-alias-bg-base);
        font-size: 13px;
      }
      .dsh-comfyui-toast {
        position: absolute; left: 50%; top: 12px; transform: translateX(-50%);
        z-index: 2; max-width: calc(100% - 32px);
        padding: 8px 14px; border-radius: 999px;
        border: 1px solid var(--dsw-alias-border-l1);
        background: var(--dsw-alias-bg-overlay);
        color: var(--dsw-alias-label-primary);
        font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
        pointer-events: none;
      }
      .dsh-comfyui-empty { padding: 12px; }
      .dsh-comfyui-empty-card {
        box-sizing: border-box;
        display: flex; flex-direction: column; align-items: center; gap: 8px;
        width: min(420px, 100%); max-height: 100%; overflow: auto;
        padding: 20px 16px;
        border: 1px solid var(--line); border-radius: var(--r-lg);
        background: var(--surface);
        text-align: center;
      }
      .dsh-comfyui-empty-mark {
        display: grid; place-items: center; flex: 0 0 auto;
        width: 34px; height: 34px; border-radius: var(--r-md);
        color: var(--ink); background: var(--card);
      }
      .dsh-comfyui-empty-title {
        margin: 0; color: var(--ink);
        font-size: 17px; line-height: 23px; font-weight: 650;
      }
      .dsh-comfyui-empty-hint {
        margin: 0; max-width: 100%;
        max-height: 6.5em; overflow: auto;
        line-height: 19px; overflow-wrap: anywhere;
        white-space: pre-wrap;
        color: var(--ink2);
      }
      .dsh-comfyui-empty-link {
        color: var(--dsw-alias-brand-primary, var(--ink));
        text-decoration: underline; text-underline-offset: 3px;
      }
      .dsh-comfyui-empty-link:hover { text-decoration-thickness: 2px; }
      .dsh-comfyui-empty-actions { margin-top: 4px; }
      .dsh-comfyui-empty-note, .dsh-comfyui-empty-log {
        display: block; max-width: 100%;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 12px; line-height: 17px;
        overflow-wrap: anywhere; user-select: text;
      }
      .dsh-comfyui-empty-log { color: var(--ink); }
      .dsh-comfyui-loading {
        display: flex; align-items: center; gap: 10px;
        padding: 10px 20px;
        border: .5px solid var(--line, var(--dsw-alias-border-l1));
        border-radius: 999px;
        background: var(--surface);
        box-shadow: var(--dsw-elevation-soft);
        font-variant-numeric: tabular-nums;
      }
      .dsh-comfyui-spinner {
        width: 14px; height: 14px; border-radius: 50%;
        border: 2px solid var(--dsw-alias-border-l1);
        border-top-color: var(--dsw-alias-brand-primary);
        animation: dsh-comfyui-spin .8s linear infinite;
      }
      @keyframes dsh-comfyui-spin { to { transform: rotate(360deg); } }
      .dsh-comfyui-notice {
        margin: 8px 10px; padding: 8px 10px; border-radius: 8px;
        border: 1px solid var(--dsw-alias-border-l1);
        color: var(--dsw-alias-label-secondary);
        background: var(--dsw-alias-bg-layer-1);
      }
      .dsh-comfyui-notice[data-tone="error"] {
        color: var(--dsw-alias-state-error-primary);
        border-color: var(--dsw-alias-state-error-primary);
      }
      .dsh-comfyui-page {
        display: flex; flex-direction: column; gap: 18px; overflow: auto; overscroll-behavior: contain;
        padding: clamp(16px, 3.2cqw, 40px); border: 1px solid var(--line); border-radius: var(--r-lg);
        background: var(--surface); color: var(--ink); font-size: 14px; line-height: 20px;
        overflow-wrap: anywhere; container-type: inline-size;
      }
      .dsh-comfyui-page-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; }
      .dsh-comfyui-page-head h2 { margin: 0; font-size: 24px; font-weight: 650; line-height: 32px; letter-spacing: -.025em; }
      .dsh-comfyui-page-head p { margin: 4px 0 0; color: var(--ink2); font-size: 13px; }
      .dsh-comfyui-page .dsh-comfyui-button { font-size: 13px; color: var(--ink); background: var(--hover); min-height: 36px; }
      .dsh-comfyui-page .dsh-comfyui-button:hover:not(:disabled) { background: var(--active); }
      .dsh-comfyui-page .dsh-comfyui-button:is([data-primary="true"], [data-variant="primary"], [data-action="start"]:enabled) {
        background: var(--primary); color: var(--on-primary);
      }
      .dsh-comfyui-page .dsh-comfyui-button:is([data-primary="true"], [data-variant="primary"], [data-action="start"]):hover:enabled {
        background: var(--primary-hover); color: var(--on-primary);
      }
      .dsh-comfyui-settings-sheet > * { width: min(100%, 880px); margin-inline: auto; box-sizing: border-box; }
      .dsh-comfyui-server-card {
        display: grid; gap: 18px; padding: clamp(14px, 2.4cqw, 24px); grid-template-columns: minmax(0, 1fr);
        border: 1px solid var(--line); border-radius: var(--r-lg);
      }
      .dsh-comfyui-server-card strong { font-size: 16px; font-weight: 600; }
      .dsh-comfyui-server-card .dsh-comfyui-input { height: 40px; font-size: 14px; }
      .dsh-comfyui-server-card .dsh-comfyui-library-row { gap: 8px; }
      .dsh-comfyui-server-card .dsh-comfyui-callout {
        background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 10%, var(--surface));
      }
      .dsh-comfyui-server-card .dsh-comfyui-callout[data-saved="true"] {
        background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 9%, var(--surface));
      }
      .dsh-comfyui-server-card .dsh-comfyui-library-row > .dsh-comfyui-field { flex: 1 1 200px; min-width: 0; }
      .dsh-comfyui-server-card .dsh-comfyui-path-row { align-items: end; }
      .dsh-comfyui-server-card .dsh-comfyui-path-row button { height: 40px; }
      .dsh-comfyui-server-origin { font-size: 14px; display: block; margin-bottom: 4px; user-select: text; }
      .dsh-comfyui-server-mode { background: var(--hover); padding: 3px 9px; font-size: 12px; border-radius: 8px; }
      .dsh-comfyui-server-card details { border-top: 1px solid var(--line); padding-top: 14px; }
      .dsh-comfyui-server-card summary { cursor: pointer; font-weight: 500; }
      .dsh-comfyui-server-card details > :not(summary) { margin-top: 12px; }
      .dsh-comfyui-server-card .dsh-comfyui-sheet-foot { gap: 10px; }
      .dsh-comfyui-server-card .dsh-comfyui-sheet-foot .dsh-comfyui-check { margin-inline-end: auto; }
      .dsh-comfyui-server-card .dsh-comfyui-sheet-foot .dsh-comfyui-button { margin-inline-start: 0; }
      .dsh-comfyui-sheet-foot .dsh-comfyui-library-row { margin-inline-start: auto; justify-content: flex-end; }
      .dsh-comfyui-sheet-saved { color: var(--dsw-alias-state-success-primary); font-size: 12px; line-height: 16px; }
      .dsh-comfyui-sheet-body { display: flex; flex-direction: column; gap: 10px; }
      .dsh-comfyui-library-row { display: flex; align-items: center; flex-wrap: wrap; gap: 9px; min-width: 0; }
      form.dsh-comfyui-library-row { padding-block: 4px 16px; border-bottom: 1px solid var(--line); }
      .dsh-comfyui-library-row > :is(input, strong) { min-width: 100px; flex: 1 1 150px; }
      .dsh-comfyui-library select, .dsh-comfyui-library input {
        height: 36px; padding: 0 12px; border: 1px solid var(--line); border-radius: 9px; font: inherit;
        color: var(--ink); background: var(--surface); max-width: 100%; box-sizing: border-box;
      }
      .dsh-comfyui-library :focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -2px; }
      .dsh-comfyui-filter { position: relative; flex: 1 1 180px; min-width: 0; }
      .dsh-comfyui-filter input { width: 100%; padding-inline-end: 36px; }
      .dsh-comfyui-filter input::-webkit-search-cancel-button { display: none; }
      .dsh-comfyui-filter button {
        position: absolute; inset-inline-end: 4px; top: 4px; display: grid; place-items: center;
        width: 28px; height: 28px; border-radius: 7px; border: 0; background: transparent; color: var(--ink2); cursor: pointer;
      }
      .dsh-comfyui-filter button:hover { background: var(--hover); color: var(--ink); }
      .dsh-comfyui-library input[aria-invalid="true"] { border-color: var(--dsw-alias-state-error-primary); }
      .dsh-comfyui-library-row > .dsh-comfyui-sheet-message { flex-basis: 100%; }
      form.dsh-comfyui-callout { padding-block: 12px; border: none; }
      .dsh-comfyui-page .dsh-comfyui-library-item[data-recent] { border-color: var(--dsw-alias-state-success-primary); }
      .dsh-comfyui-callout { background: var(--hover); border-radius: 10px; padding: 12px 16px; font-size: 13px; line-height: 20px; }
      .dsh-comfyui-library-list {
        display: grid; align-content: start; grid-template-columns: minmax(0, 1fr); gap: 14px;
        overflow: auto; overscroll-behavior: contain; min-height: min(160px, 40%); padding: 1px;
      }
      .dsh-comfyui-library-list[data-kind="local"] { grid-template-columns: repeat(auto-fill, minmax(min(330px, 100%), 1fr)); }
      .dsh-comfyui-library-list:is([data-kind="search"], [data-kind="inputs"]) {
        grid-template-columns: repeat(auto-fill, minmax(min(218px, 100%), 1fr));
      }
      .dsh-comfyui-library-list > :is(p, button) { grid-column: 1 / -1; }
      .dsh-comfyui-library-list:not([data-kind]) { min-height: 0; }
      .dsh-comfyui-library-result details { margin-top: 8px; }
      .dsh-comfyui-library-result summary { cursor: pointer; }
      .dsh-comfyui-library-item {
        display: flex; align-items: center; gap: 12px; border: 1px solid var(--line); border-radius: 14px;
        min-width: 0; padding: 16px; font-size: 14px; line-height: 20px;
      }
      .dsh-comfyui-library-item:is(:hover, :focus-within) { border-color: color-mix(in srgb, var(--ink2) 60%, var(--line)); }
      .dsh-comfyui-library-item > div { display: flex; flex: 1; min-width: 0; flex-direction: column; gap: 5px; }
      .dsh-comfyui-library-item strong { font-weight: 600; user-select: text; }
      .dsh-comfyui-art {
        flex: none; display: grid; place-items: center; width: 40px; height: 40px; border-radius: 10px;
        color: var(--dsw-alias-brand-primary); background: color-mix(in srgb, currentColor 9%, var(--surface));
      }
      .dsh-comfyui-library-item a { display: inline-flex; align-items: center; gap: 4px; color: var(--ink2); text-decoration: none; font-size: 12px; }
      .dsh-comfyui-library-item a:hover { text-decoration: underline; }
      .dsh-comfyui-library-list[data-kind="models"] { gap: 0; }
      .dsh-comfyui-library-list[data-kind="models"] article { border-width: 0 0 1px; border-radius: 0; padding: 14px 0; flex-wrap: wrap; }
      .dsh-comfyui-library-list[data-kind="models"] article > div { min-width: min(150px, 100%); }
      .dsh-comfyui-library-list:is([data-kind="search"], [data-kind="inputs"]) article { flex-direction: column; align-items: stretch; padding: 12px; }
      .dsh-comfyui-library-list[data-kind="inputs"] img { width: 100%; height: 182px; object-fit: contain; border-radius: 9px; background: var(--hover); }
      .dsh-comfyui-library-list[data-kind="inputs"] article:only-child { grid-column: 1 / -1; max-width: 290px; }
      .dsh-comfyui-library-list[data-kind="search"] .dsh-comfyui-art { position: relative; width: 100%; height: auto; aspect-ratio: 1.35; overflow: hidden; }
      .dsh-comfyui-library-list[data-kind="search"] strong {
        display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
      }
      .dsh-comfyui-library-list[data-kind="search"] .dsh-comfyui-art {
        background-image: radial-gradient(color-mix(in srgb, currentColor 15%, transparent) 1px, transparent 1px);
        background-size: 14px 14px;
      }
      .dsh-comfyui-library-list[data-kind="search"] img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: center 32%; }
      .dsh-comfyui-library-list[data-kind="search"] .dsh-comfyui-library-row { min-height: 36px; margin-top: auto; padding-top: 10px; justify-content: space-between; }
      .dsh-comfyui-library-result .dsh-comfyui-button { margin-top: 8px; background: var(--surface); }
      .dsh-comfyui-library-result { padding: 20px; border-radius: 10px; background: var(--hover); }
      .dsh-comfyui-library-result[data-status="clear"] { background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 12%, var(--surface)); }
      .dsh-comfyui-library-result[data-status="missing"] { background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 12%, var(--surface)); }
      .dsh-comfyui-library-result p { margin: 6px 0 0; }
      .dsh-comfyui-reuse { width: 100%; margin-top: 8px; }
      @container (min-width: 365px) and (max-width: 480px) {
        .dsh-comfyui-library-list:is([data-kind="search"], [data-kind="inputs"]) { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
        .dsh-comfyui-library-list[data-kind="search"] article { padding: 9px; font-size: 13px; line-height: 18px; }
        .dsh-comfyui-library-list[data-kind="search"] .dsh-comfyui-button { padding-inline: 8px; }
      }
      @container (max-width: 480px) {
        .dsh-comfyui-service-actions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); width: 100%; }
        .dsh-comfyui-service-actions .dsh-comfyui-button { justify-content: center; }
        .dsh-comfyui-library-row:has([data-save-canvas]) .dsh-comfyui-button { flex: 1 1 40%; }
        .dsh-comfyui-library-row [data-save-canvas] { min-width: 100%; }
        .dsh-comfyui-library-row #dsh-comfyui-save-name { flex-basis: 100%; }
        .dsh-comfyui-library-item { padding: 12px; gap: 8px; }
        .dsh-comfyui-library-list[data-kind="models"] article > div { min-width: calc(100% - 52px); }
        .dsh-comfyui-page-head h2 { font-size: 20px; line-height: 26px; }
        .dsh-comfyui-library-row > :is(input[type="search"], .dsh-comfyui-filter) { flex-basis: 100%; }
      }
      .dsh-comfyui-run-result {
        align-self: flex-start;
        padding: 3px 8px; border-radius: 6px;
        background: var(--hover); font-size: 12px; font-weight: 600;
      }
      .dsh-comfyui-run-result:is([data-status="success"], [data-status="completed"]) {
        background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 13%, var(--surface));
      }
      .dsh-comfyui-run-result[data-status="error"] { color: var(--dsw-alias-state-error-primary); }
      .dsh-comfyui-run-id {
        font-size: 11px; color: var(--ink2);
        overflow-wrap: anywhere; user-select: all;
      }
      .dsh-comfyui-run-images {
        display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr));
        gap: 10px; margin: 0; padding: 0; list-style: none;
      }
      .dsh-comfyui-run-images li { min-width: 0; }
      .dsh-comfyui-run-image {
        display: flex; flex-direction: column; gap: 6px; min-width: 0;
        padding: 8px;
        border: 1px solid var(--line); border-radius: var(--r-md);
        background: var(--dsw-alias-bg-base);
        color: var(--ink); text-decoration: none; font-size: 12px;
      }
      .dsh-comfyui-run-image:hover { border-color: var(--dsw-alias-brand-primary); }
      .dsh-comfyui-run-image:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
      .dsh-comfyui-run-image img {
        width: 100%; height: 210px; object-fit: contain;
        border-radius: 6px; background: var(--card);
      }
      .dsh-comfyui-run-images li:only-child img { height: clamp(200px, 50vh, 540px); }
      .dsh-comfyui-run-file {
        display: flex; align-items: baseline; justify-content: space-between;
        gap: 8px; min-width: 0;
      }
      .dsh-comfyui-run-file > span:first-child {
        min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      }
      .dsh-comfyui-run-image .dsh-comfyui-sheet-hint {
        flex: none; color: var(--ink); white-space: nowrap;
        text-decoration: underline; text-underline-offset: 2px;
      }
      .dsh-comfyui-run-list { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
      .dsh-comfyui-run-list select { flex: 0 1 auto; max-width: 100%; }
      .dsh-comfyui-run-empty { display: grid; justify-items: start; gap: 12px; }
      .dsh-comfyui-field { display: flex; flex-direction: column; gap: 6px; }
      .dsh-comfyui-field > span { color: var(--ink); font-size: 12px; line-height: 16px; font-weight: 500; }
      .dsh-comfyui-input {
        height: 36px; min-width: 0; padding: 0 10px;
        border-radius: 8px; border: 1px solid var(--line);
        background: var(--dsw-alias-bg-base);
        color: var(--ink);
        font: inherit; font-size: 12px;
      }
      .dsh-comfyui-input:focus-visible { outline: 1px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
      .dsh-comfyui-check {
        display: flex; align-items: center; gap: 8px; cursor: pointer;
        color: var(--ink2);
      }
      .dsh-comfyui-check input { margin: 0; accent-color: var(--dsw-alias-brand-primary); }
      .dsh-comfyui-sheet-foot {
        display: flex; align-items: center; flex-wrap: wrap; gap: 16px;
      }
      .dsh-comfyui-sheet-foot .dsh-comfyui-button { margin-inline-start: auto; height: 36px; padding: 0 14px; border-radius: 8px; }
      .dsh-comfyui-sheet-message, .dsh-comfyui-sheet-hint { margin: 0; overflow-wrap: anywhere; }
      .dsh-comfyui-sheet-hint { font-size: 12px; line-height: 17px; }
      .dsh-comfyui-sheet-message { color: var(--dsw-alias-state-error-primary); white-space: pre-wrap; font-size: 13px; line-height: 20px; font-weight: 500; }
      .dsh-comfyui-sheet-hint { color: var(--ink2); }
      .dsh-comfyui-desk {
        --ink: var(--dsw-alias-label-primary);
        --ink2: var(--dsw-alias-label-secondary);
        --ink3: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary));
        --on-primary: var(--dsw-alias-label-primary-inverted, var(--dsw-alias-label-primary-foreground));
        --primary: var(--dsw-alias-button-primary-fill);
        --primary-hover: var(--dsw-alias-button-primary-hover);
        --line: var(--dsw-alias-border-l2, var(--dsw-alias-border-l1));
        --hover: var(--dsw-alias-interactive-bg-hover, var(--dsw-alias-bg-layer-2));
        --active: var(--dsw-alias-interactive-bg-active, var(--dsw-alias-bg-layer-2));
        --card: var(--dsw-alias-bg-layer-2);
        --surface: var(--dsw-alias-bg-layer-1);
        --r-md: var(--dsw-radius-md, 12px);
        --r-lg: var(--dsw-radius-lg, 16px);
        position: relative;
        box-sizing: border-box;
        display: grid; grid-template: auto minmax(0, 1fr) / minmax(0, 1fr);
        width: 100%; height: 100%; min-width: 0; min-height: 0;
        container-type: inline-size;
        padding: 6px;
        overflow: clip;
        background: color-mix(in srgb, var(--ink) 3%, var(--dsw-alias-bg-base));
        color: var(--ink);
        font-family: var(--dsw-font-family, system-ui, sans-serif);
        font-size: 14px; line-height: 22px;
      }
      .dsh-comfyui-desk[data-split] {
        grid-template-columns: minmax(0, 1fr) ${DOCK_HANDLE_WIDTH}px auto;
      }
      .dsh-comfyui-dock-resize {
        position: relative; z-index: 1; grid-area: 2 / 2;
        display: grid; place-items: center;
        cursor: col-resize; touch-action: none;
      }
      .dsh-comfyui-dock-resize::after {
        content: ''; width: 3px; height: 28px; border-radius: 2px;
        background: color-mix(in srgb, var(--ink2) 56%, transparent);
      }
      @media (pointer: coarse) {
        .dsh-comfyui-dock-resize::before { content: ''; position: absolute; inset: 0 -8px; }
      }
      .dsh-comfyui-dock-resize:is(:hover, :focus-visible)::after,
      .dsh-comfyui-desk[data-resizing] .dsh-comfyui-dock-resize::after {
        background: var(--dsw-alias-brand-primary);
      }
      .dsh-comfyui-dock-resize:focus-visible {
        outline: 1px solid var(--dsw-alias-brand-primary); outline-offset: -1px;
      }
      .dsh-comfyui-desk[data-resizing] { cursor: col-resize; user-select: none; }
      .dsh-comfyui-desk[data-resizing] .dsh-comfyui-frame { pointer-events: none; }
      .dsh-comfyui-dock {
        box-sizing: border-box;
        grid-area: 2 / 3; min-width: 0; min-height: 0;
        display: flex; flex-direction: column;
        border: 1px solid var(--line); border-radius: var(--r-lg);
        background: var(--surface);
      }
      .dsh-comfyui-dock[hidden] { display: none; }
      .dsh-comfyui-desk[data-compact] > .dsh-comfyui-dock {
        grid-area: 2 / 1; justify-self: end; z-index: 6;
        width: min(${DOCK_DEFAULT_WIDTH}px, 100%);
        box-shadow: var(--dsw-elevation-soft);
      }
      .dsh-comfyui-dock-head {
        flex: 0 0 auto; display: flex; align-items: center; gap: 8px;
        margin: 0 14px; padding: 14px 0 12px;
        border-bottom: 1px solid var(--line);
      }
      .dsh-comfyui-dock-head strong {
        min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        font-size: 16px; line-height: 22px; font-weight: 650;
      }
      .dsh-comfyui-dock-new {
        flex: 0 0 auto; margin-left: auto;
        border: 1px solid var(--line); border-radius: 8px;
        font-size: 13px;
      }
      .dsh-comfyui-dock-log {
        flex: 1 1 auto; min-height: 0; overflow: auto;
        display: flex; flex-direction: column; gap: 14px;
        padding: 16px;
      }
      .dsh-comfyui-dock-row { display: flex; flex-direction: column; align-items: flex-start; }
      .dsh-comfyui-dock-row[data-role="user"] { align-items: flex-end; }
      .dsh-comfyui-dock-title { display: flex; align-items: center; gap: 8px; min-width: 0; }
      .dsh-comfyui-dock-badge {
        min-width: 0; padding: 1px 7px; border-radius: 999px;
        overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        background: color-mix(in srgb, var(--primary) 14%, transparent);
        color: var(--primary);
        font-size: 11px; line-height: 16px; letter-spacing: .02em;
      }
      .dsh-comfyui-dock-msg {
        position: relative; min-width: 0; max-width: 100%;
        overflow-wrap: anywhere;
      }
      .dsh-comfyui-md-image, .dsh-comfyui-dock-image {
        display: block; max-width: 100%; height: auto;
        margin: 6px 0; border-radius: 8px;
      }
      .dsh-comfyui-dock-images { display: flex; flex-direction: column; gap: 6px; margin-top: 8px; }
      .dsh-comfyui-md-file { overflow-wrap: anywhere; }
      .dsh-comfyui-dock-row[data-role="user"] .dsh-comfyui-dock-msg {
        max-width: 88%; padding: 9px 13px; border-radius: var(--r-lg);
        background: var(--active); color: var(--ink);
      }
      .dsh-comfyui-dock-row[data-role="tool"] { padding-left: 2px; }
      .dsh-comfyui-dock-tool {
        display: inline-flex; align-items: center; gap: 6px;
        max-width: 100%; padding: 2px 9px 2px 7px;
        border: .5px solid var(--line); border-radius: 999px;
        background: color-mix(in srgb, var(--card) 70%, transparent);
        color: var(--ink3);
        font-family: var(--dsw-font-family-mono, ui-monospace, monospace);
        font-size: 11.5px; line-height: 17px;
      }
      .dsh-comfyui-dock-tool-mark { color: var(--ink3); opacity: .7; }
      .dsh-comfyui-dock-tool-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .dsh-comfyui-dock-meta {
        /* A quiet line under the bubble, never inside it: the bubble is the
           message, and the time it was sent is beside that. */
        display: flex; align-items: center; gap: 8px; margin-top: 3px;
        color: var(--ink3); font-size: 11px; line-height: 16px;
      }
      .dsh-comfyui-dock-action {
        padding: 0; border: 0; border-radius: 6px;
        background: transparent; color: inherit;
        cursor: pointer; font: inherit; font-size: 11px; line-height: 16px;
      }
      .dsh-comfyui-dock-action:hover { color: var(--ink); }
      .dsh-comfyui-dock-card {
        max-width: 100%; min-width: 0;
        border: .5px solid var(--line); border-radius: 10px;
        background: color-mix(in srgb, var(--card) 70%, transparent);
        overflow: hidden;
      }
      .dsh-comfyui-dock-card-head {
        display: flex; align-items: center; gap: 7px; width: 100%;
        padding: 5px 10px 5px 8px;
        border: 0; background: transparent; cursor: pointer;
        color: var(--ink2); font: inherit; font-size: 12px; line-height: 18px;
        text-align: left;
      }
      .dsh-comfyui-dock-card-head:disabled { cursor: default; }
      .dsh-comfyui-dock-card-mark { display: inline-flex; flex: 0 0 auto; color: var(--ink3); font-size: 10px; }
      .dsh-comfyui-dock-card-name {
        flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        font-family: var(--dsw-font-family-mono, ui-monospace, monospace);
        font-size: 11.5px;
      }
      .dsh-comfyui-dock-card-status { flex: 0 0 auto; color: var(--ink3); font-size: 11px; }
      .dsh-comfyui-dock-card[data-status="error"] .dsh-comfyui-dock-card-status { color: var(--dsw-alias-state-error-primary); }
      .dsh-comfyui-dock-card-body { border-top: .5px solid var(--line); padding: 6px 10px 8px; }
      .dsh-comfyui-dock-card-block + .dsh-comfyui-dock-card-block { margin-top: 6px; }
      .dsh-comfyui-dock-card-label {
        display: block; margin-bottom: 2px;
        color: var(--ink3); font-size: 10.5px; line-height: 15px;
      }
      .dsh-comfyui-dock-card-pre {
        margin: 0; max-height: 180px; overflow: auto;
        font-family: var(--dsw-font-family-mono, ui-monospace, monospace);
        font-size: 11.5px; line-height: 17px;
        white-space: pre-wrap; word-break: break-word;
        color: var(--ink2);
      }
      .dsh-comfyui-dock-truncated {
        margin: 0 0 6px; padding: 4px 8px; border-radius: 8px;
        background: color-mix(in srgb, var(--ink) 5%, transparent);
        color: var(--ink3); font-size: 11px; line-height: 16px;
      }
      .dsh-comfyui-thinking {
        display: inline-flex; align-items: center; gap: 5px;
        color: var(--ink3); font-size: 12.5px; line-height: 20px;
      }
      .dsh-comfyui-thinking-dot {
        width: 5px; height: 5px; border-radius: 50%;
        background: currentColor; opacity: .35;
        animation: dsh-comfyui-pulse 1.1s ease-in-out infinite;
      }
      .dsh-comfyui-thinking-dot:nth-child(2) { animation-delay: .15s; }
      .dsh-comfyui-thinking-dot:nth-child(3) { animation-delay: .3s; }
      .dsh-comfyui-thinking-label { margin-left: 3px; }
      @keyframes dsh-comfyui-pulse {
        0%, 100% { opacity: .25; transform: translateY(0); }
        50% { opacity: .9; transform: translateY(-1px); }
      }
      @media (prefers-reduced-motion: reduce) {
        .dsh-comfyui-thinking-dot { animation: none; opacity: .55; }
      }
      .dsh-comfyui-dock-jump {
        align-self: center; margin: -4px 0 8px;
        padding: 4px 12px; border: .5px solid var(--line); border-radius: 999px;
        background: var(--card); color: var(--ink2);
        box-shadow: var(--dsw-elevation-soft);
        cursor: pointer; font: inherit; font-size: 12px; line-height: 18px;
      }
      .dsh-comfyui-dock-jump:hover { color: var(--ink); }
      .dsh-comfyui-dock-jump[hidden] { display: none; }
      .dsh-comfyui-dock-error {
        flex: 0 0 auto; display: flex; align-items: center; gap: 8px;
        margin: 0; padding: 0 18px 8px;
        color: var(--dsw-alias-state-error-primary);
        font-size: 13px; line-height: 18px;
      }
      .dsh-comfyui-dock-error-text { flex: 1 1 auto; min-width: 0; }
      .dsh-comfyui-dock-retry {
        flex: 0 0 auto; padding: 2px 9px; border: .5px solid currentColor; border-radius: 999px;
        background: transparent; color: inherit; cursor: pointer;
        font: inherit; font-size: 12px; line-height: 16px;
      }
      .dsh-comfyui-md { font-size: 14px; line-height: 22px; }
      .dsh-comfyui-md > :first-child { margin-top: 0; }
      .dsh-comfyui-md > :last-child { margin-bottom: 0; }
      .dsh-comfyui-md-p { margin: 0 0 8px; white-space: pre-wrap; }
      .dsh-comfyui-md-heading {
        margin: 14px 0 6px; font-size: 14.5px; line-height: 21px; font-weight: 600;
      }
      .dsh-comfyui-md-list { margin: 0 0 8px; padding-left: 20px; }
      .dsh-comfyui-md-list li { margin: 2px 0; }
      .dsh-comfyui-md-quote {
        margin: 0 0 8px; padding: 2px 0 2px 10px;
        border-left: 2px solid color-mix(in srgb, var(--ink) 22%, transparent);
        color: var(--ink2);
      }
      .dsh-comfyui-md-rule { margin: 12px 0; border: 0; border-top: .5px solid var(--line); }
      .dsh-comfyui-md-inline-code {
        padding: 1px 5px; border-radius: 5px;
        background: color-mix(in srgb, var(--ink) 8%, transparent);
        font-family: var(--dsw-font-family-mono, ui-monospace, monospace);
        font-size: 12.5px;
      }
      .dsh-comfyui-md-code {
        margin: 0 0 8px; border: .5px solid var(--line); border-radius: 10px;
        background: color-mix(in srgb, var(--card) 80%, transparent);
        overflow: hidden;
      }
      .dsh-comfyui-md-code-head {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        padding: 3px 6px 3px 10px;
        border-bottom: .5px solid var(--line);
        color: var(--ink3);
        font-size: 11px; line-height: 16px;
      }
      .dsh-comfyui-md-lang { text-transform: lowercase; letter-spacing: .02em; }
      .dsh-comfyui-md-copy {
        padding: 1px 6px; border: 0; border-radius: 6px;
        background: transparent; color: var(--ink3); cursor: pointer;
        font: inherit; font-size: 11px; line-height: 16px;
      }
      .dsh-comfyui-md-copy:hover { color: var(--ink); }
      .dsh-comfyui-md-pre {
        margin: 0; padding: 9px 11px; overflow: auto;
        font-family: var(--dsw-font-family-mono, ui-monospace, monospace);
        font-size: 12.5px; line-height: 19px;
        tab-size: 2;
      }
      .dsh-comfyui-md-pre code { font: inherit; }
      .dsh-comfyui-md-table-wrap { margin: 0 0 8px; overflow-x: auto; }
      .dsh-comfyui-md-table { border-collapse: collapse; font-size: 13px; line-height: 19px; }
      .dsh-comfyui-md-table th,
      .dsh-comfyui-md-table td { padding: 4px 9px; border: .5px solid var(--line); text-align: left; }
      .dsh-comfyui-md-table th { font-weight: 600; }
      .dsh-comfyui-md a { color: var(--dsw-alias-brand-primary); text-decoration: underline; text-underline-offset: 2px; }
      .dsh-comfyui-dock-row[data-role="user"] .dsh-comfyui-md-p { white-space: pre-wrap; }
      .dsh-comfyui-dock-menu {
        position: absolute; left: 0; right: 0; bottom: calc(100% + 38px);
        /* Tall enough for the two sections the native menu shows; the log
           above it is what the space comes from. */
        z-index: 6; max-height: min(58vh, 440px); overflow: auto;
        padding: 6px; border: .5px solid var(--line); border-radius: 14px;
        background: var(--card); box-shadow: var(--dsw-elevation-soft);
      }
      .dsh-comfyui-dock-menu-head {
        margin: 0; padding: 4px 10px 2px;
        color: var(--ink3); font-size: 11px; line-height: 16px;
      }
      .dsh-comfyui-dock-menu-item {
        display: flex; align-items: center; gap: 8px; width: 100%;
        padding: 6px 10px; border: 0; border-radius: 9px;
        background: transparent; color: var(--ink);
        cursor: pointer; font: inherit; font-size: 13px; line-height: 19px;
        text-align: left;
      }
      .dsh-comfyui-dock-menu-item:hover { background: var(--hover); }
      .dsh-comfyui-dock-menu-item[data-active="true"] { color: var(--primary); font-weight: 600; }
      .dsh-comfyui-dock-menu-item[data-active="true"]::after { content: "\xB7"; margin-left: auto; }
      .dsh-comfyui-dock-menu-item[data-selected="true"] { background: var(--hover); }
      .dsh-comfyui-dock-menu-choice { display: flex; flex-direction: column; align-items: flex-start; gap: 1px; min-width: 0; }
      /* A row is the command's own face, the way the native composer shows it:
         a glyph, a name, and what it does. */
      .dsh-comfyui-dock-menu-icon { flex: 0 0 auto; display: grid; place-items: center; width: 16px; height: 16px; color: var(--ink3); }
      .dsh-comfyui-dock-menu-item:hover .dsh-comfyui-dock-menu-icon { color: var(--ink2); }
      .dsh-comfyui-dock-menu-label { font-size: 13px; line-height: 19px; }
      .dsh-comfyui-dock-menu-item[data-more="true"]::after { content: "\u2026"; margin-left: auto; color: var(--ink3); }
      .dsh-comfyui-dock-menu-detail { color: var(--ink3); font-size: 11px; font-weight: 400; line-height: 15px; }
      .dsh-comfyui-dock-menu > .dsh-comfyui-dock-menu-detail { margin: 0; padding: 2px 10px 8px; }
      .dsh-comfyui-dock-menu-item:disabled { opacity: .5; cursor: default; }
      .dsh-comfyui-dock-menu-empty { margin: 0; padding: 6px 10px; color: var(--ink3); font-size: 12px; }
      .dsh-comfyui-dock-menu-error { margin: 0 0 4px; padding: 4px 10px; color: var(--dsw-alias-state-error-primary); font-size: 12px; }
      .dsh-comfyui-dock-note {
        margin: 0 12px 6px; padding: 6px 10px; border-radius: 8px;
        background: color-mix(in srgb, var(--card) 80%, transparent);
        color: var(--ink2); font-size: 12px; line-height: 17px;
      }
      .dsh-comfyui-dock-note[data-tone="error"] { color: var(--dsw-alias-state-error-primary); }
      .dsh-comfyui-dock-controls {
        flex: 0 0 auto; display: flex; align-items: center; gap: 6px;
        margin: 0 12px 7px; min-height: 24px;
      }
      .dsh-comfyui-dock-chip {
        flex: 0 1 auto; min-width: 0; max-width: 50%;
        overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        padding: 2px 9px; border: 1px solid var(--line); border-radius: 8px;
        background: var(--dsw-alias-bg-base); color: var(--ink2);
        cursor: pointer; font: inherit; font-size: 11.5px; line-height: 18px;
      }
      .dsh-comfyui-dock-chip[data-kind="model"] { max-width: 65%; }
      .dsh-comfyui-dock-chip:hover { color: var(--ink); background: var(--hover); }
      .dsh-comfyui-dock-chip:focus-visible { outline: 1px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
      .dsh-comfyui-dock-form {
        position: relative;
        /* Centred, not bottom-aligned: an empty field is one line tall, and
           flex-end left the round send button sitting below that line. */
        flex: 0 0 auto; display: flex; align-items: center; gap: 6px;
        margin: 0 12px 12px; padding: 6px 8px 6px 12px;
        border: 1px solid var(--line); border-radius: var(--r-lg);
        background: var(--dsw-alias-bg-base);
        transition: border-color .15s ease;
      }
      .dsh-comfyui-dock-form:focus-within { border-color: var(--dsw-alias-brand-primary); }
      .dsh-comfyui-dock-input {
        flex: 1 1 auto; min-width: 0; box-sizing: border-box;
        height: 32px; max-height: 120px;
        resize: none; padding: 5px 0; border: 0; border-radius: 0;
        background: transparent; overflow-y: auto;
        color: var(--ink);
        font: inherit; font-size: 14px; line-height: 22px;
      }
      .dsh-comfyui-dock-input:focus-visible { outline: none; }
      .dsh-comfyui-send {
        width: 32px; height: 32px; flex: 0 0 auto;
        display: grid; place-items: center;
        border: 0; border-radius: 50%; padding: 0; cursor: pointer;
        background: var(--primary); color: var(--on-primary);
      }
      .dsh-comfyui-send:not(:disabled):hover { background: var(--primary-hover); }
      .dsh-comfyui-send:disabled { background: var(--card); color: var(--ink3); cursor: default; }
      .dsh-comfyui-send:focus-visible {
        outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px;
      }
      .dsh-comfyui-question {
        width: 100%; box-sizing: border-box;
        border: .5px solid var(--line); border-radius: 12px;
        background: color-mix(in srgb, var(--card) 88%, transparent);
        padding: 10px 10px 8px;
      }
      .dsh-comfyui-question-kicker {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        margin-bottom: 8px; color: var(--ink3); font-size: 11px; line-height: 16px;
      }
      .dsh-comfyui-question-kicker strong { color: var(--ink2); font-weight: 600; }
      .dsh-comfyui-question-item + .dsh-comfyui-question-item {
        margin-top: 10px; padding-top: 10px; border-top: .5px solid var(--line);
      }
      .dsh-comfyui-question-header { margin: 0 0 2px; color: var(--ink3); font-size: 11px; }
      .dsh-comfyui-question-text { margin: 0; color: var(--ink); font-size: 13.5px; line-height: 20px; }
      .dsh-comfyui-question-hint { margin: 4px 0 0; color: var(--ink3); font-size: 11px; }
      .dsh-comfyui-question-options { display: flex; flex-direction: column; gap: 6px; margin-top: 8px; }
      .dsh-comfyui-question-option {
        display: flex; flex-direction: column; align-items: flex-start; gap: 2px;
        width: 100%; text-align: left; cursor: pointer;
        padding: 7px 8px; border-radius: 8px;
        border: .5px solid var(--line); background: transparent;
        color: var(--ink); font: inherit;
      }
      .dsh-comfyui-question-option[aria-checked="true"] {
        border-color: var(--dsw-alias-brand-primary);
        background: color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, transparent);
      }
      .dsh-comfyui-question-option:disabled { cursor: default; }
      .dsh-comfyui-question-option:focus-visible { outline: 1px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
      .dsh-comfyui-question-option-label { font-size: 13px; line-height: 18px; }
      .dsh-comfyui-question-option-detail { color: var(--ink3); font-size: 11.5px; line-height: 16px; }
      .dsh-comfyui-question-badge { margin-left: 6px; color: var(--dsw-alias-brand-primary); font-size: 10.5px; font-weight: 600; }
      .dsh-comfyui-question-custom {
        width: 100%; box-sizing: border-box; margin-top: 8px;
        min-height: 36px; max-height: 96px; resize: vertical;
        padding: 6px 8px; border-radius: 8px;
        border: .5px solid var(--line); background: var(--dsw-alias-bg-base, transparent);
        color: var(--ink); font: inherit; font-size: 13px;
      }
      .dsh-comfyui-question-actions { display: flex; flex-wrap: wrap; gap: 6px; justify-content: flex-end; margin-top: 8px; }
      .dsh-comfyui-question-skip, .dsh-comfyui-question-submit {
        border-radius: 8px; padding: 4px 10px; font: inherit; font-size: 12px; cursor: pointer;
      }
      .dsh-comfyui-question-skip { border: .5px solid var(--line); background: transparent; color: var(--ink2); }
      .dsh-comfyui-question-submit { border: 0; background: var(--primary); color: var(--on-primary); }
      .dsh-comfyui-question-skip:disabled, .dsh-comfyui-question-submit:disabled { opacity: .5; cursor: default; }
      .dsh-comfyui-question-fault { margin: 8px 0 0; color: var(--dsw-alias-state-error-primary); font-size: 12px; }
      .dsh-comfyui-question-note { margin: 6px 0 0; color: var(--ink3); font-size: 12px; }

    `;
      function probeMissed(service) {
        return service?.state === "running" && service.health === false;
      }
      function shouldReloadEditor(previous, current, hasEditor) {
        if (previous?.health !== false || current.health !== true) return false;
        return !hasEditor || !probeMissed(previous) || previous.pid !== current.pid;
      }
      function timedOutProcess(service) {
        return service?.state === "failed" && service.owned === true && service.pid != null;
      }
      function serviceForm(service, edits) {
        const saved = service?.settings;
        const defaults = {
          cwd: saved?.cwd ?? service?.detected ?? "",
          inputDir: saved?.inputDir ?? "",
          outputDir: saved?.outputDir ?? "",
          autoStart: saved?.autoStart === true,
          cpuMode: saved?.cpuMode === true
        };
        const values = { ...defaults, ...edits };
        const dirty = Object.keys(edits).some((key) => values[key] !== defaults[key]);
        const editable = !!service && !service.remote && !service.configured;
        return { values, dirty, editable, needsSave: editable && (dirty || !saved) };
      }
      function barPlan({ status, service, busy = false, dir = "", t }) {
        const known = service !== null && service !== void 0;
        const healthy = known && service.health === true;
        const owned = known && service.owned === true;
        const state = known ? service.state : null;
        const pid = known && service.pid !== null && service.pid !== void 0 ? String(service.pid) : "";
        const starting = state === "starting" || state === "restarting";
        const failed = state === "failed";
        const checking = probeMissed(service);
        const needDir = String(dir).trim() === "";
        let tone = "idle";
        let label = t("barUnknown");
        let chipTitle = "";
        if (known && starting) {
          tone = "warn";
          label = t("barStarting");
          chipTitle = t("serverStarting");
        } else if (known && failed) {
          tone = "error";
          label = t("barFailed");
          chipTitle = t(timedOutProcess(service) ? "serverTimeoutLive" : "serverStartFailed");
        } else if (checking) {
          tone = "warn";
          chipTitle = t("serverChecking");
        } else if (healthy) {
          tone = status === "error" ? "error" : "ok";
          label = owned ? t("barRunning") : t("barExternal");
          chipTitle = owned ? t("serverRunning").replace("{{pid}}", pid === "" ? "?" : pid) : t("serverExternal");
          if (status === "error") label = `${label} \xB7 ${t("error")}`;
        } else if (known) {
          label = t("barStopped");
          chipTitle = service.remote ? t("serverRemoteHint") : needDir ? t("serverPick") : t("serverStopped");
        }
        const canStart = known && !service.remote && !busy && !healthy && !starting && !checking && !timedOutProcess(service) && (!needDir || service.configured);
        const canStop = known && !service.remote && owned && !busy && (state === "running" || starting || timedOutProcess(service));
        const whyNotStart = () => {
          if (!known) return t("barUnknown");
          if (busy) return t("serverBusy");
          if (starting) return t("serverStarting");
          if (checking || timedOutProcess(service)) return chipTitle;
          if (service.remote) return t("serverRemoteHint");
          if (healthy) return owned ? t("serverAlreadyRunning") : t("serverNotOwned");
          return t("serverPick");
        };
        const whyNotStop = () => {
          if (!known) return t("barUnknown");
          if (busy) return t("serverBusy");
          if (healthy && !owned) return t("serverNotOwned");
          if (state === "running") return t("serverNotOwned");
          return t("serverStopped");
        };
        const actions = (
          /** @type {const} */
          [
            {
              action: "start",
              label: t("serverStart"),
              disabled: !canStart,
              title: canStart ? t("serverStart") : whyNotStart()
            },
            {
              action: "stop",
              label: t("serverStop"),
              disabled: !canStop,
              title: canStop ? t("serverStop") : whyNotStop()
            }
          ]
        );
        return { tone, label, chipTitle, actions, healthy, owned };
      }
      const EDITOR_STALL_SECONDS = 45;
      const CUDA_UNAVAILABLE = /not compiled with CUDA|Found no NVIDIA driver/i;
      const FAILURE_EXCEPTION = /([A-Za-z_][\w.]*(?:Error|Exception|Interrupt)):\s+\S/;
      const ROUTINE_LOG = /^\[(?:INFO|DEBUG|WARNING)\]|^(?:INFO|DEBUG|WARNING)\b/i;
      function needsCpuMode(text) {
        return CUDA_UNAVAILABLE.test(String(text ?? ""));
      }
      function presentFailure(error) {
        const text = String(error ?? "").replace(/\u001b(?:\[[0-9;?]*[ -/]*[@-~]|\][^\u0007]*(?:\u0007|\u001b\\))/g, "").replace(/\[\d+(?:;\d+)*m/g, "").trim();
        if (text === "") return "";
        const lines = text.split("\n").map((line) => line.trim()).filter((line) => line !== "");
        if (lines.length === 0) return "";
        let reason = "";
        for (let i = lines.length - 1; i >= 0; i--) {
          const match = FAILURE_EXCEPTION.exec(lines[i]);
          if (match === null) continue;
          const at = lines[i].lastIndexOf(`${match[1]}:`);
          reason = (at >= 0 ? lines[i].slice(at) : lines[i]).replace(/\s+/g, " ").trim();
          break;
        }
        if (reason !== "") {
          const summary = lines[0].replace(/\s+/g, " ").trim();
          const head = summary.includes(":") ? summary.slice(0, summary.indexOf(":")).trim() : "";
          if (/^ComfyUI (exited|did not answer)\b/.test(head)) return `${head}: ${reason}`;
          return reason.length > 280 ? `${reason.slice(0, 279)}\u2026` : reason;
        }
        if (text.length <= 280 && lines.length <= 4) return lines.join("\n");
        const kept = lines.filter((line) => line.length >= 4 && !ROUTINE_LOG.test(line));
        const chosen = (kept.length > 0 ? kept : lines).slice(-2).join("\n");
        return chosen.length > 280 ? `${chosen.slice(0, 279)}\u2026` : chosen;
      }
      function cpuModeFix(service, t, key) {
        if (service?.settings?.cpuMode === true) return "";
        if (!needsCpuMode(service?.lastError)) return "";
        return t(key);
      }
      function overlayPlan({ status, service, bootSeconds = 0, dir = "", t }) {
        const known = service !== null && service !== void 0;
        const state = known ? service.state : null;
        const starting = state === "starting" || state === "restarting";
        const needDir = String(dir ?? "").trim() === "";
        const idle = { stage: "none", title: "", hint: "", seconds: 0, canStart: false, needDir, dir: "" };
        if (known && service.health === false && !starting && !probeMissed(service)) {
          if (service.remote) return { ...idle, stage: "stopped", title: t("notRunning"), hint: t("serverRemoteHint"), needDir: false };
          const failed = state === "failed" || !!service.controllerError;
          const error = failed ? String(service.controllerError || service.lastError || "").trim() : "";
          const log = failed && typeof service.logPath === "string" ? service.logPath.trim() : "";
          const suffix = `; see ${log}`;
          const summary = log !== "" && error.endsWith(suffix) ? error.slice(0, -suffix.length) : error;
          const shown = presentFailure(summary);
          const hint = failed ? shown || (log === "" ? "" : t("serverStartFailedHint")) : t(needDir ? "notRunningPick" : "notRunningHint");
          return {
            stage: "stopped",
            failed,
            hint,
            log,
            cpuHint: failed ? cpuModeFix(service, t, "serverCpuModeFix") : "",
            title: failed ? t("serverStartFailed") : t("notRunning"),
            seconds: 0,
            canStart: !needDir && !timedOutProcess(service) && !service.controllerError,
            needDir,
            dir: failed ? "" : String(dir ?? "").trim()
          };
        }
        if (starting) {
          return { stage: "starting", title: t("serverStarting"), hint: "", seconds: bootSeconds, canStart: false, needDir, dir: "" };
        }
        if (status !== "loading") return idle;
        if (bootSeconds >= EDITOR_STALL_SECONDS) {
          return {
            stage: "stalled",
            title: t("editorStalled"),
            hint: t("editorStalledHint"),
            seconds: bootSeconds,
            canStart: false,
            needDir,
            dir: ""
          };
        }
        return { stage: "loading", title: t("editorLoading"), hint: "", seconds: bootSeconds, canStart: false, needDir, dir: "" };
      }
      function servicePollMs(service) {
        if (service === null || service === void 0) return 5e3;
        if (service.state === "starting" || service.state === "restarting") return 1e3;
        return service.health === true ? 1e4 : 5e3;
      }
      function StageOverlay({ stage, t, onReload, onRecover, startDisabled }) {
        if (stage.stage === "none") return null;
        if (stage.stage === "loading" || stage.stage === "starting") {
          return h(
            "div",
            { className: "dsh-comfyui-overlay" },
            h(
              "div",
              { className: "dsh-comfyui-loading" },
              h("span", { className: "dsh-comfyui-spinner" }),
              h("span", null, stage.seconds > 0 ? `${stage.title} ${stage.seconds}s` : stage.title)
            )
          );
        }
        const stopped = stage.stage === "stopped";
        const note = stopped && typeof stage.dir === "string" && stage.dir !== "" ? stage.dir : "";
        return h(
          "div",
          { className: "dsh-comfyui-overlay dsh-comfyui-empty" },
          h(
            "div",
            { className: "dsh-comfyui-empty-card" },
            h("span", { className: "dsh-comfyui-empty-mark" }, h(PanelIcon, { size: 20 })),
            h("h2", { className: "dsh-comfyui-empty-title" }, stage.title),
            stage.hint === "" ? null : h("p", { className: "dsh-comfyui-empty-hint" }, stage.hint),
            typeof stage.cpuHint === "string" && stage.cpuHint !== "" ? h(
              "p",
              { className: "dsh-comfyui-empty-hint" },
              stage.cpuHint,
              " ",
              h("a", {
                className: "dsh-comfyui-empty-link",
                href: "https://docs.comfy.org/installation",
                target: "_blank",
                rel: "noreferrer"
              }, t("installTorchLink"))
            ) : null,
            stopped && stage.needDir ? h(
              "p",
              { className: "dsh-comfyui-empty-hint" },
              t("installHint"),
              " ",
              h("a", {
                className: "dsh-comfyui-empty-link",
                href: "https://docs.comfy.org/installation",
                target: "_blank",
                rel: "noreferrer"
              }, t("installLink"))
            ) : null,
            note === "" ? null : h("code", { className: "dsh-comfyui-empty-note" }, note),
            typeof stage.log === "string" && stage.log !== "" ? h("code", { className: "dsh-comfyui-empty-log" }, stage.log) : null,
            h(
              "div",
              { className: "dsh-comfyui-empty-actions" },
              h("button", {
                className: "dsh-comfyui-button",
                "data-variant": "primary",
                type: "button",
                onClick: stopped ? onRecover : onReload,
                disabled: stopped && stage.canStart && startDisabled
              }, t(stopped ? stage.canStart ? "serverStart" : "settings" : "reload"))
            )
          )
        );
      }
      const pages = {
        canvas: "canvas",
        library: "local",
        civitai: "discoverNav",
        inputs: "inputs",
        "latest-run": "outputs",
        models: "models",
        server: "settings"
      };
      const symbols = {
        canvas: "M4 3h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM15 14h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1ZM10 6.5h4a3.5 3.5 0 0 1 3.5 3.5v4",
        library: "M3 7V5a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Zm0 3h18",
        civitai: "M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0ZM16 8l-2.3 5.7L8 16l2.3-5.7Z",
        inputs: "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM3 17l5-5 4 4 4-5 5 5M10 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0Z",
        "latest-run": "M3 12a9 9 0 1 0 2.6-6.4L3 8m0-5v5h5m4-1v5l3.5 2",
        models: "M12 2 3 7v10l9 5 9-5V7ZM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5",
        server: "M3 6h5m4 0h9M3 12h10m4 0h4M3 18h3m4 0h11M12 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm5 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm-7 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z",
        assistant: "M5 3.5h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2ZM15 4v16",
        external: "M14 4h6v6m0-6-9 9m-1-8H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-4",
        back: "M14.5 5 7.5 12l7 7",
        right: "m9 5 7 7-7 7",
        down: "m5 9 7 7 7-7",
        send: "M21 3 3 10.5l7 3.5 3.5 7L21 3Zm0 0L10 14",
        upload: "M12 16V3M7 8l5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4",
        search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6",
        clear: "M6 6l12 12M18 6 6 18",
        save: "M4 3h12l5 5v13H3V3Zm4 0v6h8V3M7 21v-8h10v8",
        start: "M6 4v16l14-8Z",
        stop: "M5 5h14v14H5Z"
      };
      function icon(name, size = 17) {
        return h("svg", {
          width: size,
          height: size,
          viewBox: "0 0 24 24",
          fill: "none",
          stroke: "currentColor",
          strokeWidth: 1.8,
          strokeLinecap: "round",
          strokeLinejoin: "round",
          "aria-hidden": true
        }, h("path", { d: symbols[name] }));
      }
      function graphCounts(t, { nodes, links }) {
        return [
          t(nodes === 1 ? "oneNode" : "nodeCount").replace("{{n}}", String(nodes)),
          t(links === 1 ? "oneLink" : "linkCount").replace("{{n}}", String(links))
        ].join(" \xB7 ");
      }
      function TopBar({ stats, syncLabel, syncAt, runText, previewUrl, previewTitle, filesTitle, run, plan, page, canvasButton, assistantOpen, onPage, onCancel, onToggleAssistant, t }) {
        const counts = graphCounts(t, stats);
        const name = typeof stats.name === "string" ? stats.name : "";
        const statTitle = `${counts} \xB7 rev ${stats.revision}`;
        const canCancel = run !== null && run !== void 0 && run.status === "running" && typeof run.promptId === "string" && run.promptId.length > 0;
        return h(
          "header",
          { className: "dsh-comfyui-bar" },
          h(
            "div",
            { className: "dsh-comfyui-bar-title" },
            h("span", { className: "dsh-comfyui-bar-mark" }, h(PanelIcon, { size: 22 })),
            h(
              "div",
              null,
              h("h1", { title: name || void 0 }, name || t("title")),
              syncAt > 0 ? h("p", { title: statTitle }, [page === "canvas" ? name ? t("title") : "" : t("canvas"), counts, syncLabel].filter(Boolean).join(" \xB7 ")) : null
            )
          ),
          h(
            "nav",
            { className: "dsh-comfyui-nav", "aria-label": t("title") },
            ...Object.entries(pages).map(([id, key]) => h("button", {
              key: id,
              type: "button",
              "data-tool": id,
              ref: id === "canvas" ? canvasButton : void 0,
              "aria-current": page === id ? "page" : void 0,
              title: id === "civitai" ? t("findOnline") : id === "canvas" ? `${t(key)} \xB7 Esc` : t(key),
              onClick: () => onPage(id)
            }, icon(
              /** @type {keyof typeof pages} */
              id
            ), h("span", null, t(key))))
          ),
          h(
            "div",
            { className: "dsh-comfyui-bar-controls" },
            h(
              "div",
              { className: "dsh-comfyui-status", title: plan.chipTitle },
              h(
                "span",
                { className: "dsh-comfyui-state-chip", "data-tone": plan.tone },
                h("span", { className: "dsh-comfyui-dot", "data-status": plan.tone, "aria-hidden": "true" }),
                h("span", { className: "dsh-comfyui-state" }, plan.label)
              ),
              runText === "" ? null : h("span", {
                className: "dsh-comfyui-run",
                "data-tone": run?.status === "error" || run?.cancel === "failed" ? "error" : void 0,
                title: filesTitle === "" ? runText : filesTitle
              }, runText),
              previewUrl ? h("button", {
                type: "button",
                className: "dsh-comfyui-preview-link",
                "aria-label": t("outputs"),
                title: previewTitle || t("outputs"),
                onClick: () => onPage("latest-run")
              }, h("img", { className: "dsh-comfyui-preview", src: previewUrl, alt: "", title: previewTitle })) : null
            ),
            canCancel ? h("button", {
              className: "dsh-comfyui-button",
              "data-action": "cancel",
              type: "button",
              disabled: run.cancel === "busy",
              onClick: onCancel
            }, cancelLabel(run, t)) : null
          ),
          h("button", {
            type: "button",
            className: "dsh-comfyui-button dsh-comfyui-assistant-toggle",
            "data-active": assistantOpen ? "true" : "false",
            "aria-controls": DOCK_ID,
            "aria-expanded": assistantOpen,
            "aria-label": t("assistant"),
            title: t("assistant"),
            onClick: onToggleAssistant
          }, icon("assistant", 19)),
          // The browser check reads these attributes without parsing localized text.
          h("span", {
            className: "dsh-comfyui-stats dsh-comfyui-visually-hidden",
            "aria-hidden": "true",
            title: statTitle,
            "data-workflow-name": name,
            "data-nodes": String(stats.nodes),
            "data-links": String(stats.links),
            "data-revision": String(stats.revision),
            "data-tabs": String(stats.tabs ?? 0),
            "data-synced": String(syncAt)
          })
        );
      }
      function useLibraryTask(t) {
        const pending = useRef(null);
        const [busy, setBusy] = useState("");
        const [error, setError] = useState("");
        useEffect(() => () => pending.current?.abort(), []);
        const run = async (operation, label = "waitingLibrary") => {
          pending.current?.abort();
          const controller = new AbortController();
          pending.current = controller;
          setBusy(label);
          setError("");
          try {
            await operation(controller.signal);
          } catch (failure) {
            if (controller.signal.aborted) return;
            const message = failure instanceof Error ? failure.message : String(failure);
            const key = /CIVITAI_API_KEY/.test(message) ? "loginDownload" : /Workflow already exists/.test(message) ? "duplicateWorkflow" : /^(Invalid workflow filename|name (must|is required))/.test(message) ? "invalidName" : /12 MB|20 MB/.test(message) ? "fileLimit" : /workflow JSON|end of central directory/i.test(message) ? "invalidGraph" : /fetch failed|Failed to fetch|timed out|^(?:ComfyUI )?HTTP 50[234]$/i.test(message) ? "offlineLibrary" : null;
            setError(key ? t(key) : message);
          } finally {
            if (!controller.signal.aborted) setBusy("");
          }
        };
        const feedback = error ? h("div", { className: "dsh-comfyui-sheet-message", role: "alert" }, error) : busy ? h("div", { className: "dsh-comfyui-sheet-hint", role: "status" }, t(busy)) : null;
        return { run, busy: !!busy, feedback, error, setError };
      }
      async function libraryRequest(sessionId, args, signal, file) {
        const query = file ? `?${new URLSearchParams({ file: file.name, action: args.action })}` : "";
        const response = await fetch(`/api/comfyui/library${query}`, {
          method: "POST",
          signal: AbortSignal.any([signal, AbortSignal.timeout(45e3)]),
          headers: { "Content-Type": file ? "application/octet-stream" : "application/json" },
          body: file ?? JSON.stringify({ sessionId, ...args })
        });
        const data = await response.json().catch(() => null);
        signal.throwIfAborted();
        if (!response.ok || !data) throw new Error(data?.error ?? `HTTP ${response.status}`);
        return data;
      }
      function libraryButton(label, onClick, disabled = false, primary = false) {
        return h("button", { type: "button", className: "dsh-comfyui-button", disabled, "data-primary": primary, onClick }, label);
      }
      function FilePicker({ label, images, onFile, busy, primary = true }) {
        const ref = useRef(null);
        return h(
          React.Fragment,
          null,
          h("input", {
            type: "file",
            hidden: true,
            ref,
            accept: images ? ".png,.jpg,.jpeg,.webp" : ".json,.zip",
            onChange: (event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) onFile(file);
            }
          }),
          h("button", {
            type: "button",
            className: "dsh-comfyui-button",
            "data-primary": primary,
            onClick: () => ref.current?.click(),
            disabled: busy
          }, icon("upload"), label)
        );
      }
      function dependencyDraft(t, entry, dependencies) {
        const details = {
          workflow: entry.name,
          versionId: entry.versionId,
          missingNodes: [...new Set(dependencies.missingNodes.map((node) => node.type))].slice(0, 20),
          missingModels: [...new Set(dependencies.missingModels.map((item) => item.value))].slice(0, 20),
          unverified: dependencies.unverified.length
        };
        return `${t("draftCheck")}
${JSON.stringify(details).slice(0, 3e3)}`;
      }
      function WorkflowPreview({ t, sessionId, selection, onBack, onOpen, onSaved, onDraft }) {
        const { run, busy, feedback, setError } = useLibraryTask(t);
        const [index, setIndex] = useState(0);
        const [report, setReport] = useState(null);
        const [saved, setSaved] = useState("");
        const [name, setName] = useState("");
        const entry = selection.files[index];
        const check = () => run(async (signal) => {
          const result = await libraryRequest(sessionId, { action: "preview", workflow: entry.workflow, name: entry.name }, signal);
          setReport(result);
        }, "checkingLibrary");
        useEffect(() => {
          const base = entry.workflow && !selection.canvas ? entry.name.split("/").pop().replace(/\.json$/i, "") : entry.name;
          setName(!entry.workflow || selection.canvas && selection.named ? `${base} (2)` : base);
          setSaved("");
          setReport(null);
          void check();
        }, [entry]);
        const save = () => run(async (signal) => {
          const result = await libraryRequest(sessionId, { action: "save", name, workflow: report.workflow }, signal);
          setSaved(result.name);
          onSaved();
        }, "savingWorkflow");
        const open = (copy = false) => run(async (signal) => {
          const file = saved || (entry.workflow ? null : entry.name);
          if (file) {
            const current = await libraryRequest(sessionId, { action: "preview", name: file }, signal);
            if (JSON.stringify(current.workflow) !== JSON.stringify(report.workflow)) {
              setReport(current);
              setError(t("workflowChanged"));
              return;
            }
          }
          const label = copy ? `${file.split("/").pop()} (${t("copyLabel")})` : name.trim();
          await onOpen(report.workflow, file, { label, copy });
        }, "openingLibrary");
        const deps = report?.dependencies;
        const types = deps && [...new Set(deps.missingNodes.map((item) => item.type))];
        return h(
          React.Fragment,
          null,
          h(
            "div",
            { className: "dsh-comfyui-library-row" },
            h("button", { type: "button", autoFocus: true, "data-back": true, className: "dsh-comfyui-button", onClick: onBack, disabled: busy && !!report }, icon("back"), t("backList")),
            selection.files.length > 1 ? h(
              "select",
              {
                "aria-label": t("chooseEntry"),
                value: index,
                onChange: (e) => {
                  setReport(null);
                  setIndex(Number(e.target.value));
                },
                disabled: busy
              },
              selection.files.map((item, i) => h("option", { key: i, value: i }, item.name))
            ) : null
          ),
          pageHeading(entry.name, t("checkTitle")),
          feedback,
          !report ? busy ? null : libraryButton(t("retry"), check) : h(
            React.Fragment,
            null,
            h(
              "div",
              { className: "dsh-comfyui-library-list" },
              h(
                "div",
                { className: "dsh-comfyui-library-result", "data-status": deps.status },
                h("strong", null, t(deps.status === "clear" ? "checkClear" : deps.status === "missing" ? "checkMissing" : "checkUnknown")),
                h("p", null, graphCounts(t, report)),
                deps.status === "clear" ? null : libraryButton(t("askLibrary"), () => onDraft(dependencyDraft(t, entry, deps))),
                types.length ? h("p", null, t("missingTypes"), " \xB7 ", types.join(", ")) : null,
                ...deps.missingModels.map((item) => h(
                  "div",
                  { key: `${item.nodeId}-${item.input}` },
                  t("missingFiles"),
                  ` \xB7 #${item.nodeId} ${item.value}`,
                  item.candidates.length ? h("details", { open: deps.missingModels.length === 1 }, h("summary", null, t("installedOptions")), item.candidates.join(", ")) : null
                )),
                deps.unverified.length ? h(
                  "details",
                  null,
                  h("summary", null, `${t("unchecked")} (${deps.unverified.length})`),
                  deps.unverified.map((item, i) => h("p", { key: i }, [item.type, item.input, item.reason].filter(Boolean).join(" \xB7 ")))
                ) : null
              ),
              h("p", { className: "dsh-comfyui-sheet-hint" }, t(selection.canvas || !entry.workflow ? "canvasHint" : "reviewHint"))
            ),
            h(
              "div",
              { className: "dsh-comfyui-library-row" },
              saved ? h("strong", { className: "dsh-comfyui-sheet-saved", role: "status" }, t("savedWorkflow"), ` \xB7 workflows/${saved}.json`) : null,
              h("label", { className: "dsh-comfyui-sheet-hint", htmlFor: "dsh-comfyui-filename" }, t("fileName")),
              h("input", { id: "dsh-comfyui-filename", placeholder: t("fileName"), value: name, disabled: busy, onChange: (event) => setName(event.target.value) }),
              libraryButton(t("saveWorkflow"), save, busy || !name.trim(), !!entry.workflow),
              !selection.canvas && (saved || !entry.workflow) ? libraryButton(t("openCopy"), () => open(true), busy) : null,
              selection.canvas ? null : libraryButton(t("openWorkflow"), () => open(), busy, !!saved || !entry.workflow)
            )
          )
        );
      }
      function WorkflowBrowser({ t, sessionId, online, onOpen, onSaved, readCanvas, canvasName, onDraft, discovery, heading, previewRef }) {
        const { run, busy, feedback, error, setError } = useLibraryTask(t);
        const invalid = error === t("duplicateWorkflow") || error === t("invalidName");
        const previous = online ? discovery.current : null;
        const [query, setQuery] = useState(previous?.query ?? "");
        const [sort, setSort] = useState(previous?.sort ?? "Most Downloaded");
        const [result, setResult] = useState(previous?.result ?? null);
        const [selection, setSelection] = useState(null);
        const [saveTarget, setSaveTarget] = useState(null);
        const [savedName, setSavedName] = useState("");
        useLayoutEffect(() => {
          previewRef.current = selection !== null || saveTarget !== null;
          return () => {
            previewRef.current = false;
          };
        }, [previewRef, selection, saveTarget]);
        const list = useRef(null);
        const scroll = useRef(previous?.scroll ?? 0);
        useLayoutEffect(() => () => {
          if (online) discovery.current = { query, sort, result, scroll: selection ? scroll.current : list.current?.scrollTop };
        }, [online, query, sort, result, selection]);
        const trigger = useRef(null);
        const saveButton = useRef(null);
        const restoreSaveFocus = useRef(false);
        useLayoutEffect(() => {
          if (busy || saveTarget || !restoreSaveFocus.current) return;
          restoreSaveFocus.current = false;
          const target = trigger.current?.isConnected ? trigger.current : saveButton.current;
          target?.focus({ preventScroll: true });
        }, [busy, saveTarget]);
        const request = (args, signal, file = void 0) => libraryRequest(sessionId, args, signal, file);
        const startSave = () => {
          trigger.current = document.activeElement;
          setError("");
          setSavedName("");
          setSaveTarget({ name: canvasName ? `${canvasName} (2)` : "" });
        };
        const endSave = () => {
          setError("");
          setSaveTarget(null);
          restoreSaveFocus.current = true;
        };
        const saveFile = (event) => {
          event.preventDefault();
          if (busy || invalid || !saveTarget.name.trim()) return;
          void run(async (signal) => {
            const { name } = saveTarget;
            const workflow = readCanvas();
            const file = await request({ action: "save", name, workflow }, signal);
            setSavedName(file.name);
            endSave();
            onSaved();
            void search();
          }, "savingWorkflow");
        };
        const search = (next = false, order = sort) => run(async (signal) => {
          if (online && !next) setResult(null);
          const term2 = next ? result.query : query;
          const data = await request(online ? { action: "search", query: term2, sort: order, cursor: next ? result.nextCursor : "" } : { action: "local" }, signal);
          setResult({ ...data, query: term2, items: next ? [...result.items, ...data.items] : data.items });
          if (!next && list.current) list.current.scrollTop = 0;
        });
        useLayoutEffect(() => {
          if (!result) void search();
        }, []);
        const choose = (loadFiles, canvas = false) => {
          trigger.current = document.activeElement;
          setSavedName("");
          void run(async (signal) => {
            const files = await loadFiles(signal);
            signal.throwIfAborted();
            scroll.current = list.current?.scrollTop ?? 0;
            setSelection({ files, canvas, named: !!canvasName });
          });
        };
        useLayoutEffect(() => {
          if (selection || !list.current) return;
          list.current.scrollTop = scroll.current;
          trigger.current?.focus?.({ preventScroll: true });
        }, [selection]);
        const items = result?.items ?? [];
        const term = query.trim().toLowerCase();
        const rows = online ? items : items.filter((item) => item.name.toLowerCase().includes(term));
        const pick = (file) => {
          if (file.size > 12e6) return setError(t("fileLimit"));
          choose(async (signal) => (await request({ action: "file" }, signal, file)).files);
        };
        return h(
          React.Fragment,
          null,
          h(
            "div",
            { style: { display: selection ? "none" : "contents" } },
            heading,
            saveTarget ? h(
              "form",
              { key: "save", className: "dsh-comfyui-library-row dsh-comfyui-callout", onSubmit: saveFile },
              h("label", { htmlFor: "dsh-comfyui-save-name" }, t("saveCanvas")),
              h("input", {
                id: "dsh-comfyui-save-name",
                autoFocus: true,
                value: saveTarget.name,
                placeholder: t("fileName"),
                disabled: busy,
                "aria-invalid": invalid,
                "aria-describedby": invalid ? "dsh-comfyui-save-error" : void 0,
                onFocus: (e) => e.target.select(),
                onChange: (e) => {
                  setError("");
                  setSaveTarget({ ...saveTarget, name: e.target.value });
                }
              }),
              h("button", { type: "button", className: "dsh-comfyui-button", "data-back": true, onClick: endSave, disabled: busy }, t("confirmCancel")),
              h("button", { type: "submit", className: "dsh-comfyui-button", "data-primary": true, disabled: busy || invalid || !saveTarget.name.trim() }, icon("save"), t("saveWorkflow")),
              invalid && h("div", { className: "dsh-comfyui-sheet-message", id: "dsh-comfyui-save-error", role: "alert" }, error)
            ) : h(
              "form",
              { key: "search", className: "dsh-comfyui-library-row", onSubmit: (e) => {
                e.preventDefault();
                void search();
              } },
              h("input", {
                type: "search",
                value: query,
                maxLength: 120,
                placeholder: t(online ? "findOnline" : "findLocal"),
                "aria-label": t(online ? "findOnline" : "findLocal"),
                onChange: (e) => setQuery(e.target.value)
              }),
              online ? h(
                React.Fragment,
                null,
                h(
                  "select",
                  { "aria-label": t("sortBy"), value: sort, onChange: (e) => {
                    setSort(e.target.value);
                    void search(false, e.target.value);
                  } },
                  ...[["Most Downloaded", "byDownloads"], ["Highest Rated", "byRating"], ["Newest", "byDate"]].map(([value, label]) => h("option", { key: value, value }, t(label)))
                ),
                h("button", { className: "dsh-comfyui-button", type: "submit" }, icon("search"), t("search"))
              ) : h("button", {
                className: "dsh-comfyui-button",
                type: "button",
                "data-check-canvas": true,
                disabled: busy,
                onClick: () => choose(() => [{ name: canvasName || t("title"), workflow: readCanvas() }], true)
              }, icon("canvas"), t("checkCanvas")),
              h(FilePicker, { label: t("selectFile"), images: false, onFile: pick, busy, primary: online }),
              !online && h("button", {
                type: "button",
                className: "dsh-comfyui-button",
                "data-primary": true,
                "data-save-canvas": true,
                ref: saveButton,
                disabled: busy,
                onClick: () => startSave()
              }, icon("save"), t("saveCanvas"))
            ),
            saveTarget && invalid ? null : feedback,
            savedName && h("span", { className: "dsh-comfyui-sheet-saved", role: "status" }, `${t("savedWorkflow")} \xB7 workflows/${savedName}.json`),
            result?.warning ? h("p", { className: "dsh-comfyui-sheet-hint" }, t("localWarning")) : null,
            (!result || result.warning) && !busy ? libraryButton(t("retry"), () => search()) : null,
            h(
              "div",
              { ref: list, className: "dsh-comfyui-library-list", "data-kind": online ? "search" : "local", inert: saveTarget ? "inert" : void 0 },
              result && !result.warning && !rows.length && !busy ? h("p", { className: "dsh-comfyui-sheet-hint" }, t(!online && !query ? "emptyLocal" : "noMatches")) : null,
              ...rows.map((item, index) => {
                if (!online) return h(
                  "article",
                  { key: item.name, className: "dsh-comfyui-library-item", "data-recent": savedName === item.name ? "" : void 0 },
                  h("div", null, h("strong", { title: item.name }, item.name)),
                  libraryButton(t("checkFlow"), () => choose(() => [item]), busy)
                );
                const supported = item.format && item.sizeKB * 1024 <= 12e6;
                const info = [item.author, item.base, item.format];
                return h(
                  "article",
                  { key: `${index}-${item.versionId ?? item.name}`, className: "dsh-comfyui-library-item" },
                  h(
                    "span",
                    { className: "dsh-comfyui-art", "aria-hidden": true },
                    icon("canvas", 36),
                    item.thumbnail ? h("img", { src: item.thumbnail, alt: "", loading: "lazy", referrerPolicy: "no-referrer", crossOrigin: "anonymous", onError: (e) => {
                      e.target.hidden = true;
                    } }) : null
                  ),
                  h(
                    "div",
                    null,
                    h("strong", { title: item.name }, item.name),
                    h("span", { className: "dsh-comfyui-sheet-hint" }, info.filter(Boolean).join(" \xB7 ")),
                    h("span", { className: "dsh-comfyui-sheet-hint" }, `${item.downloads.toLocaleString()} ${t("downloads")} \xB7 ${item.likes.toLocaleString()} ${t("likes")}`),
                    h(
                      "div",
                      { className: "dsh-comfyui-library-row" },
                      supported ? libraryButton(t("checkFlow"), () => choose(async (signal) => (await request({ action: "download", versionId: item.versionId }, signal)).files.map((file) => ({ ...file, versionId: item.versionId }))), busy) : h("span", { className: "dsh-comfyui-sheet-hint" }, t(item.format ? "tooLarge" : "sourceOnly")),
                      h("a", { href: item.url, target: "_blank", rel: "noopener noreferrer" }, t("sourcePage"), icon("external", 14))
                    )
                  )
                );
              }),
              result?.nextCursor ? libraryButton(t("moreResults"), () => search(true), busy) : null
            )
          ),
          selection ? h(WorkflowPreview, {
            t,
            sessionId,
            selection,
            onBack: () => setSelection(null),
            onOpen,
            onDraft,
            onSaved: () => {
              onSaved();
              if (!online) void search();
            }
          }) : null
        );
      }
      function ResourceBrowser({ t, sessionId, images, addImage, onDraft }) {
        const { run, busy, feedback, setError } = useLibraryTask(t);
        const [query, setQuery] = useState("");
        const [folder, setFolder] = useState(void 0);
        const [categories, setCategories] = useState(null);
        const [data, setData] = useState(null);
        const [notice, setNotice] = useState("");
        const [uploads, setUploads] = useState([]);
        const uploaded = uploads[0];
        const results = useRef(null);
        useLayoutEffect(() => {
          if (results.current) results.current.scrollTop = 0;
        }, [uploads, data?.query]);
        const search = (target = folder, next = false, term = next ? data.query : query, keepNotice = false) => run(async (signal) => {
          if (!next) {
            if (!keepNotice) setNotice("");
            setFolder(target);
            setData(null);
          }
          const page = await libraryRequest(sessionId, { action: images ? "inputs" : "models", folder: target, query: term, offset: next ? data.nextOffset : 0 }, signal);
          if (!images) {
            setCategories(page.categories);
            setFolder(page.folder);
          }
          setData({ ...page, query: term, items: next ? [.../* @__PURE__ */ new Set([...data.items, ...page.items])] : page.items });
        });
        useEffect(() => {
          void search();
        }, []);
        const clear = () => {
          setQuery("");
          void search(folder, false, "", !!uploaded);
        };
        const pinned = data ? uploads.filter((name) => name.toLowerCase().includes(data.query.trim().toLowerCase())) : [];
        const rows = pinned.length ? [.../* @__PURE__ */ new Set([...pinned, ...data.items])] : data?.items;
        const upload = (file) => {
          setNotice("");
          if (!/\.(png|jpe?g|webp)$/i.test(file.name)) return setError(t("imageFormat"));
          if (file.size > 20 * 1024 * 1024) return setError(t("fileLimit"));
          void run(async (signal) => {
            const requested = file.name.split(/[\\/]/).pop();
            const known = /* @__PURE__ */ new Set([...data?.items ?? [], ...uploads]);
            const { input } = await libraryRequest(sessionId, { action: "upload" }, signal, file);
            setUploads((previous) => [input, ...previous.filter((name) => name !== input)]);
            const label = input !== requested ? t("uploadCopy") : known.has(requested) ? t("uploadKept") : t("uploaded");
            setNotice(`${label} \xB7 ${input}`);
            if (!data) setData({ query, items: [], nextOffset: null });
          });
        };
        return h(
          React.Fragment,
          null,
          h(
            "form",
            { className: "dsh-comfyui-library-row", onSubmit: (event) => {
              event.preventDefault();
              void search();
            } },
            categories ? h(
              "select",
              { value: folder, "aria-label": t("pickFolder"), onChange: (event) => {
                void search(event.target.value);
              } },
              categories.map((name) => h("option", { key: name, value: name }, name))
            ) : null,
            h(
              "div",
              { className: "dsh-comfyui-filter" },
              h("input", {
                type: "search",
                value: query,
                maxLength: 120,
                placeholder: t("filterFiles"),
                "aria-label": t("filterFiles"),
                onChange: (event) => setQuery(event.target.value)
              }),
              (query || data?.query) && h("button", {
                type: "button",
                title: t("clearFilter"),
                "aria-label": t("clearFilter"),
                disabled: busy,
                onClick: (event) => {
                  event.currentTarget.previousElementSibling.focus();
                  clear();
                }
              }, icon("clear", 16))
            ),
            h("button", { className: "dsh-comfyui-button", type: "submit", disabled: busy, "data-primary": !images }, icon("search"), t("search")),
            images ? h(FilePicker, { images, busy, label: t("uploadInput"), onFile: upload }) : null
          ),
          feedback,
          notice ? h(
            "div",
            { role: "status", className: "dsh-comfyui-library-row" },
            h("span", { className: "dsh-comfyui-sheet-saved" }, notice),
            data && uploaded && !pinned.includes(uploaded) ? h(
              React.Fragment,
              null,
              h("span", { className: "dsh-comfyui-sheet-hint" }, t("hiddenInput")),
              libraryButton(t("showInput"), clear, busy)
            ) : null
          ) : null,
          !busy && !data && feedback ? libraryButton(t("retry"), () => search()) : null,
          data && !rows.length && !busy ? h(
            "p",
            { className: "dsh-comfyui-sheet-hint" },
            data.query.trim() ? t("noMatches") : images ? t("emptyInputs") : [t("emptyModels"), folder ? t("emptyModelsPath").replace("{{folder}}", folder) : null].filter(Boolean).join(" ")
          ) : null,
          !images && rows?.length ? h("p", { className: "dsh-comfyui-sheet-hint" }, t("modelAskHint")) : null,
          h(
            "div",
            { ref: results, className: "dsh-comfyui-library-list", "data-kind": images ? "inputs" : "models" },
            rows?.map((name) => h(
              "article",
              { className: "dsh-comfyui-library-item", key: name, "data-recent": notice && name === uploaded ? "" : void 0 },
              images ? h("img", { src: `${PANEL_URL}view?${new URLSearchParams({ type: "input", filename: name, preview: "webp" })}`, loading: "lazy", alt: "" }) : null,
              images ? null : h("span", { className: "dsh-comfyui-art" }, icon("models", 20)),
              h("div", null, h("strong", null, name)),
              images ? null : libraryButton(t("askLibrary"), () => onDraft(`${t("draftModel")} ${JSON.stringify({ folder: data.folder, name })}`)),
              images ? libraryButton(t("addImage"), () => run(() => addImage(name)), busy) : libraryButton(t("copyName"), async () => {
                if (await copyText(name)) setNotice(`${t("copied")} \xB7 ${name}`);
                else setError(t("copyFailed"));
              })
            )),
            data?.nextOffset != null ? libraryButton(t("moreResults"), () => search(folder, true), busy) : null
          )
        );
      }
      function pageHeading(title, subtitle = "", actions = null) {
        return h(
          "header",
          { className: "dsh-comfyui-page-head" },
          h("div", null, h("h2", null, title), subtitle ? h("p", null, subtitle) : null),
          actions
        );
      }
      function LibraryPage({ page, t, sessionId, onOpen, onSaved, readCanvas, addImage, canvasName, onDraft, onDiscover, discovery, previewRef }) {
        const [title, hint] = {
          inputs: ["inputTitle", "inputHint"],
          models: ["modelTitle", "modelHint"],
          civitai: ["findFlows", "discover"],
          library: ["myFlows", "localFolder"]
        }[page];
        const heading = pageHeading(t(title), hint && t(hint), page === "library" ? h("button", {
          className: "dsh-comfyui-button",
          type: "button",
          onClick: onDiscover
        }, icon("civitai"), t("exploreCivitai")) : null);
        return h(
          "section",
          { className: "dsh-comfyui-page dsh-comfyui-library", "aria-label": t(title) },
          ["inputs", "models"].includes(page) ? h(React.Fragment, null, heading, h(ResourceBrowser, { t, sessionId, images: page === "inputs", addImage, onDraft })) : h(WorkflowBrowser, { t, sessionId, online: page === "civitai", readCanvas, onOpen, onSaved, canvasName, onDraft, discovery, heading, previewRef })
        );
      }
      function workflowKey(name) {
        if (typeof name !== "string") return null;
        const key = name.trim();
        return key.length > 0 ? key : null;
      }
      function importStem(label) {
        if (typeof label !== "string") return null;
        const stem = label.trim().replace(/\\/g, "/").replace(/\.json$/i, "");
        if (stem.length === 0 || stem.startsWith("/") || stem.endsWith("/") || stem.split("/").includes("..")) return null;
        const parts = stem.split("/");
        if (parts.some((part) => part.length === 0 || /[:*?"<>|]/.test(part) || UNSAVED_WORKFLOW.test(part))) return null;
        return stem;
      }
      function temporaryLoadTarget(app, label, workflow) {
        const stem = importStem(label);
        const manager = app?.extensionManager?.workflow;
        if (stem === null || typeof manager?.createNewTemporary !== "function") return null;
        try {
          const created = manager.createNewTemporary(`${stem}.json`, structuredClone(workflow));
          if (created != null && typeof created.path === "string" && created.path.startsWith("workflows/")) return created;
        } catch {
        }
        return null;
      }
      async function openCheckedWorkflow(app, workflow, { name = null, label = null, copy = false, sync, failure }) {
        const manager = app?.extensionManager?.workflow;
        if (!manager?.openWorkflows || typeof manager.isActive !== "function") throw new Error(failure);
        const fileName = copy ? null : workflowKey(name);
        if (fileName && !fileWorkflow(app, fileName)) await refreshWorkflowFiles(app);
        captureEditorState(app);
        const before = readTabs(app);
        const wanted = fileName === null ? null : `workflows/${fileName}.json`;
        const open = wanted === null ? null : openTabEntries(app).find((tab) => tab.path === wanted) ?? null;
        let reused = false;
        let preserved = false;
        let target = null;
        if (open !== null && fileName !== null) {
          reused = true;
          target = open;
          if (open.isModified === true) {
            preserved = true;
            if (manager.isActive(open) !== true) await activateTab(app, open);
          } else {
            await applyWorkflowGraph(app, structuredClone(workflow), open);
          }
        } else if (fileName !== null) {
          const indexed = fileWorkflow(app, fileName);
          if (indexed == null) throw new Error(failure);
          target = indexed;
          await applyWorkflowGraph(app, structuredClone(workflow), indexed);
        } else {
          target = temporaryLoadTarget(app, label, workflow);
          await applyWorkflowGraph(app, structuredClone(workflow), target);
        }
        const after = readTabs(app);
        const active = after.find((tab) => tab.active);
        if (active === void 0) throw new Error(failure);
        if (before.some((old) => !after.some((tab) => tab.path === old.path))) throw new Error(failure);
        if (fileName !== null) {
          if (active.path !== wanted) throw new Error(failure);
        } else if (before.some((tab) => tab.path === active.path)) {
          throw new Error(failure);
        } else if (target != null && active.path !== target.path) {
          throw new Error(failure);
        }
        await frameLoadedGraph(app).catch(() => {
        });
        if (!await sync()) throw new Error("The workflow opened, but the Host did not confirm the graph. Check the canvas before retrying.");
        return { path: active.path, name: workflowNameFromEditor(app), reused, preserved };
      }
      async function openLibraryCopy(app, workflow, sync, failure, label = null) {
        return openCheckedWorkflow(app, workflow, { label, copy: true, sync, failure });
      }
      function RunSummary(props) {
        const { run, t, onSelect = () => {
        }, onMore = () => {
        } } = props;
        if (run === null) return h(
          "div",
          { className: "dsh-comfyui-run-empty" },
          h("p", { className: "dsh-comfyui-sheet-hint", role: "status" }, t("runEmpty")),
          libraryButton(t("runCanvas"), props.onCanvas, false, true)
        );
        const status = {
          queued: "queued",
          running: "runActive",
          success: "runCompleted",
          completed: "runCompleted",
          error: "runFailed",
          interrupted: "runInterrupted",
          cancelled: "runCancelled",
          lost: "runLost",
          unknown: "runChecking"
        };
        const observation = { unreachable: "runUnreachable", missing: "runMissing" };
        const node = run.node == null ? "" : t("runNode").replace("{{node}}", String(run.node));
        const progress = run.status === "running" ? runLabel(run, t) : run.status === "error" ? node : "";
        const notice = Object.hasOwn(observation, run.observation) ? t(observation[run.observation]) : "";
        const listed = Array.isArray(props.runs) ? props.runs : [];
        const latest = listed[0]?.promptId;
        const selected = (props.promptId ?? run.promptId) || latest || run.promptId;
        const choices = listed.some((item) => item.promptId === selected) ? listed : [...listed, { promptId: selected, submittedAt: run.startedAt }];
        const history = h(
          "div",
          { className: "dsh-comfyui-run-list" },
          h("select", {
            className: "dsh-comfyui-input",
            "aria-label": t("runHistory"),
            value: selected,
            disabled: choices.length === 1,
            onChange: (event) => onSelect(event.target.value === latest ? "" : event.target.value)
          }, choices.map((item) => {
            const time = item.submittedAt != null && new Date(item.submittedAt).toLocaleString(void 0, { hour12: false });
            return h(
              "option",
              { key: item.promptId, value: item.promptId, title: item.promptId },
              [time, item.promptId.slice(0, 8)].filter(Boolean).join(" \xB7 ")
            );
          })),
          selected === latest ? h("span", { className: "dsh-comfyui-sheet-hint" }, t("runFollowing")) : libraryButton(t("runLatest"), () => onSelect(""))
        );
        if (selected !== run.promptId) return h(
          "div",
          { className: "dsh-comfyui-sheet-body" },
          history,
          props.readFailed ? null : h("span", { className: "dsh-comfyui-sheet-hint", role: "status" }, t("runLoading"))
        );
        const items = Array.isArray(run.items) ? run.items : [];
        return h(
          "div",
          { className: "dsh-comfyui-sheet-body" },
          history,
          h(
            "strong",
            { className: "dsh-comfyui-run-result", role: "status", "data-status": run.status },
            t(Object.hasOwn(status, run.status) ? status[run.status] : "runUnknown")
          ),
          notice === "" ? null : h("span", { className: "dsh-comfyui-sheet-hint" }, notice),
          progress === "" ? null : h("span", { className: "dsh-comfyui-sheet-hint" }, progress),
          Array.isArray(run.overrides) && run.overrides.length > 0 ? h("span", { className: "dsh-comfyui-sheet-hint", role: "status" }, t("runOverrides").replace("{{fields}}", () => run.overrides.map((item) => `${item.nodeId}.${item.field}`).join(", "))) : null,
          run.error == null ? null : h("div", { className: "dsh-comfyui-sheet-message" }, run.error),
          items.length > 0 ? h("ul", { className: "dsh-comfyui-run-images" }, items.map((item) => {
            const url = `${PANEL_URL}view?${new URLSearchParams({ filename: item.filename, subfolder: item.subfolder, type: "output" })}`;
            return h("li", { key: item.id }, h(
              "a",
              {
                className: "dsh-comfyui-run-image",
                href: url,
                download: item.filename,
                "aria-label": t("runDownload").replace("{{filename}}", () => item.filename)
              },
              item.kind === "video" ? null : h("img", { src: `${url}&preview=webp`, alt: "", loading: "lazy", onError: (event) => {
                event.currentTarget.hidden = true;
              } }),
              h(
                "span",
                { className: "dsh-comfyui-run-file" },
                h("span", { title: item.filename }, item.filename),
                h("span", { className: "dsh-comfyui-sheet-hint" }, t("download"))
              )
            ), props.onReuse && /\.(png|jpe?g|webp)$/i.test(item.filename) ? h("button", {
              className: "dsh-comfyui-button dsh-comfyui-reuse",
              type: "button",
              disabled: props.busy,
              onClick: () => props.onReuse(item.id)
            }, t("copyInput")) : null);
          })) : run.status === "completed" && !run.offset ? h("span", { className: "dsh-comfyui-sheet-hint" }, t("runNoImages")) : null,
          run.previousOffset == null ? null : libraryButton(t("runPrevious"), () => onMore(run.previousOffset)),
          run.nextOffset == null ? null : libraryButton(t("runMore"), () => onMore(run.nextOffset)),
          h("code", { className: "dsh-comfyui-run-id", title: "prompt_id" }, run.promptId)
        );
      }
      function OutputsPage({ sessionId, t, onCanvas }) {
        const { run, busy, feedback } = useLibraryTask(t);
        const sheet = useRef(null);
        const [copy, setCopy] = useState(null);
        const [promptId, setPromptId] = useState("");
        const [page, setPage] = useState(null);
        const [body, setBody] = useState(void 0);
        const [readFailed, setReadFailed] = useState(false);
        useLayoutEffect(() => {
          if (sheet.current) sheet.current.scrollTop = 0;
        }, [body?.run?.promptId, body?.run?.offset]);
        useEffect(() => {
          const controller = new AbortController();
          let timer;
          const poll = async () => {
            try {
              const params = new URLSearchParams({ sessionId });
              if (promptId !== "") params.set("promptId", promptId);
              if (page) {
                params.set("offset", String(page.offset));
                params.set("pageFor", page.promptId);
              }
              const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5e3)]);
              const response = await fetch(`${STATE_URL2}?${params}`, { cache: "no-store", signal });
              if (!response.ok) throw new Error(`HTTP ${response.status}`);
              const next = await response.json();
              if (next?.ok !== true || !Array.isArray(next.runs) || next.run !== null && !Array.isArray(next.run?.items)) {
                throw new Error("Missing run state");
              }
              if (!controller.signal.aborted) {
                if (page && next.run?.promptId !== page.promptId) setPage(null);
                setBody(next);
                setReadFailed(false);
              }
            } catch {
              if (!controller.signal.aborted) setReadFailed(true);
            } finally {
              if (!controller.signal.aborted) timer = setTimeout(poll, 2e3);
            }
          };
          void poll();
          return () => {
            controller.abort();
            clearTimeout(timer);
          };
        }, [page, promptId, sessionId]);
        const activeCopy = copy?.promptId === body?.run?.promptId ? copy : null;
        const content = h(
          React.Fragment,
          null,
          activeCopy ? feedback : null,
          activeCopy?.input ? h("span", { className: "dsh-comfyui-sheet-saved", role: "status" }, `${t("copiedInput")} \xB7 ${activeCopy.input}`) : null,
          readFailed ? h("div", { className: "dsh-comfyui-sheet-message", role: "status" }, t("runReadFailed")) : null,
          body === void 0 ? readFailed ? null : h("div", { className: "dsh-comfyui-sheet-hint", role: "status" }, t("runLoading")) : h(RunSummary, {
            run: body.run,
            runs: body.runs,
            t,
            busy,
            promptId,
            readFailed,
            onCanvas,
            onSelect: (id) => {
              setPromptId(id);
              setPage(null);
              setCopy(null);
            },
            onMore: (offset) => setPage(offset ? { promptId: body.run.promptId, offset } : null),
            onReuse: (outputId) => run(async (signal) => {
              setCopy({ promptId: body.run.promptId });
              const result = await libraryRequest(sessionId, { action: "reuse", promptId: body.run.promptId, outputId }, signal);
              setCopy({ promptId: body.run.promptId, input: result.input });
            })
          })
        );
        return h(
          "section",
          { className: "dsh-comfyui-page dsh-comfyui-run-sheet", ref: sheet, "aria-label": t("outputs") },
          pageHeading(t("outputTitle")),
          content
        );
      }
      function ComfyPanel({ sessionId, t, compact, assistantOpen, onToggleAssistant, onDraft, panelDirtyRef, panelSessionRef, onSession }) {
        const iframeRef = useRef(null);
        const canvasBox = useRef({
          tabs: (
            /** @type {Map<string, any>} */
            /* @__PURE__ */ new Map()
          ),
          hold: false,
          ready: (
            /** @type {string | null} */
            null
          ),
          pending: (
            /** @type {any} */
            null
          ),
          from: (
            /** @type {string | null} */
            null
          ),
          deferred: false
        });
        const appRef = useRef(null);
        const lastForcedAtRef = useRef(0);
        const forceNextRef = useRef(false);
        const fittedRef = useRef(false);
        const workflowFileCacheRef = useRef(/* @__PURE__ */ new Map());
        const [status, setStatus] = useState("loading");
        const [bootSeconds, setBootSeconds] = useState(0);
        const [stats, setStats] = useState({ nodes: 0, links: 0, revision: 0, name: null, tabs: 0 });
        const [message, setMessage] = useState("");
        const [run, setRun] = useState(null);
        const runRef = useRef(null);
        runRef.current = run;
        const cancelTimerRef = useRef(null);
        const [runClock, setRunClock] = useState(0);
        const [previewUrl, setPreviewUrl] = useState("");
        const [lastSyncAt, setLastSyncAt] = useState(0);
        const [notice, setNotice] = useState(null);
        const [editingWindow, setEditingWindow] = useState(true);
        const eventRef = useRef({ pending: null, timer: null, sentAt: 0 });
        const servicePoll = useRef(null);
        const [frameKey, setFrameKey] = useState(0);
        const previousService = useRef(null);
        const [service, setService] = useState(null);
        const [page, setPage] = useState("canvas");
        const canvasButton = useRef(
          /** @type {HTMLButtonElement | null} */
          null
        );
        useEffect(() => {
          if (page === "canvas" || compact && assistantOpen) return void 0;
          const escape = (event) => {
            if (event.key !== "Escape" || event.defaultPrevented || event.repeat || isComposingKey(event)) return;
            const desk = canvasButton.current?.closest(".dsh-comfyui-desk");
            if (!desk?.getClientRects().length || desk.closest('[inert], [aria-hidden="true"]')) return;
            if (event.target !== document.body && event.target !== document && !desk.contains(event.target)) return;
            if (document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return;
            event.preventDefault();
            event.stopPropagation();
            const back = (
              /** @type {HTMLButtonElement | null} */
              desk.querySelector(".dsh-comfyui-library [data-back]")
            );
            if (back) return back.click();
            setPage("canvas");
            canvasButton.current?.focus();
          };
          document.addEventListener("keydown", escape);
          return () => document.removeEventListener("keydown", escape);
        }, [page, compact, assistantOpen]);
        const discovery = useRef(null);
        const [serviceEdits, setServiceEdits] = useState({});
        const { values: form, dirty: settingsDirty, editable, needsSave } = serviceForm(service, serviceEdits);
        const [serviceReadError, setServiceReadError] = useState(false);
        const [refreshing, setRefreshing] = useState(false);
        const [checkedPath, setCheckedPath] = useState(null);
        const [serviceBusy, setServiceBusy] = useState(false);
        const [serviceNote, setServiceNote] = useState(
          /** @type {{ tone: 'ok' | 'error' | 'refresh', text: string, launch?: boolean } | null} */
          null
        );
        useEffect(() => {
          if (!serviceNote || serviceNote.tone === "error") return void 0;
          const timer = setTimeout(() => setServiceNote(null), 2500);
          return () => clearTimeout(timer);
        }, [serviceNote]);
        const serverStarting = service !== null && (service.state === "starting" || service.state === "restarting");
        const serverStopped = service !== null && service.health === false && !serverStarting && !probeMissed(service);
        const servicePeriod = servicePollMs(service);
        const readApp = useCallback(() => {
          const app = panelApp(iframeRef.current?.contentWindow);
          if (app === null) return null;
          appRef.current = app;
          return app;
        }, []);
        const readEditor = useCallback(() => {
          const app = readApp();
          return app === null ? null : createEditorAdapter(app, iframeRef.current?.contentWindow);
        }, [readApp]);
        const previewRef = useRef(false);
        useLayoutEffect(() => {
          panelDirtyRef.current = () => settingsDirty || previewRef.current || hasUnsavedWorkflow(readApp());
          return () => {
            panelDirtyRef.current = null;
          };
        }, [panelDirtyRef, settingsDirty, readApp]);
        const loopRef = useRef(null);
        const tRef = useRef(t);
        tRef.current = t;
        const postRef = useRef(null);
        const post = useCallback(async (payload) => {
          const id = typeof payload?.sessionId === "string" && payload.sessionId.length > 0 ? payload.sessionId : sessionId;
          const response = await fetch(`${STATE_URL2}?sessionId=${encodeURIComponent(id)}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(payload)
          });
          if (!response.ok) throw new Error(`${t("syncFailed")} HTTP ${response.status}`);
          return response.json().catch(() => null);
        }, [sessionId, t]);
        postRef.current = post;
        if (canvasBox.current.ready === null && typeof sessionId === "string" && sessionId.length > 0) {
          canvasBox.current.ready = sessionId;
        }
        if (canvasBox.current.ready !== sessionId) canvasBox.current.hold = true;
        if (loopRef.current === null || loopRef.current.sessionId !== sessionId) {
          loopRef.current = {
            sessionId,
            sync: createSync({
              sessionId,
              editor: readEditor,
              post: (payload) => postRef.current(payload),
              now: () => Date.now(),
              connectionId: () => connectionIdRef.current,
              onPost: () => {
                forceNextRef.current = false;
                setStatus("syncing");
                setMessage("");
              },
              bridgeError: () => tRef.current("bridgeUnavailable"),
              allow: () => canvasBox.current.hold !== true && canvasBox.current.ready === sessionId
            })
          };
        }
        const loop = loopRef.current.sync;
        const loadService = useCallback(async (manual = false) => {
          if (manual) {
            servicePoll.current?.abort();
            servicePoll.current = null;
            setRefreshing(true);
          }
          if (servicePoll.current) return;
          const request = new AbortController();
          servicePoll.current = request;
          try {
            const signal = AbortSignal.any([request.signal, AbortSignal.timeout(1e4)]);
            const response = await fetch(SERVICE_URL, { signal, cache: "no-store" });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const data = await response.json();
            signal.throwIfAborted();
            if (data?.ok !== true) throw new Error("Missing service status");
            setService(data);
            setServiceReadError(false);
            if (manual) setServiceNote({ tone: "refresh", text: tRef.current("serverRefreshed") });
          } catch {
            if (!request.signal.aborted) setServiceReadError(true);
          } finally {
            if (servicePoll.current === request) servicePoll.current = null;
            if (manual) setRefreshing(false);
          }
        }, []);
        const serviceAction = async (action) => {
          if (serviceBusy) return;
          if (action === "stop" && !window.confirm(t("serverConfirmStop"))) return;
          if (action === "restart" && !window.confirm(t("serverConfirmRestart"))) return;
          servicePoll.current?.abort();
          setServiceBusy(true);
          setServiceNote(null);
          setCheckedPath(null);
          const signal = AbortSignal.timeout(3e4);
          try {
            const body = { action };
            if (action === "check" || action === "save" || action === "start" && needsSave) body.settings = form;
            const response = await fetch(SERVICE_URL, {
              method: "POST",
              signal,
              headers: { "content-type": "application/json" },
              body: JSON.stringify(body)
            });
            const data = await response.json().catch(() => ({}));
            signal.throwIfAborted();
            if (!response.ok || data?.ok !== true) throw new Error(data?.error ?? `HTTP ${response.status}`);
            if (action === "check") {
              setCheckedPath({ cwd: form.cwd, command: data.command });
              return;
            }
            setService(data);
            setServiceReadError(false);
            if (body.settings) setServiceEdits({});
            if (action === "save" && data.durable !== false && !data.restartRequired) setServiceNote({ tone: "ok", text: t("serverSaved") });
          } catch (error) {
            setServiceNote({
              tone: "error",
              launch: action === "start" || action === "restart",
              text: signal.aborted ? t("serverTimedOut") : `${t(action === "check" ? "serverCheckFailed" : "serverFailed")}: ${error instanceof Error ? error.message : String(error)}`
            });
          } finally {
            setServiceBusy(false);
          }
        };
        const adoptWorkflowName = useCallback(async (app, name) => {
          const win = iframeRef.current?.contentWindow;
          if (win === null || win === void 0) return false;
          if (typeof name !== "string" || name.length === 0) return false;
          const cache = workflowFileCacheRef.current;
          let exists = cache.get(name);
          if (exists === void 0) {
            exists = await workflowFileExists(win, name);
            cache.set(name, exists);
          }
          if (!exists) return false;
          if (!bindWorkflowLabel(app, name)) return false;
          loopRef.current?.sync.adopt(name);
          return true;
        }, []);
        const applySync = useCallback((app, result) => {
          if (result.posted !== true) return;
          if (result.accepted === false) {
            setStatus((current) => current === "syncing" ? "ready" : current);
            return;
          }
          setStats({ nodes: result.nodes, links: result.links, revision: result.revision, name: result.name, tabs: result.tabs });
          if (result.adoptName !== null) void adoptWorkflowName(app, result.adoptName);
          setLastSyncAt(result.at);
          setStatus("ready");
          if (!fittedRef.current && visibleRect(app.canvas) !== null && nodeBounds(app.rootGraph ?? app.graph) !== null) {
            fittedRef.current = true;
            void frameLoadedGraph(app).catch(() => {
            });
          }
        }, [adoptWorkflowName]);
        const pushNow = useCallback(async (force) => {
          const app = readApp();
          if (app === null) {
            setStatus("loading");
            setMessage(t("bridgeUnavailable"));
            return { posted: false };
          }
          try {
            const result = await loop.push(force);
            applySync(app, result);
            return result;
          } catch (error) {
            setStatus("error");
            setMessage(error instanceof Error ? error.message : String(error));
            throw error;
          }
        }, [applySync, loop, readApp, t]);
        const syncNow = useCallback(async (force = true) => {
          try {
            const result = await pushNow(force);
            return result.posted === true && result.accepted !== false;
          } catch {
            return false;
          }
        }, [pushNow]);
        const sessionCanvasRef = useRef({ pushNow, readApp, onSession });
        sessionCanvasRef.current = { pushNow, readApp, onSession };
        const prepareNew = useCallback(async () => {
          const box = canvasBox.current;
          const app = readApp();
          if (app === null) {
            box.deferred = true;
            return null;
          }
          box.deferred = false;
          if (box.pending != null) return false;
          const from = sessionId;
          const active = app.extensionManager?.workflow?.activeWorkflow ?? null;
          box.hold = true;
          box.from = from;
          if (active != null) box.tabs.set(from, active);
          try {
            await loop.settled();
            const opened = await openBlankTab(app, blankWorkflowGraph(iframeRef.current?.contentWindow));
            if (canvasBox.current.from !== from) throw new Error("The session changed while opening a blank tab");
            box.pending = opened.active;
            return true;
          } catch (error) {
            box.pending = null;
            const previous = typeof from === "string" ? box.tabs.get(from) : null;
            const restored = previous == null || await showOpenTab(app, previous).catch(() => false);
            box.from = null;
            box.hold = restored === true ? false : true;
            if (restored === true && typeof from === "string") box.ready = from;
            if (restored === true) {
              loop.reset();
              try {
                await pushNow(true);
              } catch {
              }
            }
            setStatus("error");
            setMessage(error instanceof Error ? error.message : String(error));
            return false;
          }
        }, [loop, pushNow, readApp, sessionId]);
        const abortNew = useCallback(async () => {
          const box = canvasBox.current;
          const app = readApp();
          const blank = box.pending;
          const from = box.from ?? box.ready;
          const previous = typeof from === "string" ? box.tabs.get(from) : null;
          box.pending = null;
          box.from = null;
          box.deferred = false;
          const restored = previous == null || await showOpenTab(app, previous).catch(() => false);
          if (app != null && blank != null) await closeIdleTab(app, blank, previous);
          if (restored !== true) {
            box.hold = true;
            return;
          }
          box.hold = false;
          if (typeof from === "string") box.ready = from;
          loop.reset();
          try {
            await pushNow(true);
          } catch {
          }
        }, [loop, pushNow, readApp]);
        useLayoutEffect(() => {
          if (panelSessionRef == null) return void 0;
          panelSessionRef.current = { prepareNew, abortNew };
          return () => {
            if (panelSessionRef.current?.prepareNew === prepareNew) panelSessionRef.current = null;
          };
        }, [abortNew, panelSessionRef, prepareNew]);
        useEffect(() => {
          const box = canvasBox.current;
          if (box.ready === sessionId && box.pending == null && box.hold !== true) return void 0;
          let cancelled = false;
          let timer;
          const target = sessionId;
          const attempt = async () => {
            if (cancelled) return;
            const app = sessionCanvasRef.current.readApp();
            if (app === null) {
              timer = setTimeout(() => {
                void attempt();
              }, 400);
              return;
            }
            const sync = loopRef.current?.sync;
            try {
              await sync?.settled?.();
              if (cancelled) return;
              if (box.pending != null) {
                const active = app.extensionManager?.workflow?.activeWorkflow ?? null;
                if (active !== box.pending || liveNodeCount(app) !== 0) {
                  throw new Error("The new tab is not an empty graph");
                }
                box.tabs.set(target, box.pending);
                box.pending = null;
                box.from = null;
              } else {
                const known = box.tabs.get(target);
                const knownOpen = known != null && openTabEntries(app).includes(known);
                if (!knownOpen) {
                  const summary = await readSessionMirror(target);
                  if (cancelled) return;
                  if (sessionCanvasAction(false, summary) === "occupied") {
                    setStatus("error");
                    setMessage("This session already has a graph. This page will not overwrite it.");
                    return;
                  }
                }
                box.from = box.ready;
                await adoptSessionCanvas(app, {
                  sessionId: target,
                  from: box.ready,
                  tabs: box.tabs,
                  blank: blankWorkflowGraph(iframeRef.current?.contentWindow)
                });
                if (cancelled) return;
                box.from = null;
              }
              if (cancelled) return;
              box.deferred = false;
              box.ready = target;
              box.hold = false;
              sync?.reset();
              try {
                await sessionCanvasRef.current.pushNow(true);
              } catch {
              }
            } catch (error) {
              if (cancelled) return;
              const back = typeof box.from === "string" ? box.from : box.ready;
              const deferred = box.deferred === true;
              box.pending = null;
              box.from = null;
              box.deferred = false;
              if (!deferred && typeof back === "string" && back !== target) {
                await showOpenTab(app, box.tabs.get(back)).catch(() => {
                });
                box.ready = back;
                box.hold = false;
                sessionCanvasRef.current.onSession?.(back);
              } else {
                box.hold = true;
              }
              setStatus("error");
              setMessage(error instanceof Error ? error.message : String(error));
            }
          };
          void attempt();
          return () => {
            cancelled = true;
            clearTimeout(timer);
          };
        }, [sessionId]);
        const editorHooks = useCallback(() => ({
          liteGraph: iframeRef.current?.contentWindow?.LiteGraph,
          sync: async () => (await pushNow(true)).hostRevision ?? null
        }), [pushNow]);
        const applyOperations = useCallback(async (app, operations, options = {}) => {
          const adapter = createEditorAdapter(app, iframeRef.current?.contentWindow, editorHooks());
          return adapter.applyEdits(operations, {
            atomic: options.atomic === true,
            onApplied: options.onApplied ?? ((summary, touched) => {
              setNotice({ text: `${t("modelEdited")}: ${summary}`, at: Date.now() });
              flashNodes(app, touched);
            })
          });
        }, [editorHooks, t]);
        const applyWorkflow = useCallback((app, workflow, name) => {
          const adapter = createEditorAdapter(app, iframeRef.current?.contentWindow, {
            sync: async () => syncNow(true)
          });
          return adapter.loadWorkflow(workflow, {
            fit: () => adapter.frameLoadedGraph(),
            name
          });
        }, [syncNow]);
        const switchToTab = useCallback((app, target) => {
          const adapter = createEditorAdapter(app, iframeRef.current?.contentWindow, {
            sync: async () => syncNow(true)
          });
          return adapter.switchTab(target, { fit: () => adapter.frameLoadedGraph() });
        }, [syncNow]);
        const closeEditorTab = useCallback((app, target) => {
          const adapter = createEditorAdapter(app, iframeRef.current?.contentWindow, {
            sync: async () => syncNow(true)
          });
          return adapter.closeTab(target);
        }, [syncNow]);
        const runCommand = useCallback(async (app, command) => {
          if (command.kind === "screenshot") {
            return createEditorAdapter(app, iframeRef.current?.contentWindow).captureScreenshot();
          }
          if (command.kind === "workflow") return applyWorkflow(app, command.workflow, command.name);
          if (command.kind === "switch-tab") return switchToTab(app, { name: command.name, path: command.path });
          if (command.kind === "close-tab") return closeEditorTab(app, { name: command.name, path: command.path });
          assertEditTarget(app, command, connectionIdRef.current);
          return applyOperations(app, command.operations ?? [], { atomic: command.atomic === true });
        }, [applyOperations, applyWorkflow, switchToTab, closeEditorTab]);
        const commandRef = useRef(null);
        commandRef.current = runCommand;
        const connectionIdRef = useRef(
          typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `panel-${Date.now()}-${Math.random().toString(16).slice(2)}`
        );
        const receiptCacheRef = useRef(/* @__PURE__ */ new Map());
        const rememberReceipt = useCallback((payload) => {
          const cache = receiptCacheRef.current;
          const now = Date.now();
          for (const [id, entry] of cache) {
            if (now - entry.at > COMMAND_RECEIPT_TTL_MS2) cache.delete(id);
          }
          const previous = cache.get(payload.id);
          cache.set(payload.id, { at: previous?.at ?? now, payload, accepted: false });
          if (cache.size <= COMMAND_RECEIPT_CACHE_MAX) return;
          const ordered = [...cache.entries()].sort((a, b) => a[1].at - b[1].at);
          const excess = ordered.length - COMMAND_RECEIPT_CACHE_MAX;
          for (let i = 0; i < excess; i += 1) cache.delete(ordered[i][0]);
        }, []);
        const markReceiptAccepted = (id) => {
          const entry = receiptCacheRef.current.get(id);
          if (entry !== void 0) entry.accepted = true;
        };
        const postCommandResult = useCallback(async (payload, retries = COMMAND_RECEIPT_RETRIES) => {
          const body = {
            ...payload,
            connectionId: connectionIdRef.current
          };
          rememberReceipt(body);
          let lastError = null;
          for (let attempt = 0; attempt <= retries; attempt += 1) {
            try {
              const response = await fetch(COMMAND_RESULT_URL, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify(body)
              });
              if (response.ok) {
                markReceiptAccepted(body.id);
                return true;
              }
              lastError = new Error(`command result HTTP ${response.status}`);
            } catch (error) {
              lastError = error;
            }
          }
          if (retries > 0) console.warn("dsh-comfyui: failed to post command result; it will be resent on the next poll", lastError);
          return false;
        }, [rememberReceipt]);
        useEffect(() => {
          if (sessionId === void 0 || sessionId === null) return void 0;
          let disposed = false;
          const abort = new AbortController();
          const loop2 = async () => {
            while (!disposed) {
              try {
                const response = await fetch(COMMAND_POLL_URL, {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({
                    sessionId,
                    timeoutMs: 2e4,
                    connectionId: connectionIdRef.current
                  }),
                  signal: abort.signal
                });
                if (!response.ok) throw new Error(`command poll HTTP ${response.status}`);
                const data = await response.json();
                if (typeof data?.editing === "boolean") {
                  setEditingWindow(data.editing);
                  loopRef.current?.sync?.setEditing?.(data.editing);
                }
                await flushCommandReceipts(receiptCacheRef.current, (payload2) => postCommandResult(payload2, 0));
                const command = data?.command;
                if (command === void 0 || command === null) continue;
                const cached = typeof command.id === "string" ? receiptCacheRef.current.get(command.id) : void 0;
                if (cached !== void 0) {
                  await postCommandResult(cached.payload);
                  continue;
                }
                if (disposed) {
                  await postCommandResult({
                    sessionId,
                    id: command.id,
                    ok: false,
                    error: "The ComfyUI editor is closed. Return to ComfyUI and retry."
                  });
                  break;
                }
                let payload;
                try {
                  const app = readApp();
                  if (app === null) throw new Error("The ComfyUI panel is still loading");
                  const value = await commandRef.current(app, command);
                  payload = { sessionId, id: command.id, ok: true, value };
                } catch (error) {
                  if (error instanceof WorkflowChangedError || error?.code === "WORKFLOW_CHANGED") {
                    payload = {
                      sessionId,
                      id: command.id,
                      ok: false,
                      error: error instanceof Error ? error.message : "The active graph changed after it was read.",
                      value: {
                        ok: false,
                        code: "WORKFLOW_CHANGED",
                        message: error instanceof Error ? error.message : "The active graph changed after it was read.",
                        retryable: false
                      }
                    };
                  } else if (error instanceof AtomicSnapshotUnavailableError || error?.code === "ATOMIC_SNAPSHOT_UNAVAILABLE") {
                    payload = {
                      sessionId,
                      id: command.id,
                      ok: false,
                      error: error instanceof Error ? error.message : "Atomic edit refused: the editor could not snapshot the canvas, so nothing was changed.",
                      value: {
                        ok: false,
                        code: "ATOMIC_SNAPSHOT_UNAVAILABLE",
                        message: error instanceof Error ? error.message : "Atomic edit refused: the editor could not snapshot the canvas, so nothing was changed.",
                        retryable: false
                      }
                    };
                  } else {
                    payload = {
                      sessionId,
                      id: command.id,
                      ok: false,
                      error: error instanceof Error ? error.message : String(error),
                      ...error instanceof EditBatchError ? { value: error.receipt } : {}
                    };
                  }
                }
                await postCommandResult(payload);
              } catch {
                if (disposed) break;
                await new Promise((resolve) => setTimeout(resolve, 3e3));
              }
            }
          };
          void loop2();
          return () => {
            disposed = true;
            abort.abort();
          };
        }, [postCommandResult, readApp, sessionId]);
        const postEvent = useCallback((event) => {
          if (sessionId === void 0 || sessionId === null) return;
          const box = eventRef.current;
          const send = (payload) => {
            void fetch(EVENT_URL, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ sessionId, event: payload })
            }).catch(() => {
            });
          };
          const displaced = offerRelayEvent(box, event);
          if (displaced !== null) send(displaced);
          if (box.timer !== null) return;
          const wait = Math.max(0, 200 - (Date.now() - box.sentAt));
          box.timer = setTimeout(() => {
            box.timer = null;
            const payload = box.pending;
            box.pending = null;
            if (payload === null) return;
            box.sentAt = Date.now();
            send(payload);
          }, wait);
        }, [sessionId]);
        const applyEvent = useCallback((event) => {
          setRun((current) => applyRunEvent(current, event, Date.now()));
        }, []);
        const clearCancelTimer = useCallback(() => {
          if (cancelTimerRef.current === null) return;
          clearTimeout(cancelTimerRef.current);
          cancelTimerRef.current = null;
        }, []);
        const cancelRun = useCallback(async () => {
          const current = runRef.current;
          if (current === null || current === void 0 || current.status !== "running") return;
          if (current.cancel === "busy") return;
          const promptId = typeof current.promptId === "string" ? current.promptId : "";
          if (promptId === "") return;
          clearCancelTimer();
          setRun((value) => value !== null && value.promptId === promptId && value.status === "running" ? applyRunEvent(value, { kind: "cancel", state: "busy" }) : value);
          try {
            const response = await fetch(INTERRUPT_URL, {
              method: "POST",
              headers: { "content-type": "application/json" },
              credentials: "same-origin",
              body: JSON.stringify({ prompt_id: promptId })
            });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            cancelTimerRef.current = setTimeout(() => {
              cancelTimerRef.current = null;
              setRun((value) => value !== null && value.promptId === promptId && value.status === "running" && value.cancel === "busy" ? applyRunEvent(value, { kind: "cancel", state: "none" }) : value);
            }, CANCEL_FALLBACK_MS);
          } catch {
            clearCancelTimer();
            setRun((value) => value !== null && value.promptId === promptId && value.status === "running" ? applyRunEvent(value, { kind: "cancel", state: "failed" }) : value);
          }
        }, [clearCancelTimer]);
        const cancelScope = run === null ? "" : `${run.promptId ?? ""}:${run.status ?? ""}`;
        useEffect(() => clearCancelTimer, [cancelScope, clearCancelTimer]);
        useEffect(() => {
          if (sessionId === void 0 || sessionId === null) return void 0;
          let attached = null;
          const detach = () => {
            if (attached === null) return;
            attached.detach();
            attached = null;
          };
          const editorApi = () => {
            const win = iframeRef.current?.contentWindow;
            for (const candidate of [win?.comfyAPI?.app?.app?.api, win?.comfyAPI?.api?.api]) {
              if (typeof candidate?.addEventListener === "function") return candidate;
            }
            return null;
          };
          const attach = () => {
            const api = editorApi();
            if (api === null) return;
            if (attached !== null && attached.api === api) return;
            detach();
            attached = { api, detach: relayEditorEvents(api, { applyEvent, postEvent }) };
          };
          attach();
          const timer = setInterval(attach, 1e3);
          return () => {
            clearInterval(timer);
            detach();
          };
        }, [applyEvent, postEvent, sessionId]);
        const runningStartedAt = run !== null && run.status === "running" && typeof run.startedAt === "number" ? run.startedAt : null;
        useEffect(() => {
          if (runningStartedAt === null) return void 0;
          const timer = setInterval(() => setRunClock(Date.now()), 1e3);
          return () => clearInterval(timer);
        }, [runningStartedAt]);
        const previewBlob = run?.preview?.blob ?? null;
        useEffect(() => {
          if (previewBlob === null) {
            setPreviewUrl("");
            return void 0;
          }
          if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return void 0;
          let url = "";
          try {
            url = URL.createObjectURL(previewBlob);
          } catch {
            setPreviewUrl("");
            return void 0;
          }
          setPreviewUrl(url);
          return () => URL.revokeObjectURL(url);
        }, [previewBlob]);
        useEffect(() => {
          if (sessionId === void 0 || sessionId === null) return void 0;
          let disposed = false;
          let timer;
          const tick = async () => {
            if (disposed) return;
            if (document.visibilityState !== "visible") return;
            const app = readApp();
            if (app === null) {
              setStatus((current) => current === "ready" ? "loading" : current);
              return;
            }
            try {
              const due = Date.now() - lastForcedAtRef.current > 3e4;
              if (due) lastForcedAtRef.current = Date.now();
              const force = forceNextRef.current || due;
              forceNextRef.current = false;
              applySync(app, await loop.push(force));
            } catch (error) {
              setStatus("error");
              setMessage(error instanceof Error ? error.message : String(error));
            }
          };
          timer = setInterval(() => {
            void tick();
          }, 1200);
          void tick();
          return () => {
            disposed = true;
            clearInterval(timer);
          };
        }, [applySync, loop, readApp, sessionId]);
        useEffect(() => {
          if (serviceBusy) return;
          void loadService();
          const timer = setInterval(() => {
            if (document.visibilityState === "visible") void loadService();
          }, servicePeriod);
          return () => {
            servicePoll.current?.abort();
            servicePoll.current = null;
            clearInterval(timer);
          };
        }, [loadService, servicePeriod, serviceBusy]);
        const reload = useCallback(() => {
          if (iframeRef.current === null) return;
          const box = canvasBox.current;
          box.tabs.clear();
          box.pending = null;
          box.from = null;
          if (box.hold !== true && typeof sessionId === "string" && sessionId.length > 0) box.ready = sessionId;
          loopRef.current?.sync.reset();
          appRef.current = null;
          fittedRef.current = false;
          workflowFileCacheRef.current.clear();
          setRun(null);
          setStatus("loading");
          setMessage("");
          setFrameKey((key) => key + 1);
        }, [sessionId]);
        useEffect(() => {
          if (service === null) return;
          const previous = previousService.current;
          if (probeMissed(service) && previous?.health === false) return;
          previousService.current = service;
          if (shouldReloadEditor(previous, service, !!appRef.current)) reload();
        }, [service, reload]);
        useEffect(() => {
          const counting = !serverStopped && (status === "loading" || serverStarting);
          if (!counting) {
            setBootSeconds(0);
            return void 0;
          }
          setBootSeconds(0);
          const started = Date.now();
          const timer = setInterval(() => {
            setBootSeconds(Math.round((Date.now() - started) / 1e3));
          }, 1e3);
          return () => clearInterval(timer);
        }, [serverStarting, serverStopped, status]);
        useEffect(() => {
          if (notice === null) return void 0;
          const timer = setTimeout(() => setNotice(null), 4500);
          return () => clearTimeout(timer);
        }, [notice]);
        const syncTime = new Date(lastSyncAt);
        const syncClock = `${String(syncTime.getHours()).padStart(2, "0")}:${String(syncTime.getMinutes()).padStart(2, "0")}`;
        const syncBase = status === "syncing" ? t("syncPending") : lastSyncAt > 0 ? t("syncedAt").replace("{{time}}", syncClock) : "";
        const syncLabel = editingWindow ? syncBase : [syncBase, t("viewOnly")].filter((part) => part !== "").join(" \xB7 ");
        const runText = runLabel(run, t, runningStartedAt === null ? Date.now() : Math.max(Date.now(), runClock));
        const filesTitle = run !== null && Array.isArray(run.files) && run.files.length > 0 ? run.files.join(" \xB7 ") : "";
        const previewNode = run?.preview?.nodeId;
        const previewTitle = previewNode === null || previewNode === void 0 ? filesTitle : [t("runNode").replace("{{node}}", String(previewNode)), filesTitle].filter((part) => part !== "").join(" \xB7 ");
        if (sessionId === void 0 || sessionId === null) {
          return h(
            "div",
            { className: "dsh-comfyui-panel" },
            h("div", { className: "dsh-comfyui-notice" }, t("noSession"))
          );
        }
        const dir = form.cwd.trim();
        const plan = barPlan({ status, service, busy: serviceBusy || serviceReadError, dir, t });
        const stage = overlayPlan({ status, service, bootSeconds, dir, t });
        const failure = serviceNote?.tone === "error" ? serviceNote.text : stage.failed ? stage.hint : "";
        if (stage.stage === "stopped") {
          if (needsSave || serviceNote?.launch || serviceReadError) stage.canStart = false;
          if (serviceReadError || serviceNote?.launch) stage.hint = serviceReadError ? t("serverReadError") : failure;
          else if (needsSave && !stage.needDir) stage.hint = t("serverPick");
        }
        const mode = service?.remote ? "serverRemote" : service?.configured ? "serverProfile" : service?.attached ? "serverAttached" : plan.healthy && !plan.owned ? "barExternal" : "serverPanel";
        const cpuAdvice = cpuModeFix(service, t, "serverCpuModeFixHere");
        const navigate = (next) => {
          if (compact && assistantOpen) onToggleAssistant();
          setPage(next);
          if (next === "canvas") canvasButton.current?.focus();
        };
        const launchEdited = settingsDirty && Object.keys(serviceEdits).some((key) => key !== "autoStart");
        const nextStart = plan.healthy && launchEdited ? plan.owned ? "serverNext" : "serverNextExternal" : service?.restartRequired && service.durable !== false ? "serverPending" : null;
        const editService = (key, value) => {
          setServiceNote(null);
          setCheckedPath(null);
          setServiceEdits((current) => {
            const next = { ...current, [key]: value };
            if (value === serviceForm(service, {}).values[key]) delete next[key];
            return next;
          });
        };
        const pathField = (key, label, placeholder) => h(
          "label",
          { className: "dsh-comfyui-field" },
          h("span", null, t(label)),
          h("input", {
            className: "dsh-comfyui-input",
            name: key,
            value: form[key],
            placeholder: t(placeholder),
            spellCheck: false,
            disabled: serviceBusy,
            onChange: (event) => editService(key, event.target.value)
          })
        );
        const checkField = (key, label) => h(
          "label",
          { className: "dsh-comfyui-check" },
          h("input", {
            type: "checkbox",
            name: key,
            checked: form[key],
            disabled: serviceBusy,
            onChange: (event) => editService(key, event.target.checked)
          }),
          t(label)
        );
        const hint = (text) => h("div", { className: "dsh-comfyui-sheet-hint" }, text);
        const settingsPage = page === "server" && h(
          "section",
          {
            className: "dsh-comfyui-page dsh-comfyui-settings-sheet",
            "aria-label": t("settings")
          },
          pageHeading(t("serverTitle")),
          h(
            "div",
            { className: "dsh-comfyui-server-card" },
            h(
              "div",
              { className: "dsh-comfyui-library-row" },
              h("strong", null, t("serverControls")),
              service && h("span", { className: "dsh-comfyui-server-mode" }, t(mode))
            ),
            h(
              "div",
              { className: "dsh-comfyui-library-row" },
              h(
                "div",
                { style: { marginInlineEnd: "auto", minWidth: 0 } },
                service && h("code", { className: "dsh-comfyui-server-origin" }, service.origin),
                hint(serviceReadError ? t("serverReadError") : service ? plan.chipTitle : t("serverReading"))
              ),
              h(
                "div",
                { className: "dsh-comfyui-library-row dsh-comfyui-service-actions" },
                libraryButton(t(refreshing ? "serverReading" : "serverRefresh"), () => {
                  void loadService(true);
                }, serviceBusy || refreshing),
                !service?.remote && plan.actions.map((action) => h("button", {
                  key: action.action,
                  className: "dsh-comfyui-button",
                  "data-action": action.action,
                  type: "button",
                  disabled: action.disabled,
                  title: action.title,
                  onClick: () => {
                    void serviceAction(action.action);
                  }
                }, icon(action.action, 15), action.action === "start" && needsSave && !plan.healthy && !serverStarting ? t("serverSaveStart") : action.label)),
                !service?.remote && plan.owned && service.state === "running" && h("button", {
                  type: "button",
                  className: "dsh-comfyui-button",
                  "data-action": "restart",
                  disabled: serviceBusy || settingsDirty || serviceReadError,
                  title: settingsDirty ? t("serverDirty") : t("serverRestart"),
                  onClick: () => {
                    void serviceAction("restart");
                  }
                }, t(service.restartRequired ? "serverApply" : "serverRestart"))
              )
            ),
            service?.remote ? hint(t("serverRemoteHint")) : plan.healthy && !plan.owned ? hint(t("serverExternalHint")) : null,
            service?.configured && !service.remote && hint(t("serverProfileHint")),
            failure && h(
              "div",
              { className: "dsh-comfyui-sheet-message", role: "alert" },
              failure,
              stage.log && h("div", null, h("code", null, stage.log))
            ),
            serviceNote?.tone === "refresh" && h("span", { className: "dsh-comfyui-sheet-saved", role: "status" }, serviceNote.text),
            service?.durable === false && h("div", { className: "dsh-comfyui-sheet-message", role: "status" }, t("serverMemory"))
          ),
          editable && h(
            "div",
            { className: "dsh-comfyui-server-card" },
            h("strong", null, t("directories")),
            h(
              "div",
              { className: "dsh-comfyui-library-row dsh-comfyui-path-row" },
              pathField("cwd", "serverDir", "serverDirHint"),
              libraryButton(t("serverCheck"), () => {
                void serviceAction("check");
              }, serviceBusy || !dir)
            ),
            checkedPath?.cwd === form.cwd && h(
              "div",
              { className: "dsh-comfyui-sheet-saved", role: "status" },
              t("serverChecked"),
              " \xB7 ",
              h("code", null, checkedPath.command)
            ),
            cpuAdvice && hint(cpuAdvice),
            h(
              "details",
              { key: cpuAdvice, open: cpuAdvice ? true : void 0 },
              h("summary", null, t("serverAdvanced")),
              hint(t("serverPathHelp")),
              pathField("inputDir", "serverInputDir", "serverInputDirHint"),
              pathField("outputDir", "serverOutputDir", "serverOutputDirHint"),
              checkField("cpuMode", "serverCpuMode"),
              hint(t("serverCpuModeHint"))
            ),
            nextStart && h("div", { className: "dsh-comfyui-callout", role: "status", "data-saved": nextStart === "serverPending" }, t(nextStart)),
            h(
              "div",
              { className: "dsh-comfyui-sheet-foot" },
              checkField("autoStart", "serverAutoStart"),
              serviceNote?.tone === "ok" && h("span", { className: "dsh-comfyui-sheet-saved", role: "status" }, serviceNote.text),
              h(
                "div",
                { className: "dsh-comfyui-library-row" },
                settingsDirty && nextStart !== "serverNext" && hint(t("serverDirty")),
                settingsDirty && libraryButton(t("serverUndo"), () => {
                  setServiceEdits({});
                  setServiceNote(null);
                  setCheckedPath(null);
                }, serviceBusy),
                h("button", {
                  className: "dsh-comfyui-button",
                  "data-variant": "primary",
                  type: "button",
                  disabled: serviceBusy || !dir || !needsSave && service.durable !== false,
                  onClick: () => {
                    void serviceAction("save");
                  }
                }, t("serverSave"))
              )
            )
          )
        );
        return h(
          React.Fragment,
          null,
          h(TopBar, {
            stats,
            syncLabel,
            syncAt: lastSyncAt,
            runText,
            previewUrl,
            previewTitle,
            filesTitle,
            run,
            plan,
            page,
            canvasButton,
            onPage: navigate,
            assistantOpen,
            onToggleAssistant,
            t,
            onCancel: () => {
              void cancelRun();
            }
          }),
          h(
            "div",
            { className: "dsh-comfyui-panel", inert: compact && assistantOpen ? "inert" : void 0 },
            message === "" ? null : h("div", { className: "dsh-comfyui-notice", "data-tone": status === "error" ? "error" : "info" }, message),
            // Keep the editor at its real size. React 18 forwards inert only as a string attribute.
            h(
              "div",
              { className: "dsh-comfyui-stage", inert: page === "canvas" ? void 0 : "inert" },
              h("iframe", {
                key: frameKey,
                ref: iframeRef,
                className: "dsh-comfyui-frame",
                title: t("title"),
                src: PANEL_URL,
                allow: "clipboard-read; clipboard-write; fullscreen",
                onLoad: () => {
                  const box = canvasBox.current;
                  box.tabs.clear();
                  box.pending = null;
                  box.from = null;
                  if (box.hold !== true && typeof sessionId === "string" && sessionId.length > 0) box.ready = sessionId;
                  forceNextRef.current = true;
                  appRef.current = null;
                  fittedRef.current = false;
                  setStatus("loading");
                }
              }),
              // The iframe paints ComfyUI's own splash first; without this the
              // panel looks stuck on a white rectangle while the frontend boots.
              // A stopped server, a starting one, and a stuck frontend each get
              // their own face: only the last untouched state is a bare spinner.
              h(StageOverlay, {
                stage,
                t,
                onReload: reload,
                startDisabled: plan.actions[0].disabled,
                onRecover: () => stage.canStart ? void serviceAction("start") : navigate("server")
              }),
              notice === null ? null : h("div", { className: "dsh-comfyui-toast" }, notice.text)
            ),
            settingsPage,
            page === "latest-run" ? h(OutputsPage, { sessionId, t, onCanvas: () => navigate("canvas") }) : null,
            ["library", "civitai", "inputs", "models"].includes(page) ? h(LibraryPage, {
              key: page,
              page,
              sessionId,
              t,
              canvasName: stats.name,
              discovery,
              onDraft,
              previewRef,
              onDiscover: () => navigate("civitai"),
              readCanvas: () => {
                const app = readApp();
                const graph = app?.rootGraph ?? app?.graph;
                if (!graph?.serialize) throw new Error(t("editorNeeded"));
                return graph.serialize();
              },
              onSaved: () => {
                void refreshWorkflowFiles(readApp()).catch(() => {
                });
              },
              onOpen: async (workflow, name, options) => {
                const app = readApp();
                if (!app) throw new Error(t("editorNeeded"));
                const opened = await openCheckedWorkflow(app, workflow, {
                  name,
                  label: typeof options?.label === "string" ? options.label : null,
                  copy: options?.copy === true,
                  sync: async () => (await pushNow(true)).hostRevision != null,
                  failure: t("tabFailed")
                });
                if (opened.preserved) setNotice({ text: t("draftKept") });
                setPage((current) => current === page ? "canvas" : current);
              },
              addImage: async (name) => {
                const app = readApp();
                if (!app) throw new Error(t("editorNeeded"));
                const bounds = nodeBounds(app.rootGraph ?? app.graph);
                const pos = bounds ? [bounds.maxX + 80, bounds.minY] : [0, 0];
                await applyEdits(app, [{ op: "add_node", type: "LoadImage", widgets: { image: name }, pos }], {
                  liteGraph: iframeRef.current?.contentWindow?.LiteGraph,
                  sync: async () => (await pushNow(true)).hostRevision ?? null,
                  onApplied: (_, ids) => {
                    const node = findNode(app.rootGraph ?? app.graph, ids.values().next().value);
                    const values = node?.widgets?.find((widget) => widget.name === "image")?.options?.values;
                    if (Array.isArray(values) && !values.includes(name)) values.push(name);
                    flashNodes(app, ids);
                  }
                });
                await frameLoadedGraph(app).catch(() => {
                });
                setPage((current) => current === page ? "canvas" : current);
              }
            }) : null
          )
        );
      }
      let deskT = (key) => key;
      let deskCtx = null;
      function deskRemote(name) {
        return deskCtx === null ? null : remoteNamespace(deskCtx, `remote.${name}`);
      }
      function remoteNamespace(ctx, name) {
        try {
          return ctx.get(name) ?? null;
        } catch {
          return null;
        }
      }
      const COMFY_BADGE = "M0 184.335C0 119.812 0 87.5502 12.5571 62.9055C23.6026 41.2274 41.2274 23.6026 62.9055 12.5571C87.5502 0 119.812 0 184.335 0H335.665C400.188 0 432.45 0 457.094 12.5571C478.773 23.6026 496.397 41.2274 507.443 62.9055C520 87.5502 520 119.812 520 184.335V335.665C520 400.188 520 432.45 507.443 457.094C496.397 478.773 478.773 496.397 457.094 507.443C432.45 520 400.188 520 335.665 520H184.335C119.812 520 87.5502 520 62.9055 507.443C41.2274 496.397 23.6026 478.773 12.5571 457.094C0 432.45 0 400.188 0 335.665V184.335Z";
      const COMFY_MARK = "M176.484 428.831C168.649 428.831 162.327 425.919 158.204 420.412C153.966 414.755 152.861 406.857 155.171 398.749L164.447 366.178C165.187 363.585 164.672 360.794 163.059 358.636C161.446 356.483 158.921 355.216 156.241 355.216H129.571C121.731 355.216 115.409 352.308 111.289 346.802C107.051 341.14 105.946 333.242 108.258 325.134L140.124 213.748L143.642 201.51C148.371 184.904 165.62 171.407 182.097 171.407H214.009C217.817 171.407 221.167 168.868 222.215 165.183L232.769 128.135C237.494 111.545 254.742 98.048 271.219 98.048L339.468 97.9264L389.431 97.9221C397.268 97.9221 403.59 100.831 407.711 106.337C411.949 111.994 413.054 119.892 410.744 128L396.457 178.164C391.734 194.75 374.485 208.242 358.009 208.242L289.607 208.372H257.706C253.902 208.372 250.557 210.907 249.502 214.588L222.903 307.495C222.159 310.093 222.673 312.892 224.291 315.049C225.904 317.202 228.428 318.469 231.107 318.469C231.113 318.469 276.307 318.381 276.307 318.381H326.122C333.959 318.381 340.281 321.29 344.402 326.796C348.639 332.457 349.744 340.355 347.433 348.463L333.146 398.619C328.423 415.209 311.174 428.701 294.698 428.701L226.299 428.831H176.484Z";
      function PanelIcon({ size }) {
        const s = size || 18;
        return h(
          "svg",
          {
            width: s,
            height: s,
            viewBox: "0 0 520 520",
            "aria-hidden": "true"
          },
          h("path", { d: `${COMFY_BADGE} ${COMFY_MARK}`, fill: "currentColor", fillRule: "evenodd" })
        );
      }
      const SAFE_LINK = /^(?:https?:|mailto:)/iu;
      const FENCE_OPEN = /^\s*(```|~~~)\s*([^\s`]*)\s*$/u;
      const INLINE_CODE = new RegExp("^`([^`]+)`", "u");
      const HEADING = /^(#{1,6})\s+(.*)$/u;
      const RULE = /^\s*([-*_])(?:\s*\1){2,}\s*$/u;
      const QUOTE = /^\s*>\s?(.*)$/u;
      const LIST_ITEM = /^\s*([-*+]|\d+[.)])\s+(.*)$/u;
      const TABLE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/u;
      function parseInline(line) {
        const tokens = [];
        let rest = String(line ?? "");
        while (rest.length > 0) {
          const code = INLINE_CODE.exec(rest);
          if (code !== null) {
            tokens.push({ type: "code", text: code[1] });
            rest = rest.slice(code[0].length);
            continue;
          }
          const image = /^!\[([^\]]*)\]\(([^)\s]+)\)/u.exec(rest);
          if (image !== null) {
            tokens.push({ type: "image", text: image[1], href: image[2] });
            rest = rest.slice(image[0].length);
            continue;
          }
          const link = /^\[([^\]]*)\]\(([^)\s]+)\)/u.exec(rest);
          if (link !== null) {
            tokens.push({ type: "link", text: link[1].length > 0 ? link[1] : link[2], href: link[2] });
            rest = rest.slice(link[0].length);
            continue;
          }
          const strong = /^\*\*([^*]+)\*\*/u.exec(rest) ?? /^__([^_]+)__/u.exec(rest);
          if (strong !== null) {
            tokens.push({ type: "strong", text: strong[1] });
            rest = rest.slice(strong[0].length);
            continue;
          }
          const strike = /^~~([^~]+)~~/u.exec(rest);
          if (strike !== null) {
            tokens.push({ type: "strike", text: strike[1] });
            rest = rest.slice(strike[0].length);
            continue;
          }
          const em = /^\*([^*\n]+)\*/u.exec(rest);
          if (em !== null) {
            tokens.push({ type: "em", text: em[1] });
            rest = rest.slice(em[0].length);
            continue;
          }
          const plain = /^[^`\[\]*_~\n]+/u.exec(rest);
          if (plain !== null) {
            tokens.push({ type: "text", text: plain[0] });
            rest = rest.slice(plain[0].length);
            continue;
          }
          tokens.push({ type: "text", text: rest[0] });
          rest = rest.slice(1);
        }
        const merged = [];
        for (const token of tokens) {
          const last = merged[merged.length - 1];
          if (token.type === "text" && last !== void 0 && last.type === "text") last.text += token.text;
          else merged.push({ ...token });
        }
        return merged;
      }
      function parseMarkdown(text) {
        const lines = String(text ?? "").replace(/\r\n?/gu, "\n").split("\n");
        const blocks = [];
        const startsBlock = (line, next) => /^\s*$/u.test(line) || FENCE_OPEN.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line) || LIST_ITEM.test(line) || line.includes("|") && typeof next === "string" && TABLE_RULE.test(next);
        let index = 0;
        while (index < lines.length) {
          const line = lines[index];
          if (/^\s*$/u.test(line)) {
            index += 1;
            continue;
          }
          const fence = FENCE_OPEN.exec(line);
          if (fence !== null) {
            const closing = new RegExp("^\\s*" + fence[1] + "\\s*$", "u");
            const body = [];
            index += 1;
            while (index < lines.length && !closing.test(lines[index])) {
              body.push(lines[index]);
              index += 1;
            }
            index += 1;
            blocks.push({ type: "code", lang: fence[2], text: body.join("\n") });
            continue;
          }
          const heading = HEADING.exec(line);
          if (heading !== null) {
            blocks.push({ type: "heading", level: heading[1].length, text: heading[2] });
            index += 1;
            continue;
          }
          if (RULE.test(line)) {
            blocks.push({ type: "hr" });
            index += 1;
            continue;
          }
          if (QUOTE.test(line)) {
            const body = [];
            while (index < lines.length) {
              const quoted = QUOTE.exec(lines[index]);
              if (quoted === null) break;
              body.push(quoted[1]);
              index += 1;
            }
            blocks.push({ type: "quote", text: body.join("\n") });
            continue;
          }
          if (line.includes("|") && index + 1 < lines.length && TABLE_RULE.test(lines[index + 1])) {
            const cells = (value) => value.replace(/^\s*\|/u, "").replace(/\|\s*$/u, "").split("|").map((cell) => cell.trim());
            const rows = [];
            index += 2;
            while (index < lines.length && lines[index].includes("|") && !/^\s*$/u.test(lines[index])) {
              rows.push(cells(lines[index]));
              index += 1;
            }
            blocks.push({ type: "table", header: cells(line), rows });
            continue;
          }
          const item = LIST_ITEM.exec(line);
          if (item !== null) {
            const ordered = /^\d/u.test(item[1]);
            const items = [];
            while (index < lines.length) {
              const next = LIST_ITEM.exec(lines[index]);
              if (next === null || /^\d/u.test(next[1]) !== ordered) break;
              items.push(next[2]);
              index += 1;
            }
            blocks.push({ type: "list", ordered, items });
            continue;
          }
          const paragraph = [line];
          index += 1;
          while (index < lines.length && !startsBlock(lines[index], lines[index + 1])) {
            paragraph.push(lines[index]);
            index += 1;
          }
          blocks.push({ type: "paragraph", text: paragraph.join("\n") });
        }
        return blocks;
      }
      function renderInline(tokens) {
        return tokens.map((token, index) => {
          const key = "i" + index;
          if (token.type === "code") return h("code", { key, className: "dsh-comfyui-md-inline-code" }, token.text);
          if (token.type === "strong") return h("strong", { key }, token.text);
          if (token.type === "em") return h("em", { key }, token.text);
          if (token.type === "strike") return h("del", { key }, token.text);
          if (token.type === "image") {
            const href = typeof token.href === "string" ? token.href : "";
            const name = token.text !== "" ? token.text : href;
            if (SAFE_LINK.test(href)) {
              return h("img", { key, className: "dsh-comfyui-md-image", src: href, alt: name });
            }
            return h("span", { key, className: "dsh-comfyui-md-file" }, token.text !== "" ? `${token.text}: ${href}` : href);
          }
          if (token.type === "link") {
            if (typeof token.href !== "string" || !SAFE_LINK.test(token.href)) return h("span", { key }, token.text);
            return h("a", { key, href: token.href, target: "_blank", rel: "noreferrer noopener" }, token.text);
          }
          return token.text;
        });
      }
      async function copyText(text) {
        try {
          if (typeof navigator === "undefined" || navigator.clipboard === void 0) return false;
          await navigator.clipboard.writeText(text);
          return true;
        } catch {
          return false;
        }
      }
      function CodeBlock({ lang, text, t }) {
        const [copied, setCopied] = useState(false);
        const label = typeof lang === "string" && lang.length > 0 ? lang : t("codeBlock");
        return h(
          "div",
          { className: "dsh-comfyui-md-code" },
          h(
            "div",
            { className: "dsh-comfyui-md-code-head" },
            h("span", { className: "dsh-comfyui-md-lang" }, label),
            h("button", {
              type: "button",
              className: "dsh-comfyui-md-copy",
              "aria-label": copied ? t("copied") : t("copy"),
              onClick: () => {
                void copyText(text).then((ok) => {
                  if (!ok) return;
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1400);
                });
              }
            }, copied ? t("copied") : t("copy"))
          ),
          h("pre", { className: "dsh-comfyui-md-pre" }, h("code", null, text))
        );
      }
      function renderMarkdown(text, t) {
        return h("div", { className: "dsh-comfyui-md" }, ...parseMarkdown(text).map((block, index) => {
          const key = "b" + index;
          if (block.type === "code") return h(CodeBlock, { key, lang: block.lang, text: block.text, t });
          if (block.type === "heading") return h("h" + Math.min(4, block.level + 1), { key, className: "dsh-comfyui-md-heading" }, renderInline(parseInline(block.text)));
          if (block.type === "hr") return h("hr", { key, className: "dsh-comfyui-md-rule" });
          if (block.type === "quote") return h("blockquote", { key, className: "dsh-comfyui-md-quote" }, renderInline(parseInline(block.text)));
          if (block.type === "list") {
            return h(
              block.ordered ? "ol" : "ul",
              { key, className: "dsh-comfyui-md-list" },
              block.items.map((item, itemIndex) => h("li", { key: itemIndex }, renderInline(parseInline(item))))
            );
          }
          if (block.type === "table") {
            return h(
              "div",
              { key, className: "dsh-comfyui-md-table-wrap" },
              h(
                "table",
                { className: "dsh-comfyui-md-table" },
                h("thead", null, h("tr", null, block.header.map((cell, cellIndex) => h("th", { key: cellIndex }, renderInline(parseInline(cell)))))),
                h("tbody", null, block.rows.map((row, rowIndex) => h(
                  "tr",
                  { key: rowIndex },
                  row.map((cell, cellIndex) => h("td", { key: cellIndex }, renderInline(parseInline(cell))))
                )))
              )
            );
          }
          return h("p", { key, className: "dsh-comfyui-md-p" }, renderInline(parseInline(block.text)));
        }));
      }
      function CopyRow({ text, t }) {
        const [copied, setCopied] = useState(false);
        return h("button", {
          type: "button",
          className: "dsh-comfyui-dock-action",
          "aria-label": copied ? t("copied") : t("copy"),
          onClick: () => {
            void copyText(text).then((ok) => {
              if (!ok) return;
              setCopied(true);
              setTimeout(() => setCopied(false), 1400);
            });
          }
        }, copied ? t("copied") : t("copy"));
      }
      function formatClock(at) {
        const date = new Date(at);
        return String(date.getHours()).padStart(2, "0") + ":" + String(date.getMinutes()).padStart(2, "0");
      }
      function formatDuration(ms) {
        if (ms < 1e3) return Math.round(ms) + "ms";
        if (ms < 6e4) return (ms / 1e3).toFixed(ms < 1e4 ? 1 : 0) + "s";
        return Math.round(ms / 6e4) + "m";
      }
      const HIDDEN_COMMANDS = /* @__PURE__ */ new Set(["feedback", "permission", "model"]);
      const COMMAND_FACES = {
        goal: { label: "commandGoal", detail: "commandGoalDetail", glyph: "goal" },
        plan: { label: "commandPlan", detail: "commandPlanDetail", glyph: "plan" },
        compact: { label: "commandCompact", detail: "commandCompactDetail", glyph: "compact" },
        export: { label: "commandExport", detail: "commandExportDetail", glyph: "export" }
      };
      function commandSections(commands, t) {
        if (!Array.isArray(commands)) return [];
        const add = [];
        const run = [];
        for (const command of commands) {
          const name = typeof command?.name === "string" ? command.name : "";
          if (name.length === 0 || HIDDEN_COMMANDS.has(name)) continue;
          const face = COMMAND_FACES[name];
          const row = {
            name,
            label: face === void 0 ? name : t(face.label),
            detail: face === void 0 ? typeof command?.description === "string" ? command.description : "" : t(face.detail),
            glyph: face === void 0 ? null : face.glyph,
            // Only the native menu's own rule sends a row to Add: it puts something
            // into the line. A declared input is that rule's signal.
            /** @type {'claim' | 'run'} */
            action: command?.input !== void 0 && command?.input !== null ? "claim" : "run",
            more: command?.input !== void 0 && command?.input !== null
          };
          if (row.action === "claim") add.push(row);
          else run.push(row);
        }
        return [
          { title: t("sectionAdd"), rows: add },
          { title: t("sectionCommands"), rows: run }
        ].filter((section) => section.rows.length > 0);
      }
      function slashMenu(commands, query, t) {
        const sections = commandSections(commands, t);
        if (query.length === 0) return sections;
        const needle = query.toLowerCase();
        const ranked = [];
        for (const row of sections.flatMap((section) => section.rows)) {
          const name = row.name.toLowerCase();
          const label = row.label.toLowerCase();
          const rank = name.startsWith(needle) ? 0 : label.includes(needle) ? 1 : name.includes(needle) ? 2 : -1;
          if (rank >= 0) ranked.push({ row, rank });
        }
        return ranked.length === 0 ? [] : [{ title: null, rows: ranked.sort((left, right) => left.rank - right.rank).map((entry) => entry.row) }];
      }
      function commandGlyph(kind) {
        const paths = {
          goal: ["M8 1.6a6.4 6.4 0 1 0 0 12.8A6.4 6.4 0 0 0 8 1.6Z", "M8 4.8a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 0 0 0-6.4Z", "M8 7.4v1.2"],
          plan: ["M3 4.4h10", "M3 8h10", "M3 11.6h5.5"],
          compact: ["M2.6 6h10.8", "M2.6 10h10.8"],
          export: ["M8 2.6v7.2", "M5.2 7.2 8 10l2.8-2.8", "M3 12.4h10"]
        };
        const list = paths[kind];
        if (list === void 0) return null;
        return h("svg", {
          width: 16,
          height: 16,
          viewBox: "0 0 16 16",
          fill: "none",
          stroke: "currentColor",
          strokeWidth: 1.2,
          strokeLinecap: "round",
          strokeLinejoin: "round",
          "aria-hidden": "true"
        }, ...list.map((d, index) => h("path", { key: String(index), d })));
      }
      function commandOutcome(result) {
        if (result?.ok !== true) return null;
        const value = result.value;
        const outcome = value?.result ?? value;
        if (typeof outcome?.text !== "string" || outcome.text.length === 0) return null;
        return { tone: outcome.kind === "error" ? "error" : "ok", text: outcome.text };
      }
      const DOCK_HISTORY_LIMIT = 40;
      const dockTurnLabels = /* @__PURE__ */ new Map([
        ["error", "assistantTurnFailed"],
        ["aborted", "assistantTurnAborted"],
        ["blocked", "assistantTurnBlocked"],
        ["interrupted", "assistantTurnInterrupted"],
        ["max-tokens", "assistantTurnMaxTokens"]
      ]);
      function dockText(content) {
        return Array.isArray(content) ? content.filter((block) => block?.type === "text" && typeof block.text === "string").map((block) => block.text).join("\n").trim() : "";
      }
      function dockImages(content) {
        if (!Array.isArray(content)) return [];
        const images = [];
        for (const block of content) {
          const attachment = block?.type === "image" ? block.attachment : null;
          if (attachment === null || typeof attachment !== "object") continue;
          if (typeof attachment.attachmentId !== "string" || attachment.attachmentId === "") continue;
          if (typeof attachment.mediaType !== "string" || !attachment.mediaType.startsWith("image/")) continue;
          images.push(attachment);
          if (images.length === 4) break;
        }
        return images;
      }
      function dockToolText(value) {
        const text = typeof value === "string" ? value.trim() : "";
        return text.length > 800 ? text.slice(0, 800) + "\u2026" : text;
      }
      const QUESTION_RECOMMENDED = /\s*(?:\((?:recommended|推荐)\)|（(?:recommended|推荐)）)\s*$/iu;
      function questionRecord(value) {
        return value !== null && typeof value === "object" && !Array.isArray(value);
      }
      function parseClientQuestions(raw) {
        let parsed = raw;
        if (typeof raw === "string") {
          try {
            parsed = JSON.parse(raw);
          } catch {
            return null;
          }
        }
        const list = Array.isArray(parsed) ? parsed : questionRecord(parsed) && Array.isArray(parsed.questions) ? parsed.questions : null;
        if (list === null || list.length === 0) return null;
        const questions = [];
        const ids = /* @__PURE__ */ new Set();
        for (const item of list) {
          if (!questionRecord(item) || typeof item.id !== "string" || item.id === "" || typeof item.question !== "string" || item.question === "") return null;
          if (ids.has(item.id) || questionRecord(item.intent) && item.intent.kind === "approval") return null;
          ids.add(item.id);
          const options = [];
          if (item.options !== void 0) {
            if (!Array.isArray(item.options)) return null;
            for (const option of item.options) {
              if (!questionRecord(option) || typeof option.label !== "string" || option.label === "") return null;
              const entry = { label: option.label };
              if (typeof option.description === "string" && option.description !== "") entry.description = option.description;
              options.push(entry);
            }
          }
          const question = {
            id: item.id,
            question: item.question,
            multi: item.multi_select === true || item.multiSelect === true,
            options
          };
          if (typeof item.header === "string" && item.header !== "") question.header = item.header;
          if (typeof item.detail === "string" && item.detail !== "") question.detail = item.detail;
          questions.push(question);
        }
        return questions;
      }
      function questionRecommendedLabel(label) {
        return QUESTION_RECOMMENDED.test(label) ? label.replace(QUESTION_RECOMMENDED, "") : label;
      }
      function questionSubmittedLabel(question, label) {
        const stripped = questionRecommendedLabel(label);
        return (question.options ?? []).some((option) => option.label === stripped) ? label : stripped;
      }
      function questionRecordedLabel(question, value) {
        const options = question.options ?? [];
        return options.find((option) => option.label === value)?.label ?? options.find((option) => questionRecommendedLabel(option.label) === value)?.label ?? value;
      }
      function questionDraftBatch(questions, drafts) {
        if (!Array.isArray(questions) || !Array.isArray(drafts) || drafts.length !== questions.length) {
          return { ok: false, code: "INCOMPLETE" };
        }
        const answers = [];
        for (let index = 0; index < questions.length; index += 1) {
          const question = questions[index];
          const draft = questionRecord(drafts[index]) ? drafts[index] : {};
          const custom = typeof draft.custom === "string" ? draft.custom.trim() : "";
          if (draft.skipped === true) {
            answers.push({ id: question.id, selected: [] });
            continue;
          }
          const selected = Array.isArray(draft.selected) ? draft.selected.filter((item) => typeof item === "string") : [];
          if (selected.length === 0 && custom === "") return { ok: false, code: "INCOMPLETE" };
          const answer = {
            id: question.id,
            selected: !(question.multi === true || question.multiSelect === true) && custom !== "" ? [] : selected.map((label) => questionSubmittedLabel(question, label))
          };
          if (custom !== "") answer.custom = custom;
          answers.push(answer);
        }
        return { ok: true, answers };
      }
      function initialQuestionDrafts(questions, answers) {
        const byId = /* @__PURE__ */ new Map();
        if (Array.isArray(answers)) {
          for (const item of answers) {
            if (questionRecord(item) && typeof item.id === "string") {
              byId.set(
                item.id,
                /** @type {import('./desk.js').DeskAnswer} */
                item
              );
            }
          }
        }
        return questions.map((question) => {
          const recorded = byId.get(question.id);
          if (recorded !== void 0) {
            const custom = typeof recorded.custom === "string" ? recorded.custom : "";
            const selected = Array.isArray(recorded.selected) ? recorded.selected.filter((item) => typeof item === "string") : [];
            return {
              selected: selected.map((value) => questionRecordedLabel(question, value)),
              custom,
              skipped: selected.length === 0 && custom.trim() === ""
            };
          }
          const options = question.options ?? [];
          const pool = question.multi === true || question.multiSelect === true ? options : options.slice(0, 1);
          return {
            selected: pool.filter((option) => option.label !== questionRecommendedLabel(option.label)).map((option) => option.label),
            custom: "",
            skipped: false
          };
        });
      }
      function questionAnswersMatching(questions, parsed) {
        if (!questionRecord(parsed) || !Array.isArray(parsed.answers) || parsed.answers.length !== questions.length) return null;
        const ids = new Set(questions.map((question) => question.id));
        const used = /* @__PURE__ */ new Set();
        const answers = [];
        for (const item of parsed.answers) {
          if (!questionRecord(item) || typeof item.id !== "string" || !ids.has(item.id) || used.has(item.id)) return null;
          if (!Array.isArray(item.selected) || !item.selected.every((value) => typeof value === "string")) return null;
          if (item.custom !== void 0 && typeof item.custom !== "string") return null;
          used.add(item.id);
          const answer = { id: item.id, selected: item.selected };
          if (typeof item.custom === "string" && item.custom !== "") answer.custom = item.custom;
          answers.push(answer);
        }
        return used.size === ids.size ? answers : null;
      }
      function questionFeed(ui) {
        if (ui == null) return null;
        try {
          const source = ui.pendingInteractions;
          if (typeof source?.getSnapshot === "function" && typeof source.subscribe === "function") return source;
        } catch {
        }
        try {
          const source = ui.sessionStatus;
          if (typeof source?.getSnapshot === "function" && typeof source.subscribe === "function") return source;
        } catch {
        }
        return null;
      }
      function questionEntry(entry) {
        if (entry == null || typeof entry !== "object") return null;
        try {
          if (typeof entry.answer === "function") return entry;
        } catch {
          return null;
        }
        try {
          return entry.pendingInteraction ?? null;
        } catch {
          return null;
        }
      }
      function questionInteraction(interaction, sessionId) {
        if (!questionRecord(interaction) || sessionId === null || interaction.sessionId !== sessionId) return null;
        if (interaction.kind !== "question" && interaction.kind !== "plan-review") return null;
        if (typeof interaction.answer !== "function" || typeof interaction.subscribe !== "function") return null;
        if (!Array.isArray(interaction.questions) || interaction.questions.length === 0) return null;
        const snap = typeof interaction.snapshot === "function" ? interaction.snapshot() : null;
        if (snap?.closed === true) return null;
        return interaction;
      }
      function readQuestionInteraction(sessionId) {
        let ui = null;
        try {
          ui = deskCtx === null ? null : deskCtx.get("uiSession");
        } catch {
          ui = null;
        }
        const source = questionFeed(ui);
        if (source === null) return null;
        let map = null;
        try {
          map = source.getSnapshot();
        } catch {
          return null;
        }
        const entry = typeof map?.get === "function" ? map.get(sessionId) : null;
        return questionInteraction(questionEntry(entry), sessionId);
      }
      function questionRowFor(rows, live) {
        if (!Array.isArray(rows) || live == null || !Array.isArray(live.questions)) return null;
        if (typeof live.callId === "string" && live.callId !== "") {
          return rows.find((row) => row?.callId === live.callId && Array.isArray(row.questions)) ?? null;
        }
        const same = (left, right) => left?.id === right?.id && left?.question === right?.question;
        for (let index = rows.length - 1; index >= 0; index -= 1) {
          const row = rows[index];
          if (!Array.isArray(row?.questions) || row.questions.length !== live.questions.length) continue;
          if (row.questionState === "settled" || row.questionState === "error") continue;
          if (row.questions.every((item, itemIndex) => same(item, live.questions[itemIndex]))) return row;
        }
        return null;
      }
      function questionCardFor(sessionId, callId) {
        const read = () => {
          const card = readQuestionInteraction(sessionId);
          if (card === null) return null;
          if (typeof callId === "string" && typeof card.callId === "string" && card.callId !== "" && card.callId !== callId) return null;
          return card;
        };
        const direct = read();
        if (direct !== null || typeof callId !== "string" || deskCtx === null) return direct;
        let panels = null;
        try {
          panels = deskCtx.get("userQuestionPanels");
        } catch {
          panels = null;
        }
        if (typeof panels?.reveal === "function") panels.reveal(sessionId, callId);
        return read();
      }
      function paintClientQuestionResult(row, data) {
        const message = data.message;
        const code = data.error?.code ?? message?.error?.code;
        if (code === "TOOL_OUTCOME_UNKNOWN") {
          row.questionState = "continued";
          if (row.status !== "error") row.status = "done";
          delete row.result;
          return;
        }
        const text = dockText(message?.content);
        let parsed = null;
        if (text !== "") {
          try {
            parsed = JSON.parse(text);
          } catch {
            parsed = null;
          }
        }
        if (questionRecord(parsed) && parsed.pending === true) {
          row.questionState = "continued";
          if (row.status !== "error") row.status = "done";
          delete row.result;
          return;
        }
        const errored = data.isError === true || message?.isError === true;
        if (!errored && Array.isArray(row.questions)) {
          const answers = questionAnswersMatching(row.questions, parsed);
          if (answers !== null) {
            row.questionState = "settled";
            row.answers = answers;
            row.status = "done";
            delete row.result;
            return;
          }
        }
        if (errored) row.questionState = "error";
      }
      function createDockHistory() {
        let rows = [];
        const calls = /* @__PURE__ */ new Map();
        const observed = /* @__PURE__ */ new Set();
        let turn = null;
        let cursor = -1;
        let truncated = false;
        let revision;
        let attempt = null;
        const remember = (id) => {
          if (typeof id !== "string") return;
          observed.add(id);
          if (observed.size > DOCK_HISTORY_LIMIT) observed.delete(observed.values().next().value);
        };
        function append(event) {
          const { data, seq, time } = event;
          if (data === null || typeof data !== "object") return;
          let row;
          if (event.type === "turn/start" || event.type === "turn/end") {
            turn = { seq, running: event.type === "turn/start" };
            const status = typeof data.reason === "string" ? data.reason : data.reason?.kind;
            if (!turn.running && dockTurnLabels.has(status)) {
              row = { id: String(seq), role: "turn", status, text: typeof data.reason?.error?.message === "string" ? data.reason.error.message : "" };
            }
          } else if (event.type === "agent/inbox/spliced" && Array.isArray(data.inserted)) {
            for (const item of data.inserted) remember(item?.source?.kind === "user" ? item.source.rpcId : void 0);
          } else if (event.type === "user/message" || event.type === "assistant/message") {
            const message = data.message ?? data;
            const isUser = event.type === "user/message";
            if (isUser && message.source?.kind === "user-question-reply") {
              const callId = message.source.callId;
              if (typeof callId === "string") {
                const text2 = dockText(message.content);
                let parsed = null;
                if (text2 !== "") {
                  try {
                    parsed = JSON.parse(text2);
                  } catch {
                    parsed = null;
                  }
                }
                rows = rows.map((item) => {
                  if (item.callId !== callId || !Array.isArray(item.questions)) return item;
                  const answers = questionAnswersMatching(item.questions, parsed) ?? [];
                  return {
                    ...item,
                    questionState: "settled",
                    answers,
                    status: item.status === "error" ? item.status : "done"
                  };
                });
              }
              return;
            }
            if (isUser && message.source?.kind !== "user") return;
            const rpcId = isUser ? message.source?.rpcId : void 0;
            remember(rpcId);
            const text = dockText(message.content);
            if (text === "") return;
            row = { id: String(seq), role: isUser ? "user" : "assistant", text };
            if (typeof rpcId === "string") row.rpcId = rpcId;
            if (isUser && typeof message.id === "string") row.messageId = message.id;
            if (!isUser && typeof data.usage?.outputTokens === "number") row.tokens = data.usage.outputTokens;
          } else if (event.type === "tool/call") {
            const name = typeof data.name === "string" && data.name.length > 0 ? data.name : "tool";
            row = { id: String(seq), role: "tool", name, text: name, status: "running" };
            const args = dockToolText(data.arguments);
            if (args !== "" && !/^\{\s*\}$/u.test(args)) row.args = args;
            if (name === "ask_user_question") {
              const questions = parseClientQuestions(data.arguments);
              if (questions !== null) {
                row.questions = questions;
                row.questionState = "open";
                if (typeof data.callId === "string" && data.callId !== "") row.callId = data.callId;
                delete row.args;
              }
            }
            if (typeof data.callId === "string") calls.set(data.callId, row);
          } else if (event.type === "tool/result") {
            const callId = data.toolCallId ?? data.message?.toolCallId ?? data.message?.source?.callId;
            const call = calls.get(callId);
            if (call === void 0) return;
            const result = dockToolText(dockText(data.message?.content));
            const images = dockImages(data.message?.content);
            const status = data.isError === true || data.message?.isError === true ? "error" : "done";
            const duration = typeof time === "number" && typeof call.at === "number" && time >= call.at ? { durationMs: time - call.at } : {};
            const finished = {
              ...call,
              ...duration,
              status,
              ...result === "" ? {} : { result },
              ...images.length === 0 ? {} : { images }
            };
            if (Array.isArray(finished.questions)) paintClientQuestionResult(finished, data);
            rows = rows.map((item) => item === call ? finished : item);
            calls.delete(callId);
          }
          if (row === void 0) return;
          if (typeof time === "number") row.at = time;
          rows.push(row);
          if (rows.length > DOCK_HISTORY_LIMIT) {
            const first = rows.shift();
            truncated = true;
            for (const [id, call] of calls) if (call === first) calls.delete(id);
          }
        }
        function accept(frame) {
          if (frame.type === "snapshot") {
            rows = [];
            calls.clear();
            observed.clear();
            turn = null;
            cursor = frame.cursor;
            truncated = frame.hasMore === true;
            for (const record of frame.records) if (record.type === "event") append(record.event);
            revision = frame.assistantStream?.revision;
            const active = frame.assistantStream?.activeAttempt;
            attempt = active === void 0 ? null : {
              id: active.attemptId,
              turn: active.turn,
              step: active.step,
              after: active.startedAfterSeq,
              next: active.nextIndex,
              text: active.stream.map((member) => {
                if (member.type === "text-chunks") return member.texts.join("");
                return member.type === "chunk" && member.chunk?.type === "text-delta" ? member.chunk.text : "";
              }).join("")
            };
          } else if (frame.type === "event") {
            const event = frame.event;
            if (event.seq <= cursor) return;
            if (event.seq !== cursor + 1) throw new Error("Session event sequence skipped");
            cursor = event.seq;
            if (attempt !== null && (event.type === "assistant/attempt" || event.type === "assistant/message") && event.seq > attempt.after && event.data?.turn === attempt.turn && event.data?.step === attempt.step && (event.type !== "assistant/message" || typeof event.surfaceOp !== "object")) {
              attempt.settlement = { seq: event.seq, type: event.type };
              attempt.text = "";
            }
            append(event);
          } else if (frame.type === "assistant-stream") {
            const live = frame.frame;
            if (live.revision !== (revision ?? 0) + 1) throw new Error("Assistant stream revision skipped");
            revision = live.revision;
            if (live.type === "start") {
              if (attempt !== null) throw new Error("Assistant stream attempt did not end");
              attempt = { id: live.attemptId, turn: live.turn, step: live.step, after: live.startedAfterSeq, next: 0, text: "" };
            } else if (attempt !== null && attempt.id === live.attemptId) {
              if (live.index !== attempt.next) throw new Error("Assistant stream chunk skipped");
              if (live.type === "chunk") {
                attempt.next += 1;
                if (live.chunk?.type === "text-delta") attempt.text += live.chunk.text;
              } else if (live.type === "end") {
                if (live.outcome.kind === "committed" && (live.outcome.seq !== attempt.settlement?.seq || live.outcome.eventType !== attempt.settlement?.type)) {
                  throw new Error("Assistant stream settlement missing");
                }
                attempt = null;
              }
            }
          }
        }
        return {
          accept,
          read: () => ({ cursor, turn, rows: [...rows], truncated, live: attempt?.text.trim() ?? "", observed: new Set(observed) })
        };
      }
      function dockRowsFromRecords(records) {
        const history = createDockHistory();
        history.accept({ type: "snapshot", cursor: -1, records: Array.isArray(records) ? records : [] });
        return history.read().rows;
      }
      function dockView(history, state, reconnecting) {
        const { turn, rows, truncated, live, observed } = history;
        const admitted = new Set(rows.filter((row) => row.role === "user").flatMap((row) => [row.rpcId, row.messageId].filter(Boolean)));
        const queue = [];
        for (const item of state?.queue ?? []) {
          if (!["queued", "steering"].includes(item.placement) || admitted.has(item.rpcId) || admitted.has(item.id)) continue;
          const text = dockText(item.content);
          if (text !== "") queue.push({ id: "queue-" + item.id, role: "user", text, status: "queued", rpcId: item.rpcId });
        }
        const running = turn !== null && (state === null || turn.seq > state.cursor) ? turn.running : state?.running === true;
        return { rows, queue, running, reconnecting, truncated, live, observed };
      }
      function watchDesk(sessionId, { lookup, load: load2, publish, adopt, identify, retryMs = 2e3 }, signal) {
        let history = createDockHistory().read();
        let remoteState = null;
        let httpState = null;
        let remoteStamp = 0;
        let httpStamp = 0;
        let stateStamp = 0;
        let native = false;
        let openedNative = false;
        let replaced = false;
        let polling = false;
        let identifying = false;
        const alive = () => !signal.aborted && !replaced;
        const preferredState = () => {
          if (remoteState === null) return httpState;
          if (httpState === null || native) return remoteState;
          const remoteCursor = typeof remoteState.cursor === "number" ? remoteState.cursor : -1;
          const httpCursor = typeof httpState.cursor === "number" ? httpState.cursor : -1;
          if (httpCursor !== remoteCursor) return httpCursor > remoteCursor ? httpState : remoteState;
          return httpStamp >= remoteStamp ? httpState : remoteState;
        };
        const show = () => {
          if (alive()) publish(dockView(history, preferredState(), openedNative && !native));
        };
        const rememberRemote = (state) => {
          remoteState = state;
          remoteStamp = ++stateStamp;
        };
        const rememberHttp = (state) => {
          httpState = state;
          httpStamp = ++stateStamp;
        };
        const pause = () => new Promise((resolve) => {
          if (signal.aborted) {
            resolve(void 0);
            return;
          }
          const finish = () => {
            clearTimeout(timer);
            signal.removeEventListener("abort", finish);
            resolve(void 0);
          };
          const timer = setTimeout(finish, retryMs);
          signal.addEventListener("abort", finish, { once: true });
        });
        const poll = async () => {
          if (!alive() || native || polling) return;
          polling = true;
          try {
            const body = await load2(signal);
            if (!alive() || native || body?.ok !== true) return;
            if (typeof body.sessionId === "string" && body.sessionId !== sessionId) {
              if (adopt(body.sessionId) === false) return;
              replaced = true;
              return;
            }
            if (!Array.isArray(body.rows)) return;
            const cursor = typeof body.cursor === "number" ? body.cursor : history.cursor;
            if (cursor < history.cursor) return;
            history = {
              cursor,
              rows: body.rows,
              truncated: body.truncated === true,
              turn: body.turn ?? null,
              live: "",
              observed: new Set(body.rows.map((row) => row.rpcId).filter((id) => typeof id === "string"))
            };
            rememberHttp(body.state ?? null);
            show();
          } catch {
          } finally {
            polling = false;
          }
        };
        const checkIdentity = async () => {
          if (!alive() || !native || identifying || typeof identify !== "function") return;
          identifying = true;
          try {
            const found = await identify(signal);
            if (!alive() || !native) return;
            if (typeof found === "string" && found.length > 0 && found !== sessionId) {
              if (adopt(found) === false) return;
              replaced = true;
            }
          } catch {
          } finally {
            identifying = false;
          }
        };
        const watchIdentity = async () => {
          if (typeof identify !== "function") return;
          while (alive()) {
            if (native) await checkIdentity();
            if (alive()) await pause();
          }
        };
        const follow = async () => {
          let assistantStream = true;
          while (alive()) {
            const remote = lookup();
            if (typeof remote?.follow === "function") {
              const journal = createDockHistory();
              try {
                const request = { address: { kind: "session", sessionId }, maxMessages: DOCK_HISTORY_LIMIT };
                const frames = remote.follow(assistantStream ? { ...request, assistantStream: true } : request, signal);
                for await (const frame of frames) {
                  if (!alive()) return;
                  if (!native && frame.type !== "snapshot") throw new Error("Session follow did not open with a snapshot");
                  journal.accept(frame);
                  native = true;
                  openedNative = true;
                  httpState = null;
                  history = journal.read();
                  show();
                }
              } catch (error) {
                const code = (
                  /** @type {{ code?: string } | null} */
                  error?.code
                );
                if (assistantStream && !native && (code === "gateway/input-invalid" || code === "gateway/arguments-invalid")) {
                  assistantStream = false;
                  continue;
                }
              }
              native = false;
              history = { ...history, live: "" };
              show();
            }
            await poll();
            if (alive()) await pause();
          }
        };
        const observeState = async () => {
          let useStream = true;
          while (alive()) {
            const remote = lookup();
            try {
              if (useStream && typeof remote?.observeState === "function") {
                for await (const state of remote.observeState({ sessionId }, signal)) {
                  if (!alive()) return;
                  rememberRemote(state);
                  show();
                }
              } else if (typeof remote?.state === "function") {
                const result = await remote.state({ sessionId }, signal);
                if (!alive()) return;
                rememberRemote(result?.ok === true ? result.value : null);
                show();
              }
            } catch (error) {
              const code = (
                /** @type {{ code?: string } | null} */
                error?.code
              );
              if (code === "gateway/method-unavailable" || code === "gateway/lookup-not-found" || code === "gateway/invocation-unavailable") useStream = false;
              remoteState = null;
              show();
            }
            if (alive()) await pause();
          }
        };
        void follow();
        void observeState();
        void watchIdentity();
        return { refresh: poll };
      }
      function DockImages({ images, sessionId }) {
        const [srcs, setSrcs] = useState(() => images.map(() => ""));
        useEffect(() => {
          let cancelled = false;
          const session = deskRemote("session");
          if (sessionId === null || session === null || typeof session.attachment !== "function") return void 0;
          void Promise.all(images.map(async (attachment) => {
            try {
              const result = await session.attachment({ sessionId, attachment });
              const value = result?.ok === true ? result.value : result;
              const data = value?.data;
              const media = value?.attachment?.mediaType;
              if (typeof data !== "string" || data === "" || !/^image\/(?:png|jpeg|webp|gif)$/u.test(String(media ?? ""))) return "";
              return `data:${media};base64,${data}`;
            } catch {
              return "";
            }
          })).then((loaded) => {
            if (!cancelled) setSrcs(loaded);
          });
          return () => {
            cancelled = true;
          };
        }, [images, sessionId]);
        const shown = srcs.flatMap((src, index) => src === "" ? [] : [h("img", {
          key: typeof images[index]?.attachmentId === "string" ? images[index].attachmentId : String(index),
          className: "dsh-comfyui-dock-image",
          src,
          alt: typeof images[index]?.name === "string" ? images[index].name : ""
        })]);
        if (shown.length === 0) return null;
        return h("div", { className: "dsh-comfyui-dock-images" }, shown);
      }
      function QuestionCard({ questions, answers = null, state = "open", callId = null, sessionId = null, asked = null, t }) {
        const recorded = answers ?? (Array.isArray(asked?.review) ? asked.review : null);
        const snap = typeof asked?.snapshot === "function" ? asked.snapshot() : null;
        const phase = state === "settled" || state === "error" ? state : snap?.state === "continued" || state === "continued" ? "continued" : "open";
        const [drafts, setDrafts] = useState(initialQuestionDrafts(questions, recorded));
        const [busy, setBusy] = useState(false);
        const [sent, setSent] = useState(false);
        const [fault, setFault] = useState("");
        const sentRef = useRef(false);
        const lock = useRef(false);
        const locked = phase === "settled" || phase === "error" || sent || asked?.review != null;
        const frozen = locked || busy;
        const statusKey = sent ? "questionSent" : phase === "settled" ? "questionAnswered" : phase === "error" ? "questionFailed" : phase === "continued" ? "questionContinued" : "questionOpen";
        const change = (index, next) => {
          asked?.engage?.();
          setDrafts((current) => current.map((item, itemIndex) => itemIndex === index ? next : item));
        };
        const submit = (event) => {
          event.preventDefault();
          if (lock.current || sentRef.current || locked) return;
          const batch = questionDraftBatch(questions, drafts);
          if (!batch.ok) {
            setFault(t("questionIncomplete"));
            return;
          }
          const card = (asked && typeof asked.answer === "function" ? asked : null) ?? questionCardFor(sessionId, callId);
          if (card === null) {
            setFault(t("questionUnavailable"));
            return;
          }
          lock.current = true;
          setBusy(true);
          setFault("");
          card.engage?.();
          void Promise.resolve(card.answer({ answers: batch.answers })).then(() => {
            sentRef.current = true;
            setSent(true);
          }, (error) => {
            const code = error?.code ?? error?.cause?.code;
            const message = typeof error?.message === "string" ? error.message : "";
            if (code === "REPLY_QUEUED" || message.includes("already queued")) {
              sentRef.current = true;
              setSent(true);
            } else setFault(t("questionUnavailable"));
          }).finally(() => {
            lock.current = false;
            setBusy(false);
          });
        };
        return h(
          "form",
          {
            className: "dsh-comfyui-question",
            "data-call-id": callId ?? asked?.callId ?? "",
            "data-state": sent ? "sent" : phase,
            onSubmit: submit
          },
          h(
            "div",
            { className: "dsh-comfyui-question-kicker" },
            h("strong", null, t("questionTitle")),
            h("span", { "data-question-status": "" }, t(statusKey))
          ),
          questions.map((question, index) => {
            const draft = drafts[index] ?? { selected: [], custom: "", skipped: false };
            const multi = question.multi === true || question.multiSelect === true;
            const options = Array.isArray(question.options) ? question.options : [];
            return h(
              "div",
              {
                key: question.id,
                className: "dsh-comfyui-question-item",
                "data-question-id": question.id,
                "data-skipped": draft.skipped ? "true" : "false"
              },
              typeof question.header === "string" && question.header !== "" && question.header !== question.question ? h("p", { className: "dsh-comfyui-question-header" }, question.header) : null,
              h("p", { className: "dsh-comfyui-question-text" }, question.question),
              multi ? h("p", { className: "dsh-comfyui-question-hint" }, t("questionMulti")) : null,
              typeof question.detail === "string" && question.detail !== "" ? h("div", { className: "dsh-comfyui-question-detail" }, renderMarkdown(question.detail, t)) : null,
              options.length === 0 ? null : h(
                "div",
                { className: "dsh-comfyui-question-options", role: multi ? "group" : "radiogroup" },
                options.map((option) => {
                  const checked = draft.selected.includes(option.label);
                  const recommended = option.label !== questionRecommendedLabel(option.label);
                  return h(
                    "button",
                    {
                      key: option.label,
                      type: "button",
                      className: "dsh-comfyui-question-option",
                      "data-label": option.label,
                      role: multi ? "checkbox" : "radio",
                      "aria-checked": checked,
                      disabled: frozen,
                      onClick: () => {
                        if (frozen) return;
                        const selected = multi ? checked ? draft.selected.filter((label) => label !== option.label) : [...draft.selected, option.label] : [option.label];
                        change(index, { selected, custom: multi ? draft.custom : "", skipped: false });
                      }
                    },
                    h(
                      "span",
                      { className: "dsh-comfyui-question-option-label" },
                      questionRecommendedLabel(option.label),
                      recommended ? h("span", { className: "dsh-comfyui-question-badge" }, t("questionRecommended")) : null
                    ),
                    typeof option.description === "string" && option.description !== "" ? h("span", { className: "dsh-comfyui-question-option-detail" }, option.description) : null
                  );
                })
              ),
              draft.skipped ? h("p", { className: "dsh-comfyui-question-note", "data-skipped-label": "" }, t("questionSkipped")) : null,
              !frozen || draft.custom !== "" ? h("textarea", {
                className: "dsh-comfyui-question-custom",
                rows: 2,
                value: draft.custom,
                disabled: frozen,
                placeholder: t("questionCustom"),
                "aria-label": t("questionCustom"),
                onChange: (event) => change(index, { selected: multi ? draft.selected : [], custom: event.target.value, skipped: false })
              }) : null,
              frozen ? null : h(
                "div",
                { className: "dsh-comfyui-question-actions" },
                h("button", {
                  type: "button",
                  className: "dsh-comfyui-question-skip",
                  "data-action": "skip",
                  onClick: () => change(index, { selected: [], custom: "", skipped: true })
                }, t("questionSkip"))
              )
            );
          }),
          locked ? null : h(
            "div",
            { className: "dsh-comfyui-question-actions" },
            h("button", { type: "submit", className: "dsh-comfyui-question-submit", "data-action": "submit", disabled: busy }, t("questionSubmit"))
          ),
          fault === "" ? null : h("p", { className: "dsh-comfyui-question-fault", role: "alert" }, fault)
        );
      }
      function DockRow({ row, t, sessionId = null, asked = null }) {
        const [expanded, setExpanded] = useState(false);
        if (row.role === "turn") {
          const label = dockTurnLabels.get(row.status);
          return h(
            "div",
            { className: "dsh-comfyui-dock-note", "data-role": "turn", "data-status": row.status, "data-tone": row.status === "aborted" ? "ok" : "error" },
            label === void 0 ? null : h("strong", null, t(label)),
            row.text === "" ? null : h("div", null, row.text)
          );
        }
        if (row.role === "tool" && Array.isArray(row.questions) && row.questions.length > 0) {
          return h(QuestionCard, {
            questions: row.questions,
            answers: row.answers ?? null,
            state: row.questionState ?? "open",
            callId: row.callId ?? null,
            sessionId,
            asked: asked && (typeof asked.callId !== "string" || asked.callId === "" || asked.callId === row.callId) ? asked : null,
            t
          });
        }
        if (row.role === "tool") {
          const status = row.status === "error" ? t("toolFailed") : row.status === "done" ? t("toolDone") : t("toolRunning");
          const timing = typeof row.durationMs === "number" ? " \xB7 " + formatDuration(row.durationMs) : "";
          const hasDetail = typeof row.args === "string" || typeof row.result === "string";
          return h(
            "div",
            { className: "dsh-comfyui-dock-row", "data-role": "tool" },
            h(
              "div",
              { className: "dsh-comfyui-dock-card", "data-status": row.status ?? "running" },
              h(
                "button",
                {
                  type: "button",
                  className: "dsh-comfyui-dock-card-head",
                  disabled: !hasDetail,
                  "aria-expanded": expanded,
                  onClick: () => setExpanded((value) => !value)
                },
                h("span", { className: "dsh-comfyui-dock-card-mark", "aria-hidden": "true" }, hasDetail ? icon(expanded ? "down" : "right", 14) : "\xB7"),
                h("span", { className: "dsh-comfyui-dock-card-name" }, typeof row.name === "string" ? row.name : row.text),
                h("span", { className: "dsh-comfyui-dock-card-status" }, status + timing)
              ),
              Array.isArray(row.images) && row.images.length > 0 ? h(DockImages, { images: row.images, sessionId }) : null,
              expanded ? h(
                "div",
                { className: "dsh-comfyui-dock-card-body" },
                typeof row.args === "string" ? h(
                  "div",
                  { className: "dsh-comfyui-dock-card-block" },
                  h("span", { className: "dsh-comfyui-dock-card-label" }, t("toolArgs")),
                  h("pre", { className: "dsh-comfyui-dock-card-pre" }, row.args)
                ) : null,
                typeof row.result === "string" ? h(
                  "div",
                  { className: "dsh-comfyui-dock-card-block" },
                  h("span", { className: "dsh-comfyui-dock-card-label" }, t("toolResult")),
                  h("pre", { className: "dsh-comfyui-dock-card-pre" }, row.result)
                ) : null
              ) : null
            )
          );
        }
        const stamp = typeof row.at === "number" ? formatClock(row.at) : "";
        const tokens = typeof row.tokens === "number" ? t("tokens").replace("{{count}}", String(row.tokens)) : "";
        return h(
          "div",
          { className: "dsh-comfyui-dock-row", "data-role": row.role, "data-status": row.status },
          h("div", { className: "dsh-comfyui-dock-msg" }, renderMarkdown(row.text, t)),
          h(
            "div",
            { className: "dsh-comfyui-dock-meta" },
            stamp.length > 0 ? h("span", null, stamp) : null,
            tokens.length > 0 ? h("span", null, tokens) : null,
            row.status === "queued" ? h("span", null, t("assistantQueued")) : null,
            row.status === "sending" ? h("span", null, t("assistantSending")) : null,
            row.role === "assistant" && row.status !== "streaming" ? h(CopyRow, { text: row.text, t }) : null
          )
        );
      }
      function isComposingKey(event) {
        return event.isComposing === true || event.keyCode === 229;
      }
      function AssistantDock({ t, sessionId, open, floating, width, carry, onSession, draftRef, panelDirtyRef, panelSessionRef, followRef }) {
        const [view, setView] = useState(() => dockView(createDockHistory().read(), null, false));
        const [pending, setPending] = useState([]);
        const [draft, setDraft] = useState(carry?.text ?? "");
        const [otherSession, setOtherSession] = useState(null);
        const [busy, setBusy] = useState(false);
        const [error, setError] = useState(carry === null ? null : { message: carry.message, text: "" });
        const [stick, setStick] = useState(true);
        const [menu, setMenu] = useState(null);
        const [confirmPreset, setConfirmPreset] = useState(null);
        const [options, setOptions] = useState(null);
        const [menuBusy, setMenuBusy] = useState(false);
        const [menuError, setMenuError] = useState("");
        const [note, setNote] = useState(
          /** @type {{ tone: 'ok' | 'error', text: string } | null} */
          null
        );
        useEffect(() => {
          if (note === null) return void 0;
          const timer = setTimeout(() => setNote(null), 6e3);
          return () => clearTimeout(timer);
        }, [note]);
        const [questionLive, setQuestionLive] = useState(null);
        const [questionTick, setQuestionTick] = useState(0);
        useEffect(() => {
          if (sessionId === null) return void 0;
          let ui = null;
          try {
            ui = deskCtx === null ? null : deskCtx.get("uiSession");
          } catch {
            ui = null;
          }
          const source = questionFeed(ui);
          if (source === null) return void 0;
          const read = () => {
            let map = null;
            try {
              map = source.getSnapshot();
            } catch {
              map = null;
            }
            const entry = typeof map?.get === "function" ? map.get(sessionId) : null;
            setQuestionLive(questionInteraction(questionEntry(entry), sessionId));
          };
          read();
          return source.subscribe(read);
        }, [sessionId, open]);
        useEffect(() => {
          if (typeof questionLive?.subscribe !== "function") return void 0;
          return questionLive.subscribe(() => setQuestionTick((value) => value + 1));
        }, [questionLive]);
        const logRef = useRef(null);
        const inputRef = useRef(
          /** @type {HTMLTextAreaElement | null} */
          null
        );
        useLayoutEffect(() => {
          if (floating) inputRef.current?.focus({ preventScroll: true });
        }, [floating]);
        useLayoutEffect(() => {
          draftRef.current = (text) => {
            setDraft((current) => current ? `${current}
${text}` : text);
            requestAnimationFrame(() => inputRef.current?.focus());
          };
          return () => {
            draftRef.current = null;
          };
        }, [draftRef]);
        useLayoutEffect(() => {
          const field = inputRef.current;
          if (field === null) return;
          field.style.overflowY = "hidden";
          field.style.height = "auto";
          field.style.height = `${field.scrollHeight}px`;
          field.style.overflowY = "";
        }, [draft, open, width]);
        const [slashIndex, setSlashIndex] = useState(0);
        const [slashDismissed, setSlashDismissed] = useState(false);
        const held = useRef({ model: null, preset: null });
        const follow = useRef(null);
        const busyRef = useRef(false);
        busyRef.current = busy;
        const epoch = useRef(0);
        const [boundSession, setBoundSession] = useState(sessionId);
        useLayoutEffect(() => {
          followRef.current = (id) => {
            if (id === sessionId) {
              setOtherSession(null);
              return false;
            }
            if (busy) return false;
            if (draft.trim() || panelDirtyRef.current?.()) {
              setOtherSession(id);
              return false;
            }
            onSession(id);
            return true;
          };
          return () => {
            followRef.current = null;
          };
        }, [busy, draft, followRef, onSession, panelDirtyRef, sessionId]);
        if (boundSession !== sessionId) {
          const previous = boundSession;
          setOtherSession(null);
          setBoundSession(sessionId);
          epoch.current += 1;
          held.current = { model: null, preset: null };
          if (previous !== null) {
            setView(dockView(createDockHistory().read(), null, false));
            setPending(() => []);
            setBusy(false);
            setStick(true);
            setSlashDismissed(false);
            setSlashIndex(0);
            setMenu(null);
            setConfirmPreset(null);
            if (carry !== null && carry !== void 0) {
              setDraft(typeof carry.text === "string" ? carry.text : "");
              setError({ message: typeof carry.message === "string" ? carry.message : "", text: "" });
            } else {
              setDraft("");
              setError(null);
            }
          }
        }
        useEffect(() => {
          if (sessionId === null) return void 0;
          const generation = epoch.current;
          const controller = new AbortController();
          const current = () => epoch.current === generation;
          let identityProbe = true;
          follow.current = watchDesk(sessionId, {
            lookup: () => deskRemote("session"),
            load: async (signal) => (await fetch(DESK_TRANSCRIPT_URL, { signal })).json(),
            publish: (next) => {
              if (current()) setView(next);
            },
            adopt: (id) => {
              if (!current() || busyRef.current) return false;
              return followRef.current?.(id) ?? false;
            },
            // `?current=1` reads the bound id. `current: true` marks a Host that
            // does not resume an agent for that read. An older answer stops the
            // poll; focus and a chat 409 still notice a switch.
            identify: async (signal) => {
              if (identityProbe === false) return null;
              const body = await (await fetch(DESK_URL + "?current=1", { signal })).json();
              if (body?.current !== true) {
                identityProbe = false;
                return null;
              }
              return body?.ok === true && typeof body.sessionId === "string" ? body.sessionId : null;
            }
          }, controller.signal);
          return () => controller.abort();
        }, [sessionId, onSession]);
        const pendingVisible = (item) => !view.observed.has(item.id) && !view.queue.some((row) => row.rpcId === item.id);
        useEffect(() => {
          setPending((current) => current.some((item) => !pendingVisible(item)) ? current.filter(pendingVisible) : current);
        }, [view]);
        const thinking = !view.reconnecting && view.running && questionLive == null;
        useEffect(() => {
          const log = logRef.current;
          if (log === null || !open || !stick) return;
          log.scrollTop = log.scrollHeight;
        }, [view, pending, open, stick]);
        const onScroll = (event) => {
          const log = event.currentTarget;
          setStick(log.scrollHeight - log.scrollTop - log.clientHeight < 64);
        };
        const jumpToLatest = () => {
          const log = logRef.current;
          if (log !== null) log.scrollTop = log.scrollHeight;
          setStick(true);
        };
        const admit = useCallback(async (message, options2 = (
          /** @type {{ retry?: boolean, requestId?: string }} */
          {}
        )) => {
          const { retry = false, requestId } = options2;
          const generation = epoch.current;
          const current = () => epoch.current === generation;
          if (busy || message.length === 0) return;
          if (sessionId === null) {
            setError({ message: t("assistantClosed"), text: message });
            return;
          }
          if (message.trim().startsWith("/")) {
            const commands = deskRemote("commands");
            if (commands === null) {
              setError({ message: t("commandFailed"), text: message });
              return;
            }
            setBusy(true);
            setError(null);
            if (!retry) setDraft("");
            const result = await remoteCall(() => commands.execute(sessionId, message.trim(), []));
            if (!current()) return;
            setBusy(false);
            const outcome = commandOutcome(result);
            if (outcome !== null) setNote(outcome);
            else {
              setError({ message: result?.error?.message ?? t("commandFailed"), text: message });
              if (retry) setDraft(message);
            }
            void follow.current?.refresh();
            return;
          }
          const id = requestId ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
          const failed = (detail) => {
            setPending((current2) => current2.filter((item) => item.id !== id));
            setDraft((current2) => current2 === "" ? message : current2);
            setError({ message: detail || t("assistantFailed"), text: message, requestId: id });
          };
          setBusy(true);
          setError(null);
          setStick(true);
          setPending((current2) => [...current2, { id, text: message, accepted: false }]);
          if (!retry) setDraft("");
          try {
            const response = await fetch(DESK_CHAT_URL, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ message, sessionId, requestId: id })
            });
            if (!current()) return;
            const body = await response.json().catch(() => null);
            if (!current()) return;
            if (response.status === 409 && typeof body?.sessionId === "string" && body.sessionId !== sessionId) {
              setPending((current2) => current2.filter((item) => item.id !== id));
              setDraft((current2) => current2 === "" ? message : current2);
              setError({ message: t("assistantSessionChanged"), text: "" });
              if (panelDirtyRef.current?.() || inputRef.current?.value?.trim()) {
                setError(null);
                setOtherSession(body.sessionId);
              } else onSession(body.sessionId, { text: message, message: t("assistantSessionChanged") });
            } else if (body?.ok !== true) {
              failed(typeof body?.error === "string" ? body.error : "");
            } else {
              setPending((current2) => current2.map((item) => item.id === id ? { ...item, accepted: true } : item));
              void follow.current?.refresh();
            }
          } catch {
            if (current()) failed("");
          } finally {
            if (current()) setBusy(false);
          }
        }, [busy, onSession, sessionId, t]);
        const remoteCall = async (fn) => {
          try {
            return await fn();
          } catch {
            return null;
          }
        };
        const loadOptions = useCallback(async () => {
          const session = deskRemote("session");
          const models = deskRemote("models");
          const presets = deskRemote("permissionPresets");
          const commands = deskRemote("commands");
          const catalog = await remoteCall(() => models === null ? session?.modelCatalog() : models.catalog());
          const presetCatalog = presets === null ? null : await remoteCall(() => presets.catalog());
          const listed = sessionId === null || commands === null ? null : await remoteCall(() => commands.list(sessionId));
          const projected = session === null || sessionId === null ? null : await remoteCall(() => session.projections({ sessionId }));
          const values = projected?.ok === true && projected.value?.kind === "sequenced" ? projected.value.values : null;
          const projectedModel = values?.modelSelection;
          let model = projectedModel !== null && typeof projectedModel === "object" && typeof projectedModel.provider === "string" ? projectedModel : catalog?.ok === true ? catalog.value?.default ?? null : null;
          const heldModel = held.current.model;
          if (heldModel !== null) {
            if (model?.provider === heldModel.provider && model?.model === heldModel.model) held.current.model = null;
            else model = heldModel;
          }
          let preset = typeof values?.permissions?.currentValue === "string" ? values.permissions.currentValue : null;
          if (held.current.preset !== null) {
            if (preset === held.current.preset) held.current.preset = null;
            else preset = held.current.preset;
          }
          setOptions({
            models: catalog?.ok === true && Array.isArray(catalog.value?.groups) ? catalog.value.groups : [],
            model,
            modelFailed: catalog === null || catalog.ok !== true,
            presets: presetCatalog?.ok === true && Array.isArray(presetCatalog.value?.options) ? presetCatalog.value.options : [],
            preset,
            presetFailed: presetCatalog === null || presetCatalog.ok !== true,
            commands: listed?.ok === true && Array.isArray(listed.value) ? listed.value : []
          });
        }, [sessionId]);
        const claimCommand = (name) => {
          setDraft("/" + name + " ");
          setSlashDismissed(true);
          setMenuError("");
          setTimeout(() => inputRef.current?.focus(), 0);
        };
        const pickCommand = (row) => {
          setSlashDismissed(true);
          setSlashIndex(0);
          setMenuError("");
          if (row.action === "claim") {
            claimCommand(row.name);
            return;
          }
          runCommand("/" + row.name);
        };
        const finishOption = (result, where = "menu") => {
          if (result === null || result.ok !== true) {
            const message = result?.error?.message;
            const text = typeof message === "string" && message.length > 0 ? message : t("optionFailed");
            if (where === "note") setNote({ tone: "error", text });
            else setMenuError(text);
            return;
          }
          const outcome = commandOutcome(result);
          if (outcome !== null) setNote(outcome);
          setMenu(null);
          void loadOptions();
        };
        const chooseModel = (provider, model) => {
          setMenuBusy(true);
          setMenuError("");
          const session = deskRemote("session");
          if (session === null || sessionId === null) {
            setMenuBusy(false);
            finishOption(null);
            return;
          }
          void remoteCall(() => session.selectModel({ sessionId, provider, model })).then((result) => {
            const selected = result?.ok === true ? result.value?.selected ?? { provider, model } : null;
            if (selected !== null && typeof selected.provider === "string") {
              held.current.model = selected;
              setOptions((current) => current === null ? current : { ...current, model: selected, modelFailed: false });
            }
            finishOption(result);
          }).finally(() => setMenuBusy(false));
        };
        const choosePreset = (value) => {
          setMenuBusy(true);
          setMenuError("");
          const commands = deskRemote("commands");
          if (commands === null || sessionId === null || !/^[A-Za-z0-9_-]+$/u.test(value)) {
            setMenuBusy(false);
            finishOption(null);
            return;
          }
          void remoteCall(() => commands.execute(sessionId, "/permission " + value, [])).then((result) => {
            const failed = result === null || result.ok !== true || result.value === void 0;
            if (!failed) {
              held.current.preset = value;
              setOptions((current) => current === null ? current : { ...current, preset: value });
            }
            finishOption(failed ? { ok: false, error: { message: result?.error?.message || t("optionFailed") } } : result);
          }).finally(() => setMenuBusy(false));
        };
        const runCommand = (command) => {
          setMenuBusy(true);
          setMenuError("");
          const commands = deskRemote("commands");
          if (commands === null || sessionId === null) {
            setMenuBusy(false);
            finishOption(null);
            return;
          }
          void remoteCall(() => commands.execute(sessionId, command, [])).then((result) => finishOption(result, "note")).finally(() => setMenuBusy(false));
        };
        const PERMISSION_MODES = [
          ["read-only", "preset.readOnly", "preset.readOnlyDetail"],
          ["workspace-write", "preset.workspaceWrite", "preset.workspaceWriteDetail"],
          ["danger-full-access", "preset.fullAccess", "preset.fullAccessDetail"]
        ];
        const permissionCopy = (option) => {
          const known = PERMISSION_MODES.find(([value]) => value === option?.value);
          if (known !== void 0) return { label: t(known[1]), detail: t(known[2]) };
          const name = typeof option?.name === "string" && option.name.length > 0 ? option.name : String(option?.value ?? "");
          const detail = typeof option?.description === "string" ? option.description : "";
          return { label: name, detail };
        };
        const orderedPresets = (presets) => {
          const known = [];
          const rest = [];
          for (const option of presets) {
            const index = PERMISSION_MODES.findIndex(([value]) => value === option?.value);
            if (index >= 0) known[index] = option;
            else rest.push(option);
          }
          return [...known.filter((option) => option !== void 0), ...rest];
        };
        const presetLabel = () => {
          if (options === null || typeof options.preset !== "string") return "";
          const found = options.presets.find((item) => item?.value === options.preset);
          if (found === void 0) return permissionCopy({ value: options.preset, name: options.preset }).label;
          return permissionCopy(found).label;
        };
        const menuRow = (key, label, active2, onClick) => h("button", {
          key,
          type: "button",
          className: "dsh-comfyui-dock-menu-item",
          "data-active": active2,
          disabled: menuBusy,
          onClick
        }, label);
        const menuCommand = (row, selected) => h(
          "button",
          {
            key: "c-" + row.name,
            type: "button",
            role: "option",
            "aria-selected": selected === true,
            className: "dsh-comfyui-dock-menu-item",
            "data-more": row.more === true,
            "data-selected": selected === true,
            disabled: menuBusy,
            // The keyboard belongs to the composer: a click must not take it, or the
            // next character would not land in the line being typed.
            onMouseDown: (event) => event.preventDefault(),
            onClick: () => pickCommand(row)
          },
          row.glyph === null ? null : h("span", { className: "dsh-comfyui-dock-menu-icon" }, commandGlyph(row.glyph)),
          h(
            "span",
            { className: "dsh-comfyui-dock-menu-choice" },
            h("span", { className: "dsh-comfyui-dock-menu-label" }, row.label),
            row.detail.length > 0 ? h("span", { className: "dsh-comfyui-dock-menu-detail" }, row.detail) : null
          )
        );
        const menuRows = () => {
          if (menu === "model") {
            if (options === null) return [h("p", { key: "load", className: "dsh-comfyui-dock-menu-empty" }, t("loading"))];
            if (options.modelFailed) return [h("p", { key: "fail", className: "dsh-comfyui-dock-menu-empty" }, t("optionsFailed"))];
            const rows = [];
            for (const group of options.models) {
              const name = typeof group?.name === "string" ? group.name : String(group?.id ?? "");
              rows.push(h("p", { key: "g-" + String(group?.id), className: "dsh-comfyui-dock-menu-head" }, name));
              for (const item of Array.isArray(group?.models) ? group.models : []) {
                const modelId = String(item?.id ?? "");
                const active2 = options.model?.provider === group?.id && options.model?.model === item?.id;
                rows.push(menuRow("m-" + String(group?.id) + "-" + modelId, typeof item?.name === "string" ? item.name : modelId, active2, () => chooseModel(String(group?.id), modelId)));
              }
            }
            if (rows.length === 0) rows.push(h("p", { key: "none", className: "dsh-comfyui-dock-menu-empty" }, t("optionsEmpty")));
            return rows;
          }
          if (menu === "preset") {
            if (options === null) return [h("p", { key: "load", className: "dsh-comfyui-dock-menu-empty" }, t("loading"))];
            if (options.presetFailed) return [h("p", { key: "fail", className: "dsh-comfyui-dock-menu-empty" }, t("optionsFailed"))];
            if (confirmPreset !== null) {
              return [
                h("p", { key: "title", className: "dsh-comfyui-dock-menu-head" }, t("confirmFullTitle")),
                h("p", { key: "body", className: "dsh-comfyui-dock-menu-detail" }, t("confirmFullBody")),
                menuRow("cancel", t("confirmCancel"), false, () => setConfirmPreset(null)),
                menuRow("enable", t("confirmFullEnable"), false, () => {
                  const value = confirmPreset;
                  setConfirmPreset(null);
                  choosePreset(value);
                })
              ];
            }
            const rows = orderedPresets(options.presets).map((option) => {
              const value = String(option?.value ?? "");
              const copy = permissionCopy(option);
              const label = h(
                "span",
                { className: "dsh-comfyui-dock-menu-choice" },
                h("span", null, copy.label),
                copy.detail.length > 0 ? h("span", { className: "dsh-comfyui-dock-menu-detail" }, copy.detail) : null
              );
              return menuRow("p-" + value, label, options.preset === option?.value, () => {
                if (value === "danger-full-access" && options.preset !== value) {
                  setConfirmPreset(value);
                  return;
                }
                choosePreset(value);
              });
            });
            if (rows.length === 0) rows.push(h("p", { key: "none", className: "dsh-comfyui-dock-menu-empty" }, t("optionsEmpty")));
            return rows;
          }
          return [];
        };
        useEffect(() => {
          if (menu === null) return void 0;
          const close = (event) => {
            const target = event.target;
            if (target instanceof Element && target.closest(".dsh-comfyui-dock-menu") !== null) return;
            setConfirmPreset(null);
            setMenu(null);
          };
          document.addEventListener("pointerdown", close);
          return () => document.removeEventListener("pointerdown", close);
        }, [menu]);
        useEffect(() => {
          void loadOptions();
        }, [loadOptions, sessionId]);
        const send = (event) => {
          event.preventDefault();
          void admit(draft.trim());
        };
        const startNew = () => {
          if (busy) return;
          if ((draft.trim() || panelDirtyRef.current?.()) && !window.confirm(t("assistantNewConfirm"))) return;
          const generation = epoch.current;
          setBusy(true);
          setError(null);
          const fail = (message) => {
            if (epoch.current !== generation) return;
            setError({ message: message || t("assistantFailed"), text: "" });
          };
          void (async () => {
            let prepared = null;
            try {
              const prepare = panelSessionRef?.current?.prepareNew;
              prepared = typeof prepare === "function" ? await prepare() : null;
              if (epoch.current !== generation) {
                if (prepared === true) await panelSessionRef?.current?.abortNew?.();
                return;
              }
              if (prepared === false) {
                fail(t("assistantFailed"));
                return;
              }
              const response = await fetch(DESK_URL, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ action: "new" })
              });
              const body = await response.json().catch(() => null);
              if (epoch.current !== generation) {
                if (prepared === true) await panelSessionRef?.current?.abortNew?.();
                return;
              }
              if (body?.ok === true && typeof body.sessionId === "string") onSession(body.sessionId);
              else {
                if (prepared === true) await panelSessionRef?.current?.abortNew?.();
                fail(typeof body?.error === "string" && body.error.length > 0 ? body.error : t("assistantFailed"));
              }
            } catch {
              if (prepared === true) await panelSessionRef?.current?.abortNew?.().catch(() => {
              });
              fail(t("assistantFailed"));
            } finally {
              if (epoch.current === generation) setBusy(false);
            }
          })();
        };
        const shown = [...view.rows];
        if (view.live !== "") shown.push({ id: "live", role: "assistant", text: view.live, status: "streaming" });
        shown.push(...view.queue);
        for (const item of pending.filter(pendingVisible)) {
          shown.push({ id: "pending-" + item.id, role: "user", text: item.text, status: item.accepted ? "queued" : "sending" });
        }
        const displayedError = error?.requestId !== void 0 && !pendingVisible({ id: error.requestId }) ? null : error;
        const waiting = questionLive != null;
        const badge = view.reconnecting ? "assistantReconnecting" : waiting ? "questionOpen" : thinking ? "assistantWorking" : view.queue.length > 0 ? "assistantQueued" : null;
        const leading = draft.trimStart();
        const slashQuery = leading.startsWith("/") && !/^\/\S*\s/u.test(leading) ? leading.slice(1) : null;
        const slashOpen = slashQuery !== null && !slashDismissed;
        const slashSections = slashOpen ? slashMenu(options?.commands, slashQuery, t) : [];
        const slashRows = slashSections.flatMap((section) => section.rows);
        const active = slashRows.length === 0 ? 0 : Math.min(slashIndex, slashRows.length - 1);
        useEffect(() => {
          if (!slashOpen) return void 0;
          setMenu(null);
          setMenuError("");
          void loadOptions();
          return void 0;
        }, [slashOpen, loadOptions]);
        return h(
          "aside",
          {
            id: DOCK_ID,
            className: "dsh-comfyui-dock",
            hidden: !open,
            style: { width },
            "aria-label": t("assistant"),
            onKeyDown: (event) => {
              if (event.key !== "Escape" || event.defaultPrevented || isComposingKey(event.nativeEvent)) return;
              if (!slashOpen && menu === null) return;
              event.preventDefault();
              event.stopPropagation();
              if (slashOpen) setSlashDismissed(true);
              setConfirmPreset(null);
              setMenu(null);
              inputRef.current?.focus({ preventScroll: true });
            }
          },
          h(
            "header",
            { className: "dsh-comfyui-dock-head" },
            h(
              "div",
              { className: "dsh-comfyui-dock-title" },
              h("strong", null, t("assistant")),
              badge === null ? null : h("span", { className: "dsh-comfyui-dock-badge", role: "status" }, t(badge))
            ),
            h("button", {
              type: "button",
              className: "dsh-comfyui-button dsh-comfyui-dock-new",
              disabled: busy || sessionId === null,
              onClick: startNew
            }, t("assistantNew"))
          ),
          open ? h(
            "div",
            { className: "dsh-comfyui-dock-log", ref: logRef, onScroll },
            view.truncated && shown.length > 0 ? h("p", { className: "dsh-comfyui-dock-truncated" }, t("truncated")) : null,
            shown.map((row) => h(DockRow, {
              key: row.id,
              row,
              t,
              sessionId,
              asked: questionTick >= 0 && questionRowFor(shown, questionLive)?.id === row.id ? questionLive : null
            })),
            questionLive && questionRowFor(shown, questionLive) == null ? h(QuestionCard, {
              key: questionLive.key ?? questionLive.callId ?? "live-question",
              questions: questionLive.questions,
              state: questionLive.snapshot?.().state === "continued" ? "continued" : "open",
              callId: questionLive.callId ?? null,
              sessionId,
              asked: questionLive,
              t
            }) : null,
            thinking && view.live === "" ? h(
              "div",
              { className: "dsh-comfyui-dock-row", "data-role": "assistant", "data-thinking": "true" },
              h(
                "div",
                { className: "dsh-comfyui-thinking" },
                h("span", { className: "dsh-comfyui-thinking-dot" }),
                h("span", { className: "dsh-comfyui-thinking-dot" }),
                h("span", { className: "dsh-comfyui-thinking-dot" }),
                h("span", { className: "dsh-comfyui-thinking-label" }, t("assistantThinking"))
              )
            ) : null
          ) : null,
          open ? h("button", {
            type: "button",
            className: "dsh-comfyui-dock-jump",
            hidden: stick || shown.length === 0,
            onClick: jumpToLatest
          }, t("assistantJump")) : null,
          open && otherSession && h(
            "div",
            { className: "dsh-comfyui-dock-note", role: "status" },
            t("assistantOtherSession"),
            " ",
            libraryButton(t("assistantSwitch"), () => {
              if (window.confirm(t("assistantSwitchConfirm"))) onSession(otherSession);
            }, busy)
          ),
          open && note !== null ? h("div", { className: "dsh-comfyui-dock-note", "data-tone": note.tone }, note.text) : null,
          open && displayedError !== null ? h(
            "div",
            { className: "dsh-comfyui-dock-error" },
            h("span", { className: "dsh-comfyui-dock-error-text" }, displayedError.message),
            displayedError.text.length > 0 && !busy ? h("button", {
              type: "button",
              className: "dsh-comfyui-dock-retry",
              onClick: () => {
                void admit(displayedError.text, { retry: true, requestId: displayedError.requestId });
              }
            }, t("retry")) : null
          ) : null,
          open ? h(
            "div",
            {
              className: "dsh-comfyui-dock-controls",
              // The chips read as placeholders until the remotes behind them answer.
              "data-ready": presetLabel().length > 0 && typeof options?.model?.model === "string"
            },
            h("button", {
              type: "button",
              className: "dsh-comfyui-dock-chip",
              onClick: () => {
                setConfirmPreset(null);
                setOptions(null);
                void loadOptions();
                setMenu("preset");
              }
            }, presetLabel() || t("permissions")),
            h("button", {
              type: "button",
              className: "dsh-comfyui-dock-chip",
              "data-kind": "model",
              onClick: () => {
                setOptions(null);
                void loadOptions();
                setMenu("model");
              }
            }, typeof options?.model?.model === "string" ? options.model.model : t("model"))
          ) : null,
          open ? h(
            "form",
            { className: "dsh-comfyui-dock-form", onSubmit: send },
            h("textarea", {
              ref: inputRef,
              className: "dsh-comfyui-dock-input",
              rows: 1,
              value: draft,
              placeholder: t("assistantPlaceholder"),
              "aria-label": t("assistantPlaceholder"),
              onChange: (event) => {
                setDraft(event.target.value);
                setSlashIndex(0);
                setSlashDismissed(false);
              },
              onKeyDown: (event) => {
                if (isComposingKey(event.nativeEvent)) return;
                if (slashOpen) {
                  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                    event.preventDefault();
                    if (slashRows.length > 0) {
                      const step = event.key === "ArrowDown" ? 1 : -1;
                      setSlashIndex((active + step + slashRows.length) % slashRows.length);
                    }
                    return;
                  }
                  if (event.key === "Enter" && !event.shiftKey && slashRows.length > 0) {
                    event.preventDefault();
                    pickCommand(slashRows[active]);
                    return;
                  }
                }
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }
            }),
            h("button", {
              className: "dsh-comfyui-send",
              type: "submit",
              disabled: busy || draft.trim() === "",
              "aria-label": busy ? t("assistantSending") : t("assistantSend")
            }, icon("send", 17)),
            slashOpen ? h(
              "div",
              {
                className: "dsh-comfyui-dock-menu",
                role: "listbox",
                "aria-label": t("sectionCommands")
              },
              // Commands come from the session registry, so a plugin that adds
              // /rewind appears here without this file knowing it. An empty
              // query is the native menu's two sections; a typed one is the
              // ranked matches.
              slashSections.length === 0 ? h("p", { key: "none", className: "dsh-comfyui-dock-menu-empty" }, t("optionsEmpty")) : slashSections.map((section, sectionIndex) => h(
                "div",
                { key: "s" + String(sectionIndex) },
                section.title === null ? null : h("p", { className: "dsh-comfyui-dock-menu-head" }, section.title),
                section.rows.map((row) => menuCommand(row, slashRows[active] === row))
              ))
            ) : menu !== null ? h(
              "div",
              { className: "dsh-comfyui-dock-menu" },
              menuError.length > 0 ? h("p", { className: "dsh-comfyui-dock-menu-error" }, menuError) : null,
              ...menuRows()
            ) : null
          ) : null
        );
      }
      function dockWidthBounds(deskWidth) {
        const available = Math.max(0, deskWidth - DOCK_HANDLE_WIDTH);
        const min = Math.min(DOCK_MIN_WIDTH, Math.floor(available * 0.45));
        const canvasMin = Math.min(CANVAS_MIN_WIDTH, Math.floor(available / 2));
        return { min, max: Math.min(DOCK_MAX_WIDTH, available - canvasMin) };
      }
      function Desk() {
        const [{ sessionId, carry }, setSession] = useState({ sessionId: null, carry: null });
        const draftRef = useRef(null);
        const panelDirtyRef = useRef(null);
        const panelSessionRef = useRef(null);
        const followRef = useRef(null);
        const opener = useRef(
          /** @type {HTMLElement | null} */
          null
        );
        const [wideOpen, setWideOpen] = useState(true);
        const [compactOpen, setCompactOpen] = useState(false);
        const [failed, setFailed] = useState(null);
        const [deskWidth, setDeskWidth] = useState(null);
        const [preferredWidth, setPreferredWidth] = useState(DOCK_DEFAULT_WIDTH);
        const [resizing, setResizing] = useState(false);
        const deskRef = useRef(
          /** @type {HTMLDivElement | null} */
          null
        );
        const drag = useRef(
          /** @type {{ id: number, x: number, width: number } | null} */
          null
        );
        const compact = deskWidth !== null && deskWidth < DESK_SPLIT_MIN_WIDTH;
        const open = compact ? compactOpen : wideOpen;
        const split = open && !compact;
        const { min, max } = deskWidth === null ? { min: DOCK_MIN_WIDTH, max: DOCK_MAX_WIDTH } : dockWidthBounds(deskWidth);
        const width = Math.max(min, Math.min(max, preferredWidth));
        useLayoutEffect(() => {
          const desk = deskRef.current;
          if (desk === null) return void 0;
          const { paddingLeft, paddingRight } = getComputedStyle(desk);
          setDeskWidth(Math.floor(desk.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight)));
          const observer = new ResizeObserver(([entry]) => {
            const measuredWidth = Math.floor(entry.contentRect.width);
            if (measuredWidth < DESK_SPLIT_MIN_WIDTH && drag.current !== null) {
              drag.current = null;
              setResizing(false);
            }
            setDeskWidth(measuredWidth);
          });
          observer.observe(desk);
          return () => observer.disconnect();
        }, []);
        function resize(next) {
          setPreferredWidth(Math.max(min, Math.min(max, Math.round(next))));
        }
        function startResize(event) {
          if (event.button !== 0 || drag.current !== null) return;
          event.preventDefault();
          event.currentTarget.focus({ preventScroll: true });
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { id: event.pointerId, x: event.clientX, width };
          setResizing(true);
        }
        function moveResize(event) {
          const start = drag.current;
          if (start?.id === event.pointerId) resize(start.width + start.x - event.clientX);
        }
        function endResize() {
          drag.current = null;
          setResizing(false);
        }
        function toggleAssistant() {
          endResize();
          if (compact && !open) {
            const active = document.activeElement;
            opener.current = active instanceof HTMLElement && deskRef.current?.contains(active) ? active : null;
          }
          if (compact) setCompactOpen((value) => !value);
          else setWideOpen((value) => !value);
        }
        function finishPointerResize(event) {
          if (drag.current?.id === event.pointerId) endResize();
        }
        function resizeWithKey(event) {
          switch (event.key) {
            case "ArrowLeft":
              resize(width + DOCK_KEY_STEP);
              break;
            case "ArrowRight":
              resize(width - DOCK_KEY_STEP);
              break;
            case "Home":
              resize(min);
              break;
            case "End":
              resize(max);
              break;
            default:
              return;
          }
          event.preventDefault();
        }
        const onSession = useCallback((id, draft = null) => {
          setSession((current) => current.sessionId === sessionId && id !== sessionId ? { sessionId: id, carry: draft } : current);
        }, [sessionId]);
        useEffect(() => {
          const controller = new AbortController();
          const read = () => fetch(DESK_URL, { signal: controller.signal }).then((response) => response.json()).then((body) => {
            if (controller.signal.aborted) return;
            if (body?.ok === true && typeof body.sessionId === "string") followRef.current?.(body.sessionId);
            else setFailed(typeof body?.error === "string" ? body.error : deskT("assistantFailed"));
          }).catch(() => {
            if (!controller.signal.aborted) setFailed(deskT("assistantFailed"));
          });
          if (sessionId === null) void read();
          window.addEventListener("focus", read);
          return () => {
            controller.abort();
            window.removeEventListener("focus", read);
          };
        }, [onSession, sessionId]);
        return h(
          "div",
          {
            className: "dsh-comfyui-desk",
            ref: deskRef,
            onKeyDown: (event) => {
              if (!compact || !open || event.key !== "Escape" || event.defaultPrevented || isComposingKey(event.nativeEvent)) return;
              event.preventDefault();
              event.stopPropagation();
              setCompactOpen(false);
              requestAnimationFrame(() => {
                const target = opener.current?.isConnected ? opener.current : deskRef.current?.querySelector(".dsh-comfyui-assistant-toggle");
                target?.focus({ preventScroll: true });
              });
            },
            "data-compact": compact ? "" : void 0,
            "data-split": split ? "" : void 0,
            "data-resizing": resizing ? "" : void 0
          },
          h("style", null, CSS),
          sessionId === null ? h(
            "div",
            { className: "dsh-comfyui-panel" },
            h("div", { className: "dsh-comfyui-notice" }, failed ?? deskT("loading"))
          ) : h(ComfyPanel, {
            sessionId,
            t: deskT,
            compact,
            assistantOpen: open,
            onToggleAssistant: toggleAssistant,
            panelDirtyRef,
            panelSessionRef,
            onSession,
            onDraft: (text) => {
              if (!open) toggleAssistant();
              draftRef.current?.(text);
            }
          }),
          split ? h("div", {
            className: "dsh-comfyui-dock-resize",
            role: "separator",
            tabIndex: 0,
            "aria-label": deskT("assistantResize"),
            title: deskT("assistantResize"),
            "aria-orientation": "vertical",
            "aria-controls": DOCK_ID,
            "aria-valuemin": min,
            "aria-valuemax": max,
            "aria-valuenow": width,
            onPointerDown: startResize,
            onPointerMove: moveResize,
            onPointerUp: finishPointerResize,
            onPointerCancel: finishPointerResize,
            onLostPointerCapture: finishPointerResize,
            onKeyDown: resizeWithKey
          }) : null,
          h(AssistantDock, {
            draftRef,
            panelDirtyRef,
            panelSessionRef,
            followRef,
            t: deskT,
            sessionId,
            open,
            floating: compact && open,
            width: split ? width : void 0,
            carry,
            onSession
          })
        );
      }
      return {
        inject: {
          slots: { required: true },
          locale: { required: true },
          uiSession: { required: false },
          userQuestionPanels: { required: false }
        },
        // Editor operations, dictionaries, and the bar/stage rules, exposed for
        // test/client-ops.mjs. The Host loader reads only `inject` and `apply`.
        __ops: { createEditorAdapter, getCapabilities, unacceptedReceipts, flushCommandReceipts, dependencyDraft, openLibraryCopy, openCheckedWorkflow, applyOperation, applyEdits, executeOperations, finalizeEditorState, synchronizeResult, restoreEditSnapshot, liveGraphSignature, activeTabIdFromApp, assertEditTarget, WorkflowChangedError, AtomicSnapshotUnavailableError, EditBatchError, captureGraph, applyWorkflowGraph, loadWorkflow, switchTab, closeTab, readTabs, tabLabel, coerceWidgetValue, frontendClientId, panelApp, workflowNameFromEditor, bindWorkflowLabel, mapApiEvent, offerRelayEvent, relayEditorEvents, readPreview, progressSummary, applyRunEvent, runLabel, cancelLabel, TopBar, RunSummary, barPlan, overlayPlan, serviceForm, servicePollMs, shouldReloadEditor, StageOverlay, projectGraph, fitCanvas, frameLoadedGraph, viewShowsAll, describeOperation, en, zh, createSync, parseMarkdown, parseInline, renderInline, renderMarkdown, commandOutcome, DockRow, commandSections, slashMenu, watchDesk, dockWidthBounds, hasUnsavedWorkflow, isComposingKey, blankWorkflowGraph, openBlankTab, adoptSessionCanvas, sessionCanvasAction, liveNodeCount, QuestionCard, questionFeed, questionEntry, questionDraftBatch, dockRowsFromRecords, questionRowFor },
        apply(ctx) {
          const t = ctx.locale.bind(NS);
          deskCtx = ctx;
          deskT = t;
          ctx.effect(() => ctx.locale.register(NS, { en, zh }), "dsh-comfyui: dictionaries");
          ctx.effect(() => ctx.slots.inject("sidebar.panellist", () => ctx.slots.register({
            name: "sidebar.panellist",
            id: PANEL_KEY,
            order: 7,
            label: () => t("title")
          }, PanelIcon)), "dsh-comfyui: sidebar entry");
          ctx.effect(() => ctx.slots.inject("main", () => ctx.slots.register({
            name: "main",
            key: PANEL_KEY
          }, Desk)), "dsh-comfyui: main panel");
        }
      };
    }
  });
})();
