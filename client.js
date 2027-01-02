// @ts-nocheck
(() => {
  // client/media-rules.js
  var MEDIA_EXTENSIONS = Object.freeze({
    image: Object.freeze(["png", "jpg", "jpeg", "webp", "gif", "apng", "avif"]),
    video: Object.freeze(["mp4", "webm", "mkv", "mov", "avi"]),
    audio: Object.freeze(["mp3", "wav", "ogg", "flac", "m4a", "aac"])
  });
  var MEDIA_KINDS = Object.freeze(["image", "video", "audio"]);
  var UPLOAD_EXTENSIONS = Object.freeze({
    image: Object.freeze(["png", "jpg", "jpeg", "webp"]),
    video: Object.freeze(["mp4", "webm", "mkv", "mov", "avi"]),
    audio: Object.freeze(["mp3", "wav", "ogg", "flac", "m4a", "aac"])
  });
  var MEDIA_LIMITS = Object.freeze({
    image: 20 * 1024 * 1024,
    video: 100 * 1024 * 1024,
    audio: 50 * 1024 * 1024
  });
  var ACCEPT_BY_KIND = Object.freeze({
    image: ".png,.jpg,.jpeg,.webp",
    video: ".mp4,.webm,.mkv,.mov,.avi",
    audio: ".mp3,.wav,.ogg,.flac,.m4a,.aac"
  });
  var MEDIA_NODE_TARGETS = Object.freeze({
    image: Object.freeze({ type: "LoadImage", widget: "image" }),
    video: Object.freeze({ type: "LoadVideo", widget: "file" }),
    audio: Object.freeze({ type: "LoadAudio", widget: "audio" })
  });
  var OUTPUT_DELETE_EXTENSIONS = /\.(?:png|jpe?g|webp|gif|apng|avif|mp4|webm|mkv|mov|avi|mp3|wav|ogg|flac|m4a|aac)$/iu;
  var INPUT_DELETE_EXTENSIONS = /\.(?:png|jpe?g|webp|gif|apng|avif|mp4|webm|mkv|mov|avi|mp3|wav|ogg|flac|m4a|aac)$/iu;
  var EXTENSION_BY_KIND = /* @__PURE__ */ new Map();
  for (const [kind, extensions] of Object.entries(MEDIA_EXTENSIONS)) {
    for (const extension of extensions) EXTENSION_BY_KIND.set(extension, kind);
  }
  var UPLOAD_EXTENSION_SETS = new Map(
    Object.entries(UPLOAD_EXTENSIONS).map(([kind, extensions]) => [kind, new Set(extensions)])
  );
  function extensionOf(name) {
    if (typeof name !== "string") return void 0;
    const match = /\.([a-z0-9]+)$/iu.exec(name);
    return match ? match[1].toLowerCase() : void 0;
  }
  function mediaKindFromName(name) {
    const extension = extensionOf(name);
    return extension === void 0 ? void 0 : EXTENSION_BY_KIND.get(extension);
  }
  function resolveMediaKind(kind, name) {
    if (kind === "image" || kind === "video" || kind === "audio") return kind;
    return mediaKindFromName(name) ?? "image";
  }
  function mediaAccept(kind) {
    return typeof kind === "string" ? ACCEPT_BY_KIND[kind] ?? ACCEPT_BY_KIND.image : ACCEPT_BY_KIND.image;
  }
  function mediaLimit(kind) {
    return typeof kind === "string" ? MEDIA_LIMITS[kind] ?? MEDIA_LIMITS.image : MEDIA_LIMITS.image;
  }
  function uploadKindMatches(name, kind) {
    const allowed = typeof kind === "string" ? UPLOAD_EXTENSION_SETS.get(kind) : void 0;
    const extension = extensionOf(name);
    return allowed !== void 0 && extension !== void 0 && allowed.has(extension);
  }
  function mediaNodeTarget(kind) {
    const target = typeof kind === "string" ? MEDIA_NODE_TARGETS[kind] : void 0;
    if (target === void 0) throw new Error(`Unsupported media kind "${String(kind)}"`);
    return target;
  }
  function deletableMediaName(name, scope) {
    return typeof name === "string" && name.length > 0 && name.length <= 255 && !name.startsWith(".") && !/[\\/\u0000-\u001f]/u.test(name) && (scope === "output" ? OUTPUT_DELETE_EXTENSIONS : INPUT_DELETE_EXTENSIONS).test(name);
  }
  function deleteConfirmMessage(t, name) {
    return t("confirmDeleteFile").replace("{{name}}", () => name);
  }
  function inputPageAfterDelete(data, uploads, fileName) {
    if (!data || !Array.isArray(data.items)) return data;
    const listed = data.items.includes(fileName);
    if (!listed && !uploads.includes(fileName)) return data;
    const items = listed ? data.items.filter((item) => item !== fileName) : data.items;
    const total = typeof data.total === "number" ? Math.max(0, data.total - 1) : data.total;
    const exhausted = typeof total === "number" && total <= items.length;
    const nextOffset = listed && data.nextOffset != null ? Math.max(0, data.nextOffset - 1) : data.nextOffset != null && exhausted ? null : data.nextOffset;
    return { ...data, items, total, nextOffset };
  }
  function shouldReloadAfterClear(value, uploading, applied, busy) {
    return value === "" && uploading === "" && applied && !busy;
  }
  function deleteOutputArgs(run, item) {
    return { action: "delete-output", name: item.filename, promptId: run.promptId, outputId: item.id };
  }
  function outputRunAfterDelete(run, target, outputId) {
    if (run.promptId !== target.promptId || (run.offset ?? 0) !== (target.offset ?? 0)) return run;
    return { ...run, items: run.items.filter((entry) => entry.id !== outputId) };
  }
  function outputPageAfterEmpty(run) {
    if (!(run.offset > 0) || (run.items?.length ?? 0) > 0) return void 0;
    return run.previousOffset ? { promptId: run.promptId, offset: run.previousOffset } : null;
  }

  // client/pages/controls.js
  function isComposingKey(event) {
    return event.isComposing === true || event.keyCode === 229;
  }
  function graphCounts(t, { nodes, links }) {
    return [
      t(nodes === 1 ? "oneNode" : "nodeCount").replace("{{n}}", String(nodes)),
      t(links === 1 ? "oneLink" : "linkCount").replace("{{n}}", String(links))
    ].join(" \xB7 ");
  }
  function releaseMediaElement(node) {
    if (node === null || node === void 0) return;
    try {
      node.pause?.();
    } catch {
    }
    try {
      node.removeAttribute?.("src");
      node.load?.();
    } catch {
    }
  }
  function createPageControls({ React, icon }) {
    const { createElement: h, useEffect, useLayoutEffect, useRef, useState } = React;
    function useLibraryTask(t) {
      const pending = useRef(null);
      const [busy, setBusy] = useState("");
      const [error, setErrorState] = useState("");
      const [errorCode, setErrorCode] = useState("");
      const setError = (value) => {
        setErrorState(value);
        setErrorCode("");
      };
      useLayoutEffect(() => () => pending.current?.abort(), []);
      const run = async (operation, label = "waitingLibrary") => {
        pending.current?.abort();
        const controller = new AbortController();
        pending.current = controller;
        setBusy(label);
        setErrorState("");
        setErrorCode("");
        try {
          await operation(controller.signal);
        } catch (failure) {
          if (controller.signal.aborted) return;
          const code = typeof failure?.code === "string" ? failure.code : "";
          setErrorCode(code);
          const message = failure instanceof Error ? failure.message : String(failure);
          const key = code === "civitai_access" || /CIVITAI_API_KEY/.test(message) ? "loginDownload" : /Workflow already exists/.test(message) ? "duplicateWorkflow" : /^(Invalid workflow filename|name (must|is required))/.test(message) ? "invalidName" : /12 MB|20 MB|50 MB|100 MB/.test(message) ? "fileLimit" : /workflow JSON|end of central directory/i.test(message) ? "invalidGraph" : /fetch failed|Failed to fetch|timed out|^(?:ComfyUI )?HTTP 50[234]$/i.test(message) ? "offlineLibrary" : null;
          setErrorState(key ? t(key) : message);
        } finally {
          if (!controller.signal.aborted) setBusy("");
        }
      };
      const feedback = error ? h("div", { className: "dsh-comfyui-sheet-message", role: "alert" }, error) : busy ? h("div", { className: "dsh-comfyui-sheet-hint", role: "status" }, t(busy)) : null;
      return { run, busy: !!busy, feedback, error, errorCode, setError };
    }
    function SearchField({ value, onChange, placeholder, t }) {
      const field = useRef(null);
      const clear = () => {
        onChange("");
        field.current?.focus();
      };
      return h(
        "div",
        { className: "dsh-comfyui-filter" },
        icon("search", 16),
        h("input", {
          type: "search",
          ref: field,
          value,
          placeholder,
          "aria-label": placeholder,
          onChange: (event) => onChange(event.target.value),
          onKeyDown: (event) => {
            if (event.key !== "Escape" || !value || isComposingKey(event.nativeEvent)) return;
            event.preventDefault();
            event.stopPropagation();
            clear();
          }
        }),
        value && h("button", { type: "button", title: t("clearFilter"), "aria-label": t("clearFilter"), onClick: clear }, icon("clear", 15))
      );
    }
    function libraryButton(label, onClick, disabled = false, primary = false, loading = void 0) {
      const busy = loading === void 0 ? !!disabled : !!loading;
      return h("button", {
        type: "button",
        className: "dsh-comfyui-button",
        disabled,
        "data-primary": primary ? "true" : void 0,
        "aria-busy": busy ? "true" : void 0,
        onClick
      }, label);
    }
    function libraryStateBanner(message, actions2 = []) {
      return h(
        "div",
        { className: "dsh-comfyui-state-banner", role: "alert" },
        h("span", { className: "dsh-comfyui-state-text" }, message),
        actions2.length > 0 ? h("div", { className: "dsh-comfyui-state-actions" }, ...actions2) : null
      );
    }
    function libraryStartButton(start, t) {
      if (start === null || start === void 0) return null;
      return h("button", {
        type: "button",
        className: "dsh-comfyui-button",
        "data-action": "start",
        disabled: start.disabled === true,
        title: start.title,
        onClick: start.onClick
      }, icon("start", 15), t("serverStart"));
    }
    function FilePicker({ label, accept, images, kind = "image", title, onFile, busy, primary = true, inputRef = null }) {
      const localRef = useRef(null);
      const ref = inputRef ?? localRef;
      const resolvedAccept = accept ?? (images ? mediaAccept(kind) : ".json,.zip");
      return h(
        React.Fragment,
        null,
        h("input", {
          type: "file",
          hidden: true,
          ref,
          accept: resolvedAccept,
          onChange: (event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) onFile(file);
          }
        }),
        h("button", {
          type: "button",
          className: "dsh-comfyui-button",
          "data-primary": primary ? "true" : void 0,
          title,
          onClick: () => ref.current?.click(),
          disabled: busy,
          "aria-busy": busy ? "true" : void 0
        }, icon("upload"), label)
      );
    }
    function MediaPreview({ src, name, kind, onClose, t, run, onReview }) {
      const ref = useRef(null);
      const mediaRef = useRef(null);
      const mediaSetter = useRef(null);
      if (mediaSetter.current === null) {
        mediaSetter.current = (node) => {
          const previous = mediaRef.current;
          if (previous !== null && previous !== node) releaseMediaElement(previous);
          mediaRef.current = node;
        };
      }
      const [size, setSize] = useState("");
      const [failed, setFailed] = useState(false);
      const [actual, setActual] = useState(false);
      const mediaKind = resolveMediaKind(kind, name);
      const isImage = mediaKind === "image";
      const kindLabel = mediaKind === "video" ? t("mediaVideo") : mediaKind === "audio" ? t("mediaAudio") : "";
      const close = () => {
        releaseMediaElement(mediaRef.current);
        onClose();
      };
      useLayoutEffect(() => {
        const dialog = ref.current;
        const trigger = document.activeElement;
        dialog.showModal();
        dialog.querySelector("[data-media-close]")?.focus({ preventScroll: true });
        return () => {
          dialog.close();
          if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
        };
      }, []);
      useEffect(() => {
        setSize("");
        setFailed(false);
        setActual(false);
      }, [src]);
      useEffect(() => () => releaseMediaElement(mediaRef.current), []);
      const stage = mediaKind === "video" ? h(
        "div",
        { className: "dsh-comfyui-media-stage dsh-comfyui-media-video", tabIndex: -1 },
        h("video", {
          key: src,
          ref: mediaSetter.current,
          src,
          controls: true,
          playsInline: true,
          preload: "metadata",
          "aria-label": `${t("mediaPreview")} \xB7 ${name}`,
          onError: () => setFailed(true)
        })
      ) : mediaKind === "audio" ? h(
        "div",
        { className: "dsh-comfyui-media-stage dsh-comfyui-media-audio", tabIndex: -1 },
        h(
          "div",
          { className: "dsh-comfyui-audio-stage" },
          h("span", { className: "dsh-comfyui-audio-icon", "aria-hidden": true }, icon("start", 30)),
          h("strong", { title: name }, name),
          h("span", { className: "dsh-comfyui-sheet-hint" }, t("mediaAudioStage")),
          h("audio", {
            key: src,
            ref: mediaSetter.current,
            src,
            controls: true,
            preload: "metadata",
            "aria-label": `${t("mediaPreview")} \xB7 ${name}`,
            onError: () => setFailed(true)
          })
        )
      ) : h(
        "div",
        { className: "dsh-comfyui-media-stage", "data-actual": actual, tabIndex: actual ? 0 : -1 },
        h("img", {
          src,
          alt: name,
          onError: () => setFailed(true),
          onLoad: (event) => setSize(`${event.currentTarget.naturalWidth} \xD7 ${event.currentTarget.naturalHeight}`)
        })
      );
      return h(
        "dialog",
        {
          ref,
          className: "dsh-comfyui-media-dialog",
          "aria-label": `${t("mediaPreview")} \xB7 ${name}`,
          onCancel: (event) => {
            event.preventDefault();
            close();
          },
          onKeyDown: (event) => {
            if (event.key === "Escape") event.stopPropagation();
          },
          onClick: (event) => {
            if (event.target === event.currentTarget) close();
          }
        },
        h(
          "header",
          null,
          h("strong", { title: name }, name),
          isImage && size && h("span", null, size),
          kindLabel && h("span", { className: "dsh-comfyui-media-kind", "data-kind": mediaKind }, kindLabel),
          isImage && size && libraryButton(t(actual ? "mediaFit" : "mediaActual"), () => setActual(!actual)),
          h("button", { type: "button", className: "dsh-comfyui-button", "data-media-close": "", "aria-label": t("mediaClose"), title: t("mediaClose"), onClick: close }, icon("clear"))
        ),
        failed ? h(
          "div",
          { className: "dsh-comfyui-media-failure", role: "alert" },
          h("p", null, t(isImage ? "mediaFailed" : "mediaPlaybackFailed")),
          h("a", { href: src, target: "_blank", rel: "noreferrer", download: name, className: "dsh-comfyui-button" }, t("mediaOpen"))
        ) : stage,
        run ? h(
          "footer",
          null,
          onReview && !failed ? libraryButton(t("runReview"), onReview) : null,
          h("span", null, `${t("mediaSource")} \xB7 ${run.promptId}`),
          run.startedAt != null && h("span", null, new Date(run.startedAt).toLocaleString()),
          Object.entries(run.seeds ?? {}).map(([id, seed]) => seed?.field && !seed.overridden && h("code", { key: id }, `${id}.${seed.field} = ${seed.value}`)),
          run.overrides?.map((item) => h("code", { key: `${item.nodeId}.${item.field}` }, `${item.nodeId}.${item.field} = ${JSON.stringify(item.to)}`))
        ) : null
      );
    }
    function mediaTile({ name, url, t, onPreview, kind, output = false }) {
      const mediaKind = resolveMediaKind(kind, name);
      const image = mediaKind === "image";
      const extension = name.includes(".") ? name.split(".").pop().toUpperCase() : "";
      const label = `${t("mediaPreview")} \xB7 ${name}`;
      const kindText = `${t(mediaKind === "video" ? "mediaVideo" : "mediaAudio")}${extension ? ` \xB7 ${extension}` : ""}`;
      const thumbnail = image ? h("img", {
        src: `${url}&preview=webp`,
        alt: "",
        loading: "lazy",
        decoding: "async",
        // Dimensions describe the decoded preview. Read the original only when opened.
        onLoad: (event) => {
          const img = event.currentTarget;
          const tile = img.closest(".dsh-comfyui-media-tile");
          if (tile) tile.dataset.size = `${img.naturalWidth} \xD7 ${img.naturalHeight}`;
        },
        onError: (event) => {
          event.currentTarget.hidden = true;
        }
      }) : mediaKind === "video" ? h(
        "span",
        { className: "dsh-comfyui-media-thumb" },
        h("span", { className: "dsh-comfyui-media-thumb-icon", "aria-hidden": true }, icon("start", 24)),
        h("video", {
          className: "dsh-comfyui-media-video",
          src: url,
          muted: true,
          playsInline: true,
          preload: "metadata",
          tabIndex: -1,
          "aria-hidden": "true",
          onError: (event) => {
            event.currentTarget.hidden = true;
          }
        }),
        h("span", { className: "dsh-comfyui-media-badge", "aria-hidden": true }, icon("start", 12), kindText)
      ) : null;
      const fallback = mediaKind === "video" ? null : h(
        "span",
        { className: "dsh-comfyui-media-fallback" },
        icon(image ? "inputs" : "library", 24),
        image ? t("mediaFailed") : kindText
      );
      const preview = { type: "button", onClick: () => onPreview?.({ src: url, name, kind: mediaKind }), "aria-label": label, title: label, "aria-haspopup": "dialog" };
      return h(
        "div",
        { key: url, className: "dsh-comfyui-media-tile" },
        output ? h(
          "a",
          {
            className: "dsh-comfyui-media-link",
            href: url,
            download: name,
            "aria-label": t("runDownload").replace("{{filename}}", () => name)
          },
          thumbnail,
          fallback,
          h(
            "span",
            { className: "dsh-comfyui-run-file" },
            h("span", { title: name }, name),
            h("span", null, t("download"))
          )
        ) : h("button", { ...preview, className: "dsh-comfyui-media-link" }, thumbnail, fallback, h("strong", { title: name }, name)),
        output && onPreview ? h("button", { ...preview, className: "dsh-comfyui-media-zoom" }, icon("search")) : null
      );
    }
    function MediaDeleteButton({ t, busy, name, scope, onDelete }) {
      if (!deletableMediaName(name, scope)) return null;
      return h("button", {
        type: "button",
        className: "dsh-comfyui-button dsh-comfyui-icon-button dsh-comfyui-media-delete",
        title: t("deleteFile"),
        "aria-label": `${t("deleteFile")}: ${name}`,
        "data-delete-file": scope,
        disabled: busy,
        onClick: () => {
          if (!busy && window.confirm(deleteConfirmMessage(t, name))) void onDelete(name);
        }
      }, icon("trash", 15));
    }
    function pageHeading(title, subtitle = "", actions2 = null) {
      return h(
        "header",
        { className: "dsh-comfyui-page-head" },
        h("div", null, h("h2", null, title), subtitle ? h("p", null, subtitle) : null),
        actions2
      );
    }
    return { useLibraryTask, SearchField, libraryButton, libraryStateBanner, libraryStartButton, FilePicker, MediaPreview, mediaTile, MediaDeleteButton, pageHeading };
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
    const kind = event?.kind;
    const eventPromptId2 = typeof event?.promptId === "string" && event.promptId.length > 0 ? event.promptId : null;
    const basePromptId = typeof base.promptId === "string" && base.promptId.length > 0 ? base.promptId : null;
    const settled = base.status === "success" || base.status === "error" || base.status === "interrupted";
    const samePrompt = eventPromptId2 === null || basePromptId === null || eventPromptId2 === basePromptId;
    if (basePromptId !== null && eventPromptId2 !== null && !samePrompt && kind !== "execution_start") return run;
    if (settled && samePrompt) return run;
    if (eventPromptId2 === null) {
      if (base.status !== "running") return run;
      if (kind === "execution_start") return run;
    }
    switch (kind) {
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
          node: event.node ?? (event.promptId && event.promptId !== base.promptId ? null : base.node),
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
  function cancelRequested(body) {
    if (body === null || typeof body !== "object" || body.ok !== true) return false;
    return body.cancelled === true || body.action === "interrupt_requested" || body.action === "settled" || body.pending === true;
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
        const result = postEvent(mapped);
        if (result !== null && typeof result === "object" && typeof result.then === "function") {
          void result.then(
            (owned) => {
              if (owned !== false) applyEvent(mapped);
            },
            () => {
            }
          );
        } else {
          applyEvent(mapped);
        }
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

  // client/panel/header.js
  function createPanelHeader({ React, icon, PanelIcon, DOCK_ID }) {
    const h = React.createElement;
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
          stopped && !stage.failed && stage.origin ? h("code", { className: "dsh-comfyui-empty-note" }, stage.origin) : null,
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
    function TopBar({ stats, syncLabel, syncAt, syncAlert, settingsDirty, runText, previewUrl, previewTitle, filesTitle, run, plan, page, canvasButton, assistantOpen, approvalPending, reviewPending, onPage, onCancel, onToggleAssistant, t }) {
      const hint = approvalPending ? t("approvalOpen") : reviewPending && !assistantOpen ? t("reviewOpen") : "";
      const assistantLabel = hint ? `${t("assistant")} \xB7 ${hint}` : t("assistant");
      const counts = graphCounts(t, stats);
      const name = typeof stats.name === "string" ? stats.name : "";
      const statTitle = `${counts} \xB7 rev ${stats.revision}`;
      const failed = run?.status === "error" && run.promptId && page !== "latest-run";
      const failureLabel = run?.node == null ? runText : `${runText} \xB7 ${t("runNode").replace("{{node}}", () => String(run.node))}`;
      const canCancel = run !== null && run !== void 0 && run.status === "running" && typeof run.promptId === "string" && run.promptId.length > 0;
      return h(
        "header",
        { className: "dsh-comfyui-bar" },
        h(
          "details",
          {
            className: "dsh-comfyui-bar-title",
            onBlur: (event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
            },
            onKeyDown: (event) => {
              if (event.key !== "Escape" || !event.currentTarget.open) return;
              event.preventDefault();
              event.stopPropagation();
              event.currentTarget.open = false;
              event.currentTarget.querySelector("summary").focus();
            }
          },
          h(
            "summary",
            { title: [name, t("graphDetails"), statTitle, syncLabel].filter(Boolean).join(" \xB7 ") },
            h("span", { className: "dsh-comfyui-bar-mark" }, h(PanelIcon, { size: 18 })),
            h("span", { className: "dsh-comfyui-current" }, name || t("title")),
            icon("down", 13),
            syncAlert && h("span", { className: "dsh-comfyui-sync-alert", role: "status" }, syncAlert)
          ),
          h(
            "div",
            { className: "dsh-comfyui-graph-info" },
            h("strong", null, name || t("graphDetails")),
            syncAt > 0 && h("p", { style: { margin: 0 } }, counts, ` \xB7 rev ${stats.revision}`),
            h("span", null, syncLabel || plan.label)
          )
        ),
        h(
          "nav",
          { className: "dsh-comfyui-nav", "aria-label": t("title"), onKeyDown: (event) => {
            const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
            const i = buttons.indexOf(event.target);
            const target = {
              ArrowLeft: (i + buttons.length - 1) % buttons.length,
              ArrowRight: (i + 1) % buttons.length,
              Home: 0,
              End: buttons.length - 1
            }[event.key];
            if (target === void 0 || event.altKey || event.ctrlKey || event.metaKey) return;
            event.preventDefault();
            buttons[target].focus();
          } },
          ...Object.entries(pages).map(([id, key]) => h(
            "button",
            {
              key: id,
              type: "button",
              "data-tool": id,
              ref: id === "canvas" ? canvasButton : void 0,
              "aria-current": page === id ? "page" : void 0,
              title: id === "civitai" ? t("findOnline") : id === "canvas" ? `${t(key)} \xB7 Esc` : t(key),
              onClick: () => onPage(id)
            },
            icon(
              /** @type {keyof typeof pages} */
              id,
              16
            ),
            h("span", null, t(key)),
            id === "server" && settingsDirty && h("span", { className: "dsh-comfyui-dirty", title: t("serverDirty"), "aria-label": t("serverDirty") })
          ))
        ),
        h(
          "div",
          { className: "dsh-comfyui-bar-controls" },
          h(
            "div",
            { className: "dsh-comfyui-status", title: plan.chipTitle },
            h(
              "button",
              {
                type: "button",
                className: "dsh-comfyui-state-chip",
                "data-tone": plan.tone,
                title: `${plan.chipTitle} \xB7 ${t("settings")}`,
                onClick: () => onPage("server")
              },
              h("span", { className: "dsh-comfyui-dot", "data-status": plan.tone, "aria-hidden": "true" }),
              h("span", { className: "dsh-comfyui-state" }, plan.label)
            ),
            failed ? h("button", {
              className: "dsh-comfyui-run",
              type: "button",
              "data-tone": "error",
              title: `${failureLabel} \xB7 ${t("outputs")}`,
              "aria-label": `${failureLabel} \xB7 ${t("outputs")}`,
              onClick: () => onPage("latest-run", run.promptId)
            }, failureLabel) : runText === "" ? null : h("span", {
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
          "data-approval": approvalPending && !assistantOpen ? "pending" : void 0,
          "data-review": reviewPending && !assistantOpen && !approvalPending ? "pending" : void 0,
          "aria-label": assistantLabel,
          title: assistantLabel,
          onClick: onToggleAssistant
        }, icon("assistant", 18)),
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
    return { TopBar, StageOverlay };
  }

  // client/bridge/event-relay.js
  var EVENT_RELAY_THROTTLE_MS = 200;
  var REPLACEABLE_RELAY_KINDS = /* @__PURE__ */ new Set(["progress", "status", "executing"]);
  function canReplace(previous, next) {
    return previous.kind === next.kind && previous.promptId === next.promptId && REPLACEABLE_RELAY_KINDS.has(next.kind);
  }
  function eventPromptId(event) {
    return typeof event?.promptId === "string" && event.promptId.length > 0 ? event.promptId : null;
  }
  async function readEventReceipt(response) {
    if (response === null || typeof response !== "object" || response.ok !== true) return false;
    let body = null;
    try {
      body = await response.json();
    } catch {
      return false;
    }
    if (body === null || typeof body !== "object") return false;
    return body.ok === true && body.owned === true;
  }
  function createEventRelay(options = {}) {
    const now = options.now ?? Date.now;
    const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    const clearTimer = options.clearTimer ?? ((timer2) => clearTimeout(timer2));
    const throttleMs = options.throttleMs ?? EVENT_RELAY_THROTTLE_MS;
    let timer = null;
    let sentAt = 0;
    let pending = null;
    let confirmed = null;
    const inflight = /* @__PURE__ */ new Set();
    async function dispatch(job) {
      inflight.add(job);
      try {
        job.owned = await readEventReceipt(await job.send(job.sessionId, job.event));
      } catch {
        job.owned = false;
      }
      if (!inflight.has(job)) return;
      for (const ready of inflight) {
        if (ready.owned === void 0) break;
        inflight.delete(ready);
        const id = eventPromptId(ready.event);
        if (ready.owned && id !== null) confirmed = id;
        ready.resolve(ready.owned);
      }
    }
    function post({ sessionId, event, send }) {
      if (!sessionId || typeof send !== "function") return Promise.resolve(false);
      return new Promise((resolve) => {
        if (pending) {
          if (canReplace(pending.event, event)) pending.resolve(false);
          else void dispatch(pending);
        }
        pending = { sessionId, event, send, resolve };
        if (timer !== null) return;
        timer = setTimer(() => {
          timer = null;
          const job = pending;
          pending = null;
          sentAt = now();
          if (job) void dispatch(job);
        }, Math.max(0, throttleMs - (now() - sentAt)));
      });
    }
    function reset() {
      if (timer !== null) clearTimer(timer);
      timer = null;
      pending?.resolve(false);
      pending = null;
      sentAt = 0;
      confirmed = null;
      for (const job of inflight) job.resolve(false);
      inflight.clear();
    }
    return { post, reset, hasConfirmedPrompt: (id) => confirmed !== null && confirmed === id };
  }

  // client/connection.js
  var serverId = "";
  var panelUrl = "/comfyui/";
  async function panelFetch(url, options = {}) {
    const response = await fetch(url, serverId ? {
      ...options,
      headers: { ...options.headers, "x-comfyui-server": serverId }
    } : options);
    const id = response.headers?.get?.("x-comfyui-server");
    if (response.headers?.get?.("x-comfyui-stale") || serverId && id && id !== serverId) {
      window.location.reload();
      throw new Error("ComfyUI server changed");
    }
    if (id && !serverId) {
      serverId = id;
      panelUrl = `${response.headers.get("x-comfyui-prefix")}/`;
    }
    return response;
  }
  function createAddressForm({ h, useState, libraryButton }) {
    return function AddressForm({ connection, blocked, t }) {
      const [address, setAddress] = useState(connection.address);
      const [trusted, setTrusted] = useState(false);
      const [pending, setPending] = useState("");
      const [result, setResult] = useState(null);
      const value = address.trim();
      const remote = URL.canParse(value) && !["localhost", "127.0.0.1", "[::1]"].includes(new URL(value).hostname);
      const disabled = !!pending || !value || remote && !trusted;
      function change(next) {
        setAddress(next);
        setResult(null);
        setTrusted(false);
      }
      async function submit(action) {
        if (action === "connect" && !window.confirm(t("addressConfirm"))) return;
        setPending(action);
        setResult(null);
        try {
          const response = await panelFetch("/api/comfyui/service", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action, address: value, expectedId: connection.id, trusted }),
            signal: AbortSignal.timeout(action === "connect" ? 3e4 : 8e3)
          });
          const data = await response.json();
          if (data.ok && action === "connect" && data.id !== connection.id) return window.location.reload();
          setResult(data);
        } catch {
          setResult({ error: action === "connect" ? "unknown" : "unreachable" });
        } finally {
          setPending("");
        }
      }
      const errorKey = {
        invalid_address: "addressInvalid",
        invalid_response: "addressInvalidResponse",
        unreachable: "addressOffline",
        stale: "addressStale",
        busy: "addressStale",
        read_only: "addressLocked",
        trust_required: "addressTrust",
        unknown: "addressUnknown"
      }[result?.error] ?? "addressFailed";
      return h(
        "div",
        { className: "dsh-comfyui-server-card" },
        h(
          "label",
          { className: "dsh-comfyui-field" },
          h("strong", null, t("addressTitle")),
          h("input", {
            className: "dsh-comfyui-input",
            type: "url",
            name: "upstream",
            value: address,
            autoComplete: "off",
            spellCheck: false,
            disabled: !!pending,
            onChange: (event) => change(event.target.value)
          })
        ),
        remote && h(
          "label",
          { className: "dsh-comfyui-check" },
          h("input", { type: "checkbox", checked: trusted, disabled: !!pending, onChange: (event) => setTrusted(event.target.checked) }),
          t("addressTrust")
        ),
        !connection.editable && h("div", { className: "dsh-comfyui-sheet-hint" }, t("addressLocked")),
        h(
          "div",
          { className: "dsh-comfyui-library-row" },
          libraryButton(t("addressTest"), () => submit("probe"), disabled, false, pending === "probe"),
          libraryButton(t("addressDefault"), () => change("http://127.0.0.1:8188"), !!pending, false, false),
          libraryButton(t("addressSave"), () => submit("connect"), disabled || blocked || !connection.editable || value === connection.address, true, pending === "connect")
        ),
        result && (result.ok ? h(
          "div",
          { role: "status", className: "dsh-comfyui-sheet-hint" },
          `ComfyUI ${result.backend} \xB7 ${t("addressFrontend")} ${result.frontend ?? "\u2014"} \xB7 ${result.device ?? "\u2014"} \xB7 ${result.latencyMs} ms`
        ) : h("div", { role: "alert", className: "dsh-comfyui-sheet-message" }, t(errorKey)))
      );
    };
  }

  // client/assistant/questions.js
  var QUESTION_RECOMMENDED = /\s*(?:\((?:recommended|推荐)\)|（(?:recommended|推荐)）)\s*$/iu;
  function questionRecord(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }
  function parseClientQuestions(raw) {
    let parsed2 = raw;
    if (typeof raw === "string") {
      try {
        parsed2 = JSON.parse(raw);
      } catch {
        return null;
      }
    }
    const list = Array.isArray(parsed2) ? parsed2 : questionRecord(parsed2) && Array.isArray(parsed2.questions) ? parsed2.questions : null;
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
    const byId2 = /* @__PURE__ */ new Map();
    if (Array.isArray(answers)) {
      for (const item of answers) {
        if (questionRecord(item) && typeof item.id === "string") {
          byId2.set(
            item.id,
            /** @type {import('./server/desk.js').DeskAnswer} */
            item
          );
        }
      }
    }
    return questions.map((question) => {
      const recorded = byId2.get(question.id);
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
  function questionAnswersMatching(questions, parsed2) {
    if (!questionRecord(parsed2) || !Array.isArray(parsed2.answers) || parsed2.answers.length !== questions.length) return null;
    const ids = new Set(questions.map((question) => question.id));
    const used = /* @__PURE__ */ new Set();
    const answers = [];
    for (const item of parsed2.answers) {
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
  function readQuestionInteraction(sessionId, ctx) {
    let ui = null;
    try {
      ui = ctx === null || ctx === void 0 ? null : ctx.get("uiSession");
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
  function approvalInteraction(interaction, sessionId) {
    if (!questionRecord(interaction) || sessionId === null || interaction.sessionId !== sessionId) return null;
    if (interaction.kind !== "approval") return null;
    if (typeof interaction.answer !== "function") return null;
    if (interaction.answerable === false) return null;
    if (typeof interaction.toolName !== "string" || interaction.toolName === "") return null;
    return interaction;
  }
  function approvalRowFor(rows, approval) {
    if (!Array.isArray(rows) || approval == null) return null;
    if (typeof approval.callId !== "string" || approval.callId === "") return null;
    return rows.find((row) => row?.role === "tool" && typeof row.callId === "string" && row.callId !== "" && row.callId === approval.callId) ?? null;
  }
  function shouldOfferStopAssistant(cancelled, assistantRunning) {
    return cancelled === true && assistantRunning === true;
  }
  function confirmedInterrupt(before, after) {
    return before?.status === "running" && before.cancel === "busy" && !!before.promptId && after?.status === "interrupted" && before.promptId === after.promptId;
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
  function questionCardFor(sessionId, callId, ctx) {
    const read = () => {
      const card = readQuestionInteraction(sessionId, ctx);
      if (card === null) return null;
      if (typeof callId === "string" && typeof card.callId === "string" && card.callId !== "" && card.callId !== callId) return null;
      return card;
    };
    const direct = read();
    if (direct !== null || typeof callId !== "string" || ctx === null || ctx === void 0) return direct;
    let panels = null;
    try {
      panels = ctx.get("userQuestionPanels");
    } catch {
      panels = null;
    }
    if (typeof panels?.reveal === "function") panels.reveal(sessionId, callId);
    return read();
  }

  // client/panel/run-bar.js
  var CANCEL_URL = "/api/comfyui/cancel";
  var CANCEL_FALLBACK_MS = 1e4;
  var EVENT_URL = "/api/comfyui/events";
  function createRunBar(React) {
    const { useCallback, useEffect, useLayoutEffect, useRef, useState } = React;
    return function useRunBar({ sessionId, sessionRef, iframeRef, frameKey, onRunCancelled, t }) {
      const [run, setRun] = useState(null);
      const runRef = useRef(null);
      runRef.current = run;
      const cancelTimerRef = useRef(null);
      const [runClock, setRunClock] = useState(0);
      const [previewUrl, setPreviewUrl] = useState("");
      const [relay] = useState(() => createEventRelay());
      const postEvent = useCallback((event) => {
        if (sessionId === void 0 || sessionId === null) return Promise.resolve(false);
        if (sessionRef.current !== sessionId) return Promise.resolve(false);
        return relay.post({
          sessionId,
          event,
          send: (activeSessionId, payload) => panelFetch(EVENT_URL, {
            signal: AbortSignal.timeout(12e3),
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ sessionId: activeSessionId, event: payload })
          })
        });
      }, [sessionId, relay]);
      const applyEvent = useCallback((event) => {
        if (event?.kind === "preview") {
          const previewPromptId = typeof event.preview?.promptId === "string" && event.preview.promptId.length > 0 ? event.preview.promptId : null;
          setRun((current) => {
            if (current === null || current === void 0 || current.status !== "running") return current;
            if (previewPromptId !== null && previewPromptId !== current.promptId) return current;
            return applyRunEvent(current, event, Date.now());
          });
          return;
        }
        const promptId = typeof event?.promptId === "string" && event.promptId.length > 0 ? event.promptId : null;
        if (promptId !== null && !relay.hasConfirmedPrompt(promptId)) return;
        setRun((current) => applyRunEvent(current, event, Date.now()));
      }, [relay]);
      const clearCancelTimer = useCallback(() => {
        if (cancelTimerRef.current === null) return;
        clearTimeout(cancelTimerRef.current);
        cancelTimerRef.current = null;
      }, []);
      useLayoutEffect(() => {
        clearCancelTimer();
        setRun(null);
        return relay.reset;
      }, [sessionId, frameKey, clearCancelTimer, relay]);
      const cancelRun = useCallback(async () => {
        const current = runRef.current;
        if (current === null || current === void 0 || current.status !== "running") return;
        if (current.cancel === "busy") return;
        const promptId = typeof current.promptId === "string" ? current.promptId : "";
        if (promptId === "") return;
        clearCancelTimer();
        setRun((value) => value !== null && value.promptId === promptId && value.status === "running" ? applyRunEvent(value, { kind: "cancel", state: "busy" }) : value);
        try {
          const response = await panelFetch(CANCEL_URL, {
            method: "POST",
            headers: { "content-type": "application/json" },
            credentials: "same-origin",
            body: JSON.stringify({ sessionId, promptId })
          });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          let body = null;
          try {
            body = await response.json();
          } catch {
            body = null;
          }
          if (!cancelRequested(body)) throw new Error("cancel was not accepted");
          if (sessionRef.current !== sessionId) return;
          if (runRef.current?.promptId !== promptId || runRef.current.status !== "running") return;
          cancelTimerRef.current = setTimeout(() => {
            cancelTimerRef.current = null;
            setRun((value) => value !== null && value.promptId === promptId && value.status === "running" && value.cancel === "busy" ? applyRunEvent(value, { kind: "cancel", state: "none" }) : value);
          }, CANCEL_FALLBACK_MS);
        } catch {
          if (sessionRef.current !== sessionId) return;
          clearCancelTimer();
          setRun((value) => value !== null && value.promptId === promptId && value.status === "running" ? applyRunEvent(value, { kind: "cancel", state: "failed" }) : value);
        }
      }, [clearCancelTimer, sessionId]);
      const cancelScope = run === null ? "" : `${run.promptId ?? ""}:${run.status ?? ""}`;
      useEffect(() => clearCancelTimer, [cancelScope, clearCancelTimer]);
      const previousRun = useRef(null);
      useEffect(() => {
        const before = previousRun.current;
        previousRun.current = { sessionId, run };
        if (before?.sessionId === sessionId && confirmedInterrupt(before.run, run)) onRunCancelled?.();
      }, [run, sessionId, onRunCancelled]);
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
      }, [applyEvent, postEvent, sessionId, frameKey]);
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
      const runText = runLabel(run, t, runningStartedAt === null ? Date.now() : Math.max(Date.now(), runClock));
      const filesTitle = run !== null && Array.isArray(run.files) && run.files.length > 0 ? run.files.join(" \xB7 ") : "";
      const previewNode = run?.preview?.nodeId;
      const previewTitle = previewNode === null || previewNode === void 0 ? filesTitle : [t("runNode").replace("{{node}}", String(previewNode)), filesTitle].filter((part) => part !== "").join(" \xB7 ");
      return { run, runText, previewUrl, previewTitle, filesTitle, cancelRun };
    };
  }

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
  var NODE_MODES = { always: 0, mute: 2, bypass: 4 };
  var GROUP_COLOR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
  function parsePos(value) {
    if (!Array.isArray(value) || value.length < 2) return null;
    const x = Number(value[0]);
    const y = Number(value[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return [x, y];
  }
  function parseSize(value) {
    if (!Array.isArray(value) || value.length < 2) return null;
    const w = Number(value[0]);
    const h = Number(value[1]);
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null;
    return [w, h];
  }
  function applyNodeSize(node, size) {
    let [w, h] = size;
    if (typeof node.computeSize === "function") {
      const min = node.computeSize();
      if (Array.isArray(min) && min.length >= 2) {
        const minW = Number(min[0]);
        const minH = Number(min[1]);
        if (Number.isFinite(minW)) w = Math.max(w, minW);
        if (Number.isFinite(minH)) h = Math.max(h, minH);
      }
    }
    const next = [w, h];
    if (typeof node.setSize === "function") node.setSize(next);
    else node.size = next;
    return Array.isArray(node.size) ? [Number(node.size[0]), Number(node.size[1])] : next;
  }
  function graphGroups(graph) {
    if (Array.isArray(graph?.groups)) return graph.groups;
    if (Array.isArray(graph?._groups)) return graph._groups;
    return [];
  }
  function findGroup(graph, groupId2) {
    if (groupId2 === null || groupId2 === void 0) return void 0;
    const groups = graphGroups(graph);
    const numeric = Number(groupId2);
    return groups.find(
      (group) => group != null && (group.id === groupId2 || Number.isFinite(numeric) && Number(group.id) === numeric)
    );
  }
  function groupBounding(group) {
    const raw = group?.bounding ?? group?._bounding;
    if (raw != null && typeof raw.length === "number" && raw.length >= 4) {
      return [Number(raw[0]), Number(raw[1]), Number(raw[2]), Number(raw[3])];
    }
    const pos = Array.isArray(group?.pos) ? group.pos : [0, 0];
    const size = Array.isArray(group?.size) ? group.size : [0, 0];
    return [Number(pos[0]) || 0, Number(pos[1]) || 0, Number(size[0]) || 0, Number(size[1]) || 0];
  }
  function resolveGroupNodes(graph, ids) {
    if (!Array.isArray(ids) || ids.length === 0) {
      throw new Error('Group "nodes" must be a non-empty array of node ids');
    }
    const resolved = [];
    for (const id of ids) {
      const node = findNode(graph, id);
      if (node === void 0 || node === null) {
        throw new Error(`Group node ${id} not found`);
      }
      resolved.push(node);
    }
    return resolved;
  }
  function fitGroupToNodes(group, nodeObjs, padding = 20) {
    const pad = Number.isFinite(Number(padding)) && Number(padding) >= 0 ? Number(padding) : 20;
    if (typeof group.resizeTo === "function") {
      group.resizeTo(nodeObjs, pad);
      return;
    }
    const titleHeight = 30;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const node of nodeObjs) {
      const x = Number(node.pos?.[0] ?? 0);
      const y = Number(node.pos?.[1] ?? 0);
      const w = Number(node.size?.[0] ?? 200);
      const h = Number(node.size?.[1] ?? 100);
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x + w > maxX) maxX = x + w;
      if (y + h > maxY) maxY = y + h;
    }
    group.pos = [minX - pad, minY - pad - titleHeight];
    group.size = [maxX - minX + pad * 2, maxY - minY + pad * 2 + titleHeight];
  }
  function parseGroupColor(value) {
    if (typeof value !== "string" || !GROUP_COLOR.test(value.trim())) {
      throw new Error(`Invalid group color "${value}"; expected hex color like #3f789e`);
    }
    return value.trim();
  }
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
      case "set_title":
        return `#${result?.id ?? operation.id} "${result?.title ?? operation.title ?? ""}"`;
      case "set_mode":
        return `#${result?.id ?? operation.id} ${result?.mode ?? operation.mode ?? "?"}`;
      case "connect":
        return `#${operation.from?.id}:${operation.from?.output}\u2192#${operation.to?.id}.${operation.to?.input}`;
      case "disconnect":
        return `#${operation.to?.id}.${operation.to?.input} \xD7`;
      case "move_node": {
        const parts = [];
        if (Array.isArray(result?.pos)) parts.push(`@${result.pos[0]},${result.pos[1]}`);
        if (Array.isArray(result?.size)) parts.push(`${result.size[0]}\xD7${result.size[1]}`);
        if (parts.length === 0) parts.push("@undefined,undefined");
        return `#${operation.id} ${parts.join(" ")}`;
      }
      case "add_group":
        return `+group "${result?.title ?? operation.title ?? ""}" #${result?.group ?? "?"}`;
      case "update_group":
        return `~group #${result?.group ?? operation.group ?? "?"}`;
      case "remove_group":
        return `-group #${result?.group ?? operation.group ?? "?"}`;
      default:
        return String(operation?.op ?? "?");
    }
  }
  function projectGraph(app, fullText = false) {
    const graph = app.rootGraph ?? app.graph;
    const nodes = Array.isArray(graph?._nodes) ? graph._nodes : [];
    const links = typeof graph?.links?.get === "function" ? graph.links : new Map(Object.entries(graph?.links ?? {}));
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
        widgets[name] = fullText && typeof widget.value === "string" ? widget.value : projectValue(widget.value);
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
      let requestedSize = null;
      if (operation.size !== void 0) {
        requestedSize = parseSize(operation.size);
        if (requestedSize === null) {
          throw new Error(`Node ${node2.id} (${operation.type}) needs "size": [width, height] with positive numbers`);
        }
      }
      if (typeof operation.title === "string" && operation.title.trim().length > 0) {
        node2.title = operation.title.trim();
      }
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
      if (requestedSize !== null) applyNodeSize(node2, requestedSize);
      graph.setDirtyCanvas?.(true, true);
      return { op, id: node2.id, type: node2.type, title: node2.title };
    }
    if ((op === "add_group" || op === "update_group") && operation.fontSize !== void 0) {
      throw new Error("ComfyUI does not support per-group fontSize");
    }
    if (op === "add_group") {
      if (typeof LiteGraph?.LGraphGroup !== "function") {
        throw new Error("This ComfyUI frontend does not support LiteGraph.LGraphGroup");
      }
      const title = typeof operation.title === "string" && operation.title.trim().length > 0 ? operation.title.trim() : "Group";
      let nodeObjs = null;
      let parsedPos = null;
      let parsedSize = null;
      if (operation.nodes !== void 0) {
        nodeObjs = resolveGroupNodes(graph, operation.nodes);
      } else {
        parsedPos = parsePos(operation.pos);
        parsedSize = parseSize(operation.size);
        if (parsedPos === null || parsedSize === null) {
          throw new Error('add_group needs "nodes" or both "pos": [x, y] and "size": [width, height]');
        }
      }
      const color = operation.color !== void 0 ? parseGroupColor(operation.color) : null;
      const group = new LiteGraph.LGraphGroup(title);
      if (nodeObjs !== null) {
        fitGroupToNodes(group, nodeObjs, operation.padding ?? 20);
      } else {
        group.pos = parsedPos;
        group.size = parsedSize;
      }
      if (color !== null) group.color = color;
      graph.add(group);
      if (!graphGroups(graph).includes(group)) {
        throw new Error(`ComfyUI did not add group "${group.title}"`);
      }
      graph.setDirtyCanvas?.(true, true);
      return {
        op: "add_group",
        group: group.id,
        title: group.title,
        bounding: groupBounding(group),
        nodes: nodeObjs !== null ? nodeObjs.map((item) => item.id) : []
      };
    }
    if (op === "update_group") {
      const group = findGroup(graph, operation.group);
      if (group === void 0 || group === null) {
        throw new Error(`Group ${operation.group} not found`);
      }
      let nextTitle = null;
      if (operation.title !== void 0) {
        if (typeof operation.title !== "string" || operation.title.trim().length === 0) {
          throw new Error(`Group ${group.id} needs a non-empty "title" string`);
        }
        nextTitle = operation.title.trim();
      }
      const nodeObjs = operation.nodes !== void 0 ? resolveGroupNodes(graph, operation.nodes) : null;
      let parsedPos = null;
      if (operation.pos !== void 0) {
        parsedPos = parsePos(operation.pos);
        if (parsedPos === null) throw new Error(`Group ${group.id} needs "pos": [x, y]`);
      }
      let parsedSize = null;
      if (operation.size !== void 0) {
        parsedSize = parseSize(operation.size);
        if (parsedSize === null) throw new Error(`Group ${group.id} needs "size": [width, height] with positive numbers`);
      }
      const color = operation.color !== void 0 ? parseGroupColor(operation.color) : null;
      if (nextTitle !== null) group.title = nextTitle;
      if (nodeObjs !== null) fitGroupToNodes(group, nodeObjs, operation.padding ?? 20);
      if (parsedPos !== null) group.pos = parsedPos;
      if (parsedSize !== null) group.size = parsedSize;
      if (color !== null) group.color = color;
      graph.setDirtyCanvas?.(true, true);
      return {
        op: "update_group",
        group: group.id,
        title: group.title,
        bounding: groupBounding(group)
      };
    }
    if (op === "remove_group") {
      const group = findGroup(graph, operation.group);
      if (group === void 0 || group === null) {
        throw new Error(`Group ${operation.group} not found`);
      }
      graph.remove(group);
      if (graphGroups(graph).includes(group)) {
        throw new Error(`ComfyUI did not remove group ${operation.group}`);
      }
      graph.setDirtyCanvas?.(true, true);
      return { op: "remove_group", group: operation.group };
    }
    const linking = op === "connect" || op === "disconnect";
    const targetId = linking && !Number.isInteger(operation.id) ? operation.to?.id : operation.id;
    const node = findNode(graph, targetId);
    if (node === void 0 || node === null) {
      throw new Error(linking ? `Target node ${targetId ?? "(missing)"} not found; ${op} needs "id" or "to.id"` : `Node ${operation.id} not found`);
    }
    if (op === "set_title") {
      if (typeof operation.title !== "string" || operation.title.trim().length === 0) {
        throw new Error(`Node ${node.id} needs a non-empty "title" string`);
      }
      node.title = operation.title.trim();
      graph.setDirtyCanvas?.(true, true);
      return { op: "set_title", id: node.id, title: node.title };
    }
    if (op === "set_mode") {
      if (typeof operation.mode !== "string" || !Object.hasOwn(NODE_MODES, operation.mode)) {
        throw new Error(`Node ${node.id} has invalid mode "${operation.mode}"; expected "always", "mute", or "bypass"`);
      }
      node.mode = NODE_MODES[operation.mode];
      graph.setDirtyCanvas?.(true, true);
      return { op: "set_mode", id: node.id, mode: operation.mode };
    }
    if (op === "move_node") {
      const hasPos = operation.pos !== void 0;
      const hasSize = operation.size !== void 0;
      if (!hasPos && !hasSize) {
        throw new Error(`Node ${operation.id} needs "pos": [x, y] or "size": [width, height]`);
      }
      let parsedPos = null;
      if (hasPos) {
        parsedPos = parsePos(operation.pos);
        if (parsedPos === null) {
          throw new Error(`Node ${operation.id} needs "pos": [x, y]`);
        }
      }
      let parsedSize = null;
      if (hasSize) {
        parsedSize = parseSize(operation.size);
        if (parsedSize === null) {
          throw new Error(`Node ${operation.id} needs "pos": [x, y] or valid "size": [width, height]`);
        }
      }
      if (parsedPos !== null) node.pos = parsedPos;
      let appliedSize = null;
      if (parsedSize !== null) appliedSize = applyNodeSize(node, parsedSize);
      graph.setDirtyCanvas?.(true, true);
      const result = { op, id: node.id };
      if (parsedPos !== null) result.pos = node.pos;
      if (appliedSize !== null) result.size = appliedSize;
      return result;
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
  function fitCamera(view, bounds, ds) {
    const graphWidth = bounds.maxX - bounds.minX;
    const graphHeight = bounds.maxY - bounds.minY;
    const raw = Math.min(view.width / graphWidth, view.height / graphHeight) * 0.9;
    const scale = Math.max(ds?.min_scale ?? 0.1, Math.min(ds?.max_scale ?? 10, raw));
    const centerX = (bounds.minX + bounds.maxX) / 2;
    const centerY = (bounds.minY + bounds.maxY) / 2;
    return {
      scale,
      offset: [
        view.width / (2 * scale) - centerX,
        view.height / (2 * scale) - centerY
      ]
    };
  }
  var FIT_SCALE_TOLERANCE = 0.02;
  var FIT_CENTER_TOLERANCE = 0.02;
  function viewMatchesFit(app) {
    const view = visibleRect(app?.canvas);
    const bounds = nodeBounds(app?.rootGraph ?? app?.graph);
    const ds = app?.canvas?.ds;
    if (view === null || bounds === null || ds === null || ds === void 0) return false;
    if (!viewShowsAll(app)) return false;
    const scale = Number(ds.scale);
    if (!Number.isFinite(scale) || scale <= 0) return false;
    const target = fitCamera(view, bounds, ds);
    if (Math.abs(scale - target.scale) > target.scale * FIT_SCALE_TOLERANCE) return false;
    const centerX = (bounds.minX + bounds.maxX) / 2;
    const centerY = (bounds.minY + bounds.maxY) / 2;
    const screenX = (centerX + Number(ds.offset?.[0])) * scale;
    const screenY = (centerY + Number(ds.offset?.[1])) * scale;
    if (!Number.isFinite(screenX) || !Number.isFinite(screenY)) return false;
    return Math.abs(screenX - view.width / 2) <= view.width * FIT_CENTER_TOLERANCE && Math.abs(screenY - view.height / 2) <= view.height * FIT_CENTER_TOLERANCE;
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
    const camera = fitCamera(view, bounds, ds);
    ds.scale = camera.scale;
    ds.offset = camera.offset;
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
    if (!viewMatchesFit(app)) await frameGraphNow(app);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, settleMs));
      if (nodeBounds(graph()) === null) return false;
      if (viewMatchesFit(app)) return true;
      await frameGraphNow(app);
    }
    return viewMatchesFit(app);
  }
  var CAMERA_SCALE_TOLERANCE = 1e-3;
  var CAMERA_OFFSET_TOLERANCE_PX = 2;
  function cameraOf(app) {
    const ds = app?.canvas?.ds;
    const scale = Number(ds?.scale);
    const offsetX = Number(ds?.offset?.[0]);
    const offsetY = Number(ds?.offset?.[1]);
    if (!Number.isFinite(scale) || scale <= 0 || !Number.isFinite(offsetX) || !Number.isFinite(offsetY)) return null;
    return { scale, offsetX, offsetY };
  }
  function sameCamera(left, right) {
    if (left === null || right === null) return false;
    if (Math.abs(left.scale - right.scale) > right.scale * CAMERA_SCALE_TOLERANCE) return false;
    return Math.abs(left.offsetX - right.offsetX) * right.scale <= CAMERA_OFFSET_TOLERANCE_PX && Math.abs(left.offsetY - right.offsetY) * right.scale <= CAMERA_OFFSET_TOLERANCE_PX;
  }
  function keepFramed(app) {
    const element = app?.canvas?.canvas;
    const Observer = element?.ownerDocument?.defaultView?.ResizeObserver;
    if (element === null || element === void 0 || typeof Observer !== "function") return null;
    let expected = cameraOf(app);
    if (expected === null) return null;
    const observer = new Observer(() => {
      if (!sameCamera(cameraOf(app), expected)) return;
      if (fitCanvasByBounds(app)) expected = cameraOf(app);
    });
    observer.observe(element);
    return {
      dispose() {
        observer.disconnect();
      }
    };
  }
  var FLASH_MS = 1600;
  var ACTIVE_FLASHES = /* @__PURE__ */ new WeakMap();
  function flashNodes(app, ids) {
    const canvas = app?.canvas;
    if (canvas === null || canvas === void 0 || typeof canvas.setDirty !== "function") return;
    const targets = /* @__PURE__ */ new Set();
    for (const id of ids ?? []) {
      const value = Number(id);
      if (Number.isFinite(value)) targets.add(value);
    }
    if (targets.size === 0) return;
    let state = ACTIVE_FLASHES.get(canvas);
    if (state === void 0 || canvas.onDrawForeground !== state.draw) {
      const previous = canvas.onDrawForeground;
      const next = { ids: /* @__PURE__ */ new Set(), until: 0, previous, draw: null };
      next.draw = function drawEditHighlight(ctx, visibleArea) {
        if (typeof next.previous === "function") next.previous.call(this, ctx, visibleArea);
        if (Date.now() > next.until) {
          if (canvas.onDrawForeground === next.draw) canvas.onDrawForeground = next.previous;
          if (ACTIVE_FLASHES.get(canvas) === next) ACTIVE_FLASHES.delete(canvas);
          return;
        }
        const graph = this?.graph ?? app?.graph ?? app?.rootGraph;
        if (app?.rootGraph && graph !== app.rootGraph) return;
        const scale = Number(this?.ds?.scale ?? canvas.ds?.scale) > 0 ? Number(this?.ds?.scale ?? canvas.ds?.scale) : 1;
        ctx.save();
        ctx.strokeStyle = "rgba(96, 165, 250, .95)";
        ctx.lineWidth = 3 / scale;
        for (const node of Array.isArray(graph?._nodes) ? graph._nodes : []) {
          if (!next.ids.has(Number(node.id))) continue;
          const x = Number(node.pos?.[0]);
          const y = Number(node.pos?.[1]);
          const w = Number(node.size?.[0]);
          const h = Number(node.size?.[1]);
          if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) continue;
          const pad = 5 / scale;
          ctx.strokeRect(x - pad, y - pad, w + pad * 2, h + pad * 2);
        }
        ctx.restore();
        if (typeof this?.setDirty === "function") this.setDirty(true, false);
        else canvas.setDirty(true, false);
      };
      ACTIVE_FLASHES.set(canvas, next);
      state = next;
      canvas.onDrawForeground = next.draw;
    }
    for (const id of targets) state.ids.add(id);
    state.until = Date.now() + FLASH_MS;
    canvas.setDirty(true, true);
  }
  function locateReviewNode(app, id) {
    if (app === null || app === void 0 || app.isGraphReady === false) return false;
    const canvas = app.canvas;
    if (canvas === null || canvas === void 0) return false;
    const rootGraph = app.rootGraph ?? app.graph;
    if (rootGraph === null || rootGraph === void 0) return false;
    if (app.rootGraph && app.graph && app.graph !== app.rootGraph) return false;
    const shownGraph = canvas.graph ?? app.graph ?? rootGraph;
    if (shownGraph !== rootGraph) return false;
    if (typeof id !== "number" && typeof id !== "string") return false;
    if (typeof id === "string" && id.trim() === "") return false;
    const targetId = Number(id);
    if (!Number.isFinite(targetId)) return false;
    const nodes = Array.isArray(shownGraph._nodes) ? shownGraph._nodes : [];
    const node = nodes.find((candidate) => Number(candidate?.id) === targetId);
    if (node === void 0) return false;
    const bounds = nodeBounds({ _nodes: [node] });
    const view = visibleRect(canvas);
    if (!bounds || !view) return false;
    const ds = canvas.ds;
    const w = bounds.maxX - bounds.minX;
    const h = bounds.maxY - bounds.minY;
    const fit = Math.min(view.width / w, view.height / h) * 0.9;
    const scale = Math.max(ds.min_scale ?? 0.1, Math.min(ds.max_scale ?? 10, fit, 1));
    if (!Number.isFinite(scale) || scale <= 0) return false;
    const centerX = bounds.minX + w / 2;
    const centerY = bounds.minY + h / 2;
    ds.scale = scale;
    ds.offset = [
      view.width / (2 * scale) - centerX,
      view.height / (2 * scale) - centerY
    ];
    canvas.setDirty?.(true, true);
    flashNodes(app, /* @__PURE__ */ new Set([targetId]));
    return true;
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
  var DraftChangedError = class extends Error {
  };
  async function refreshWorkflowFiles(app) {
    await app?.extensionManager?.workflow?.syncWorkflows?.();
  }
  async function refreshNodeDefs(app, timeoutMs = 5e3) {
    const loader = typeof app?.reloadNodeDefs === "function" ? () => app.reloadNodeDefs() : typeof app?.refreshComboInNodes === "function" ? () => app.refreshComboInNodes() : null;
    if (loader === null) return;
    let timer = null;
    try {
      const task = Promise.resolve().then(loader);
      task.catch(() => {
      });
      const limit = typeof timeoutMs === "number" && Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 5e3;
      await Promise.race([
        task,
        new Promise((resolve) => {
          timer = setTimeout(resolve, limit);
        })
      ]);
    } catch {
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  }
  async function applyWorkflowGraph(app, workflow, target = null, signal, beforeLoad, isCurrent) {
    signal?.throwIfAborted();
    if (workflow === null || typeof workflow !== "object" || Array.isArray(workflow) || !Array.isArray(workflow.nodes)) {
      throw new Error("The saved workflow is not a ComfyUI UI workflow");
    }
    if (typeof app?.loadGraphData !== "function") {
      throw new Error("This ComfyUI frontend cannot load a workflow; reload the panel");
    }
    const manager = app?.extensionManager?.workflow;
    const previous = manager?.activeWorkflow;
    const wasBlank = isUntouchedBlank(app, previous);
    await refreshNodeDefs(app);
    signal?.throwIfAborted();
    if (wasBlank && manager.activeWorkflow === previous && !isUntouchedBlank(app, previous)) {
      captureEditorState(app);
      if (target === previous || !previous.activeState || emptyGraph(previous.activeState)) {
        throw new DraftChangedError("The draft changed while loading the workflow. Check the canvas before retrying.");
      }
    }
    beforeLoad?.();
    const loaded = await app.loadGraphData(
      workflow,
      true,
      false,
      target,
      typeof isCurrent === "function" ? { isCurrent } : void 0
    );
    if (loaded === false) {
      throw new Error("ComfyUI cancelled the workflow load before replacing the graph");
    }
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
  function emptyGraph(graph) {
    const nodes = graph?._nodes ?? graph?.nodes;
    const groups = graph?._groups ?? graph?.groups;
    return Array.isArray(nodes) && nodes.length === 0 && (groups == null || Array.isArray(groups) && groups.length === 0);
  }
  function isUntouchedBlank(app, tab) {
    if (!isDraftTab(tab)) return false;
    if (tab.initialState != null && !emptyGraph(tab.initialState)) return false;
    const state = tab.activeState;
    if (state != null && !emptyGraph(state)) return false;
    const manager = app?.extensionManager?.workflow;
    const active = manager?.activeWorkflow === tab || typeof manager?.isActive === "function" && manager.isActive(tab) === true;
    if (active) return emptyGraph(app?.rootGraphOrUndefined ?? app?.rootGraph ?? app?.graph);
    return state != null && (tab.graph == null || emptyGraph(tab.graph));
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
  async function closeReplacedDraft(app, previous, target, wasUntouchedBlank) {
    if (!wasUntouchedBlank || previous == null || previous === target || previous.path === target?.path) return;
    const manager = app?.extensionManager?.workflow;
    if (typeof manager?.closeWorkflow !== "function" || manager.activeWorkflow === previous) return;
    if (typeof manager.isActive === "function" ? manager.isActive(previous) !== false : manager.activeWorkflow == null) return;
    const matches = openTabEntries(app).filter((tab) => tab.path === previous.path);
    if (matches.length !== 1 || matches[0] !== previous || !isUntouchedBlank(app, previous)) return;
    try {
      await manager.closeWorkflow(previous, { warnIfUnsaved: false });
    } catch {
    }
  }
  async function loadWorkflow(app, workflow, { fit, sync, name = null }) {
    if (name && !fileWorkflow(app, name)) await refreshWorkflowFiles(app);
    const previous = app?.extensionManager?.workflow?.activeWorkflow ?? null;
    const wasUntouchedBlank = isUntouchedBlank(app, previous);
    const target = loadTarget(app, name);
    const value = await applyWorkflowGraph(app, workflow, target);
    await closeReplacedDraft(app, previous, target, wasUntouchedBlank);
    await fit(app).catch(() => {
    });
    if (!await sync()) {
      throw new Error("The workflow loaded, but the Host did not receive it; retry Sync");
    }
    return { applied: 1, nodes: value.nodes, links: value.links, operations: [{ op: "load_workflow" }] };
  }
  async function activateTab(app, workflow, signal) {
    signal?.throwIfAborted();
    if (workflow?.isLoaded !== true && typeof workflow?.load === "function") await workflow.load();
    signal?.throwIfAborted();
    const state = workflow?.activeState ?? (workflow?.isModified === true ? null : workflow?.initialState);
    if (state === null || state === void 0) throw new Error("That tab has no graph to load");
    return applyWorkflowGraph(app, JSON.parse(JSON.stringify(state)), workflow, signal);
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
    const closed = await manager.closeWorkflow(workflow, { warnIfUnsaved: false });
    if (closed === false) throw new Error("The tab was not closed");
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
  async function restoreEditSnapshot(app, snapshot2, beforeLoad, isCurrent) {
    const expected = JSON.stringify((() => {
      const copy = JSON.parse(JSON.stringify(snapshot2));
      if (copy.extra !== null && typeof copy.extra === "object" && !Array.isArray(copy.extra)) {
        delete copy.extra.ds;
        if (Object.keys(copy.extra).length === 0) delete copy.extra;
      }
      return copy;
    })());
    const guard = typeof isCurrent === "function" ? () => liveGraphSignature(app) === expected || isCurrent() : void 0;
    try {
      const active = app?.extensionManager?.workflow?.activeWorkflow ?? null;
      await applyWorkflowGraph(app, snapshot2, active, void 0, beforeLoad, guard);
      captureEditorState(app);
      return liveGraphSignature(app) === expected;
    } catch {
      return false;
    }
  }
  async function applyEdits(app, operations, { liteGraph, sync, onApplied, atomic = false }) {
    const graph = app.rootGraph ?? app.graph;
    if (graph === void 0 || graph === null || liteGraph == null) throw new Error("ComfyUI graph is not ready");
    let snapshot2 = null;
    if (atomic === true) {
      if (typeof graph.serialize !== "function") throw new AtomicSnapshotUnavailableError();
      try {
        snapshot2 = JSON.parse(JSON.stringify(graph.serialize()));
      } catch {
        snapshot2 = null;
      }
      if (snapshot2 === null) throw new AtomicSnapshotUnavailableError();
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
      if (snapshot2 !== null) {
        const restored = await restoreEditSnapshot(app, snapshot2);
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
      restoreSnapshot: (snapshot2) => restoreEditSnapshot(app, snapshot2),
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

  // client/bridge/commands.js
  var COMMAND_POLL_URL = "/api/comfyui/commands/poll";
  var COMMAND_RESULT_URL = "/api/comfyui/commands/result";
  var COMMAND_RECEIPT_RETRIES = 2;
  var COMMAND_RECEIPT_CACHE_MAX = 128;
  function createCommandPoller(React) {
    const { useCallback, useEffect, useRef } = React;
    return function useCommands({ sessionId, sessionRef, iframeRef, connectionId, readApp, pushNow, loopRef, review, setEditingWindow, setNotice, t }) {
      const syncNow = useCallback(async (force = true) => {
        try {
          const result = await pushNow(force);
          return result.posted === true && result.accepted !== false;
        } catch {
          return false;
        }
      }, [pushNow]);
      const applyOperations = useCallback(async (app, command) => {
        const finish = review.begin(app, command);
        const adapter = createEditorAdapter(app, iframeRef.current?.contentWindow);
        return adapter.applyEdits(command.operations ?? [], {
          atomic: command.atomic === true,
          sync: async () => {
            try {
              finish();
            } catch {
              setNotice({ text: t("reviewUnavailable"), at: Date.now() });
            }
            return (await pushNow(true)).hostRevision ?? null;
          },
          onApplied: (summary, touched) => {
            setNotice({ text: `${t("modelEdited")}: ${summary}`, at: Date.now() });
            flashNodes(app, touched);
          }
        });
      }, [pushNow, review, t]);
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
        if (review.busy) throw new WorkflowChangedError("The user is restoring an earlier canvas. Read it again after the restore.");
        if (command.kind === "screenshot") {
          return createEditorAdapter(app, iframeRef.current?.contentWindow).captureScreenshot();
        }
        if (command.kind === "workflow") return applyWorkflow(app, command.workflow, command.name);
        if (command.kind === "switch-tab") return switchToTab(app, { name: command.name, path: command.path });
        if (command.kind === "close-tab") return closeEditorTab(app, { name: command.name, path: command.path });
        assertEditTarget(app, command, connectionId);
        return applyOperations(app, command);
      }, [applyOperations, applyWorkflow, switchToTab, closeEditorTab, review]);
      const commandRef = useRef(null);
      commandRef.current = runCommand;
      const receiptCacheRef = useRef(/* @__PURE__ */ new Map());
      const rememberReceipt = useCallback((payload) => {
        const cache = receiptCacheRef.current;
        const now = Date.now();
        for (const [id, entry] of cache) {
          if (now - entry.at > COMMAND_RECEIPT_TTL_MS) cache.delete(id);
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
          connectionId
        };
        rememberReceipt(body);
        let lastError = null;
        for (let attempt = 0; attempt <= retries; attempt += 1) {
          try {
            const response = await panelFetch(COMMAND_RESULT_URL, {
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
        const loop = async () => {
          while (!disposed) {
            try {
              const response = await panelFetch(COMMAND_POLL_URL, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                  sessionId,
                  timeoutMs: 2e4,
                  connectionId
                }),
                signal: abort.signal
              });
              if (!response.ok) throw new Error(`command poll HTTP ${response.status}`);
              const data = await response.json();
              if (!disposed && sessionRef.current === sessionId && typeof data?.editing === "boolean") {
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
              if (disposed || sessionRef.current !== sessionId) {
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
        void loop();
        return () => {
          disposed = true;
          abort.abort();
        };
      }, [postCommandResult, readApp, sessionId]);
    };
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
    let pendingAdopt = null;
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
    let epoch = 0;
    let latest = Promise.resolve({ posted: false });
    let debounceHandle = null;
    let debounceWait = null;
    function snapshot2() {
      return { revision, name: displayName, nodes: lastNodes, links: lastLinks, tabs: lastTabs, at: lastAt };
    }
    function reset() {
      epoch += 1;
      generation += 1;
      const skipped = { posted: false, ...snapshot2(), hostRevision: null };
      dropDebounce(skipped);
      latest = Promise.resolve(skipped);
      owedToHost = false;
      confirmedEditor = false;
      catchUpScheduled = false;
      catchUpRunning = false;
      lastJson = "";
      lastTabsJson = "";
      lastEditorName = void 0;
      lastHostName = void 0;
      pendingAdopt = null;
    }
    function adopt(name) {
      lastEditorName = name;
      if (pendingAdopt !== null && pendingAdopt.name === name) pendingAdopt = null;
    }
    function noteEditorName(editorName, hostName) {
      if (typeof hostName !== "string" || hostName.length === 0 || editorName === hostName) {
        pendingAdopt = null;
      } else if (pendingAdopt === null || pendingAdopt.name !== hostName) {
        pendingAdopt = { name: hostName, tries: 0, nextAt: 0 };
      }
      return pendingAdopt;
    }
    function isPlainObject(value) {
      if (value === null || typeof value !== "object") return false;
      const proto = Object.getPrototypeOf(value);
      return proto === null || Object.getPrototypeOf(proto) === null;
    }
    function normalizeClonedWorkflow(workflow) {
      const clone = JSON.parse(JSON.stringify(workflow));
      const extra = clone?.extra;
      if (extra !== null && typeof extra === "object" && !Array.isArray(extra)) {
        delete extra.ds;
        if (Object.keys(extra).length === 0) delete clone.extra;
      }
      return clone;
    }
    function normalizeWorkflow(workflow) {
      const extra = workflow?.extra;
      if (extra === null || typeof extra !== "object" || Array.isArray(extra)) return workflow;
      if (!isPlainObject(extra) || typeof extra.toJSON === "function") return normalizeClonedWorkflow(workflow);
      const entries = Object.entries(extra);
      const kept = entries.filter(([key, value]) => key !== "ds" && typeof value !== "undefined" && typeof value !== "function" && typeof value !== "symbol");
      if (kept.length === entries.length && kept.length > 0) return workflow;
      if (kept.length === 0) {
        const { extra: _dropped, ...rest } = workflow;
        return rest;
      }
      const nextExtra = Object.fromEntries(kept);
      return { ...workflow, extra: nextExtra };
    }
    function workflowSignature(view) {
      return JSON.stringify(normalizeWorkflow(view.serialize()));
    }
    async function captureConsistent(view, started) {
      const attempts = Math.max(1, snapshotRetries);
      let beforeSignature = null;
      for (let attempt = 0; attempt < attempts; attempt++) {
        const tabBefore = typeof view.activeTabId === "function" ? view.activeTabId() : null;
        if (beforeSignature === null) beforeSignature = workflowSignature(view);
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
        if (started !== generation || allow?.() === false) return null;
        const tabAfter = typeof view.activeTabId === "function" ? view.activeTabId() : null;
        const afterSignature = workflowSignature(view);
        if (tabBefore !== tabAfter || beforeSignature !== afterSignature) {
          beforeSignature = afterSignature;
          continue;
        }
        const workflow = JSON.parse(beforeSignature);
        const json = `${beforeSignature}|${selection.join(",")}`;
        return { workflow, prompt, editorName, tabs, clientId, semantic, json, tabsJson, attempts: attempt + 1 };
      }
      return null;
    }
    function clearDebounce() {
      if (debounceHandle !== null) {
        clearTimer(debounceHandle);
        debounceHandle = null;
      }
    }
    function adoptRetryDueNow() {
      const pending = noteEditorName(lastEditorName, lastHostName);
      return pending !== null && pending.tries > 0 && now() >= pending.nextAt;
    }
    function hasPendingChange() {
      if (adoptRetryDueNow()) return true;
      const view = editor();
      if (view === null || view === void 0) return false;
      const graph = view.graph();
      if (graph === null || graph === void 0 || typeof graph.serialize !== "function") return false;
      const clientId = view.clientId();
      if (clientId !== lastClientId) return true;
      const signature = workflowSignature(view);
      const selection = view.selection();
      const json = `${signature}|${selection.join(",")}`;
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
      if (sessionId === void 0 || sessionId === null) return { posted: false, ...snapshot2() };
      if (allow?.() === false) {
        const held = { posted: false, held: true, ...snapshot2() };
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
      if (!hasPendingChange()) return { posted: false, ...snapshot2() };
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
        waiter.resolve({ posted: false, held: true, ...snapshot2() });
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
      if (view.clientId() !== lastClientId) force = true;
      const workflowPeekSignature = workflowSignature(view);
      const selectionPeek = view.selection();
      const jsonPeek = `${workflowPeekSignature}|${selectionPeek.join(",")}`;
      const editorNamePeek = view.name();
      const tabsPeek = view.tabs();
      const tabsJsonPeek = JSON.stringify(tabsPeek);
      const firstSync = lastEditorName === void 0;
      const renamedPeek = firstSync ? editorNamePeek !== null : lastEditorName !== editorNamePeek;
      const adoptRetry = noteEditorName(editorNamePeek, lastHostName);
      const adoptRetryDue = adoptRetry !== null && adoptRetry.tries > 0 && now() >= adoptRetry.nextAt;
      if (!force && !adoptRetryDue && jsonPeek === lastJson && !renamedPeek && tabsJsonPeek === lastTabsJson) {
        return { posted: false, ...snapshot2() };
      }
      const started = ++generation;
      const startedEpoch = epoch;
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
      const latestView = async () => {
        if (epoch !== startedEpoch) return { posted: false, ...snapshot2(), hostRevision: null };
        const result = await latest;
        if (epoch !== startedEpoch) return { posted: false, ...snapshot2(), hostRevision: null };
        return result;
      };
      void send().then(finish, fail);
      return run;
      async function send() {
        const captured = await captureConsistent(view, started);
        if (started !== generation) return latestView();
        if (allow?.() === false) return { posted: false, held: true, ...snapshot2(), hostRevision: null };
        if (captured === null) {
          lastJson = "";
          lastTabsJson = "";
          return { posted: false, reason: "unstable", ...snapshot2(), hostRevision: null };
        }
        const { workflow, prompt, editorName, tabs, clientId: capturedClientId, semantic, json, tabsJson } = captured;
        const renamed = lastEditorName === void 0 ? editorName !== null : lastEditorName !== editorName;
        const adoptRetry2 = noteEditorName(editorName, lastHostName);
        const adoptRetryDue2 = adoptRetry2 !== null && adoptRetry2.tries > 0 && now() >= adoptRetry2.nextAt;
        if (!force && !adoptRetryDue2 && capturedClientId === lastClientId && json === lastJson && !renamed && tabsJson === lastTabsJson) {
          return { posted: false, ...snapshot2() };
        }
        lastClientId = capturedClientId;
        lastJson = json;
        lastTabsJson = tabsJson;
        onPost?.();
        const nodes = Array.isArray(workflow.nodes) ? workflow.nodes.length : 0;
        const links = Array.isArray(workflow.links) ? workflow.links.length : 0;
        try {
          const syncConnectionId = typeof connectionId === "function" ? connectionId() : connectionId;
          const saved = await post({
            sessionId,
            workflow,
            prompt,
            semantic,
            // The Host compares content and can keep the same revision on a forced sync.
            revision: revision + 1,
            clientId: capturedClientId,
            file: editorName,
            pushedAt,
            tabs,
            ...typeof syncConnectionId === "string" && syncConnectionId.length > 0 ? { connectionId: syncConnectionId } : {},
            ...renamed && editorName !== null ? { name: editorName } : {}
          });
          const savedRevision = Number.isSafeInteger(saved?.revision) && saved.revision >= 0 ? saved.revision : null;
          const hostRevision = saved?.ok !== false && saved?.accepted === true ? savedRevision : null;
          if (started !== generation) return latestView();
          if (savedRevision === null || saved?.ok === false) {
            throw new Error(typeof saved?.error === "string" && saved.error !== "" ? saved.error : "The Host returned an unreadable workflow sync response");
          }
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
            if (saved?.reason === "stale") {
              lastJson = "";
              lastTabsJson = "";
              return {
                posted: true,
                accepted: false,
                reason: "stale",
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
          revision = savedRevision;
          lastEditorName = editorName;
          const hostName = typeof saved?.name === "string" && saved.name.length > 0 ? saved.name : null;
          lastHostName = hostName;
          displayName = hostName;
          lastNodes = nodes;
          lastLinks = links;
          lastTabs = tabs.length;
          lastAt = now();
          owedToHost = false;
          const pending = noteEditorName(editorName, hostName);
          let adoptName = null;
          if (pending !== null) {
            const stamp = now();
            if (pending.tries === 0 || stamp >= pending.nextAt) {
              adoptName = pending.name;
              pending.tries += 1;
              pending.nextAt = stamp + Math.min(2e3 * 2 ** (pending.tries - 1), 15e3);
            }
          }
          return {
            posted: true,
            revision,
            hostRevision,
            name: displayName,
            nodes,
            links,
            tabs: lastTabs,
            at: lastAt,
            adoptName,
            snapshotAttempts: captured.attempts
          };
        } catch (error) {
          if (started !== generation) return latestView();
          lastJson = "";
          lastTabsJson = "";
          throw error;
        }
      }
    }
    function settled() {
      return debounceWait?.promise ?? latest;
    }
    function scheduleCatchUp() {
      if (catchUpScheduled || catchUpRunning || !owedToHost || !confirmedEditor) return;
      const scheduledEpoch = epoch;
      catchUpScheduled = true;
      queueMicrotask(() => {
        if (epoch === scheduledEpoch) void runCatchUp();
      });
    }
    async function runCatchUp() {
      catchUpScheduled = false;
      if (!owedToHost || !confirmedEditor || catchUpRunning) return;
      const startedEpoch = epoch;
      catchUpRunning = true;
      try {
        await push(true);
      } catch {
      } finally {
        if (epoch === startedEpoch) catchUpRunning = false;
      }
    }
    function setEditing(isEditor) {
      confirmedEditor = isEditor === true;
      if (confirmedEditor && owedToHost) scheduleCatchUp();
    }
    function owesHost() {
      return owedToHost;
    }
    return { push, snapshot: snapshot2, reset, adopt, settled, setEditing, owesHost };
  }

  // client/editor/review-diff.js
  function byId(items) {
    const map = /* @__PURE__ */ new Map();
    for (const [index, item] of (items ?? []).entries()) {
      if (item && Number.isSafeInteger(Number(item.id ?? index))) map.set(Number(item.id ?? index), item);
    }
    return map;
  }
  function allIds(a, b) {
    return [.../* @__PURE__ */ new Set([...a.keys(), ...b.keys()])].sort((left, right) => left - right);
  }
  function groupId(group) {
    if (group === null || typeof group !== "object" || group.id === null || group.id === void 0 || group.id === "") return null;
    const id = Number(group.id);
    return Number.isSafeInteger(id) ? id : null;
  }
  function indexGroups(items) {
    return (items ?? []).map((group, index) => ({
      group: group && typeof group === "object" ? group : {},
      index,
      id: groupId(group)
    }));
  }
  function groupFingerprint(group) {
    return JSON.stringify([group.title ?? "", group.bounding ?? null, group.color ?? null]);
  }
  function groupPairs(before, after) {
    const pairs = [];
    const removed = [];
    const added = [];
    const oldById = /* @__PURE__ */ new Map();
    const newById = /* @__PURE__ */ new Map();
    const oldAnonymous = [];
    const newAnonymous = [];
    for (const entry of before) {
      if (entry.id === null) oldAnonymous.push(entry);
      else oldById.set(entry.id, entry);
    }
    for (const entry of after) {
      if (entry.id === null) newAnonymous.push(entry);
      else newById.set(entry.id, entry);
    }
    for (const id of [.../* @__PURE__ */ new Set([...oldById.keys(), ...newById.keys()])].sort((left, right) => left - right)) {
      const was = oldById.get(id);
      const now = newById.get(id);
      if (was && now) pairs.push({ before: was, after: now });
      else if (was) removed.push(was);
      else added.push(now);
    }
    const pool = /* @__PURE__ */ new Map();
    for (const entry of newAnonymous) {
      const key = groupFingerprint(entry.group);
      const list = pool.get(key) ?? [];
      list.push(entry);
      pool.set(key, list);
    }
    const oldLeft = [];
    for (const entry of oldAnonymous) {
      const list = pool.get(groupFingerprint(entry.group));
      if (list?.length) pairs.push({ before: entry, after: list.shift() });
      else oldLeft.push(entry);
    }
    const newLeft = [...pool.values()].flat().sort((left, right) => left.index - right.index);
    const oldByTitle = /* @__PURE__ */ new Map();
    const newByTitle = /* @__PURE__ */ new Map();
    for (const entry of oldAnonymous) {
      if (typeof entry.group.title !== "string" || entry.group.title.length === 0) continue;
      oldByTitle.set(entry.group.title, [...oldByTitle.get(entry.group.title) ?? [], entry]);
    }
    for (const entry of newAnonymous) {
      if (typeof entry.group.title !== "string" || entry.group.title.length === 0) continue;
      newByTitle.set(entry.group.title, [...newByTitle.get(entry.group.title) ?? [], entry]);
    }
    const usedOld = /* @__PURE__ */ new Set();
    const usedNew = /* @__PURE__ */ new Set();
    for (const [title, oldEntries] of oldByTitle) {
      const newEntries = newByTitle.get(title);
      if (oldEntries.length !== 1 || newEntries?.length !== 1 || !oldLeft.includes(oldEntries[0]) || !newLeft.includes(newEntries[0])) continue;
      pairs.push({ before: oldEntries[0], after: newEntries[0] });
      usedOld.add(oldEntries[0]);
      usedNew.add(newEntries[0]);
    }
    for (const entry of oldLeft) if (!usedOld.has(entry)) removed.push(entry);
    for (const entry of newLeft) if (!usedNew.has(entry)) added.push(entry);
    return { pairs, removed, added };
  }
  function normalize({ workflow, project }) {
    const projected = byId(project?.nodes);
    const nodes = byId(workflow.nodes);
    const connections = /* @__PURE__ */ new Map();
    for (const [id, node] of nodes) {
      const live = projected.get(id);
      const mode = node.mode ?? live?.mode ?? 0;
      const inputs = /* @__PURE__ */ new Map();
      for (const [name, source] of Object.entries(live?.inputs ?? {})) {
        if (typeof source === "string") inputs.set(name, "#" + source.replace(/^#/, ""));
      }
      for (const input of node.inputs ?? []) {
        if (input?.link === null) inputs.delete(input.name);
      }
      connections.set(id, inputs);
      nodes.set(id, {
        type: node.type,
        label: node.title || live?.title || node.type,
        widgets: { ...node.widgets_values_named, ...live?.widgets },
        mode: { 0: "always", 2: "mute", 4: "bypass" }[mode] ?? String(mode),
        pos: node.pos,
        size: node.size,
        inputs: node.inputs
      });
    }
    for (const link of workflow.links ?? []) {
      if (!link) continue;
      const [, origin, output, target, slot] = Array.isArray(link) ? link : [link.id, link.origin_id, link.origin_slot, link.target_id, link.target_slot];
      const name = nodes.get(Number(target))?.inputs?.[slot]?.name;
      if (name && origin != null && output != null) connections.get(Number(target)).set(name, `#${origin}:${output}`);
    }
    return { nodes, connections, groups: indexGroups(workflow.groups) };
  }
  function reviewDiff(before, after) {
    const old = normalize(before);
    const next = normalize(after);
    const changes = [];
    function compare(base, kind, from, to, field = void 0) {
      if (from === to || JSON.stringify(from) === JSON.stringify(to)) return;
      changes.push({
        ...base,
        kind,
        ...field !== void 0 && { field },
        ...from !== void 0 && { from },
        ...to !== void 0 && { to }
      });
    }
    for (const id of allIds(old.nodes, next.nodes)) {
      const was = old.nodes.get(id);
      const now = next.nodes.get(id);
      const replaced = was && now && was.type !== now.type;
      if (!now || replaced) changes.push({ kind: "remove", id, label: was.label, locate: false });
      if (!was || replaced) changes.push({ kind: "add", id, label: now.label, locate: true });
      if (!was || !now || replaced) continue;
      const base = { id, label: now.label, locate: true };
      for (const field of /* @__PURE__ */ new Set([...Object.keys(was.widgets), ...Object.keys(now.widgets)])) {
        compare(
          base,
          "widget",
          Object.hasOwn(was.widgets, field) ? was.widgets[field] : void 0,
          Object.hasOwn(now.widgets, field) ? now.widgets[field] : void 0,
          field
        );
      }
      const previous = old.connections.get(id);
      const current = next.connections.get(id);
      for (const field of /* @__PURE__ */ new Set([...previous.keys(), ...current.keys()])) {
        compare(base, current.has(field) ? "connect" : "disconnect", previous.get(field), current.get(field), field);
      }
      compare(base, "title", was.label, now.label);
      compare(base, "mode", was.mode, now.mode);
      compare(base, "position", was.pos, now.pos);
      compare(base, "size", was.size, now.size);
    }
    const groups = groupPairs(old.groups, next.groups);
    const events = [
      ...groups.pairs.map((pair) => ({ order: pair.before.index, tie: 1, pair })),
      ...groups.removed.map((entry) => ({ order: entry.index, tie: 0, removed: entry })),
      ...groups.added.map((entry) => ({ order: entry.index, tie: 2, added: entry }))
    ].sort((left, right) => left.order - right.order || left.tie - right.tie);
    for (const event of events) {
      if (event.pair) {
        const { before: was, after: now } = event.pair;
        const base = { id: now.id ?? now.index, label: now.group.title ?? "", locate: false };
        for (const field of ["title", "bounding", "color"]) compare(base, "groupUpdate", was.group[field], now.group[field], field);
      } else if (event.removed) {
        const entry = event.removed;
        changes.push({ kind: "groupRemove", id: entry.id ?? entry.index, label: entry.group.title ?? "", locate: false });
      } else {
        const entry = event.added;
        changes.push({ kind: "groupAdd", id: entry.id ?? entry.index, label: entry.group.title ?? "", locate: false });
      }
    }
    return changes;
  }

  // client/workflow-open.js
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
  async function openCheckedWorkflow(app, workflow, { name = null, label = null, copy = false, preserveBlank = false, sync, failure, signal }) {
    const manager = app?.extensionManager?.workflow;
    if (!manager?.openWorkflows || typeof manager.isActive !== "function") throw new Error(failure);
    const fileName = copy ? null : workflowKey(name);
    if (fileName && !fileWorkflow(app, fileName)) await refreshWorkflowFiles(app);
    signal?.throwIfAborted();
    captureEditorState(app);
    const previousTab = openTabEntries(app).find((tab) => manager.isActive(tab) === true) ?? null;
    const previousBlank = previousTab !== null && isUntouchedBlank(app, previousTab);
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
        if (manager.isActive(open) !== true) await activateTab(app, open, signal);
      } else {
        await applyWorkflowGraph(app, structuredClone(workflow), open, signal);
      }
    } else if (fileName !== null) {
      const indexed = fileWorkflow(app, fileName);
      if (indexed == null) throw new Error(failure);
      target = indexed;
      await applyWorkflowGraph(app, structuredClone(workflow), indexed, signal);
    } else {
      target = temporaryLoadTarget(app, label, workflow);
      await applyWorkflowGraph(app, structuredClone(workflow), target, signal);
    }
    signal?.throwIfAborted();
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
    if (previousBlank && !preserveBlank) await closeReplacedDraft(app, previousTab, target, previousBlank);
    signal?.throwIfAborted();
    await frameLoadedGraph(app).catch(() => {
    });
    signal?.throwIfAborted();
    if (!await sync()) throw new Error("The workflow opened, but the Host did not confirm the graph. Check the canvas before retrying.");
    return { path: active.path, name: workflowNameFromEditor(app), reused, preserved };
  }
  async function openLibraryCopy(app, workflow, sync, failure, label = null) {
    return openCheckedWorkflow(app, workflow, { label, copy: true, sync, failure });
  }

  // client/editor/review.js
  function snapshot(app, signature = liveGraphSignature(app)) {
    const workflow = JSON.parse(signature);
    if (!Array.isArray(workflow?.nodes)) throw new WorkflowChangedError();
    return { workflow, project: projectGraph(app, true), signature };
  }
  var activeTab = (app) => app?.extensionManager?.workflow?.activeWorkflow ?? null;
  function createEditReview({ sessionId, readApp, canEdit, sync, publish, showCanvas }) {
    let latest = null;
    let busy = false;
    let lifetime = new AbortController();
    function clear() {
      lifetime.abort();
      lifetime = new AbortController();
      latest = null;
      publish(null);
    }
    function begin(app, command) {
      const tab = activeTab(app);
      const turnId = command.turnId || command.id;
      const { signal } = lifetime;
      const before = snapshot(app, command.targetGraphSignature || void 0);
      return () => {
        if (signal.aborted || app !== readApp() || tab !== activeTab(app)) return;
        const after = snapshot(app);
        if (before.signature === after.signature) return;
        const prior = latest?.turnId === turnId && latest.app === app && latest.tab === tab ? latest : null;
        const interrupted = !!prior && prior.after !== before.signature;
        const base = interrupted ? before : prior?.base ?? before;
        const changes = reviewDiff(base, after);
        const earlier = interrupted ? prior.changes : prior?.earlier ?? [];
        const item = {
          turnId,
          app,
          tab,
          base,
          earlier,
          changes: [...earlier, ...changes],
          after: after.signature,
          original: prior?.original ?? before.workflow,
          conflict: interrupted || !!prior?.conflict
        };
        if (!item.changes.length && !item.conflict && base.signature === after.signature) return clear();
        latest = item;
        publish({
          sessionId,
          turnId,
          singleBatch: !command.turnId,
          name: workflowNameFromEditor(app),
          changes: item.changes,
          conflict: item.conflict,
          act: (action, id) => act(item, action, id)
        });
      };
    }
    async function act(item, action, id) {
      if (item !== latest || busy) return "reviewBusy";
      if (action === "keep") {
        clear();
        return "reviewKept";
      }
      const { app, tab } = item;
      const { signal } = lifetime;
      const current = () => !signal.aborted && item === latest && app === readApp();
      const sameTab = () => current() && tab === activeTab(app);
      if (!current()) return "editorNeeded";
      if (action === "locate") {
        if (!sameTab()) return "reviewTab";
        if (!locateReviewNode(app, id)) return "reviewMissing";
        showCanvas();
        return null;
      }
      if (action !== "undo" && action !== "copy") return "reviewUnavailable";
      if (!canEdit()) return "viewOnly";
      const copy = action === "copy";
      const conflict = () => !tab || item.conflict || !sameTab() || liveGraphSignature(app) !== item.after;
      busy = true;
      try {
        if (!copy && conflict()) return "reviewConflict";
        if (!await sync() || !current() || !canEdit()) return "reviewNoSync";
        const workflow = structuredClone(item.original);
        if (copy) {
          await openCheckedWorkflow(app, workflow, {
            copy: true,
            preserveBlank: true,
            signal,
            failure: "reviewCopyFailed",
            sync: () => current() && canEdit() && sync()
          });
        } else {
          if (conflict()) return "reviewConflict";
          let blocked = false;
          const allowed = () => {
            if (current() && canEdit() && !conflict()) return true;
            blocked = true;
            return false;
          };
          const restored = await restoreEditSnapshot(app, workflow, () => {
            if (!allowed()) throw new WorkflowChangedError();
          }, allowed);
          if (blocked || !current()) return "reviewConflict";
          if (!await sync()) return "reviewSyncFailed";
          if (!restored) return "reviewUndoFailed";
        }
        if (!current()) return "reviewBusy";
        clear();
        showCanvas();
        return copy ? "reviewCopied" : "reviewUndone";
      } catch {
        return copy ? "reviewCopyFailed" : "reviewUndoFailed";
      } finally {
        busy = false;
      }
    }
    return { begin, clear, get busy() {
      return busy;
    } };
  }

  // client/diagnostics.js
  function diagnosticText(service, status, stats, lastError) {
    const info = service?.diagnostics;
    const version = (value) => typeof value === "string" && /^v?\d{1,6}\.\d{1,6}\.\d{1,6}(?:-(?:alpha|beta|rc)\.\d{1,6})?$/u.test(value) ? value : null;
    const count = (value) => Number.isSafeInteger(value) && value >= 0 ? value : null;
    const management = !service ? null : service.remote ? "connection-only" : service.configured ? "profile" : service.attached ? "adopted" : service.health && !service.pid ? "external" : "panel";
    return JSON.stringify({
      plugin: version(info?.plugin),
      dsh: version(info?.dsh),
      platform: ["linux", "win32", "darwin", "freebsd", "android"].includes(info?.platform) ? info.platform : null,
      comfyui: version(info?.backend),
      frontend: version(service?.frontend?.installed),
      online: typeof service?.health === "boolean" ? service.health : null,
      management,
      storage: ["storage", "memory"].includes(info?.storage) ? info.storage : null,
      sync: ["loading", "syncing", "ready", "error"].includes(status) ? status : null,
      nodes: count(stats?.nodes),
      links: count(stats?.links),
      revision: count(stats?.revision),
      lastError: ["service-read", "service-action", "sync"].includes(lastError) ? lastError : null
    }, null, 2);
  }

  // client/service-model.js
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
      label = t(service.remote ? "barDisconnected" : "barStopped");
      chipTitle = service.remote ? t("remoteUnavailable") : needDir && !service.configured ? t("serverPick") : t("notRunning");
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
    const actions2 = (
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
    return { tone, label, chipTitle, actions: actions2, healthy, owned };
  }
  var EDITOR_STALL_SECONDS = 45;
  var CUDA_UNAVAILABLE = /not compiled with CUDA|Found no NVIDIA driver/i;
  var FAILURE_EXCEPTION = /([A-Za-z_][\w.]*(?:Error|Exception|Interrupt)):\s+\S/;
  var ROUTINE_LOG = /^\[(?:INFO|DEBUG|WARNING)\]|^(?:INFO|DEBUG|WARNING)\b/i;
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
    const needDir = !service?.configured && String(dir ?? "").trim() === "";
    const idle = { stage: "none", title: "", hint: "", seconds: 0, canStart: false, needDir, dir: "" };
    if (known && service.health === false && !starting && !probeMissed(service)) {
      if (service.remote) return { ...idle, stage: "stopped", origin: service.origin, title: t("remoteUnavailable"), hint: t("serverRemoteHint"), needDir: false };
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
        origin: needDir ? service.origin : void 0,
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

  // client/pages/settings.js
  var SERVICE_URL = "/api/comfyui/service";
  function createServiceSettings({ React, icon, controls, copyText }) {
    const { createElement: h, useCallback, useEffect, useRef, useState } = React;
    const { pageHeading, libraryButton } = controls;
    const AddressForm = createAddressForm({ h, useState, libraryButton });
    return function useServiceSettings({ page, status, stats, lastSyncAt, syncLabel, bootSeconds, lastError, t }) {
      const tRef = useRef(t);
      tRef.current = t;
      const servicePoll = useRef(null);
      const [service, setService] = useState(null);
      const [serviceEdits, setServiceEdits] = useState({});
      const { values: form, dirty: settingsDirty, editable, needsSave } = serviceForm(service, serviceEdits);
      const [serviceReadError, setServiceReadError] = useState(false);
      const [copyResult, setCopyResult] = useState("");
      useEffect(() => {
        if (copyResult !== "copied") return;
        const timer = setTimeout(() => setCopyResult(""), 2e3);
        return () => clearTimeout(timer);
      }, [copyResult]);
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
      const dir = form.cwd.trim();
      const stage = overlayPlan({ status, service, bootSeconds, dir, t });
      const servicePeriod = servicePollMs(service);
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
          const response = await panelFetch(SERVICE_URL, { signal, cache: "no-store" });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const data = await response.json();
          signal.throwIfAborted();
          if (data?.ok !== true) throw new Error("Missing service status");
          setService(data);
          setServiceReadError(false);
          if (manual) setServiceNote({ tone: "refresh", text: tRef.current("serverRefreshed") });
        } catch {
          if (!request.signal.aborted) {
            lastError.current = "service-read";
            setServiceReadError(true);
          }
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
          const response = await panelFetch(SERVICE_URL, {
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
          lastError.current = "service-action";
          setServiceNote({
            tone: "error",
            launch: action === "start" || action === "restart",
            text: signal.aborted ? t("serverTimedOut") : `${t(action === "check" ? "serverCheckFailed" : "serverFailed")}: ${error instanceof Error ? error.message : String(error)}`
          });
        } finally {
          setServiceBusy(false);
        }
      };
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
      const plan = barPlan({ status, service, busy: serviceBusy || serviceReadError, dir, t });
      const failure = serviceNote?.tone === "error" ? serviceNote.text : stage.failed ? stage.hint : "";
      if (stage.stage === "stopped") {
        if (needsSave || serviceNote?.launch || serviceReadError) stage.canStart = false;
        if (serviceReadError || serviceNote?.launch) stage.hint = serviceReadError ? t("serverReadError") : failure;
        else if (needsSave && !stage.needDir) stage.hint = t("serverPick");
      }
      const startAction = plan.actions.find((action) => action.action === "start");
      const libraryStart = stage.stage === "stopped" && stage.canStart && startAction !== void 0 ? { disabled: startAction.disabled, title: startAction.title, onClick: () => {
        void serviceAction("start");
      } } : null;
      const serverReady = service?.health === true;
      const mode = service?.remote ? "serverRemote" : service?.configured ? "serverProfile" : service?.attached ? "serverAttached" : plan.healthy && !plan.owned ? "barExternal" : null;
      const cpuAdvice = cpuModeFix(service, t, "serverCpuModeFixHere");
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
          required: key === "cwd",
          "aria-invalid": key === "cwd" && settingsDirty && !dir ? true : void 0,
          "aria-describedby": key === "cwd" && settingsDirty && !dir ? "dsh-comfyui-dir-error" : void 0,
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
        pageHeading(t("serverTitle"), t("serverIntro"), settingsDirty && h("span", { role: "status", className: "dsh-comfyui-unsaved" }, t("serverDirty"))),
        h(
          "div",
          { className: "dsh-comfyui-server-card" },
          h(
            "div",
            { className: "dsh-comfyui-library-row" },
            h("strong", null, t("serverControls")),
            service && mode !== null && h("span", { className: "dsh-comfyui-server-mode" }, t(mode))
          ),
          h(
            "div",
            { className: "dsh-comfyui-library-row" },
            h(
              "div",
              { style: { marginInlineEnd: "auto", minWidth: 0 } },
              service && h("code", { className: "dsh-comfyui-server-origin" }, service.connection?.address ?? service.origin),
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
          serverStopped && !stage.failed && (service.remote || stage.needDir) && !service.connection && hint(t("serverAddressHint")),
          service?.configured && !service.remote && hint(t("serverProfileHint")),
          failure && h(
            "div",
            { className: "dsh-comfyui-sheet-message", role: "alert" },
            failure,
            stage.log && h("div", null, h("code", null, stage.log))
          ),
          serviceNote?.tone === "refresh" && h("span", { className: "dsh-comfyui-sheet-saved", role: "status" }, serviceNote.text),
          service?.durable === false && h("div", { className: "dsh-comfyui-sheet-message", role: "status" }, t("serverMemory")),
          h(
            "div",
            { className: "dsh-comfyui-library-row" },
            libraryButton(t("copyDiagnostics"), async () => {
              const report = diagnosticText(service, status, stats, lastError.current);
              setCopyResult(await copyText(report) ? "copied" : report);
            }, false),
            copyResult === "copied" && h("span", { role: "status" }, t("copied"))
          ),
          copyResult && copyResult !== "copied" && h(
            "div",
            { role: "alert" },
            hint(t("diagnosticsManual")),
            h("textarea", {
              readOnly: true,
              rows: 6,
              style: { width: "100%", boxSizing: "border-box" },
              "aria-label": t("diagnostics"),
              value: copyResult,
              onFocus: (event) => event.target.select()
            })
          ),
          (service?.pid || service?.logPath || lastSyncAt > 0) && h(
            "details",
            { className: "dsh-comfyui-diagnostic" },
            h("summary", null, t("diagnostics")),
            service?.pid ? h("div", null, "PID ", h("code", null, service.pid)) : null,
            service?.logPath && !stage.log && h("div", null, t("serverLogPath"), " \xB7 ", h("code", null, service.logPath)),
            lastSyncAt > 0 && h("div", null, t("canvas"), " \xB7 ", graphCounts(t, stats), ` \xB7 rev ${stats.revision} \xB7 `, syncLabel)
          )
        ),
        service?.connection && h(AddressForm, {
          key: service.connection.id,
          connection: service.connection,
          blocked: serviceBusy || settingsDirty || serviceReadError,
          t
        }),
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
            }, serviceBusy || !dir, false, !!serviceBusy)
          ),
          hint(t("serverDirHelp")),
          !dir && settingsDirty && h("div", { role: "alert", id: "dsh-comfyui-dir-error", className: "dsh-comfyui-sheet-message" }, t("serverRequired")),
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
            h("strong", { style: { display: "block" } }, t("storagePaths")),
            hint(t("serverPathHelp")),
            pathField("inputDir", "serverInputDir", "serverInputDirHint"),
            pathField("outputDir", "serverOutputDir", "serverOutputDirHint"),
            h("strong", { style: { display: "block" } }, t("processor")),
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
      return { settingsPage, service, serviceAction, settingsDirty, serverStarting, serverStopped, stage, plan, libraryStart, serverReady, serviceNote };
    };
  }

  // client/panel/panel.js
  var WORKFLOW_FILE_NEGATIVE_TTL_MS = 4e3;
  function createWorkflowFileChecker({ check, negativeTtlMs = WORKFLOW_FILE_NEGATIVE_TTL_MS, now = () => Date.now(), maxEntries = 200 }) {
    const cache = /* @__PURE__ */ new Map();
    const inflight = /* @__PURE__ */ new Map();
    return {
      clear() {
        cache.clear();
      },
      /**
       * @param {any} win - the editor iframe's window.
       * @param {string} name - workflow name relative to `workflows/`, without `.json`.
       * @returns {Promise<boolean>}
       */
      async exists(win, name) {
        if (win === null || win === void 0 || typeof name !== "string" || name.length === 0) return false;
        const entry = cache.get(name);
        if (entry !== void 0 && (entry.exists || now() < entry.expiresAt)) return entry.exists;
        const pending = inflight.get(name);
        if (pending !== void 0) return pending;
        const run = (async () => {
          const exists = await check(win, name) === true;
          cache.set(name, { exists, expiresAt: exists ? Infinity : now() + negativeTtlMs });
          while (cache.size > maxEntries) cache.delete(cache.keys().next().value);
          return exists;
        })().finally(() => {
          inflight.delete(name);
        });
        inflight.set(name, run);
        return run;
      }
    };
  }
  async function adoptWorkflowFileName({ checker, win, app, name, isCurrent = () => true, onAdopt }) {
    if (win === null || win === void 0 || typeof name !== "string" || name.length === 0) return false;
    if (!isCurrent()) return false;
    const exists = await checker.exists(win, name);
    if (!exists || !isCurrent()) return false;
    if (!bindWorkflowLabel(app, name)) return false;
    onAdopt?.(name);
    return true;
  }
  function createComfyPanel({ React, icon, controls, copyText, TopBar, StageOverlay, OutputsPage, LibraryPage, STATE_URL }) {
    const { createElement: h, useCallback, useEffect, useLayoutEffect, useRef, useState } = React;
    const useServiceSettings = createServiceSettings({ React, icon, controls, copyText });
    const useRunBar = createRunBar(React);
    const useCommands = createCommandPoller(React);
    function ComfyPanel({ sessionId, t, compact, assistantOpen, approvalPending, onToggleAssistant, onDraft, onRunCancelled, onSession, onContext, reviewPending, onReview, setCompactOpen }) {
      const iframeRef = useRef(null);
      const appRef = useRef(null);
      const lastForcedAtRef = useRef(0);
      const forceNextRef = useRef(false);
      const fittedRef = useRef(false);
      const framedWatchRef = useRef(null);
      const [workflowFileChecker] = useState(() => createWorkflowFileChecker({ check: workflowFileExists }));
      const [status, setStatus] = useState("loading");
      const [bootSeconds, setBootSeconds] = useState(0);
      const [stats, setStats] = useState({ nodes: 0, links: 0, revision: 0, name: null, tabs: 0 });
      const [message, setMessage] = useState("");
      const [lastSyncAt, setLastSyncAt] = useState(0);
      const [notice, setNotice] = useState(null);
      const [editingWindow, setEditingWindow] = useState(true);
      const [connectionId] = useState(
        () => typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `panel-${Date.now()}-${Math.random().toString(16).slice(2)}`
      );
      const sessionRef = useRef(sessionId);
      sessionRef.current = sessionId;
      const [frameKey, setFrameKey] = useState(0);
      const previousService = useRef(null);
      const [page, setPage] = useState("canvas");
      const [outputTarget, setOutputTarget] = useState(null);
      useLayoutEffect(() => {
        setNotice(null);
      }, [sessionId, frameKey]);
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
      const lastError = useRef(null);
      const syncTime = new Date(lastSyncAt);
      const syncClock = `${String(syncTime.getHours()).padStart(2, "0")}:${String(syncTime.getMinutes()).padStart(2, "0")}`;
      const syncBase = status === "syncing" ? t("syncPending") : lastSyncAt > 0 ? t("syncedAt").replace("{{time}}", syncClock) : "";
      const syncLabel = editingWindow ? syncBase : [syncBase, t("viewOnly")].filter((part) => part !== "").join(" \xB7 ");
      const { settingsPage, service, serviceAction, settingsDirty, serverStarting, serverStopped, stage, plan, libraryStart, serverReady, serviceNote } = useServiceSettings({
        page,
        status,
        stats,
        lastSyncAt,
        syncLabel,
        bootSeconds,
        lastError,
        t
      });
      const connectionIssue = serverStopped ? service.remote || stage.failed || serviceNote?.launch : status === "error" && !serverStarting;
      const context = connectionIssue ? "connection" : !serverStarting && service?.health && editingWindow && lastSyncAt && status !== "loading" ? stats.nodes > 0 ? "workflow" : "blank" : null;
      useLayoutEffect(() => {
        onContext?.(context);
      }, [context, onContext]);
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
      const loopRef = useRef(null);
      const tRef = useRef(t);
      tRef.current = t;
      const postRef = useRef(null);
      const post = useCallback(async (payload) => {
        const id = typeof payload?.sessionId === "string" && payload.sessionId.length > 0 ? payload.sessionId : sessionId;
        const response = await panelFetch(`${STATE_URL}?sessionId=${encodeURIComponent(id)}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload)
        });
        if (!response.ok) throw new Error(`${t("syncFailed")} HTTP ${response.status}`);
        return response.json().catch(() => null);
      }, [sessionId, t]);
      postRef.current = post;
      if (loopRef.current === null || loopRef.current.sessionId !== sessionId) {
        loopRef.current?.sync.reset();
        loopRef.current = {
          sessionId,
          sync: createSync({
            sessionId,
            allow: () => loopRef.current?.sync === loop,
            editor: readEditor,
            post: (payload) => postRef.current(payload),
            now: () => Date.now(),
            connectionId,
            onPost: () => {
              forceNextRef.current = false;
              setStatus("syncing");
              setMessage("");
            },
            bridgeError: () => tRef.current("bridgeUnavailable")
          })
        };
      }
      const loop = loopRef.current.sync;
      const adoptWorkflowName = useCallback(async (app, name) => {
        const win = iframeRef.current?.contentWindow;
        const startedSession = sessionRef.current;
        const startedLoop = loopRef.current?.sync;
        return adoptWorkflowFileName({
          checker: workflowFileChecker,
          win,
          app,
          name,
          // The lookup is async: by the time it resolves the session, loop, or
          // iframe document may already belong to someone else.
          isCurrent: () => sessionRef.current === startedSession && loopRef.current?.sync === startedLoop && startedLoop !== void 0 && iframeRef.current?.contentWindow === win && panelApp(win) === app,
          // The editor now carries the name, so the next sync must not report
          // it back as if it were a rename the user just made.
          onAdopt: (adoptedName) => {
            startedLoop.adopt(adoptedName);
          }
        });
      }, []);
      const applySync = useCallback((app, result) => {
        if (result.reason === "unstable") {
          setStatus("syncing");
          return;
        }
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
          void frameLoadedGraph(app).then((framed) => {
            if (!framed || readApp() !== app) return;
            framedWatchRef.current?.dispose();
            framedWatchRef.current = keepFramed(app);
          }).catch(() => {
          });
        }
      }, [adoptWorkflowName, readApp]);
      const pushNow = useCallback(async (force) => {
        const app = readApp();
        if (app === null) {
          setStatus("loading");
          setMessage("");
          return { posted: false };
        }
        try {
          const result = await loop.push(force);
          applySync(app, result);
          return result;
        } catch (error) {
          lastError.current = "sync";
          setStatus("error");
          setMessage(error instanceof Error ? error.message : String(error));
          throw error;
        }
      }, [applySync, loop, readApp, t]);
      useLayoutEffect(() => {
        setStats(loop.snapshot());
        setLastSyncAt(0);
      }, [loop]);
      useEffect(() => {
        let cancelled = false;
        void (async () => {
          try {
            await loop.settled();
            if (cancelled) return;
            await pushNow(true);
          } catch {
          }
        })();
        return () => {
          cancelled = true;
          loop.reset();
        };
      }, [sessionId, loop, pushNow]);
      const editingRef = useRef(editingWindow);
      editingRef.current = editingWindow;
      const review = React.useMemo(() => createEditReview({
        sessionId,
        readApp,
        publish: onReview,
        canEdit: () => editingRef.current && sessionRef.current === sessionId,
        sync: async () => (await pushNow(true)).hostRevision != null,
        showCanvas: () => {
          setPage("canvas");
          setCompactOpen(false);
        }
      }), [sessionId, readApp, pushNow, onReview, setCompactOpen]);
      useLayoutEffect(() => () => review.clear(), [review, frameKey]);
      useEffect(() => () => {
        framedWatchRef.current?.dispose();
        framedWatchRef.current = null;
      }, []);
      useCommands({ sessionId, sessionRef, iframeRef, connectionId, readApp, pushNow, loopRef, review, setEditingWindow, setNotice, t });
      const { run, runText, previewUrl, previewTitle, filesTitle, cancelRun } = useRunBar({
        sessionId,
        sessionRef,
        iframeRef,
        frameKey,
        onRunCancelled,
        t
      });
      useEffect(() => {
        if (sessionId === void 0 || sessionId === null) return void 0;
        let disposed = false;
        let timer;
        const tick = async () => {
          if (disposed) return;
          if (document.visibilityState !== "visible") return;
          const app = readApp();
          if (app === null) {
            setStatus((current) => current === "ready" || current === "syncing" ? "loading" : current);
            return;
          }
          try {
            const due = Date.now() - lastForcedAtRef.current > 3e4;
            if (due) lastForcedAtRef.current = Date.now();
            const force = forceNextRef.current || due;
            forceNextRef.current = false;
            applySync(app, await loop.push(force));
          } catch (error) {
            lastError.current = "sync";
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
      const reload = useCallback(() => {
        if (iframeRef.current === null) return;
        loopRef.current?.sync.reset();
        appRef.current = null;
        fittedRef.current = false;
        framedWatchRef.current?.dispose();
        framedWatchRef.current = null;
        workflowFileChecker.clear();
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
      if (sessionId === void 0 || sessionId === null) {
        return h(
          "div",
          { className: "dsh-comfyui-panel" },
          h("div", { className: "dsh-comfyui-notice" }, t("noSession"))
        );
      }
      const navigate = (next, promptId = "") => {
        if (compact && assistantOpen) onToggleAssistant();
        if (next === "latest-run" && page !== next) setOutputTarget({ sessionId, promptId });
        setPage(next);
        if (next === "canvas") canvasButton.current?.focus();
      };
      return h(
        React.Fragment,
        null,
        h(TopBar, {
          stats,
          settingsDirty,
          syncAlert: !editingWindow ? t("viewOnly") : status === "syncing" ? t("syncPending") : "",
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
          approvalPending,
          reviewPending,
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
              src: panelUrl,
              allow: "clipboard-read; clipboard-write; fullscreen",
              onLoad: () => {
                review.clear();
                loopRef.current?.sync.reset();
                forceNextRef.current = true;
                appRef.current = null;
                fittedRef.current = false;
                framedWatchRef.current?.dispose();
                framedWatchRef.current = null;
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
          page === "latest-run" ? h(OutputsPage, {
            key: sessionId,
            sessionId,
            t,
            onDraft,
            initialPromptId: outputTarget?.sessionId === sessionId ? outputTarget.promptId : "",
            onCanvas: () => navigate("canvas"),
            canDelete: service?.deletable === true
          }) : null,
          ["library", "civitai", "inputs", "models"].includes(page) ? h(LibraryPage, {
            key: `${sessionId}:${frameKey}:${page}`,
            page,
            sessionId,
            t,
            start: libraryStart,
            serverReady,
            canvasName: stats.name,
            discovery,
            onDraft,
            canDelete: service?.deletable === true,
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
                signal: options?.signal,
                sync: async () => (await pushNow(true)).hostRevision != null,
                failure: t("tabFailed")
              });
              if (opened.preserved) setNotice({ text: t("draftKept") });
              setPage((current) => current === page ? "canvas" : current);
            },
            addMedia: async ({ name, kind = "image" }) => {
              const target = mediaNodeTarget(kind);
              const app = readApp();
              if (!app) throw new Error(t("editorNeeded"));
              await refreshNodeDefs(app);
              const bounds = nodeBounds(app.rootGraph ?? app.graph);
              const pos = bounds ? [bounds.maxX + 80, bounds.minY] : [0, 0];
              try {
                await applyEdits(app, [{ op: "add_node", type: target.type, widgets: { [target.widget]: name }, pos }], {
                  liteGraph: iframeRef.current?.contentWindow?.LiteGraph,
                  sync: async () => (await pushNow(true)).hostRevision ?? null,
                  onApplied: (_, ids) => {
                    const node = findNode(app.rootGraph ?? app.graph, ids.values().next().value);
                    const values = node?.widgets?.find((widget) => widget.name === target.widget)?.options?.values;
                    if (Array.isArray(values) && !values.includes(name)) values.push(name);
                    flashNodes(app, ids);
                  }
                });
              } catch (failure) {
                const message2 = failure instanceof Error ? failure.message : String(failure);
                if (/Unknown node type/i.test(message2)) {
                  throw new Error(t("mediaNodeMissing").replace("{{type}}", () => target.type));
                }
                if (/graph is not ready/i.test(message2)) throw new Error(t("editorNeeded"));
                throw failure;
              }
              await frameLoadedGraph(app).catch(() => {
              });
              setPage((current) => current === page ? "canvas" : current);
            }
          }) : null
        )
      );
    }
    return ComfyPanel;
  }

  // client/icons.js
  function createIcons({ h }) {
    const symbols = {
      canvas: "M4 3h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM15 14h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1ZM10 6.5h4a3.5 3.5 0 0 1 3.5 3.5v4",
      library: "M3 7V5a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Zm0 3h18",
      civitai: "M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0ZM16 8l-2.3 5.7L8 16l2.3-5.7Z",
      inputs: "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM3 17l5-5 4 4 4-5 5 5M10 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0Z",
      "latest-run": "M3 12a9 9 0 1 0 2.6-6.4L3 8m0-5v5h5m4-1v5l3.5 2",
      models: "M12 2 3 7v10l9 5 9-5V7ZM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5",
      server: "M3 6h5m4 0h9M3 12h10m4 0h4M3 18h3m4 0h11M12 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm5 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm-7 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z",
      assistant: "M5 3.5h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2ZM15 4v16",
      copy: "M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1ZM15 9V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h3",
      refresh: "M20 11a8 8 0 0 0-14.9-3M4 5v4h4M4 13a8 8 0 0 0 14.9 3M20 19v-4h-4",
      check: "m5 12 4.5 4.5L19 7",
      external: "M14 4h6v6m0-6-9 9m-1-8H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-4",
      back: "M14.5 5 7.5 12l7 7",
      right: "m9 5 7 7-7 7",
      down: "m5 9 7 7 7-7",
      send: "M21 3 3 10.5l7 3.5 3.5 7L21 3Zm0 0L10 14",
      upload: "M12 16V3M7 8l5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4",
      search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6",
      clear: "M6 6l12 12M18 6 6 18",
      save: "M4 3h12l5 5v13H3V3Zm4 0v6h8V3M7 21v-8h10v8",
      trash: "M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m2 0v14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V6h12ZM10 10v6m4-6v6",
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
    return { icon, PanelIcon };
  }

  // client/i18n.js
  var en = {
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
    flowNameAsc: "Name A\u2013Z",
    flowNameDesc: "Name Z\u2013A",
    flowPath: "Folder",
    flowFolders: "All folders",
    flowLoaded: "Loaded",
    flowAll: "All formats",
    flowReady: "Previewable",
    flowFilter: "Filter loaded workflows",
    flowResults: "Results for \u201C{{query}}\u201D",
    flowReset: "Reset filters",
    flowRefresh: "Refresh workflows",
    flowNoResults: "No workflows found. Try fewer keywords or a different model name.",
    flowNoneLoaded: "No loaded workflows match this filter.",
    flowAccess: "Civitai requires access. Sign in on Civitai to download the file, then import it here.",
    flowOffline: "Could not reach Civitai. Retry or import a local file.",
    flowSlow: "Civitai is limiting requests. Please try again later.",
    flowSaveHint: "Choose a new name. Existing files are never overwritten.",
    flowDraft: "Open as draft",
    flowCopyHint: "Open a copy to edit in a separate tab without changing the saved file.",
    flowNodeTypes: "Node types",
    inputTitle: "Input media",
    outputTitle: "Run outputs",
    modelTitle: "Installed models",
    serverTitle: "Server settings",
    serverIntro: "Connection, startup, and asset folders for the ComfyUI server.",
    outputIntro: "Preview and download results, or copy any media to Inputs.",
    directories: "Startup settings",
    serverControls: "Connection",
    graphDetails: "Workflow details",
    diagnostics: "Diagnostics",
    storagePaths: "Asset folders",
    copyDiagnostics: "Copy diagnostics",
    diagnosticsManual: "Clipboard unavailable. Select and copy the report below.",
    serverLogPath: "Log file",
    processor: "Processing",
    serverRequired: "Enter a ComfyUI directory to save.",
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
    canvasHint: "Checks nodes, supported model loaders and input images. Other requirements can still affect a run.",
    local: "Workflows",
    discover: "Civitai",
    inputs: "Inputs",
    outputs: "Outputs",
    models: "Models",
    discoverIntro: "Explore public workflows from Civitai. Read the author\u2019s notes and check dependencies before opening a workflow.",
    authorNotes: "Author\u2019s description",
    findLocal: "Filter workflows",
    findOnline: "Search Civitai workflows",
    search: "Search",
    filterFiles: "Filter filenames",
    filterPage: "Filter files on this page",
    selectFile: "Import JSON / ZIP",
    checkCanvas: "Check current canvas",
    inputKindLabel: "Input media type",
    inputKindImage: "Images",
    inputKindVideo: "Videos",
    inputKindAudio: "Audio",
    uploadImage: "Upload image",
    uploadVideo: "Upload video",
    uploadAudio: "Upload audio",
    uploadHintImage: "PNG, JPEG or WebP \xB7 up to 20 MB",
    uploadHintVideo: "MP4, WebM, MKV, MOV or AVI \xB7 up to 100 MB",
    uploadHintAudio: "MP3, WAV, OGG, FLAC, M4A or AAC \xB7 up to 50 MB",
    fileLimit: "Choose a workflow up to 12 MB, an image up to 20 MB, a video up to 100 MB, or audio up to 50 MB.",
    workflowChanged: "The file changed after preview. Review the updated workflow before opening it.",
    imageFormat: "Choose a PNG, JPEG or WebP image.",
    videoFormat: "Choose an MP4, WebM, MKV, MOV or AVI video.",
    audioFormat: "Choose an MP3, WAV, OGG, FLAC, M4A or AAC audio file.",
    mediaPreview: "Preview",
    mediaClose: "Close preview",
    mediaFailed: "Preview unavailable",
    mediaPlaybackFailed: "Could not play this file. Open the original instead.",
    mediaOpen: "Open original",
    mediaImage: "Image",
    mediaVideo: "Video",
    mediaAudio: "Audio",
    mediaFile: "File",
    mediaAudioStage: "Audio has no image. Use the player to listen.",
    mediaUploading: "Uploading file\u2026",
    mediaDetails: "Run details",
    mediaSource: "Run",
    mediaInstalled: "Installed",
    mediaActual: "Actual size",
    mediaFit: "Fit to window",
    emptyModels: "No models installed in this category.",
    emptyModelsPath: "Expected under models/{{folder}} on the connected ComfyUI.",
    emptyLocal: "No files in workflows/ yet. Save the current canvas or import a workflow.",
    saveCanvas: "Save current canvas",
    clearFilter: "Clear filter",
    uploaded: "Uploaded",
    uploadKept: "Existing file kept",
    uploadCopy: "Saved as a copy",
    showInput: "Show upload",
    localFolder: "Files in the connected ComfyUI workflows/ folder",
    emptyInputImage: "Upload a PNG, JPEG or WebP image, or copy a result from Outputs.",
    emptyInputVideo: "Upload an MP4, WebM, MKV, MOV or AVI video, or copy a result from Outputs.",
    emptyInputAudio: "Upload an MP3, WAV, OGG, FLAC, M4A or AAC audio file, or copy a result from Outputs.",
    emptyInputImageTitle: "No input images yet",
    emptyInputVideoTitle: "No input videos yet",
    emptyInputAudioTitle: "No input audio files yet",
    emptyModelsTitle: "No models installed",
    noMatches: "No matches. Try a different search.",
    noMatchesTitle: "No matches found",
    noPageMatches: "No files on this page match the filter.",
    moreResults: "Load more",
    sourcePage: "Source",
    byDownloads: "Most downloaded",
    byRating: "Highest rated",
    byDate: "Newest",
    sortBy: "Sort by",
    downloads: "downloads",
    checkFlow: "Preview",
    backList: "Back to results",
    checkClear: "No missing dependencies detected",
    checkMissing: "Missing dependencies",
    checkUnknown: "Some dependencies could not be verified",
    missingImages: "Missing input images",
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
    copyingImage: "Copying image to Inputs\u2026",
    copyingVideo: "Copying video to Inputs\u2026",
    copyingAudio: "Copying audio to Inputs\u2026",
    addMedia: "Add to canvas",
    copyName: "Copy name",
    copiedName: "Copied",
    modelRefresh: "Refresh models",
    pickFolder: "Model category",
    deleteFile: "Delete file",
    confirmDeleteFile: 'Permanently delete "{{name}}" from disk? This cannot be undone.',
    inputHint: "Choose an image, video or audio file and add it to the canvas, or copy a result from Outputs.",
    modelHint: "Installed on the connected ComfyUI server.",
    mediaNodeMissing: "The ComfyUI node {{type}} is not available. Install the node pack or refresh node definitions, then retry.",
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
    reviewCount: "Assistant edits ({{n}})",
    reviewLocate: "Show on canvas",
    reviewLocateShort: "Locate",
    reviewOpen: "Review edits",
    reviewUndoBatch: "Undo edit",
    reviewKeep: "Keep",
    reviewUndo: "Undo turn",
    reviewCopy: "Open original copy",
    reviewUndoConfirm: "Restore the canvas to before these assistant edits? Saved files and outputs are unchanged.",
    reviewConfirmUndo: "Confirm undo",
    reviewCancel: "Cancel",
    reviewKept: "Edits kept on the canvas.",
    reviewUndone: "Canvas restored to before the assistant edits.",
    reviewCopied: "Opened the previous canvas in a new tab.",
    reviewConflict: "The tab or canvas changed. Undo is blocked to protect your work. Open a copy of the previous canvas instead.",
    reviewTab: "Return to the edited tab to locate this node.",
    reviewMissing: "Cannot locate the node. Check the root canvas.",
    reviewWait: "Review actions are available when the assistant finishes.",
    reviewBusy: "The edit is no longer available or the editor is busy.",
    reviewUnavailable: "Cannot display the latest edits. Check the canvas.",
    reviewUndoFailed: "Could not verify the restored canvas. Check it before editing again.",
    reviewCopyFailed: "Could not verify the copy. Check the tabs before trying again.",
    reviewNoSync: "Could not confirm editing access. Check the connection and try again.",
    reviewSyncFailed: "The canvas may have changed, but sync was not confirmed. Check it before continuing.",
    review_add: "Added",
    review_remove: "Removed",
    review_widget: "Parameter",
    review_connect: "Connected",
    review_disconnect: "Disconnected",
    review_title: "Title",
    review_mode: "Mode",
    review_position: "Position",
    review_size: "Size",
    review_groupAdd: "Group added",
    review_groupRemove: "Group removed",
    review_groupUpdate: "Group changed",
    syncedAt: "synced {{time}}",
    syncPending: "syncing\u2026",
    notRunning: "ComfyUI is not running",
    remoteUnavailable: "Can\u2019t connect to the remote ComfyUI server",
    barDisconnected: "Disconnected",
    serverAddressHint: "Already running on another port or host? Set upstream in your DSH profile\u2019s cordis.patch.yml.",
    addressTitle: "ComfyUI server address",
    addressTest: "Test connection",
    addressDefault: "Use default",
    addressSave: "Save and reconnect",
    addressFrontend: "Frontend",
    addressTrust: "I trust this server and its custom nodes. Their scripts can access my signed-in DSH session.",
    addressConfirm: "Switch servers for this profile and reload open panels? Save your workflow first. Unsaved changes may be lost and a server started by the panel may stop.",
    addressInvalid: "Enter an HTTP or HTTPS address without credentials, query or fragment.",
    addressInvalidResponse: "The server did not return valid ComfyUI system information.",
    addressOffline: "Could not reach ComfyUI. Check the address and server status.",
    addressLocked: "This profile only allows testing here. Manage the address in the DSH profile.",
    addressFailed: "Could not save the address. Check the DSH profile for overrides.",
    addressUnknown: "Save status unknown. Refresh the page to check the active address.",
    addressStale: "Another change is in progress or the server changed. Refresh before retrying.",
    notRunningHint: "The canvas opens automatically after startup.",
    notRunningPick: "Start ComfyUI yourself, or enter its folder in Settings and choose Save and start.",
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
    bridgeUnavailable: "ComfyUI did not expose its editor API. Check that the editor loads through the DSH proxy.",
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
    runEmptyTitle: "No runs yet",
    runEmptyHint: "Run a workflow on the canvas or ask the assistant to run it. This session\u2019s results will appear here.",
    runDiagnose: "Ask why this run failed",
    runDiagnoseDraft: "Check the failure details for this ComfyUI run. Explain what went wrong and suggest the smallest fix. The canvas may have changed. Do not edit or rerun anything.",
    runReview: "Ask about this image",
    runReviewDraft: "Look at this output image. Suggest one change to try next and explain its likely effect. The canvas may have changed. Do not edit or rerun anything.",
    runNewest: "Latest run",
    runCanvas: "Go to canvas",
    runActive: "Workflow running",
    runCompleted: "Run completed",
    runCancelled: "Run cancelled",
    runLost: "ComfyUI no longer confirms this run",
    runUnknown: "Run status unavailable",
    runChecking: "Checking this run with ComfyUI\u2026",
    runUnreachable: "ComfyUI is not answering. Still checking\u2026",
    runMissing: "Waiting for ComfyUI to confirm this run\u2026",
    runNoImages: "No files saved for this run",
    runOverrides: "Temporary overrides: {{fields}}. The canvas and PNG workflow metadata were not changed.",
    runMore: "More outputs",
    runPrevious: "Previous page",
    runHistory: "Runs in this session",
    runLatest: "Follow latest",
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
    serverDirHelp: "Path on the DSH host; for Windows portable builds choose the folder you extracted.",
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
    dockStop: "Stop assistant response",
    dockStopFailed: "Could not stop the response. Try again.",
    dockDismiss: "Dismiss",
    dockPreview: "Preview image",
    dockImageError: "Image unavailable",
    dockRemove: "Remove attachment",
    dockAttachmentError: "Paste a non-empty UTF-8 text, Markdown or JSON file. Upload images in Inputs.",
    dockLimit: "Message and attachments must fit within 4,000 characters.",
    dockCommandFile: "Remove attachments before running a command.",
    dockQueueEdit: "Edit",
    dockQueueSteer: "Steer",
    dockQueueRemove: "Remove",
    dockQueueFailed: "The queued message could not be updated.",
    dockSendQueue: "Queue message",
    dockSendSteer: "Steer message",
    dockSendDefault: "Send message",
    dockSending: "Sending message",
    steerQueuePlaceholder: "Cmd/Ctrl+Enter steers all queued messages",
    queueSteerFailed: "Steering failed. Try again.",
    dockTool: "Tool",
    dockOverrides: "Temporary changes",
    dockError: "Error",
    dockDetails: "Details",
    toolTitleBash: "Bash",
    toolTitlePwsh: "Pwsh",
    toolTitleRead: "Read",
    toolTitleReadImage: "Read image",
    toolTitleWrite: "Write",
    toolTitleEdit: "Edit",
    toolTitleGrep: "Grep",
    toolTitleGlob: "Glob",
    toolTitleWebSearch: "Search",
    toolTitleFetch: "Fetch",
    toolTitleCode: "Code",
    dockEmpty: "Ask about ComfyUI or describe what you want to create.",
    dockSuggestHint: "Choose a question to edit before sending.",
    suggestConnect: "Check the ComfyUI connection",
    draftConnect: "Check the ComfyUI connection status and explain what I should do next. Do not start a service or change any settings.",
    suggestBrowse: "Help me choose a workflow",
    draftBrowse: "List the saved ComfyUI workflows and suggest a starting point based on their names. Ask about my goal if needed. Do not open or run anything.",
    suggestExplain: "Explain this workflow",
    draftExplain: "Walk me through the current workflow from inputs to outputs. Which nodes control the result? Do not change or run it.",
    suggestCheck: "Check for missing dependencies",
    draftCheckCanvas: "Check the current workflow for missing nodes, models and input images. Suggest available alternatives without editing, downloading or running anything.",
    suggestTune: "Find a parameter to try first",
    draftTune: "Which parameter in this workflow would you try changing first? Name the node, its current value and the expected effect. Do not edit or run anything.",
    dockSendHint: "Enter follows the busy-Enter setting \xB7 Ctrl/Cmd+Enter sends the other way \xB7 Shift+Enter for a new line",
    readingGraph: "Reading workflow",
    readGraph: "Read workflow",
    editingGraph: "Editing workflow",
    editedGraph: "Updated workflow",
    searchingLibrary: "Searching inputs and models",
    searchedLibrary: "Searched inputs and models",
    inspectingMedia: "Inspecting media",
    inspectedMedia: "Inspected media",
    editedNodes: "Edited nodes \xB7 {{n}}",
    appliedChanges: "Applied changes \xB7 {{n}}",
    editFailed: "Edit failed",
    editPartial: "Some edits failed",
    editRestored: "Edit failed \xB7 workflow restored",
    editRestoreFailed: "Edit and restore failed",
    editSyncFailed: "Could not sync edits",
    unknownOutcome: "Outcome unknown \xB7 check before retrying",
    generatingImage: "Generating image",
    runReturned: "Generation request processed",
    imageQueued: "Generation queued",
    imageComplete: "Image generation complete",
    runStopped: "Generation cancelled",
    runWaitExpired: "Wait timed out \xB7 check progress",
    checkingRun: "Checking progress",
    checkedRun: "Checked progress",
    readingOutputs: "Reading outputs",
    readOutputs: "Read outputs",
    takingShot: "Capturing canvas",
    tookShot: "Captured canvas",
    readingNodes: "Reading node details",
    readNodes: "Read node details",
    cancellingRun: "Requesting cancellation",
    cancelReturned: "Cancellation request processed",
    savingGraph: "Saving workflow",
    savedGraph: "Saved workflow",
    openingGraph: "Opening workflow",
    openedGraph: "Opened workflow",
    listingGraphs: "Listing workflows",
    listedGraphs: "Listed workflows",
    checkingGraph: "Checking workflow",
    checkedGraph: "Checked workflow",
    switchingGraph: "Switching workflow",
    switchedGraph: "Switched workflow",
    closingGraph: "Closing workflow",
    closedGraph: "Closed workflow",
    exportingGraph: "Exporting workflow",
    exportedGraph: "Exported workflow",
    importingGraph: "Importing workflow",
    importedGraph: "Imported workflow",
    assistantNewConfirm: "Starting a new conversation clears your unsent draft. The canvas stays unchanged. Continue?",
    assistantPlaceholder: "Ask a question or describe a change",
    assistantSend: "Send message",
    assistantSending: "Sending\u2026",
    assistantFailed: "The assistant did not answer",
    assistantClosed: "The editor is still opening.",
    assistantSessionChanged: "The desk session changed. Send the draft when ready.",
    assistantOtherSession: "The active session changed elsewhere. Your edits are still here.",
    assistantSwitch: "Switch session",
    assistantSwitchConfirm: "Switch to the active session? Unsaved edits and drafts in this tab may be lost.",
    sectionAdd: "Add",
    sectionCommands: "Commands",
    sectionSkills: "Skills",
    menuUserOnly: "user-only",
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
    effort: "Effort",
    effortDefault: "Default",
    modelMenuAria: "Model and reasoning effort",
    modelSearch: "Search models\u2026",
    searchClear: "Clear search",
    modelSearchEmpty: "No matching models.",
    modelTriggerFallback: "Select model",
    modelEmpty: "No models available.",
    effortEmpty: "This model provides no reasoning effort levels.",
    modelTriggerAria: "Select model, current {{model}}",
    modelTriggerAriaEffort: "Select model, current {{model}}, reasoning effort {{effort}}",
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
    close: "Close",
    optionFailed: "Could not change it",
    optionsFailed: "The choices could not be read",
    optionsEmpty: "Nothing to choose here",
    slashLoading: "Loading\u2026",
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
    approvalTitle: "Approval required",
    approvalOpen: "Waiting for approval",
    approvalEscalation: "Allow {{tool}} to run?",
    approvalAllow: "Allow once",
    approvalReject: "Reject",
    approvalSent: "Decision sent",
    approvalUnavailable: "Could not send the decision. Try again.",
    approvalHint: "Review the tool and arguments before allowing.",
    approvalNoArgs: "Arguments are unavailable here. Check the original request before allowing.",
    runInterruptedAssistantRunning: "Run interrupted \u2014 assistant is still running",
    stopAssistantToo: "Stop assistant",
    civitaiLoginTitle: "Sign in to Civitai to download this workflow",
    openSourcePage: "Open source page",
    importLocalFile: "Import local file",
    civitaiKeySummary: "How to enable direct preflight with CIVITAI_API_KEY",
    civitaiKeyHelp: "Set CIVITAI_API_KEY in your DSH environment before starting DSH to download login-gated Civitai workflows directly.",
    flowPeriod: "Ranking period",
    flowDay: "Today",
    flowWeek: "This week",
    flowMonth: "This month",
    flowYear: "This year",
    flowAllTime: "All time",
    tokens: "{{count}} tokens",
    dockThink: "Think",
    dockContextInjection: "Context injection",
    dockContextRecall: "Session recall",
    dockLoadOlder: "Load earlier",
    dockLoadingOlder: "Loading\u2026",
    assistantThinking: "Thinking\u2026",
    assistantWorking: "Working",
    assistantQueued: "Queued",
    assistantSteering: "Steering\u2026",
    assistantSteerUnavailable: "Only available while the assistant is running",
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
  var zh = {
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
    flowNameAsc: "\u540D\u79F0\u5347\u5E8F",
    flowNameDesc: "\u540D\u79F0\u964D\u5E8F",
    flowPath: "\u6309\u6587\u4EF6\u5939",
    flowFolders: "\u5168\u90E8\u6587\u4EF6\u5939",
    flowLoaded: "\u5DF2\u52A0\u8F7D",
    flowAll: "\u5168\u90E8\u683C\u5F0F",
    flowReady: "\u53EF\u9884\u89C8",
    flowFilter: "\u7B5B\u9009\u5DF2\u52A0\u8F7D\u7684\u5DE5\u4F5C\u6D41",
    flowResults: "\u201C{{query}}\u201D\u7684\u641C\u7D22\u7ED3\u679C",
    flowReset: "\u91CD\u7F6E\u7B5B\u9009",
    flowRefresh: "\u5237\u65B0\u5DE5\u4F5C\u6D41",
    flowNoResults: "\u6CA1\u6709\u627E\u5230\u5DE5\u4F5C\u6D41\u3002\u8BD5\u8BD5\u66F4\u77ED\u7684\u5173\u952E\u8BCD\u6216\u5176\u4ED6\u6A21\u578B\u540D\u79F0\u3002",
    flowNoneLoaded: "\u5DF2\u52A0\u8F7D\u7684\u5DE5\u4F5C\u6D41\u4E2D\u6CA1\u6709\u7B26\u5408\u7B5B\u9009\u6761\u4EF6\u7684\u7ED3\u679C\u3002",
    flowAccess: "Civitai \u9700\u8981\u6388\u6743\u3002\u53EF\u767B\u5F55 Civitai \u4E0B\u8F7D\u6587\u4EF6\uFF0C\u518D\u4ECE\u672C\u5730\u5BFC\u5165\u3002",
    flowOffline: "\u6682\u65F6\u65E0\u6CD5\u8FDE\u63A5 Civitai\u3002\u8BF7\u91CD\u8BD5\u6216\u4ECE\u672C\u5730\u5BFC\u5165\u6587\u4EF6\u3002",
    flowSlow: "Civitai \u8BF7\u6C42\u8FC7\u4E8E\u9891\u7E41\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002",
    flowSaveHint: "\u8BF7\u4F7F\u7528\u65B0\u540D\u79F0\uFF0C\u5DF2\u6709\u6587\u4EF6\u4E0D\u4F1A\u88AB\u8986\u76D6\u3002",
    flowDraft: "\u4F5C\u4E3A\u8349\u7A3F\u6253\u5F00",
    flowCopyHint: "\u6253\u5F00\u526F\u672C\u53EF\u5728\u65B0\u6807\u7B7E\u4E2D\u7F16\u8F91\uFF0C\u539F\u6587\u4EF6\u4FDD\u6301\u4E0D\u53D8\u3002",
    flowNodeTypes: "\u8282\u70B9\u7C7B\u578B",
    inputTitle: "\u8F93\u5165\u7D20\u6750",
    outputTitle: "\u8FD0\u884C\u8F93\u51FA",
    modelTitle: "\u5DF2\u5B89\u88C5\u6A21\u578B",
    serverTitle: "\u670D\u52A1\u8BBE\u7F6E",
    serverIntro: "\u7BA1\u7406 ComfyUI \u7684\u8FDE\u63A5\u72B6\u6001\u3001\u542F\u52A8\u65B9\u5F0F\u548C\u7D20\u6750\u76EE\u5F55\u3002",
    outputIntro: "\u9884\u89C8\u548C\u4E0B\u8F7D\u8FD0\u884C\u7ED3\u679C\uFF0C\u6216\u5C06\u4EFB\u610F\u7D20\u6750\u590D\u5236\u5230\u8F93\u5165\u76EE\u5F55\u3002",
    directories: "\u542F\u52A8\u914D\u7F6E",
    serverControls: "\u5F53\u524D\u8FDE\u63A5",
    graphDetails: "\u5DE5\u4F5C\u6D41\u8BE6\u60C5",
    diagnostics: "\u8BCA\u65AD\u4FE1\u606F",
    storagePaths: "\u7D20\u6750\u76EE\u5F55",
    copyDiagnostics: "\u590D\u5236\u8BCA\u65AD\u4FE1\u606F",
    diagnosticsManual: "\u65E0\u6CD5\u8BBF\u95EE\u526A\u8D34\u677F\uFF0C\u8BF7\u9009\u4E2D\u4E0B\u65B9\u62A5\u544A\u624B\u52A8\u590D\u5236\u3002",
    serverLogPath: "\u65E5\u5FD7\u6587\u4EF6",
    processor: "\u8BA1\u7B97\u65B9\u5F0F",
    serverRequired: "\u586B\u5199 ComfyUI \u76EE\u5F55\u540E\u5373\u53EF\u4FDD\u5B58\u3002",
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
    canvasHint: "\u68C0\u67E5\u8282\u70B9\u3001\u652F\u6301\u7684\u6A21\u578B\u52A0\u8F7D\u5668\u548C\u8F93\u5165\u56FE\u7247\u3002\u5B9E\u9645\u8FD0\u884C\u4ECD\u53EF\u80FD\u53D7\u5176\u4ED6\u4F9D\u8D56\u3001\u663E\u5B58\u7B49\u56E0\u7D20\u5F71\u54CD\u3002",
    local: "\u5DE5\u4F5C\u6D41",
    discover: "Civitai",
    inputs: "\u8F93\u5165",
    outputs: "\u8F93\u51FA",
    models: "\u6A21\u578B",
    discoverIntro: "\u6D4F\u89C8 Civitai \u4E0A\u7684\u516C\u5F00\u5DE5\u4F5C\u6D41\u3002\u5148\u770B\u4F5C\u8005\u4ECB\u7ECD\uFF0C\u518D\u9884\u68C0\u6240\u9700\u7684\u8282\u70B9\u548C\u6A21\u578B\u3002",
    authorNotes: "\u4F5C\u8005\u4ECB\u7ECD",
    findLocal: "\u7B5B\u9009\u672C\u5730\u5DE5\u4F5C\u6D41",
    findOnline: "\u641C\u7D22 Civitai \u5DE5\u4F5C\u6D41",
    search: "\u641C\u7D22",
    filterFiles: "\u6309\u6587\u4EF6\u540D\u7B5B\u9009",
    filterPage: "\u7B5B\u9009\u5F53\u524D\u9875\u6587\u4EF6",
    selectFile: "\u5BFC\u5165 JSON / ZIP",
    checkCanvas: "\u68C0\u67E5\u5F53\u524D\u753B\u5E03",
    inputKindLabel: "\u8F93\u5165\u7D20\u6750\u7C7B\u578B",
    inputKindImage: "\u56FE\u7247",
    inputKindVideo: "\u89C6\u9891",
    inputKindAudio: "\u97F3\u9891",
    uploadImage: "\u4E0A\u4F20\u56FE\u7247",
    uploadVideo: "\u4E0A\u4F20\u89C6\u9891",
    uploadAudio: "\u4E0A\u4F20\u97F3\u9891",
    uploadHintImage: "PNG\u3001JPEG \u6216 WebP \xB7 \u6700\u5927 20 MB",
    uploadHintVideo: "MP4\u3001WebM\u3001MKV\u3001MOV \u6216 AVI \xB7 \u6700\u5927 100 MB",
    uploadHintAudio: "MP3\u3001WAV\u3001OGG\u3001FLAC\u3001M4A \u6216 AAC \xB7 \u6700\u5927 50 MB",
    fileLimit: "\u5DE5\u4F5C\u6D41\u6700\u5927 12 MB\uFF0C\u56FE\u7247\u6700\u5927 20 MB\uFF0C\u89C6\u9891\u6700\u5927 100 MB\uFF0C\u97F3\u9891\u6700\u5927 50 MB\u3002",
    workflowChanged: "\u6587\u4EF6\u5728\u9884\u68C0\u540E\u6709\u53D8\u66F4\uFF0C\u5DF2\u66F4\u65B0\u9884\u68C0\u7ED3\u679C\u3002\u8BF7\u786E\u8BA4\u540E\u518D\u6B21\u6253\u5F00\u3002",
    imageFormat: "\u8BF7\u9009\u62E9 PNG\u3001JPEG \u6216 WebP \u56FE\u7247\u3002",
    videoFormat: "\u8BF7\u9009\u62E9 MP4\u3001WebM\u3001MKV\u3001MOV \u6216 AVI \u89C6\u9891\u3002",
    audioFormat: "\u8BF7\u9009\u62E9 MP3\u3001WAV\u3001OGG\u3001FLAC\u3001M4A \u6216 AAC \u97F3\u9891\u3002",
    mediaPreview: "\u9884\u89C8",
    mediaClose: "\u5173\u95ED\u9884\u89C8",
    mediaFailed: "\u65E0\u6CD5\u9884\u89C8",
    mediaPlaybackFailed: "\u65E0\u6CD5\u64AD\u653E\u8FD9\u4E2A\u6587\u4EF6\uFF0C\u8BF7\u6253\u5F00\u539F\u6587\u4EF6\u3002",
    mediaOpen: "\u6253\u5F00\u539F\u6587\u4EF6",
    mediaImage: "\u56FE\u7247",
    mediaVideo: "\u89C6\u9891",
    mediaAudio: "\u97F3\u9891",
    mediaFile: "\u6587\u4EF6",
    mediaAudioStage: "\u97F3\u9891\u6CA1\u6709\u753B\u9762\uFF0C\u8BF7\u4F7F\u7528\u64AD\u653E\u5668\u6536\u542C\u3002",
    mediaUploading: "\u6B63\u5728\u4E0A\u4F20\u6587\u4EF6\u2026",
    mediaDetails: "\u8FD0\u884C\u8BE6\u60C5",
    mediaSource: "\u6765\u6E90\u4EFB\u52A1",
    mediaInstalled: "\u5DF2\u5B89\u88C5",
    mediaActual: "\u539F\u59CB\u5C3A\u5BF8",
    mediaFit: "\u9002\u5E94\u7A97\u53E3",
    emptyModels: "\u6B64\u5206\u7C7B\u4E0B\u8FD8\u6CA1\u6709\u5B89\u88C5\u6A21\u578B\u3002",
    emptyModelsPath: "\u53EF\u5728\u5DF2\u8FDE\u63A5\u7684 ComfyUI \u7684 models/{{folder}} \u4E0B\u67E5\u770B\u3002",
    emptyLocal: "workflows/ \u76EE\u5F55\u91CC\u8FD8\u6CA1\u6709\u6587\u4EF6\u3002\u53EF\u4EE5\u4FDD\u5B58\u5F53\u524D\u753B\u5E03\uFF0C\u6216\u5BFC\u5165\u5DE5\u4F5C\u6D41\u3002",
    saveCanvas: "\u4FDD\u5B58\u5F53\u524D\u753B\u5E03",
    clearFilter: "\u6E05\u9664\u7B5B\u9009",
    uploaded: "\u5DF2\u4E0A\u4F20",
    uploadKept: "\u672A\u91CD\u590D\u4FDD\u5B58\uFF0C\u6CBF\u7528\u5DF2\u6709\u6587\u4EF6",
    uploadCopy: "\u5DF2\u53E6\u5B58\u4E3A\u526F\u672C",
    showInput: "\u67E5\u770B\u4E0A\u4F20",
    localFolder: "\u5F53\u524D ComfyUI \u8FDE\u63A5\u4E0B\u7684 workflows/ \u76EE\u5F55",
    emptyInputImage: "\u4E0A\u4F20 PNG\u3001JPEG \u6216 WebP \u56FE\u7247\uFF0C\u4E5F\u53EF\u4EE5\u4ECE\u300C\u8F93\u51FA\u300D\u590D\u5236\u7ED3\u679C\u3002",
    emptyInputVideo: "\u4E0A\u4F20 MP4\u3001WebM\u3001MKV\u3001MOV \u6216 AVI \u89C6\u9891\uFF0C\u4E5F\u53EF\u4EE5\u4ECE\u300C\u8F93\u51FA\u300D\u590D\u5236\u7ED3\u679C\u3002",
    emptyInputAudio: "\u4E0A\u4F20 MP3\u3001WAV\u3001OGG\u3001FLAC\u3001M4A \u6216 AAC \u97F3\u9891\uFF0C\u4E5F\u53EF\u4EE5\u4ECE\u300C\u8F93\u51FA\u300D\u590D\u5236\u7ED3\u679C\u3002",
    emptyInputImageTitle: "\u8FD8\u6CA1\u6709\u8F93\u5165\u56FE\u7247",
    emptyInputVideoTitle: "\u8FD8\u6CA1\u6709\u8F93\u5165\u89C6\u9891",
    emptyInputAudioTitle: "\u8FD8\u6CA1\u6709\u8F93\u5165\u97F3\u9891",
    emptyModelsTitle: "\u6B64\u5206\u7C7B\u4E0B\u6682\u65E0\u6A21\u578B",
    noMatches: "\u6CA1\u6709\u5339\u914D\u7ED3\u679C\uFF0C\u8BD5\u8BD5\u5176\u4ED6\u5173\u952E\u8BCD\u3002",
    noMatchesTitle: "\u6CA1\u6709\u627E\u5230\u5339\u914D\u7ED3\u679C",
    noPageMatches: "\u5F53\u524D\u9875\u6CA1\u6709\u5339\u914D\u7684\u6587\u4EF6\u3002",
    moreResults: "\u52A0\u8F7D\u66F4\u591A",
    sourcePage: "\u539F\u9875",
    byDownloads: "\u4E0B\u8F7D\u6700\u591A",
    byRating: "\u8BC4\u5206\u6700\u9AD8",
    byDate: "\u6700\u65B0\u53D1\u5E03",
    sortBy: "\u6392\u5E8F\u65B9\u5F0F",
    downloads: "\u6B21\u4E0B\u8F7D",
    checkFlow: "\u9884\u68C0",
    backList: "\u8FD4\u56DE\u5217\u8868",
    checkClear: "\u672A\u53D1\u73B0\u7F3A\u5931\u7684\u4F9D\u8D56",
    checkMissing: "\u7F3A\u5C11\u4F9D\u8D56",
    checkUnknown: "\u90E8\u5206\u4F9D\u8D56\u65E0\u6CD5\u786E\u8BA4",
    missingImages: "\u7F3A\u5C11\u8F93\u5165\u56FE\u7247",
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
    hiddenInput: "\u5F53\u524D\u7B5B\u9009\u5DF2\u9690\u85CF\u8FD9\u4E2A\u6587\u4EF6",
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
    copyingImage: "\u6B63\u5728\u590D\u5236\u56FE\u7247\u5230\u8F93\u5165\u2026",
    copyingVideo: "\u6B63\u5728\u590D\u5236\u89C6\u9891\u5230\u8F93\u5165\u2026",
    copyingAudio: "\u6B63\u5728\u590D\u5236\u97F3\u9891\u5230\u8F93\u5165\u2026",
    addMedia: "\u6DFB\u52A0\u5230\u753B\u5E03",
    copyName: "\u590D\u5236\u540D\u79F0",
    copiedName: "\u5DF2\u590D\u5236",
    modelRefresh: "\u5237\u65B0\u6A21\u578B",
    pickFolder: "\u6A21\u578B\u5206\u7C7B",
    deleteFile: "\u5220\u9664\u6587\u4EF6",
    confirmDeleteFile: "\u786E\u5B9A\u4ECE\u78C1\u76D8\u6C38\u4E45\u5220\u9664\u300C{{name}}\u300D\u5417\uFF1F\u5220\u9664\u540E\u65E0\u6CD5\u6062\u590D\u3002",
    inputHint: "\u9009\u62E9\u56FE\u7247\u3001\u89C6\u9891\u6216\u97F3\u9891\u6DFB\u52A0\u5230\u753B\u5E03\uFF0C\u4E5F\u53EF\u4EE5\u4ECE\u300C\u8F93\u51FA\u300D\u590D\u5236\u7ED3\u679C\u3002",
    modelHint: "\u8FD9\u91CC\u663E\u793A\u5DF2\u8FDE\u63A5\u7684 ComfyUI \u4E0A\u5B89\u88C5\u7684\u6A21\u578B\u3002",
    mediaNodeMissing: "\u5F53\u524D ComfyUI \u7F3A\u5C11 {{type}} \u8282\u70B9\u3002\u8BF7\u5B89\u88C5\u5BF9\u5E94\u8282\u70B9\u6269\u5C55\u6216\u5237\u65B0\u8282\u70B9\u5B9A\u4E49\u540E\u91CD\u8BD5\u3002",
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
    reviewCount: "\u52A9\u624B\u4FEE\u6539\u4E86 {{n}} \u5904",
    reviewLocate: "\u5728\u753B\u5E03\u4E0A\u5B9A\u4F4D",
    reviewLocateShort: "\u5B9A\u4F4D",
    reviewOpen: "\u67E5\u770B\u4FEE\u6539",
    reviewUndoBatch: "\u64A4\u9500\u6B64\u6B21\u4FEE\u6539",
    reviewKeep: "\u4FDD\u7559\u4FEE\u6539",
    reviewUndo: "\u64A4\u9500\u672C\u8F6E",
    reviewCopy: "\u6253\u5F00\u4FEE\u6539\u524D\u526F\u672C",
    reviewUndoConfirm: "\u6062\u590D\u5230\u52A9\u624B\u4FEE\u6539\u524D\u7684\u753B\u5E03\uFF1F\u5DF2\u4FDD\u5B58\u7684\u6587\u4EF6\u548C\u8F93\u51FA\u4E0D\u53D7\u5F71\u54CD\u3002",
    reviewConfirmUndo: "\u786E\u8BA4\u64A4\u9500",
    reviewCancel: "\u53D6\u6D88",
    reviewKept: "\u5DF2\u4FDD\u7559\u753B\u5E03\u4E0A\u7684\u4FEE\u6539\u3002",
    reviewUndone: "\u753B\u5E03\u5DF2\u6062\u590D\u5230\u52A9\u624B\u4FEE\u6539\u524D\u3002",
    reviewCopied: "\u5DF2\u5728\u65B0\u6807\u7B7E\u4E2D\u6253\u5F00\u4FEE\u6539\u524D\u7684\u753B\u5E03\u3002",
    reviewConflict: "\u6807\u7B7E\u6216\u753B\u5E03\u6709\u53D8\u5316\u3002\u4E3A\u4FDD\u7559\u540E\u7EED\u7F16\u8F91\uFF0C\u5DF2\u963B\u6B62\u64A4\u9500\u3002\u4F60\u53EF\u4EE5\u6253\u5F00\u4FEE\u6539\u524D\u7684\u526F\u672C\u3002",
    reviewTab: "\u8BF7\u5148\u5207\u56DE\u52A9\u624B\u4FEE\u6539\u7684\u6807\u7B7E\uFF0C\u518D\u5B9A\u4F4D\u8282\u70B9\u3002",
    reviewMissing: "\u65E0\u6CD5\u5B9A\u4F4D\u8282\u70B9\uFF0C\u8BF7\u68C0\u67E5\u539F\u8282\u70B9\u662F\u5426\u4ECD\u5728\u4E3B\u753B\u5E03\u4E0A\u3002",
    reviewWait: "\u52A9\u624B\u7ED3\u675F\u540E\u53EF\u4FDD\u7559\u6216\u64A4\u9500\u4FEE\u6539\u3002",
    reviewBusy: "\u8FD9\u6B21\u4FEE\u6539\u5DF2\u5931\u6548\u6216\u7F16\u8F91\u5668\u6B63\u5FD9\u3002",
    reviewUnavailable: "\u65E0\u6CD5\u663E\u793A\u6700\u65B0\u4FEE\u6539\uFF0C\u8BF7\u68C0\u67E5\u753B\u5E03\u3002",
    reviewUndoFailed: "\u65E0\u6CD5\u786E\u8BA4\u753B\u5E03\u5DF2\u6062\u590D\uFF0C\u8BF7\u5148\u68C0\u67E5\u753B\u5E03\u3002",
    reviewCopyFailed: "\u65E0\u6CD5\u786E\u8BA4\u526F\u672C\u662F\u5426\u6253\u5F00\uFF0C\u8BF7\u5148\u67E5\u770B\u6807\u7B7E\u9875\u3002",
    reviewNoSync: "\u65E0\u6CD5\u786E\u8BA4\u7F16\u8F91\u6743\u9650\uFF0C\u8BF7\u68C0\u67E5\u8FDE\u63A5\u540E\u91CD\u8BD5\u3002",
    reviewSyncFailed: "\u753B\u5E03\u53EF\u80FD\u5DF2\u6539\u53D8\uFF0C\u4F46\u672A\u786E\u8BA4\u540C\u6B65\u6210\u529F\u3002\u8BF7\u5148\u68C0\u67E5\u753B\u5E03\u3002",
    review_add: "\u65B0\u589E\u8282\u70B9",
    review_remove: "\u5220\u9664\u8282\u70B9",
    review_widget: "\u53C2\u6570",
    review_connect: "\u8FDE\u63A5",
    review_disconnect: "\u65AD\u5F00",
    review_title: "\u6807\u9898",
    review_mode: "\u8FD0\u884C\u6A21\u5F0F",
    review_position: "\u4F4D\u7F6E",
    review_size: "\u5C3A\u5BF8",
    review_groupAdd: "\u65B0\u589E\u5206\u7EC4",
    review_groupRemove: "\u5220\u9664\u5206\u7EC4",
    review_groupUpdate: "\u4FEE\u6539\u5206\u7EC4",
    syncedAt: "\u5DF2\u540C\u6B65 {{time}}",
    syncPending: "\u540C\u6B65\u4E2D\u2026",
    notRunning: "ComfyUI \u672A\u542F\u52A8",
    remoteUnavailable: "\u65E0\u6CD5\u8FDE\u63A5\u5230\u8FDC\u7A0B ComfyUI",
    barDisconnected: "\u672A\u8FDE\u63A5",
    serverAddressHint: "\u5DF2\u5728\u5176\u4ED6\u7AEF\u53E3\u6216\u673A\u5668\u4E0A\u542F\u52A8\uFF1F\u8BF7\u5728 DSH \u914D\u7F6E\u6587\u4EF6 cordis.patch.yml \u4E2D\u4FEE\u6539 upstream\u3002",
    addressTitle: "ComfyUI \u670D\u52A1\u5730\u5740",
    addressTest: "\u6D4B\u8BD5\u8FDE\u63A5",
    addressDefault: "\u6062\u590D\u9ED8\u8BA4\u5730\u5740",
    addressSave: "\u4FDD\u5B58\u5E76\u91CD\u65B0\u8FDE\u63A5",
    addressFrontend: "\u524D\u7AEF",
    addressTrust: "\u6211\u4FE1\u4EFB\u6B64\u670D\u52A1\u5668\u53CA\u5176\u81EA\u5B9A\u4E49\u8282\u70B9\u3002\u5B83\u4EEC\u7684\u811A\u672C\u53EF\u4EE5\u4F7F\u7528\u6211\u7684 DSH \u767B\u5F55\u4F1A\u8BDD\u3002",
    addressConfirm: "\u5207\u6362\u6B64 profile \u7684\u670D\u52A1\u5E76\u5237\u65B0\u5DF2\u6253\u5F00\u7684\u9762\u677F\uFF1F\u8BF7\u5148\u4FDD\u5B58\u5DE5\u4F5C\u6D41\u3002\u672A\u4FDD\u5B58\u7684\u4FEE\u6539\u53EF\u80FD\u4E22\u5931\uFF0C\u7531\u9762\u677F\u542F\u52A8\u7684\u670D\u52A1\u53EF\u80FD\u505C\u6B62\u3002",
    addressInvalid: "\u8BF7\u586B\u5199 HTTP \u6216 HTTPS \u5730\u5740\uFF0C\u4E0D\u8981\u5305\u542B\u51ED\u636E\u3001\u67E5\u8BE2\u53C2\u6570\u6216\u7247\u6BB5\u3002",
    addressInvalidResponse: "\u670D\u52A1\u5668\u672A\u8FD4\u56DE\u6709\u6548\u7684 ComfyUI \u7CFB\u7EDF\u4FE1\u606F\u3002",
    addressOffline: "\u65E0\u6CD5\u8FDE\u63A5 ComfyUI\uFF0C\u8BF7\u68C0\u67E5\u5730\u5740\u548C\u670D\u52A1\u72B6\u6001\u3002",
    addressLocked: "\u6B64\u5904\u4EC5\u53EF\u6D4B\u8BD5\u8FDE\u63A5\u3002\u8BF7\u5728 DSH profile \u4E2D\u7BA1\u7406\u5730\u5740\u3002",
    addressFailed: "\u5730\u5740\u4FDD\u5B58\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5 DSH profile \u4E2D\u662F\u5426\u6709\u8986\u76D6\u914D\u7F6E\u3002",
    addressUnknown: "\u6682\u65F6\u65E0\u6CD5\u786E\u8BA4\u4FDD\u5B58\u7ED3\u679C\uFF0C\u8BF7\u5237\u65B0\u9875\u9762\u6838\u5BF9\u5F53\u524D\u5730\u5740\u3002",
    addressStale: "\u670D\u52A1\u5730\u5740\u5DF2\u53D8\u66F4\u6216\u6B63\u5728\u4FDD\u5B58\uFF0C\u8BF7\u5237\u65B0\u540E\u91CD\u8BD5\u3002",
    notRunningHint: "\u542F\u52A8\u540E\u4F1A\u81EA\u52A8\u6253\u5F00\u753B\u5E03\u3002",
    notRunningPick: "\u53EF\u4EE5\u81EA\u884C\u542F\u52A8 ComfyUI\uFF0C\u6216\u5728\u300C\u8BBE\u7F6E\u300D\u4E2D\u586B\u5199 ComfyUI \u76EE\u5F55\uFF0C\u70B9\u300C\u4FDD\u5B58\u5E76\u542F\u52A8\u300D\u3002",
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
    bridgeUnavailable: "ComfyUI \u6CA1\u6709\u66B4\u9732\u7F16\u8F91\u5668 API\u3002\u8BF7\u786E\u8BA4\u7F16\u8F91\u5668\u901A\u8FC7 DSH \u4EE3\u7406\u540C\u6E90\u52A0\u8F7D\u3002",
    syncFailed: "\u5DE5\u4F5C\u6D41\u672A\u80FD\u53D1\u9001\u5230 Host\u3002",
    viewOnly: "\u53EA\u8BFB \u2014 \u53E6\u4E00\u4E2A\u7A97\u53E3\u6B63\u5728\u7F16\u8F91",
    queued: "\u6392\u961F\u4E2D",
    runNode: "\u8282\u70B9 {{node}}",
    runSeconds: "{{seconds}} \u79D2",
    runFailed: "\u8FD0\u884C\u5931\u8D25",
    runInterrupted: "\u8FD0\u884C\u5DF2\u4E2D\u65AD",
    runLoading: "\u6B63\u5728\u8BFB\u53D6\u8FD0\u884C\u8F93\u51FA\u2026",
    runReadFailed: "\u6682\u65F6\u8BFB\u4E0D\u5230\u8FD0\u884C\u8F93\u51FA\uFF0C\u6B63\u5728\u91CD\u8BD5\u2026",
    runEmptyTitle: "\u8FD8\u6CA1\u6709\u8FD0\u884C\u8BB0\u5F55",
    runEmptyHint: "\u5728\u753B\u5E03\u4E0A\u8FD0\u884C\u5DE5\u4F5C\u6D41\uFF0C\u6216\u8BF7\u52A9\u624B\u8FD0\u884C\u3002\u672C\u4F1A\u8BDD\u7684\u7ED3\u679C\u4F1A\u663E\u793A\u5728\u8FD9\u91CC\u3002",
    runDiagnose: "\u8BF7\u52A9\u624B\u6392\u67E5\u5931\u8D25\u539F\u56E0",
    runDiagnoseDraft: "\u8BF7\u67E5\u770B\u8FD9\u6B21 ComfyUI \u8FD0\u884C\u7684\u9519\u8BEF\u8BE6\u60C5\uFF0C\u89E3\u91CA\u5931\u8D25\u539F\u56E0\uFF0C\u7ED9\u51FA\u6539\u52A8\u6700\u5C11\u7684\u4FEE\u590D\u5EFA\u8BAE\u3002\u5F53\u524D\u753B\u5E03\u53EF\u80FD\u5DF2\u7ECF\u53D8\u5316\uFF0C\u5148\u4E0D\u8981\u4FEE\u6539\u6216\u91CD\u65B0\u8FD0\u884C\u3002",
    runReview: "\u8BE2\u95EE\u8FD9\u5F20\u56FE",
    runReviewDraft: "\u8BF7\u770B\u770B\u8FD9\u5F20\u7ED3\u679C\u56FE\u3002\u5982\u679C\u4E0B\u4E00\u6B21\u53EA\u8C03\u4E00\u5904\uFF0C\u4F60\u5EFA\u8BAE\u6539\u54EA\u91CC\uFF1F\u9884\u671F\u6548\u679C\u662F\u4EC0\u4E48\uFF1F\u5F53\u524D\u753B\u5E03\u53EF\u80FD\u5DF2\u7ECF\u53D8\u5316\uFF0C\u5148\u4E0D\u8981\u4FEE\u6539\u6216\u91CD\u65B0\u8FD0\u884C\u3002",
    runNewest: "\u6700\u65B0\u8FD0\u884C",
    runCanvas: "\u53BB\u753B\u5E03",
    runActive: "\u5DE5\u4F5C\u6D41\u8FD0\u884C\u4E2D",
    runCompleted: "\u8FD0\u884C\u5B8C\u6210",
    runCancelled: "\u8FD0\u884C\u5DF2\u53D6\u6D88",
    runLost: "ComfyUI \u5DF2\u65E0\u6CD5\u786E\u8BA4\u8FD9\u6B21\u8FD0\u884C",
    runUnknown: "\u8FD0\u884C\u72B6\u6001\u4E0D\u53EF\u7528",
    runChecking: "\u6B63\u5728\u5411 ComfyUI \u786E\u8BA4\u8FD9\u6B21\u8FD0\u884C\u2026",
    runUnreachable: "\u6682\u65F6\u8FDE\u4E0D\u4E0A ComfyUI\uFF0C\u6B63\u5728\u7EE7\u7EED\u786E\u8BA4\u2026",
    runMissing: "\u7B49\u5F85 ComfyUI \u786E\u8BA4\u8FD0\u884C\u2026",
    runNoImages: "\u672C\u6B21\u8FD0\u884C\u6CA1\u6709\u4FDD\u5B58\u6587\u4EF6",
    runOverrides: "\u672C\u6B21\u4F7F\u7528\u4E86\u4E34\u65F6\u8986\u76D6\u53C2\u6570\uFF1A{{fields}}\u3002\u753B\u5E03\u548C PNG \u4E2D\u7684\u5DE5\u4F5C\u6D41\u5143\u6570\u636E\u672A\u6539\u52A8\u3002",
    runMore: "\u66F4\u591A\u4EA7\u7269",
    runPrevious: "\u4E0A\u4E00\u9875",
    runHistory: "\u672C\u4F1A\u8BDD\u8FD0\u884C\u8BB0\u5F55",
    runLatest: "\u8DDF\u968F\u6700\u65B0\u8FD0\u884C",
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
    serverDirHelp: "DSH \u6240\u5728\u673A\u5668\u4E0A\u7684\u76EE\u5F55\u8DEF\u5F84\uFF1BWindows \u4FBF\u643A\u7248\u586B\u89E3\u538B\u540E\u7684\u5916\u5C42\u76EE\u5F55\u3002",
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
    dockStop: "\u505C\u6B62\u52A9\u624B\u56DE\u590D",
    dockStopFailed: "\u672A\u80FD\u505C\u6B62\u56DE\u590D\uFF0C\u8BF7\u91CD\u8BD5\u3002",
    dockDismiss: "\u5173\u95ED\u63D0\u793A",
    dockPreview: "\u9884\u89C8\u56FE\u7247",
    dockImageError: "\u56FE\u7247\u6682\u65F6\u65E0\u6CD5\u52A0\u8F7D",
    dockRemove: "\u79FB\u9664\u9644\u4EF6",
    dockAttachmentError: "\u8BF7\u7C98\u8D34\u975E\u7A7A UTF-8 \u6587\u672C\u3001Markdown \u6216 JSON \u6587\u4EF6\u3002\u56FE\u7247\u8BF7\u5230\u8F93\u5165\u9875\u4E0A\u4F20\u3002",
    dockLimit: "\u6D88\u606F\u4E0E\u9644\u4EF6\u5408\u8BA1\u4E0D\u80FD\u8D85\u8FC7 4000 \u4E2A\u5B57\u7B26\u3002",
    dockCommandFile: "\u6267\u884C\u547D\u4EE4\u524D\u8BF7\u79FB\u9664\u9644\u4EF6\u3002",
    dockQueueEdit: "\u7F16\u8F91",
    dockQueueSteer: "\u63D2\u961F",
    dockQueueRemove: "\u79FB\u9664",
    dockQueueFailed: "\u6392\u961F\u6D88\u606F\u66F4\u65B0\u5931\u8D25\u3002",
    dockSendQueue: "\u6392\u961F\u53D1\u9001",
    dockSendSteer: "\u63D2\u8BDD\u53D1\u9001",
    dockSendDefault: "\u53D1\u9001\u6D88\u606F",
    dockSending: "\u6B63\u5728\u53D1\u9001\u6D88\u606F",
    steerQueuePlaceholder: "Cmd/Ctrl+Enter \u63D2\u8BDD\u53D1\u9001\u5168\u90E8\u6392\u961F\u6D88\u606F",
    queueSteerFailed: "\u63D2\u8BDD\u53D1\u9001\u5931\u8D25\uFF0C\u8BF7\u91CD\u8BD5\u3002",
    dockTool: "\u5DE5\u5177",
    dockOverrides: "\u672C\u6B21\u8FD0\u884C\u7684\u4E34\u65F6\u8C03\u6574",
    dockError: "\u9519\u8BEF",
    dockDetails: "\u8BE6\u60C5",
    toolTitleBash: "\u8FD0\u884C\u547D\u4EE4",
    toolTitlePwsh: "\u8FD0\u884C\u547D\u4EE4",
    toolTitleRead: "\u8BFB\u53D6",
    toolTitleReadImage: "\u8BFB\u53D6\u56FE\u7247",
    toolTitleWrite: "\u5199\u5165",
    toolTitleEdit: "\u7F16\u8F91",
    toolTitleGrep: "\u641C\u7D22\u6587\u4EF6\u5185\u5BB9",
    toolTitleGlob: "\u67E5\u627E\u6587\u4EF6",
    toolTitleWebSearch: "\u7F51\u9875\u641C\u7D22",
    toolTitleFetch: "\u7F51\u9875\u83B7\u53D6",
    toolTitleCode: "\u4EE3\u7801",
    dockEmpty: "\u53EF\u4EE5\u8BE2\u95EE ComfyUI \u7684\u7528\u6CD5\uFF0C\u6216\u63CF\u8FF0\u4F60\u60F3\u505A\u7684\u56FE\u3002",
    dockSuggestHint: "\u9009\u4E00\u4E2A\u95EE\u9898\uFF0C\u7F16\u8F91\u540E\u518D\u53D1\u9001\u3002",
    suggestConnect: "\u6392\u67E5 ComfyUI \u8FDE\u63A5",
    draftConnect: "\u8BF7\u68C0\u67E5 ComfyUI \u7684\u8FDE\u63A5\u72B6\u6001\uFF0C\u544A\u8BC9\u6211\u4E0B\u4E00\u6B65\u600E\u4E48\u505A\u3002\u5148\u4E0D\u8981\u542F\u52A8\u670D\u52A1\u6216\u4FEE\u6539\u8BBE\u7F6E\u3002",
    suggestBrowse: "\u5E2E\u6211\u6311\u4E00\u4E2A\u5DE5\u4F5C\u6D41",
    draftBrowse: "\u8BF7\u5217\u51FA\u5DF2\u4FDD\u5B58\u7684 ComfyUI \u5DE5\u4F5C\u6D41\uFF0C\u6839\u636E\u540D\u79F0\u63A8\u8350\u4E00\u4E2A\u8D77\u70B9\u3002\u9700\u8981\u4E86\u89E3\u6211\u7684\u521B\u4F5C\u76EE\u6807\u65F6\u5148\u95EE\u6211\uFF0C\u6682\u65F6\u4E0D\u8981\u6253\u5F00\u6216\u8FD0\u884C\u5DE5\u4F5C\u6D41\u3002",
    suggestExplain: "\u89E3\u91CA\u8FD9\u4E2A\u5DE5\u4F5C\u6D41",
    draftExplain: "\u8BF7\u4ECE\u8F93\u5165\u5230\u8F93\u51FA\u89E3\u91CA\u5F53\u524D\u5DE5\u4F5C\u6D41\uFF0C\u6307\u51FA\u54EA\u4E9B\u8282\u70B9\u51B3\u5B9A\u4E86\u6700\u7EC8\u6548\u679C\u3002\u5148\u4E0D\u8981\u4FEE\u6539\u6216\u8FD0\u884C\u3002",
    suggestCheck: "\u68C0\u67E5\u7F3A\u5C11\u7684\u4F9D\u8D56",
    draftCheckCanvas: "\u8BF7\u68C0\u67E5\u5F53\u524D\u5DE5\u4F5C\u6D41\u7F3A\u5C11\u54EA\u4E9B\u8282\u70B9\u3001\u6A21\u578B\u548C\u8F93\u5165\u56FE\u7247\uFF0C\u5217\u51FA\u53EF\u7528\u7684\u66FF\u4EE3\u9879\u3002\u5148\u4E0D\u8981\u4FEE\u6539\u3001\u4E0B\u8F7D\u6216\u8FD0\u884C\u3002",
    suggestTune: "\u5148\u8C03\u54EA\u4E2A\u53C2\u6570\uFF1F",
    draftTune: "\u8FD9\u4E2A\u5DE5\u4F5C\u6D41\u6700\u503C\u5F97\u5148\u8BD5\u8C03\u54EA\u4E2A\u53C2\u6570\uFF1F\u8BF7\u544A\u8BC9\u6211\u8282\u70B9\u3001\u5F53\u524D\u503C\u548C\u8C03\u6574\u540E\u7684\u9884\u671F\u6548\u679C\u3002\u5148\u4E0D\u8981\u4FEE\u6539\u6216\u8FD0\u884C\u3002",
    dockSendHint: "Enter \u6309\u5FD9\u788C\u65F6\u53D1\u9001\u8BBE\u7F6E\u53D1\u9001 \xB7 Ctrl/Cmd+Enter \u53CD\u5411\u53D1\u9001 \xB7 Shift+Enter \u6362\u884C",
    readingGraph: "\u6B63\u5728\u8BFB\u53D6\u5DE5\u4F5C\u6D41",
    readGraph: "\u5DF2\u8BFB\u53D6\u5DE5\u4F5C\u6D41",
    editingGraph: "\u6B63\u5728\u7F16\u8F91\u5DE5\u4F5C\u6D41",
    editedGraph: "\u5DF2\u66F4\u65B0\u5DE5\u4F5C\u6D41",
    searchingLibrary: "\u6B63\u5728\u67E5\u627E\u7D20\u6750\u548C\u6A21\u578B",
    searchedLibrary: "\u5DF2\u67E5\u627E\u7D20\u6750\u548C\u6A21\u578B",
    inspectingMedia: "\u6B63\u5728\u68C0\u67E5\u5A92\u4F53",
    inspectedMedia: "\u5DF2\u68C0\u67E5\u5A92\u4F53",
    editedNodes: "\u5DF2\u4FEE\u6539 {{n}} \u4E2A\u8282\u70B9",
    appliedChanges: "\u5DF2\u5E94\u7528 {{n}} \u9879\u64CD\u4F5C",
    editFailed: "\u7F16\u8F91\u5931\u8D25",
    editPartial: "\u90E8\u5206\u7F16\u8F91\u5931\u8D25",
    editRestored: "\u7F16\u8F91\u5931\u8D25\uFF0C\u5DF2\u6062\u590D\u539F\u5DE5\u4F5C\u6D41",
    editRestoreFailed: "\u7F16\u8F91\u5931\u8D25\uFF0C\u672A\u80FD\u6062\u590D\u539F\u5DE5\u4F5C\u6D41",
    editSyncFailed: "\u7F16\u8F91\u7ED3\u679C\u540C\u6B65\u5931\u8D25",
    unknownOutcome: "\u7ED3\u679C\u672A\u77E5\uFF0C\u8BF7\u5148\u6838\u5B9E\u518D\u91CD\u8BD5",
    generatingImage: "\u6B63\u5728\u751F\u6210\u56FE\u50CF",
    runReturned: "\u5DF2\u5904\u7406\u751F\u6210\u8BF7\u6C42",
    imageQueued: "\u751F\u6210\u4EFB\u52A1\u5DF2\u6392\u961F",
    imageComplete: "\u56FE\u50CF\u751F\u6210\u5B8C\u6210",
    runStopped: "\u5DF2\u53D6\u6D88\u751F\u6210",
    runWaitExpired: "\u7B49\u5F85\u8D85\u65F6\uFF0C\u8BF7\u68C0\u67E5\u751F\u6210\u8FDB\u5EA6",
    checkingRun: "\u6B63\u5728\u67E5\u8BE2\u8FDB\u5EA6",
    checkedRun: "\u5DF2\u67E5\u8BE2\u8FDB\u5EA6",
    readingOutputs: "\u6B63\u5728\u8BFB\u53D6\u8F93\u51FA",
    readOutputs: "\u5DF2\u8BFB\u53D6\u8F93\u51FA",
    takingShot: "\u6B63\u5728\u622A\u53D6\u753B\u5E03",
    tookShot: "\u5DF2\u622A\u53D6\u753B\u5E03",
    readingNodes: "\u6B63\u5728\u8BFB\u53D6\u8282\u70B9\u4FE1\u606F",
    readNodes: "\u5DF2\u8BFB\u53D6\u8282\u70B9\u4FE1\u606F",
    cancellingRun: "\u6B63\u5728\u8BF7\u6C42\u53D6\u6D88\u751F\u6210",
    cancelReturned: "\u5DF2\u5904\u7406\u53D6\u6D88\u8BF7\u6C42",
    savingGraph: "\u6B63\u5728\u4FDD\u5B58\u5DE5\u4F5C\u6D41",
    savedGraph: "\u5DF2\u4FDD\u5B58\u5DE5\u4F5C\u6D41",
    openingGraph: "\u6B63\u5728\u6253\u5F00\u5DE5\u4F5C\u6D41",
    openedGraph: "\u5DF2\u6253\u5F00\u5DE5\u4F5C\u6D41",
    listingGraphs: "\u6B63\u5728\u8BFB\u53D6\u5DE5\u4F5C\u6D41\u5217\u8868",
    listedGraphs: "\u5DF2\u8BFB\u53D6\u5DE5\u4F5C\u6D41\u5217\u8868",
    checkingGraph: "\u6B63\u5728\u68C0\u67E5\u5DE5\u4F5C\u6D41",
    checkedGraph: "\u5DF2\u68C0\u67E5\u5DE5\u4F5C\u6D41",
    switchingGraph: "\u6B63\u5728\u5207\u6362\u5DE5\u4F5C\u6D41",
    switchedGraph: "\u5DF2\u5207\u6362\u5DE5\u4F5C\u6D41",
    closingGraph: "\u6B63\u5728\u5173\u95ED\u5DE5\u4F5C\u6D41",
    closedGraph: "\u5DF2\u5173\u95ED\u5DE5\u4F5C\u6D41",
    exportingGraph: "\u6B63\u5728\u5BFC\u51FA\u5DE5\u4F5C\u6D41",
    exportedGraph: "\u5DF2\u5BFC\u51FA\u5DE5\u4F5C\u6D41",
    importingGraph: "\u6B63\u5728\u5BFC\u5165\u5DE5\u4F5C\u6D41",
    importedGraph: "\u5DF2\u5BFC\u5165\u5DE5\u4F5C\u6D41",
    assistantNewConfirm: "\u65B0\u5EFA\u5BF9\u8BDD\u4F1A\u6E05\u7A7A\u8F93\u5165\u6846\u91CC\u672A\u53D1\u9001\u7684\u5185\u5BB9\uFF0C\u5F53\u524D\u753B\u5E03\u4FDD\u6301\u4E0D\u53D8\u3002\u786E\u5B9A\u7EE7\u7EED\u5417\uFF1F",
    assistantPlaceholder: "\u63D0\u4E2A\u95EE\u9898\uFF0C\u6216\u63CF\u8FF0\u60F3\u505A\u7684\u6539\u52A8",
    assistantSend: "\u53D1\u9001\u6D88\u606F",
    assistantSending: "\u6B63\u5728\u53D1\u9001\u6D88\u606F",
    assistantFailed: "\u52A9\u624B\u6CA1\u6709\u56DE\u590D",
    assistantClosed: "\u7F16\u8F91\u5668\u8FD8\u5728\u6253\u5F00\u3002",
    assistantSessionChanged: "\u5DE5\u4F5C\u53F0\u4F1A\u8BDD\u5DF2\u5207\u6362\uFF0C\u8349\u7A3F\u53EF\u91CD\u65B0\u53D1\u9001\u3002",
    assistantOtherSession: "\u5176\u4ED6\u7A97\u53E3\u5DF2\u5207\u6362\u4F1A\u8BDD\u3002\u5F53\u524D\u7F16\u8F91\u4ECD\u4FDD\u7559\u5728\u8FD9\u91CC\u3002",
    assistantSwitch: "\u5207\u6362\u4F1A\u8BDD",
    assistantSwitchConfirm: "\u5207\u6362\u5230\u6700\u65B0\u4F1A\u8BDD\u53EF\u80FD\u4E22\u5931\u672C\u9875\u672A\u4FDD\u5B58\u7684\u4FEE\u6539\u548C\u8349\u7A3F\u3002\u786E\u5B9A\u5207\u6362\u5417\uFF1F",
    sectionAdd: "\u6DFB\u52A0",
    sectionCommands: "\u6307\u4EE4",
    sectionSkills: "\u6280\u80FD",
    menuUserOnly: "\u4EC5\u7528\u6237",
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
    effort: "\u63A8\u7406\u7B49\u7EA7",
    effortDefault: "Default",
    modelMenuAria: "\u6A21\u578B\u4E0E\u63A8\u7406\u7B49\u7EA7",
    modelSearch: "\u641C\u7D22\u6A21\u578B\u2026",
    searchClear: "\u6E05\u9664\u641C\u7D22",
    modelSearchEmpty: "\u6CA1\u6709\u5339\u914D\u7684\u6A21\u578B\u3002",
    modelTriggerFallback: "\u8BF7\u9009\u62E9\u6A21\u578B",
    modelEmpty: "\u6682\u65E0\u53EF\u7528\u6A21\u578B",
    effortEmpty: "\u5F53\u524D\u6A21\u578B\u672A\u63D0\u4F9B\u63A8\u7406\u7B49\u7EA7\u3002",
    modelTriggerAria: "\u9009\u62E9\u6A21\u578B\uFF0C\u5F53\u524D {{model}}",
    modelTriggerAriaEffort: "\u9009\u62E9\u6A21\u578B\uFF0C\u5F53\u524D {{model}}\uFF0C\u63A8\u7406\u7B49\u7EA7 {{effort}}",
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
    close: "\u5173\u95ED",
    optionFailed: "\u5207\u6362\u5931\u8D25",
    optionsFailed: "\u8BFB\u4E0D\u5230\u53EF\u9009\u9879",
    optionsEmpty: "\u6CA1\u6709\u53EF\u9009\u9879",
    slashLoading: "\u6B63\u5728\u52A0\u8F7D\u2026",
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
    approvalTitle: "\u9700\u8981\u5BA1\u6279",
    approvalOpen: "\u7B49\u5F85\u5BA1\u6279",
    approvalEscalation: "\u5141\u8BB8\u8FD0\u884C {{tool}} \u5417\uFF1F",
    approvalAllow: "\u5141\u8BB8\u672C\u6B21",
    approvalReject: "\u62D2\u7EDD",
    approvalSent: "\u5DF2\u63D0\u4EA4\u51B3\u5B9A",
    approvalUnavailable: "\u51B3\u5B9A\u6CA1\u6709\u9001\u51FA\uFF0C\u8BF7\u518D\u8BD5\u4E00\u6B21\u3002",
    approvalHint: "\u5141\u8BB8\u524D\u8BF7\u6838\u5BF9\u5DE5\u5177\u540D\u79F0\u548C\u53C2\u6570\u3002",
    approvalNoArgs: "\u6B64\u5904\u6CA1\u6709\u5DE5\u5177\u53C2\u6570\uFF0C\u8BF7\u5148\u6838\u5BF9\u539F\u59CB\u8BF7\u6C42\u518D\u51B3\u5B9A\u662F\u5426\u5141\u8BB8\u3002",
    runInterruptedAssistantRunning: "\u5DF2\u4E2D\u65AD\u751F\u56FE\uFF0C\u52A9\u624B\u4ECD\u5728\u8FD0\u884C",
    stopAssistantToo: "\u540C\u65F6\u505C\u6B62\u52A9\u624B",
    civitaiLoginTitle: "\u8FD9\u4E2A\u5DE5\u4F5C\u6D41\u8981\u5148\u767B\u5F55 Civitai \u624D\u80FD\u4E0B\u8F7D",
    openSourcePage: "\u6253\u5F00\u539F\u9875",
    importLocalFile: "\u5BFC\u5165\u672C\u5730\u6587\u4EF6",
    civitaiKeySummary: "\u5982\u4F55\u914D\u7F6E CIVITAI_API_KEY \u76F4\u63A5\u9884\u68C0",
    civitaiKeyHelp: "\u5728\u542F\u52A8 DSH \u524D\u8BBE\u7F6E CIVITAI_API_KEY \u73AF\u5883\u53D8\u91CF\uFF0C\u5373\u53EF\u76F4\u63A5\u4E0B\u8F7D\u9700\u8981\u767B\u5F55\u7684 Civitai \u5DE5\u4F5C\u6D41\u8FDB\u884C\u9884\u68C0\u3002",
    flowPeriod: "\u699C\u5355\u65F6\u95F4\u8303\u56F4",
    flowDay: "\u4ECA\u65E5",
    flowWeek: "\u672C\u5468",
    flowMonth: "\u672C\u6708",
    flowYear: "\u672C\u5E74",
    flowAllTime: "\u5168\u90E8\u65F6\u95F4",
    tokens: "{{count}} token",
    dockThink: "\u601D\u8003",
    dockContextInjection: "\u4E0A\u4E0B\u6587\u6CE8\u5165",
    dockContextRecall: "\u8DE8\u4F1A\u8BDD\u53EC\u56DE",
    dockLoadOlder: "\u52A0\u8F7D\u66F4\u65E9",
    dockLoadingOlder: "\u52A0\u8F7D\u4E2D\u2026",
    assistantThinking: "\u6B63\u5728\u601D\u8003\u2026",
    assistantWorking: "\u5904\u7406\u4E2D",
    assistantQueued: "\u5DF2\u6392\u961F",
    assistantSteering: "\u63D2\u961F\u4E2D\u2026",
    assistantSteerUnavailable: "\u4EC5\u52A9\u624B\u8FD0\u884C\u65F6\u53EF\u63D2\u961F",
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

  // client/library.js
  var LIBRARY_TIMEOUT_MS = 45e3;
  var UPLOAD_TIMEOUT_MS = 10 * 6e4;
  async function libraryRequest(sessionId, args, signal, file) {
    const query = file ? `?${new URLSearchParams({ file: file.name, action: args.action })}` : "";
    const timeout = AbortSignal.timeout(file || args.action === "reuse" ? UPLOAD_TIMEOUT_MS : LIBRARY_TIMEOUT_MS);
    const response = await panelFetch(`/api/comfyui/library${query}`, {
      method: "POST",
      signal: signal === void 0 ? timeout : AbortSignal.any([signal, timeout]),
      headers: { "Content-Type": file ? "application/octet-stream" : "application/json" },
      body: file ?? JSON.stringify({ sessionId, ...args })
    });
    const data = await response.json().catch(() => null);
    signal?.throwIfAborted();
    if (!response.ok || !data) {
      const err = new Error(data?.error ?? `HTTP ${response.status}`);
      if (typeof data?.code === "string" && data.code !== "") err.code = data.code;
      throw err;
    }
    return data;
  }
  function dependencyDraft(t, entry, dependencies) {
    const details = {
      workflow: entry.name,
      versionId: entry.versionId,
      missingNodes: [...new Set(dependencies.missingNodes.map((node) => node.type))].slice(0, 20),
      missingModels: [...new Set(dependencies.missingModels.map((item) => item.value))].slice(0, 20),
      missingInputs: [...new Set((dependencies.missingInputs ?? []).map((item) => item.value))].slice(0, 20),
      unverified: dependencies.unverified.length
    };
    return `${t("draftCheck")}
${JSON.stringify(details).slice(0, 3e3)}`;
  }

  // client/assistant/model.js
  function resolveProjectedModel(value) {
    const candidate = value?.next ?? value?.lastUsed ?? value;
    return candidate !== null && typeof candidate === "object" && typeof candidate.provider === "string" ? candidate : null;
  }
  var OFF_HIDDEN_PROVIDERS = /* @__PURE__ */ new Set(["deepseek-account", "deepseek-official"]);
  function modelEffortChoices(entry, provider, t) {
    const reasoning = entry?.reasoning;
    const efforts = Array.isArray(reasoning?.efforts) ? reasoning.efforts : [];
    if (efforts.length === 0) return [];
    const defaultEffort = reasoning.defaultEffort;
    const hideOff = OFF_HIDDEN_PROVIDERS.has(String(provider));
    const rows = defaultEffort === void 0 ? [{ id: void 0, label: t("effortDefault") }] : [];
    for (const effort of efforts) {
      if (hideOff && effort?.id === "off" && effort.id !== defaultEffort) continue;
      const name = typeof effort?.name === "string" && effort.name !== "" ? effort.name : String(effort.id);
      rows.push({ id: String(effort.id), label: name });
    }
    return rows;
  }

  // client/assistant/markdown.js
  function createMarkdown({ h, useState }) {
    const SAFE_LINK = /^(?:https?:|mailto:)/iu;
    const FENCE_OPEN = /^\s*(```|~~~)\s*([^\s`]*)\s*$/u;
    const INLINE_CODE = new RegExp("^(?:(``)([\\s\\S]+?)\\1|`([^`\\n]+)`)", "u");
    const HEADING = /^(#{1,6})\s+(.*)$/u;
    const RULE = /^\s*([-*_])(?:\s*\1){2,}\s*$/u;
    const QUOTE = /^\s*>\s?(.*)$/u;
    const LIST_ITEM = /^( *)([-*+]|\d+[.)])\s+(.*)$/u;
    const TABLE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/u;
    const BARE_URL = /^https?:\/\/[^\s<>"'`]+/iu;
    function joinSoftLines(lines) {
      let out = "";
      for (const raw of lines) {
        const line = String(raw).trim();
        if (line === "") continue;
        if (out === "") {
          out = line;
          continue;
        }
        const prev = out.at(-1);
        const next = line[0];
        const cjk = /[⺀-鿿豈-﫿＀-￯]/u;
        out += cjk.test(prev) && cjk.test(next) ? line : " " + line;
      }
      return out;
    }
    function parseInline(line) {
      const tokens = [];
      let rest = String(line ?? "");
      while (rest.length > 0) {
        const code = INLINE_CODE.exec(rest);
        if (code !== null) {
          tokens.push({ type: "code", text: (code[2] ?? code[3] ?? "").trim() });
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
        const bare = BARE_URL.exec(rest);
        if (bare !== null) {
          let url = bare[0];
          url = url.replace(/[，。；：！？、.,;:!?]+$/u, "");
          while (url.endsWith(")")) {
            const opens = (url.match(/\(/gu) ?? []).length;
            const closes = (url.match(/\)/gu) ?? []).length;
            if (closes > opens) url = url.slice(0, -1).replace(/[.,;:!?，。]+$/u, "");
            else break;
          }
          tokens.push({ type: "link", text: url, href: url });
          rest = bare[0].slice(url.length) + rest.slice(bare[0].length);
          continue;
        }
        const boldEm = /^\*\*\*([^*]+)\*\*\*/u.exec(rest);
        if (boldEm !== null) {
          tokens.push({ type: "strongEm", text: boldEm[1] });
          rest = rest.slice(boldEm[0].length);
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
        const plain = /^[^`\[\]*_~hH\n]+/u.exec(rest);
        if (plain !== null) {
          tokens.push({ type: "text", text: plain[0] });
          rest = rest.slice(plain[0].length);
          continue;
        }
        const nonUrl = /^https?:?(?!\/\/)./iu.exec(rest);
        if (nonUrl !== null) {
          tokens.push({ type: "text", text: nonUrl[0] });
          rest = rest.slice(nonUrl[0].length);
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
            if (quoted !== null) {
              body.push(quoted[1]);
              index += 1;
              continue;
            }
            if (/^\s*$/u.test(lines[index]) && QUOTE.test(lines[index + 1] ?? "")) {
              body.push("");
              index += 1;
              continue;
            }
            break;
          }
          blocks.push({ type: "quote", text: body.join("\n") });
          continue;
        }
        if (line.includes("|") && index + 1 < lines.length && TABLE_RULE.test(lines[index + 1])) {
          const splitRow = (value) => {
            const clean = value.trim().replace(/^\|/u, "").replace(/(?<!\\)\|$/u, "").replace(/\\\|/gu, "\0");
            return clean.split("|").map((cell) => cell.trim().replace(/\u0000/gu, "|"));
          };
          const align = splitRow(lines[index + 1]).map((cell) => {
            const left = cell.startsWith(":"), right = cell.endsWith(":");
            return left && right ? "center" : right ? "right" : left ? "left" : void 0;
          });
          const header = splitRow(line);
          const rows = [];
          index += 2;
          while (index < lines.length && lines[index].includes("|") && !/^\s*$/u.test(lines[index])) {
            rows.push(splitRow(lines[index]));
            index += 1;
          }
          const block = { type: "table", header, rows };
          if (align.some((value) => value !== void 0)) {
            Object.defineProperty(block, "align", { value: align, enumerable: false });
          }
          blocks.push(block);
          continue;
        }
        const item = LIST_ITEM.exec(line);
        if (item !== null) {
          const ordered = /^\d/u.test(item[2]);
          const items = [];
          const details = [];
          const nextItemIndex = (from) => {
            let cursor = from;
            while (cursor < lines.length && /^\s*$/u.test(lines[cursor])) cursor += 1;
            return cursor;
          };
          while (index < lines.length) {
            index = nextItemIndex(index);
            const next = index < lines.length ? LIST_ITEM.exec(lines[index]) : null;
            if (next === null || /^\d/u.test(next[2]) !== ordered || next[1].length >= 2) break;
            let bodyText = next[3];
            let checked;
            const task = /^\[([ xX])\]\s+(.*)$/u.exec(bodyText);
            if (task !== null) {
              checked = task[1].toLowerCase() === "x";
              bodyText = task[2];
            }
            items.push(bodyText);
            details.push(checked === void 0 ? { text: bodyText } : { text: bodyText, checked });
            index += 1;
            while (index < lines.length) {
              const raw = lines[index];
              if (/^\s*$/u.test(raw)) {
                const ahead2 = nextItemIndex(index);
                const after2 = ahead2 < lines.length ? LIST_ITEM.exec(lines[ahead2]) : null;
                if (after2 !== null && after2[1].length >= 2 && /^\d/u.test(after2[2]) === ordered) {
                  index = ahead2;
                  continue;
                }
                break;
              }
              const indent = /^( *)/u.exec(raw)[1].length;
              const sub = LIST_ITEM.exec(raw);
              if (indent >= 2 && sub !== null) {
                details[details.length - 1].sub = details[details.length - 1].sub ?? [];
                details[details.length - 1].sub.push(sub[3]);
                index += 1;
              } else if (indent >= 2) {
                details[details.length - 1].text = joinSoftLines([details[details.length - 1].text, raw]);
                index += 1;
              } else {
                break;
              }
            }
            const ahead = nextItemIndex(index);
            const after = ahead < lines.length ? LIST_ITEM.exec(lines[ahead]) : null;
            if (after !== null && after[1].length === 0 && /^\d/u.test(after[2]) === ordered) {
              index = ahead;
              continue;
            }
            break;
          }
          const block = { type: "list", ordered, items };
          if (details.some((entry, i) => entry.checked !== void 0 || entry.text !== items[i] || entry.sub && entry.sub.length)) {
            Object.defineProperty(block, "details", { value: details, enumerable: false });
          }
          blocks.push(block);
          continue;
        }
        const paragraph = [line];
        index += 1;
        while (index < lines.length && !startsBlock(lines[index], lines[index + 1])) {
          paragraph.push(lines[index]);
          index += 1;
        }
        blocks.push({ type: "paragraph", text: joinSoftLines(paragraph) });
      }
      return blocks;
    }
    function renderInline(tokens, depth = 0) {
      const nested = (text) => depth >= 4 ? [text] : renderInline(parseInline(text), depth + 1);
      return tokens.map((token, index) => {
        const key = "i" + index;
        if (token.type === "code") return h("code", { key, className: "dsh-comfyui-md-inline-code" }, token.text);
        if (token.type === "strong") return h("strong", { key }, ...nested(token.text));
        if (token.type === "strongEm") return h("strong", { key, className: "dsh-comfyui-md-strongem" }, h("em", null, ...nested(token.text)));
        if (token.type === "em") return h("em", { key }, ...nested(token.text));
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
          const label = token.text === token.href ? [token.text] : nested(token.text);
          return h("a", { key, href: token.href, target: "_blank", rel: "noreferrer noopener" }, ...label);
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
    function renderMarkdown(text, t, preserveLines = false) {
      if (preserveLines) {
        const lines = String(text ?? "").replace(/\r\n?/gu, "\n").split("\n");
        return h("div", { className: "dsh-comfyui-md dsh-comfyui-md-plain" }, ...lines.map((line, index) => h(
          "div",
          { key: "l" + index, className: "dsh-comfyui-md-line" },
          line.length > 0 ? renderInline(parseInline(line)) : "\xA0"
        )));
      }
      return h("div", { className: "dsh-comfyui-md" }, ...parseMarkdown(text).map((block, index) => {
        const key = "b" + index;
        if (block.type === "code") return h(CodeBlock, { key, lang: block.lang, text: block.text, t });
        if (block.type === "heading") return h("h" + Math.min(4, block.level + 1), { key, className: "dsh-comfyui-md-heading", "data-level": Math.min(4, block.level + 1) }, ...renderInline(parseInline(block.text)));
        if (block.type === "hr") return h("hr", { key, className: "dsh-comfyui-md-rule" });
        if (block.type === "quote") {
          return h(
            "blockquote",
            { key, className: "dsh-comfyui-md-quote" },
            ...parseMarkdown(block.text).map((inner, innerIndex) => h(
              "p",
              { key: "q" + innerIndex, className: "dsh-comfyui-md-quote-p" },
              ...renderInline(parseInline(inner.text ?? ""))
            ))
          );
        }
        if (block.type === "list") {
          const items = block.details ?? block.items.map((item) => ({ text: item }));
          const children = items.map((entry, itemIndex) => {
            const isTask = entry.checked !== void 0;
            const bodyChildren = renderInline(parseInline(entry.text));
            if (Array.isArray(entry.sub) && entry.sub.length > 0) {
              bodyChildren.push(h(
                "ul",
                { key: "sub", className: "dsh-comfyui-md-list dsh-comfyui-md-sublist" },
                ...entry.sub.map((subItem, subIndex) => h("li", { key: subIndex }, ...renderInline(parseInline(subItem))))
              ));
            }
            const kids = [];
            if (isTask) kids.push(h("span", { key: "check", className: "dsh-comfyui-md-check", "aria-hidden": true }, entry.checked ? "\u2713" : ""));
            kids.push(h("span", { key: "body", className: isTask ? "dsh-comfyui-md-task-body" : void 0 }, ...bodyChildren));
            return h("li", {
              key: itemIndex,
              className: isTask ? "dsh-comfyui-md-task" : void 0,
              "data-checked": isTask ? String(entry.checked) : void 0
            }, ...kids);
          });
          return h(block.ordered ? "ol" : "ul", { key, className: "dsh-comfyui-md-list" }, ...children);
        }
        if (block.type === "table") {
          const align = block.align ?? [];
          const alignStyle = (colIndex) => align[colIndex] ? { textAlign: align[colIndex] } : void 0;
          const headRow = h("tr", null, ...block.header.map((cell, cellIndex) => h("th", { key: cellIndex, style: alignStyle(cellIndex) }, ...renderInline(parseInline(cell)))));
          const bodyRows = block.rows.map((row, rowIndex) => h("tr", { key: rowIndex }, ...block.header.map((_, cellIndex) => h("td", { key: cellIndex, style: alignStyle(cellIndex) }, ...renderInline(parseInline(row[cellIndex] ?? ""))))));
          return h(
            "div",
            { key, className: "dsh-comfyui-md-table-wrap" },
            h("table", { className: "dsh-comfyui-md-table" }, h("thead", null, headRow), h("tbody", null, ...bodyRows))
          );
        }
        return h("p", { key, className: "dsh-comfyui-md-p" }, ...renderInline(parseInline(block.text)));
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
    return { parseInline, parseMarkdown, renderInline, renderMarkdown, copyText, CodeBlock, CopyRow };
  }

  // client/assistant/commands.js
  var PRINTABLE_ASCII = /^[\x20-\x7e]*$/u;
  var DIACRITIC = /[\u0300-\u036f]/gu;
  var STROKED = (
    /** @type {Record<string, string>} */
    {
      "\xF8": "o",
      "\xD8": "O",
      "\u0142": "l",
      "\u0141": "L",
      "\u0111": "d",
      "\u0110": "D",
      "\xF0": "d",
      "\xD0": "D",
      "\u0131": "i",
      "\u0127": "h",
      "\u0126": "H",
      "\u0167": "t",
      "\u0166": "T"
    }
  );
  var STROKED_CHAR = /[øØłŁđĐðÐıħĦŧŦ]/gu;
  function stripSearch(value) {
    if (PRINTABLE_ASCII.test(value)) return value;
    return value.normalize("NFKD").replace(DIACRITIC, "").normalize("NFKC").replace(STROKED_CHAR, (char) => STROKED[char]);
  }
  function foldSearch(value) {
    return stripSearch(value).toLowerCase();
  }
  var WORD_CHAR = /[\p{L}\p{N}]/u;
  var UPPER_CHAR = /\p{Lu}/u;
  var LOWER_CHAR = /\p{Ll}/u;
  var UNSPACED_CHAR = /[\p{scx=Han}\p{scx=Hira}\p{scx=Kana}\p{scx=Hang}]/u;
  function searchWordStart(chars, index) {
    if (index === 0) return true;
    const char = chars[index];
    const previous = chars[index - 1];
    return !WORD_CHAR.test(previous) || UNSPACED_CHAR.test(char) || UPPER_CHAR.test(char) && LOWER_CHAR.test(previous);
  }
  function subsequenceScore(term, name) {
    const termChars = [...term];
    const nameChars = [...name];
    if (termChars.length === 0 || nameChars.length === 0) return void 0;
    let best;
    for (let start = 0; start < nameChars.length; start++) {
      if (!searchWordStart(nameChars, start)) continue;
      if (nameChars[start].toLowerCase() !== termChars[0].toLowerCase()) continue;
      let at = start + 1;
      let matched = 1;
      for (let i = 1; i < termChars.length; i++) {
        const target = termChars[i].toLowerCase();
        while (at < nameChars.length && nameChars[at].toLowerCase() !== target) at++;
        if (at >= nameChars.length) break;
        matched++;
        at++;
      }
      if (matched < termChars.length) continue;
      const span = at - start;
      const score = 0.85 * (termChars.length / span) + 0.1 * (1 - start / nameChars.length);
      best = best === void 0 ? score : Math.max(best, score);
    }
    return best;
  }
  function termScore(term, keys) {
    let best;
    const take = (score) => {
      best = best === void 0 ? score : Math.max(best, score);
    };
    for (const key of keys) {
      const at = key.folded.indexOf(term.folded);
      if (at === 0) take(4);
      else if (at > 0) take(3);
      else {
        const score = subsequenceScore(term.stripped, key.stripped);
        if (score !== void 0) take(2 + Math.min(score, 0.99));
      }
    }
    return best;
  }
  function searchRows(items, query, keysOf) {
    const terms = query.trim().split(/\s+/u).map((term) => ({ stripped: stripSearch(term), folded: foldSearch(term) })).filter((term) => term.folded !== "");
    if (terms.length === 0) return [...items];
    const ranked = [];
    items.forEach((item, index) => {
      const keys = keysOf(item).filter((value) => typeof value === "string" && value !== "").map((value) => ({ stripped: stripSearch(
        /** @type {string} */
        value
      ), folded: foldSearch(
        /** @type {string} */
        value
      ) }));
      let score = 0;
      for (const term of terms) {
        const hit = termScore(term, keys);
        if (hit === void 0) return;
        score += hit;
      }
      ranked.push({ item, index, score });
    });
    ranked.sort((left, right) => right.score - left.score || left.index - right.index);
    return ranked.map((entry) => entry.item);
  }
  function createCommands({ h }) {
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
          kind: (
            /** @type {'command'} */
            "command"
          ),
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
    function skillRows(skills, t) {
      if (!Array.isArray(skills)) return [];
      const rows = [];
      for (const skill of skills) {
        const name = typeof skill?.name === "string" ? skill.name : "";
        if (name.length === 0) continue;
        const description = typeof skill?.description === "string" ? skill.description : "";
        const detail = skill?.modelInvocable === false ? description.length > 0 ? `${t("menuUserOnly")} \xB7 ${description}` : t("menuUserOnly") : description;
        rows.push({
          kind: (
            /** @type {'skill'} */
            "skill"
          ),
          name,
          label: name,
          detail,
          // A skill inserts its literal `/name ` reference; the Host expands it
          // when the line is sent, so it is claimed, never run here.
          glyph: null,
          action: "claim",
          more: false
        });
      }
      return rows;
    }
    function slashMenu(commands, query, t, skills) {
      const sections = commandSections(commands, t);
      const skillList = skillRows(skills, t);
      if (query.length === 0) {
        return [...sections, { title: t("sectionSkills"), rows: skillList }].filter((section) => section.rows.length > 0);
      }
      const commandRows = searchRows(
        sections.flatMap((section) => section.rows),
        query,
        (row) => [row.name, row.label]
      );
      const matchedSkills = searchRows(skillList, query, (row) => [row.name]);
      return [
        { title: t("sectionCommands"), rows: commandRows },
        { title: t("sectionSkills"), rows: matchedSkills }
      ].filter((section) => section.rows.length > 0);
    }
    function lineCommand(message, commands) {
      if (!Array.isArray(commands) || typeof message !== "string") return null;
      const match = /^\/([a-z][a-z0-9_-]*)(?=$|[\t\n\r ])/u.exec(message.trim());
      if (match === null) return null;
      const name = match[1];
      return commands.some((command) => command?.name === name) ? name : null;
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
    return { commandSections, skillRows, slashMenu, lineCommand, commandGlyph, commandOutcome };
  }

  // client/assistant/tools.js
  function toolDetail(value) {
    const text = typeof value === "string" ? value.trim() : JSON.stringify(value) ?? "";
    return text.length > 65536 ? text.slice(0, 65536) + "\u2026" : text;
  }
  function parsed(text) {
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }
  function prettyDetail(text) {
    const value = parsed(text);
    return value && typeof value === "object" ? JSON.stringify(value, null, 2) : text;
  }
  var actions = {
    comfyui_graph_read: ["readingGraph", "readGraph"],
    comfyui_edit: ["editingGraph", "editedGraph"],
    comfyui_run: ["generatingImage", "runReturned"],
    comfyui_progress: ["checkingRun", "checkedRun"],
    comfyui_outputs: ["readingOutputs", "readOutputs"],
    comfyui_screenshot: ["takingShot", "tookShot"],
    comfyui_library: ["searchingLibrary", "searchedLibrary"],
    comfyui_media: ["inspectingMedia", "inspectedMedia"],
    comfyui_node_info: ["readingNodes", "readNodes"],
    comfyui_cancel: ["cancellingRun", "cancelReturned"],
    comfyui_workflow_save: ["savingGraph", "savedGraph"],
    comfyui_workflow_load: ["openingGraph", "openedGraph"],
    comfyui_workflow_list: ["listingGraphs", "listedGraphs"],
    comfyui_workflow_check: ["checkingGraph", "checkedGraph"],
    comfyui_workflow_switch: ["switchingGraph", "switchedGraph"],
    comfyui_workflow_close: ["closingGraph", "closedGraph"],
    comfyui_workflow_export: ["exportingGraph", "exportedGraph"],
    comfyui_workflow_import: ["importingGraph", "importedGraph"]
  };
  var titles = {
    bash: "toolTitleBash",
    pwsh: "toolTitlePwsh",
    read: "toolTitleRead",
    read_image: "toolTitleReadImage",
    write: "toolTitleWrite",
    edit: "toolTitleEdit",
    apply_patch: "toolTitleEdit",
    grep: "toolTitleGrep",
    glob: "toolTitleGlob",
    web_search: "toolTitleWebSearch",
    web_fetch: "toolTitleFetch",
    run_code: "toolTitleCode"
  };
  var queryArrayTools = /* @__PURE__ */ new Set(["grep", "glob", "web_search"]);
  var summaryKeys = {
    bash: ["description", "command"],
    pwsh: ["description", "command"],
    read: ["path", "file_path", "url"],
    read_image: ["path", "file_path", "url"],
    write: ["path", "file_path"],
    edit: ["path", "file_path"],
    apply_patch: ["path", "file_path"],
    grep: ["query", "pattern", "url"],
    glob: ["pattern", "path"],
    web_search: ["query", "url"],
    web_fetch: ["url"],
    run_code: ["description"]
  };
  var summaryFallbacks = ["description", "command", "path", "file_path", "query", "pattern", "url", "name"];
  function toolTitle(row, info, t) {
    const key = titles[row.name ?? ""];
    return key === void 0 ? info.label : t(key);
  }
  function toolSummary(row) {
    const raw = typeof row.args === "string" ? row.args.trim() : "";
    const args = parsed(raw);
    const values = args !== null && typeof args === "object" && !Array.isArray(args) ? args : null;
    let text = "";
    if (values !== null) {
      if (queryArrayTools.has(row.name ?? "") && Array.isArray(values.queries)) {
        const queries = values.queries.filter((query) => typeof query === "string" && query.trim() !== "").map((query) => query.split(/\r?\n/u, 1)[0]);
        if (queries.length > 0) text = queries.join(", ");
      }
      if (text === "") {
        for (const key of [...summaryKeys[row.name ?? ""] ?? [], ...summaryFallbacks]) {
          if (typeof values[key] === "string" && values[key].trim() !== "") {
            text = values[key];
            break;
          }
        }
      }
      if (text === "") {
        for (const value of Object.values(values)) {
          if (typeof value === "string" && value.trim() !== "") {
            text = value;
            break;
          }
        }
      }
    } else if (raw !== "") {
      text = raw.split(/\r?\n/u, 1)[0];
    }
    return text.replace(/\s+/gu, " ").trim().slice(0, 160);
  }
  function describeTool(row, t) {
    const name = row.name ?? "";
    const result = parsed(row.result ?? "");
    const state = result?.state ?? result?.result?.state;
    const running = row.status === "running";
    const failed = row.status === "error" || result?.ok === false || result?.history?.status?.status_str === "error" || ["partial", "rollback_failed", "rolled_back", "unknown"].includes(state) || result?.status === "submission_unknown";
    const action = actions[name];
    let label = action ? t(action[running ? 0 : 1]) : name.replace(/^comfyui_/u, "").replaceAll("_", " ");
    if (failed) {
      if (state === "rolled_back") label = t("editRestored");
      else if (state === "rollback_failed") label = t("editRestoreFailed");
      else if (state === "unknown" || result?.status === "submission_unknown") label = t("unknownOutcome");
      else if (state === "partial") label = t("editPartial");
      else if (result?.syncError) label = t("editSyncFailed");
      else if (action) label = name === "comfyui_edit" ? t("editFailed") : t("toolFailed");
    } else if (!running && name === "comfyui_edit") {
      const ops = result?.result?.operations;
      if (Array.isArray(ops) && ops.length && ops.length === result.applied && ops.every((op) => op?.id != null)) {
        label = t("editedNodes").replace("{{n}}", String(new Set(ops.map((op) => String(op.id))).size));
      } else if (Number.isSafeInteger(result?.applied)) label = t("appliedChanges").replace("{{n}}", String(result.applied));
    } else if (!running && name === "comfyui_run") {
      if (result?.cancelled) label = t("runStopped");
      else if (result?.timedOut) label = t("runWaitExpired");
      else if (row.images?.length || result?.images?.length) label = t("imageComplete");
      else if (result?.queued) label = t("imageQueued");
    }
    const changes = Array.isArray(result?.overrides) ? result.overrides.filter((change) => change?.nodeId != null && typeof change.field === "string" && Object.hasOwn(change, "from") && Object.hasOwn(change, "to")) : [];
    return { label, changes, status: failed ? "error" : running ? "running" : "done" };
  }

  // client/assistant/history.js
  var DOCK_HISTORY_WINDOW = { maxMessages: 500, turnWindow: { minMessages: 50, minTurns: 2 } };
  var DOCK_POLL_WINDOW = { maxMessages: 40 };
  var DOCK_OBSERVED_LIMIT = 200;
  var dockTurnLabels = /* @__PURE__ */ new Map([
    ["error", "assistantTurnFailed"],
    ["aborted", "assistantTurnAborted"],
    ["blocked", "assistantTurnBlocked"],
    ["interrupted", "assistantTurnInterrupted"],
    ["max-tokens", "assistantTurnMaxTokens"]
  ]);
  function dockText(content) {
    return Array.isArray(content) ? content.filter((block) => block?.type === "text" && typeof block.text === "string").map((block) => block.text).join("\n").trim() : "";
  }
  function reasoningText(text) {
    if (typeof text !== "string" || text === "") return "";
    if (text[0] !== "<") return text;
    const opening = "<signature>";
    if (opening.startsWith(text)) return "";
    if (!text.startsWith(opening)) return text;
    const closing = "</signature>";
    const end = text.indexOf(closing, opening.length);
    if (end === -1) return "";
    let start = end + closing.length;
    while (start < text.length) {
      if (text[start] === "\n") start++;
      else if (text[start] === "\r" && text[start + 1] === "\n") start += 2;
      else break;
    }
    return text.slice(start);
  }
  function dockReasoning(content) {
    if (!Array.isArray(content)) return "";
    return content.filter((block) => block?.type === "reasoning" && typeof block.text === "string").map((block) => reasoningText(block.text)).join("\n").trim();
  }
  function dockContextLabel(source) {
    if (source === null || typeof source !== "object") return "";
    const names = (list, field) => {
      if (!Array.isArray(list)) return [];
      const seen = [];
      for (const item of list) {
        const value = item?.[field];
        if (typeof value === "string" && value.length > 0 && !seen.includes(value)) seen.push(value);
      }
      return seen;
    };
    if (source.kind === "session-reference") {
      const labels = names(source.references, "label");
      if (labels.length > 0) return labels.join(", ");
    } else if (source.kind === "agent-instructions") {
      const paths = names(source.changes, "path");
      if (paths.length > 0) return paths.join(", ");
    } else if (source.kind === "skill-invocation" && typeof source.name === "string" && source.name.length > 0) {
      return source.name;
    }
    return typeof source.kind === "string" ? source.kind : "";
  }
  function recordsBaseSeq(records) {
    let base;
    for (const record of Array.isArray(records) ? records : []) {
      const seq = record?.type === "event" ? record.event?.seq : void 0;
      if (typeof seq === "number" && (base === void 0 || seq < base)) base = seq;
    }
    return base;
  }
  function olderShownRows(rows, windowRows, windowBase) {
    const known = new Set(windowRows.map((row) => row.id));
    return rows.filter((row) => {
      if (known.has(row.id)) return false;
      const seq = Number.parseInt(String(row.id), 10);
      return Number.isFinite(seq) && (typeof windowBase !== "number" || seq < windowBase);
    });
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
    let parsed2 = null;
    if (text !== "") {
      try {
        parsed2 = JSON.parse(text);
      } catch {
        parsed2 = null;
      }
    }
    if (questionRecord(parsed2) && parsed2.pending === true) {
      row.questionState = "continued";
      if (row.status !== "error") row.status = "done";
      delete row.result;
      return;
    }
    const errored = data.isError === true || message?.isError === true;
    if (!errored && Array.isArray(row.questions)) {
      const answers = questionAnswersMatching(row.questions, parsed2);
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
    let baseSeq;
    let revision;
    let attempt = null;
    const remember = (id) => {
      if (typeof id !== "string") return;
      observed.add(id);
      if (observed.size > DOCK_OBSERVED_LIMIT) observed.delete(observed.values().next().value);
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
            const text = dockText(message.content);
            let parsed2 = null;
            if (text !== "") {
              try {
                parsed2 = JSON.parse(text);
              } catch {
                parsed2 = null;
              }
            }
            rows = rows.map((item) => {
              if (item.callId !== callId || !Array.isArray(item.questions)) return item;
              const answers = questionAnswersMatching(item.questions, parsed2) ?? [];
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
        if (isUser && message.source?.kind !== "user") {
          const text = dockText(message.content);
          if (text === "") return;
          row = { id: String(seq), role: "context", text };
          const label = dockContextLabel(message.source);
          if (label !== "") row.label = label;
          if (message.source?.kind === "session-reference") row.recall = true;
        } else {
          const rpcId = isUser ? message.source?.rpcId : void 0;
          remember(rpcId);
          const text = dockText(message.content);
          const images = dockImages(message.content);
          const reasoning = isUser ? "" : dockReasoning(message.content);
          if (text === "" && !images.length) {
            if (reasoning !== "") {
              const reasoningRow = { id: String(seq), role: "reasoning", text: reasoning };
              if (typeof time === "number") reasoningRow.at = time;
              rows.push(reasoningRow);
            }
            return;
          }
          if (reasoning !== "") {
            const reasoningRow = { id: String(seq) + "-reasoning", role: "reasoning", text: reasoning };
            if (typeof time === "number") reasoningRow.at = time;
            rows.push(reasoningRow);
          }
          row = { id: String(seq), role: isUser ? "user" : "assistant", text };
          if (images.length) row.images = images;
          if (typeof rpcId === "string") row.rpcId = rpcId;
          if (isUser && typeof message.id === "string") row.messageId = message.id;
          if (!isUser && typeof data.usage?.outputTokens === "number") row.tokens = data.usage.outputTokens;
        }
      } else if (event.type === "tool/call") {
        const name = typeof data.name === "string" && data.name.length > 0 ? data.name : "tool";
        row = { id: String(seq), role: "tool", name, text: name, status: "running" };
        if (typeof data.callId === "string" && data.callId !== "") row.callId = data.callId;
        const args = toolDetail(data.arguments);
        if (args !== "" && !/^\{\s*\}$/u.test(args)) row.args = args;
        if (name === "ask_user_question") {
          const questions = parseClientQuestions(data.arguments);
          if (questions !== null) {
            row.questions = questions;
            row.questionState = "open";
            delete row.args;
          }
        }
        if (typeof data.callId === "string") calls.set(data.callId, row);
      } else if (event.type === "tool/result") {
        const callId = data.toolCallId ?? data.message?.toolCallId ?? data.message?.source?.callId;
        const call = calls.get(callId);
        if (call === void 0) return;
        const result = toolDetail(dockText(data.message?.content) || data.error?.message || data.message?.error?.message || "");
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
    }
    function accept(frame) {
      if (frame.type === "snapshot") {
        rows = [];
        calls.clear();
        observed.clear();
        turn = null;
        cursor = frame.cursor;
        truncated = frame.hasMore === true;
        baseSeq = recordsBaseSeq(frame.records);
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
          }).join(""),
          reasoning: active.stream.map((member) => {
            if (member.type === "reasoning-chunks") return member.texts.join("");
            return member.type === "chunk" && member.chunk?.type === "reasoning-delta" ? member.chunk.text : "";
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
          attempt.reasoning = "";
        }
        append(event);
      } else if (frame.type === "assistant-stream") {
        const live = frame.frame;
        if (live.revision !== (revision ?? 0) + 1) throw new Error("Assistant stream revision skipped");
        revision = live.revision;
        if (live.type === "start") {
          if (attempt !== null) throw new Error("Assistant stream attempt did not end");
          attempt = { id: live.attemptId, turn: live.turn, step: live.step, after: live.startedAfterSeq, next: 0, text: "", reasoning: "" };
        } else if (attempt !== null && attempt.id === live.attemptId) {
          if (live.index !== attempt.next) throw new Error("Assistant stream chunk skipped");
          if (live.type === "chunk") {
            attempt.next += 1;
            if (live.chunk?.type === "text-delta") attempt.text += live.chunk.text;
            else if (live.chunk?.type === "reasoning-delta") attempt.reasoning += live.chunk.text;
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
      /**
       * Prepend one older page of durable records. The caller pages by the
       * previous window's first seq, the same way DSH's `loadOlder` does.
       * @param {readonly any[]} records - older session history records.
       * @param {boolean} hasMore - whether still older records exist.
       */
      prepend: (records, hasMore) => {
        const page = createDockHistory();
        page.accept({ type: "snapshot", cursor: -1, records: Array.isArray(records) ? records : [], hasMore: hasMore === true });
        const view = page.read();
        const known = new Set(rows.map((row) => row.id));
        rows = [...view.rows.filter((row) => !known.has(row.id)), ...rows];
        for (const id of view.observed) {
          observed.add(id);
          if (observed.size > DOCK_OBSERVED_LIMIT) observed.delete(observed.values().next().value);
        }
        truncated = hasMore === true;
        if (typeof view.baseSeq === "number" && (baseSeq === void 0 || view.baseSeq < baseSeq)) baseSeq = view.baseSeq;
      },
      read: () => ({
        cursor,
        turn,
        rows: [...rows],
        truncated,
        live: attempt?.text.trim() ?? "",
        liveReasoning: attempt === null ? "" : reasoningText(attempt.reasoning).trim(),
        observed: new Set(observed),
        baseSeq
      })
    };
  }
  function dockRowsFromRecords(records) {
    const history = createDockHistory();
    history.accept({ type: "snapshot", cursor: -1, records: Array.isArray(records) ? records : [] });
    return history.read().rows;
  }
  function dockView(history, state, reconnecting) {
    const { turn, rows, truncated, live, observed } = history;
    const liveReasoning = typeof history.liveReasoning === "string" ? history.liveReasoning : "";
    const admitted = new Set(rows.filter((row) => row.role === "user").flatMap((row) => [row.rpcId, row.messageId].filter(Boolean)));
    const queue = [];
    for (const item of state?.queue ?? []) {
      if (!["queued", "steering"].includes(item.placement) || admitted.has(item.rpcId) || admitted.has(item.id)) continue;
      const text = dockText(item.content);
      if (text !== "") {
        queue.push({
          id: "queue-" + item.id,
          role: "user",
          text,
          status: item.placement === "steering" ? "steering" : "queued",
          rpcId: item.rpcId,
          messageId: item.id
        });
      }
    }
    const running = turn !== null && (state === null || turn.seq > state.cursor) ? turn.running : state?.running === true;
    return { rows, queue, running, reconnecting, truncated, live, liveReasoning, observed };
  }
  function watchDesk(sessionId, { lookup, load, publish, adopt, identify, retryMs = 2e3 }, signal) {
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
    let activeJournal = null;
    let olderBusy = false;
    let olderExhausted = false;
    let followAssistantStream = true;
    let followTurnWindow = true;
    const alive = () => !signal.aborted && !replaced;
    const foldOlder = (rows, read, previousBase) => {
      const kept = olderShownRows(rows, read.rows, read.baseSeq);
      if (kept.length === 0) return read;
      let baseSeq = read.baseSeq;
      for (const row of kept) {
        const seq = Number.parseInt(String(row.id), 10);
        if (Number.isFinite(seq) && (typeof baseSeq !== "number" || seq < baseSeq)) baseSeq = seq;
      }
      if (typeof previousBase === "number" && (typeof baseSeq !== "number" || previousBase < baseSeq)) baseSeq = previousBase;
      const observed = new Set(read.observed);
      for (const row of kept) {
        if (typeof row.rpcId === "string") observed.add(row.rpcId);
        if (typeof row.messageId === "string") observed.add(row.messageId);
      }
      return { ...read, rows: [...kept, ...read.rows], observed, baseSeq };
    };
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
        const body = await load(signal, void 0, history.rows.length > 0 ? DOCK_POLL_WINDOW : void 0);
        if (!alive() || native || body?.ok !== true) return;
        if (typeof body.sessionId === "string" && body.sessionId !== sessionId) {
          if (adopt(body.sessionId) === false) return;
          replaced = true;
          return;
        }
        if (!Array.isArray(body.rows)) return;
        const cursor = typeof body.cursor === "number" ? body.cursor : history.cursor;
        if (cursor < history.cursor) return;
        const previousRows = new Map(history.rows.map((row) => [row.id, row]));
        const bodyIds = new Set(body.rows.map((row) => row.id));
        const kept = history.rows.filter((row) => !bodyIds.has(row.id));
        const merged = kept.length > 0 ? [...kept, ...body.rows] : body.rows;
        const rows = merged.map((row) => {
          const previous = previousRows.get(row.id);
          return previous !== void 0 && JSON.stringify(row) === JSON.stringify(previous) ? previous : row;
        });
        const sameRows = rows.length === history.rows.length && rows.every((row, index) => row === history.rows[index]);
        const truncated = olderExhausted ? false : history.rows.length === 0 ? body.truncated === true : history.truncated;
        const baseSeq = kept.length > 0 && typeof history.baseSeq === "number" ? history.baseSeq : typeof body.baseSeq === "number" ? body.baseSeq : history.baseSeq;
        history = {
          cursor,
          rows: sameRows ? history.rows : rows,
          truncated,
          turn: body.turn ?? null,
          live: "",
          liveReasoning: "",
          observed: sameRows ? history.observed : new Set(rows.map((row) => row.rpcId).filter((id) => typeof id === "string")),
          baseSeq
        };
        rememberHttp(body.state ?? null);
        show();
      } catch {
      } finally {
        polling = false;
      }
    };
    const loadOlder = async () => {
      if (!alive() || olderBusy || !history.truncated || typeof history.baseSeq !== "number") return false;
      olderBusy = true;
      try {
        const remote = lookup();
        if (native && activeJournal !== null && typeof remote?.page === "function") {
          let result;
          try {
            const pageBase = { address: { kind: "session", sessionId }, throughSeq: history.baseSeq, beforeSeq: history.baseSeq };
            const page = followTurnWindow ? { ...pageBase, ...DOCK_HISTORY_WINDOW } : { ...pageBase, maxMessages: DOCK_HISTORY_WINDOW.maxMessages };
            try {
              result = await remote.page(page, signal);
            } catch (error) {
              const code = (
                /** @type {{ code?: string } | null} */
                error?.code
              );
              if (!followTurnWindow || code !== "gateway/input-invalid" && code !== "gateway/arguments-invalid") throw error;
              followTurnWindow = false;
              result = await remote.page({ ...pageBase, maxMessages: DOCK_HISTORY_WINDOW.maxMessages }, signal);
            }
          } catch {
            return false;
          }
          const snapshot2 = result?.value ?? result;
          if (!alive() || snapshot2 === null || typeof snapshot2 !== "object" || !Array.isArray(snapshot2.records)) return false;
          activeJournal.prepend(snapshot2.records, snapshot2.hasMore === true);
          const window2 = activeJournal.read();
          history = { ...foldOlder(history.rows, window2, history.baseSeq), truncated: snapshot2.hasMore === true };
          olderExhausted = snapshot2.hasMore !== true;
          show();
          return true;
        }
        const body = await load(signal, history.baseSeq);
        if (!alive() || body?.ok !== true || !Array.isArray(body.rows)) return false;
        const known = new Set(history.rows.map((row) => row.id));
        const olderRows = body.rows.filter((row) => !known.has(row.id));
        olderExhausted = body.truncated !== true;
        history = {
          ...history,
          rows: olderRows.length > 0 ? [...olderRows, ...history.rows] : history.rows,
          truncated: body.truncated === true,
          baseSeq: typeof body.baseSeq === "number" ? body.baseSeq : history.baseSeq
        };
        show();
        return true;
      } catch {
        return false;
      } finally {
        olderBusy = false;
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
      while (alive()) {
        const remote = lookup();
        if (typeof remote?.follow === "function") {
          const journal = createDockHistory();
          activeJournal = journal;
          try {
            const request = {
              address: { kind: "session", sessionId },
              ...followTurnWindow ? DOCK_HISTORY_WINDOW : { maxMessages: DOCK_HISTORY_WINDOW.maxMessages }
            };
            const frames = remote.follow(followAssistantStream ? { ...request, assistantStream: true } : request, signal);
            for await (const frame of frames) {
              if (!alive()) return;
              if (!native && frame.type !== "snapshot") throw new Error("Session follow did not open with a snapshot");
              journal.accept(frame);
              native = true;
              openedNative = true;
              httpState = null;
              const window2 = journal.read();
              const read = foldOlder(history.rows, window2, history.baseSeq);
              const older = read.rows.length > window2.rows.length;
              history = { ...read, truncated: olderExhausted ? false : older ? true : read.truncated };
              show();
            }
          } catch (error) {
            const code = (
              /** @type {{ code?: string } | null} */
              error?.code
            );
            if (!native && (code === "gateway/input-invalid" || code === "gateway/arguments-invalid")) {
              if (activeJournal === journal) activeJournal = null;
              if (followAssistantStream) {
                followAssistantStream = false;
                continue;
              }
              if (followTurnWindow) {
                followTurnWindow = false;
                continue;
              }
            }
          }
          if (activeJournal === journal) activeJournal = null;
          native = false;
          history = { ...history, live: "", liveReasoning: "" };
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
    return { refresh: poll, loadOlder };
  }

  // client/pages/workflows.js
  function createWorkflowBrowser({ React, icon, controls }) {
    const { createElement: h, useEffect, useLayoutEffect, useRef, useState } = React;
    const { useLibraryTask, SearchField, libraryButton, libraryStateBanner, libraryStartButton, pageHeading } = controls;
    function WorkflowPreview({ t, sessionId, selection, onBack, onOpen, onSaved, onDraft }) {
      const { run, busy, feedback, error, setError } = useLibraryTask(t);
      const invalid = error === t("duplicateWorkflow") || error === t("invalidName");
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
        onSaved(result.name);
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
        await onOpen(report.workflow, file, { label, copy, signal });
      }, "openingLibrary");
      const deps = report?.dependencies;
      const types = deps && [...new Set(deps.missingNodes.map((item) => item.type))];
      const nodeTypes = [...new Set((report?.workflow?.nodes ?? []).map((node) => node?.type).filter((type) => typeof type === "string"))];
      const source = selection.source;
      const hasFile = !!saved || !entry.workflow;
      const canSave = !busy && !invalid && !!name.trim() && name.trim() !== saved;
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
        pageHeading(entry.name, t("checkTitle"), source && h("a", { className: "dsh-comfyui-flow-source", href: source.url, target: "_blank", rel: "noopener noreferrer" }, t("sourcePage"), icon("external", 14))),
        source?.description && h(
          "details",
          { className: "dsh-comfyui-author-notes" },
          h("summary", null, t("authorNotes")),
          h("p", { dir: "auto" }, source.description)
        ),
        feedback,
        !report ? busy ? null : libraryButton(t("retry"), check) : h(
          React.Fragment,
          null,
          h(
            "div",
            { className: "dsh-comfyui-server-card dsh-comfyui-flow-review-card" },
            source && h("div", { className: "dsh-comfyui-sheet-hint" }, [source.name, source.author, source.base, source.format].filter(Boolean).join(" \xB7 ")),
            h(
              "div",
              { className: "dsh-comfyui-library-result", "data-status": deps.status },
              h("strong", null, t(deps.status === "clear" ? "checkClear" : deps.status === "missing" ? "checkMissing" : "checkUnknown")),
              h("p", null, graphCounts(t, report)),
              deps.status === "clear" ? null : libraryButton(t("askLibrary"), () => onDraft(dependencyDraft(t, entry, deps))),
              types.length ? h("p", null, t("missingTypes"), " \xB7 ", types.join(", ")) : null,
              ...[...deps.missingModels, ...deps.missingInputs ?? []].map((item) => h(
                "div",
                { key: `${item.nodeId}-${item.input}` },
                t(item.input === "image" ? "missingImages" : "missingFiles"),
                ` \xB7 #${item.nodeId} ${item.value}`,
                item.candidates.length ? h("details", { open: deps.missingModels.length + (deps.missingInputs?.length ?? 0) === 1 }, h("summary", null, t("installedOptions")), item.candidates.join(", ")) : null
              )),
              deps.unverified.length ? h(
                "details",
                null,
                h("summary", null, `${t("unchecked")} (${deps.unverified.length})`),
                deps.unverified.map((item, i) => h("p", { key: i }, [item.type, item.input, item.reason].filter(Boolean).join(" \xB7 ")))
              ) : null
            ),
            nodeTypes.length > 0 && h(
              "details",
              { className: "dsh-comfyui-card-fold" },
              h("summary", null, `${t("flowNodeTypes")} (${nodeTypes.length})`),
              h("div", { className: "dsh-comfyui-flow-types" }, nodeTypes.map((type) => h("span", { key: type }, type)))
            ),
            h("p", { className: "dsh-comfyui-sheet-hint" }, t(selection.canvas || !entry.workflow ? "canvasHint" : "reviewHint"))
          ),
          h(
            "div",
            { className: "dsh-comfyui-server-card dsh-comfyui-flow-actions-card" },
            saved ? h("strong", { className: "dsh-comfyui-sheet-saved", role: "status" }, t("savedWorkflow"), ` \xB7 workflows/${saved}.json`) : null,
            h(
              entry.workflow ? React.Fragment : "details",
              null,
              !entry.workflow && h("summary", null, t("saveWorkflow")),
              h(
                "form",
                { className: "dsh-comfyui-library-row", onSubmit: (event) => {
                  event.preventDefault();
                  if (canSave) void save();
                } },
                h("label", { className: "dsh-comfyui-sheet-hint", htmlFor: "dsh-comfyui-filename" }, t("fileName")),
                h("input", {
                  id: "dsh-comfyui-filename",
                  placeholder: t("fileName"),
                  value: name,
                  disabled: busy,
                  "aria-invalid": invalid,
                  "aria-describedby": "dsh-comfyui-flow-save-hint",
                  onChange: (event) => {
                    setName(event.target.value);
                    if (invalid) setError("");
                  }
                }),
                h("button", { type: "submit", className: "dsh-comfyui-button", "data-primary": !hasFile, disabled: !canSave }, icon("save"), t("saveWorkflow"))
              ),
              h("span", { id: "dsh-comfyui-flow-save-hint", className: "dsh-comfyui-sheet-hint" }, t("flowSaveHint"))
            ),
            !selection.canvas && h(
              "div",
              { className: "dsh-comfyui-library-row" },
              hasFile && h("span", { className: "dsh-comfyui-sheet-hint" }, t("flowCopyHint")),
              hasFile && libraryButton(t("openCopy"), () => open(true), busy),
              libraryButton(t(hasFile ? "openWorkflow" : "flowDraft"), () => open(), busy, hasFile)
            )
          )
        )
      );
    }
    function WorkflowBrowser({ t, sessionId, online, start, serverReady, onOpen, onSaved, readCanvas, canvasName, onDraft, discovery, heading }) {
      const { run, busy, feedback, error, errorCode, setError } = useLibraryTask(t);
      const [blockedItem, setBlockedItem] = useState(null);
      const fileInputRef = useRef(null);
      const [importing, setImporting] = useState(false);
      const invalid = error === t("duplicateWorkflow") || error === t("invalidName");
      const previous = online ? discovery.current : null;
      const [query, setQuery] = useState(previous?.query ?? "");
      const [sort, setSort] = useState(previous?.sort ?? (online ? "Most Downloaded" : "name"));
      const [period, setPeriod] = useState(previous?.period ?? "Week");
      const [filter, setFilter] = useState(previous?.filter ?? "");
      const [result, setResult] = useState(previous?.result ?? null);
      const [selection, setSelection] = useState(null);
      const [notes, setNotes] = useState(null);
      const [saveTarget, setSaveTarget] = useState(null);
      const [savedName, setSavedName] = useState("");
      const list = useRef(null);
      const scroll = useRef(previous?.scroll ?? 0);
      useLayoutEffect(() => () => {
        if (online) discovery.current = { query, sort, period, filter, result, scroll: selection ? scroll.current : list.current?.scrollTop };
      }, [online, query, sort, period, filter, result, selection]);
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
      const afterSave = (name) => {
        onSaved();
        if (online) return;
        setQuery("");
        setFilter("");
        setSavedName(name);
        void search();
      };
      const saveFile = (event) => {
        event.preventDefault();
        if (busy || invalid || !saveTarget.name.trim()) return;
        void run(async (signal) => {
          const { name } = saveTarget;
          const workflow = readCanvas();
          const file = await request({ action: "save", name, workflow }, signal);
          endSave();
          afterSave(file.name);
        }, "savingWorkflow");
      };
      const search = (next = false, { order = sort, input = query, range = period } = {}) => run(async (signal) => {
        setBlockedItem(null);
        if (online && !next) setResult(null);
        const term2 = next ? result.query : input.trim();
        const data = await request(online ? { action: "search", query: term2, sort: order, period: range, cursor: next ? result.nextCursor : "" } : { action: "local" }, signal);
        const combined = next ? [...result.items, ...data.items] : data.items;
        const items2 = online ? [...new Map(combined.map((item) => [item.versionId, item])).values()] : combined;
        setResult({ ...data, query: term2, items: items2 });
        if (!next && list.current) list.current.scrollTop = 0;
      });
      useLayoutEffect(() => {
        if (!result) void search();
      }, []);
      const choose = (loadFiles, canvas = false, source = null) => {
        trigger.current = document.activeElement;
        setSavedName("");
        setBlockedItem(null);
        return run(async (signal) => {
          try {
            const files = await loadFiles(signal);
            signal.throwIfAborted();
            scroll.current = list.current?.scrollTop ?? 0;
            setSelection({ files, canvas, named: !!canvasName, source });
          } catch (failure) {
            if (!signal.aborted && source && failure?.code === "civitai_access") {
              setBlockedItem(source);
            }
            throw failure;
          }
        });
      };
      useLayoutEffect(() => {
        if (selection || !list.current) return;
        list.current.scrollTop = scroll.current;
        trigger.current?.focus?.({ preventScroll: true });
      }, [selection]);
      const items = result?.items ?? [];
      const term = query.trim().toLowerCase();
      const folderOf = (item) => item.name.slice(0, item.name.lastIndexOf("/") + 1);
      const titleOf = (item) => item.name.slice(folderOf(item).length);
      const supported = (item) => !!item.format && item.sizeKB * 1024 <= 12e6;
      const { compare } = new Intl.Collator(void 0, { numeric: true, sensitivity: "base" });
      const folders = online ? [] : [...new Set(items.map((item) => `workflows/${folderOf(item)}`))].sort(compare);
      const rows = online ? items.filter((item) => !filter || (filter === "preview" ? supported(item) : item.format === filter)) : items.filter((item) => (!filter || `workflows/${folderOf(item)}` === filter) && item.name.toLowerCase().includes(term)).sort((a, b) => sort === "folder" ? compare(a.name, b.name) : compare(titleOf(a), titleOf(b)) * (sort === "desc" ? -1 : 1) || compare(a.name, b.name));
      useLayoutEffect(() => {
        if (selection || busy || !savedName) return;
        list.current?.querySelector("[data-recent]")?.scrollIntoView({ block: "nearest" });
      }, [selection, busy, savedName, result]);
      const top = () => {
        if (list.current) list.current.scrollTop = 0;
      };
      const updateQuery = (value) => {
        setQuery(value.slice(0, 120));
        if (!online) top();
        else if (!value && (result?.query || !result)) void search(false, { input: "" });
      };
      const reset = () => {
        setFilter("");
        if (!online || !items.length) updateQuery("");
        top();
      };
      const onlineError = online && error && (/Civitai HTTP 40[13]/.test(error) || !result && error === t("loginDownload") ? t("flowAccess") : /Civitai HTTP 429/.test(error) ? t("flowSlow") : error === t("offlineLibrary") || /Civitai HTTP 5|Invalid Civitai (response|results)/.test(error) ? t("flowOffline") : "");
      const loadError = !result && error ? onlineError || error : "";
      const loadBanner = loadError || (!online && result?.warning ? t("localWarning") : "");
      const wasReady = useRef(serverReady);
      useEffect(() => {
        const was = wasReady.current;
        wasReady.current = serverReady;
        if (!online && serverReady && !was && loadBanner && !busy) void search();
      }, [serverReady]);
      const pick = (file) => {
        if (file.size > 12e6) return setError(t("fileLimit"));
        setImporting(true);
        void choose(async (signal) => (await request({ action: "file" }, signal, file)).files).then(() => setImporting(false));
      };
      return h(
        React.Fragment,
        null,
        h("input", {
          type: "file",
          hidden: true,
          ref: fileInputRef,
          accept: ".json,.zip",
          onChange: (event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) pick(file);
          }
        }),
        h(
          "div",
          { className: "dsh-comfyui-contents", style: { display: selection ? "none" : "contents" } },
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
            !invalid && h("span", { className: "dsh-comfyui-sheet-hint dsh-comfyui-flow-note" }, t("flowSaveHint")),
            invalid && h("div", { className: "dsh-comfyui-sheet-message", id: "dsh-comfyui-save-error", role: "alert" }, error)
          ) : h(
            "form",
            { key: "search", className: "dsh-comfyui-flow-tools", onSubmit: (e) => {
              e.preventDefault();
              if (online) void search();
            } },
            h(
              "div",
              { className: "dsh-comfyui-library-row" },
              h(SearchField, { value: query, onChange: updateQuery, placeholder: t(online ? "findOnline" : "findLocal"), t }),
              online ? h("button", { className: "dsh-comfyui-button", type: "submit", "data-primary": true }, icon("search"), t("search")) : h("button", {
                className: "dsh-comfyui-button",
                type: "button",
                "data-check-canvas": true,
                disabled: busy,
                "aria-busy": busy ? "true" : void 0,
                onClick: () => choose(() => [{ name: canvasName || t("title"), workflow: readCanvas() }], true)
              }, icon("canvas"), t("checkCanvas")),
              !online && h("button", {
                type: "button",
                className: "dsh-comfyui-button",
                disabled: importing,
                "aria-busy": importing ? "true" : void 0,
                onClick: () => fileInputRef.current?.click()
              }, icon("upload"), t("selectFile")),
              !online && h("button", {
                type: "button",
                className: "dsh-comfyui-button",
                "data-primary": "true",
                "data-save-canvas": true,
                ref: saveButton,
                disabled: busy,
                "aria-busy": busy ? "true" : void 0,
                onClick: startSave
              }, icon("save"), t("saveCanvas"))
            ),
            h(
              "div",
              { className: "dsh-comfyui-library-row dsh-comfyui-flow-sort" },
              h("span", { role: "status", className: "dsh-comfyui-sheet-hint" }, result && !result.warning && [
                online && result.query ? t("flowResults").replace("{{query}}", () => result.query) : "",
                `${t(online ? "flowLoaded" : "local")} ${rows.length === items.length ? items.length : `${rows.length} / ${items.length}`}`
              ].filter(Boolean).join(" \xB7 ")),
              online && h("select", { "aria-label": t("flowPeriod"), "data-period": "", value: period, onChange: (e) => {
                setPeriod(e.target.value);
                void search(false, { range: e.target.value });
              } }, [["Day", "flowDay"], ["Week", "flowWeek"], ["Month", "flowMonth"], ["Year", "flowYear"], ["AllTime", "flowAllTime"]].map(([value, key]) => h("option", { key: value, value }, t(key)))),
              h("select", { "aria-label": t("sortBy"), value: sort, onChange: (e) => {
                setSort(e.target.value);
                if (online) void search(false, { order: e.target.value });
                else top();
              } }, (online ? [["Most Downloaded", "byDownloads"], ["Highest Rated", "byRating"], ["Newest", "byDate"]] : [["name", "flowNameAsc"], ["desc", "flowNameDesc"], ["folder", "flowPath"]]).map(([value, label]) => h("option", { key: value, value }, t(label)))),
              (online || folders.length > 1 || filter) && h(
                "select",
                {
                  "aria-label": t(online ? "flowFilter" : "flowFolders"),
                  value: filter,
                  onChange: (e) => {
                    setFilter(e.target.value);
                    top();
                  }
                },
                h("option", { value: "" }, t(online ? "flowAll" : "flowFolders")),
                online && h("option", { value: "preview" }, t("flowReady")),
                (online ? ["JSON", "ZIP"] : folders).map((value) => h("option", { key: value, value }, value))
              ),
              !online && h(
                "button",
                {
                  type: "button",
                  className: "dsh-comfyui-button",
                  "aria-label": t("flowRefresh"),
                  title: t("flowRefresh"),
                  disabled: busy,
                  "aria-busy": busy ? "true" : void 0,
                  onClick: () => {
                    setFilter("");
                    setSavedName("");
                    void search();
                  }
                },
                h(
                  "svg",
                  { width: 16, height: 16, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true },
                  h("path", { d: "M20 5v6h-6M20 11a8 8 0 1 0-1.3 5.5" })
                )
              )
            )
          ),
          saveTarget && invalid ? null : online && blockedItem && errorCode === "civitai_access" && !busy ? h(
            "div",
            { className: "dsh-comfyui-civitai-access", role: "alert" },
            h("p", { className: "dsh-comfyui-civitai-access-title" }, t("civitaiLoginTitle"), " \xB7 ", h("bdi", null, blockedItem.name)),
            h(
              "div",
              { className: "dsh-comfyui-civitai-access-actions" },
              h("a", { className: "dsh-comfyui-button", "data-primary": "true", href: blockedItem.url, target: "_blank", rel: "noopener noreferrer" }, t("openSourcePage"), icon("external", 14)),
              h("button", {
                type: "button",
                className: "dsh-comfyui-button",
                disabled: importing,
                "aria-busy": importing ? "true" : void 0,
                onClick: () => fileInputRef.current?.click()
              }, icon("upload"), t("importLocalFile"))
            ),
            h(
              "details",
              null,
              h("summary", null, t("civitaiKeySummary")),
              h("p", null, t("civitaiKeyHelp"))
            )
          ) : loadBanner && !busy ? libraryStateBanner(loadBanner, [
            libraryButton(t("retry"), () => search()),
            !online ? libraryStartButton(start, t) : null
          ].filter(Boolean)) : feedback,
          savedName && h("span", { className: "dsh-comfyui-sheet-saved", role: "status" }, `${t("savedWorkflow")} \xB7 workflows/${savedName}.json`),
          h(
            "div",
            { ref: list, className: "dsh-comfyui-library-list dsh-comfyui-flow-list", "aria-busy": busy, "data-kind": online ? "search" : "local", inert: saveTarget ? "inert" : void 0 },
            result && !result.warning && !rows.length && !busy ? h(
              "div",
              { className: "dsh-comfyui-flow-empty" },
              icon(items.length || online ? "search" : "library", 28),
              h("span", null, t(online ? items.length ? "flowNoneLoaded" : "flowNoResults" : items.length ? "noMatches" : "emptyLocal")),
              (filter || term || online && result.query) && libraryButton(t("flowReset"), reset)
            ) : null,
            ...rows.map((item, index) => {
              if (!online) return h(
                "article",
                { key: item.name, className: "dsh-comfyui-library-item", "data-recent": savedName === item.name ? "" : void 0 },
                h("span", { className: "dsh-comfyui-art", "aria-hidden": true }, icon("canvas", 20)),
                h(
                  "div",
                  null,
                  h("strong", { title: item.name }, titleOf(item)),
                  h("span", { className: "dsh-comfyui-sheet-hint", title: `workflows/${item.name}.json` }, `workflows/${folderOf(item)}`)
                ),
                h("button", {
                  type: "button",
                  className: "dsh-comfyui-button",
                  "aria-label": `${t("checkFlow")} ${item.name}`,
                  disabled: busy,
                  "aria-busy": busy ? "true" : void 0,
                  onClick: () => choose(() => [item])
                }, t("checkFlow"), icon("right", 14))
              );
              const info = [item.author, item.base];
              return h(
                "article",
                { key: item.versionId ?? index, className: "dsh-comfyui-library-item" },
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
                  h("span", { className: "dsh-comfyui-sheet-hint dsh-comfyui-flow-meta", title: info.filter(Boolean).join(" \xB7 ") }, info.filter(Boolean).join(" \xB7 ")),
                  item.description && h("button", {
                    type: "button",
                    className: "dsh-comfyui-flow-notes",
                    title: t("authorNotes"),
                    "aria-haspopup": "dialog",
                    onClick: () => setNotes(item)
                  }, h("span", { dir: "auto" }, item.description), icon("right", 14)),
                  h("span", { className: "dsh-comfyui-sheet-hint" }, `${item.downloads.toLocaleString()} ${t("downloads")}`),
                  h(
                    "div",
                    { className: "dsh-comfyui-library-row" },
                    supported(item) ? h("button", {
                      type: "button",
                      className: "dsh-comfyui-button",
                      "aria-label": `${t("checkFlow")} ${item.name}`,
                      disabled: busy,
                      "aria-busy": busy ? "true" : void 0,
                      onClick: () => choose(async (signal) => (await request({ action: "download", versionId: item.versionId }, signal)).files.map((file) => ({ ...file, versionId: item.versionId })), false, item)
                    }, t("checkFlow")) : h("span", { className: "dsh-comfyui-sheet-hint" }, t(item.format ? "tooLarge" : "sourceOnly")),
                    h("a", { href: item.url, target: "_blank", rel: "noopener noreferrer" }, t("sourcePage"), icon("external", 14))
                  )
                )
              );
            }),
            result?.nextCursor ? libraryButton(t("moreResults"), () => search(true), busy || query.trim() !== result.query, false, !!busy) : null
          )
        ),
        selection ? h(WorkflowPreview, {
          t,
          sessionId,
          selection,
          onBack: () => setSelection(null),
          onOpen,
          onDraft,
          onSaved: afterSave
        }) : null,
        notes !== null && selection === null ? h(AuthorNotesDialog, {
          item: notes,
          onClose: () => setNotes(null),
          t
        }) : null
      );
    }
    function AuthorNotesDialog({ item, onClose, t }) {
      const ref = useRef(null);
      useLayoutEffect(() => {
        const dialog = ref.current;
        const trigger = document.activeElement;
        dialog.showModal();
        dialog.querySelector("[data-notes-close]")?.focus({ preventScroll: true });
        return () => {
          dialog.close();
          if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
        };
      }, []);
      return h(
        "dialog",
        {
          ref,
          className: "dsh-comfyui-notes-dialog",
          "aria-label": `${t("authorNotes")} \xB7 ${item.name}`,
          onCancel: (event) => {
            event.preventDefault();
            onClose();
          },
          onKeyDown: (event) => {
            if (event.key === "Escape") event.stopPropagation();
          },
          onClick: (event) => {
            if (event.target === event.currentTarget) onClose();
          }
        },
        h(
          "header",
          null,
          h(
            "div",
            { className: "dsh-comfyui-notes-heading" },
            h("span", null, t("authorNotes")),
            h("strong", { title: item.name }, item.name)
          ),
          h("button", {
            type: "button",
            className: "dsh-comfyui-button dsh-comfyui-notes-close",
            "data-notes-close": "",
            "aria-label": t("close"),
            title: t("close"),
            onClick: onClose
          }, icon("clear", 16))
        ),
        h("div", { className: "dsh-comfyui-notes-body", dir: "auto", tabIndex: 0 }, item.description)
      );
    }
    return { WorkflowBrowser };
  }

  // client/pages/library.js
  var KIND_KEYS = Object.freeze({
    image: {
      label: "inputKindImage",
      upload: "uploadImage",
      hint: "uploadHintImage",
      format: "imageFormat",
      empty: "emptyInputImage",
      emptyTitle: "emptyInputImageTitle"
    },
    video: {
      label: "inputKindVideo",
      upload: "uploadVideo",
      hint: "uploadHintVideo",
      format: "videoFormat",
      empty: "emptyInputVideo",
      emptyTitle: "emptyInputVideoTitle"
    },
    audio: {
      label: "inputKindAudio",
      upload: "uploadAudio",
      hint: "uploadHintAudio",
      format: "audioFormat",
      empty: "emptyInputAudio",
      emptyTitle: "emptyInputAudioTitle"
    }
  });
  function kindKeys(kind) {
    if (kind === "video") return KIND_KEYS.video;
    if (kind === "audio") return KIND_KEYS.audio;
    return KIND_KEYS.image;
  }
  function canSwitchInputKind(nextKind, currentKind, uploading) {
    return nextKind !== currentKind && !uploading;
  }
  function createLibraryPage({ React, icon, controls, copyText }) {
    const { createElement: h, useEffect, useLayoutEffect, useRef, useState } = React;
    const { useLibraryTask, SearchField, libraryButton, libraryStateBanner, libraryStartButton, pageHeading, FilePicker, MediaPreview, mediaTile, MediaDeleteButton } = controls;
    const { WorkflowBrowser } = createWorkflowBrowser({ React, icon, controls });
    function ResourceBrowser({ t, sessionId, images, start, serverReady, addMedia, onDraft, canDelete = false }) {
      const { run, busy, feedback, error, setError } = useLibraryTask(t);
      const [kind, setKind] = useState("image");
      const [query, setQuery] = useState("");
      const [folder, setFolder] = useState(void 0);
      const [categories, setCategories] = useState(null);
      const [data, setData] = useState(null);
      const [notice, setNotice] = useState("");
      const [copied, setCopied] = useState("");
      const [uploads, setUploads] = useState({});
      const [preview, setPreview] = useState(null);
      const [uploading, setUploading] = useState("");
      const currentUploads = uploads[kind] ?? [];
      const uploaded = currentUploads[0];
      const keys = kindKeys(kind);
      const results = useRef(null);
      const pendingClear = useRef(false);
      useLayoutEffect(() => {
        if (results.current) results.current.scrollTop = 0;
      }, [kind, uploaded, data?.query]);
      const search = (target = folder, next = false, term = next ? data.query : query, keepNotice = false, nextKind = images ? kind : void 0) => {
        if (!next) pendingClear.current = false;
        return run(async (signal) => {
          if (!next) {
            if (!keepNotice) setNotice("");
            setFolder(target);
            setData(null);
          }
          const args = images ? { action: "inputs", kind: nextKind, folder: target, query: term, offset: next ? data.nextOffset : 0 } : { action: "models", folder: target, query: term, offset: next ? data.nextOffset : 0 };
          const page = await libraryRequest(sessionId, args, signal);
          if (!images) {
            setCategories(page.categories);
            setFolder(page.folder);
          }
          setData({
            ...page,
            query: term,
            kind: images ? page.kind ?? nextKind : void 0,
            items: next ? [.../* @__PURE__ */ new Set([...data.items, ...page.items])] : page.items
          });
        });
      };
      useEffect(() => {
        void search(folder, false, query, false, kind);
      }, [kind]);
      const selectKind = (nextKind) => {
        if (!canSwitchInputKind(nextKind, kind, uploading)) return;
        pendingClear.current = false;
        setPreview(null);
        setData(null);
        setKind(nextKind);
      };
      const clear = () => {
        setQuery("");
        void search(folder, false, "", !!uploaded);
      };
      useEffect(() => {
        if (!copied) return void 0;
        const timer = setTimeout(() => setCopied(""), 1600);
        return () => clearTimeout(timer);
      }, [copied]);
      useEffect(() => {
        if (busy || uploading || !pendingClear.current) return;
        pendingClear.current = false;
        if (!error && query === "" && data?.query) clear();
      }, [busy, uploading, error, query, data?.query, folder, uploaded]);
      const pinned = data ? currentUploads.filter((name) => name.toLowerCase().includes(data.query.trim().toLowerCase())) : [];
      const rows = pinned.length ? [.../* @__PURE__ */ new Set([...pinned, ...data.items])] : data?.items;
      const initialError = !data && error && !busy ? error : "";
      const wasReady = useRef(serverReady);
      useEffect(() => {
        const was = wasReady.current;
        wasReady.current = serverReady;
        if (serverReady && !was && initialError && !busy) void search();
      }, [serverReady]);
      const upload = (file) => {
        setNotice("");
        const uploadKind = kind;
        const uploadKeys = kindKeys(uploadKind);
        if (!uploadKindMatches(file.name, uploadKind)) return setError(t(uploadKeys.format));
        if (file.size > mediaLimit(uploadKind)) return setError(t("fileLimit"));
        setUploading(file.name);
        void run(async (signal) => {
          const requested = file.name.split(/[\\/]/).pop();
          const known = /* @__PURE__ */ new Set([...data?.items ?? [], ...uploads[uploadKind] ?? []]);
          const result = await libraryRequest(sessionId, { action: "upload" }, signal, file);
          const input = result?.input;
          if (typeof input !== "string" || input.length === 0) throw new Error("Unexpected upload response");
          const storedKind = MEDIA_KINDS.includes(result.kind) ? result.kind : uploadKind;
          setUploads((previous) => ({
            ...previous,
            [storedKind]: [input, ...(previous[storedKind] ?? []).filter((name) => name !== input)]
          }));
          const label = input !== requested ? t("uploadCopy") : known.has(requested) ? t("uploadKept") : t("uploaded");
          setNotice(`${label} \xB7 ${input !== requested ? `${requested} \u2192 ` : ""}${input}`);
          setData((current) => current ?? { kind: uploadKind, query, items: [], total: 0, nextOffset: null });
        }, "mediaUploading").finally(() => {
          setUploading((current) => current === file.name ? "" : current);
        });
      };
      const tileKind = images ? data?.kind ?? kind : void 0;
      return h(
        React.Fragment,
        null,
        images ? h(
          "div",
          { className: "dsh-comfyui-kind-switch", role: "group", "aria-label": t("inputKindLabel") },
          MEDIA_KINDS.map((entry) => h("button", {
            key: entry,
            type: "button",
            "data-kind": entry,
            "aria-pressed": kind === entry ? "true" : "false",
            disabled: !!uploading,
            onClick: () => selectKind(entry)
          }, t(kindKeys(entry).label)))
        ) : null,
        h(
          "form",
          { className: "dsh-comfyui-library-row dsh-comfyui-media-tools", onSubmit: (event) => {
            event.preventDefault();
            if (!busy) void search();
          } },
          categories ? h(
            "select",
            { value: folder, "aria-label": t("pickFolder"), title: t("pickFolder"), disabled: busy, onChange: (event) => {
              if (!busy) void search(event.target.value);
            } },
            categories.map((name) => h("option", { key: name, value: name }, name))
          ) : null,
          h(SearchField, { value: query, placeholder: t("filterFiles"), t, onChange: (value) => {
            setQuery(value.slice(0, 120));
            if (value !== "") pendingClear.current = false;
            else if (shouldReloadAfterClear(value, uploading, !!data?.query, busy)) clear();
            else if (busy || uploading) pendingClear.current = true;
          } }),
          h("button", { className: "dsh-comfyui-button", type: "submit", disabled: busy, "aria-busy": busy ? "true" : void 0, "data-primary": !images ? "true" : void 0 }, icon("search"), t("search")),
          !images ? h("button", {
            className: "dsh-comfyui-button dsh-comfyui-icon-button",
            type: "button",
            disabled: busy,
            title: t("modelRefresh"),
            "aria-label": t("modelRefresh"),
            onClick: () => {
              void search(folder);
            }
          }, icon("refresh")) : null,
          images ? h(FilePicker, {
            images,
            kind,
            busy,
            label: t(keys.upload),
            title: t(keys.hint),
            accept: mediaAccept(kind),
            onFile: upload
          }) : null
        ),
        uploading ? h(
          "div",
          { className: "dsh-comfyui-media-upload", role: "status" },
          h("progress", { "aria-label": t("mediaUploading") }),
          h("span", null, `${t("mediaUploading")} ${uploading}`)
        ) : initialError ? libraryStateBanner(initialError, [
          libraryButton(t("retry"), () => search()),
          libraryStartButton(start, t)
        ].filter(Boolean)) : feedback,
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
        data && !rows.length && !busy ? h(
          "div",
          { className: "dsh-comfyui-page-empty", role: "status" },
          h(
            "p",
            { className: "dsh-comfyui-empty-title" },
            data.query.trim() ? t("noMatchesTitle") : images ? t(keys.emptyTitle) : t("emptyModelsTitle")
          ),
          h(
            "p",
            { className: "dsh-comfyui-sheet-hint" },
            data.query.trim() ? t("noMatches") : images ? t(keys.empty) : folder ? t("emptyModelsPath").replace("{{folder}}", folder) : t("emptyModels")
          )
        ) : null,
        !images && rows?.length ? h(
          "p",
          { className: "dsh-comfyui-sheet-hint dsh-comfyui-model-count" },
          `${t("mediaInstalled")} ${data.total ?? rows.length}`
        ) : null,
        h(
          "div",
          { ref: results, className: `dsh-comfyui-library-list ${images ? "dsh-comfyui-gallery" : "dsh-comfyui-models"}`, "data-kind": images ? "inputs" : "models" },
          rows?.map((name) => {
            if (images) return h(
              "article",
              { className: "dsh-comfyui-media-card", key: name, "data-recent": notice && name === uploaded ? "" : void 0 },
              mediaTile({ name, url: `${panelUrl}view?${new URLSearchParams({ type: "input", filename: name })}`, kind: tileKind, t, onPreview: setPreview }),
              h(
                "div",
                { className: "dsh-comfyui-media-card-actions" },
                libraryButton(t("addMedia"), () => run(() => addMedia({ name, kind: tileKind })), busy),
                canDelete && deletableMediaName(name, "input") ? h(MediaDeleteButton, {
                  t,
                  busy,
                  name,
                  scope: "input",
                  onDelete: (fileName) => {
                    const shownUploads = currentUploads;
                    const deleteKind = tileKind;
                    void run(async (signal) => {
                      await libraryRequest(sessionId, { action: "delete-input", name: fileName }, signal);
                      setUploads((previous) => ({
                        ...previous,
                        [deleteKind]: (previous[deleteKind] ?? []).filter((item) => item !== fileName)
                      }));
                      setData((current) => current && (current.kind ?? deleteKind) === deleteKind ? inputPageAfterDelete(current, shownUploads, fileName) : current);
                      setNotice("");
                    });
                  }
                }) : null
              )
            );
            const parts = name.split(/[\\/]/);
            const filename = parts.pop();
            const path = [data.folder, ...parts].join("/");
            const isCopied = copied === name;
            return h(
              "article",
              { className: "dsh-comfyui-model-row", key: name },
              icon("models", 17),
              h("div", { title: `${data.folder}/${name}` }, h("strong", null, filename), h("span", null, path)),
              h("button", {
                className: "dsh-comfyui-button dsh-comfyui-icon-button dsh-comfyui-model-copy",
                type: "button",
                title: isCopied ? t("copiedName") : `${t("copyName")} \xB7 ${name}`,
                "aria-label": `${t("copyName")} \xB7 ${filename}`,
                onClick: async () => {
                  setNotice("");
                  setError("");
                  if (await copyText(name)) setCopied(name);
                  else setError(t("copyFailed"));
                }
              }, icon(isCopied ? "check" : "copy"))
            );
          }),
          data?.nextOffset != null ? libraryButton(t("moreResults"), () => search(folder, true), busy) : null
        ),
        preview && h(MediaPreview, { ...preview, onClose: () => setPreview(null), t })
      );
    }
    function LibraryPage({ page, t, sessionId, start, serverReady, onOpen, onSaved, readCanvas, addMedia, canvasName, onDraft, discovery, canDelete }) {
      const [title, hint] = {
        inputs: ["inputTitle", "inputHint"],
        models: ["modelTitle", "modelHint"],
        civitai: ["findFlows", "discoverIntro"],
        library: ["myFlows", "localFolder"]
      }[page];
      const heading = pageHeading(t(title), hint && t(hint));
      return h(
        "section",
        { className: "dsh-comfyui-page dsh-comfyui-library", "aria-label": t(title) },
        ["inputs", "models"].includes(page) ? h(React.Fragment, null, heading, h(ResourceBrowser, { t, sessionId, images: page === "inputs", start, serverReady, addMedia, onDraft, canDelete })) : h(WorkflowBrowser, { t, sessionId, online: page === "civitai", start, serverReady, readCanvas, onOpen, onSaved, canvasName, onDraft, discovery, heading })
      );
    }
    return { LibraryPage };
  }

  // client/output-poll.js
  var idleStatuses = /* @__PURE__ */ new Set(["completed", "error", "interrupted", "cancelled", "lost"]);
  function pollOutputs(read, page = document) {
    let controller = new AbortController();
    let timer;
    async function poll(signal) {
      const status = await read(signal);
      if (signal.aborted) return;
      const idle = status === null || idleStatuses.has(status);
      timer = setTimeout(() => void poll(signal), idle ? 1e4 : 2e3);
    }
    function stop() {
      controller.abort();
      clearTimeout(timer);
    }
    function resume() {
      stop();
      if (page.hidden) return;
      controller = new AbortController();
      void poll(controller.signal);
    }
    page.addEventListener("visibilitychange", resume);
    resume();
    return () => {
      page.removeEventListener("visibilitychange", resume);
      stop();
    };
  }

  // client/pages/outputs.js
  var COPY_LABEL_KEYS = Object.freeze({
    image: "copyingImage",
    video: "copyingVideo",
    audio: "copyingAudio"
  });
  var MEDIA_LABEL_KEYS = Object.freeze({
    image: "mediaImage",
    video: "mediaVideo",
    audio: "mediaAudio"
  });
  function createOutputsPage({ React, icon, controls, stateUrl }) {
    const { createElement: h, useEffect, useLayoutEffect, useRef, useState } = React;
    const { useLibraryTask, SearchField, libraryButton, libraryStateBanner, pageHeading, MediaPreview, mediaTile, MediaDeleteButton } = controls;
    function RunSummary(props) {
      const { run, t, onSelect = () => {
      }, onMore = () => {
      } } = props;
      const query = props.query ?? "";
      if (run === null) return h(
        "div",
        { className: "dsh-comfyui-run-empty" },
        h("span", { className: "dsh-comfyui-empty-icon", "aria-hidden": true }, icon("latest-run", 26)),
        h("p", { className: "dsh-comfyui-empty-title", role: "status" }, t("runEmptyTitle")),
        h("p", { className: "dsh-comfyui-sheet-hint" }, t("runEmptyHint"))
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
      const node = run.node == null ? "" : t("runNode").replace("{{node}}", () => String(run.node));
      const progress = run.status === "running" ? runLabel(run, t) : run.status === "error" ? node : "";
      const notice = Object.hasOwn(observation, run.observation) ? t(observation[run.observation]) : "";
      const listed = Array.isArray(props.runs) ? props.runs : [];
      const latest = listed[0]?.promptId;
      const selected = (props.promptId ?? run.promptId) || latest || run.promptId;
      const choices = listed.some((item) => item.promptId === selected) ? listed : [...listed, { promptId: selected, submittedAt: run.startedAt }];
      const allItems = Array.isArray(run.items) ? run.items : [];
      const hasFiles = allItems.length > 0;
      const formatTime = (time) => time == null ? "" : new Date(time).toLocaleString(void 0, { hour12: false });
      const historyChoices = choices.map((item) => {
        const time = formatTime(item.submittedAt);
        return {
          item,
          time,
          label: [item.promptId === latest ? t("runNewest") : "", time || item.promptId.slice(0, 8)].filter(Boolean).join(" \xB7 ")
        };
      });
      const labelCounts = /* @__PURE__ */ new Map();
      for (const { label: label2 } of historyChoices) labelCounts.set(label2, (labelCounts.get(label2) ?? 0) + 1);
      const history = h(
        "div",
        { className: "dsh-comfyui-library-row dsh-comfyui-run-list" },
        hasFiles ? h(SearchField, {
          value: query,
          placeholder: t("filterPage"),
          t,
          onChange: (value) => props.onQuery?.(value)
        }) : null,
        choices.length > 1 ? h("select", {
          className: "dsh-comfyui-input",
          "aria-label": t("runHistory"),
          value: selected,
          onChange: (event) => onSelect(event.target.value === latest ? "" : event.target.value)
        }, historyChoices.map(({ item, time, label: label2 }) => {
          const shortId = item.promptId.slice(0, 8);
          return h(
            "option",
            { key: item.promptId, value: item.promptId, title: item.promptId },
            labelCounts.get(label2) > 1 && time ? `${label2} \xB7 ${shortId}` : label2
          );
        })) : null,
        props.promptId && latest ? libraryButton(t("runLatest"), () => onSelect("")) : null
      );
      if (selected !== run.promptId) return h(
        "div",
        { className: "dsh-comfyui-sheet-body" },
        history,
        props.readFailed ? null : h("span", { className: "dsh-comfyui-sheet-hint", role: "status" }, t("runLoading"))
      );
      const needle = query.trim().toLowerCase();
      const items = needle === "" ? allItems : allItems.filter((item) => String(item.filename ?? "").toLowerCase().includes(needle));
      const complete = run.status === "completed" || run.status === "success";
      const label = run.status === "unknown" && notice ? notice : complete && !hasFiles && (run.offset ?? 0) === 0 ? t("runNoImages") : t(Object.hasOwn(status, run.status) ? status[run.status] : "runUnknown");
      const submitted = choices.find((item) => item.promptId === selected)?.submittedAt ?? run.startedAt;
      const details = h(
        "details",
        { className: "dsh-comfyui-media-details", key: run.promptId },
        h("summary", null, t("mediaDetails")),
        submitted == null ? null : h("span", null, formatTime(submitted)),
        h("code", { className: "dsh-comfyui-run-id", title: "prompt_id" }, run.promptId)
      );
      const info = h(
        "div",
        { className: hasFiles ? "dsh-comfyui-run-info" : "dsh-comfyui-page-empty" },
        hasFiles ? null : h("span", { className: "dsh-comfyui-empty-icon", "aria-hidden": true }, icon("latest-run", 26)),
        h("strong", { className: hasFiles ? "dsh-comfyui-run-result" : "dsh-comfyui-empty-title", role: "status", "data-status": run.status }, label),
        notice && notice !== label ? h("span", { className: "dsh-comfyui-sheet-hint" }, notice) : null,
        progress ? h("span", { className: "dsh-comfyui-sheet-hint" }, progress) : null,
        details
      );
      return h(
        React.Fragment,
        null,
        hasFiles || choices.length > 1 || props.promptId && latest ? history : null,
        info,
        run.status === "error" && props.onDraft && run.promptId ? libraryStateBanner(run.error || label, [libraryButton(t("runDiagnose"), () => {
          const target = { promptId: run.promptId };
          props.onDraft([t("runDiagnoseDraft"), node, `comfyui_progress ${JSON.stringify(target)}`].filter(Boolean).join("\n"));
        })]) : run.error ? h("div", { className: "dsh-comfyui-sheet-message", role: "alert" }, run.error) : null,
        Array.isArray(run.overrides) && run.overrides.length > 0 ? h("span", { className: "dsh-comfyui-sheet-hint", role: "status" }, t("runOverrides").replace("{{fields}}", () => run.overrides.map((item) => `${item.nodeId}.${item.field}`).join(", "))) : null,
        hasFiles ? h(
          "div",
          { className: "dsh-comfyui-run-main" },
          items.length > 0 ? h(
            "ul",
            { className: "dsh-comfyui-run-images dsh-comfyui-gallery" },
            items.map((item) => {
              const url = `${panelUrl}view?${new URLSearchParams({ filename: item.filename, subfolder: item.subfolder, type: "output" })}`;
              const kind = resolveMediaKind(item.kind, item.filename);
              const supportedImage = kind === "image" && /\.(png|jpe?g|webp)$/i.test(item.filename);
              const reusable = Boolean(props.onReuse);
              const deletable = props.canDelete && !item.subfolder && deletableMediaName(item.filename, "output");
              return h(
                "li",
                { key: item.id, className: "dsh-comfyui-media-card" },
                mediaTile({
                  name: item.filename,
                  url,
                  kind,
                  t,
                  output: true,
                  onPreview: props.onPreview && ((preview) => {
                    const target = { promptId: run.promptId, outputIds: [item.id], mode: "attach" };
                    const reviewDraft = supportedImage && item.id && run.promptId ? `${t("runReviewDraft")}
comfyui_outputs ${JSON.stringify(target)}` : void 0;
                    props.onPreview({ ...preview, reviewDraft });
                  })
                }),
                reusable || deletable ? h(
                  "div",
                  { className: "dsh-comfyui-media-card-actions" },
                  reusable ? h("button", {
                    className: "dsh-comfyui-button dsh-comfyui-reuse",
                    type: "button",
                    disabled: props.busy,
                    "aria-busy": props.busy ? "true" : void 0,
                    onClick: () => props.onReuse(item)
                  }, t("copyInput")) : null,
                  deletable ? h(MediaDeleteButton, {
                    t,
                    busy: props.busy,
                    name: item.filename,
                    scope: "output",
                    onDelete: () => props.onDelete?.(item)
                  }) : null
                ) : null
              );
            })
          ) : h(
            "div",
            { className: "dsh-comfyui-page-empty" },
            h("p", { className: "dsh-comfyui-sheet-hint", role: "status" }, t("noPageMatches")),
            libraryButton(t("clearFilter"), () => props.onQuery?.(""))
          )
        ) : null,
        run.previousOffset == null && run.nextOffset == null ? null : h(
          "div",
          { className: "dsh-comfyui-run-pages" },
          run.previousOffset != null ? libraryButton(t("runPrevious"), () => onMore(run.previousOffset)) : h("span"),
          run.nextOffset != null ? libraryButton(t("runMore"), () => onMore(run.nextOffset)) : null
        )
      );
    }
    function OutputsPage({ sessionId, t, onCanvas, onDraft, initialPromptId, canDelete = false }) {
      const { run, busy, feedback, setError } = useLibraryTask(t);
      const sheet = useRef(null);
      const [preview, setPreview] = useState(null);
      const [copy, setCopy] = useState(null);
      const [promptId, setPromptId] = useState(initialPromptId);
      const [query, setQuery] = useState("");
      const [page, setPage] = useState(null);
      const [body, setBody] = useState(void 0);
      const [readFailed, setReadFailed] = useState(false);
      const [refresh, setRefresh] = useState(0);
      const revalidate = useRef(true);
      useLayoutEffect(() => {
        if (sheet.current) sheet.current.scrollTop = 0;
      }, [body?.run?.promptId, body?.run?.offset]);
      useEffect(() => {
        return pollOutputs(async (lifetime) => {
          try {
            const params = new URLSearchParams({ sessionId });
            if (revalidate.current) {
              params.set("refresh", "1");
              revalidate.current = false;
            }
            if (promptId !== "") params.set("promptId", promptId);
            if (page) {
              params.set("offset", String(page.offset));
              params.set("pageFor", page.promptId);
            }
            const signal = AbortSignal.any([lifetime, AbortSignal.timeout(5e3)]);
            const response = await panelFetch(`${stateUrl}?${params}`, { cache: "no-store", signal });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const next = await response.json();
            if (next?.ok !== true || !Array.isArray(next.runs) || next.run !== null && !Array.isArray(next.run?.items)) {
              throw new Error("Missing run state");
            }
            if (!lifetime.aborted) {
              if (page && next.run?.promptId !== page.promptId) setPage(null);
              setBody(next);
              setReadFailed(false);
            }
            return next.run === null ? null : next.run.status ?? "unknown";
          } catch {
            if (!lifetime.aborted) setReadFailed(true);
            return "unknown";
          }
        });
      }, [page, promptId, sessionId, refresh]);
      useEffect(() => {
        if (!page || body?.run?.promptId !== page.promptId || (body.run.offset ?? 0) !== page.offset) return;
        const turn = outputPageAfterEmpty(body.run);
        if (turn !== void 0) setPage(turn);
      }, [body, page]);
      const activeCopy = copy?.promptId === body?.run?.promptId ? copy : null;
      const content = h(
        React.Fragment,
        null,
        feedback,
        activeCopy?.input ? h(
          "span",
          { className: "dsh-comfyui-sheet-saved", role: "status" },
          `${t("copiedInput")} \xB7 ${t(MEDIA_LABEL_KEYS[activeCopy.kind] ?? "mediaFile")} \xB7 ${activeCopy.input}`
        ) : null,
        readFailed ? h("div", { className: "dsh-comfyui-sheet-message", role: "status" }, t("runReadFailed")) : null,
        body === void 0 ? readFailed ? null : h("div", { className: "dsh-comfyui-sheet-hint", role: "status" }, t("runLoading")) : h(RunSummary, {
          run: body.run,
          runs: body.runs,
          t,
          busy,
          promptId,
          readFailed,
          query,
          onQuery: setQuery,
          canDelete,
          onDraft,
          onDelete: (item) => {
            const target = body.run;
            return run(async (signal) => {
              await libraryRequest(sessionId, deleteOutputArgs(target, item), signal);
              setBody((current) => {
                if (!current?.run) return current;
                const nextRun = outputRunAfterDelete(current.run, target, item.id);
                return nextRun === current.run ? current : { ...current, run: nextRun };
              });
              revalidate.current = true;
              setRefresh((value) => value + 1);
            });
          },
          onPreview: (item) => setPreview({ ...item, run: body.run }),
          onSelect: (id) => {
            revalidate.current = true;
            setPromptId(id);
            setPage(null);
            setCopy(null);
            setError("");
          },
          onMore: (offset) => setPage(offset ? { promptId: body.run.promptId, offset } : null),
          onReuse: (item) => {
            const kind = resolveMediaKind(item.kind, item.filename);
            return run(async (signal) => {
              setCopy({ promptId: body.run.promptId, kind });
              const result = await libraryRequest(sessionId, { action: "reuse", promptId: body.run.promptId, outputId: item.id }, signal);
              const storedKind = Object.hasOwn(MEDIA_LABEL_KEYS, result?.kind) ? result.kind : kind;
              setCopy({ promptId: body.run.promptId, input: result.input, kind: storedKind });
            }, COPY_LABEL_KEYS[kind] ?? "waitingLibrary");
          }
        })
      );
      return h(
        "section",
        { className: "dsh-comfyui-page dsh-comfyui-run-sheet", ref: sheet, "aria-label": t("outputs") },
        pageHeading(t("outputTitle"), t("outputIntro"), body?.run ? libraryButton(t("runCanvas"), onCanvas, false) : null),
        content,
        preview && h(MediaPreview, {
          ...preview,
          onClose: () => setPreview(null),
          t,
          onReview: preview.reviewDraft && (() => {
            setPreview(null);
            onDraft(preview.reviewDraft);
          })
        })
      );
    }
    return { OutputsPage, RunSummary };
  }

  // client/assistant/menus.js
  function createDockMenus({ React, icon, deskRemote, commandOutcome, commandGlyph, remoteCall }) {
    const { createElement: h, useCallback, useEffect, useRef, useState } = React;
    return function useDockMenus({ sessionId, epoch, t, inputRef, setDraft, setSlashDismissed, setSlashIndex, setNote, slashOpen }) {
      const [menu, setMenu] = useState(null);
      const [modelPane, setModelPane] = useState("root");
      const [modelQuery, setModelQuery] = useState("");
      const [modelHighlight, setModelHighlight] = useState(0);
      const modelMenuRef = useRef(
        /** @type {HTMLDivElement | null} */
        null
      );
      const searchInputRef = useRef(
        /** @type {HTMLInputElement | null} */
        null
      );
      const modelCellRef = useRef(
        /** @type {HTMLButtonElement | null} */
        null
      );
      const effortCellRef = useRef(
        /** @type {HTMLButtonElement | null} */
        null
      );
      const [confirmPreset, setConfirmPreset] = useState(null);
      const [options, setOptions] = useState(null);
      const [menuBusy, setMenuBusy] = useState(false);
      const [menuError, setMenuError] = useState("");
      const held = useRef({ model: null, preset: null });
      const generation = epoch.current;
      function closeMenu() {
        setMenu(null);
        setConfirmPreset(null);
      }
      function resetMenu() {
        held.current = { model: null, preset: null };
        setOptions(null);
        setMenuBusy(false);
        setMenuError("");
        setModelPane("root");
        setModelQuery("");
        setModelHighlight(0);
        closeMenu();
      }
      const loadOptions = useCallback(async () => {
        const requestedEpoch = epoch.current;
        const session = deskRemote("session");
        const models = deskRemote("models");
        const presets = deskRemote("permissionPresets");
        const commands = deskRemote("commands");
        const skills = deskRemote("skills");
        const catalog = await remoteCall(() => models === null ? session?.modelCatalog() : models.catalog());
        const presetCatalog = presets === null ? null : await remoteCall(() => presets.catalog());
        const listed = sessionId === null || commands === null ? null : await remoteCall(() => commands.list(sessionId));
        const listedSkills = sessionId === null || skills === null ? null : await remoteCall(() => skills.list({ sessionId }));
        const projected = session === null || sessionId === null ? null : await remoteCall(() => session.projections({ sessionId }));
        if (requestedEpoch !== epoch.current) return;
        const values = projected?.ok === true && projected.value?.kind === "sequenced" ? projected.value.values : null;
        const projectedModel = resolveProjectedModel(values?.modelSelection);
        let model = projectedModel !== null ? projectedModel : catalog?.ok === true ? catalog.value?.default ?? null : null;
        const heldModel = held.current.model;
        if (heldModel !== null) {
          const same = model?.provider === heldModel.provider && model?.model === heldModel.model && (model?.reasoningEffort ?? void 0) === (heldModel.reasoningEffort ?? void 0);
          if (same) held.current.model = null;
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
          commands: listed?.ok === true && Array.isArray(listed.value) ? listed.value : [],
          skills: listedSkills?.ok === true && Array.isArray(listedSkills.value?.skills) ? listedSkills.value.skills : []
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
        if (where !== "stay") setMenu(null);
        void loadOptions();
      };
      const chooseModel = (provider, model, reasoningEffort = void 0, keepMenuOpen = false) => {
        setMenuBusy(true);
        setMenuError("");
        const session = deskRemote("session");
        if (session === null || sessionId === null) {
          setMenuBusy(false);
          finishOption(null);
          return;
        }
        void remoteCall(() => session.selectModel({
          sessionId,
          provider,
          model,
          ...typeof reasoningEffort === "string" && reasoningEffort !== "" ? { reasoningEffort } : {}
        })).then((result) => {
          if (generation !== epoch.current) return;
          const selected = result?.ok === true ? result.value?.selected ?? { provider, model } : null;
          if (selected !== null && typeof selected.provider === "string") {
            held.current.model = selected;
            setOptions((current) => current === null ? current : { ...current, model: selected, modelFailed: false });
          }
          finishOption(result, keepMenuOpen ? "stay" : "menu");
          if (result?.ok === true && !keepMenuOpen) inputRef.current?.focus({ preventScroll: true });
        }).finally(() => {
          if (generation === epoch.current) setMenuBusy(false);
        });
      };
      const selectedModelEntry = () => {
        if (options?.model == null) return null;
        for (const group of options.models) {
          if (group?.id !== options.model.provider || !Array.isArray(group.models)) continue;
          const entry = group.models.find((item) => item?.id === options.model.model);
          if (entry) return entry;
        }
        return null;
      };
      const effortChoices = () => {
        if (options?.model == null) return [];
        return modelEffortChoices(selectedModelEntry(), String(options.model.provider), t);
      };
      const selectedModelName = () => {
        if (options?.model == null) return t("model");
        const entry = selectedModelEntry();
        return typeof entry?.name === "string" && entry.name !== "" ? entry.name : String(options.model.model);
      };
      const currentEffortText = () => {
        const entry = selectedModelEntry();
        if (entry === null) return void 0;
        if (entry.reasoning === void 0) return options?.model?.reasoningEffort;
        const effective = currentEffortId();
        if (effective === void 0) return t("effortDefault");
        const match = (entry.reasoning.efforts ?? []).find((level) => level?.id === effective);
        return typeof match?.name === "string" && match.name !== "" ? match.name : String(effective);
      };
      const currentEffortId = () => {
        const entry = selectedModelEntry();
        return options?.model?.reasoningEffort ?? entry?.reasoning?.defaultEffort;
      };
      const chooseEffort = (effortId) => {
        if (options?.model == null) return;
        if (currentEffortId() === effortId) {
          setMenu(null);
          inputRef.current?.focus({ preventScroll: true });
          return;
        }
        chooseModel(options.model.provider, options.model.model, effortId, false);
      };
      const chooseModelEntry = (provider, model) => {
        if (options?.model != null && options.model.provider === provider && options.model.model === model) {
          setMenu(null);
          inputRef.current?.focus({ preventScroll: true });
          return;
        }
        chooseModel(provider, model, void 0, false);
      };
      const openModelMenu = () => {
        setOptions(null);
        void loadOptions();
        setModelPane("root");
        setModelQuery("");
        setModelHighlight(0);
        setMenu("model");
      };
      const closeModelMenu = (focusInput) => {
        setMenu(null);
        setModelPane("root");
        setModelQuery("");
        setModelHighlight(0);
        if (focusInput) inputRef.current?.focus({ preventScroll: true });
      };
      const drillModelPane = (next) => {
        setModelPane(next);
        setModelQuery("");
        setModelHighlight(0);
        requestAnimationFrame(() => {
          const container = modelMenuRef.current;
          if (container === null) return;
          if (next === "model" && searchInputRef.current !== null) searchInputRef.current.focus();
          else {
            const checked = container.querySelector('button[role="menuitemradio"][aria-checked="true"]') ?? container.querySelector('button[role="menuitemradio"], button[role="menuitem"]');
            checked?.focus();
          }
        });
      };
      const backModelPane = () => {
        if (modelPane === "root") {
          closeModelMenu(true);
          return;
        }
        const previous = modelPane;
        setModelPane("root");
        setModelQuery("");
        setModelHighlight(0);
        requestAnimationFrame(() => (previous === "model" ? modelCellRef.current : effortCellRef.current)?.focus());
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
          if (generation !== epoch.current) return;
          const failed = result === null || result.ok !== true || result.value === void 0;
          if (!failed) {
            held.current.preset = value;
            setOptions((current) => current === null ? current : { ...current, preset: value });
          }
          finishOption(failed ? { ok: false, error: { message: result?.error?.message || t("optionFailed") } } : result);
        }).finally(() => {
          if (generation === epoch.current) setMenuBusy(false);
        });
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
        void remoteCall(() => commands.execute(sessionId, command, [])).then((result) => {
          if (generation === epoch.current) finishOption(result, "note");
        }).finally(() => {
          if (generation === epoch.current) setMenuBusy(false);
        });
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
      const menuRow = (key, label, active, onClick) => h("button", {
        key,
        type: "button",
        className: "dsh-comfyui-dock-menu-item",
        "data-active": active,
        disabled: menuBusy,
        onClick
      }, label);
      const menuCommand = (row, selected, onHover) => h(
        "button",
        {
          key: row.kind + "-" + row.name,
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
          onMouseEnter: typeof onHover === "function" ? onHover : void 0,
          onClick: () => pickCommand(row)
        },
        row.glyph === null ? null : h("span", { className: "dsh-comfyui-dock-menu-icon" }, commandGlyph(row.glyph)),
        h(
          "span",
          { className: "dsh-comfyui-dock-menu-choice" },
          h("span", { className: "dsh-comfyui-dock-menu-label" }, row.label),
          row.detail.length > 0 ? h("span", { className: "dsh-comfyui-dock-menu-detail", title: row.detail }, row.detail) : null
        )
      );
      const modelCell = (key, ref, label, value, onClick) => h(
        "button",
        {
          key,
          ref,
          type: "button",
          role: "menuitem",
          className: "dsh-comfyui-dock-menu-cell",
          disabled: menuBusy,
          onClick
        },
        h("span", { className: "dsh-comfyui-dock-menu-cell-label" }, label),
        h("span", { className: "dsh-comfyui-dock-menu-cell-value" }, value),
        h("span", { className: "dsh-comfyui-dock-menu-cell-chevron", "aria-hidden": true }, icon("right", 12))
      );
      const modelOption = (key, label, selected, onClick, extra = {}) => h(
        "button",
        {
          key,
          type: "button",
          role: "menuitemradio",
          "aria-checked": selected ? "true" : "false",
          className: "dsh-comfyui-dock-menu-option",
          "data-highlighted": extra.highlighted === true ? "true" : void 0,
          title: typeof extra.title === "string" ? extra.title : void 0,
          disabled: menuBusy,
          onFocus: typeof extra.onFocus === "function" ? extra.onFocus : void 0,
          onClick
        },
        h("span", { className: "dsh-comfyui-dock-menu-option-name" }, label),
        h("span", { className: "dsh-comfyui-dock-menu-option-check", "aria-hidden": "true" }, selected ? icon("check", 14) : null)
      );
      const modelMenuProps = () => {
        if (menu !== "model") return {};
        return {
          ref: modelMenuRef,
          role: "menu",
          "aria-label": t("modelMenuAria"),
          onKeyDown: (event) => {
            if (event.defaultPrevented || isComposingKey(event.nativeEvent)) return;
            const target = event.target;
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              backModelPane();
              return;
            }
            if (event.key === "Tab" && event.shiftKey) {
              event.preventDefault();
              backModelPane();
              return;
            }
            const inSearch = target === searchInputRef.current;
            const container = modelMenuRef.current;
            const radios = container === null ? [] : [...container.querySelectorAll('button[role="menuitem"]:not([disabled]), button[role="menuitemradio"]:not([disabled])')];
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              if (radios.length === 0) return;
              event.preventDefault();
              if (inSearch) {
                const choices = modelFilteredChoices();
                if (choices.length === 0) return;
                const next2 = (modelHighlight + (event.key === "ArrowDown" ? 1 : -1) + choices.length) % choices.length;
                setModelHighlight(next2);
                return;
              }
              const current = radios.indexOf(target);
              const next = current < 0 ? event.key === "ArrowDown" ? 0 : radios.length - 1 : (current + (event.key === "ArrowDown" ? 1 : -1) + radios.length) % radios.length;
              radios[next]?.focus();
              return;
            }
            if (inSearch && event.key === "Enter" && !event.nativeEvent?.isComposing) {
              event.preventDefault();
              const choices = modelFilteredChoices();
              if (choices.length === 0) return;
              const choice = choices[Math.min(modelHighlight, choices.length - 1)];
              if (choice) chooseModelEntry(choice.provider, String(choice.model?.id ?? ""));
              return;
            }
            if (inSearch && event.key === "Tab" && event.shiftKey !== true) {
              const choices = modelFilteredChoices();
              if (choices.length === 0) return;
              event.preventDefault();
              const choice = choices[Math.min(modelHighlight, choices.length - 1)];
              if (choice) chooseModelEntry(choice.provider, String(choice.model?.id ?? ""));
              return;
            }
            if (event.key === "Tab" && target?.getAttribute?.("role") === "menuitemradio") {
              event.preventDefault();
              target.click();
            }
          }
        };
      };
      const modelFilteredRows = () => {
        if (options === null) return [];
        const needle = modelQuery.trim().toLowerCase();
        return options.models.map((group) => ({
          group: String(group?.id ?? ""),
          label: typeof group?.name === "string" ? group.name : String(group?.id ?? ""),
          models: (Array.isArray(group?.models) ? group.models : []).filter((item) => needle === "" || String(item?.name ?? item?.id ?? "").toLowerCase().includes(needle))
        })).filter((group) => group.models.length > 0);
      };
      const modelFilteredChoices = () => modelFilteredRows().flatMap((group) => group.models.map((model) => ({ provider: group.group, model })));
      const menuRows = () => {
        if (menu === "model") {
          if (options === null) return [h("p", { key: "load", className: "dsh-comfyui-dock-menu-empty" }, t("loading"))];
          if (options.modelFailed) return [h("p", { key: "fail", className: "dsh-comfyui-dock-menu-empty" }, t("optionsFailed"))];
          const modelLabel = options.model == null ? t("modelTriggerFallback") : selectedModelName();
          const effortText = currentEffortText();
          const efforts = effortChoices();
          if (modelPane === "root") {
            const rows2 = [modelCell("cell-model", modelCellRef, t("model"), modelLabel, () => drillModelPane("model"))];
            if (efforts.length > 0 || selectedModelEntry()?.reasoning !== void 0) {
              rows2.push(modelCell("cell-effort", effortCellRef, t("effort"), effortText ?? t("effortDefault"), () => drillModelPane("effort")));
            }
            return rows2;
          }
          if (modelPane === "effort") {
            const activeEffort = currentEffortId();
            if (efforts.length === 0) return [h("p", { key: "effort-none", className: "dsh-comfyui-dock-menu-empty" }, t("effortEmpty"))];
            return efforts.map((item) => modelOption(
              "e-" + (item.id ?? "default"),
              item.label,
              activeEffort === item.id,
              () => chooseEffort(item.id)
            ));
          }
          const totalModels = options.models.reduce((sum, group) => sum + (Array.isArray(group?.models) ? group.models.length : 0), 0);
          const groups = modelFilteredRows();
          let modelIndex = 0;
          const rows = [];
          if (totalModels > 4) {
            rows.push(h(
              "div",
              { key: "model-search", className: "dsh-comfyui-dock-menu-search" },
              h("input", {
                ref: searchInputRef,
                type: "text",
                role: "searchbox",
                className: "dsh-comfyui-dock-menu-search-input",
                placeholder: t("modelSearch"),
                "aria-label": t("modelSearch"),
                value: modelQuery,
                onChange: (event) => {
                  setModelQuery(event.target.value);
                  setModelHighlight(0);
                }
              }),
              modelQuery !== "" ? h("button", {
                type: "button",
                className: "dsh-comfyui-dock-menu-search-clear",
                "aria-label": t("searchClear"),
                title: t("searchClear"),
                onClick: () => {
                  setModelQuery("");
                  searchInputRef.current?.focus();
                }
              }, icon("clear", 12)) : null
            ));
          }
          for (const group of groups) {
            rows.push(h("p", { key: "g-" + group.group, className: "dsh-comfyui-dock-menu-head" }, group.label));
            for (const item of group.models) {
              const modelId = String(item?.id ?? "");
              const active = options.model?.provider === group.group && options.model?.model === item?.id;
              const label = typeof item?.name === "string" && item.name !== "" ? item.name : modelId;
              const flatIndex = modelIndex++;
              rows.push(modelOption("m-" + group.group + "-" + modelId, label, active, () => chooseModelEntry(group.group, modelId), {
                title: label,
                highlighted: flatIndex === modelHighlight,
                onFocus: () => {
                  if (modelHighlight !== flatIndex) setModelHighlight(flatIndex);
                }
              }));
            }
          }
          if (groups.length === 0) {
            rows.push(h("p", { key: "none", className: "dsh-comfyui-dock-menu-empty" }, totalModels === 0 ? t("modelEmpty") : t("modelSearchEmpty")));
          }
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
      useEffect(() => {
        if (!slashOpen) return void 0;
        setMenu(null);
        setMenuError("");
        void loadOptions();
        return void 0;
      }, [slashOpen, loadOptions]);
      const triggerModelLabel = options?.model == null ? t("modelTriggerFallback") : selectedModelName();
      const triggerEffortLabel = currentEffortText();
      const triggerTitle = triggerEffortLabel === void 0 ? triggerModelLabel : `${triggerModelLabel} \xB7 ${triggerEffortLabel}`;
      const triggerAria = t(triggerEffortLabel === void 0 ? "modelTriggerAria" : "modelTriggerAriaEffort").replace("{{model}}", triggerModelLabel).replace("{model}", triggerModelLabel).replace("{{effort}}", triggerEffortLabel ?? "").replace("{effort}", triggerEffortLabel ?? "");
      const controls = h(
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
        h(
          "button",
          {
            type: "button",
            className: "dsh-comfyui-dock-chip",
            "data-kind": "model",
            "aria-label": triggerAria,
            "aria-expanded": menu === "model" ? "true" : "false",
            title: triggerTitle,
            onClick: () => {
              if (menu === "model") closeModelMenu(false);
              else openModelMenu();
            }
          },
          h("span", { className: "dsh-comfyui-dock-chip-model" }, triggerModelLabel),
          triggerEffortLabel === void 0 ? null : h("span", { className: "dsh-comfyui-dock-chip-effort" }, triggerEffortLabel)
        )
      );
      const picker = menu !== null ? h(
        "div",
        { className: "dsh-comfyui-dock-menu", ...modelMenuProps() },
        menuError.length > 0 ? h("p", { className: "dsh-comfyui-dock-menu-error" }, menuError) : null,
        ...menuRows()
      ) : null;
      return { resetMenu, closeMenu, menuOpen: menu !== null, controls, picker, commands: options?.commands, skills: options?.skills, menuCommand, pickCommand };
    };
  }

  // client/assistant/review.js
  function createReviewCard(React) {
    const { createElement: h, useEffect, useState } = React;
    const value = (item) => item === void 0 ? "\u2014" : JSON.stringify(item);
    return function ReviewCard({ review, t, running, onDone }) {
      const [pending, setPending] = useState("");
      const [error, setError] = useState("");
      const [expanded, setExpanded] = useState(true);
      const [confirmUndo, setConfirmUndo] = useState(false);
      useEffect(() => setConfirmUndo(false), [review]);
      const busy = pending !== "";
      const blocked = running || busy;
      const act = async (action, id = void 0) => {
        if (busy) return;
        setPending(action);
        setError("");
        try {
          const result = await review.act(action, id);
          if (["reviewKept", "reviewUndone", "reviewCopied"].includes(result)) onDone(t(result));
          else if (result) setError(result);
        } catch {
          setError("reviewUnavailable");
        } finally {
          setPending("");
        }
      };
      const button = (action, key, primary = false) => h("button", {
        className: "dsh-comfyui-button",
        type: "button",
        disabled: blocked,
        "data-review-action": action,
        "data-primary": primary || void 0,
        "aria-busy": pending === action || void 0,
        onClick: () => {
          if (action === "undo" && !confirmUndo) {
            setConfirmUndo(true);
            return;
          }
          setConfirmUndo(false);
          void act(action);
        }
      }, t(key));
      const conflict = review.conflict || error === "reviewConflict";
      const title = review.changes.length ? t("reviewCount").replace("{{n}}", String(review.changes.length)) : t("modelEdited");
      return h(
        "section",
        { className: "dsh-comfyui-review", "aria-label": title },
        h(
          "button",
          {
            type: "button",
            className: "dsh-comfyui-review-toggle",
            "aria-expanded": expanded,
            onClick: () => setExpanded(!expanded)
          },
          h("strong", null, title),
          h("span", { title: review.name }, review.name),
          h("span", { "aria-hidden": true }, expanded ? "\u25BE" : "\u25B8")
        ),
        expanded && h(
          React.Fragment,
          null,
          !!review.changes.length && h("ul", { className: "dsh-comfyui-review-list" }, review.changes.map((change, index) => {
            const label = `#${change.id} ${change.label}`;
            return h(
              "li",
              { key: index },
              h("div", null, change.locate ? h("button", {
                type: "button",
                disabled: busy,
                className: "dsh-comfyui-review-node",
                title: t("reviewLocate"),
                "aria-label": `${t("reviewLocate")} ${label}`,
                onClick: () => void act("locate", change.id)
              }, label, h("span", { className: "dsh-comfyui-review-locate" }, t("reviewLocateShort"))) : label, " \xB7 ", t(`review_${change.kind}`), change.field ? ` ${change.field}` : ""),
              (change.from !== void 0 || change.to !== void 0) && h(
                "div",
                { className: "dsh-comfyui-review-values" },
                h("del", null, value(change.from)),
                " \u2192 ",
                h("ins", null, value(change.to))
              )
            );
          })),
          conflict && h("div", { role: "alert" }, t("reviewConflict")),
          error && error !== "reviewConflict" && h("div", { role: "alert" }, t(error)),
          running && h("div", { role: "status" }, t("reviewWait")),
          h(
            "div",
            { className: "dsh-comfyui-review-actions" },
            button("keep", "reviewKeep"),
            !conflict && button("undo", review.singleBatch ? "reviewUndoBatch" : "reviewUndo"),
            button("copy", "reviewCopy")
          ),
          confirmUndo && h(
            "div",
            { className: "dsh-comfyui-review-confirm" },
            h("p", { role: "status" }, t("reviewUndoConfirm")),
            h(
              "div",
              { className: "dsh-comfyui-review-actions" },
              h("button", {
                type: "button",
                className: "dsh-comfyui-button",
                "data-review-action": "confirm-undo",
                disabled: blocked,
                onClick: () => {
                  setConfirmUndo(false);
                  void act("undo");
                }
              }, t("reviewConfirmUndo")),
              h("button", {
                type: "button",
                className: "dsh-comfyui-button",
                "data-review-action": "cancel-undo",
                disabled: busy,
                onClick: () => setConfirmUndo(false)
              }, t("reviewCancel"))
            )
          )
        )
      );
    };
  }

  // client/assistant/submission.js
  var DEFAULT_BUSY_ENTER = "queue";
  function normalizeBusyEnter(value) {
    return value === "steer" ? "steer" : DEFAULT_BUSY_ENTER;
  }
  function resolveSubmitMode(preferred, running, gesture, steeringAvailable) {
    if (!running || !steeringAvailable) return "queue";
    if (gesture === "enter") return preferred;
    return preferred === "queue" ? "steer" : "queue";
  }
  function readStore(entry, sessionId) {
    if (typeof entry?.inject !== "function") return null;
    for (const argument of [sessionId ?? void 0, void 0]) {
      try {
        const store = entry.inject(argument)?.hooks?.busyEnter;
        if (store && typeof store.getSnapshot === "function" && typeof store.subscribe === "function") {
          return store;
        }
      } catch {
      }
    }
    return null;
  }
  function watchBusyEnter(ctx, sessionId, onChange) {
    let slots = null;
    try {
      slots = ctx?.get?.("slots");
    } catch {
      slots = null;
    }
    if (slots === null || slots === void 0) {
      onChange(DEFAULT_BUSY_ENTER);
      return () => {
      };
    }
    let store = null;
    let unsubscribeStore = null;
    const bind = () => {
      let next = null;
      if (typeof slots.entries === "function") {
        try {
          const entries = slots.entries("conversation.composer.bar") ?? [];
          const preferred = entries.find((entry) => entry?.locale === "ui-conversation");
          next = preferred && readStore(preferred, sessionId) || entries.map((entry) => readStore(entry, sessionId)).find(Boolean) || null;
        } catch {
          next = null;
        }
      }
      if (next === store) {
        onChange(normalizeBusyEnter(store?.getSnapshot()));
        return;
      }
      unsubscribeStore?.();
      unsubscribeStore = null;
      store = next;
      if (store !== null) {
        try {
          unsubscribeStore = store.subscribe(() => onChange(normalizeBusyEnter(store.getSnapshot())));
        } catch {
          unsubscribeStore = null;
        }
      }
      onChange(normalizeBusyEnter(store?.getSnapshot()));
    };
    bind();
    let unsubscribeSlots = null;
    if (typeof slots.subscribe === "function") {
      try {
        unsubscribeSlots = slots.subscribe("conversation.composer.bar", bind);
      } catch {
        unsubscribeSlots = null;
      }
    }
    return () => {
      unsubscribeStore?.();
      unsubscribeSlots?.();
    };
  }

  // client/assistant/dock.js
  var DESK_CHAT_URL = "/api/comfyui/desk/chat";
  var DESK_TRANSCRIPT_URL = "/api/comfyui/desk/transcript";
  function createAssistantDock({ React, icon, contextOf, deskRemote, remoteNamespace, transcript, libraryButton, commandGlyph, commandOutcome, slashMenu, lineCommand, DESK_URL, DOCK_ID }) {
    const { createElement: h, useCallback, useEffect, useLayoutEffect, useRef, useState } = React;
    const remoteCall = async (fn) => {
      try {
        return await fn();
      } catch {
        return null;
      }
    };
    const useDockMenus = createDockMenus({ React, icon, deskRemote, commandOutcome, commandGlyph, remoteCall });
    const { TranscriptRow, QuestionCard, ApprovalCard } = transcript;
    const ReviewCard = createReviewCard(React);
    function AssistantDock({ t, sessionId, context, open, floating, width, carry, onSession, onClose, draftRef, followRef, assistantRef, onApprovalChange, interruptHint = false, onDismissInterruptHint, review = null }) {
      const deskCtx = contextOf();
      const [view, setView] = useState(() => dockView(createDockHistory().read(), null, false));
      const [pending, setPending] = useState([]);
      const [draft, setDraft] = useState(carry?.text ?? "");
      const [attachment, setAttachment] = useState(null);
      const [attaching, setAttaching] = useState(false);
      const [stopping, setStopping] = useState(false);
      const [canStop, setCanStop] = useState(false);
      const contentRef = useRef(null);
      const following = useRef(true);
      const olderAnchor = useRef(
        /** @type {null | { top: number, height: number, count: number, first: string | null }} */
        null
      );
      const [otherSession, setOtherSession] = useState(null);
      const [busy, setBusy] = useState(false);
      const catalogLoading = useRef(false);
      const [error, setError] = useState(carry === null ? null : { message: carry.message, text: "" });
      const [busyEnter, setBusyEnter] = useState(
        /** @type {'queue' | 'steer'} */
        DEFAULT_BUSY_ENTER
      );
      const [native, setNative] = useState(
        /** @type {null | { sessionId: string, input: any, session: any }} */
        null
      );
      const [nativePending, setNativePending] = useState(
        /** @type {{ id: string, text: string, status: string }[]} */
        []
      );
      const [inputBusy, setInputBusy] = useState(false);
      const [inputPhase, setInputPhase] = useState("plain");
      const [olderBusy, setOlderBusy] = useState(false);
      const [stick, setStick] = useState(true);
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
      const [approvalLive, setApprovalLive] = useState(null);
      useEffect(() => {
        onApprovalChange?.(approvalLive != null);
      }, [approvalLive, onApprovalChange]);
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
          const entry = questionEntry(typeof map?.get === "function" ? map.get(sessionId) : null);
          setQuestionLive(questionInteraction(entry, sessionId));
          setApprovalLive(approvalInteraction(entry, sessionId));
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
          requestAnimationFrame(() => {
            const field = inputRef.current;
            if (!field) return;
            field.focus({ preventScroll: true });
            field.setSelectionRange(field.value.length, field.value.length);
            field.scrollTop = field.scrollHeight;
          });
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
      const slashMenuRef = useRef(
        /** @type {HTMLDivElement | null} */
        null
      );
      const follow = useRef(null);
      const busyRef = useRef(false);
      busyRef.current = busy;
      const sentText = useRef("");
      const sentMode = useRef(
        /** @type {'queue' | 'steer'} */
        "queue"
      );
      const lastNotice = useRef(0);
      const epoch = useRef(0);
      const leading = draft.trimStart();
      const slashQuery = leading.startsWith("/") && !/^\/\S*\s/u.test(leading) ? leading.slice(1) : null;
      const slashOpen = slashQuery !== null && !slashDismissed && !attachment;
      const { resetMenu, closeMenu, menuOpen, controls, picker, commands, skills, menuCommand, pickCommand } = useDockMenus({
        sessionId,
        epoch,
        t,
        inputRef,
        setDraft,
        setSlashDismissed,
        setSlashIndex,
        setNote,
        slashOpen
      });
      const [boundSession, setBoundSession] = useState(sessionId);
      useLayoutEffect(() => {
        followRef.current = (id) => {
          if (id === sessionId) {
            setOtherSession(null);
            return false;
          }
          if (busy) return false;
          if (draft.trim() || attachment || attaching) {
            setOtherSession(id);
            return false;
          }
          onSession(id);
          return true;
        };
        return () => {
          followRef.current = null;
        };
      }, [busy, draft, attachment, attaching, followRef, onSession, sessionId]);
      if (boundSession !== sessionId) {
        const previous = boundSession;
        setOtherSession(null);
        setBoundSession(sessionId);
        epoch.current += 1;
        resetMenu();
        setAttaching(false);
        setStopping(false);
        setOlderBusy(false);
        setNote(null);
        setQuestionLive(null);
        setApprovalLive(null);
        following.current = true;
        if (previous !== null) {
          setAttachment(null);
          setView(dockView(createDockHistory().read(), null, false));
          setPending(() => []);
          setBusy(false);
          setInputBusy(false);
          setInputPhase("plain");
          setNative(null);
          setNativePending([]);
          setStick(true);
          setSlashDismissed(false);
          setSlashIndex(0);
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
          load: async (signal, beforeSeq, window2) => {
            const params = new URLSearchParams();
            if (beforeSeq !== void 0) params.set("beforeSeq", String(beforeSeq));
            if (window2 !== void 0 && typeof window2.maxMessages === "number") params.set("maxMessages", String(window2.maxMessages));
            const query = params.toString();
            const url = query === "" ? DESK_TRANSCRIPT_URL : `${DESK_TRANSCRIPT_URL}?${query}`;
            return (await panelFetch(url, { signal })).json();
          },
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
            const body = await (await panelFetch(DESK_URL + "?current=1", { signal })).json();
            if (body?.current !== true) {
              identityProbe = false;
              return null;
            }
            return body?.ok === true && typeof body.sessionId === "string" ? body.sessionId : null;
          }
        }, controller.signal);
        return () => controller.abort();
      }, [sessionId, onSession]);
      const loadOlderPage = useCallback(async () => {
        if (olderBusy) return;
        const generation = epoch.current;
        const log = logRef.current;
        const wasFollowing = following.current;
        olderAnchor.current = log === null ? null : {
          top: log.scrollTop,
          height: log.scrollHeight,
          count: view.rows.length,
          first: view.rows.length > 0 ? view.rows[0].id : null
        };
        following.current = false;
        setStick(false);
        setOlderBusy(true);
        let loaded = false;
        try {
          loaded = await follow.current?.loadOlder?.() === true;
        } finally {
          if (epoch.current === generation) setOlderBusy(false);
        }
        if (!loaded && epoch.current === generation) {
          olderAnchor.current = null;
          following.current = wasFollowing;
          setStick(wasFollowing);
        }
      }, [olderBusy, view.rows.length]);
      useEffect(() => {
        if (sessionId === null) {
          setNative(null);
          setNativePending([]);
          setInputBusy(false);
          return void 0;
        }
        const sessions = remoteNamespace(deskCtx, "sessions");
        const conversation = remoteNamespace(deskCtx, "conversation");
        if (sessions === null || typeof sessions.retain !== "function" || typeof conversation?.input?.for !== "function") {
          setNative(null);
          setNativePending([]);
          setInputBusy(false);
          return void 0;
        }
        let reference;
        try {
          reference = sessions.retain(sessionId, { source: "comfyuiDesk" });
        } catch {
          setNative(null);
          setNativePending([]);
          setInputBusy(false);
          return void 0;
        }
        let cancelled = false;
        let teardown = () => {
        };
        const attach2 = (binding) => {
          if (cancelled) return;
          try {
            const input = conversation.input.for(binding.ctx);
            if (typeof input?.submit !== "function" || typeof input?.state?.subscribe !== "function" || typeof input?.notices?.subscribe !== "function") {
              throw new Error("native input unavailable");
            }
            const session = binding.session;
            const publishPending = () => {
              let snapshot2 = null;
              try {
                snapshot2 = session.getSnapshot?.() ?? null;
              } catch {
                snapshot2 = null;
              }
              const list = Array.isArray(snapshot2?.pendingSubmissions) ? snapshot2.pendingSubmissions : [];
              setNativePending(list.map((item) => ({
                id: String(item.requestId),
                text: typeof item.text === "string" ? item.text : "",
                status: item.placement === "steering" ? "steering" : item.placement === "queued" ? "queued" : "sending"
              })));
            };
            const stopState = input.state.subscribe(() => {
              const phase2 = input.state.getSnapshot()?.phase;
              setInputBusy(phase2 === "adjudicating" || phase2 === "submitting" || phase2 === "sending");
              setInputPhase(phase2 === "plain" ? "plain" : String(phase2 ?? "plain"));
            });
            lastNotice.current = 0;
            const stopNotices = input.notices.subscribe(() => {
              const notice = input.notices.getSnapshot();
              if (!notice || typeof notice.text !== "string" || notice.seq === lastNotice.current) return;
              lastNotice.current = notice.seq;
              if (notice.level === "error") {
                const text = sentText.current;
                if (text !== "") setDraft((current) => current.trim() === "" || current.trim() === text ? text : current);
                setError({ message: notice.text, text, mode: sentMode.current });
              } else {
                setNote({ tone: "ok", text: notice.text });
              }
            });
            const stopSession = typeof session?.subscribe === "function" ? session.subscribe(publishPending) : () => {
            };
            publishPending();
            teardown = () => {
              try {
                stopState?.();
              } catch {
              }
              try {
                stopNotices?.();
              } catch {
              }
              try {
                stopSession?.();
              } catch {
              }
            };
            setNative({ sessionId, input, session });
            const phase = input.state.getSnapshot?.()?.phase;
            setInputBusy(phase === "adjudicating" || phase === "submitting" || phase === "sending");
            setInputPhase(phase === "plain" ? "plain" : String(phase ?? "plain"));
          } catch {
            setNative(null);
            setNativePending([]);
            setInputBusy(false);
            setInputPhase("plain");
          }
        };
        const fail = () => {
          if (cancelled) return;
          setNative(null);
          setNativePending([]);
          setInputBusy(false);
        };
        const ready = reference?.ready;
        if (ready && typeof ready.then === "function") ready.then(attach2, fail);
        else if (reference?.binding) attach2(reference.binding);
        else fail();
        return () => {
          cancelled = true;
          teardown();
          try {
            reference?.release?.();
          } catch {
          }
          setNative(null);
          setNativePending([]);
          setInputBusy(false);
          setInputPhase("plain");
        };
      }, [sessionId]);
      const activeNative = native !== null && native.sessionId === sessionId ? native : null;
      const steerable = view.running === true;
      const pendingVisible = (item) => !view.observed.has(item.id) && !view.queue.some((row) => row.rpcId === item.id);
      useEffect(() => {
        setPending((current) => current.some((item) => !pendingVisible(item)) ? current.filter(pendingVisible) : current);
      }, [view]);
      const thinking = !view.reconnecting && view.running && questionLive == null && approvalLive == null;
      const workingTool = view.rows.at(-1)?.status === "running";
      useEffect(() => {
        const nativeStop = activeNative !== null && typeof activeNative.session?.cancel === "function";
        if (view.running) setCanStop(typeof deskRemote("session")?.cancel === "function" || nativeStop);
        else setCanStop(false);
      }, [view.running, sessionId, open, view.reconnecting, activeNative]);
      useLayoutEffect(() => {
        const log = logRef.current;
        if (!log || !open || !stick) return void 0;
        const followBottom = () => {
          if (following.current) log.scrollTop = log.scrollHeight;
        };
        followBottom();
        if (typeof ResizeObserver === "undefined") return void 0;
        const observer = new ResizeObserver(followBottom);
        observer.observe(log);
        observer.observe(contentRef.current);
        return () => observer.disconnect();
      }, [open, stick, sessionId]);
      useLayoutEffect(() => {
        const log = logRef.current;
        const anchor = olderAnchor.current;
        if (anchor !== null) {
          const first = view.rows.length > 0 ? view.rows[0].id : null;
          if (first === anchor.first && view.rows.length <= anchor.count) {
            return;
          }
          olderAnchor.current = null;
          if (first !== anchor.first && view.rows.length > anchor.count && log !== null) {
            log.scrollTop = anchor.top + (log.scrollHeight - anchor.height);
          }
          return;
        }
        if (log && following.current) log.scrollTop = log.scrollHeight;
      }, [view, pending, questionLive, approvalLive]);
      useLayoutEffect(() => {
        if (open && approvalLive) logRef.current?.querySelector(".dsh-comfyui-approval")?.scrollIntoView({ block: "nearest" });
      }, [open, approvalLive]);
      const onScroll = (event) => {
        const log = event.currentTarget;
        following.current = log.scrollHeight - log.scrollTop - log.clientHeight < 24;
        setStick(following.current);
      };
      const jumpToLatest = () => {
        const log = logRef.current;
        following.current = true;
        if (log !== null) log.scrollTop = log.scrollHeight;
        setStick(true);
      };
      const admit = useCallback(async (message, options = (
        /** @type {{ retry?: boolean, requestId?: string, mode?: 'queue' | 'steer', source?: 'enter' | 'click' }} */
        {}
      )) => {
        const { retry = false, requestId, mode: requestedMode, source = "enter" } = options;
        const generation = epoch.current;
        const current = () => epoch.current === generation;
        if (busy || inputBusy || message.length === 0) return;
        if (sessionId === null) {
          setError({ message: t("assistantClosed"), text: message });
          return;
        }
        let catalog = commands;
        if (catalog === void 0 && sessionId !== null && message.trim().startsWith("/")) {
          if (catalogLoading.current) return;
          catalogLoading.current = true;
          try {
            const listed = deskRemote("commands");
            const reply = listed === null ? null : await remoteCall(() => listed.list(sessionId));
            if (!current()) return;
            catalog = reply?.ok === true && Array.isArray(reply.value) ? reply.value : [];
          } finally {
            catalogLoading.current = false;
          }
        }
        if (lineCommand(message, catalog) !== null) {
          const remote = deskRemote("commands");
          if (remote === null) {
            setError({ message: t("commandFailed"), text: message });
            return;
          }
          setBusy(true);
          setError(null);
          if (!retry) setDraft("");
          const result = await remoteCall(() => remote.execute(sessionId, message.trim(), []));
          if (!current()) return;
          setBusy(false);
          const outcome = commandOutcome(result);
          if (outcome !== null) setNote(outcome);
          else {
            setError({ message: result?.error?.message ?? t("commandFailed"), text: message });
            setDraft((value) => value || message);
          }
          void follow.current?.refresh();
          return;
        }
        const mode = requestedMode === "steer" && steerable ? "steer" : "queue";
        let shellDraft = null;
        if (activeNative !== null) {
          try {
            const shell = activeNative.input.state.getSnapshot?.();
            if (shell?.phase === "plain" && (shell.attachmentIds?.length ?? 0) === 0 && (shell.draft === "" || shell.draft === message)) shellDraft = shell.draft;
          } catch {
            shellDraft = null;
          }
        }
        if (activeNative !== null && shellDraft !== null) {
          sentText.current = message;
          sentMode.current = mode;
          let submitted = false;
          try {
            if (shellDraft !== message) activeNative.input.setDraft(message);
            const ready = activeNative.input.state.getSnapshot?.();
            if (ready?.phase === "plain" && ready?.draft === message && (ready?.attachmentIds?.length ?? 0) === 0) {
              activeNative.input.submit(mode, source);
              submitted = true;
            }
          } catch {
          }
          if (submitted) {
            if (!retry) {
              setDraft("");
              setAttachment(null);
            } else setDraft((value) => value.trim() === message ? "" : value);
            setError(null);
            following.current = true;
            setStick(true);
            void follow.current?.refresh();
            return;
          }
          if (shellDraft !== message) {
            try {
              activeNative.input.setDraft(shellDraft);
            } catch {
            }
          }
        }
        const id = requestId ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
        const failed = (detail) => {
          setPending((current2) => current2.filter((item) => item.id !== id));
          setDraft((current2) => current2 === "" ? message : current2);
          setError({ message: detail || t("assistantFailed"), text: message, requestId: id, mode });
        };
        setBusy(true);
        setError(null);
        following.current = true;
        setStick(true);
        setPending((current2) => [...current2, { id, text: message, accepted: false }]);
        if (!retry) {
          setDraft("");
          setAttachment(null);
        } else setDraft((value) => value.trim() === message ? "" : value);
        try {
          const response = await panelFetch(DESK_CHAT_URL, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ message, sessionId, requestId: id, mode })
          });
          if (!current()) return;
          const body = await response.json().catch(() => null);
          if (!current()) return;
          if (response.status === 409 && typeof body?.sessionId === "string" && body.sessionId !== sessionId) {
            setPending((current2) => current2.filter((item) => item.id !== id));
            setDraft((current2) => current2 === "" ? message : current2);
            setError({ message: t("assistantSessionChanged"), text: "", mode });
            if (inputRef.current?.value?.trim()) {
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
      }, [activeNative, busy, commands, inputBusy, onSession, sessionId, steerable, t]);
      const queueUpdate = useCallback(async (itemId, action) => {
        if (activeNative !== null && typeof activeNative.session?.updateQueue === "function") {
          return remoteCall(() => activeNative.session.updateQueue(itemId, action));
        }
        const remote = deskRemote("session");
        if (remote === null || typeof remote.updateQueue !== "function") return null;
        return remoteCall(() => remote.updateQueue({ sessionId, itemId, action }));
      }, [activeNative, sessionId]);
      const queueFailure = (reply) => {
        const code = reply?.error?.code;
        if (code === "session/queue-item-not-found") {
          void follow.current?.refresh();
          return;
        }
        if (code === "session/steer-unavailable") {
          setNote({ tone: "error", text: t("assistantSteerUnavailable") });
          void follow.current?.refresh();
          return;
        }
        setError({ message: reply?.error?.message || t("dockQueueFailed"), text: "" });
      };
      const runQueueAction = useCallback(async (row, action, onDone) => {
        if (!row?.messageId) return;
        const generation = epoch.current;
        const reply = await queueUpdate(row.messageId, action);
        if (generation !== epoch.current) return;
        if (reply?.ok !== true) {
          queueFailure(reply);
          return;
        }
        if (onDone) onDone(row);
        else void follow.current?.refresh();
      }, [queueUpdate, t]);
      const editQueueRow = useCallback((row) => runQueueAction(row, { kind: "remove" }, (edited) => {
        const text = typeof edited.text === "string" ? edited.text : "";
        setDraft((current) => current.trim() === "" ? text : `${current.trimEnd()}
${text}`);
        setError(null);
        requestAnimationFrame(() => inputRef.current?.focus());
      }), [runQueueAction]);
      const steerQueueRow = useCallback(async (row) => {
        await runQueueAction(row, { kind: "steer" });
      }, [runQueueAction]);
      const removeQueueRow = useCallback(async (row) => {
        await runQueueAction(row, { kind: "remove" });
      }, [runQueueAction]);
      useEffect(() => watchBusyEnter(deskCtx, sessionId, setBusyEnter), [sessionId]);
      const plainMessageDraft = draft.trim() !== "" && inputPhase === "plain" && !draft.trimStart().startsWith("/");
      const primarySubmitMode = resolveSubmitMode(busyEnter, steerable, "enter", steerable);
      const canSteerQueue = !busy && !inputBusy && !attaching && !attachment && draft.trim() === "" && steerable && view.queue.length > 0;
      const steerAllQueued = useCallback(async () => {
        if (!steerable || draft.trim() !== "") return;
        if (activeNative !== null && typeof activeNative.input?.steerQueue === "function") {
          try {
            activeNative.input.steerQueue();
            return;
          } catch {
          }
        }
        const queued = view.queue.filter((row) => row.status === "queued" && row.messageId);
        if (queued.length === 0) return;
        const generation = epoch.current;
        for (const row of queued) {
          const reply = await queueUpdate(row.messageId, { kind: "steer" });
          if (generation !== epoch.current) return;
          if (reply?.ok !== true) {
            const code = reply?.error?.code;
            if (code === "session/steer-unavailable" || code === "session/queue-item-not-found") return;
            setNote({ tone: "error", text: t("queueSteerFailed") });
            return;
          }
        }
        void follow.current?.refresh();
      }, [activeNative, draft, queueUpdate, steerable, t, view.queue]);
      const send = (event, gesture = "enter") => {
        event.preventDefault();
        if (attaching || busy || inputBusy) return;
        if (attachment && draft.trimStart().startsWith("/")) {
          setError({ message: t("dockCommandFile"), text: "" });
          return;
        }
        const line = [draft.trim(), attachment?.body].filter(Boolean).join("\n\n");
        if (line.length > 4e3) {
          setError({ message: t("dockLimit"), text: "" });
          return;
        }
        if (gesture === "accelerated" && canSteerQueue) {
          void steerAllQueued();
          return;
        }
        const mode = resolveSubmitMode(busyEnter, steerable, gesture === "click" ? "enter" : gesture, steerable);
        const source = gesture === "click" ? "click" : "enter";
        void admit(line, error?.text === line ? { requestId: error.requestId, mode, source } : { mode, source });
      };
      const attach = async (file) => {
        if (!file || attaching || busy) return;
        const generation = epoch.current;
        setAttaching(true);
        try {
          if (!/\.(?:txt|md|json)$/iu.test(file.name)) throw new Error(t("dockAttachmentError"));
          if (file.size > 16e3) throw new Error(t("dockLimit"));
          const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
          if (!text.trim() || text.includes("\0")) throw new Error(t("dockAttachmentError"));
          const fence = "`".repeat(Math.max(3, ...Array.from(text.matchAll(/`+/gu), (match) => match[0].length + 1)));
          const body = `[${file.name.replace(/[\r\n]/gu, " ")}]
${fence}
${text}
${fence}`;
          if (body.length > 4e3) throw new Error(t("dockLimit"));
          if (generation !== epoch.current) return;
          setAttachment({ name: file.name, body });
          setError(null);
          inputRef.current?.focus();
        } catch (reason) {
          if (generation === epoch.current) setError({ message: reason instanceof Error && reason.message === t("dockLimit") ? reason.message : t("dockAttachmentError"), text: "" });
        } finally {
          if (generation === epoch.current) setAttaching(false);
        }
      };
      const stopResponse = async () => {
        if (!sessionId || stopping) return;
        const generation = epoch.current;
        setStopping(true);
        const nativeStop = activeNative !== null && typeof activeNative.session?.cancel === "function";
        const reply = nativeStop ? await remoteCall(() => activeNative.session.cancel()) : await remoteCall(() => deskRemote("session")?.cancel({ sessionId }));
        if (generation !== epoch.current) return;
        setStopping(false);
        if (reply?.ok !== true) setNote({ tone: "error", text: nativeStop ? t("dockStopFailed") : reply?.error?.message || t("dockStopFailed") });
        void follow.current?.refresh();
      };
      if (assistantRef) assistantRef.current = { running: view.running === true, stop: stopResponse };
      useEffect(() => {
        if (interruptHint && !view.running) onDismissInterruptHint?.();
      }, [interruptHint, view.running, onDismissInterruptHint]);
      const startNew = () => {
        if (busy || inputBusy) return;
        if ((draft.trim() || attachment || attaching) && !window.confirm(t("assistantNewConfirm"))) return;
        const generation = epoch.current;
        setBusy(true);
        setError(null);
        const fail = (message) => {
          if (epoch.current !== generation) return;
          setError({ message: message || t("assistantFailed"), text: "" });
        };
        void (async () => {
          try {
            const response = await panelFetch(DESK_URL, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ action: "new" })
            });
            const body = await response.json().catch(() => null);
            if (epoch.current !== generation) return;
            if (body?.ok === true && typeof body.sessionId === "string") onSession(body.sessionId);
            else {
              fail(typeof body?.error === "string" && body.error.length > 0 ? body.error : t("assistantFailed"));
            }
          } catch {
            fail(t("assistantFailed"));
          } finally {
            if (epoch.current === generation) setBusy(false);
          }
        })();
      };
      const shown = [...view.rows];
      if (view.liveReasoning !== "") shown.push({ id: "live-reasoning", role: "reasoning", text: view.liveReasoning, status: "running" });
      if (view.live !== "") shown.push({ id: "live", role: "assistant", text: view.live, status: "streaming" });
      shown.push(...view.queue);
      for (const item of pending.filter(pendingVisible)) {
        shown.push({ id: "pending-" + item.id, role: "user", text: item.text, status: item.accepted ? "queued" : "sending" });
      }
      for (const item of nativePending.filter(pendingVisible)) {
        shown.push({ id: "native-" + item.id, role: "user", text: item.text, status: item.status });
      }
      const displayedError = error?.requestId !== void 0 && !pendingVisible({ id: error.requestId }) ? null : error;
      const waiting = questionLive != null;
      const badge = view.reconnecting ? "assistantReconnecting" : approvalLive != null ? "approvalOpen" : waiting ? "questionOpen" : thinking ? "assistantWorking" : view.queue.length > 0 ? "assistantQueued" : null;
      const showStarter = !shown.length && !badge && sessionId && !busy && !inputBusy && !displayedError && !draft && !attachment && !attaching && inputPhase === "plain";
      const suggestions = context === "workflow" ? [["canvas", "suggestExplain", "draftExplain"], ["search", "suggestCheck", "draftCheckCanvas"], ["server", "suggestTune", "draftTune"]] : context === "connection" ? [["server", "suggestConnect", "draftConnect"]] : context === "blank" ? [["library", "suggestBrowse", "draftBrowse"]] : [];
      const title = !view.truncated && view.rows.find((row) => row.role === "user" && row.text)?.text.split("\n")[0].slice(0, 100) || t("assistant");
      const askedRow = questionRowFor(shown, questionLive);
      const approvalRow = approvalRowFor(shown, approvalLive);
      const resolveLocaleText = typeof deskCtx?.locale?.resolveText === "function" ? (value) => deskCtx.locale.resolveText(value) : void 0;
      const slashSections = slashOpen ? slashMenu(commands, slashQuery, t, skills) : [];
      const slashRows = slashSections.flatMap((section) => section.rows);
      const slashLoading = slashOpen && commands === void 0;
      const active = slashRows.length === 0 ? 0 : Math.min(slashIndex, slashRows.length - 1);
      const activeRow = slashRows[active];
      const activeRowKey = activeRow === void 0 ? "" : activeRow.kind + "\0" + activeRow.name;
      useLayoutEffect(() => {
        if (!slashOpen) return;
        const menu = slashMenuRef.current;
        if (menu === null || typeof menu.getBoundingClientRect !== "function") return;
        const selected = menu.querySelector('[data-selected="true"]');
        if (selected === null || typeof selected.getBoundingClientRect !== "function") return;
        const box = menu.getBoundingClientRect();
        const row = selected.getBoundingClientRect();
        if (row.top < box.top) menu.scrollTop -= box.top - row.top;
        else if (row.bottom > box.bottom) menu.scrollTop += row.bottom - box.bottom;
      }, [slashOpen, slashQuery, activeRowKey, slashRows.length, slashLoading]);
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
            if (!slashOpen && !menuOpen) return;
            event.preventDefault();
            event.stopPropagation();
            if (slashOpen) setSlashDismissed(true);
            closeMenu();
            inputRef.current?.focus({ preventScroll: true });
          }
        },
        h(
          "header",
          { className: "dsh-comfyui-dock-head" },
          h(
            "div",
            { className: "dsh-comfyui-dock-title" },
            h("strong", { title, "aria-label": `${t("assistant")} \xB7 ${title}` }, title),
            badge === null ? null : h("span", { className: "dsh-comfyui-dock-badge", role: "status" }, t(badge))
          ),
          h("button", {
            type: "button",
            className: "dsh-comfyui-button dsh-comfyui-dock-new",
            disabled: busy || inputBusy || sessionId === null,
            onClick: startNew
          }, t("assistantNew")),
          floating && h("button", {
            type: "button",
            className: "dsh-comfyui-button dsh-comfyui-dock-close",
            "aria-label": t("close"),
            title: t("close"),
            onClick: onClose
          }, icon("clear", 16))
        ),
        open ? h(
          "div",
          { className: "dsh-comfyui-dock-log", ref: logRef, onScroll, tabIndex: 0, "aria-label": t("assistant") },
          h(
            "div",
            { ref: contentRef, className: "dsh-comfyui-dock-content" },
            showStarter ? h(
              "div",
              { className: "dsh-comfyui-dock-empty" },
              h("p", null, t(suggestions.length ? "dockSuggestHint" : "dockEmpty")),
              suggestions.map(([symbol, label, question]) => h("button", {
                type: "button",
                key: question,
                className: "dsh-comfyui-suggestion",
                title: t(question),
                onClick: () => draftRef.current?.(t(question))
              }, icon(
                /** @type {'canvas' | 'search' | 'server' | 'library'} */
                symbol,
                16
              ), t(label), icon("right", 14)))
            ) : null,
            view.truncated && shown.length > 0 ? h(
              "div",
              { className: "dsh-comfyui-dock-older" },
              h("button", {
                type: "button",
                className: "dsh-comfyui-dock-older-button",
                disabled: olderBusy,
                onClick: () => {
                  void loadOlderPage();
                }
              }, olderBusy ? t("dockLoadingOlder") : t("dockLoadOlder"))
            ) : null,
            shown.map((row) => h(TranscriptRow, {
              key: `${sessionId}:${row.id}`,
              row,
              t,
              sessionId,
              asked: askedRow?.id === row.id ? questionLive : null,
              approval: approvalRow?.id === row.id ? approvalLive : null,
              resolveText: approvalRow?.id === row.id ? resolveLocaleText : void 0,
              questionTick: askedRow?.id === row.id ? questionTick : 0,
              queueRunning: steerable,
              onEditQueue: editQueueRow,
              onSteerQueue: steerQueueRow,
              onRemoveQueue: removeQueueRow
            })),
            questionLive && askedRow == null ? h(QuestionCard, {
              key: questionLive.key ?? questionLive.callId ?? "live-question",
              questions: questionLive.questions,
              state: questionLive.snapshot?.().state === "continued" ? "continued" : "open",
              callId: questionLive.callId ?? null,
              sessionId,
              asked: questionLive,
              t
            }) : null,
            approvalLive && approvalRow == null ? h(ApprovalCard, {
              key: approvalLive.key ?? approvalLive.callId ?? "live-approval",
              approval: approvalLive,
              args: approvalLive.args ?? approvalLive.arguments ?? null,
              t,
              resolveText: resolveLocaleText
            }) : null,
            thinking && !workingTool && view.live === "" && view.liveReasoning === "" ? h(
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
          )
        ) : null,
        open ? h("button", {
          type: "button",
          className: "dsh-comfyui-dock-jump",
          hidden: stick || shown.length === 0,
          onClick: jumpToLatest
        }, t("assistantJump")) : null,
        open && interruptHint ? h(
          "div",
          { className: "dsh-comfyui-dock-note dsh-comfyui-dock-interrupt", role: "status" },
          h("span", null, t("runInterruptedAssistantRunning")),
          h(
            "div",
            { className: "dsh-comfyui-dock-interrupt-actions" },
            canStop ? libraryButton(t("stopAssistantToo"), () => {
              onDismissInterruptHint?.();
              void stopResponse();
            }, stopping) : null,
            h("button", { type: "button", className: "dsh-comfyui-dock-action", "aria-label": t("dockDismiss"), onClick: () => onDismissInterruptHint?.() }, icon("clear", 14))
          )
        ) : null,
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
          { className: "dsh-comfyui-dock-error", role: "alert" },
          h("span", { className: "dsh-comfyui-dock-error-text" }, displayedError.message),
          h("button", { type: "button", className: "dsh-comfyui-dock-action", "aria-label": t("dockDismiss"), onClick: () => setError(null) }, icon("clear", 14)),
          displayedError.text.length > 0 && !busy && !inputBusy ? h("button", {
            type: "button",
            className: "dsh-comfyui-dock-retry",
            onClick: () => {
              void admit(displayedError.text, { retry: true, requestId: displayedError.requestId, mode: displayedError.mode });
            }
          }, t("retry")) : null
        ) : null,
        open && review && h(ReviewCard, {
          key: review.turnId,
          review,
          t,
          running: view.running || view.reconnecting,
          onDone: (text) => setNote({ tone: "ok", text })
        }),
        open ? controls : null,
        open && attachment ? h(
          "div",
          { className: "dsh-comfyui-dock-file" },
          h("span", null, attachment.name),
          h("button", { type: "button", "aria-label": t("dockRemove"), className: "dsh-comfyui-dock-action", onClick: () => setAttachment(null) }, icon("clear", 14))
        ) : null,
        open ? h(
          "form",
          { className: "dsh-comfyui-dock-form", onSubmit: (event) => send(event, "enter") },
          h("textarea", {
            ref: inputRef,
            title: t("dockSendHint"),
            className: "dsh-comfyui-dock-input",
            rows: 1,
            value: draft,
            placeholder: canSteerQueue ? t("steerQueuePlaceholder") : t("assistantPlaceholder"),
            "aria-label": canSteerQueue ? t("steerQueuePlaceholder") : t("assistantPlaceholder"),
            onPaste: (event) => {
              const pasted = event.clipboardData?.files?.[0] ?? [...event.clipboardData?.items ?? []].find((item) => item.kind === "file")?.getAsFile();
              if (!pasted) return;
              event.preventDefault();
              void attach(pasted);
            },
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
                if (event.key === "Tab" && !event.shiftKey && slashRows.length > 0) {
                  event.preventDefault();
                  pickCommand(slashRows[active]);
                  return;
                }
                if (event.key === "Tab" && event.shiftKey && (slashLoading || slashRows.length > 0)) {
                  event.preventDefault();
                  setSlashDismissed(true);
                  return;
                }
              }
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                if (event.ctrlKey || event.metaKey) send(event, "accelerated");
                else event.currentTarget.form?.requestSubmit();
              }
            }
          }),
          canStop && view.running && !draft.trim() && !attachment ? h("button", {
            type: "button",
            className: "dsh-comfyui-send",
            "data-stop": true,
            disabled: stopping,
            onClick: stopResponse,
            title: t("dockStop"),
            "aria-label": t("dockStop")
          }, icon("stop", 16)) : h("button", {
            className: "dsh-comfyui-send",
            type: "button",
            disabled: busy || inputBusy || attaching || !draft.trim() && !attachment,
            onClick: (event) => send(event, "click"),
            "aria-label": busy || inputBusy ? t("dockSending") : steerable && plainMessageDraft ? t(primarySubmitMode === "steer" ? "dockSendSteer" : "dockSendQueue") : t("dockSendDefault"),
            title: busy || inputBusy ? t("dockSending") : steerable && plainMessageDraft ? t(primarySubmitMode === "steer" ? "dockSendSteer" : "dockSendQueue") : t("dockSendDefault")
          }, icon("send", 17)),
          slashOpen && (slashLoading || slashSections.length > 0) ? h(
            "div",
            {
              ref: slashMenuRef,
              className: "dsh-comfyui-dock-menu",
              role: "listbox",
              "aria-label": t("sectionCommands")
            },
            // Commands come from the session registry, so a plugin that adds
            // /rewind appears here without this file knowing it. An empty
            // query is the native menu's sections; a typed one is the ranked
            // matches. A catalog that has not answered yet is loading, not
            // empty.
            slashLoading ? h("p", { key: "loading", className: "dsh-comfyui-dock-menu-empty" }, t("slashLoading")) : slashSections.map((section, sectionIndex) => h(
              "div",
              { key: "s" + String(sectionIndex) },
              section.title === null ? null : h("p", { className: "dsh-comfyui-dock-menu-head" }, section.title),
              section.rows.map((row) => menuCommand(row, slashRows[active] === row, () => {
                const index = slashRows.indexOf(row);
                if (index >= 0 && index !== active) setSlashIndex(index);
              }))
            ))
          ) : picker
        ) : null
      );
    }
    return { AssistantDock };
  }

  // client/assistant/transcript.js
  var DOCK_IMAGE_CACHE_MAX = 160;
  function dockImageKey(attachment) {
    if (attachment !== null && typeof attachment === "object" && typeof attachment.attachmentId === "string" && attachment.attachmentId !== "") {
      return attachment.attachmentId;
    }
    return JSON.stringify(attachment ?? null);
  }
  function dockImagesKey(images) {
    return JSON.stringify(Array.isArray(images) ? images.map(dockImageKey) : []);
  }
  function dockFirstLine(text) {
    const newline = text.indexOf("\n");
    return newline === -1 ? text : text.slice(0, newline);
  }
  function dockLatestCompletedParagraphFirstLine(text) {
    let summary = "";
    let paragraphStart = 0;
    const separator = /\r?\n(?:[\t ]*\r?\n)+/g;
    while (true) {
      const nextParagraph = separator.exec(text);
      const paragraphEnd = nextParagraph === null ? text.length : nextParagraph.index + nextParagraph[0].indexOf("\n");
      const newline = text.indexOf("\n", paragraphStart);
      if (newline !== -1 && newline <= paragraphEnd) {
        const candidate = text.slice(paragraphStart, newline).trim();
        if (candidate !== "") summary = candidate;
      }
      if (nextParagraph === null) return summary;
      paragraphStart = nextParagraph.index + nextParagraph[0].length;
    }
  }
  function dockReasoningSummary(text, running) {
    const source = typeof text === "string" ? text : "";
    const summary = running ? dockLatestCompletedParagraphFirstLine(source) : dockFirstLine(source);
    return summary.replaceAll("**", "");
  }
  var dockImageCache = /* @__PURE__ */ new Map();
  async function loadDockImages({ images, sessionId, fetchAttachment, cache = dockImageCache, maxEntries = DOCK_IMAGE_CACHE_MAX, force = false }) {
    if (!Array.isArray(images)) return [];
    return Promise.all(images.map(async (attachment, index) => {
      const key = sessionId === null || sessionId === void 0 ? null : `${sessionId}\0${dockImageKey(attachment)}`;
      if (!force && key !== null) {
        const cached = cache.get(key);
        if (typeof cached === "string" && cached !== "") {
          cache.delete(key);
          cache.set(key, cached);
          return cached;
        }
      }
      try {
        const result = await fetchAttachment(attachment, index);
        const value = result?.ok === true ? result.value : result;
        const data = value?.data;
        const media = value?.attachment?.mediaType ?? attachment?.mediaType;
        if (typeof data !== "string" || data === "" || !/^image\/(?:png|jpeg|webp|gif)$/u.test(String(media ?? ""))) return "";
        const src = `data:${media};base64,${data}`;
        if (key !== null && maxEntries > 0) {
          cache.delete(key);
          cache.set(key, src);
          while (cache.size > maxEntries) cache.delete(cache.keys().next().value);
        }
        return src;
      } catch {
        return "";
      }
    }));
  }
  function createTranscript({ React, icon, deskRemote, context, MediaPreview, renderMarkdown, CopyRow }) {
    const { createElement: h, useEffect, useRef, useState } = React;
    function formatClock(at) {
      const date = new Date(at);
      return String(date.getHours()).padStart(2, "0") + ":" + String(date.getMinutes()).padStart(2, "0");
    }
    function formatDuration(ms) {
      if (ms < 1e3) return Math.round(ms) + "ms";
      if (ms < 6e4) return (ms / 1e3).toFixed(ms < 1e4 ? 1 : 0) + "s";
      return Math.round(ms / 6e4) + "m";
    }
    function DockImages({ images, sessionId, t }) {
      const [srcs, setSrcs] = useState(null);
      const [preview, setPreview] = useState(null);
      const [attempt, setAttempt] = useState(0);
      const imagesKey = dockImagesKey(images);
      useEffect(() => {
        let cancelled = false;
        const session = deskRemote("session");
        if (sessionId === null || session === null || typeof session.attachment !== "function") {
          setSrcs([]);
          return void 0;
        }
        void loadDockImages({
          images,
          sessionId,
          // Successful URLs are cached by session + attachment; failures are
          // not cached, so `attempt` retries only the failed entries.
          fetchAttachment: (attachment) => session.attachment({ sessionId, attachment })
        }).then((loaded) => {
          if (!cancelled) setSrcs(loaded);
        });
        return () => {
          cancelled = true;
        };
      }, [imagesKey, sessionId, attempt]);
      if (srcs === null) return h("div", { className: "dsh-comfyui-dock-meta", role: "status" }, t("loading"));
      const shown = srcs.flatMap((src, index) => {
        if (!src) return [];
        const name = images[index]?.name || `image-${index + 1}.${src.slice(11, src.indexOf(";"))}`;
        return [h(
          "figure",
          { key: index },
          h(
            "button",
            { type: "button", title: t("dockPreview"), "aria-label": `${t("dockPreview")} \xB7 ${name}`, onClick: () => setPreview({ src, name }) },
            h("img", { className: "dsh-comfyui-dock-image", src, alt: name, loading: "lazy" })
          ),
          h("a", { href: src, download: name }, t("download"))
        )];
      });
      return h(
        "div",
        { className: "dsh-comfyui-dock-images" },
        shown,
        shown.length < images.length ? h("button", { type: "button", className: "dsh-comfyui-dock-retry", onClick: () => {
          setSrcs(null);
          setAttempt((n) => n + 1);
        } }, t("dockImageError"), " \xB7 ", t("retry")) : null,
        preview ? h(MediaPreview, { ...preview, onClose: () => setPreview(null), t }) : null
      );
    }
    function questionCardDrafts(questions, recorded) {
      const drafts = initialQuestionDrafts(questions, recorded);
      if (!Array.isArray(recorded)) return drafts;
      const answered = /* @__PURE__ */ new Set();
      for (const item of recorded) {
        if (item !== null && typeof item === "object" && !Array.isArray(item) && typeof item.id === "string") answered.add(item.id);
      }
      return questions.map((question, index) => answered.has(question.id) ? drafts[index] : { selected: [], custom: "", skipped: false });
    }
    function questionRecordedKey(recorded) {
      return Array.isArray(recorded) ? JSON.stringify(recorded) : null;
    }
    function QuestionCard({ questions, answers = null, state = "open", callId = null, sessionId = null, asked = null, t }) {
      const recorded = answers ?? (Array.isArray(asked?.review) ? asked.review : null);
      const snap = typeof asked?.snapshot === "function" ? asked.snapshot() : null;
      const phase = state === "settled" || state === "error" ? state : snap?.state === "continued" || state === "continued" ? "continued" : "open";
      const [drafts, setDrafts] = useState(questionCardDrafts(questions, recorded));
      const [busy, setBusy] = useState(false);
      const [sent, setSent] = useState(false);
      const [fault, setFault] = useState("");
      const sentRef = useRef(false);
      const lock = useRef(false);
      const recordedKey = questionRecordedKey(recorded);
      useEffect(() => {
        setDrafts(questionCardDrafts(questions, recorded));
        sentRef.current = false;
        setSent(false);
      }, [recordedKey]);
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
        const card = (asked && typeof asked.answer === "function" ? asked : null) ?? questionCardFor(sessionId, callId, context());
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
          h("button", { type: "submit", className: "dsh-comfyui-question-submit", "data-action": "submit", disabled: busy, "aria-busy": busy ? "true" : void 0 }, t("questionSubmit"))
        ),
        fault === "" ? null : h("p", { className: "dsh-comfyui-question-fault", role: "alert" }, fault)
      );
    }
    function ApprovalCard({ approval, args = null, t, resolveText }) {
      const [state, setState] = useState("open");
      const [busy, setBusy] = useState(false);
      const [fault, setFault] = useState("");
      const lockRef = useRef(false);
      useEffect(() => {
        lockRef.current = false;
        setState("open");
        setBusy(false);
        setFault("");
      }, [approval]);
      if (approval == null) return null;
      const resolveTitle = () => {
        const display = approval.displayReason;
        if (typeof display === "string" && display.trim() !== "") return display.trim();
        if (display != null && typeof display === "object") {
          if (typeof resolveText === "function") {
            try {
              const resolved = resolveText(display);
              if (typeof resolved === "string" && resolved.trim() !== "") return resolved.trim();
            } catch {
            }
          }
          const fallback = display.zh ?? display.en;
          if (typeof fallback === "string" && fallback.trim() !== "") return fallback.trim();
        }
        if (typeof approval.reason === "string" && approval.reason.trim() !== "") return approval.reason.trim();
        return t("approvalEscalation", { tool: approval.toolName }).replace("{{tool}}", () => approval.toolName);
      };
      const rawArgs = typeof args === "string" ? args.trim() : args != null ? toolDetail(args) : "";
      const formattedArgs = rawArgs && !/^\{\s*\}$/u.test(rawArgs) ? prettyDetail(rawArgs) : "";
      const answerable = approval.answerable !== false;
      const respond = async (decision) => {
        if (lockRef.current || state === "sent" || approval.answerable === false) return;
        lockRef.current = true;
        setBusy(true);
        setFault("");
        try {
          await approval.answer(decision);
          setState("sent");
        } catch {
          lockRef.current = false;
          setState("error");
          setFault(t("approvalUnavailable"));
        } finally {
          setBusy(false);
        }
      };
      return h(
        "div",
        {
          className: "dsh-comfyui-approval",
          role: "group",
          "aria-live": "assertive",
          "data-state": state,
          "data-call-id": typeof approval.callId === "string" && approval.callId !== "" ? approval.callId : void 0
        },
        h(
          "div",
          { className: "dsh-comfyui-approval-head" },
          h("strong", null, state === "sent" ? t("approvalSent") : t("approvalTitle")),
          h("code", { className: "dsh-comfyui-approval-tool", title: approval.toolName }, approval.toolName)
        ),
        h("p", { className: "dsh-comfyui-approval-title" }, resolveTitle()),
        formattedArgs !== "" ? h(
          "details",
          { className: "dsh-comfyui-approval-args", open: true },
          h("summary", null, t("toolArgs")),
          h("pre", null, formattedArgs)
        ) : null,
        answerable && state !== "sent" && h("p", { className: "dsh-comfyui-approval-hint" }, t(formattedArgs ? "approvalHint" : "approvalNoArgs")),
        answerable && state !== "sent" ? h(
          "div",
          { className: "dsh-comfyui-approval-actions" },
          h("button", {
            type: "button",
            className: "dsh-comfyui-button",
            "data-action": "reject",
            disabled: busy,
            "aria-busy": busy ? "true" : void 0,
            onClick: () => {
              void respond("rejected");
            }
          }, t("approvalReject")),
          h("button", {
            type: "button",
            className: "dsh-comfyui-button",
            "data-primary": "true",
            "data-action": "allow",
            disabled: busy,
            "aria-busy": busy ? "true" : void 0,
            onClick: () => {
              void respond("allowed-once");
            }
          }, t("approvalAllow"))
        ) : null,
        fault !== "" ? h("p", { className: "dsh-comfyui-approval-fault", role: "alert" }, fault) : null
      );
    }
    function DockRow({ row, t, sessionId = null, asked = null, approval = null, resolveText = void 0, queueRunning = false, onEditQueue = null, onSteerQueue = null, onRemoveQueue = null }) {
      const [expanded, setExpanded] = useState(false);
      const [preview, setPreview] = useState(null);
      const images = row.images?.length ? h(DockImages, { images: row.images, sessionId, t }) : null;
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
      if (row.role === "reasoning") {
        const running = row.status === "running";
        const summary = dockReasoningSummary(row.text, running);
        return h(
          "div",
          { className: "dsh-comfyui-dock-row", "data-role": "reasoning", "data-status": row.status },
          h(
            "div",
            { className: "dsh-comfyui-dock-tool", "data-status": running ? "running" : "done" },
            h(
              "button",
              {
                type: "button",
                className: "dsh-comfyui-dock-tool-row",
                title: `${t("dockThink")} \xB7 ${t("dockDetails")}`,
                "aria-expanded": expanded,
                onClick: () => setExpanded((value) => !value)
              },
              h("span", { className: "dsh-comfyui-dock-tool-leading", "aria-hidden": true }, icon(expanded ? "down" : "right", 14)),
              h("span", { className: "dsh-comfyui-dock-tool-title" }, t("dockThink")),
              summary !== "" ? h("span", { className: "dsh-comfyui-dock-tool-sep", "aria-hidden": true }) : null,
              summary !== "" ? h("span", { className: "dsh-comfyui-dock-tool-summary" }, summary) : null
            ),
            expanded ? h("div", { className: "dsh-comfyui-dock-think-body" }, renderMarkdown(row.text, t, false)) : null
          )
        );
      }
      if (row.role === "context") {
        const recall = row.recall === true;
        const label = typeof row.label === "string" ? row.label : "";
        const titleText = t(recall ? "dockContextRecall" : "dockContextInjection");
        return h(
          "div",
          { className: "dsh-comfyui-dock-row", "data-role": "context", "data-recall": recall ? "true" : void 0 },
          h(
            "div",
            { className: "dsh-comfyui-dock-tool", "data-status": "done" },
            h(
              "button",
              {
                type: "button",
                className: "dsh-comfyui-dock-tool-row",
                title: `${titleText}${label === "" ? "" : " \xB7 " + label} \xB7 ${t("dockDetails")}`,
                "aria-expanded": expanded,
                onClick: () => setExpanded((value) => !value)
              },
              h("span", { className: "dsh-comfyui-dock-tool-leading", "aria-hidden": true }, icon(expanded ? "down" : "right", 14)),
              h("span", { className: "dsh-comfyui-dock-tool-title" }, titleText),
              label !== "" ? h("span", { className: "dsh-comfyui-dock-tool-sep", "aria-hidden": true }) : null,
              label !== "" ? h("span", { className: "dsh-comfyui-dock-tool-summary" }, label) : null
            ),
            expanded ? h("div", { className: "dsh-comfyui-dock-context-body" }, row.text) : null
          )
        );
      }
      if (row.role === "tool") {
        const info = describeTool(row, t);
        const title = toolTitle(row, info, t);
        const summary = toolSummary(row);
        const status = t(info.status === "error" ? "toolFailed" : info.status === "done" ? "toolDone" : "toolRunning");
        const timing = typeof row.durationMs === "number" ? formatDuration(row.durationMs) : "";
        const meta = info.status === "running" ? status : timing;
        const detail = summary !== "" || info.status === "error";
        const body = expanded ? h(
          "div",
          { className: "dsh-comfyui-dock-io" },
          h(
            "div",
            { className: "dsh-comfyui-dock-io-section" },
            h("span", { className: "dsh-comfyui-dock-io-label" }, t("dockTool")),
            h("code", { className: "dsh-comfyui-dock-io-text" }, `${row.name ?? row.text} \xB7 ${status}`)
          ),
          typeof row.args === "string" ? h(
            "div",
            { className: "dsh-comfyui-dock-io-section" },
            h("span", { className: "dsh-comfyui-dock-io-label" }, t("toolArgs")),
            h("pre", { className: "dsh-comfyui-dock-io-text" }, prettyDetail(row.args))
          ) : null,
          typeof row.result === "string" ? h(
            "div",
            { className: "dsh-comfyui-dock-io-section" },
            h("span", { className: "dsh-comfyui-dock-io-label" }, t(info.status === "error" ? "dockError" : "toolResult")),
            h("pre", { className: "dsh-comfyui-dock-io-text", "data-error": info.status === "error" ? "true" : void 0 }, prettyDetail(row.result))
          ) : null
        ) : null;
        return h(
          "div",
          { className: "dsh-comfyui-dock-row", "data-role": "tool", "data-status": info.status },
          h(
            "div",
            { className: "dsh-comfyui-dock-tool", "data-status": info.status },
            h(
              "button",
              {
                type: "button",
                className: "dsh-comfyui-dock-tool-row",
                title: `${title} \xB7 ${status} \xB7 ${t("dockDetails")}`,
                "aria-expanded": expanded,
                onClick: () => setExpanded((value) => !value)
              },
              h("span", { className: "dsh-comfyui-dock-tool-leading", "aria-hidden": true }, icon(expanded ? "down" : "right", 14)),
              h("span", { className: "dsh-comfyui-dock-tool-title" }, title),
              detail ? h("span", { className: "dsh-comfyui-dock-tool-sep", "aria-hidden": true }) : null,
              detail ? h("span", { className: "dsh-comfyui-dock-tool-summary" }, summary !== "" ? summary : status) : null,
              meta !== "" ? h("span", { className: "dsh-comfyui-dock-tool-meta", "aria-label": status }, meta) : null
            ),
            images,
            info.changes.length ? h(
              "div",
              { className: "dsh-comfyui-dock-diff" },
              t("dockOverrides"),
              info.changes.slice(0, expanded ? void 0 : 3).map((change, index) => h(
                "div",
                { key: index },
                h("code", null, `#${change.nodeId} ${change.field}`),
                " ",
                h("del", null, JSON.stringify(change.from)),
                " \u2192 ",
                h("ins", null, JSON.stringify(change.to))
              ))
            ) : null,
            body
          ),
          approval && typeof row.callId === "string" && row.callId === approval.callId ? h(ApprovalCard, { key: approval.key, approval, args: row.args ?? approval.args ?? approval.arguments ?? null, t, resolveText }) : null
        );
      }
      const stamp = typeof row.at === "number" ? formatClock(row.at) : "";
      const tokens = typeof row.tokens === "number" ? t("tokens").replace("{{count}}", String(row.tokens)) : "";
      return h(
        "div",
        { className: "dsh-comfyui-dock-row", "data-role": row.role, "data-status": row.status },
        h("div", { className: "dsh-comfyui-dock-msg", onClick: (event) => {
          const image = event.target;
          if (image.matches?.("img.dsh-comfyui-md-image")) setPreview({ src: image.src, name: image.alt });
        } }, row.text ? renderMarkdown(row.text, t, row.role === "user") : null, images),
        preview ? h(MediaPreview, { ...preview, onClose: () => setPreview(null), t }) : null,
        h(
          "div",
          { className: "dsh-comfyui-dock-meta" },
          stamp.length > 0 ? h("span", null, stamp) : null,
          tokens.length > 0 ? h("span", null, tokens) : null,
          row.status === "queued" ? h("span", null, t("assistantQueued")) : null,
          row.status === "steering" ? h("span", null, t("assistantSteering")) : null,
          row.status === "sending" ? h("span", null, t("assistantSending")) : null,
          (row.status === "queued" || row.status === "steering") && row.messageId && (onEditQueue || onRemoveQueue) ? h(
            "span",
            { className: "dsh-comfyui-dock-queue-actions" },
            onEditQueue ? h("button", { type: "button", className: "dsh-comfyui-dock-queue-action", onClick: () => onEditQueue(row) }, t("dockQueueEdit")) : null,
            row.status === "queued" && onSteerQueue ? h("button", {
              type: "button",
              className: "dsh-comfyui-dock-queue-action",
              disabled: !queueRunning,
              title: queueRunning ? void 0 : t("assistantSteerUnavailable"),
              onClick: () => onSteerQueue(row)
            }, t("dockQueueSteer")) : null,
            onRemoveQueue ? h("button", { type: "button", className: "dsh-comfyui-dock-queue-action", onClick: () => onRemoveQueue(row) }, t("dockQueueRemove")) : null
          ) : null,
          row.role === "assistant" && row.status !== "streaming" ? h(CopyRow, { text: row.text, t }) : null
        )
      );
    }
    const TranscriptRow = typeof React.memo === "function" ? React.memo(DockRow) : DockRow;
    return { TranscriptRow, DockRow, QuestionCard, ApprovalCard, DockImages };
  }

  // client/styles/layout.js
  var layoutStyles = (DOCK_DEFAULT_WIDTH) => `
.dsh-comfyui-desk {
  position: relative;
  box-sizing: border-box;
  display: grid; grid-template: auto minmax(0, 1fr) / minmax(0, 1fr);
  width: 100%; height: 100%; min-width: 0; min-height: 0;
  container-type: inline-size;
  padding: 0;
  overflow: clip;
  background: var(--base);
  color: var(--ink);
  font-family: var(--dsw-font-family, system-ui, sans-serif);
  font-size: 14px; line-height: 22px;
}
.dsh-comfyui-desk[data-split] {
  grid-template-columns: minmax(0, 1fr) 1px auto;
}
.dsh-comfyui-dock-resize {
  position: relative; z-index: 1; grid-area: 2 / 2; margin-inline: -5px;
  display: grid; place-items: center;
  cursor: col-resize; touch-action: none;
}
.dsh-comfyui-dock-resize::after {
  content: ''; width: 1px; height: 100%;
  background: var(--divider, var(--edge));
}
.dsh-comfyui-dock-resize::before {
  content: ''; position: absolute; z-index: 1; width: 3px; height: 32px; border-radius: 2px;
  background: color-mix(in srgb, var(--ink2) 70%, var(--surface));
}
.dsh-comfyui-dock-resize:is(:hover, :focus-visible)::before { background: var(--accent); }
@media (pointer: coarse) {
  .dsh-comfyui-dock-resize { margin-inline: -10px; }
}
.dsh-comfyui-dock-resize:is(:hover, :focus-visible)::after,
.dsh-comfyui-desk[data-resizing] .dsh-comfyui-dock-resize::after {
  width: 3px; background: var(--accent);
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
  background: var(--chrome, var(--surface));
}
.dsh-comfyui-dock[hidden] { display: none; }
.dsh-comfyui-desk[data-compact] > .dsh-comfyui-dock {
  grid-area: 2 / 1; justify-self: end; z-index: 6;
  width: min(${DOCK_DEFAULT_WIDTH}px, 100%);
  border-inline-start: 1px solid var(--line); box-shadow: var(--dsw-elevation-soft);
}
@container (max-width: 480px) {
  .dsh-comfyui-desk[data-compact] > .dsh-comfyui-dock {
    width: 100%; border-inline-start: 0; box-shadow: none;
  }
}
.dsh-comfyui-scrim {
  grid-area: 2 / 1; z-index: 5; min-width: 0; min-height: 0;
  background: rgb(0 0 0 / 34%);
}
.dsh-comfyui-panel {
  grid-area: 2 / 1;
  display: grid; grid-template: auto minmax(0, 1fr) / minmax(0, 1fr); min-width: 0; min-height: 0;
  container-type: inline-size;
  color: inherit;
  background: transparent;
  font: inherit;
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
.dsh-comfyui-bar button.dsh-comfyui-run {
  padding: 2px 0; border: 0; background: transparent; cursor: pointer; font: inherit; text-decoration: underline; text-underline-offset: 3px;
}
.dsh-comfyui-run[data-tone="error"] { color: var(--dsw-alias-state-error-primary); font-weight: 500; }
.dsh-comfyui-preview-link { display: flex; padding: 0; border: 0; background: none; cursor: pointer; }
.dsh-comfyui-preview {
  width: 26px; height: 20px; flex: 0 0 auto;
  object-fit: cover; border-radius: 5px;
  border: 1px solid var(--line);
}
/* Button paint lives in workbench.js so the four variants share one cascade. */
.dsh-comfyui-stage, .dsh-comfyui-page { grid-area: 2 / 1; min-width: 0; min-height: 0; }
.dsh-comfyui-stage[inert] { visibility: hidden; }
.dsh-comfyui-stage {
  position: relative;
  flex: 1 1 auto; min-height: 0; display: flex;
  overflow: clip;
  border: 0;
  background: var(--base);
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
  padding: 8px 16px; border-radius: 999px;
  border: 1px solid var(--dsw-alias-border-l2, var(--dsw-alias-border-l1));
  background: var(--dsw-alias-toast-bg, var(--dsw-alias-bg-layer-2));
  color: var(--dsw-alias-toast-label, var(--dsw-alias-label-primary));
  font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  pointer-events: none; box-shadow: var(--dsw-elevation-soft);
}
.dsh-comfyui-empty { padding: 12px; }
.dsh-comfyui-empty-card {
  box-sizing: border-box;
  display: flex; flex-direction: column; align-items: center; gap: 10px;
  width: min(420px, 100%); max-height: 100%; overflow: auto;
  padding: 28px 24px 24px;
  border: 1px solid var(--card-stroke, var(--line)); border-radius: 16px;
  background: var(--elev, var(--surface)); box-shadow: var(--card-shadow, none);
  text-align: center;
}
.dsh-comfyui-empty-mark {
  display: grid; place-items: center; flex: 0 0 auto;
  width: 44px; height: 44px; margin-bottom: 2px; border-radius: 12px;
  color: var(--focus, var(--accent)); background: color-mix(in srgb, var(--focus, var(--accent)) 9%, transparent);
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
  border-radius: var(--radius);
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

.dsh-comfyui-civitai-access {
  display: flex; flex-direction: column; gap: 8px;
  padding: 12px 14px; margin: 4px 0 8px;
  border: 1px solid color-mix(in srgb, var(--warn) 35%, var(--line));
  border-radius: var(--r-md);
  background: color-mix(in srgb, var(--warn) 7%, var(--surface));
}
.dsh-comfyui-civitai-access-title {
  margin: 0; font-size: 13px; font-weight: 600; color: var(--ink);
}
.dsh-comfyui-civitai-access-actions {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
}
.dsh-comfyui-civitai-access details {
  font-size: 12px; color: var(--ink2);
}
.dsh-comfyui-civitai-access summary {
  cursor: pointer; user-select: none; color: var(--ink2);
}
.dsh-comfyui-civitai-access details p {
  margin: 6px 0 0; line-height: 18px; color: var(--ink2);
}
`;

  // client/styles/resources.js
  var resourcesStyles = `
.dsh-comfyui-page {
  display: flex; flex-direction: column; align-items: stretch; gap: 18px;
  overflow: auto; overscroll-behavior: contain;
  padding: clamp(22px, 3.2cqw, 32px) clamp(20px, 3.2cqw, 36px);
  background: var(--chrome, var(--surface)); color: var(--ink); font-size: var(--body); line-height: var(--leading);
  overflow-wrap: anywhere; container-type: inline-size;
}
.dsh-comfyui-contents { display: contents; }
.dsh-comfyui-page-head { display: flex; align-items: flex-end; justify-content: space-between; flex-wrap: wrap; gap: 12px; padding-bottom: 2px; }
.dsh-comfyui-page-head h2 { margin: 0; font-size: var(--title); font-weight: var(--semibold); line-height: 28px; letter-spacing: -.022em; }
.dsh-comfyui-page-head p { margin: 5px 0 0; color: var(--ink2); font-size: var(--small); line-height: 18px; max-width: 68ch; }
.dsh-comfyui-server-card {
  display: grid; gap: 14px; padding: 20px 22px; grid-template-columns: minmax(0, 1fr);
  border: 1px solid var(--card-stroke); border-radius: var(--r-lg);
  background: var(--elev); box-shadow: var(--card-shadow);
}
.dsh-comfyui-page-empty {
  display: grid; justify-items: center; text-align: center;
  gap: 8px; padding: 32px 20px;
}
.dsh-comfyui-page-empty .dsh-comfyui-empty-title, .dsh-comfyui-run-empty .dsh-comfyui-empty-title {
  margin: 0; font-size: 15px; font-weight: 600; color: var(--ink); line-height: 22px;
}
.dsh-comfyui-page-empty p { margin: 0; max-width: 42ch; line-height: 19px; }
.dsh-comfyui-empty-icon {
  display: grid; place-items: center; width: 44px; height: 44px; margin-bottom: 2px;
  border-radius: 12px; color: var(--focus);
  background: color-mix(in srgb, var(--focus) 9%, transparent);
}
.dsh-comfyui-server-card strong { font-size: var(--section); font-weight: 600; letter-spacing: -.01em; }
.dsh-comfyui-server-card .dsh-comfyui-input { height: var(--control); font-size: var(--body); }
.dsh-comfyui-server-card .dsh-comfyui-library-row { gap: 8px; }
.dsh-comfyui-server-card .dsh-comfyui-callout {
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 10%, var(--surface));
  box-shadow: none;
}
.dsh-comfyui-server-card .dsh-comfyui-callout[data-saved="true"] {
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 9%, var(--surface));
}
.dsh-comfyui-server-card .dsh-comfyui-library-row > .dsh-comfyui-field { flex: 1 1 200px; min-width: 0; }
.dsh-comfyui-server-card .dsh-comfyui-path-row { align-items: end; }
@container (min-width: 721px) {
  .dsh-comfyui-settings-sheet .dsh-comfyui-server-card > .dsh-comfyui-field,
  .dsh-comfyui-settings-sheet .dsh-comfyui-server-card > details .dsh-comfyui-field {
    display: grid; grid-template-columns: 150px minmax(0, 1fr); align-items: center; gap: 16px;
    margin-top: 10px;
  }
  .dsh-comfyui-settings-sheet .dsh-comfyui-path-row {
    display: grid; grid-template-columns: 150px minmax(0, 1fr) auto; align-items: center; gap: 16px;
  }
  .dsh-comfyui-settings-sheet .dsh-comfyui-path-row .dsh-comfyui-field { display: contents; }
}
.dsh-comfyui-server-origin { font-size: 14px; display: block; margin-bottom: 4px; user-select: text; overflow-wrap: anywhere; }
.dsh-comfyui-server-mode { color: var(--ink2); margin-inline-start: auto; font-size: var(--small); }
.dsh-comfyui-server-card > details { border-top: 1px solid var(--divider); padding-top: 14px; }
.dsh-comfyui-server-card summary { cursor: pointer; font-weight: 500; color: var(--ink2); }
.dsh-comfyui-server-card summary:hover { color: var(--ink); }
.dsh-comfyui-server-card details > :not(summary) { margin-top: 12px; }
.dsh-comfyui-server-card .dsh-comfyui-sheet-foot { gap: 10px; }
.dsh-comfyui-server-card .dsh-comfyui-sheet-foot .dsh-comfyui-check { margin-inline-end: auto; }
.dsh-comfyui-server-card .dsh-comfyui-sheet-foot .dsh-comfyui-button { margin-inline-start: 0; }
.dsh-comfyui-sheet-foot .dsh-comfyui-library-row { margin-inline-start: auto; justify-content: flex-end; }
.dsh-comfyui-sheet-saved { color: var(--dsw-alias-state-success-primary); font-size: 12px; line-height: 16px; }
.dsh-comfyui-sheet-body { display: flex; flex-direction: column; gap: 10px; }
.dsh-comfyui-library-row { display: flex; align-items: center; flex-wrap: wrap; gap: 9px; min-width: 0; }
form.dsh-comfyui-library-row { padding-block: 0 4px; }
.dsh-comfyui-library-row > :is(input, strong) { min-width: 100px; flex: 1 1 150px; }
.dsh-comfyui-library select, .dsh-comfyui-library input:not([type="checkbox"]):not([type="file"]) {
  height: var(--control); padding: 0 10px; border: 1px solid var(--field-border); border-radius: var(--radius); font: inherit;
  color: var(--ink); background: var(--field-background); max-width: 100%; box-sizing: border-box;
}
.dsh-comfyui-filter { position: relative; flex: 1 1 180px; min-width: 0; }
.dsh-comfyui-filter input { width: 100%; padding-inline-end: 36px; }
.dsh-comfyui-filter input::-webkit-search-cancel-button { display: none; }
.dsh-comfyui-filter button {
  position: absolute; inset-inline-end: 4px; top: 4px; display: grid; place-items: center;
  width: 28px; height: 28px; border-radius: 7px; border: 0; background: transparent; color: var(--ink2); cursor: pointer;
}
.dsh-comfyui-filter button:hover { background: var(--hover); color: var(--ink); }
.dsh-comfyui-kind-switch {
  display: inline-flex; flex-wrap: wrap; gap: 3px; align-self: flex-start; max-width: 100%;
  padding: 3px; border: 1px solid var(--field-border); border-radius: var(--radius); background: var(--field-background);
}
.dsh-comfyui-kind-switch button {
  box-sizing: border-box; min-height: calc(var(--control) - 6px); padding: 0 12px;
  border: 1px solid transparent; border-radius: calc(var(--radius) - 2px);
  background: transparent; color: var(--ink2);
  font: inherit; font-size: var(--small); font-weight: 500; line-height: 20px; white-space: nowrap; cursor: pointer;
}
.dsh-comfyui-kind-switch button:hover { color: var(--ink); background: var(--hover); }
.dsh-comfyui-kind-switch button[aria-pressed="true"] {
  background: var(--elev); color: var(--ink); border-color: var(--card-stroke); box-shadow: var(--card-shadow);
}
.dsh-comfyui-kind-switch button:focus-visible { outline: 2px solid var(--focus); outline-offset: 1px; }
.dsh-comfyui-library input[aria-invalid="true"] { border-color: var(--dsw-alias-state-error-primary); }
.dsh-comfyui-library-row > .dsh-comfyui-sheet-message { flex-basis: 100%; }
form.dsh-comfyui-callout { padding-block: 12px; border: none; }
.dsh-comfyui-page .dsh-comfyui-library-item[data-recent] { border-color: var(--dsw-alias-state-success-primary); }
.dsh-comfyui-callout { background: var(--elev); border: 1px solid var(--card-stroke); border-radius: var(--r-md); padding: 14px 16px; font-size: var(--body); line-height: 20px; box-shadow: var(--card-shadow); }
.dsh-comfyui-library-list {
  display: grid; align-content: start; grid-template-columns: minmax(0, 1fr); gap: 12px;
  overflow: auto; overscroll-behavior: contain; min-height: min(160px, 40%); padding: 1px;
}
.dsh-comfyui-library-list[data-kind="local"] { grid-template-columns: repeat(auto-fill, minmax(min(320px, 100%), 1fr)); gap: 10px; }
.dsh-comfyui-library-list:is([data-kind="search"], [data-kind="inputs"]) {
  grid-template-columns: repeat(auto-fill, minmax(min(218px, 100%), 1fr));
}
.dsh-comfyui-library-list > :is(p, button) { grid-column: 1 / -1; }
.dsh-comfyui-library-list:not([data-kind]) { min-height: 0; }
.dsh-comfyui-library-result details { margin-top: 8px; }
.dsh-comfyui-library-result summary { cursor: pointer; }
.dsh-comfyui-library-item {
  display: flex; align-items: center; gap: 12px; border: 1px solid var(--card-stroke); border-radius: var(--r-lg);
  min-width: 0; padding: 13px 14px; font-size: var(--body); line-height: var(--leading);
  background: var(--elev); box-shadow: var(--card-shadow);
  transition: border-color var(--ease), box-shadow var(--ease), transform var(--ease), background-color var(--ease);
}
.dsh-comfyui-library-item:is(:hover, :focus-within) { border-color: color-mix(in srgb, var(--ink) 18%, transparent); box-shadow: var(--card-shadow-hover); }
.dsh-comfyui-library-item:hover { transform: translateY(-1px); }
.dsh-comfyui-library-item:focus-within { outline: 2px solid var(--focus); outline-offset: 1px; }
.dsh-comfyui-library-item > div { display: flex; flex: 1; min-width: 0; flex-direction: column; gap: 5px; }
.dsh-comfyui-library-item strong { font-weight: 600; user-select: text; letter-spacing: -.01em; }
.dsh-comfyui-art {
  flex: none; display: grid; place-items: center; width: 40px; height: 40px; border-radius: 10px;
  color: var(--focus); background: color-mix(in srgb, var(--focus) 8%, var(--elev));
}
.dsh-comfyui-library-item a { display: inline-flex; align-items: center; gap: 4px; color: var(--ink2); text-decoration: none; font-size: 12px; }
.dsh-comfyui-library-item a:hover { color: var(--link); text-decoration: none; }
.dsh-comfyui-library-list[data-kind="models"] { gap: 0; min-height: 0; overflow: hidden; }
.dsh-comfyui-library-list[data-kind="models"]:has(> article) {
  padding: 5px; border: 1px solid var(--card-stroke); border-radius: var(--r-lg);
  box-sizing: border-box;
  background: var(--elev); box-shadow: var(--card-shadow);
}
.dsh-comfyui-library-list[data-kind="models"] article { border-width: 0 0 1px; border-color: var(--divider); border-radius: 0; }
.dsh-comfyui-library-list[data-kind="models"] article:last-child,
.dsh-comfyui-library-list[data-kind="models"] article:last-of-type { border-bottom-color: transparent; }
.dsh-comfyui-library-list[data-kind="models"] > .dsh-comfyui-button { justify-self: stretch; margin: 4px 2px 2px; }
.dsh-comfyui-library-list[data-kind="models"] article > div { min-width: min(150px, 100%); }
.dsh-comfyui-library-list:is([data-kind="search"], [data-kind="inputs"]) article { flex-direction: column; align-items: stretch; padding: 12px; }
.dsh-comfyui-library-list[data-kind="inputs"] img { width: 100%; height: 182px; object-fit: contain; border-radius: var(--radius); background: var(--hover); }
.dsh-comfyui-library-list[data-kind="inputs"] article:only-child { grid-column: 1 / -1; max-width: 290px; }
.dsh-comfyui-library-list[data-kind="search"] .dsh-comfyui-art { position: relative; width: 100%; height: auto; aspect-ratio: 1.35; overflow: hidden; }
.dsh-comfyui-library-list[data-kind="search"] strong {
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
}
.dsh-comfyui-library-list[data-kind="search"] img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: center 32%; }
.dsh-comfyui-library-list[data-kind="search"] .dsh-comfyui-library-row { min-height: var(--control); margin-top: auto; padding-top: 10px; justify-content: space-between; }
.dsh-comfyui-library-result .dsh-comfyui-button { margin-top: 8px; }
.dsh-comfyui-library-result { padding: 16px 18px; border-radius: var(--r-md); background: var(--hover); }
.dsh-comfyui-library-result[data-status="clear"] p { color: var(--ink2); }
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
.dsh-comfyui-run-id {
  font-size: 11px; color: var(--ink2);
  overflow-wrap: anywhere; user-select: all;
}
.dsh-comfyui-run-images {
  margin: 0; padding: 0; list-style: none;
}
.dsh-comfyui-run-file {
  display: flex; align-items: baseline; justify-content: space-between;
  gap: 8px; min-width: 0;
}
.dsh-comfyui-run-file > span:first-child {
  min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.dsh-comfyui-media-card-actions { display: flex; align-items: stretch; gap: 6px; min-width: 0; }
.dsh-comfyui-media-card-actions > :is(button, .dsh-comfyui-button) { margin: 0; }
/* Outrank the shared button base so the primary action fills the row and the
   trash stays on the trailing edge even when it is the only action. */
.dsh-comfyui-desk .dsh-comfyui-media-card-actions > :is(button, .dsh-comfyui-button):not(.dsh-comfyui-media-delete) {
  flex: 1 1 auto; min-width: 0; justify-content: center;
}
.dsh-comfyui-run-empty {
  display: grid; justify-items: center; text-align: center;
  gap: 12px; padding: 32px 20px;
}
.dsh-comfyui-run-empty p { margin: 0; }
.dsh-comfyui-run-sheet > .dsh-comfyui-run-list { margin-bottom: -6px; }
.dsh-comfyui-page .dsh-comfyui-run-list > .dsh-comfyui-filter {
  flex: 1 1 220px; min-width: min(180px, 100%); margin-inline-start: 0;
}
.dsh-comfyui-run-list > select {
  flex: 0 1 auto; min-width: 0; max-width: 100%; margin-inline-start: auto;
}
.dsh-comfyui-run-list > select + .dsh-comfyui-button { margin-inline-start: 0; }
.dsh-comfyui-run-info {
  display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; min-width: 0;
}
.dsh-comfyui-run-result {
  display: inline-flex; align-items: center; gap: 7px; min-width: 0;
  font-size: var(--small); font-weight: 500; line-height: 20px; color: var(--ink);
}
.dsh-comfyui-run-result::before {
  content: ''; flex: 0 0 auto; width: 7px; height: 7px; border-radius: 50%;
  background: var(--dsw-alias-state-idle-primary, var(--ink2));
}
.dsh-comfyui-run-result:is([data-status="success"], [data-status="completed"])::before { background: var(--success); }
.dsh-comfyui-run-result:is([data-status="queued"], [data-status="running"])::before { background: var(--focus); }
.dsh-comfyui-run-result:is([data-status="interrupted"], [data-status="cancelled"], [data-status="lost"])::before { background: var(--warn); }
.dsh-comfyui-run-result[data-status="error"] { color: var(--error); }
.dsh-comfyui-run-result[data-status="error"]::before { background: var(--error); }
.dsh-comfyui-run-info > .dsh-comfyui-sheet-hint { min-width: 0; }
.dsh-comfyui-run-info > .dsh-comfyui-media-details {
  margin-inline-start: auto; max-width: 100%; font-size: var(--small);
}
.dsh-comfyui-media-details summary { cursor: pointer; color: var(--ink2); }
.dsh-comfyui-media-details summary:hover { color: var(--ink); }
.dsh-comfyui-run-info .dsh-comfyui-media-details[open] {
  flex: 0 1 220px; padding-top: 6px; border-top: 1px solid var(--divider);
}
.dsh-comfyui-run-info .dsh-comfyui-media-details > :not(summary),
.dsh-comfyui-page-empty .dsh-comfyui-media-details > :not(summary) {
  display: block; margin-top: 4px;
}
.dsh-comfyui-run-main { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.dsh-comfyui-run-pages { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
@container (max-width: 560px) {
  .dsh-comfyui-page .dsh-comfyui-run-list > .dsh-comfyui-filter { flex: 1 1 100%; min-width: 0; }
  .dsh-comfyui-run-list > select { flex: 1 1 auto; width: auto; }
  .dsh-comfyui-run-list > select + .dsh-comfyui-button { flex: 0 0 auto; }
}
.dsh-comfyui-field { display: flex; flex-direction: column; gap: 6px; }
.dsh-comfyui-field > span { color: var(--ink); font-size: 12px; line-height: 16px; font-weight: 500; }
.dsh-comfyui-input {
  height: var(--control); min-width: 0; padding: 0 10px;
  border-radius: var(--radius); border: 1px solid var(--field-border);
  background: var(--field-background);
  color: var(--ink);
  font: inherit; font-size: var(--body);
}
.dsh-comfyui-check {
  display: flex; align-items: center; gap: 8px; cursor: pointer;
  color: var(--ink2);
}
.dsh-comfyui-check input { margin: 0; accent-color: var(--dsw-alias-brand-primary); }
.dsh-comfyui-sheet-foot {
  display: flex; align-items: center; flex-wrap: wrap; gap: 16px;
}
.dsh-comfyui-sheet-foot .dsh-comfyui-button { margin-inline-start: auto; }
.dsh-comfyui-sheet-message, .dsh-comfyui-sheet-hint { margin: 0; overflow-wrap: anywhere; }
.dsh-comfyui-sheet-hint { font-size: 12px; line-height: 17px; }
.dsh-comfyui-sheet-message { color: var(--dsw-alias-state-error-primary); white-space: pre-wrap; font-size: 13px; line-height: 20px; font-weight: 500; }
.dsh-comfyui-sheet-hint { color: var(--ink2); }
.dsh-comfyui-state-banner {
  display: flex; align-items: center; flex-wrap: wrap; gap: 8px 12px;
  padding: 10px 12px; border: 1px solid color-mix(in srgb, var(--error) 28%, var(--line));
  border-radius: var(--r-md); background: color-mix(in srgb, var(--error) 6%, var(--surface));
}
.dsh-comfyui-state-text {
  flex: 1 1 220px; min-width: 0; color: color-mix(in srgb, var(--error) 76%, var(--ink));
  font-size: var(--body); line-height: 20px; font-weight: 500; overflow-wrap: anywhere;
}
.dsh-comfyui-state-actions {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-inline-start: auto;
}
`;

  // client/styles/conversation.js
  var conversationStyles = `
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
  max-width: 88%; padding: 9px 13px; border-radius: 14px;
  background: var(--dsw-specific-bubble, var(--active)); color: var(--ink);
}
.dsh-comfyui-dock-row[data-role="tool"], .dsh-comfyui-dock-row[data-role="reasoning"], .dsh-comfyui-dock-row[data-role="context"] { padding-left: 2px; }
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
.dsh-comfyui-md { font-size: 13.5px; line-height: 22px; }
.dsh-comfyui-md > :first-child { margin-top: 0; }
.dsh-comfyui-md > :last-child { margin-bottom: 0; }
.dsh-comfyui-md-p { margin: 0 0 9px; }
.dsh-comfyui-md-heading {
  margin: 15px 0 7px; font-weight: 600; letter-spacing: -.01em; color: var(--ink);
}
.dsh-comfyui-md-heading[data-level="2"] { font-size: 15.5px; line-height: 22px; }
.dsh-comfyui-md-heading[data-level="3"] { font-size: 14px; line-height: 21px; margin-top: 12px; }
.dsh-comfyui-md-heading[data-level="4"] { font-size: 13.5px; line-height: 20px; margin: 10px 0 5px; color: var(--ink2); }
.dsh-comfyui-md-list { margin: 0 0 9px; padding-inline-start: 1.5em; }
.dsh-comfyui-md-list li { margin: 4px 0; padding-inline-start: 2px; }
.dsh-comfyui-md-list li::marker { color: var(--ink3); }
.dsh-comfyui-md-sublist { margin: 5px 0 2px; }
.dsh-comfyui-md-list li.dsh-comfyui-md-task {
  list-style: none; display: flex; align-items: flex-start; gap: 8px; margin-inline-start: -1.5em; padding-inline-start: 0;
}
.dsh-comfyui-md-task[data-checked="true"] .dsh-comfyui-md-task-body { color: var(--ink2); }
.dsh-comfyui-md-check {
  flex: 0 0 auto; width: 15px; height: 15px; margin-top: 3.5px;
  display: inline-grid; place-items: center;
  border: 1px solid color-mix(in srgb, var(--ink) 26%, transparent); border-radius: 4px;
  font-size: 10.5px; line-height: 1; color: transparent;
  box-sizing: border-box;
}
.dsh-comfyui-md-task[data-checked="true"] .dsh-comfyui-md-check {
  border-color: var(--accent); background: var(--accent); color: var(--on-primary);
}
.dsh-comfyui-md-quote {
  margin: 0 0 10px; padding: 7px 12px;
  border-inline-start: 3px solid color-mix(in srgb, var(--accent) 55%, transparent);
  border-radius: 0 8px 8px 0;
  background: color-mix(in srgb, var(--ink) 3.5%, transparent);
  color: var(--ink2);
}
.dsh-comfyui-md-quote-p { margin: 0 0 6px; }
.dsh-comfyui-md-quote-p:last-child { margin-bottom: 0; }
.dsh-comfyui-md-rule { margin: 14px 0; border: 0; border-top: 1px solid var(--divider); }
.dsh-comfyui-md-inline-code {
  padding: 1px 5px; border-radius: 5px;
  border: 1px solid color-mix(in srgb, var(--ink) 8%, transparent);
  background: color-mix(in srgb, var(--ink) 6%, transparent);
  font-family: var(--dsw-font-family-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: .88em; color: var(--ink);
}
.dsh-comfyui-md-code {
  margin: 4px 0 11px; border: 1px solid var(--divider); border-radius: 10px;
  background: color-mix(in srgb, var(--ink) 3.5%, var(--elev));
  overflow: hidden;
}
.dsh-comfyui-md-code-head {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 4px 7px 4px 12px;
  border-bottom: 1px solid var(--divider);
  background: color-mix(in srgb, var(--ink) 3%, transparent);
  color: var(--ink3);
  font-size: 11px; line-height: 18px;
}
.dsh-comfyui-md-lang { font-family: var(--dsw-font-family-mono, ui-monospace, monospace); letter-spacing: .02em; }
.dsh-comfyui-md-copy {
  padding: 2px 8px; border: 0; border-radius: 6px;
  background: transparent; color: var(--ink3); cursor: pointer;
  font: inherit; font-size: 11px; line-height: 16px;
}
.dsh-comfyui-md-copy:hover { color: var(--ink); background: var(--hover); }
.dsh-comfyui-md-pre {
  margin: 0; padding: 10px 12px; overflow: auto;
  font-family: var(--dsw-font-family-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 12px; line-height: 19px;
  tab-size: 2; color: var(--ink);
}
.dsh-comfyui-md-pre code { font: inherit; }
.dsh-comfyui-md-table-wrap {
  margin: 4px 0 11px; overflow-x: auto;
  border: 1px solid var(--divider); border-radius: 10px;
}
.dsh-comfyui-md-table { width: 100%; border-collapse: collapse; font-size: 12.5px; line-height: 19px; }
.dsh-comfyui-md-table th,
.dsh-comfyui-md-table td { padding: 6px 11px; border-bottom: 1px solid var(--divider); text-align: start; }
.dsh-comfyui-md-table th {
  font-weight: 600; color: var(--ink); background: color-mix(in srgb, var(--ink) 4%, transparent); white-space: nowrap;
}
.dsh-comfyui-md-table tbody tr:last-child td { border-bottom: 0; }
.dsh-comfyui-md a { color: var(--link); text-decoration: underline; text-underline-offset: 3px; text-decoration-color: color-mix(in srgb, var(--link) 38%, transparent); overflow-wrap: anywhere; }
.dsh-comfyui-md a:hover { text-decoration-color: var(--link); }
.dsh-comfyui-md-plain .dsh-comfyui-md-line { white-space: pre-wrap; min-height: 1lh; }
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
/* A row's description is a one-line hint, not the whole paragraph: long
   skill descriptions were making one menu row as tall as the menu. */
.dsh-comfyui-dock-menu-item .dsh-comfyui-dock-menu-detail {
  max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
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
.dsh-comfyui-dock-chip[data-kind="model"] { max-width: 72%; display: inline-flex; align-items: center; gap: 4px; }
.dsh-comfyui-dock-chip-model { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-comfyui-dock-chip-effort {
  flex-shrink: 1000; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  color: var(--ink3);
}
.dsh-comfyui-dock-queue-actions { display: inline-flex; align-items: center; gap: 6px; margin-left: 2px; }
.dsh-comfyui-dock-queue-action {
  padding: 0; border: 0; border-radius: 6px;
  background: transparent; color: var(--ink3);
  cursor: pointer; font: inherit; font-size: 11px; line-height: 16px;
}
.dsh-comfyui-dock-queue-action:hover:not(:disabled) { color: var(--ink); }
.dsh-comfyui-dock-queue-action:disabled { opacity: .45; cursor: default; }
.dsh-comfyui-dock-queue-action:focus-visible { outline: 2px solid var(--focus, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }
/* DSH ModelSelect root cells and radio options (no dot pseudo-element). */
.dsh-comfyui-dock-menu-cell {
  display: flex; align-items: center; gap: 6px;
  width: 100%; height: 34px; box-sizing: border-box; padding: 0 8px;
  border: 0; border-radius: 8px; background: transparent; color: var(--ink);
  cursor: pointer; font: inherit; font-size: 13px; text-align: left;
}
.dsh-comfyui-dock-menu-cell:hover:not(:disabled),
.dsh-comfyui-dock-menu-cell:focus-visible { background: var(--hover); outline: none; }
.dsh-comfyui-dock-menu-cell:disabled { opacity: .5; cursor: default; }
.dsh-comfyui-dock-menu-cell-label { flex: 0 0 auto; }
.dsh-comfyui-dock-menu-cell-value {
  flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  text-align: right; color: var(--ink3);
}
.dsh-comfyui-dock-menu-cell-chevron { flex: 0 0 auto; display: inline-flex; color: var(--ink3); }
.dsh-comfyui-dock-menu-option {
  display: flex; align-items: center; gap: 6px;
  width: 100%; min-height: 34px; box-sizing: border-box; padding: 5px 7px;
  border: 0; border-radius: 8px; background: transparent; color: var(--ink);
  cursor: pointer; font: inherit; font-size: 13px; text-align: left;
}
.dsh-comfyui-dock-menu-option:hover:not(:disabled),
.dsh-comfyui-dock-menu-option[data-highlighted="true"] { background: var(--hover); }
.dsh-comfyui-dock-menu-option:focus-visible { background: var(--hover); outline: none; }
.dsh-comfyui-dock-menu-option:disabled { opacity: .5; cursor: default; }
.dsh-comfyui-dock-menu-option-name {
  flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-size: 13px; line-height: 18px;
}
.dsh-comfyui-dock-menu-option-check { flex: 0 0 14px; display: grid; place-items: center; color: var(--ink); }
.dsh-comfyui-dock-menu-search {
  position: relative; display: flex; align-items: center; margin: 2px 4px 4px;
}
.dsh-comfyui-dock-menu-search-input {
  width: 100%; box-sizing: border-box; height: 28px; padding: 0 26px 0 8px;
  border: 1px solid var(--line); border-radius: 6px;
  background: var(--dsw-alias-bg-base); color: var(--ink);
  font: inherit; font-size: 12px;
}
.dsh-comfyui-dock-menu-search-input:focus-visible { outline: none; border-color: var(--focus); }
.dsh-comfyui-dock-menu-search-clear {
  position: absolute; right: 4px; top: 50%; transform: translateY(-50%);
  display: grid; place-items: center; width: 20px; height: 20px; padding: 0;
  border: 0; border-radius: 4px; background: transparent; color: var(--ink3); cursor: pointer;
}
.dsh-comfyui-dock-menu-search-clear:hover { color: var(--ink); background: var(--hover); }
.dsh-comfyui-dock-chip:hover { color: var(--ink); background: var(--hover); }
.dsh-comfyui-dock-chip:focus-visible { outline: 2px solid var(--focus, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }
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
  height: calc(32px + var(--dsh-content-font-delta, 0px)); max-height: calc(120px + var(--dsh-content-font-delta, 0px));
  resize: none; padding: 4px 0; border: 0; border-radius: 0;
  background: transparent; overflow-y: auto;
  color: var(--ink);
  font: inherit; font-size: var(--dsh-content-font-size, 14px); line-height: calc(24px + var(--dsh-content-font-delta, 0px));
}
.dsh-comfyui-dock-input:focus-visible { outline: none; }
.dsh-comfyui-send {
  width: calc(32px + var(--dsh-content-font-delta, 0px)); height: calc(32px + var(--dsh-content-font-delta, 0px)); flex: 0 0 auto;
  display: grid; place-items: center;
  border: 0; border-radius: 50%; padding: 0; cursor: pointer;
  background: var(--primary); color: var(--on-primary);
}
.dsh-comfyui-send:not(:disabled):hover { background: var(--primary-hover); }
.dsh-comfyui-send:disabled { background: var(--card); color: var(--ink3); cursor: default; }
.dsh-comfyui-send:focus-visible {
  outline: 2px solid var(--focus, var(--dsw-alias-state-business-primary)); outline-offset: 2px;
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
  color: var(--ink); font: inherit; font-size: 13px;
}
.dsh-comfyui-question-actions { display: flex; flex-wrap: wrap; gap: 6px; justify-content: flex-end; margin-top: 8px; }
.dsh-comfyui-question-skip, .dsh-comfyui-question-submit {
  border-radius: 8px; padding: 4px 10px; font: inherit; font-size: 12px; cursor: pointer;
}
.dsh-comfyui-question-skip:disabled, .dsh-comfyui-question-submit:disabled { opacity: .5; cursor: default; }
.dsh-comfyui-question-fault { margin: 8px 0 0; color: var(--dsw-alias-state-error-primary); font-size: 12px; }
.dsh-comfyui-question-note { margin: 6px 0 0; color: var(--ink3); font-size: 12px; }

.dsh-comfyui-assistant-toggle:is([data-approval="pending"], [data-review="pending"]) { position: relative; }
.dsh-comfyui-assistant-toggle:is([data-approval="pending"], [data-review="pending"])::after {
  content: ''; position: absolute; top: 3px; inset-inline-end: 3px;
  width: 7px; height: 7px; border-radius: 50%; background: var(--warn); box-shadow: 0 0 0 2px var(--base);
}
.dsh-comfyui-assistant-toggle[data-review="pending"]::after { background: var(--focus); }
.dsh-comfyui-approval {
  width: 100%; box-sizing: border-box;
  margin-top: 6px;
  border: 1px solid color-mix(in srgb, var(--warn) 35%, var(--line));
  border-radius: var(--r-lg);
  background: color-mix(in srgb, var(--warn) 7%, var(--surface));
  padding: 12px; min-width: 0; overflow-wrap: anywhere;
  transition: opacity var(--ease);
}
.dsh-comfyui-approval[data-state="sent"] {
  opacity: .68;
  border-color: var(--line);
  background: color-mix(in srgb, var(--card) 85%, transparent);
}
.dsh-comfyui-approval[data-state="error"] {
  border-color: var(--dsw-alias-state-error-primary);
}
.dsh-comfyui-approval-head {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px;
  margin-bottom: 6px; font-size: var(--small); line-height: 18px; color: var(--ink2);
}
.dsh-comfyui-approval-head strong {
  color: color-mix(in srgb, var(--warn) 45%, var(--ink));
  font-weight: 600;
}
.dsh-comfyui-approval[data-state="sent"] .dsh-comfyui-approval-head strong {
  color: var(--ink2);
}
.dsh-comfyui-approval-tool {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px; padding: 1px 5px; border-radius: 4px;
  background: color-mix(in srgb, var(--line) 45%, transparent);
  color: var(--ink2);
  max-width: 100%; box-sizing: border-box; overflow-wrap: anywhere;
}
.dsh-comfyui-approval-title {
  margin: 0; color: var(--ink); font-size: 13px; line-height: 19px; font-weight: 500;
  overflow-wrap: anywhere;
}
.dsh-comfyui-approval-args {
  margin-top: 8px; font-size: var(--small); color: var(--ink2);
}
.dsh-comfyui-approval-args summary {
  cursor: pointer; user-select: none; color: var(--ink2);
}
.dsh-comfyui-approval-args pre {
  margin: 4px 0 0; padding: 6px 8px; border-radius: 6px;
  max-height: 160px; overflow: auto;
  background: var(--dsw-alias-bg-base); border: .5px solid var(--line);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: var(--small); line-height: 17px; white-space: pre-wrap; overflow-wrap: anywhere;
  color: var(--ink); user-select: text;
}
.dsh-comfyui-approval-actions {
  display: flex; flex-wrap: wrap; gap: 6px; justify-content: flex-end; margin-top: 8px;
}
.dsh-comfyui-approval-hint {
  margin: 8px 0 0; color: var(--ink2); font-size: var(--small); line-height: 17px;
}
.dsh-comfyui-approval-fault {
  margin: 6px 0 0; color: var(--dsw-alias-state-error-primary); font-size: 12px; line-height: 17px;
}
.dsh-comfyui-dock-interrupt {
  display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
  border: 1px solid color-mix(in srgb, var(--warn) 35%, var(--line));
}
.dsh-comfyui-dock-interrupt-actions {
  display: flex; align-items: center; gap: 6px; margin-left: auto;
}
`;

  // client/styles/workbench.js
  var workbenchStyles = `
.dsh-comfyui-desk {
  --base: var(--dsw-alias-bg-base);
  --surface: var(--dsw-alias-bg-layer-1);
  --chrome: var(--dsw-specific-sidebar-fill, var(--dsw-alias-bg-layer-1));
  --elev: var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-layer-1));
  --card: var(--dsw-alias-card-fill, var(--dsw-alias-bg-layer-2));
  --module: var(--dsw-alias-bg-module-platform, var(--dsw-alias-bg-layer-1));
  --overlay: var(--dsw-alias-bg-overlay, var(--surface));
  --ink: var(--dsw-alias-label-primary);
  --ink2: var(--dsw-alias-label-secondary);
  --ink3: var(--dsw-alias-label-tertiary, var(--ink2));
  --line: var(--dsw-alias-border-l1);
  --edge: var(--dsw-alias-border-l2, var(--line));
  --divider: color-mix(in srgb, var(--ink) 8%, transparent);
  --accent: var(--dsw-alias-brand-primary);
  --focus: var(--dsw-alias-state-business-primary, var(--accent));
  --link: var(--dsw-alias-link, var(--focus));
  --primary: var(--dsw-alias-button-primary-fill, var(--ink));
  --on-primary: var(--dsw-alias-label-primary-inverted, var(--base));
  --primary-hover: var(--dsw-alias-button-primary-hover, var(--primary));
  --hover: var(--dsw-alias-interactive-bg-hover, color-mix(in srgb, var(--ink) 5%, transparent));
  --active: var(--dsw-alias-interactive-bg-active, color-mix(in srgb, var(--ink) 9%, transparent));
  --success: var(--dsw-alias-state-success-primary);
  --warn: var(--dsw-alias-state-warn-primary);
  --error: var(--dsw-alias-state-error-primary);
  /* border-l1 is ~4% black / ~6% white, so a control that uses it disappears.
     Mix the theme ink instead: the same formula stays visible in both themes. */
  --button-border: color-mix(in srgb, var(--ink) 12%, transparent);
  --button-border-hover: color-mix(in srgb, var(--ink) 22%, transparent);
  --button-background: var(--elev);
  --button-hover-background: color-mix(in srgb, var(--ink) 4.5%, var(--elev));
  --button-active-background: color-mix(in srgb, var(--ink) 8%, var(--elev));
  --button-foreground: var(--ink);
  --button-primary-background: var(--dsw-alias-button-primary-fill, var(--ink));
  --button-primary-foreground: var(--dsw-alias-label-primary-foreground, var(--base));
  --button-primary-hover: var(--dsw-alias-button-primary-hover, var(--button-primary-background));
  --button-primary-active: color-mix(in srgb, var(--ink) 16%, var(--button-primary-hover));
  --button-primary-border: var(--button-primary-background);
  --button-ghost-foreground: var(--ink2);
  --button-ghost-hover: var(--hover);
  --button-ghost-active: var(--active);
  --button-destructive-foreground: color-mix(in srgb, var(--error) 78%, var(--ink));
  --button-destructive-border: color-mix(in srgb, var(--button-destructive-foreground) 55%, transparent);
  --button-destructive-background: color-mix(in srgb, var(--error) 8%, var(--field-background));
  --button-destructive-hover: color-mix(in srgb, var(--error) 15%, var(--field-background));
  --button-destructive-active: color-mix(in srgb, var(--error) 21%, var(--field-background));
  --field-border: color-mix(in srgb, var(--ink) 14%, transparent);
  --field-background: var(--elev);
  --field-hover-border: color-mix(in srgb, var(--ink) 24%, transparent);
  --control-focus: color-mix(in srgb, var(--focus) 48%, transparent);
  --focus-halo: 0 0 0 3px color-mix(in srgb, var(--focus) 13%, transparent);
  --card-stroke: color-mix(in srgb, var(--ink) 9%, transparent);
  --card-shadow: 0 1px 2px rgb(0 0 0 / 3.5%), 0 1px 3px rgb(0 0 0 / 2.5%);
  --card-shadow-hover: 0 8px 24px -6px rgb(0 0 0 / 10%), 0 2px 6px -2px rgb(0 0 0 / 5%);
  --chevron: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E");
  --small: 12px; --body: 13px; --section: 15px; --title: 20px; --leading: 20px; --semibold: 600;
  --space-1: 4px; --space-2: 8px; --space-3: 12px; --space-4: 16px; --space-6: 24px;
  --radius: 7px; --r-md: 10px; --r-lg: 14px; --control: 32px; --major: 36px; --icon: 16px;
  --ease: 160ms cubic-bezier(0.2, 0, 0, 1);
}
body[data-ds-dark-theme] .dsh-comfyui-desk {
  --chevron: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E");
}
@media (prefers-reduced-motion: reduce) { .dsh-comfyui-desk { --ease: 0s linear; } }
.dsh-comfyui-desk :where(button, input, select, summary, textarea, a) {
  transition: color var(--ease), background-color var(--ease), border-color var(--ease);
}
.dsh-comfyui-page, .dsh-comfyui-dock-log, .dsh-comfyui-library-list, .dsh-comfyui-notes-body {
  scrollbar-color: var(--dsw-alias-scrollbar-bg-l1, transparent) transparent;
}
.dsh-comfyui-desk :is(button, input, select, summary, textarea, a, [tabindex]):focus-visible {
  outline: 2px solid var(--focus); outline-offset: 2px;
}
.dsh-comfyui-desk :where(button, select):disabled { opacity: .5; cursor: default; }
.dsh-comfyui-bar {
  grid-area: 1 / 1 / 2 / -1; display: grid; align-items: center; min-width: 0;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr) auto; gap: 4px 8px;
  padding-block: 6px; font: inherit; font-size: var(--body); line-height: 18px;
}
.dsh-comfyui-bar::before { content: ''; position: absolute; inset: auto 0 0; height: 1px; background: var(--divider); }
.dsh-comfyui-bar { position: relative; z-index: 7; background: var(--chrome); }
.dsh-comfyui-bar-title { min-width: 0; justify-self: start; max-width: 100%; }
.dsh-comfyui-bar-title summary, .dsh-comfyui-nav button, .dsh-comfyui-bar .dsh-comfyui-state-chip,
.dsh-comfyui-bar .dsh-comfyui-assistant-toggle {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  box-sizing: border-box; cursor: pointer; border-radius: var(--radius); font: inherit; font-weight: 500;
}
.dsh-comfyui-bar :is(summary, .dsh-comfyui-nav button, .dsh-comfyui-state-chip, .dsh-comfyui-assistant-toggle) {
  background: transparent; color: var(--ink2); height: var(--control); border: 0; padding-inline: 9px; white-space: nowrap;
}
.dsh-comfyui-bar-title summary { display: flex; list-style: none; max-width: 100%; justify-content: flex-start; }
.dsh-comfyui-bar-title summary::-webkit-details-marker { display: none; }
.dsh-comfyui-bar-title svg, .dsh-comfyui-bar-mark { flex: none; display: block; }
.dsh-comfyui-bar-mark { color: var(--accent); display: inline-flex; }
.dsh-comfyui-current { color: var(--ink); }
.dsh-comfyui-current { font-weight: var(--semibold); font-size: 14px; overflow: hidden; text-overflow: ellipsis; }
.dsh-comfyui-sync-alert { font-size: var(--small); color: var(--ink2); }
.dsh-comfyui-graph-info {
  position: absolute; top: calc(100% - 3px); inset-inline-start: 2px; display: grid; gap: 4px;
  min-width: min(200px, 78cqw); max-width: min(360px, 78cqw); padding: 12px 14px;
  border-radius: var(--r-md); border: 1px solid var(--edge); background: var(--dsw-alias-bg-layer-2, var(--surface));
  box-shadow: var(--dsw-elevation-soft), 0 12px 32px -8px rgb(0 0 0 / 14%); font-size: var(--small); color: var(--ink2); overflow-wrap: anywhere;
}
.dsh-comfyui-graph-info strong { color: var(--ink); font-size: var(--body); }
.dsh-comfyui-nav {
  box-sizing: border-box; display: flex; align-items: center; gap: 2px; min-width: 0;
  padding: 2px; border-radius: 10px;
  background: color-mix(in srgb, var(--ink) 6%, transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ink) 4%, transparent);
}
.dsh-comfyui-bar .dsh-comfyui-nav button { position: relative; height: 28px; padding-inline: 10px; border-radius: 7px; }
.dsh-comfyui-bar :is(summary, .dsh-comfyui-nav button, .dsh-comfyui-state-chip, .dsh-comfyui-assistant-toggle):hover:not(:disabled) {
  color: var(--ink); background: color-mix(in srgb, var(--ink) 4%, transparent);
}
.dsh-comfyui-bar .dsh-comfyui-nav button[aria-current] {
  color: var(--ink); background: var(--dsw-alias-button-elevated-fill, var(--elev)); font-weight: var(--semibold);
  box-shadow: 0 1px 3px rgb(0 0 0 / 10%), 0 0 0 1px color-mix(in srgb, var(--ink) 11%, transparent);
}
.dsh-comfyui-bar .dsh-comfyui-nav button[aria-current] svg { color: var(--focus); }
.dsh-comfyui-bar .dsh-comfyui-nav button[aria-current]:hover:not(:disabled) { background: var(--dsw-alias-button-elevated-fill, var(--elev)); }
.dsh-comfyui-dirty { width: 6px; height: 6px; border-radius: 50%; background: var(--warn); position: absolute; top: 3px; right: 2px; }
.dsh-comfyui-bar-controls, .dsh-comfyui-status { display: flex; min-width: 0; gap: 6px; align-items: center; justify-content: end; }
.dsh-comfyui-bar .dsh-comfyui-state-chip {
  --state-color: var(--dsw-alias-state-idle-primary); min-width: 0; font-size: var(--small);
  border-radius: 999px; background: color-mix(in srgb, var(--ink) 4%, transparent); height: 28px;
}
.dsh-comfyui-bar .dsh-comfyui-state-chip:hover:not(:disabled) { background: color-mix(in srgb, var(--ink) 8%, transparent); }
.dsh-comfyui-state-chip[data-tone=ok] { --state-color: var(--success); }
.dsh-comfyui-state-chip[data-tone=warn] { --state-color: var(--warn); }
.dsh-comfyui-state-chip[data-tone=error] { --state-color: var(--error); }
.dsh-comfyui-state { font-weight: 500; }
.dsh-comfyui-status:has(.dsh-comfyui-run) .dsh-comfyui-state-chip { flex: none; }
.dsh-comfyui-status:has(.dsh-comfyui-run) .dsh-comfyui-state-chip[data-tone=ok] .dsh-comfyui-state { position: absolute; clip-path: inset(50%); }
.dsh-comfyui-bar .dsh-comfyui-assistant-toggle { width: var(--control); padding-inline: 0; }
@container (max-width: 1140px) {
  .dsh-comfyui-bar .dsh-comfyui-nav button { padding-inline: 7px; }
  .dsh-comfyui-nav svg { display: none; }
}
@container (max-width: 900px) {
  .dsh-comfyui-bar { grid-template-columns: minmax(0, 1fr) auto auto; padding-block: 4px; }
  .dsh-comfyui-nav { grid-area: 2 / 1 / 3 / -1; display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); width: 100%; }
  .dsh-comfyui-bar .dsh-comfyui-nav button { width: 100%; min-width: 0; padding-inline: 4px; }
  .dsh-comfyui-bar-controls { max-width: 50cqw; }
  .dsh-comfyui-graph-info { top: 36px; z-index: 1; }
}
@container (max-width: 520px) {
  .dsh-comfyui-nav { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .dsh-comfyui-bar .dsh-comfyui-nav button { font-size: var(--small); padding-inline: 2px; height: 28px; }
  .dsh-comfyui-bar-mark, .dsh-comfyui-status .dsh-comfyui-preview-link { display: none; }
  .dsh-comfyui-bar .dsh-comfyui-state-chip { padding-inline: 2px; }
  .dsh-comfyui-bar .dsh-comfyui-status:has(.dsh-comfyui-run) { flex-direction: column; gap: 0; align-items: end; }
  .dsh-comfyui-bar .dsh-comfyui-status:has(.dsh-comfyui-run) .dsh-comfyui-state-chip { height: 17px; max-width: 100%; }
  .dsh-comfyui-bar .dsh-comfyui-status:has(.dsh-comfyui-run) .dsh-comfyui-state-chip[data-tone=ok] { display: none; }
  .dsh-comfyui-bar .dsh-comfyui-run { max-width: 100%; font-size: var(--small); }
}
.dsh-comfyui-page .dsh-comfyui-filter { min-width: min(160px,100%); }
.dsh-comfyui-filter > svg { position: absolute; top: 50%; translate: 0 -50%; inset-inline-start: 10px; color: var(--ink2); pointer-events: none; }
/* Outranks the shared .dsh-comfyui-library input padding so the icon and the
   clear button keep their gutters. */
.dsh-comfyui-desk .dsh-comfyui-filter input[type=search] { padding-inline: 32px; }
.dsh-comfyui-filter button { top: 50%; translate: 0 -50%; inset-inline-end: 2px; }
.dsh-comfyui-page .dsh-comfyui-sheet-hint { font-size: var(--small); line-height: 18px; }
.dsh-comfyui-settings-sheet { gap: 16px; }
.dsh-comfyui-server-card strong { font-size: var(--section); }
.dsh-comfyui-server-card summary { padding: 4px 0; }
.dsh-comfyui-server-card .dsh-comfyui-sheet-foot { padding-block: 2px 0; background: transparent; }
.dsh-comfyui-settings-sheet input[aria-invalid=true] { border-color: var(--error); }
.dsh-comfyui-settings-sheet .dsh-comfyui-field { gap: 6px; }
.dsh-comfyui-settings-sheet .dsh-comfyui-sheet-message { overflow-wrap: anywhere; }
.dsh-comfyui-settings-sheet .dsh-comfyui-diagnostic { font-size: var(--small); color: var(--ink2); user-select: text; }
.dsh-comfyui-settings-sheet .dsh-comfyui-diagnostic summary { color: var(--ink); }
.dsh-comfyui-settings-sheet .dsh-comfyui-unsaved { color: var(--ink2); font-size: var(--small); border-inline-start: 2px solid var(--warn); padding-inline-start: 8px; }
.dsh-comfyui-desk .dsh-comfyui-button {
  --btn-bg: var(--button-background);
  --btn-fg: var(--button-foreground);
  --btn-bd: var(--button-border);
  --btn-bg-hover: var(--button-hover-background);
  --btn-bg-active: var(--button-active-background);
  --btn-bd-hover: var(--button-border-hover);
  box-sizing: border-box;
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  flex: 0 0 auto; max-width: 100%;
  min-height: var(--control); height: auto; padding: 0 12px;
  border: 1px solid var(--btn-bd); border-radius: var(--radius);
  background: var(--btn-bg); color: var(--btn-fg);
  font: inherit; font-size: var(--body); font-weight: 500; line-height: 20px; letter-spacing: .005em;
  white-space: nowrap; cursor: pointer;
  box-shadow: var(--card-shadow);
}
.dsh-comfyui-desk .dsh-comfyui-button:is([data-primary="true"], [data-variant="primary"], [data-action="start"]):hover:not(:disabled) {
  box-shadow: 0 2px 6px rgb(0 0 0 / 14%);
}
.dsh-comfyui-desk .dsh-comfyui-button svg { width: var(--icon); height: var(--icon); flex: none; display: block; }
.dsh-comfyui-desk .dsh-comfyui-button:is([data-primary="true"], [data-variant="primary"], [data-action="start"]) {
  --btn-bg: var(--button-primary-background);
  --btn-fg: var(--button-primary-foreground);
  --btn-bd: var(--button-primary-border);
  --btn-bg-hover: var(--button-primary-hover);
  --btn-bg-active: var(--button-primary-active);
  --btn-bd-hover: var(--button-primary-hover);
}
.dsh-comfyui-desk .dsh-comfyui-button:is([data-action="stop"], [data-action="cancel"]) {
  --btn-bg: var(--button-destructive-background);
  --btn-fg: var(--button-destructive-foreground);
  --btn-bd: var(--button-destructive-border);
  --btn-bg-hover: var(--button-destructive-hover);
  --btn-bg-active: var(--button-destructive-active);
  --btn-bd-hover: var(--button-destructive-border);
}
.dsh-comfyui-desk :is(.dsh-comfyui-assistant-toggle, .dsh-comfyui-dock-new, .dsh-comfyui-dock-close, .dsh-comfyui-notes-close, .dsh-comfyui-button[data-media-close]) {
  --btn-bg: transparent;
  --btn-fg: var(--button-ghost-foreground);
  --btn-bd: transparent;
  --btn-bg-hover: var(--button-ghost-hover);
  --btn-bg-active: var(--button-ghost-active);
  --btn-bd-hover: transparent;
  box-shadow: none;
}
.dsh-comfyui-desk .dsh-comfyui-button:hover:not(:disabled) {
  background: var(--btn-bg-hover); border-color: var(--btn-bd-hover);
}
.dsh-comfyui-desk .dsh-comfyui-button:active:not(:disabled) { background: var(--btn-bg-active); }
.dsh-comfyui-desk .dsh-comfyui-button:focus-visible {
  outline: 2px solid var(--focus); outline-offset: 2px;
}
.dsh-comfyui-desk .dsh-comfyui-button:disabled { opacity: .48; cursor: default; }
.dsh-comfyui-desk .dsh-comfyui-button[aria-busy="true"] { cursor: progress; }
.dsh-comfyui-desk .dsh-comfyui-button[aria-busy="true"]::before {
  content: ""; width: 12px; height: 12px; flex: none; border-radius: 50%;
  border: 2px solid color-mix(in srgb, currentColor 30%, transparent);
  border-top-color: currentColor;
  animation: dsh-comfyui-spin .7s linear infinite;
}
@media (prefers-reduced-motion: reduce) {
  .dsh-comfyui-desk .dsh-comfyui-button[aria-busy="true"]::before { animation: none; opacity: .7; }
}
.dsh-comfyui-desk .dsh-comfyui-assistant-toggle,
.dsh-comfyui-desk .dsh-comfyui-dock-close,
.dsh-comfyui-desk .dsh-comfyui-notes-close,
.dsh-comfyui-desk .dsh-comfyui-button[data-media-close] { width: var(--control); padding: 0; }
.dsh-comfyui-desk .dsh-comfyui-bar .dsh-comfyui-assistant-toggle[aria-expanded=true] {
  --btn-bg: var(--elev); --btn-fg: var(--focus); --btn-bg-hover: var(--elev);
  background: var(--elev); color: var(--focus);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--ink) 11%, transparent), var(--card-shadow);
}
.dsh-comfyui-desk :is(
  .dsh-comfyui-page input:not([type="checkbox"]):not([type="file"]):not([type="radio"]),
  .dsh-comfyui-page select,
  textarea.dsh-comfyui-question-custom
) {
  box-sizing: border-box; min-width: 0; min-height: var(--control);
  border: 1px solid var(--field-border); border-radius: var(--radius);
  background: var(--field-background); color: var(--ink);
}
.dsh-comfyui-desk :is(
  .dsh-comfyui-page input:not([type="checkbox"]):not([type="file"]):not([type="radio"]),
  .dsh-comfyui-page select
):hover:enabled { border-color: var(--field-hover-border); }
.dsh-comfyui-desk .dsh-comfyui-page select {
  appearance: none; padding-right: 28px !important;
  background-image: var(--chevron) !important;
  background-position: calc(100% - 10px) center !important;
  background-size: 12px 12px !important;
  background-repeat: no-repeat !important;
}
.dsh-comfyui-desk .dsh-comfyui-page select:dir(rtl) {
  padding-right: 10px !important; padding-left: 28px !important;
  background-position: 10px center !important;
}
.dsh-comfyui-desk :is(
  .dsh-comfyui-page input:not([type="checkbox"]):not([type="file"]):not([type="radio"]),
  .dsh-comfyui-page select,
  textarea.dsh-comfyui-question-custom
):focus-visible {
  outline: none; border-color: var(--focus);
  box-shadow: var(--focus-halo);
}
.dsh-comfyui-desk .dsh-comfyui-page :is(input, select)[aria-invalid="true"],
.dsh-comfyui-desk .dsh-comfyui-page :is(input, select)[aria-invalid="true"]:hover { border-color: var(--error); }
.dsh-comfyui-desk .dsh-comfyui-page :is(input, select)[aria-invalid="true"]:focus-visible { box-shadow: 0 0 0 3px color-mix(in srgb, var(--error) 15%, transparent); }
.dsh-comfyui-desk .dsh-comfyui-dock-form {
  border-color: var(--field-border); background: var(--field-background);
  box-shadow: 0 2px 10px -4px rgb(0 0 0 / 8%), 0 1px 2px rgb(0 0 0 / 4%);
}
.dsh-comfyui-desk .dsh-comfyui-dock-form:focus-within { border-color: var(--focus); box-shadow: var(--focus-halo); }
.dsh-comfyui-desk .dsh-comfyui-send:not(:disabled) {
  background: var(--button-primary-background); color: var(--button-primary-foreground);
}
.dsh-comfyui-desk .dsh-comfyui-send:not(:disabled):hover { background: var(--button-primary-hover); }
.dsh-comfyui-desk .dsh-comfyui-send:not(:disabled):active { background: var(--button-primary-active); }
.dsh-comfyui-desk :is(.dsh-comfyui-question-skip, .dsh-comfyui-question-submit) {
  box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  min-height: 28px; padding: 0 12px; border-radius: var(--radius);
  font: inherit; font-size: var(--small); font-weight: 500; line-height: 18px;
}
.dsh-comfyui-desk .dsh-comfyui-question-submit[aria-busy="true"]::before {
  content: ""; width: 12px; height: 12px; flex: none; border-radius: 50%;
  border: 2px solid color-mix(in srgb, currentColor 30%, transparent); border-top-color: currentColor;
  animation: dsh-comfyui-spin .7s linear infinite;
}
.dsh-comfyui-desk .dsh-comfyui-question-skip {
  border: 1px solid var(--button-border); background: var(--button-background); color: var(--button-foreground);
}
.dsh-comfyui-desk .dsh-comfyui-question-skip:hover:not(:disabled) {
  background: var(--button-hover-background); border-color: var(--button-border-hover);
}
.dsh-comfyui-desk .dsh-comfyui-question-submit {
  border: 1px solid var(--button-primary-border);
  background: var(--button-primary-background); color: var(--button-primary-foreground);
}
.dsh-comfyui-desk .dsh-comfyui-question-submit:hover:not(:disabled) { background: var(--button-primary-hover); }
.dsh-comfyui-desk .dsh-comfyui-question-submit:active:not(:disabled) { background: var(--button-primary-active); }
.dsh-comfyui-desk .dsh-comfyui-question-option {
  border: 1px solid var(--field-border); background: var(--field-background);
}
.dsh-comfyui-desk .dsh-comfyui-question-option:hover:not(:disabled, [aria-checked="true"]) { border-color: var(--field-hover-border); }
.dsh-comfyui-desk .dsh-comfyui-question-option[aria-checked="true"] {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 12%, transparent);
}
`;

  // client/styles/media.js
  var mediaStyles = `
.dsh-comfyui-media-tools select { min-width: 0; max-width: 100%; flex: 0 1 170px; }
.dsh-comfyui-media-upload { display: flex; align-items: center; gap: 10px; color: var(--ink2); font-size: var(--small); }
.dsh-comfyui-media-upload progress { width: 90px; height: 5px; accent-color: var(--accent); }
.dsh-comfyui-media-upload span { overflow-wrap: anywhere; }
.dsh-comfyui-library-list.dsh-comfyui-gallery[data-kind="inputs"],
.dsh-comfyui-run-images.dsh-comfyui-gallery {
  display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 188px), 1fr));
  gap: 14px; padding: 2px; align-content: start; align-items: start;
}
.dsh-comfyui-gallery[data-kind="inputs"] article.dsh-comfyui-media-card,
.dsh-comfyui-gallery li.dsh-comfyui-media-card {
  min-width: 0; display: grid; gap: 8px; padding: 8px; border-radius: var(--r-lg); box-sizing: border-box;
  border: 1px solid var(--card-stroke); background: var(--elev); box-shadow: var(--card-shadow);
  transition: box-shadow var(--ease), border-color var(--ease), transform var(--ease);
}
.dsh-comfyui-gallery[data-kind="inputs"] article.dsh-comfyui-media-card:only-child { grid-column: auto; max-width: none; }
.dsh-comfyui-page .dsh-comfyui-gallery .dsh-comfyui-media-card:hover { border-color: color-mix(in srgb, var(--ink) 18%, transparent); box-shadow: var(--card-shadow-hover); transform: translateY(-1px); }
.dsh-comfyui-page .dsh-comfyui-gallery .dsh-comfyui-media-card:is(:focus-within, [data-recent]) {
  border-color: var(--focus); box-shadow: var(--card-shadow-hover), 0 0 0 1px var(--focus);
}
.dsh-comfyui-media-card > .dsh-comfyui-button { width: calc(100% - 4px); margin: 0 2px; justify-content: center; }
.dsh-comfyui-media-tile { position: relative; min-width: 0; }
.dsh-comfyui-media-tile[data-size]:is(:hover, :focus-within)::after {
  content: attr(data-size); position: absolute; inset: 7px auto auto 7px; pointer-events: none;
  padding: 2px 6px; border-radius: 4px; font-size: var(--small); font-variant-numeric: tabular-nums;
  background: var(--surface); color: var(--ink);
}
.dsh-comfyui-media-tile .dsh-comfyui-media-link {
  display: grid; grid-template-columns: minmax(0, 1fr); gap: 7px; width: 100%; min-width: 0; padding: 0;
  color: var(--ink); font: inherit; font-size: var(--small); text-align: start; text-decoration: none;
  background: transparent; border: none; border-radius: var(--radius); cursor: pointer;
}
.dsh-comfyui-media-tile button.dsh-comfyui-media-link { cursor: zoom-in; }
.dsh-comfyui-gallery .dsh-comfyui-media-tile .dsh-comfyui-media-link :is(img, .dsh-comfyui-media-fallback) {
  display: grid; place-content: center; justify-items: center; gap: 8px; width: 100%; height: auto; aspect-ratio: 4 / 3;
  border-radius: max(3px, calc(var(--radius) - 3px)); object-fit: contain; background: var(--hover); color: var(--ink2);
}
.dsh-comfyui-gallery .dsh-comfyui-media-tile .dsh-comfyui-media-link img[hidden],
.dsh-comfyui-gallery .dsh-comfyui-media-tile .dsh-comfyui-media-link img:not([hidden]) + .dsh-comfyui-media-fallback { display: none; }
.dsh-comfyui-media-thumb {
  position: relative; display: grid; place-content: center; justify-items: center; width: 100%;
  aspect-ratio: 4 / 3; overflow: hidden; color: var(--ink2);
  border-radius: max(3px, calc(var(--radius) - 3px)); background: var(--hover);
}
.dsh-comfyui-media-thumb > video {
  position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain;
  background: var(--hover); pointer-events: none;
}
.dsh-comfyui-media-thumb > video[hidden] { display: none; }
.dsh-comfyui-media-thumb-icon { display: grid; place-items: center; color: var(--ink2); }
.dsh-comfyui-media-badge {
  position: absolute; inset: 6px auto auto 6px; display: inline-flex; align-items: center; gap: 4px;
  padding: 2px 6px; border-radius: 4px; font-size: var(--small); line-height: 16px;
  background: var(--surface); color: var(--ink); pointer-events: none;
}
.dsh-comfyui-media-badge svg { width: 12px; height: 12px; }
.dsh-comfyui-media-link strong, .dsh-comfyui-media-dialog header strong, .dsh-comfyui-model-row :is(strong, span) {
  min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-weight: 500;
}
.dsh-comfyui-media-link .dsh-comfyui-run-file > span:last-child { flex: none; color: var(--accent); }
.dsh-comfyui-media-link:hover .dsh-comfyui-run-file > span:last-child { text-decoration: underline; }
.dsh-comfyui-media-tile .dsh-comfyui-media-zoom {
  position: absolute; inset: 0 0 auto; width: 100%; height: auto; aspect-ratio: 4 / 3; display: grid;
  place-items: start end; padding: 7px; color: var(--ink); border: 0; background: transparent; cursor: zoom-in;
}
.dsh-comfyui-media-zoom svg { background: var(--surface); border-radius: 50%; padding: 6px; box-sizing: content-box; opacity: 0; }
.dsh-comfyui-media-zoom:is(:hover, :focus-visible) svg { opacity: 1; }
.dsh-comfyui-media-tile :focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.dsh-comfyui-run-images.dsh-comfyui-gallery:has(> li:only-child) { grid-template-columns: minmax(0, min(100%, 64vh)); }
.dsh-comfyui-media-details { color: var(--ink2); font-size: var(--small); }
.dsh-comfyui-media-details summary { cursor: pointer; }
.dsh-comfyui-media-dialog {
  box-sizing: border-box; margin: auto; padding: 0; width: min(96vw, 1600px); height: 92dvh; max-width: 96vw; max-height: 96dvh;
  border: 1px solid var(--line); border-radius: var(--radius); background: var(--surface); color: var(--ink);
  font-size: var(--small); overflow: hidden; overscroll-behavior: contain;
}
.dsh-comfyui-media-dialog[open] { display: grid; grid-template-rows: auto minmax(0, 1fr) auto; grid-template-columns: minmax(0, 1fr); }
.dsh-comfyui-media-dialog::backdrop { background: rgb(0 0 0 / 72%); }
.dsh-comfyui-media-dialog > :is(header, footer) { display: flex; gap: 8px 16px; align-items: center; padding: 10px 14px; color: var(--ink2); }
.dsh-comfyui-media-dialog header strong { margin-inline-end: auto; font-size: var(--body); color: var(--ink); }
.dsh-comfyui-media-dialog header span { flex: none; font-variant-numeric: tabular-nums; }
.dsh-comfyui-media-dialog header .dsh-comfyui-media-kind {
  padding: 2px 7px; border-radius: 999px; background: var(--hover); color: var(--ink2); font-size: var(--small);
}
.dsh-comfyui-media-dialog > footer { flex-wrap: wrap; overflow: auto; max-height: 16dvh; overflow-wrap: anywhere; user-select: text; }
.dsh-comfyui-media-dialog > footer > * { min-width: 0; }
.dsh-comfyui-media-stage { display: flex; min-width: 0; min-height: 0; overflow: auto; overscroll-behavior: contain; background: var(--base); }
.dsh-comfyui-media-stage > img { flex: none; width: 100%; height: 100%; max-width: none; max-height: none; object-fit: contain; margin: auto; }
.dsh-comfyui-media-stage[data-actual="true"] > img { width: auto; height: auto; }
.dsh-comfyui-media-video { align-items: center; justify-content: center; }
.dsh-comfyui-media-stage > video { max-width: 100%; max-height: 100%; margin: auto; background: var(--base); }
.dsh-comfyui-media-audio { align-items: center; justify-content: center; padding: 20px; }
.dsh-comfyui-audio-stage {
  display: grid; justify-items: center; gap: 10px; width: min(100%, 560px); min-width: 0; text-align: center;
  padding: 22px 18px; border: 1px solid var(--card-stroke); border-radius: var(--r-lg);
  background: var(--elev); box-shadow: var(--card-shadow); color: var(--ink);
}
.dsh-comfyui-audio-icon {
  display: grid; place-items: center; width: 52px; height: 52px; border-radius: 50%;
  color: var(--focus); background: color-mix(in srgb, var(--focus) 10%, transparent);
}
.dsh-comfyui-audio-stage strong { max-width: 100%; overflow-wrap: anywhere; font-weight: 500; }
.dsh-comfyui-audio-stage audio { width: 100%; max-width: 100%; }
.dsh-comfyui-media-failure {
  display: grid; justify-items: center; gap: 10px; place-self: center;
  padding: 20px; text-align: center; color: var(--error);
}
.dsh-comfyui-media-failure p { margin: 0; }
.dsh-comfyui-media-failure a { text-decoration: none; }
.dsh-comfyui-media-dialog > p { place-self: center; color: var(--error); }
.dsh-comfyui-models[data-kind="models"] article.dsh-comfyui-model-row {
  display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 12px;
  padding: 9px 10px; border-bottom: 1px solid var(--divider); color: var(--ink2); font-size: var(--small);
}
.dsh-comfyui-models .dsh-comfyui-model-row:is(:hover, :focus-within) { background: var(--hover); }
.dsh-comfyui-models[data-kind="models"] article.dsh-comfyui-model-row > svg {
  width: 15px; height: 15px; padding: 7px; border-radius: 8px;
  background: var(--module); color: var(--ink2); box-sizing: content-box;
}
.dsh-comfyui-models .dsh-comfyui-model-row:hover > svg { color: var(--focus); background: color-mix(in srgb, var(--focus) 8%, var(--elev)); }
.dsh-comfyui-models[data-kind="models"] article.dsh-comfyui-model-row > div { display: grid; min-width: 0; gap: 2px; user-select: text; }
.dsh-comfyui-model-row strong {
  font-family: inherit;
  font-size: 13px; letter-spacing: 0; color: var(--ink); font-weight: 500;
}
.dsh-comfyui-model-row span { color: var(--ink3); font-size: var(--small); }
.dsh-comfyui-model-count { margin: -8px 2px -8px; font-size: var(--small); color: var(--ink2); font-variant-numeric: tabular-nums; }
.dsh-comfyui-desk .dsh-comfyui-button.dsh-comfyui-icon-button {
  --btn-bg: transparent; --btn-bd: transparent; --btn-fg: var(--ink2);
  --btn-bg-hover: var(--hover); --btn-bg-active: var(--active); --btn-bd-hover: transparent;
  width: 30px; min-height: 30px; height: 30px; padding: 0; color: var(--ink2); box-shadow: none;
}
.dsh-comfyui-desk .dsh-comfyui-button.dsh-comfyui-icon-button:hover:not(:disabled) { color: var(--ink); }
/* The card trash is the one red control in the action row: red ink on a
   transparent frame, a red wash on hover, and pinned to the trailing edge. */
.dsh-comfyui-desk .dsh-comfyui-button.dsh-comfyui-icon-button.dsh-comfyui-media-delete {
  --btn-bg: transparent; --btn-fg: var(--error);
  --btn-bd: transparent; --btn-bd-hover: transparent;
  --btn-bg-hover: color-mix(in srgb, var(--error) 10%, transparent);
  --btn-bg-active: color-mix(in srgb, var(--error) 16%, transparent);
  flex: 0 0 32px; width: 32px; min-height: var(--control); height: auto;
  margin-inline-start: auto; color: var(--error); box-shadow: none;
}
.dsh-comfyui-desk .dsh-comfyui-button.dsh-comfyui-icon-button.dsh-comfyui-media-delete:hover:not(:disabled) {
  color: var(--error);
}
.dsh-comfyui-models .dsh-comfyui-model-copy { opacity: 0; transition: opacity var(--ease); }
.dsh-comfyui-model-row:is(:hover, :focus-within) .dsh-comfyui-model-copy,
.dsh-comfyui-model-copy:focus-visible { opacity: 1; }
@media (hover: none) {
  .dsh-comfyui-models .dsh-comfyui-model-copy { opacity: 1; }
}
@container (max-width: 450px) {
  .dsh-comfyui-library-list.dsh-comfyui-gallery[data-kind="inputs"], .dsh-comfyui-run-images.dsh-comfyui-gallery {
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 142px), 1fr)); gap: 6px;
  }
  .dsh-comfyui-models[data-kind="models"] article.dsh-comfyui-model-row { grid-template-columns: minmax(0, 1fr) auto; gap: 4px; padding-inline: 2px; }
  .dsh-comfyui-model-row > svg { display: none; }
}
`;

  // client/styles/workflows.js
  var workflowStyles = `
  .dsh-comfyui-flow-tools, .dsh-comfyui-flow-actions {
    display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; flex: none;
  }
  .dsh-comfyui-flow-tools > .dsh-comfyui-library-row:first-child > :first-child { flex: 1 1 220px; min-width: 0; }
  .dsh-comfyui-flow-sort { gap: 8px; }
  .dsh-comfyui-flow-sort > [role=status] { flex: 1 1 120px; min-width: 0; font-variant-numeric: tabular-nums; }
  .dsh-comfyui-flow-sort select { min-width: 0; max-width: min(100%, 22em); text-overflow: ellipsis; }
  .dsh-comfyui-flow-note { flex-basis: 100%; }
  .dsh-comfyui-flow-list .dsh-comfyui-library-item {
    position: relative; border-radius: var(--r-lg); background: var(--elev);
  }
  .dsh-comfyui-flow-list .dsh-comfyui-library-item:is(:hover, :focus-within) {
    border-color: color-mix(in srgb, var(--ink) 18%, transparent); background: var(--elev);
  }
  /* One keyboard target per preview. Keep the source link above its hit area. */
  .dsh-comfyui-flow-list article .dsh-comfyui-button { position: static; }
  .dsh-comfyui-flow-list article .dsh-comfyui-button::after {
    content: ''; position: absolute; inset: 0; border-radius: inherit; cursor: pointer;
  }
  .dsh-comfyui-flow-list article .dsh-comfyui-button:disabled::after { cursor: progress; }
  .dsh-comfyui-flow-list article a { position: relative; z-index: 1; min-height: 30px; }
  .dsh-comfyui-flow-list[data-kind=local] { gap: 10px; }
  .dsh-comfyui-flow-list[data-kind=local] article { padding: 13px 14px; }
  .dsh-comfyui-flow-list[data-kind=local] .dsh-comfyui-art,
  .dsh-comfyui-flow-list[data-kind=search] .dsh-comfyui-art {
    color: var(--focus); background: color-mix(in srgb, var(--focus) 8%, var(--elev)); border-radius: 10px;
  }
  .dsh-comfyui-flow-list[data-kind=local] strong, .dsh-comfyui-flow-list[data-kind=local] .dsh-comfyui-sheet-hint,
  .dsh-comfyui-flow-meta { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .dsh-comfyui-library-list.dsh-comfyui-flow-list[data-kind=search] { align-items: start; grid-auto-rows: max-content; }
  .dsh-comfyui-library-list.dsh-comfyui-flow-list[data-kind=search] article {
    display: flex; flex-direction: column; align-items: stretch; height: auto; gap: 0; padding: 0;
    overflow: hidden; background: var(--elev); border-radius: var(--r-lg);
  }
  .dsh-comfyui-library-list.dsh-comfyui-flow-list[data-kind=search] .dsh-comfyui-art {
    flex: none; width: 100%; height: auto; aspect-ratio: 4 / 3; border-radius: 0;
    background: var(--module); color: var(--ink3);
    background-image: radial-gradient(color-mix(in srgb, currentColor 14%, transparent) 1px, transparent 1px);
    background-size: 14px 14px;
  }
  .dsh-comfyui-flow-list[data-kind=search] article > div {
    flex: none; width: 100%; min-height: min-content; box-sizing: border-box; padding: 13px 14px 14px; gap: 6px;
  }
  .dsh-comfyui-flow-list[data-kind=search] article .dsh-comfyui-library-row { margin-top: auto; }
  .dsh-comfyui-author-notes { position: relative; z-index: 1; color: var(--ink2); font-size: var(--small); line-height: 18px; }
  .dsh-comfyui-author-notes summary { cursor: pointer; }
  .dsh-comfyui-author-notes summary:hover { color: var(--ink); }
  .dsh-comfyui-author-notes p { max-height: 32vh; overflow: auto; white-space: pre-line; user-select: text; }
  .dsh-comfyui-flow-notes {
    position: relative; z-index: 1; display: flex; align-items: flex-start; gap: 6px;
    width: 100%; min-width: 0; padding: 4px 0; border: 0; border-radius: 4px;
    background: transparent; color: var(--ink2); font: inherit; font-size: var(--small);
    line-height: 18px; text-align: left; cursor: pointer;
  }
  .dsh-comfyui-flow-notes:hover { color: var(--ink); }
  .dsh-comfyui-flow-notes > span {
    display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
  }
  .dsh-comfyui-flow-notes svg { flex: none; margin-top: 2px; }
  .dsh-comfyui-flow-list[data-kind=search] article .dsh-comfyui-library-row { padding-top: 6px; gap: 6px; }
  .dsh-comfyui-notes-dialog {
    box-sizing: border-box; width: min(92vw, 560px); max-height: 84dvh; margin: auto; padding: 0;
    border: 1px solid var(--edge); border-radius: var(--r-lg); background: var(--surface); color: var(--ink);
    font: inherit; font-size: var(--body); line-height: var(--leading); overflow: hidden;
  }
  .dsh-comfyui-notes-dialog[open] { display: grid; grid-template-rows: auto minmax(0, 1fr); }
  .dsh-comfyui-notes-dialog::backdrop { background: rgb(0 0 0 / 52%); }
  .dsh-comfyui-notes-dialog > header {
    display: flex; align-items: center; gap: 12px; min-width: 0;
    padding: 12px 14px; border-bottom: 1px solid var(--line);
  }
  .dsh-comfyui-notes-heading { display: flex; flex: 1 1 auto; flex-direction: column; gap: 2px; min-width: 0; }
  .dsh-comfyui-notes-heading span { color: var(--ink2); font-size: var(--small); }
  .dsh-comfyui-notes-heading strong { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dsh-comfyui-notes-body {
    box-sizing: border-box; min-height: 0; overflow: auto; overscroll-behavior: contain;
    padding: 16px; white-space: pre-line; overflow-wrap: anywhere; user-select: text; line-height: 21px;
  }
  .dsh-comfyui-notes-body:focus-visible { outline: 2px solid var(--control-focus); outline-offset: -2px; }
  .dsh-comfyui-flow-list[data-kind=search] > button { justify-self: center; min-width: 140px; }
  .dsh-comfyui-flow-empty {
    grid-column: 1 / -1; display: grid; justify-items: center; text-align: center;
    gap: 10px; color: var(--ink2); padding: 36px 20px;
  }
  .dsh-comfyui-flow-empty svg { color: var(--ink3); }
  .dsh-comfyui-flow-source { color: var(--ink2); display: inline-flex; gap: 5px; align-items: center; }
  .dsh-comfyui-flow-review-card summary, .dsh-comfyui-flow-actions-card summary { cursor: pointer; font-weight: 500; }
  .dsh-comfyui-flow-review-card .dsh-comfyui-library-result { padding: 16px 18px; border-radius: var(--r-md); }
  .dsh-comfyui-flow-review-card .dsh-comfyui-library-result > div { margin-block-start: 8px; }
  .dsh-comfyui-flow-review-card .dsh-comfyui-card-fold, .dsh-comfyui-flow-actions-card > details {
    border-top: 1px solid var(--divider); padding-top: 14px;
  }
  .dsh-comfyui-flow-types { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
  .dsh-comfyui-flow-types span { padding: 3px 8px; color: var(--ink2); background: var(--hover); border-radius: 5px; font-size: var(--small); }
  .dsh-comfyui-flow-actions-card { gap: 12px; }
  .dsh-comfyui-flow-actions-card form.dsh-comfyui-library-row { border: 0; padding: 0; }
  .dsh-comfyui-flow-actions-card summary { color: var(--ink); }
  .dsh-comfyui-flow-actions-card details form { margin-block: 12px 6px; }
  .dsh-comfyui-flow-actions-card > div { justify-content: flex-end; margin-top: 0; gap: 10px; }
  .dsh-comfyui-flow-actions-card > div > span { flex: 1 1 200px; }
  .dsh-comfyui-flow-actions-card > div:last-child { justify-content: flex-start; }
  .dsh-comfyui-flow-actions-card > div:last-child .dsh-comfyui-button { margin-inline-start: auto; }
  @container (max-width: 620px) {
    .dsh-comfyui-flow-tools > .dsh-comfyui-library-row:first-child > :first-child { flex-basis: 100%; }
    .dsh-comfyui-flow-sort > [role=status], .dsh-comfyui-flow-actions-card > div > span { flex-basis: 100%; }
    .dsh-comfyui-flow-sort select { flex: 1 1 0; }
    .dsh-comfyui-flow-tools .dsh-comfyui-library-row:first-child > button { flex: 1 1 auto; justify-content: center; }
  }
  @container (max-width: 480px) {
    .dsh-comfyui-flow-actions-card form.dsh-comfyui-library-row > input { flex-basis: 100%; }
    .dsh-comfyui-flow-actions-card > div:last-child .dsh-comfyui-button { flex: 1 1 auto; }
    .dsh-comfyui-flow-list[data-kind=search] article > div { padding: 9px; }
    .dsh-comfyui-flow-list[data-kind=local] article { gap: 8px; padding: 9px; }
    .dsh-comfyui-flow-list[data-kind=local] .dsh-comfyui-art { width: 30px; height: 30px; }
  }
`;

  // client/styles/assistant.js
  var assistantStyles = `
.dsh-comfyui-dock-head { margin: 0 14px; padding: 12px 0 11px; border-bottom-color: var(--divider); }
.dsh-comfyui-dock-head strong { font-size: 14px; font-weight: 600; letter-spacing: -.01em; }
.dsh-comfyui-dock-badge { flex: 0 0 auto; max-width: 52%; }
.dsh-comfyui-dock-head .dsh-comfyui-dock-new { color: var(--ink2); }
.dsh-comfyui-dock-log { overscroll-behavior: contain; padding: 14px 12px; }
.dsh-comfyui-dock-content { display: flex; flex: none; min-width: 0; flex-direction: column; gap: 14px; }
.dsh-comfyui-dock-empty {
  display: grid; gap: 8px; margin: 12px 2px; color: var(--ink2);
  font-size: var(--dsh-content-font-size-secondary, 13px); line-height: calc(20px + var(--dsh-content-font-delta-secondary, 0px));
}
.dsh-comfyui-dock-empty p { margin: 0 0 4px; }
.dsh-comfyui-suggestion {
  display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 10px;
  padding: 10px 12px; min-width: 0; border: 1px solid var(--card-stroke); border-radius: var(--r-md);
  background: var(--elev); font: inherit; color: var(--ink); text-align: start; cursor: pointer; overflow-wrap: anywhere;
}
.dsh-comfyui-suggestion svg { color: var(--ink2); }
.dsh-comfyui-suggestion:is(:hover, :focus-visible) { background: var(--hover); }
.dsh-comfyui-suggestion:is(:hover, :focus-visible) svg { color: var(--focus); }
.dsh-comfyui-dock-row[data-role=user] .dsh-comfyui-dock-msg {
  box-sizing: border-box; max-width: 90%; background: var(--dsw-specific-bubble, var(--active));
  border-radius: 14px 14px 4px 14px; padding: 8px 12px;
}
.dsh-comfyui-dock-row[data-role=assistant] .dsh-comfyui-dock-msg { width: 100%; color: var(--ink); }
.dsh-comfyui-dock-row[data-status=streaming] .dsh-comfyui-md > p:last-child::after {
  display: inline-block; content: ''; width: 2px; height: 1em; vertical-align: -.1em; margin-left: 3px; background: var(--primary);
}
.dsh-comfyui-dock-meta { margin-top: 5px; gap: 7px; font-size: var(--dsh-content-font-size-secondary, 13px); line-height: calc(18px + var(--dsh-content-font-delta-secondary, 0px)); }
.dsh-comfyui-dock-row:is([data-role=tool], [data-role=reasoning], [data-role=context]) + .dsh-comfyui-dock-row:is([data-role=tool], [data-role=reasoning], [data-role=context]) { margin-top: -14px; }
.dsh-comfyui-dock-tool { display: flex; flex-direction: column; align-self: stretch; min-width: 0; }
.dsh-comfyui-dock-tool-row {
  display: flex; align-items: center; width: 100%; min-width: 0;
  height: calc(24px + var(--dsh-content-font-delta, 0px)); margin: 0; padding: 0; border: 0; background: none;
  font: inherit; text-align: left; color: var(--ink3);
  transition: color 100ms ease; cursor: pointer;
}
.dsh-comfyui-dock-tool-row:hover { color: var(--ink2); }
.dsh-comfyui-desk .dsh-comfyui-dock-tool-row:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; border-radius: var(--radius); }
.dsh-comfyui-dock-tool-leading {
  flex: none; width: calc(16px + var(--dsh-content-font-delta, 0px)); height: calc(16px + var(--dsh-content-font-delta, 0px));
  margin-right: 6px;
  display: inline-flex; align-items: center; justify-content: center;
  color: inherit;
}
.dsh-comfyui-dock-tool-leading svg { width: calc(14px + var(--dsh-content-font-delta, 0px)); height: calc(14px + var(--dsh-content-font-delta, 0px)); }
.dsh-comfyui-dock-tool-title { flex: none; color: inherit; font-size: var(--dsh-content-font-size-secondary, 13px); font-weight: 400; line-height: calc(24px + var(--dsh-content-font-delta, 0px)); }
.dsh-comfyui-dock-tool-sep { flex: none; width: 2px; height: 2px; border-radius: 1px; margin: 0 8px; background: var(--dsw-alias-label-caption, var(--ink3)); }
.dsh-comfyui-dock-tool-summary {
  flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  color: inherit; font-size: var(--dsh-content-font-size-secondary, 13px); line-height: calc(24px + var(--dsh-content-font-delta, 0px));
}
.dsh-comfyui-dock-tool[data-status=error] .dsh-comfyui-dock-tool-summary { color: var(--error); }
.dsh-comfyui-dock-tool-meta { flex: none; margin-left: 8px; white-space: nowrap; font-size: var(--dsh-content-font-size-secondary, 13px); line-height: calc(24px + var(--dsh-content-font-delta, 0px)); font-variant-numeric: tabular-nums; }
.dsh-comfyui-dock-tool[data-status=running] .dsh-comfyui-dock-tool-meta { color: var(--accent); }
.dsh-comfyui-dock-io, .dsh-comfyui-dock-diff {
  margin: 4px 0 4px 4px; overflow-wrap: anywhere;
  border: 0.5px solid var(--dsw-alias-border-l1, var(--line)); border-radius: var(--r-lg);
  background: var(--dsw-alias-markdown-code-block, color-mix(in srgb, var(--ink) 4%, var(--elev)));
  color: var(--ink2); font-family: var(--ds-font-family-code, var(--dsw-font-family-mono, ui-monospace, monospace));
  font-size: var(--dsh-code-font-size, 11px); line-height: calc(19px + var(--dsh-code-font-delta, 0px));
}
.dsh-comfyui-dock-io { display: flex; flex-direction: column; min-width: 0; }
.dsh-comfyui-dock-io-section {
  display: grid; grid-template-columns: max-content 1fr; column-gap: 14px; align-items: baseline;
  padding: 12px 16px; max-height: 150px; overflow-y: auto;
}
.dsh-comfyui-dock-io-label { position: sticky; top: 0; align-self: start; color: var(--dsw-alias-label-caption, var(--ink3)); }
.dsh-comfyui-dock-io-text { min-width: 0; margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--ink2); font: inherit; }
.dsh-comfyui-dock-io-text[data-error] { color: var(--error); }
.dsh-comfyui-dock-think-body {
  min-width: 0; padding: 4px 0 4px calc(22px + var(--dsh-content-font-delta, 0px));
  color: var(--dsw-alias-label-tertiary, var(--ink3));
}
.dsh-comfyui-dock .dsh-comfyui-dock-think-body .dsh-comfyui-md {
  font-size: var(--dsh-content-font-size-secondary, 13px);
  line-height: calc(20px + var(--dsh-content-font-delta-secondary, 0px));
  color: inherit;
}
.dsh-comfyui-dock .dsh-comfyui-dock-think-body .dsh-comfyui-md-p,
.dsh-comfyui-dock .dsh-comfyui-dock-think-body .dsh-comfyui-md-list { margin: 4px 0; }
.dsh-comfyui-dock .dsh-comfyui-dock-think-body .dsh-comfyui-md-heading[data-level] {
  margin: 8px 0 4px; font-size: inherit; line-height: inherit; font-weight: 600; color: inherit;
}
.dsh-comfyui-dock-context-body {
  box-sizing: border-box; width: calc(100% - 22px - var(--dsh-content-font-delta, 0px));
  max-height: 141px; margin: 4px 0 0 calc(22px + var(--dsh-content-font-delta, 0px));
  overflow: auto; padding: 10px 16px 12px 12px; border: none;
  border-radius: var(--dsw-radius-md, var(--r-lg));
  background: var(--dsw-alias-markdown-code-block, color-mix(in srgb, var(--ink) 4%, var(--elev)));
  color: var(--dsw-alias-label-tertiary, var(--ink3));
  font: 400 11px/16px var(--ds-font-family-code, var(--dsw-font-family-mono, ui-monospace, monospace));
  white-space: pre-wrap; overflow-wrap: anywhere;
}
.dsh-comfyui-dock-older { display: flex; justify-content: center; }
.dsh-comfyui-dock-older-button {
  margin: 0; border: none; border-radius: var(--dsw-radius-sm, var(--r-lg)); padding: 4px 12px;
  font: inherit; font-size: 12px; color: var(--dsw-alias-label-secondary, var(--ink2));
  background: var(--dsw-alias-interactive-bg-hover-solid, color-mix(in srgb, var(--ink) 6%, transparent));
  cursor: pointer;
}
.dsh-comfyui-dock-older-button:disabled { cursor: default; opacity: .6; }
.dsh-comfyui-dock-diff { padding: 8px 16px; max-height: 148px; overflow: auto; }
.dsh-comfyui-dock-diff del { color: var(--ink3); }
.dsh-comfyui-dock-diff ins { color: var(--accent); text-decoration: none; }
.dsh-comfyui-review {
  flex: 0 1 auto; min-height: 32px; max-height: 38%; overflow: auto;
  margin: 0 12px 8px; padding: 0 10px; background: var(--elev); color: var(--ink2);
  border: 1px solid var(--card-stroke); border-radius: var(--r-md);
  font-size: var(--dsh-content-font-size-secondary, 13px); line-height: 1.5; overflow-wrap: anywhere;
}
.dsh-comfyui-review-toggle, .dsh-comfyui-review-node {
  background: none; padding: 0; border: 0; font: inherit; text-align: start; cursor: pointer;
}
.dsh-comfyui-review-toggle { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 32px; color: var(--ink); }
.dsh-comfyui-review-toggle span:first-of-type { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--ink2); }
.dsh-comfyui-review-list { margin: 0; padding: 0; list-style: none; max-height: 18vh; overflow: auto; overscroll-behavior: contain; }
.dsh-comfyui-review-list li { padding: 5px 0; border-top: 1px solid var(--divider); }
.dsh-comfyui-review-node { display: inline-flex; align-items: center; gap: 5px; min-height: 32px; padding: 4px 0; color: var(--focus); overflow-wrap: anywhere; }
.dsh-comfyui-review-locate { color: var(--ink3); font-size: 11px; white-space: nowrap; }
.dsh-comfyui-review-node:is(:hover, :focus-visible) { text-decoration: underline; }
.dsh-comfyui-review-values { white-space: pre-wrap; font-family: var(--dsw-font-family-mono, monospace); }
.dsh-comfyui-review-values ins { color: var(--ink); text-decoration: none; font-weight: 600; }
.dsh-comfyui-review [role=alert] { color: var(--error); }
.dsh-comfyui-review-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 7px 0; }
.dsh-comfyui-review-actions .dsh-comfyui-button { font-size: 12px; padding: 4px 10px; min-height: 32px; }
.dsh-comfyui-review-confirm { padding: 6px 0 2px; border-top: 1px solid var(--divider); }
.dsh-comfyui-review-confirm p { margin: 0; }
@media (prefers-reduced-motion: reduce) {
  .dsh-comfyui-dock-tool-row { transition: none; }
}
.dsh-comfyui-dock-images { margin: 4px 0; gap: 10px; }
.dsh-comfyui-dock-images > figure { display: grid; gap: 4px; margin: 0; min-width: 0; }
.dsh-comfyui-dock-images > figure > button { background: var(--card); border: 0; border-radius: var(--radius); padding: 0; cursor: zoom-in; }
.dsh-comfyui-dock-images > figure > a { justify-self: end; font-size: var(--small); color: var(--ink2); text-decoration: none; }
.dsh-comfyui-dock-images > figure > a:hover { color: var(--accent); text-decoration: underline; }
.dsh-comfyui-dock-image, .dsh-comfyui-dock-msg .dsh-comfyui-md-image { margin: 0 auto; width: 100%; max-height: 55vh; object-fit: contain; cursor: zoom-in; }
.dsh-comfyui-dock .dsh-comfyui-md { font-size: var(--dsh-content-font-size, 14px); line-height: calc(24px + var(--dsh-content-font-delta, 0px)); overflow-wrap: anywhere; }
.dsh-comfyui-dock .dsh-comfyui-md-heading[data-level="2"] {
  font-size: calc(19px + var(--dsh-content-font-delta, 0px)); line-height: calc(28px + var(--dsh-content-font-delta, 0px)); font-weight: 700;
}
.dsh-comfyui-dock .dsh-comfyui-md-heading[data-level="3"] {
  font-size: calc(18px + var(--dsh-content-font-delta, 0px)); line-height: calc(26px + var(--dsh-content-font-delta, 0px)); font-weight: 700;
}
.dsh-comfyui-dock .dsh-comfyui-md-heading[data-level="4"] {
  color: var(--ink); font-size: var(--dsh-content-font-size, 14px); line-height: calc(24px + var(--dsh-content-font-delta, 0px)); font-weight: 600;
}
.dsh-comfyui-dock .dsh-comfyui-md-inline-code {
  font-family: var(--ds-font-family-code, var(--dsw-font-family-mono, ui-monospace, monospace));
  font-size: calc(12px + var(--dsh-code-font-delta, 0px));
  white-space: pre-wrap; overflow-wrap: anywhere;
}
.dsh-comfyui-dock .dsh-comfyui-md-list { padding-inline-start: 1.4em; }
.dsh-comfyui-dock .dsh-comfyui-md-list li + li { margin-top: 4px; }
.dsh-comfyui-dock .dsh-comfyui-md-list li.dsh-comfyui-md-task { margin-inline-start: -1.4em; }
.dsh-comfyui-dock .dsh-comfyui-md-pre, .dsh-comfyui-dock .dsh-comfyui-md-table-wrap { max-width: 100%; max-height: 40vh; overflow: auto; box-sizing: border-box; }
.dsh-comfyui-dock .dsh-comfyui-md-pre {
  font-family: var(--ds-font-family-code, var(--dsw-font-family-mono, ui-monospace, monospace));
  font-size: var(--dsh-code-font-size, 11px); line-height: calc(19px + var(--dsh-code-font-delta, 0px)); white-space: pre; tab-size: 2;
}
.dsh-comfyui-dock .dsh-comfyui-md-table { font-size: var(--dsh-content-font-size-secondary, 13px); line-height: calc(22px + var(--dsh-content-font-delta-secondary, 0px)); }
.dsh-comfyui-dock .dsh-comfyui-md-code-head {
  font-family: var(--ds-font-family-code, var(--dsw-font-family-mono, ui-monospace, monospace));
  font-size: var(--dsh-code-font-size, 11px); line-height: calc(16px + var(--dsh-code-font-delta, 0px));
}
.dsh-comfyui-dock .dsh-comfyui-md-copy { font-size: var(--dsh-code-font-size, 11px); line-height: calc(16px + var(--dsh-code-font-delta, 0px)); }
.dsh-comfyui-dock-chip {
  font-size: var(--small); padding: 2px 8px;
  border-color: var(--field-border); background: var(--field-background);
}
.dsh-comfyui-dock-chip:hover { border-color: var(--field-hover-border); }
.dsh-comfyui-dock-form { padding: 6px 6px 6px 12px; border-radius: 12px; background: var(--field-background); }
.dsh-comfyui-desk .dsh-comfyui-dock-form:focus-within { border-color: var(--focus); box-shadow: var(--focus-halo); }
.dsh-comfyui-dock-input { border: 0; }
.dsh-comfyui-desk .dsh-comfyui-dock-input:focus,
.dsh-comfyui-desk .dsh-comfyui-dock-input:focus-visible { outline: none; box-shadow: none; }
.dsh-comfyui-dock-file { display: flex; align-items: center; align-self: start; gap: 6px; margin: 0 12px 6px; padding: 4px 8px; border-radius: var(--radius); max-width: calc(100% - 40px); background: var(--active); font-size: var(--small); }
.dsh-comfyui-dock-file span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-comfyui-dock-file button { display: inline-flex; }
.dsh-comfyui-dock-error-text, .dsh-comfyui-dock-note { overflow-wrap: anywhere; max-height: 20vh; overflow: auto; }
.dsh-comfyui-send[data-stop] svg { fill: currentColor; }
`;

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
      const { icon, PanelIcon } = createIcons({ h });
      const { commandSections, skillRows, slashMenu, lineCommand, commandGlyph, commandOutcome } = createCommands({ h });
      const { parseInline, parseMarkdown, renderInline, renderMarkdown, copyText, CopyRow } = createMarkdown({ h, useState });
      const NS = "dshComfyUI";
      const PANEL_KEY = "comfyui";
      const DESK_URL = "/api/comfyui/desk";
      const STATE_URL = "/api/comfyui/state";
      const DOCK_ID = "dsh-comfyui-assistant";
      const DOCK_HANDLE_WIDTH = 12;
      const DOCK_DEFAULT_WIDTH = 336;
      const DOCK_MIN_WIDTH = 280;
      const DOCK_MAX_WIDTH = 720;
      const CANVAS_MIN_WIDTH = 320;
      const DESK_SPLIT_MIN_WIDTH = 900;
      const DOCK_KEY_STEP = 16;
      const controls = createPageControls({ React, icon });
      const { libraryButton, MediaPreview } = controls;
      const { LibraryPage } = createLibraryPage({ React, icon, controls, copyText });
      const { OutputsPage, RunSummary } = createOutputsPage({ React, icon, controls, stateUrl: STATE_URL });
      const contextOf = () => deskCtx;
      const transcript = createTranscript({ React, icon, deskRemote, context: contextOf, MediaPreview, renderMarkdown, CopyRow });
      const { DockRow, QuestionCard, ApprovalCard, DockImages } = transcript;
      const { AssistantDock } = createAssistantDock({
        React,
        icon,
        contextOf,
        deskRemote,
        remoteNamespace,
        transcript,
        libraryButton,
        commandGlyph,
        commandOutcome,
        slashMenu,
        lineCommand,
        DESK_URL,
        DOCK_ID
      });
      const CSS = [
        layoutStyles(DOCK_DEFAULT_WIDTH),
        resourcesStyles,
        conversationStyles,
        workbenchStyles,
        workflowStyles,
        mediaStyles,
        assistantStyles
      ].join("\n");
      const { TopBar, StageOverlay } = createPanelHeader({ React, icon, PanelIcon, DOCK_ID });
      const ComfyPanel = createComfyPanel({ React, icon, controls, copyText, TopBar, StageOverlay, OutputsPage, LibraryPage, STATE_URL });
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
      function dockWidthBounds(deskWidth) {
        const available = Math.max(0, deskWidth - DOCK_HANDLE_WIDTH);
        const min = Math.min(DOCK_MIN_WIDTH, Math.floor(available * 0.45));
        const canvasMin = Math.min(CANVAS_MIN_WIDTH, Math.floor(available / 2));
        return { min, max: Math.min(DOCK_MAX_WIDTH, available - canvasMin) };
      }
      function Desk() {
        const [{ sessionId, carry }, setSession] = useState({ sessionId: null, carry: null });
        const draftRef = useRef(null);
        const followRef = useRef(null);
        const assistantRef = useRef({ running: false, stop: null });
        const [approvalPending, setApprovalPending] = useState(false);
        const [context, setContext] = useState(null);
        const [review, setReview] = useState(null);
        const [interruptHint, setInterruptHint] = useState(false);
        const dismissInterruptHint = useCallback(() => setInterruptHint(false), []);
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
        function closeCompactAssistant() {
          setCompactOpen(false);
          requestAnimationFrame(() => {
            const target = opener.current?.isConnected ? opener.current : deskRef.current?.querySelector(".dsh-comfyui-assistant-toggle");
            target?.focus({ preventScroll: true });
          });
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
          setInterruptHint(false);
          setSession((current) => current.sessionId === sessionId && id !== sessionId ? { sessionId: id, carry: draft } : current);
        }, [sessionId]);
        useEffect(() => {
          const controller = new AbortController();
          const read = () => panelFetch(DESK_URL, { signal: controller.signal }).then((response) => response.json()).then((body) => {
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
              closeCompactAssistant();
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
            approvalPending,
            onToggleAssistant: toggleAssistant,
            onSession,
            onContext: setContext,
            reviewPending: review?.sessionId === sessionId,
            onReview: setReview,
            setCompactOpen,
            onRunCancelled: () => {
              if (shouldOfferStopAssistant(true, assistantRef.current?.running === true)) setInterruptHint(true);
            },
            onDraft: (text) => {
              if (!open) toggleAssistant();
              draftRef.current?.(text);
            }
          }),
          compact && open ? h("div", {
            className: "dsh-comfyui-scrim",
            "aria-hidden": "true",
            onClick: closeCompactAssistant
          }) : null,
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
            followRef,
            assistantRef,
            interruptHint,
            context,
            onApprovalChange: setApprovalPending,
            review: review?.sessionId === sessionId ? review : null,
            onDismissInterruptHint: dismissInterruptHint,
            t: deskT,
            sessionId,
            open,
            floating: compact && open,
            width: split ? width : void 0,
            carry,
            onSession,
            onClose: closeCompactAssistant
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
        // test/client/harness.mjs exposes these operations to the feature tests.
        // The Host loader reads only `inject` and `apply`.
        __ops: {
          libraryRequest,
          deletableMediaName,
          deleteConfirmMessage,
          deleteOutputArgs,
          outputRunAfterDelete,
          outputPageAfterEmpty,
          inputPageAfterDelete,
          shouldReloadAfterClear,
          confirmedInterrupt,
          createEditorAdapter,
          getCapabilities,
          unacceptedReceipts,
          flushCommandReceipts,
          dependencyDraft,
          openLibraryCopy,
          openCheckedWorkflow,
          applyOperation,
          applyEdits,
          executeOperations,
          finalizeEditorState,
          synchronizeResult,
          restoreEditSnapshot,
          liveGraphSignature,
          activeTabIdFromApp,
          assertEditTarget,
          WorkflowChangedError,
          AtomicSnapshotUnavailableError,
          EditBatchError,
          captureGraph,
          applyWorkflowGraph,
          loadWorkflow,
          switchTab,
          closeTab,
          readTabs,
          tabLabel,
          coerceWidgetValue,
          frontendClientId,
          panelApp,
          workflowNameFromEditor,
          bindWorkflowLabel,
          mapApiEvent,
          relayEditorEvents,
          readPreview,
          progressSummary,
          applyRunEvent,
          runLabel,
          cancelLabel,
          cancelRequested,
          TopBar,
          RunSummary,
          barPlan,
          overlayPlan,
          serviceForm,
          servicePollMs,
          shouldReloadEditor,
          StageOverlay,
          projectGraph,
          fitCanvas,
          fitCanvasByBounds,
          frameLoadedGraph,
          viewShowsAll,
          viewMatchesFit,
          keepFramed,
          describeOperation,
          en,
          zh,
          createSync,
          parseMarkdown,
          parseInline,
          renderInline,
          renderMarkdown,
          modelEffortChoices,
          resolveProjectedModel,
          commandOutcome,
          AssistantDock,
          ComfyPanel,
          DockRow,
          commandSections,
          skillRows,
          slashMenu,
          lineCommand,
          watchDesk,
          dockView,
          dockWidthBounds,
          isComposingKey,
          QuestionCard,
          questionFeed,
          questionEntry,
          questionDraftBatch,
          dockRowsFromRecords,
          questionRowFor,
          ApprovalCard,
          approvalInteraction,
          approvalRowFor,
          shouldOfferStopAssistant,
          questionInteraction,
          refreshNodeDefs,
          isUntouchedBlank,
          createWorkflowFileChecker,
          adoptWorkflowFileName,
          dockImageKey,
          dockImagesKey,
          loadDockImages,
          DockImages
        },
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
