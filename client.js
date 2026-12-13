/**
 * Browser half of the dsh-comfyui P0 bundle.
 *
 * The left-sidebar entry opens this page in the main column. The real ComfyUI
 * frontend sits in a same-origin iframe. The column on the right sends into
 * the session that owns this canvas. Because the Host proxies ComfyUI under `/comfyui/`, the parent page
 * can reach `iframe.contentWindow.comfyAPI.app.app`, serialize the UI
 * workflow, ask the editor for its API prompt, and POST both to the Host.
 */
window.__ModuleLoader__.load({
  id: 'dsh-comfyui-panel',
  /**
   * @param {(id: string) => any} require - the loader's dependency resolver, not
   *   the CommonJS global: React arrives as a dependency, not an installed module.
   */
  factory(require) {
    // React is injected by the Host's loader, not installed, so this local
    // alias keeps the type checker from looking for its package.
    /** @type {(id: string) => any} */
    const load = require
    const React = load('react')
    const h = React.createElement
    const { useCallback, useEffect, useLayoutEffect, useRef, useState } = React

    const NS = 'dshComfyUI'
    const PANEL_KEY = 'comfyui'
    const PANEL_URL = '/comfyui/'
    const DESK_URL = '/api/comfyui/desk'
    const DESK_CHAT_URL = '/api/comfyui/desk/chat'
    const DESK_TRANSCRIPT_URL = '/api/comfyui/desk/transcript'
    const INTERRUPT_URL = `${PANEL_URL}interrupt`
    /** How long a successful Cancel waits for its event before re-enabling. */
    const CANCEL_FALLBACK_MS = 10_000
    const STATE_URL = '/api/comfyui/state'
    const EVENT_URL = '/api/comfyui/events'
    const COMMAND_POLL_URL = '/api/comfyui/commands/poll'
    const COMMAND_RESULT_URL = '/api/comfyui/commands/result'
    /** How many times to resend a cached command receipt after a failed POST. */
    const COMMAND_RECEIPT_RETRIES = 2
    /** Keep panel-side receipts briefly so a reconnect can resend without re-running. */
    const COMMAND_RECEIPT_TTL_MS = 5 * 60_000
    const COMMAND_RECEIPT_CACHE_MAX = 128
    const SERVICE_URL = '/api/comfyui/service'
    const DOCK_ID = 'dsh-comfyui-assistant'
    const DOCK_HANDLE_WIDTH = 12
    const DOCK_DEFAULT_WIDTH = 336
    const DOCK_MIN_WIDTH = 280
    const DOCK_MAX_WIDTH = 720
    const CANVAS_MIN_WIDTH = 320
    const DESK_SPLIT_MIN_WIDTH = CANVAS_MIN_WIDTH + DOCK_MIN_WIDTH + DOCK_HANDLE_WIDTH
    const DOCK_KEY_STEP = 16

    const en = {
      askLibrary: 'Ask Assistant', draftCheck: 'Help me check these workflow dependencies against my installed models. Suggest alternatives before making changes.',
      draftModel: 'Use this installed model in the current workflow', sourceOnly: 'Open the source for other formats', tooLarge: 'Over 12 MB',
      canvas: 'Canvas', discoverNav: 'Discover', myFlows: 'My workflows', findFlows: 'Discover workflows', checkTitle: 'Workflow preview',
      inputTitle: 'Input images', outputTitle: 'Run outputs', modelTitle: 'Installed models', serverTitle: 'Server settings',
      directories: 'Startup settings', serverControls: 'Connection',
      serverPanel: 'Panel managed', serverAttached: 'Adopted local process', serverProfile: 'Managed by profile',
      serverRemote: 'Connection only', serverRemoteHint: 'Manage this server where it runs. Local process controls are unavailable for this address.',
      serverProfileHint: 'The DSH profile controls startup. Edit supervise in the profile to change the command or startup options.',
      serverAdvanced: 'Input, output and CPU options', serverPathHelp: 'Use absolute paths on the DSH host. Leave input and output blank for the defaults.',
      serverCheck: 'Check directory', serverChecked: 'Found main.py. Python command', serverRefresh: 'Refresh status',
      serverSaveStart: 'Save and start', serverRestart: 'Restart', serverUndo: 'Discard changes',
      serverDirty: 'Unsaved changes', serverPending: 'Saved changes take effect on the next start.',
      serverNext: 'Unsaved changes. Save first, then restart ComfyUI to apply them.',
      serverNextExternal: 'These settings apply to the next panel launch. The external process keeps its own settings.',
      serverApply: 'Restart to apply',
      serverMemory: 'Settings are in memory only. They may be lost when DSH restarts.',
      serverTimeoutLive: 'Startup timed out, but the process is still running. Wait or stop it before trying again.',
      serverConfirmStop: 'Stop ComfyUI? This interrupts active jobs for all connected users.',
      serverConfirmRestart: 'Restart ComfyUI with the saved settings? This interrupts active jobs and reloads the canvas. Save your work first.',
      serverReading: 'Checking the connection…', serverReadError: 'Could not read server status. Retrying…',
      serverRefreshed: 'Status refreshed', serverCheckFailed: 'Could not verify the startup settings',
      exploreCivitai: 'Explore Civitai', canvasHint: 'Checks node types and supported model loaders. A successful check does not guarantee a run.',
      local: 'Workflows', discover: 'Civitai', inputs: 'Inputs', outputs: 'Outputs', models: 'Models',
      findLocal: 'Filter workflows', findOnline: 'Search Civitai workflows', search: 'Search', filterFiles: 'Filter filenames',
      selectFile: 'Import JSON / ZIP', uploadInput: 'Upload image', checkCanvas: 'Check current canvas',
      fileLimit: 'Choose a workflow up to 12 MB or an input image up to 20 MB.',
      workflowChanged: 'The file changed after preview. Review the updated workflow before opening it.',
      imageFormat: 'Choose a PNG, JPEG or WebP image.',
      emptyModels: 'No models installed in this category.',
      emptyLocal: 'No files in workflows/ yet. Save the current canvas or import a workflow.',
      saveCanvas: 'Save current canvas', clearFilter: 'Clear filter', uploaded: 'Uploaded', showInput: 'Show upload',
      localFolder: 'Files in the connected ComfyUI workflows/ folder',
      legacyTitle: 'Earlier DSH workflows', legacyHint: 'Save a copy in ComfyUI or download JSON. The original stays in DSH.',
      legacyCopy: 'Copy to ComfyUI', legacyExport: 'Download JSON',
      legacyUnavailable: 'Could not read earlier DSH workflows. Check DSH storage and retry.',
      emptyInputs: 'Upload a PNG, JPEG or WebP, or copy an image from Outputs.',
      noMatches: 'No matches. Try a different search or category.', moreResults: 'Load more', sourcePage: 'Source',
      byDownloads: 'Most downloaded', byRating: 'Highest rated', byDate: 'Newest', sortBy: 'Sort by',
      downloads: 'downloads', likes: 'likes', checkFlow: 'Preview', backList: 'Back to results',
      checkClear: 'No missing nodes or models detected', checkMissing: 'Missing dependencies', checkUnknown: 'Some dependencies could not be verified',
      missingTypes: 'Missing nodes', missingFiles: 'Missing models', unchecked: 'Unverified', installedOptions: 'Installed options',
      reviewHint: 'Review third-party workflows before running them. This check does not install or run anything.',
      waitingLibrary: 'Loading…', checkingLibrary: 'Checking nodes and models…', openingLibrary: 'Opening in the editor…',
      saveWorkflow: 'Save as new file', fileName: 'File name', openCopy: 'Open copy', chooseEntry: 'Workflow in ZIP',
      openWorkflow: 'Open workflow', copyLabel: 'copy', hiddenInput: 'Hidden by the current filter',
      draftKept: 'Switched to the open tab with your unsaved changes.',
      savedWorkflow: 'Saved', savingWorkflow: 'Saving…', invalidName: 'Enter a valid file name relative to workflows/.',
      duplicateWorkflow: 'A file with that name already exists. Choose a different name.', loginDownload: 'This download needs access. Set CIVITAI_API_KEY in DSH or use Source and import the downloaded file.',
      offlineLibrary: 'Server unavailable. Check the connection and retry.', invalidGraph: 'Select a ComfyUI UI workflow JSON, or a ZIP containing one.',
      localWarning: 'Could not read the workflow directory. Check the ComfyUI connection.',
      copyInput: 'Copy to inputs', copiedInput: 'Available in Inputs', addImage: 'Add LoadImage', copyName: 'Copy name', pickFolder: 'Model category',
      inputHint: 'Add a LoadImage node to the canvas with the selected image.', modelHint: 'Installed on the connected ComfyUI server. Ask Assistant adds the name to your draft.',
      copyFailed: 'Could not copy. Select the filename to copy it manually.', editorNeeded: 'Wait for the ComfyUI editor to connect.',
      tabFailed: 'Could not verify the new tab. Check the canvas before retrying.',
      title: 'ComfyUI',
      description: 'ComfyUI, shared with the model',
      loading: 'Starting ComfyUI…',
      ready: 'Connected',
      syncing: 'Syncing…',
      error: 'Bridge error',
      sync: 'Sync',
      syncHint: 'Push the current graph to the model now',
      reload: 'Reload',
      modelEdited: 'Model edit',
      syncedAt: 'synced {{time}}',
      syncPending: 'syncing…',
      notRunning: 'ComfyUI is not running',
      notRunningHint: 'Click Start to launch ComfyUI. The editor appears when the server is ready.',
      notRunningPick: 'Open ComfyUI, or choose its folder in Settings and click Start.',
      installHint: 'No ComfyUI yet?',
      installLink: 'Install it',
      editorStalled: 'The editor did not load',
      editorStalledHint: 'The server is responding, but the editor did not finish loading.',
      noSession: 'No session',
      oneNode: '1 node', nodeCount: '{{n}} nodes', oneLink: '1 link', linkCount: '{{n}} links',
      editorLoading: 'Loading the editor…',
      bridgeUnavailable: 'ComfyUI did not expose its editor API. Check that the panel is served from /comfyui/.',
      syncFailed: 'Could not send the workflow to the Host.',
      // Not "Running": the server state already says that, and two "Running"
      // labels in one bar read as one contradictory sentence.
      queued: 'Queued',
      runNode: 'node {{node}}',
      runSeconds: '{{seconds}}s',
      runFailed: 'Run failed',
      runInterrupted: 'Run interrupted',
      runLoading: 'Checking run outputs…',
      runReadFailed: 'Could not read run outputs. Retrying…',
      runEmpty: 'No runs in this session yet. Run a workflow on the canvas to see its outputs here.',
      runCanvas: 'Go to canvas',
      runActive: 'Workflow running',
      runCompleted: 'Run completed',
      runCancelled: 'Run cancelled',
      runLost: 'ComfyUI no longer confirms this run',
      runUnknown: 'Run status unavailable',
      runChecking: 'Checking this run with ComfyUI…',
      runUnreachable: 'ComfyUI is not answering. Still checking…',
      runMissing: 'This run is not in the queue or history yet. Still checking…',
      runNoImages: 'This run has no saved PNG, JPEG, or WebP images.',
      runMore: 'More outputs',
      runPrevious: 'Previous page',
      runHistory: 'Runs in this session', runLatest: 'Follow latest', runFollowing: 'Following latest',
      runDownload: 'Download {{filename}}',
      runCancel: 'Cancel',
      runCancelling: 'Cancelling…',
      runCancelFailed: 'Could not cancel the run',
      serverRunning: 'ComfyUI running (pid {{pid}})',
      serverExternal: 'ComfyUI running (started outside the plugin)',
      serverStopped: 'ComfyUI is not running',
      serverAlreadyRunning: 'Already running',
      serverStarting: 'Starting ComfyUI',
      serverDir: 'ComfyUI directory',
      serverDirHint: 'The folder that contains main.py',
      serverInputDir: 'Input directory',
      serverInputDirHint: 'Images the editor loads (default: ComfyUI/input)',
      serverOutputDir: 'Output directory',
      serverOutputDirHint: 'Images the editor saves (default: ComfyUI/output)',
      serverCpuMode: 'Run on CPU',
      serverCpuModeHint: 'Adds --cpu. It can start, slowly, with the GPU idle.',
      serverCpuModeFix: 'This PyTorch has neither CUDA nor ROCm, so the GPU stays idle. Run on CPU can start it, slowly. Install the CUDA build for NVIDIA or the ROCm build for AMD, then turn this off.',
      serverCpuModeFixHere: 'Run on CPU below can start it, slowly. Install the CUDA build for NVIDIA or the ROCm build for AMD, then leave this off.',
      installTorchLink: 'PyTorch install guide',
      serverAutoStart: 'Start with DSH',
      serverStart: 'Start',
      serverStop: 'Stop',
      serverBusy: 'Waiting for the previous request',
      serverChecking: 'ComfyUI is running. Retrying the connection…',
      serverSave: 'Save',
      serverSaved: 'Saved',
      serverFailed: 'Could not control ComfyUI',
      serverTimedOut: 'The request timed out. The result is unknown. Check the service status before trying again.',
      serverStartFailed: 'ComfyUI did not start',
      serverStartFailedHint: 'Check the startup log for details.',
      serverExternalHint: 'This ComfyUI was not started by the plugin, so Stop and Restart are unavailable. Restart it where it was launched.',
      serverNotOwned: 'Not managed by this plugin',
      serverPick: 'Pick the ComfyUI folder, then start it here.',
      settings: 'Settings',
      barRunning: 'Server online',
      barExternal: 'External',
      barStopped: 'Stopped',
      barStarting: 'Starting',
      barFailed: 'Start failed',
      barUnknown: 'Checking',
      assistant: 'Assistant',
      assistantResize: 'Resize assistant sidebar',
      assistantNew: 'New session',
      assistantNewConfirm: 'A new session opens a blank canvas tab and a new conversation. The current tab stays open. An unsent message is cleared. Continue?',
      assistantPlaceholder: 'Say what to change',
      assistantSend: 'Send',
      assistantSending: 'Sending…',
      assistantFailed: 'The assistant did not answer',
      assistantClosed: 'The editor is still opening.',
      assistantSessionChanged: 'The desk session changed. Send the draft when ready.',
      assistantOtherSession: 'The active session changed elsewhere. Your edits are still here.',
      assistantSwitch: 'Switch session',
      assistantSwitchConfirm: 'Switch to the active session? Unsaved edits and drafts in this tab may be lost.',
      sectionAdd: 'Add',
      sectionCommands: 'Commands',
      commandGoal: 'Goal',
      commandGoalDetail: 'Set or view the goal for a long-running task',
      commandPlan: 'Plan',
      commandPlanDetail: 'Enter or leave plan mode',
      commandCompact: 'Compact',
      commandCompactDetail: 'Compact older conversation history',
      commandExport: 'Export',
      commandExportDetail: 'Download this session log as a ZIP archive',
      compact: 'Compact',
      export: 'Export log',
      rewind: 'Rewind',
      undo: 'Undo',
      commandFailed: 'The command did not run',
      model: 'Model',
      permissions: 'Permissions',
      'preset.readOnly': 'Read only',
      'preset.readOnlyDetail': 'Look, but do not change files unless you approve it.',
      'preset.workspaceWrite': 'Workspace write',
      'preset.workspaceWriteDetail': 'Edit files in the workspace. Anything wider asks first.',
      'preset.fullAccess': 'Full access',
      'preset.fullAccessDetail': 'Skip the confirmations, including file changes and commands.',
      confirmFullTitle: 'Enable Full access?',
      confirmFullBody: 'Full access lets the agent do more without asking, including sensitive actions, file changes, and commands. Use it only when you trust this task.',
      confirmFullEnable: 'Enable Full access',
      confirmCancel: 'Cancel',
      optionFailed: 'Could not change it',
      optionsFailed: 'The choices could not be read',
      optionsEmpty: 'Nothing to choose here',
      toolRunning: 'Running',
      toolDone: 'Done',
      toolFailed: 'Failed',
      toolArgs: 'Arguments',
      toolResult: 'Result',
      questionTitle: 'Question',
      questionOpen: 'Waiting for your answer',
      questionContinued: 'Work continued — you can still answer',
      questionAnswered: 'Answered',
      questionSkipped: 'Skipped',
      questionFailed: 'The question failed',
      questionSent: 'Answer sent',
      questionIncomplete: 'Choose an option, type an answer, or skip.',
      questionUnavailable: 'Could not send the answer. Try again.',
      questionCustom: 'Your answer',
      questionSkip: 'Skip',
      questionSubmit: 'Submit',
      questionRecommended: 'Recommended',
      questionMulti: 'Choose any that apply',
      tokens: '{{count}} tokens',
      truncated: 'Showing the latest 40 turns; earlier ones live in the session.',
      assistantThinking: 'Thinking…',
      assistantWorking: 'Working',
      assistantQueued: 'Queued',
      assistantReconnecting: 'Reconnecting…',
      assistantTurnFailed: 'Turn failed',
      assistantTurnAborted: 'Turn cancelled',
      assistantTurnBlocked: 'Turn blocked',
      assistantTurnInterrupted: 'Turn interrupted',
      assistantTurnMaxTokens: 'Output limit reached',
      assistantJump: 'Jump to latest',
      copy: 'Copy',
      copied: 'Copied',
      download: 'Download',
      codeBlock: 'code',
      retry: 'Retry',
    }
    const zh = {
      askLibrary: '询问助手', draftCheck: '帮我核对这些工作流依赖和本机模型，先建议替代方案，暂时不要修改。',
      draftModel: '在当前工作流中使用这个已安装的模型', sourceOnly: '其他格式，请前往原页', tooLarge: '超过 12 MB',
      canvas: '画布', discoverNav: '发现', myFlows: '我的工作流', findFlows: '发现工作流', checkTitle: '工作流预检',
      inputTitle: '输入图片', outputTitle: '运行输出', modelTitle: '已安装模型', serverTitle: '服务设置',
      directories: '启动配置', serverControls: '当前连接',
      serverPanel: '面板管理', serverAttached: '已接管本机进程', serverProfile: '由 profile 管理',
      serverRemote: '仅连接', serverRemoteHint: '此地址只提供连接。请在运行 ComfyUI 的机器上管理服务。',
      serverProfileHint: '启动参数由 DSH profile 管理。如需修改启动命令或选项，请编辑 profile 中的 supervise 配置。',
      serverAdvanced: '输入、输出与 CPU 选项', serverPathHelp: '请填写 DSH 所在机器上的绝对路径。输入和输出目录留空时使用默认值。',
      serverCheck: '检测目录', serverChecked: '已找到 main.py，Python 启动命令', serverRefresh: '刷新状态',
      serverSaveStart: '保存并启动', serverRestart: '重启', serverUndo: '撤销修改',
      serverDirty: '有未保存的修改', serverPending: '配置已保存，下次启动时生效。',
      serverNext: '修改尚未保存。请先保存，配置将在下次启动 ComfyUI 时生效。', serverApply: '重启并应用',
      serverNextExternal: '配置仅在下次由面板启动时生效，当前外部进程不受影响。',
      serverMemory: '配置目前仅保存在内存中，重启 DSH 后可能丢失。',
      serverTimeoutLive: '启动超时，进程仍在运行。可继续等待，或先停止进程再重试。',
      serverConfirmStop: '停止 ComfyUI 会中断所有用户正在运行的任务。确定停止吗？',
      serverConfirmRestart: '按已保存的配置重启 ComfyUI 会中断所有用户正在运行的任务并重新加载画布。请先保存工作。确定重启吗？',
      serverReading: '正在检查连接…', serverReadError: '暂时无法读取服务状态，正在重试…',
      serverRefreshed: '状态已刷新', serverCheckFailed: '无法验证启动配置',
      exploreCivitai: '浏览 Civitai', canvasHint: '检查节点类型和支持的模型加载器。实际运行仍可能受其他依赖、显存等因素影响。',
      local: '工作流', discover: 'Civitai', inputs: '输入', outputs: '输出', models: '模型',
      findLocal: '筛选本地工作流', findOnline: '搜索 Civitai 工作流', search: '搜索', filterFiles: '按文件名筛选',
      selectFile: '导入 JSON / ZIP', uploadInput: '上传图片', checkCanvas: '检查当前画布',
      fileLimit: '工作流最大 12 MB，输入图片最大 20 MB。',
      workflowChanged: '文件在预检后有变更，已更新预检结果。请确认后再次打开。',
      imageFormat: '请选择 PNG、JPEG 或 WebP 图片。',
      emptyModels: '此分类下还没有安装模型。',
      emptyLocal: 'workflows/ 目录里还没有文件。可以保存当前画布，或导入工作流。',
      saveCanvas: '保存当前画布', clearFilter: '清除筛选', uploaded: '已上传', showInput: '查看新图',
      localFolder: '当前 ComfyUI 连接下的 workflows/ 目录',
      legacyTitle: '旧版 DSH 工作流', legacyHint: '可将工作流另存到 ComfyUI，或下载 JSON。原始记录仍保留在 DSH。',
      legacyCopy: '另存到 ComfyUI', legacyExport: '下载 JSON',
      legacyUnavailable: '无法读取旧版工作流，请检查 DSH 存储后重试。',
      emptyInputs: '上传 PNG、JPEG 或 WebP，也可以从「输出」复制图片到这里。',
      noMatches: '没有匹配结果，试试其他关键词或分类。', moreResults: '加载更多', sourcePage: '原页',
      byDownloads: '下载最多', byRating: '评分最高', byDate: '最新发布', sortBy: '排序方式',
      downloads: '次下载', likes: '人点赞', checkFlow: '预检', backList: '返回列表',
      checkClear: '未发现缺失的节点或模型', checkMissing: '缺少依赖', checkUnknown: '部分依赖无法确认',
      missingTypes: '缺少节点', missingFiles: '缺少模型', unchecked: '未能确认', installedOptions: '本机可选项',
      reviewHint: '运行前请检查第三方工作流。预检不会安装依赖或执行工作流。',
      waitingLibrary: '正在加载…', checkingLibrary: '正在检查节点和模型…', openingLibrary: '正在编辑器中打开…',
      saveWorkflow: '保存为新文件', fileName: '文件名', openCopy: '打开副本', chooseEntry: '压缩包中的工作流',
      openWorkflow: '打开工作流', copyLabel: '副本', hiddenInput: '当前筛选已隐藏这张图',
      draftKept: '已切回打开的标签，保留了未保存的修改。',
      savedWorkflow: '已保存', savingWorkflow: '正在保存…', invalidName: '请输入有效的文件名，可包含 workflows/ 下的子目录。',
      duplicateWorkflow: '已有同名文件，未覆盖。请换一个名称。', loginDownload: '下载需要授权。可在 DSH 配置 CIVITAI_API_KEY，或前往原页下载后导入本地文件。',
      offlineLibrary: '服务暂时不可用，请检查连接后重试。', invalidGraph: '请选择 ComfyUI 画布工作流 JSON，或包含它的 ZIP。',
      localWarning: '无法读取工作流目录，请检查 ComfyUI 连接。',
      copyInput: '复制到输入', copiedInput: '已加入输入', addImage: '添加 LoadImage', copyName: '复制名称', pickFolder: '模型分类',
      inputHint: '选择图片，为当前画布添加一个 LoadImage 节点。', modelHint: '这里显示已连接的 ComfyUI 上安装的模型。点「询问助手」可将名称填入草稿。',
      copyFailed: '未能复制，请选中文件名手动复制。', editorNeeded: '请等待 ComfyUI 编辑器连接。',
      tabFailed: '无法确认新标签是否打开，请检查画布后再试。',
      title: 'ComfyUI',
      description: '与模型共用的 ComfyUI',
      loading: '正在启动 ComfyUI…',
      ready: '已连接',
      syncing: '同步中…',
      error: '桥接错误',
      sync: '同步',
      syncHint: '立即把当前工作流推给模型',
      reload: '重载',
      modelEdited: '模型修改',
      syncedAt: '已同步 {{time}}',
      syncPending: '同步中…',
      notRunning: 'ComfyUI 未运行',
      notRunningHint: '点击「启动」，服务就绪后即可打开编辑器。',
      notRunningPick: '请先打开 ComfyUI，也可以在「设置」里选择目录，再点击「启动」。',
      installHint: '还没装 ComfyUI？',
      installLink: '安装方式',
      editorStalled: '编辑器没有加载出来',
      editorStalledHint: 'ComfyUI 服务有响应，但编辑器未完成加载。',
      noSession: '无会话',
      oneNode: '1 个节点', nodeCount: '{{n}} 个节点', oneLink: '1 条连线', linkCount: '{{n}} 条连线',
      editorLoading: '正在加载编辑器…',
      bridgeUnavailable: 'ComfyUI 没有暴露编辑器 API。请确认面板是通过 /comfyui/ 同源加载的。',
      syncFailed: '工作流未能发送到 Host。',
      queued: '排队中',
      runNode: '节点 {{node}}',
      runSeconds: '{{seconds}} 秒',
      runFailed: '运行失败',
      runInterrupted: '运行已中断',
      runLoading: '正在读取运行输出…',
      runReadFailed: '暂时读不到运行输出，正在重试…',
      runEmpty: '本会话暂无运行记录。在画布上运行工作流后，可以在这里查看产物。',
      runCanvas: '去画布',
      runActive: '工作流运行中',
      runCompleted: '运行完成',
      runCancelled: '运行已取消',
      runLost: 'ComfyUI 已无法确认这次运行',
      runUnknown: '运行状态不可用',
      runChecking: '正在向 ComfyUI 确认这次运行…',
      runUnreachable: '暂时连不上 ComfyUI，正在继续确认…',
      runMissing: '这次运行目前不在队列或历史里，正在继续确认…',
      runNoImages: '这次运行没有保存 PNG、JPEG 或 WebP 图片。',
      runMore: '更多产物',
      runPrevious: '上一页',
      runHistory: '本会话运行记录', runLatest: '跟随最新运行', runFollowing: '正在跟随最新运行',
      runDownload: '下载 {{filename}}',
      runCancel: '取消',
      runCancelling: '正在取消…',
      runCancelFailed: '取消运行失败',
      serverRunning: 'ComfyUI 运行中（pid {{pid}}）',
      serverExternal: 'ComfyUI 在运行（外部启动）',
      serverStopped: 'ComfyUI 未运行',
      serverAlreadyRunning: '已经在运行',
      serverStarting: '正在启动 ComfyUI',
      serverDir: 'ComfyUI 目录',
      serverDirHint: '包含 main.py 的那个目录',
      serverInputDir: '输入目录',
      serverInputDirHint: '编辑器读取的图片（默认：ComfyUI/input）',
      serverOutputDir: '输出目录',
      serverOutputDirHint: '编辑器保存的图片（默认：ComfyUI/output）',
      serverCpuMode: 'CPU 模式',
      serverCpuModeHint: '加上 --cpu。能启动，但很慢，显卡闲置。',
      serverCpuModeFix: '当前 PyTorch 既没有 CUDA，也没有 ROCm，显卡用不上。可以先用 CPU 模式启动，但很慢。NVIDIA 装 CUDA 版，AMD 装 ROCm 版，装好后不要勾选。',
      serverCpuModeFixHere: '显卡用不上。可先勾选下方的 CPU 模式，但很慢。NVIDIA 装 CUDA 版，AMD 装 ROCm 版，装好后不要勾选。',
      installTorchLink: 'PyTorch 安装说明',
      serverAutoStart: '随 DSH 启动',
      serverStart: '启动',
      serverStop: '停止',
      serverBusy: '上一次请求还没结束',
      serverChecking: 'ComfyUI 进程仍在运行，正在重试连接…',
      serverSave: '保存',
      serverSaved: '已保存',
      serverFailed: '无法控制 ComfyUI',
      serverTimedOut: '请求超时，暂时无法确认操作结果。请先查看服务状态再决定是否重试。',
      serverStartFailed: '启动失败',
      serverStartFailedHint: '请查看启动日志。',
      serverExternalHint: '这个 ComfyUI 不是插件启动的，停止和重启不可用；请到启动它的地方重启。',
      serverNotOwned: '不归本插件管理',
      serverPick: '选好 ComfyUI 目录后，在这里启动它。',
      settings: '设置',
      barRunning: '服务在线',
      barExternal: '外部运行',
      barStopped: '未启动',
      barStarting: '启动中',
      barFailed: '启动失败',
      barUnknown: '检查中',
      assistant: '助手',
      assistantResize: '调整助手栏宽度',
      assistantNew: '新建会话',
      assistantNewConfirm: '新建会话会打开空白画布和新对话，当前标签仍保留。未发送的消息会被清空。确定继续吗？',
      assistantPlaceholder: '说要改什么',
      assistantSend: '发送',
      assistantSending: '发送中…',
      assistantFailed: '助手没有回复',
      assistantClosed: '编辑器还在打开。',
      assistantSessionChanged: '工作台会话已切换，草稿可重新发送。',
      assistantOtherSession: '其他窗口已切换会话。当前编辑仍保留在这里。',
      assistantSwitch: '切换会话',
      assistantSwitchConfirm: '切换到最新会话可能丢失本页未保存的修改和草稿。确定切换吗？',
      sectionAdd: '添加',
      sectionCommands: '指令',
      commandGoal: '目标',
      commandGoalDetail: '设置或查看长期任务目标',
      commandPlan: '计划',
      commandPlanDetail: '进入或退出计划模式',
      commandCompact: '压缩',
      commandCompactDetail: '压缩以上对话内容',
      commandExport: '下载日志',
      commandExportDetail: '将当前会话内容导出为 ZIP',
      compact: '压缩',
      export: '下载日志',
      rewind: '回退',
      undo: '撤销',
      commandFailed: '命令没有执行',
      model: '模型',
      permissions: '访问权限',
      'preset.readOnly': '仅可查看',
      'preset.readOnlyDetail': '不能直接改文件，改动都要先批准。',
      'preset.workspaceWrite': '工作区内修改',
      'preset.workspaceWriteDetail': '可以改工作区里的文件，超出范围会先问你。',
      'preset.fullAccess': '完全权限',
      'preset.fullAccessDetail': '不再逐步确认，可以直接改文件、执行命令。',
      confirmFullTitle: '确认启用完全权限？',
      confirmFullBody: '启用完全权限后，智能体将减少确认步骤，并且可以直接执行更多操作，包括敏感操作、文件修改或外部命令。仅建议在你信任当前任务时使用。',
      confirmFullEnable: '启用完全权限',
      confirmCancel: '取消',
      optionFailed: '切换失败',
      optionsFailed: '读不到可选项',
      optionsEmpty: '没有可选项',
      toolRunning: '运行中',
      toolDone: '完成',
      toolFailed: '失败',
      toolArgs: '参数',
      toolResult: '结果',
      questionTitle: '提问',
      questionOpen: '等待回答',
      questionContinued: '已继续工作，仍可回答',
      questionAnswered: '已回答',
      questionSkipped: '已跳过',
      questionFailed: '提问失败',
      questionSent: '回答已发送',
      questionIncomplete: '请选择、填写，或跳过。',
      questionUnavailable: '回答没有送出，请再试一次。',
      questionCustom: '自己的回答',
      questionSkip: '跳过',
      questionSubmit: '提交',
      questionRecommended: '推荐',
      questionMulti: '可多选',
      tokens: '{{count}} token',
      truncated: '只显示最近 40 条，更早的记录在会话里。',
      assistantThinking: '正在思考…',
      assistantWorking: '处理中',
      assistantQueued: '已排队',
      assistantReconnecting: '正在重连…',
      assistantTurnFailed: '本轮失败',
      assistantTurnAborted: '本轮已取消',
      assistantTurnBlocked: '本轮被阻止',
      assistantTurnInterrupted: '本轮已中断',
      assistantTurnMaxTokens: '已达输出上限',
      assistantJump: '回到最新',
      copy: '复制',
      copied: '已复制',
      download: '下载',
      codeBlock: '代码',
      retry: '重试',
    }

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
      .dsh-comfyui-legacy { grid-column: 1 / -1; }
      .dsh-comfyui-legacy summary { cursor: pointer; font-weight: 600; }
      .dsh-comfyui-legacy .dsh-comfyui-library-row { margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--line); }
      .dsh-comfyui-legacy .dsh-comfyui-button { background: var(--surface); }
      .dsh-comfyui-legacy .dsh-comfyui-sheet-hint { margin-top: 6px; }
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
        .dsh-comfyui-legacy .dsh-comfyui-library-row strong { flex-basis: 100%; }
        .dsh-comfyui-legacy .dsh-comfyui-button { flex: 1 1 auto; padding-inline: 8px; }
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
      .dsh-comfyui-sheet-message, .dsh-comfyui-sheet-hint { margin: 0; font-size: 12px; line-height: 17px; overflow-wrap: anywhere; }
      .dsh-comfyui-sheet-message { color: var(--dsw-alias-state-error-primary); white-space: pre-wrap; }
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
      .dsh-comfyui-dock-menu-item[data-active="true"]::after { content: "·"; margin-left: auto; }
      .dsh-comfyui-dock-menu-item[data-selected="true"] { background: var(--hover); }
      .dsh-comfyui-dock-menu-choice { display: flex; flex-direction: column; align-items: flex-start; gap: 1px; min-width: 0; }
      /* A row is the command's own face, the way the native composer shows it:
         a glyph, a name, and what it does. */
      .dsh-comfyui-dock-menu-icon { flex: 0 0 auto; display: grid; place-items: center; width: 16px; height: 16px; color: var(--ink3); }
      .dsh-comfyui-dock-menu-item:hover .dsh-comfyui-dock-menu-icon { color: var(--ink2); }
      .dsh-comfyui-dock-menu-label { font-size: 13px; line-height: 19px; }
      .dsh-comfyui-dock-menu-item[data-more="true"]::after { content: "…"; margin-left: auto; color: var(--ink3); }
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

    `

    // An unresponsive process can still have an editable, unsaved graph.
    function probeMissed(service) {
      return service?.state === 'running' && service.health === false
    }

    function shouldReloadEditor(previous, current, hasEditor) {
      if (previous?.health !== false || current.health !== true) return false
      return !hasEditor || !probeMissed(previous) || previous.pid !== current.pid
    }

    /** A timed-out boot can still have a live child. */
    function timedOutProcess(service) {
      return service?.state === 'failed' && service.owned === true && service.pid != null
    }

    /** Merge only user edits, so late storage recovery can still fill untouched fields. */
    function serviceForm(service, edits) {
      const saved = service?.settings
      const defaults = {
        cwd: saved?.cwd ?? service?.detected ?? '', inputDir: saved?.inputDir ?? '', outputDir: saved?.outputDir ?? '',
        autoStart: saved?.autoStart === true, cpuMode: saved?.cpuMode === true,
      }
      const values = { ...defaults, ...edits }
      const dirty = Object.keys(edits).some(key => values[key] !== defaults[key])
      const editable = !!service && !service.remote && !service.configured
      return { values, dirty, editable, needsSave: editable && (dirty || !saved) }
    }

    /** Keep the toolbar status and the server controls on Settings in sync. */
    function barPlan({ status, service, busy = false, dir = '', t }) {
      const known = service !== null && service !== undefined
      const healthy = known && service.health === true
      const owned = known && service.owned === true
      const state = known ? service.state : null
      const pid = known && service.pid !== null && service.pid !== undefined ? String(service.pid) : ''
      const starting = state === 'starting' || state === 'restarting'
      const failed = state === 'failed'
      const checking = probeMissed(service)
      const needDir = String(dir).trim() === ''

      // A dead ComfyUI keeps its last bridge state until the iframe reloads, so
      // the backend leads: the bridge is only appended when the two disagree.
      let tone = 'idle'
      let label = t('barUnknown')
      let chipTitle = ''
      if (known && starting) {
        tone = 'warn'
        label = t('barStarting')
        chipTitle = t('serverStarting')
      } else if (known && failed) {
        tone = 'error'
        label = t('barFailed')
        chipTitle = t(timedOutProcess(service) ? 'serverTimeoutLive' : 'serverStartFailed')
      } else if (checking) {
        tone = 'warn'
        chipTitle = t('serverChecking')
      } else if (healthy) {
        // The server is up, so the bar says so. Whether the embedded editor has
        // exposed its API yet is the stage's business — it is already on screen
        // with its own clock — and "running · connecting" read as if the server
        // were the thing still connecting.
        tone = status === 'error' ? 'error' : 'ok'
        label = owned ? t('barRunning') : t('barExternal')
        chipTitle = owned
          ? t('serverRunning').replace('{{pid}}', pid === '' ? '?' : pid)
          : t('serverExternal')
        if (status === 'error') label = `${label} · ${t('error')}`
      } else if (known) {
        label = t('barStopped')
        chipTitle = service.remote ? t('serverRemoteHint') : needDir ? t('serverPick') : t('serverStopped')
      }

      // One fixed set of controls, always in the same order and always present:
      // what changes is whether a button can be pressed, never whether it is
      // there, so controls stay in place under the pointer.
      const canStart = known && !service.remote && !busy && !healthy && !starting && !checking && !timedOutProcess(service) && (!needDir || service.configured)
      const canStop = known && !service.remote && owned && !busy && (state === 'running' || starting || timedOutProcess(service))
      const whyNotStart = () => {
        if (!known) return t('barUnknown')
        if (busy) return t('serverBusy')
        if (starting) return t('serverStarting')
        if (checking || timedOutProcess(service)) return chipTitle
        if (service.remote) return t('serverRemoteHint')
        if (healthy) return owned ? t('serverAlreadyRunning') : t('serverNotOwned')
        return t('serverPick')
      }
      const whyNotStop = () => {
        if (!known) return t('barUnknown')
        if (busy) return t('serverBusy')
        // A live server this plugin does not own, including `state: 'external'`.
        // A dead one still says nothing is running, even if the last snapshot
        // was external: the pid can outlive the process.
        if (healthy && !owned) return t('serverNotOwned')
        if (state === 'running') return t('serverNotOwned')
        return t('serverStopped')
      }
      const actions = /** @type {const} */ ([
        {
          action: 'start',
          label: t('serverStart'),
          disabled: !canStart,
          title: canStart ? t('serverStart') : whyNotStart(),
        },
        {
          action: 'stop',
          label: t('serverStop'),
          disabled: !canStop,
          title: canStop ? t('serverStop') : whyNotStop(),
        },
      ])

      return { tone, label, chipTitle, actions, healthy, owned }
    }

    // A ComfyUI that never hands over `comfyAPI.app` looks exactly like a slow
    // one, so the spinner turns into an explanation with a way out after this.
    const EDITOR_STALL_SECONDS = 45

    /** Same rule as `needsCpuMode` in supervisor.js. This file cannot import it. */
    const CUDA_UNAVAILABLE = /not compiled with CUDA|Found no NVIDIA driver/i
    const FAILURE_EXCEPTION = /([A-Za-z_][\w.]*(?:Error|Exception|Interrupt)):\s+\S/
    const ROUTINE_LOG = /^\[(?:INFO|DEBUG|WARNING)\]|^(?:INFO|DEBUG|WARNING)\b/i

    /**
     * Whether this PyTorch has neither CUDA nor ROCm. CPU mode then starts
     * ComfyUI slowly and leaves an NVIDIA or AMD GPU idle. Out-of-memory and
     * other device faults are not this.
     * @param {string | null | undefined} text - a failure message or log line.
     * @returns {boolean}
     */
    function needsCpuMode(text) {
      return CUDA_UNAVAILABLE.test(String(text ?? ''))
    }

    /**
     * What the failure card shows. A supervisor log is a traceback plus every
     * restart's INFO lines; the card keeps the exit summary and the exception,
     * and drops ANSI color, a word sliced in half, and the rest.
     * @param {string} error - lastError, with the log path already removed.
     * @returns {string}
     */
    function presentFailure(error) {
      const text = String(error ?? '')
        .replace(/\u001b(?:\[[0-9;?]*[ -/]*[@-~]|\][^\u0007]*(?:\u0007|\u001b\\))/g, '')
        .replace(/\[\d+(?:;\d+)*m/g, '')
        .trim()
      if (text === '') return ''
      const lines = text.split('\n').map(line => line.trim()).filter(line => line !== '')
      if (lines.length === 0) return ''
      let reason = ''
      for (let i = lines.length - 1; i >= 0; i--) {
        const match = FAILURE_EXCEPTION.exec(lines[i])
        if (match === null) continue
        const at = lines[i].lastIndexOf(`${match[1]}:`)
        reason = (at >= 0 ? lines[i].slice(at) : lines[i]).replace(/\s+/g, ' ').trim()
        break
      }
      if (reason !== '') {
        const summary = lines[0].replace(/\s+/g, ' ').trim()
        const head = summary.includes(':') ? summary.slice(0, summary.indexOf(':')).trim() : ''
        if (/^ComfyUI (exited|did not answer)\b/.test(head)) return `${head}: ${reason}`
        return reason.length > 280 ? `${reason.slice(0, 279)}…` : reason
      }
      if (text.length <= 280 && lines.length <= 4) return lines.join('\n')
      const kept = lines.filter(line => line.length >= 4 && !ROUTINE_LOG.test(line))
      const chosen = (kept.length > 0 ? kept : lines).slice(-2).join('\n')
      return chosen.length > 280 ? `${chosen.slice(0, 279)}…` : chosen
    }

    /**
     * The next step when a start failed for lack of CUDA, or '' when CPU mode
     * is already on or this failure is something else.
     * @param {{ settings?: { cpuMode?: boolean }, lastError?: string | null } | null | undefined} service - the supervisor snapshot.
     * @param {(key: string) => string} t - the locale.
     * @param {string} key - which sentence: the card points at Settings, the settings page points at the checkbox.
     * @returns {string}
     */
    function cpuModeFix(service, t, key) {
      if (service?.settings?.cpuMode === true) return ''
      if (!needsCpuMode(service?.lastError)) return ''
      return t(key)
    }

    /**
     * Which full-stage overlay the editor area shows, if any.
     *
     * Order is the fix for a panel that spun forever: while ComfyUI is stopped
     * the embedded frontend can never finish booting, so `status` stays
     * `'loading'` and a status-only rule painted a spinner over the whole tab.
     * The server snapshot leads, and the bridge status only decides what to say
     * while the server is believed to be up.
     */
    function overlayPlan({ status, service, bootSeconds = 0, dir = '', t }) {
      const known = service !== null && service !== undefined
      const state = known ? service.state : null
      const starting = state === 'starting' || state === 'restarting'
      const needDir = String(dir ?? '').trim() === ''
      const idle = { stage: 'none', title: '', hint: '', seconds: 0, canStart: false, needDir, dir: '' }
      // Keep the editor usable during a missed probe on a running process.
      // `=== false`, not `!healthy`: a snapshot without a health field (an older
      // Host) must fall through to the spinner, not claim the server is down.
      if (known && service.health === false && !starting && !probeMissed(service)) {
        if (service.remote) return { ...idle, stage: 'stopped', title: t('notRunning'), hint: t('serverRemoteHint'), needDir: false }
        const failed = state === 'failed' || !!service.controllerError
        const error = failed ? String(service.controllerError || service.lastError || '').trim() : ''
        const log = failed && typeof service.logPath === 'string' ? service.logPath.trim() : ''
        // Keep compatibility with supervisor snapshots that append the log to the error.
        const suffix = `; see ${log}`
        const summary = log !== '' && error.endsWith(suffix) ? error.slice(0, -suffix.length) : error
        const shown = presentFailure(summary)
        const hint = failed
          ? shown || (log === '' ? '' : t('serverStartFailedHint'))
          : t(needDir ? 'notRunningPick' : 'notRunningHint')
        return {
          stage: 'stopped', failed, hint, log,
          cpuHint: failed ? cpuModeFix(service, t, 'serverCpuModeFix') : '',
          title: failed ? t('serverStartFailed') : t('notRunning'),
          seconds: 0,
          canStart: !needDir && !timedOutProcess(service) && !service.controllerError,
          needDir,
          dir: failed ? '' : String(dir ?? '').trim(),
        }
      }
      if (starting) {
        return { stage: 'starting', title: t('serverStarting'), hint: '', seconds: bootSeconds, canStart: false, needDir, dir: '' }
      }
      if (status !== 'loading') return idle
      if (bootSeconds >= EDITOR_STALL_SECONDS) {
        return {
          stage: 'stalled',
          title: t('editorStalled'),
          hint: t('editorStalledHint'),
          seconds: bootSeconds,
          canStart: false,
          needDir,
          dir: '',
        }
      }
      return { stage: 'loading', title: t('editorLoading'), hint: '', seconds: bootSeconds, canStart: false, needDir, dir: '' }
    }

    /**
     * How often the bar re-reads the Host's server status.
     *
     * A start is the one transition the panel cannot see any other way, and the
     * supervisor flips `starting` to `running` within a second of its probe, so
     * the usual cadence would leave "Starting ComfyUI…" on screen long after
     * the editor is usable. Once the server is up only a crash changes the
     * answer, and a server the user stopped outside the panel has no supervisor
     * watching it: the poll is the only notice, so ten seconds keeps the badge
     * from lingering on a dead server. A missing or unhealthy probe stays fast,
     * because that is exactly when the panel has something to show.
     *
     * @param {{ state?: string, health?: boolean } | null} service - last snapshot, or null before the first read.
     * @returns {number} poll interval in milliseconds.
     */
    function servicePollMs(service) {
      if (service === null || service === undefined) return 5000
      if (service.state === 'starting' || service.state === 'restarting') return 1000
      return service.health === true ? 10000 : 5000
    }

    /**
     * What covers the canvas until the editor can paint.
     *
     * A stopped server and a failed start use the centered card. The directory
     * and the log path are lines in that card, not controls in the toolbar. A
     * stalled editor offers Reload. The markup follows `overlayPlan`, so
     * `test/client-ops.mjs` can render it without a browser.
     *
     * @param {{ stage: any, t: (key: string) => string, onReload: () => void, onRecover: () => void, startDisabled: boolean }} props - the plan, the locale, and the recovery action a stalled editor needs.
     * @returns {any} the overlay, or `null` when the editor is up.
     */
    function StageOverlay({ stage, t, onReload, onRecover, startDisabled }) {
      if (stage.stage === 'none') return null
      if (stage.stage === 'loading' || stage.stage === 'starting') {
        return h('div', { className: 'dsh-comfyui-overlay' },
          h('div', { className: 'dsh-comfyui-loading' },
            h('span', { className: 'dsh-comfyui-spinner' }),
            h('span', null, stage.seconds > 0 ? `${stage.title} ${stage.seconds}s` : stage.title),
          ),
        )
      }
      const stopped = stage.stage === 'stopped'
      const note = stopped && typeof stage.dir === 'string' && stage.dir !== '' ? stage.dir : ''
      return h('div', { className: 'dsh-comfyui-overlay dsh-comfyui-empty' },
        h('div', { className: 'dsh-comfyui-empty-card' },
          h('span', { className: 'dsh-comfyui-empty-mark' }, h(PanelIcon, { size: 20 })),
          h('h2', { className: 'dsh-comfyui-empty-title' }, stage.title),
          stage.hint === '' ? null : h('p', { className: 'dsh-comfyui-empty-hint' }, stage.hint),
          typeof stage.cpuHint === 'string' && stage.cpuHint !== ''
            ? h('p', { className: 'dsh-comfyui-empty-hint' },
              stage.cpuHint, ' ',
              h('a', {
                className: 'dsh-comfyui-empty-link',
                href: 'https://docs.comfy.org/installation',
                target: '_blank',
                rel: 'noreferrer',
              }, t('installTorchLink')))
            : null,
          stopped && stage.needDir
            ? h('p', { className: 'dsh-comfyui-empty-hint' },
              t('installHint'), ' ',
              h('a', {
                className: 'dsh-comfyui-empty-link',
                href: 'https://docs.comfy.org/installation',
                target: '_blank',
                rel: 'noreferrer',
              }, t('installLink')))
            : null,
          note === '' ? null : h('code', { className: 'dsh-comfyui-empty-note' }, note),
          typeof stage.log === 'string' && stage.log !== ''
            ? h('code', { className: 'dsh-comfyui-empty-log' }, stage.log)
            : null,
          h('div', { className: 'dsh-comfyui-empty-actions' },
            h('button', {
              className: 'dsh-comfyui-button',
              'data-variant': 'primary',
              type: 'button',
              onClick: stopped ? onRecover : onReload,
              disabled: stopped && stage.canStart && startDisabled,
            }, t(stopped ? (stage.canStart ? 'serverStart' : 'settings') : 'reload')),
          ),
        ),
      )
    }

    const pages = {
      canvas: 'canvas', library: 'local', civitai: 'discoverNav', inputs: 'inputs',
      'latest-run': 'outputs', models: 'models', server: 'settings',
    }
    const symbols = {
      canvas: 'M4 3h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM15 14h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1ZM10 6.5h4a3.5 3.5 0 0 1 3.5 3.5v4',
      library: 'M3 7V5a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Zm0 3h18',
      civitai: 'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0ZM16 8l-2.3 5.7L8 16l2.3-5.7Z',
      inputs: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM3 17l5-5 4 4 4-5 5 5M10 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0Z',
      'latest-run': 'M3 12a9 9 0 1 0 2.6-6.4L3 8m0-5v5h5m4-1v5l3.5 2',
      models: 'M12 2 3 7v10l9 5 9-5V7ZM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5',
      server: 'M3 6h5m4 0h9M3 12h10m4 0h4M3 18h3m4 0h11M12 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm5 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm-7 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
      assistant: 'M5 3.5h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2ZM15 4v16',
      external: 'M14 4h6v6m0-6-9 9m-1-8H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-4',
      back: 'M14.5 5 7.5 12l7 7', right: 'm9 5 7 7-7 7', down: 'm5 9 7 7 7-7',
      send: 'M21 3 3 10.5l7 3.5 3.5 7L21 3Zm0 0L10 14',
      upload: 'M12 16V3M7 8l5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
      search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6',
      clear: 'M6 6l12 12M18 6 6 18', save: 'M4 3h12l5 5v13H3V3Zm4 0v6h8V3M7 21v-8h10v8',
      start: 'M6 4v16l14-8Z', stop: 'M5 5h14v14H5Z',
    }
    /** @param {keyof typeof symbols} name @param {number} [size] */
    function icon(name, size = 17) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d: symbols[name] }))
    }

    /** @param {(key: string) => string} t @param {{nodes: number, links: number}} graph */
    function graphCounts(t, { nodes, links }) {
      return [t(nodes === 1 ? 'oneNode' : 'nodeCount').replace('{{n}}', String(nodes)),
        t(links === 1 ? 'oneLink' : 'linkCount').replace('{{n}}', String(links))].join(' · ')
    }

    /** @param {object} props - the current page, graph, run, and handlers. */
    function TopBar({ stats, syncLabel, syncAt, runText, previewUrl, previewTitle, filesTitle, run, plan, page, canvasButton, assistantOpen, onPage, onCancel, onToggleAssistant, t }) {
      const counts = graphCounts(t, stats)
      const name = typeof stats.name === 'string' ? stats.name : ''
      // Revision stays in the tooltip alongside the synced graph name.
      const statTitle = `${counts} · rev ${stats.revision}`
      const canCancel = run !== null && run !== undefined
        && run.status === 'running'
        && typeof run.promptId === 'string' && run.promptId.length > 0
      return h('header', { className: 'dsh-comfyui-bar' },
        h('div', { className: 'dsh-comfyui-bar-title' },
          h('span', { className: 'dsh-comfyui-bar-mark' }, h(PanelIcon, { size: 22 })),
          h('div', null,
            h('h1', { title: name || undefined }, name || t('title')),
            syncAt > 0 ? h('p', { title: statTitle }, [page === 'canvas' ? (name ? t('title') : '') : t('canvas'), counts, syncLabel].filter(Boolean).join(' · ')) : null,
          ),
        ),
        h('nav', { className: 'dsh-comfyui-nav', 'aria-label': t('title') },
          ...Object.entries(pages).map(([id, key]) => h('button', {
            key: id, type: 'button', 'data-tool': id, ref: id === 'canvas' ? canvasButton : undefined,
            'aria-current': page === id ? 'page' : undefined, title: id === 'civitai' ? t('findOnline') : id === 'canvas' ? `${t(key)} · Esc` : t(key),
            onClick: () => onPage(id),
          }, icon(/** @type {keyof typeof pages} */ (id)), h('span', null, t(key)))),
        ),
        h('div', { className: 'dsh-comfyui-bar-controls' },
          h('div', { className: 'dsh-comfyui-status', title: plan.chipTitle },
            h('span', { className: 'dsh-comfyui-state-chip', 'data-tone': plan.tone },
              h('span', { className: 'dsh-comfyui-dot', 'data-status': plan.tone, 'aria-hidden': 'true' }),
              h('span', { className: 'dsh-comfyui-state' }, plan.label),
            ),
            runText === '' ? null : h('span', {
              className: 'dsh-comfyui-run',
              'data-tone': run?.status === 'error' || run?.cancel === 'failed' ? 'error' : undefined,
              title: filesTitle === '' ? runText : filesTitle,
            }, runText),
            previewUrl ? h('button', {
              type: 'button', className: 'dsh-comfyui-preview-link', 'aria-label': t('outputs'),
              title: previewTitle || t('outputs'), onClick: () => onPage('latest-run'),
            }, h('img', { className: 'dsh-comfyui-preview', src: previewUrl, alt: '', title: previewTitle })) : null,
          ),
          canCancel ? h('button', {
            className: 'dsh-comfyui-button', 'data-action': 'cancel', type: 'button',
            disabled: run.cancel === 'busy', onClick: onCancel,
          }, cancelLabel(run, t)) : null,
        ),
        h('button', {
          type: 'button',
          className: 'dsh-comfyui-button dsh-comfyui-assistant-toggle',
          'data-active': assistantOpen ? 'true' : 'false',
          'aria-controls': DOCK_ID,
          'aria-expanded': assistantOpen,
          'aria-label': t('assistant'),
          title: t('assistant'),
          onClick: onToggleAssistant,
        }, icon('assistant', 19)),
        // The browser check reads these attributes without parsing localized text.
        h('span', {
          className: 'dsh-comfyui-stats dsh-comfyui-visually-hidden',
          'aria-hidden': 'true',
          title: statTitle,
          'data-workflow-name': name,
          'data-nodes': String(stats.nodes),
          'data-links': String(stats.links),
          'data-revision': String(stats.revision),
          'data-tabs': String(stats.tabs ?? 0),
          'data-synced': String(syncAt),
        }),
      )
    }

    /** One request at a time per mounted browser. A newer query supersedes the previous response. */
    function useLibraryTask(t) {
      const pending = useRef(null)
      const [busy, setBusy] = useState('')
      const [error, setError] = useState('')
      useEffect(() => () => pending.current?.abort(), [])
      const run = async (operation, label = 'waitingLibrary') => {
        pending.current?.abort()
        const controller = new AbortController()
        pending.current = controller
        setBusy(label)
        setError('')
        try { await operation(controller.signal) } catch (failure) {
          if (controller.signal.aborted) return
          const message = failure instanceof Error ? failure.message : String(failure)
          const key = /CIVITAI_API_KEY/.test(message) ? 'loginDownload'
            : /Workflow already exists/.test(message) ? 'duplicateWorkflow'
              : /^(Invalid workflow filename|name (must|is required))/.test(message) ? 'invalidName'
                : /12 MB|20 MB/.test(message) ? 'fileLimit'
                  : /workflow JSON|end of central directory/i.test(message) ? 'invalidGraph'
                    : /fetch failed|Failed to fetch|timed out|^(?:ComfyUI )?HTTP 50[234]$/i.test(message) ? 'offlineLibrary' : null
          setError(key ? t(key) : message)
        } finally {
          if (!controller.signal.aborted) setBusy('')
        }
      }
      const feedback = error ? h('div', { className: 'dsh-comfyui-sheet-message', role: 'alert' }, error)
        : busy ? h('div', { className: 'dsh-comfyui-sheet-hint', role: 'status' }, t(busy)) : null
      return { run, busy: !!busy, feedback, error, setError }
    }

    /** @param {string} sessionId @param {Record<string, any>} args @param {AbortSignal} signal @param {File} [file] */
    async function libraryRequest(sessionId, args, signal, file) {
      const query = file ? `?${new URLSearchParams({ file: file.name, action: args.action })}` : ''
      const response = await fetch(`/api/comfyui/library${query}`, {
        method: 'POST', signal: AbortSignal.any([signal, AbortSignal.timeout(45_000)]),
        headers: { 'Content-Type': file ? 'application/octet-stream' : 'application/json' },
        body: file ?? JSON.stringify({ sessionId, ...args }),
      })
      const data = await response.json().catch(() => null)
      signal.throwIfAborted()
      if (!response.ok || !data) throw new Error(data?.error ?? `HTTP ${response.status}`)
      return data
    }

    function libraryButton(label, onClick, disabled = false, primary = false) {
      return h('button', { type: 'button', className: 'dsh-comfyui-button', disabled, 'data-primary': primary, onClick }, label)
    }

    function FilePicker({ label, images, onFile, busy, primary = true }) {
      const ref = useRef(null)
      return h(React.Fragment, null,
        h('input', { type: 'file', hidden: true, ref, accept: images ? '.png,.jpg,.jpeg,.webp' : '.json,.zip',
          onChange: event => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) onFile(file)
          },
        }), h('button', { type: 'button', className: 'dsh-comfyui-button', 'data-primary': primary,
          onClick: () => ref.current?.click(), disabled: busy }, icon('upload'), label),
      )
    }

    /** Only explicit clicks place a quoted, bounded summary in the editable draft. */
    function dependencyDraft(t, entry, dependencies) {
      const details = {
        workflow: entry.name, versionId: entry.versionId,
        missingNodes: [...new Set(dependencies.missingNodes.map(node => node.type))].slice(0, 20),
        missingModels: [...new Set(dependencies.missingModels.map(item => item.value))].slice(0, 20),
        unverified: dependencies.unverified.length,
      }
      return `${t('draftCheck')}\n${JSON.stringify(details).slice(0, 3000)}`
    }

    /** Show the checked graph, including the selected member in multi-workflow archives. */
    function WorkflowPreview({ t, sessionId, selection, onBack, onOpen, onSaved, onDraft }) {
      const { run, busy, feedback, setError } = useLibraryTask(t)
      const [index, setIndex] = useState(0)
      const [report, setReport] = useState(null)
      const [saved, setSaved] = useState('')
      const [name, setName] = useState('')
      const entry = selection.files[index]
      const check = () => run(async signal => {
        const result = await libraryRequest(sessionId, { action: 'preview', workflow: entry.workflow, name: entry.name }, signal)
        setReport(result)
      }, 'checkingLibrary')
      useEffect(() => {
        const base = entry.workflow && !selection.canvas ? entry.name.split('/').pop().replace(/\.json$/i, '') : entry.name
        setName(!entry.workflow || (selection.canvas && selection.named) ? `${base} (2)` : base)
        setSaved('')
        setReport(null)
        void check()
      }, [entry])
      const save = () => run(async signal => {
        const result = await libraryRequest(sessionId, { action: 'save', name, workflow: report.workflow }, signal)
        setSaved(result.name)
        onSaved()
      }, 'savingWorkflow')
      const open = (copy = false) => run(async signal => {
        const file = saved || (entry.workflow ? null : entry.name)
        if (file) {
          const current = await libraryRequest(sessionId, { action: 'preview', name: file }, signal)
          if (JSON.stringify(current.workflow) !== JSON.stringify(report.workflow)) {
            setReport(current)
            setError(t('workflowChanged'))
            return
          }
        }
        const label = copy ? `${file.split('/').pop()} (${t('copyLabel')})` : name.trim()
        await onOpen(report.workflow, file, { label, copy })
      }, 'openingLibrary')
      const deps = report?.dependencies
      const types = deps && [...new Set(deps.missingNodes.map(item => item.type))]
      return h(React.Fragment, null,
        h('div', { className: 'dsh-comfyui-library-row' },
          h('button', { type: 'button', autoFocus: true, 'data-back': true, className: 'dsh-comfyui-button', onClick: onBack, disabled: busy && !!report }, icon('back'), t('backList')),
          selection.files.length > 1 ? h('select', { 'aria-label': t('chooseEntry'), value: index,
            onChange: e => { setReport(null); setIndex(Number(e.target.value)) }, disabled: busy },
          selection.files.map((item, i) => h('option', { key: i, value: i }, item.name))) : null,
        ),
        pageHeading(entry.name, t('checkTitle')),
        feedback,
        !report ? (busy ? null : libraryButton(t('retry'), check)) : h(React.Fragment, null,
          h('div', { className: 'dsh-comfyui-library-list' },
            h('div', { className: 'dsh-comfyui-library-result', 'data-status': deps.status },
              h('strong', null, t(deps.status === 'clear' ? 'checkClear' : deps.status === 'missing' ? 'checkMissing' : 'checkUnknown')),
              h('p', null, graphCounts(t, report)),
              deps.status === 'clear' ? null : libraryButton(t('askLibrary'), () => onDraft(dependencyDraft(t, entry, deps))),
              types.length ? h('p', null, t('missingTypes'), ' · ', types.join(', ')) : null,
              ...deps.missingModels.map(item => h('div', { key: `${item.nodeId}-${item.input}` },
                t('missingFiles'), ` · #${item.nodeId} ${item.value}`,
                item.candidates.length ? h('details', { open: deps.missingModels.length === 1 }, h('summary', null, t('installedOptions')), item.candidates.join(', ')) : null)),
              deps.unverified.length ? h('details', null, h('summary', null, `${t('unchecked')} (${deps.unverified.length})`),
                deps.unverified.map((item, i) => h('p', { key: i }, [item.type, item.input, item.reason].filter(Boolean).join(' · ')))) : null,
            ),
            h('p', { className: 'dsh-comfyui-sheet-hint' }, t(selection.canvas || !entry.workflow ? 'canvasHint' : 'reviewHint')),
          ),
          h('div', { className: 'dsh-comfyui-library-row' },
            saved ? h('strong', { className: 'dsh-comfyui-sheet-saved', role: 'status' }, t('savedWorkflow'), ` · workflows/${saved}.json`) : h(React.Fragment, null,
              h('label', { className: 'dsh-comfyui-sheet-hint', htmlFor: 'dsh-comfyui-filename' }, t('fileName')),
              h('input', { id: 'dsh-comfyui-filename', placeholder: t('fileName'), value: name, disabled: busy, onChange: event => setName(event.target.value) }),
              libraryButton(t('saveWorkflow'), save, busy || !name.trim(), !!entry.workflow),
            ),
            !selection.canvas && (saved || !entry.workflow) ? libraryButton(t('openCopy'), () => open(true), busy) : null,
            selection.canvas ? null : libraryButton(t('openWorkflow'), () => open(), busy, !!saved || !entry.workflow),
          ),
        ),
      )
    }

    function WorkflowBrowser({ t, sessionId, online, onOpen, onSaved, readCanvas, canvasName, onDraft, discovery, heading, previewRef }) {
      const { run, busy, feedback, error, setError } = useLibraryTask(t)
      const invalid = error === t('duplicateWorkflow') || error === t('invalidName')
      // Retain public search results when comparing a workflow with installed models.
      const previous = online ? discovery.current : null
      const [query, setQuery] = useState(previous?.query ?? '')
      const [sort, setSort] = useState(previous?.sort ?? 'Most Downloaded')
      const [result, setResult] = useState(previous?.result ?? null)
      const [selection, setSelection] = useState(null)
      const [saveTarget, setSaveTarget] = useState(null)
      const [savedName, setSavedName] = useState('')
      useLayoutEffect(() => {
        previewRef.current = selection !== null || saveTarget !== null
        return () => { previewRef.current = false }
      }, [previewRef, selection, saveTarget])
      const list = useRef(null)
      const scroll = useRef(previous?.scroll ?? 0)
      useLayoutEffect(() => () => {
        if (online) discovery.current = { query, sort, result, scroll: selection ? scroll.current : list.current?.scrollTop }
      }, [online, query, sort, result, selection])
      const trigger = useRef(null)
      const saveButton = useRef(null)
      const restoreSaveFocus = useRef(false)
      useLayoutEffect(() => {
        if (busy || saveTarget || !restoreSaveFocus.current) return
        restoreSaveFocus.current = false
        const target = trigger.current?.isConnected ? trigger.current : saveButton.current
        target?.focus({ preventScroll: true })
      }, [busy, saveTarget])
      const request = (args, signal, file = undefined) => libraryRequest(sessionId, args, signal, file)
      const startSave = (legacy = '') => {
        trigger.current = document.activeElement
        setError('')
        setSavedName('')
        setSaveTarget({ legacy, name: legacy || (canvasName ? `${canvasName} (2)` : '') })
      }
      const endSave = () => {
        setError('')
        setSaveTarget(null)
        restoreSaveFocus.current = true
      }
      const saveFile = event => {
        event.preventDefault()
        if (busy || invalid || !saveTarget.name.trim()) return
        void run(async signal => {
          const { name, legacy } = saveTarget
          const workflow = legacy ? (await request({ action: 'legacy', name: legacy }, signal)).workflow : readCanvas()
          const file = await request({ action: 'save', name, workflow }, signal)
          setSavedName(file.name)
          endSave()
          onSaved()
          void search()
        }, 'savingWorkflow')
      }
      const exportLegacy = name => run(async signal => {
        const { workflow } = await request({ action: 'legacy', name }, signal)
        const link = document.createElement('a')
        link.download = `${name.replace(/\.json$/i, '')}.json`
        link.href = URL.createObjectURL(new Blob([JSON.stringify(workflow, null, 2)], { type: 'application/json' }))
        link.click()
        setTimeout(() => URL.revokeObjectURL(link.href), 1000)
      })
      const search = (next = false, order = sort) => run(async signal => {
        // A cursor belongs to one successful search. A failed replacement
        // leaves the new filters in place with a retry, never stale cards.
        if (online && !next) setResult(null)
        const term = next ? result.query : query
        const data = await request(online ? { action: 'search', query: term, sort: order, cursor: next ? result.nextCursor : '' } : { action: 'local' }, signal)
        setResult({ ...data, query: term, items: next ? [...result.items, ...data.items] : data.items })
        if (!next && list.current) list.current.scrollTop = 0
      })
      // Disable the preview actions before the first paint while the list loads.
      useLayoutEffect(() => { if (!result) void search() }, [])
      const choose = (loadFiles, canvas = false) => {
        trigger.current = document.activeElement
        setSavedName('')
        void run(async signal => {
          const files = await loadFiles(signal)
          signal.throwIfAborted()
          scroll.current = list.current?.scrollTop ?? 0
          setSelection({ files, canvas, named: !!canvasName })
        })
      }
      useLayoutEffect(() => {
        if (selection || !list.current) return
        list.current.scrollTop = scroll.current
        trigger.current?.focus?.({ preventScroll: true })
      }, [selection])
      const items = result?.items ?? []
      const term = query.trim().toLowerCase()
      const rows = online ? items : items.filter(item => item.name.toLowerCase().includes(term))
      const pick = file => {
        if (file.size > 12_000_000) return setError(t('fileLimit'))
        choose(async signal => (await request({ action: 'file' }, signal, file)).files)
      }
      return h(React.Fragment, null,
        h('div', { style: { display: selection ? 'none' : 'contents' } },
          heading,
          saveTarget ? h('form', { key: 'save', className: 'dsh-comfyui-library-row dsh-comfyui-callout', onSubmit: saveFile },
            h('label', { htmlFor: 'dsh-comfyui-save-name' }, saveTarget.legacy ? t('legacyCopy') : t('saveCanvas')),
            h('input', { id: 'dsh-comfyui-save-name', autoFocus: true, value: saveTarget.name, placeholder: t('fileName'), disabled: busy,
              'aria-invalid': invalid, 'aria-describedby': invalid ? 'dsh-comfyui-save-error' : undefined,
              onFocus: e => e.target.select(), onChange: e => { setError(''); setSaveTarget({ ...saveTarget, name: e.target.value }) } }),
            h('button', { type: 'button', className: 'dsh-comfyui-button', 'data-back': true, onClick: endSave, disabled: busy }, t('confirmCancel')),
            h('button', { type: 'submit', className: 'dsh-comfyui-button', 'data-primary': true, disabled: busy || invalid || !saveTarget.name.trim() }, icon('save'), t('saveWorkflow')),
            invalid && h('div', { className: 'dsh-comfyui-sheet-message', id: 'dsh-comfyui-save-error', role: 'alert' }, error),
          ) : h('form', { key: 'search', className: 'dsh-comfyui-library-row', onSubmit: e => { e.preventDefault(); void search() } },
            h('input', { type: 'search', value: query, maxLength: 120, placeholder: t(online ? 'findOnline' : 'findLocal'),
              'aria-label': t(online ? 'findOnline' : 'findLocal'), onChange: e => setQuery(e.target.value) }),
            online ? h(React.Fragment, null,
              h('select', { 'aria-label': t('sortBy'), value: sort, onChange: e => { setSort(e.target.value); void search(false, e.target.value) } },
                ...[['Most Downloaded', 'byDownloads'], ['Highest Rated', 'byRating'], ['Newest', 'byDate']].map(([value, label]) => h('option', { key: value, value }, t(label)))),
              h('button', { className: 'dsh-comfyui-button', type: 'submit' }, icon('search'), t('search')),
            ) : h('button', { className: 'dsh-comfyui-button', type: 'button', 'data-check-canvas': true, disabled: busy,
              onClick: () => choose(() => [{ name: canvasName || t('title'), workflow: readCanvas() }], true),
            }, icon('canvas'), t('checkCanvas')),
            h(FilePicker, { label: t('selectFile'), images: false, onFile: pick, busy, primary: online }),
            !online && h('button', { type: 'button', className: 'dsh-comfyui-button', 'data-primary': true, 'data-save-canvas': true,
              ref: saveButton, disabled: busy, onClick: () => startSave() }, icon('save'), t('saveCanvas')),
          ),
          saveTarget && invalid ? null : feedback,
          savedName && h('span', { className: 'dsh-comfyui-sheet-saved', role: 'status' }, `${t('savedWorkflow')} · workflows/${savedName}.json`),
          result?.warning ? h('p', { className: 'dsh-comfyui-sheet-hint' }, t('localWarning')) : null,
          result?.legacyWarning && h('p', { className: 'dsh-comfyui-sheet-hint' }, t('legacyUnavailable')),
          (!result || result.warning || result.legacyWarning) && !busy ? libraryButton(t('retry'), () => search()) : null,
          h('div', { ref: list, className: 'dsh-comfyui-library-list', 'data-kind': online ? 'search' : 'local', inert: saveTarget ? 'inert' : undefined },
            !online && result?.legacy?.length > 0 && h('details', { className: 'dsh-comfyui-legacy dsh-comfyui-callout' },
              h('summary', null, `${t('legacyTitle')} · ${result.legacy.length}`),
              h('p', { className: 'dsh-comfyui-sheet-hint' }, t('legacyHint')),
              ...result.legacy.map(({ name }) => h('div', { className: 'dsh-comfyui-library-row', key: name },
                h('strong', null, name), libraryButton(t('checkFlow'), () => choose(async signal => [await request({ action: 'legacy', name }, signal)]), busy),
                libraryButton(t('legacyExport'), () => exportLegacy(name), busy),
                libraryButton(t('legacyCopy'), () => startSave(name), busy)))),
            result && !result.warning && !rows.length && !busy ? h('p', { className: 'dsh-comfyui-sheet-hint' }, t(!online && !query ? 'emptyLocal' : 'noMatches')) : null,
            ...rows.map((item, index) => {
              if (!online) return h('article', { key: item.name, className: 'dsh-comfyui-library-item', 'data-recent': savedName === item.name ? '' : undefined },
                h('div', null, h('strong', { title: item.name }, item.name)),
                libraryButton(t('checkFlow'), () => choose(() => [item]), busy),
              )
              const supported = item.format && item.sizeKB * 1024 <= 12_000_000
              const info = [item.author, item.base, item.format]
              return h('article', { key: `${index}-${item.versionId ?? item.name}`, className: 'dsh-comfyui-library-item' },
                h('span', { className: 'dsh-comfyui-art', 'aria-hidden': true }, icon('canvas', 36),
                  item.thumbnail ? h('img', { src: item.thumbnail, alt: '', loading: 'lazy', referrerPolicy: 'no-referrer', crossOrigin: 'anonymous', onError: e => { e.target.hidden = true } }) : null),
                h('div', null, h('strong', { title: item.name }, item.name),
                  h('span', { className: 'dsh-comfyui-sheet-hint' }, info.filter(Boolean).join(' · ')),
                  h('span', { className: 'dsh-comfyui-sheet-hint' }, `${item.downloads.toLocaleString()} ${t('downloads')} · ${item.likes.toLocaleString()} ${t('likes')}`),
                  h('div', { className: 'dsh-comfyui-library-row' },
                    supported ? libraryButton(t('checkFlow'), () => choose(async signal => (await request({ action: 'download', versionId: item.versionId }, signal)).files.map(file => ({ ...file, versionId: item.versionId }))), busy)
                      : h('span', { className: 'dsh-comfyui-sheet-hint' }, t(item.format ? 'tooLarge' : 'sourceOnly')),
                    h('a', { href: item.url, target: '_blank', rel: 'noopener noreferrer' }, t('sourcePage'), icon('external', 14)),
                  ),
                ),
              )
            }),
            result?.nextCursor ? libraryButton(t('moreResults'), () => search(true), busy) : null,
          ),
        ),
        selection ? h(WorkflowPreview, { t, sessionId, selection, onBack: () => setSelection(null), onOpen, onDraft,
          onSaved: () => { onSaved(); if (!online) void search() },
        }) : null,
      )
    }

    function ResourceBrowser({ t, sessionId, images, addImage, onDraft }) {
      const { run, busy, feedback, setError } = useLibraryTask(t)
      const [query, setQuery] = useState('')
      const [folder, setFolder] = useState(undefined)
      const [categories, setCategories] = useState(null)
      const [data, setData] = useState(null)
      const [notice, setNotice] = useState('')
      const [uploads, setUploads] = useState([])
      const uploaded = uploads[0]
      const results = useRef(null)
      useLayoutEffect(() => {
        if (results.current) results.current.scrollTop = 0
      }, [uploads, data?.query])
      const search = (target = folder, next = false, term = next ? data.query : query, keepNotice = false) => run(async signal => {
        if (!next) {
          if (!keepNotice) setNotice('')
          setFolder(target)
          setData(null)
        }
        const page = await libraryRequest(sessionId, { action: images ? 'inputs' : 'models', folder: target, query: term, offset: next ? data.nextOffset : 0 }, signal)
        if (!images) {
          setCategories(page.categories)
          setFolder(page.folder)
        }
        setData({ ...page, query: term, items: next ? [...new Set([...data.items, ...page.items])] : page.items })
      })
      useEffect(() => { void search() }, [])
      const clear = () => { setQuery(''); void search(folder, false, '', !!uploaded) }
      const pinned = data ? uploads.filter(name => name.toLowerCase().includes(data.query.trim().toLowerCase())) : []
      const rows = pinned.length ? [...new Set([...pinned, ...data.items])] : data?.items
      const upload = file => {
        setNotice('')
        if (!/\.(png|jpe?g|webp)$/i.test(file.name)) return setError(t('imageFormat'))
        if (file.size > 20 * 1024 * 1024) return setError(t('fileLimit'))
        void run(async signal => {
          const { input } = await libraryRequest(sessionId, { action: 'upload' }, signal, file)
          // Pin the server's final filename independently of the paginated results.
          setUploads(previous => [input, ...previous.filter(name => name !== input)])
          setNotice(`${t('uploaded')} · ${input}`)
          if (!data) setData({ query, items: [], nextOffset: null })
        })
      }
      return h(React.Fragment, null,
        h('form', { className: 'dsh-comfyui-library-row', onSubmit: event => { event.preventDefault(); void search() } },
          categories ? h('select', { value: folder, 'aria-label': t('pickFolder'), onChange: event => { void search(event.target.value) } },
            categories.map(name => h('option', { key: name, value: name }, name))) : null,
          h('div', { className: 'dsh-comfyui-filter' },
            h('input', { type: 'search', value: query, maxLength: 120, placeholder: t('filterFiles'), 'aria-label': t('filterFiles'),
              onChange: event => setQuery(event.target.value) }),
            (query || data?.query) && h('button', { type: 'button', title: t('clearFilter'), 'aria-label': t('clearFilter'), disabled: busy,
              onClick: event => { event.currentTarget.previousElementSibling.focus(); clear() } }, icon('clear', 16))),
          h('button', { className: 'dsh-comfyui-button', type: 'submit', disabled: busy, 'data-primary': !images }, icon('search'), t('search')),
          images ? h(FilePicker, { images, busy, label: t('uploadInput'), onFile: upload }) : null,
        ),
        feedback, notice ? h('div', { role: 'status', className: 'dsh-comfyui-library-row' },
          h('span', { className: 'dsh-comfyui-sheet-saved' }, notice),
          data && uploaded && !pinned.includes(uploaded) ? h(React.Fragment, null,
            h('span', { className: 'dsh-comfyui-sheet-hint' }, t('hiddenInput')), libraryButton(t('showInput'), clear, busy)) : null) : null,
        !busy && !data && feedback ? libraryButton(t('retry'), () => search()) : null,
        data && !rows.length && !busy ? h('p', { className: 'dsh-comfyui-sheet-hint' }, t(data.query.trim() ? 'noMatches' : images ? 'emptyInputs' : 'emptyModels')) : null,
        h('div', { ref: results, className: 'dsh-comfyui-library-list', 'data-kind': images ? 'inputs' : 'models' },
          rows?.map(name => h('article', { className: 'dsh-comfyui-library-item', key: name, 'data-recent': notice && name === uploaded ? '' : undefined },
            images ? h('img', { src: `${PANEL_URL}view?${new URLSearchParams({ type: 'input', filename: name, preview: 'webp' })}`, loading: 'lazy', alt: '' }) : null,
            images ? null : h('span', { className: 'dsh-comfyui-art' }, icon('models', 20)),
            h('div', null, h('strong', null, name)),
            images ? null : libraryButton(t('askLibrary'), () => onDraft(`${t('draftModel')} ${JSON.stringify({ folder: data.folder, name })}`)),
            images ? libraryButton(t('addImage'), () => run(() => addImage(name)), busy)
              : libraryButton(t('copyName'), async () => {
                if (await copyText(name)) setNotice(`${t('copied')} · ${name}`)
                else setError(t('copyFailed'))
              }),
          )),
          data?.nextOffset != null ? libraryButton(t('moreResults'), () => search(folder, true), busy) : null,
        ),
      )
    }

    /** Shared page headings keep the search controls and status messages in the same place. */
    function pageHeading(title, subtitle = '', actions = null) {
      return h('header', { className: 'dsh-comfyui-page-head' },
        h('div', null, h('h2', null, title), subtitle ? h('p', null, subtitle) : null), actions)
    }

    function LibraryPage({ page, t, sessionId, onOpen, onSaved, readCanvas, addImage, canvasName, onDraft, onDiscover, discovery, previewRef }) {
      const [title, hint] = {
        inputs: ['inputTitle', 'inputHint'], models: ['modelTitle', 'modelHint'],
        civitai: ['findFlows', 'discover'], library: ['myFlows', 'localFolder'],
      }[page]
      const heading = pageHeading(t(title), hint && t(hint), page === 'library' ? h('button', {
        className: 'dsh-comfyui-button', type: 'button', onClick: onDiscover,
      }, icon('civitai'), t('exploreCivitai')) : null)
      return h('section', { className: 'dsh-comfyui-page dsh-comfyui-library', 'aria-label': t(title) },
        ['inputs', 'models'].includes(page)
          ? h(React.Fragment, null, heading, h(ResourceBrowser, { t, sessionId, images: page === 'inputs', addImage, onDraft }))
          : h(WorkflowBrowser, { t, sessionId, online: page === 'civitai', readCanvas, onOpen, onSaved, canvasName, onDraft, discovery, heading, previewRef }),
      )
    }

    /** Refresh files saved through userdata without reloading the editor or its tabs.
     * @param {any} app */
    async function refreshWorkflowFiles(app) {
      await app?.extensionManager?.workflow?.syncWorkflows?.()
    }

    /**
     * A non-empty workflow name relative to `workflows/`, or null.
     * @param {string | null | undefined} name
     * @returns {string | null}
     */
    function workflowKey(name) {
      if (typeof name !== 'string') return null
      const key = name.trim()
      return key.length > 0 ? key : null
    }

    /**
     * A stem safe to hand to `createNewTemporary`.
     *
     * The helper builds `workflows/<stem>.json` itself and uniquifies it.
     * A placeholder, or a stem that could leave that directory, is refused
     * so the panel does not invent a path on a store entry.
     * @param {string | null | undefined} label
     * @returns {string | null}
     */
    function importStem(label) {
      if (typeof label !== 'string') return null
      const stem = label.trim().replace(/\\/g, '/').replace(/\.json$/i, '')
      if (stem.length === 0 || stem.startsWith('/') || stem.endsWith('/') || stem.split('/').includes('..')) return null
      const parts = stem.split('/')
      if (parts.some(part => part.length === 0 || /[:*?"<>|]/.test(part) || UNSAVED_WORKFLOW.test(part))) return null
      return stem
    }

    /**
     * The temporary workflow `createNewTemporary` registered, or null.
     *
     * Null tells `loadGraphData` to open an unnamed temporary. The panel does
     * not rewrite `path` or `filename`; those are the store's keys.
     * @param {any} app - the editor's `comfyAPI.app.app`.
     * @param {string | null | undefined} label - the import or copy name.
     * @param {any} workflow - the graph the new tab will show.
     * @returns {any | null}
     */
    function temporaryLoadTarget(app, label, workflow) {
      const stem = importStem(label)
      const manager = app?.extensionManager?.workflow
      if (stem === null || typeof manager?.createNewTemporary !== 'function') return null
      try {
        const created = manager.createNewTemporary(`${stem}.json`, structuredClone(workflow))
        if (created != null && typeof created.path === 'string' && created.path.startsWith('workflows/')) return created
      } catch {
        // An unnamed temporary is safer than a path the helper refused.
      }
      return null
    }

    /**
     * Open a graph the user already checked.
     *
     * A file name reuses the open tab for `workflows/<name>.json`. A modified
     * tab keeps its draft and is only brought forward. Other drafts stay open.
     * `copy`, or a missing file name, opens a new temporary tab instead and
     * names it from `label` without taking over a file that already has that path.
     * The caller returns to the canvas after this resolves.
     * @param {any} app - the editor's `comfyAPI.app.app`.
     * @param {any} workflow - a serialized UI workflow.
     * @param {{ name?: string | null, label?: string | null, copy?: boolean, sync: () => Promise<boolean>, failure: string }} options
     *   `sync` reports whether the Host accepted the graph. `failure` is thrown
     *   when the editor cannot show the tab this open asked for.
     * @returns {Promise<{ path: string, name: string | null, reused: boolean, preserved: boolean }>}
     *   the tab now showing. `preserved` means a modified draft was not replaced.
     */
    async function openCheckedWorkflow(app, workflow, { name = null, label = null, copy = false, sync, failure }) {
      const manager = app?.extensionManager?.workflow
      if (!manager?.openWorkflows || typeof manager.isActive !== 'function') throw new Error(failure)
      const fileName = copy ? null : workflowKey(name)
      if (fileName && !fileWorkflow(app, fileName)) await refreshWorkflowFiles(app)
      // An edit the change tracker has not seen yet still counts as a draft.
      captureEditorState(app)
      const before = readTabs(app)
      const wanted = fileName === null ? null : `workflows/${fileName}.json`
      const open = wanted === null ? null : openTabEntries(app).find(tab => tab.path === wanted) ?? null
      let reused = false
      let preserved = false
      /** @type {any} */
      let target = null
      if (open !== null && fileName !== null) {
        reused = true
        target = open
        if (open.isModified === true) {
          preserved = true
          if (manager.isActive(open) !== true) await activateTab(app, open)
        } else {
          await applyWorkflowGraph(app, structuredClone(workflow), open)
        }
      } else if (fileName !== null) {
        const indexed = fileWorkflow(app, fileName)
        if (indexed == null) throw new Error(failure)
        target = indexed
        await applyWorkflowGraph(app, structuredClone(workflow), indexed)
      } else {
        target = temporaryLoadTarget(app, label, workflow)
        await applyWorkflowGraph(app, structuredClone(workflow), target)
      }
      const after = readTabs(app)
      const active = after.find(tab => tab.active)
      if (active === undefined) throw new Error(failure)
      if (before.some(old => !after.some(tab => tab.path === old.path))) throw new Error(failure)
      if (fileName !== null) {
        if (active.path !== wanted) throw new Error(failure)
      } else if (before.some(tab => tab.path === active.path)) {
        throw new Error(failure)
      } else if (target != null && active.path !== target.path) {
        throw new Error(failure)
      }
      await frameLoadedGraph(app).catch(() => {})
      if (!await sync()) throw new Error('The workflow opened, but the Host did not confirm the graph. Check the canvas before retrying.')
      return { path: active.path, name: workflowNameFromEditor(app), reused, preserved }
    }

    /**
     * Open an explicit temporary copy.
     *
     * The label names the new tab. It never selects a file that is already
     * open, and a draft stays where it is.
     * @param {any} app - the editor's `comfyAPI.app.app`.
     * @param {any} workflow - a serialized UI workflow.
     * @param {() => Promise<boolean>} sync - whether the Host accepted the graph.
     * @param {string} failure - thrown when the new tab cannot be proved.
     * @param {string | null} [label] - the copy's name, without taking over a file path.
     * @returns {Promise<{ path: string, name: string | null, reused: boolean, preserved: boolean }>}
     */
    async function openLibraryCopy(app, workflow, sync, failure, label = null) {
      return openCheckedWorkflow(app, workflow, { label, copy: true, sync, failure })
    }

    /**
     * @param {{run: any, runs?: {promptId: string, submittedAt?: number}[], t: (key: string) => string, promptId?: string, onSelect?: (id: string) => void, onMore?: (offset: number) => void, onReuse?: (id: string) => void, onCanvas?: () => void, busy?: boolean, readFailed?: boolean}} props - the selected run and its siblings.
     */
    function RunSummary(props) {
      const { run, t, onSelect = () => {}, onMore = () => {} } = props
      if (run === null) return h('div', { className: 'dsh-comfyui-run-empty' },
        h('p', { className: 'dsh-comfyui-sheet-hint', role: 'status' }, t('runEmpty')),
        libraryButton(t('runCanvas'), props.onCanvas, false, true))
      const status = {
        queued: 'queued', running: 'runActive', success: 'runCompleted', completed: 'runCompleted',
        error: 'runFailed', interrupted: 'runInterrupted', cancelled: 'runCancelled', lost: 'runLost', unknown: 'runChecking',
      }
      const observation = { unreachable: 'runUnreachable', missing: 'runMissing' }
      const node = run.node == null ? '' : t('runNode').replace('{{node}}', String(run.node))
      const progress = run.status === 'running' ? runLabel(run, t) : run.status === 'error' ? node : ''
      const notice = Object.hasOwn(observation, run.observation) ? t(observation[run.observation]) : ''
      const listed = Array.isArray(props.runs) ? props.runs : []
      const latest = listed[0]?.promptId
      const selected = (props.promptId ?? run.promptId) || latest || run.promptId
      // A pinned run can age out of the ten most recent submissions.
      const choices = listed.some(item => item.promptId === selected) ? listed : [...listed, { promptId: selected, submittedAt: run.startedAt }]
      const history = h('div', { className: 'dsh-comfyui-run-list' },
        h('select', {
          className: 'dsh-comfyui-input', 'aria-label': t('runHistory'), value: selected, disabled: choices.length === 1,
          onChange: event => onSelect(event.target.value === latest ? '' : event.target.value),
        }, choices.map(item => {
          const time = item.submittedAt != null && new Date(item.submittedAt).toLocaleString(undefined, { hour12: false })
          return h('option', { key: item.promptId, value: item.promptId, title: item.promptId },
            [time, item.promptId.slice(0, 8)].filter(Boolean).join(' · '))
        })),
        selected === latest ? h('span', { className: 'dsh-comfyui-sheet-hint' }, t('runFollowing'))
          : libraryButton(t('runLatest'), () => onSelect('')),
      )
      // Keep the chooser usable on a failed switch without labeling old images as the new run.
      if (selected !== run.promptId) return h('div', { className: 'dsh-comfyui-sheet-body' }, history,
        props.readFailed ? null : h('span', { className: 'dsh-comfyui-sheet-hint', role: 'status' }, t('runLoading')))
      const items = Array.isArray(run.items) ? run.items : []
      return h('div', { className: 'dsh-comfyui-sheet-body' },
        history,
        h('strong', { className: 'dsh-comfyui-run-result', role: 'status', 'data-status': run.status },
          t(Object.hasOwn(status, run.status) ? status[run.status] : 'runUnknown')),
        notice === '' ? null : h('span', { className: 'dsh-comfyui-sheet-hint' }, notice),
        progress === '' ? null : h('span', { className: 'dsh-comfyui-sheet-hint' }, progress),
        run.error == null ? null : h('div', { className: 'dsh-comfyui-sheet-message' }, run.error),
        items.length > 0 ? h('ul', { className: 'dsh-comfyui-run-images' }, items.map(item => {
          const url = `${PANEL_URL}view?${new URLSearchParams({ filename: item.filename, subfolder: item.subfolder, type: 'output' })}`
          return h('li', { key: item.id }, h('a', {
            className: 'dsh-comfyui-run-image', href: url, download: item.filename,
            'aria-label': t('runDownload').replace('{{filename}}', () => item.filename),
          },
            item.kind === 'video' ? null : h('img', { src: `${url}&preview=webp`, alt: '', loading: 'lazy', onError: event => { event.currentTarget.hidden = true } }),
            h('span', { className: 'dsh-comfyui-run-file' },
              h('span', { title: item.filename }, item.filename),
              h('span', { className: 'dsh-comfyui-sheet-hint' }, t('download')),
            ),
          ), props.onReuse && /\.(png|jpe?g|webp)$/i.test(item.filename) ? h('button', {
            className: 'dsh-comfyui-button dsh-comfyui-reuse', type: 'button', disabled: props.busy,
            onClick: () => props.onReuse(item.id),
          }, t('copyInput')) : null)
        })) : (run.status === 'completed' && !run.offset ? h('span', { className: 'dsh-comfyui-sheet-hint' }, t('runNoImages')) : null),
        run.previousOffset == null ? null : libraryButton(t('runPrevious'), () => onMore(run.previousOffset)),
        run.nextOffset == null ? null : libraryButton(t('runMore'), () => onMore(run.nextOffset)),
        h('code', { className: 'dsh-comfyui-run-id', title: 'prompt_id' }, run.promptId),
      )
    }

    /** @param {{sessionId: string, t: (key: string) => string, onCanvas: () => void}} props */
    function OutputsPage({ sessionId, t, onCanvas }) {
      const { run, busy, feedback } = useLibraryTask(t)
      const sheet = useRef(null)
      const [copy, setCopy] = useState(null)
      const [promptId, setPromptId] = useState('')
      const [page, setPage] = useState(null)
      const [body, setBody] = useState(undefined)
      const [readFailed, setReadFailed] = useState(false)
      // Reset only after navigation succeeds. Regular status polls must preserve the reader's position.
      useLayoutEffect(() => {
        if (sheet.current) sheet.current.scrollTop = 0
      }, [body?.run?.promptId, body?.run?.offset])
      useEffect(() => {
        const controller = new AbortController()
        let timer
        const poll = async () => {
          try {
            const params = new URLSearchParams({ sessionId })
            if (promptId !== '') params.set('promptId', promptId)
            if (page) {
              params.set('offset', String(page.offset))
              params.set('pageFor', page.promptId)
            }
            const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5000)])
            const response = await fetch(`${STATE_URL}?${params}`, { cache: 'no-store', signal })
            if (!response.ok) throw new Error(`HTTP ${response.status}`)
            const next = await response.json()
            if (next?.ok !== true || !Array.isArray(next.runs) || (next.run !== null && !Array.isArray(next.run?.items))) {
              throw new Error('Missing run state')
            }
            if (!controller.signal.aborted) {
              if (page && next.run?.promptId !== page.promptId) setPage(null)
              setBody(next)
              setReadFailed(false)
            }
          } catch {
            if (!controller.signal.aborted) setReadFailed(true)
          } finally {
            if (!controller.signal.aborted) timer = setTimeout(poll, 2000)
          }
        }
        void poll()
        return () => {
          controller.abort()
          clearTimeout(timer)
        }
      }, [page, promptId, sessionId])
      const activeCopy = copy?.promptId === body?.run?.promptId ? copy : null
      const content = h(React.Fragment, null,
        activeCopy ? feedback : null,
        activeCopy?.input ? h('span', { className: 'dsh-comfyui-sheet-saved', role: 'status' }, `${t('copiedInput')} · ${activeCopy.input}`) : null,
        readFailed ? h('div', { className: 'dsh-comfyui-sheet-message', role: 'status' }, t('runReadFailed')) : null,
        body === undefined
          ? (readFailed ? null : h('div', { className: 'dsh-comfyui-sheet-hint', role: 'status' }, t('runLoading')))
          : h(RunSummary, {
            run: body.run, runs: body.runs, t, busy, promptId, readFailed, onCanvas,
            onSelect: id => { setPromptId(id); setPage(null); setCopy(null) },
            onMore: offset => setPage(offset ? { promptId: body.run.promptId, offset } : null),
            onReuse: outputId => run(async signal => {
              setCopy({ promptId: body.run.promptId })
              const result = await libraryRequest(sessionId, { action: 'reuse', promptId: body.run.promptId, outputId }, signal)
              setCopy({ promptId: body.run.promptId, input: result.input })
            }),
          }),
      )
      return h('section', { className: 'dsh-comfyui-page dsh-comfyui-run-sheet', ref: sheet, 'aria-label': t('outputs') },
        pageHeading(t('outputTitle')), content)
    }

    /**
     * Whether a value is a Blob, whichever realm made it.
     *
     * `b_preview` dispatches a Blob created inside the iframe, where
     * `instanceof Blob` is false in the parent page. The toString tag and the
     * Blob methods are realm-independent.
     * @param {any} value - candidate.
     * @returns {boolean} whether the value is a Blob or a File.
     */
    function isBlob(value) {
      if (value === null || typeof value !== 'object') return false
      if (typeof value.size !== 'number' || typeof value.type !== 'string' || typeof value.slice !== 'function') return false
      const tag = Object.prototype.toString.call(value)
      return tag === '[object Blob]' || tag === '[object File]'
    }

    /**
     * Normalize a preview event payload.
     *
     * `b_preview` carries the Blob itself; `b_preview_with_metadata` carries
     * `{ blob, nodeId, promptId }`. Both reduce to one shape, and anything else
     * returns null instead of reaching `URL.createObjectURL`.
     * @param {any} payload - the event detail.
     * @returns {{ blob: Blob, nodeId: string | null, promptId: string | null } | null} preview, or null.
     */
    function readPreview(payload) {
      const id = value => (typeof value === 'string' && value.length > 0)
        ? value
        : (Number.isSafeInteger(value) ? String(value) : null)
      if (isBlob(payload)) return { blob: payload, nodeId: null, promptId: null }
      if (payload === null || typeof payload !== 'object') return null
      if (!isBlob(payload.blob)) return null
      return {
        blob: payload.blob,
        nodeId: id(payload.nodeId) ?? id(payload.node_id),
        promptId: id(payload.promptId) ?? id(payload.prompt_id),
      }
    }

    /**
     * Reduce ComfyUI's `progress_state` payload to one node's progress.
     *
     * The event maps every node in the prompt to its own `{ value, max,
     * state }`; the bar has room for one line, so the running node wins and
     * the lowest id breaks a tie. Without a running node the first node with a
     * usable `max` is used, because a state that finished between ticks still
     * says more than an empty bar.
     * @param {any} payload - `{ nodes: { <id>: { value, max, state } } }`.
     * @returns {{ node: string, value: number, max: number } | null} summary, or null.
     */
    function progressSummary(payload) {
      const nodes = payload?.nodes
      if (nodes === null || typeof nodes !== 'object') return null
      const candidates = []
      for (const [id, entry] of Object.entries(nodes)) {
        if (entry === null || typeof entry !== 'object') continue
        const value = Number(entry.value)
        const max = Number(entry.max)
        if (!Number.isFinite(value) || !Number.isFinite(max) || max <= 0) continue
        candidates.push({ node: String(id), value, max, running: entry.state === 'running' })
      }
      if (candidates.length === 0) return null
      const running = candidates.filter(candidate => candidate.running)
      const pool = running.length > 0 ? running : candidates
      pool.sort((left, right) => Number(left.node) - Number(right.node) || left.node.localeCompare(right.node))
      const chosen = pool[0]
      return { node: chosen.node, value: chosen.value, max: chosen.max }
    }

    /**
     * File names in an `executed` message, for the bar's tooltip.
     * @param {any} data - the message body.
     * @returns {string[]} file names, bounded.
     */
    function outputFiles(data) {
      const output = data?.output
      if (output === null || typeof output !== 'object') return []
      const files = []
      for (const entry of Object.values(output)) {
        if (!Array.isArray(entry)) continue
        for (const item of entry) {
          if (typeof item?.filename === 'string' && item.filename !== '') files.push(item.filename)
        }
      }
      return files.slice(0, 8)
    }

    /** The bar's run state before any event. */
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
        cancel: 'none',
      }
    }

    /**
     * One event in, the next run state out.
     *
     * Everything the bar shows about a run lives here: the prompt id Cancel
     * needs, node and step progress, the start time the elapsed seconds count
     * from, collected output names, the thumbnail, and the cancel phase.
     * Turning the preview Blob into a URL is the component's job, because that
     * is a browser effect rather than a state transition.
     * @param {any} run - current state, or null before the first event.
     * @param {any} event - a mapped editor event, or a local `preview` / `cancel` one.
     * @param {number} [now] - current time in milliseconds.
     * @returns {any} next state.
     */
    function applyRunEvent(run, event, now = Date.now()) {
      const base = run ?? emptyRun()
      switch (event?.kind) {
        case 'execution_start':
          // A new prompt owns the bar: an older thumbnail and the previous
          // run's output names do not describe it.
          return { ...emptyRun(), status: 'running', promptId: event.promptId ?? null, startedAt: now }
        case 'executing': {
          if (event.node === null || event.node === undefined) return base
          const sameNode = base.node === event.node
          return {
            ...base,
            status: 'running',
            promptId: event.promptId ?? base.promptId,
            node: event.node,
            value: sameNode ? base.value : null,
            max: sameNode ? base.max : null,
            startedAt: typeof base.startedAt === 'number' ? base.startedAt : now,
          }
        }
        case 'progress':
        case 'progress_state':
          return {
            ...base,
            status: 'running',
            promptId: event.promptId ?? base.promptId,
            node: event.node ?? base.node,
            value: typeof event.value === 'number' ? event.value : base.value,
            max: typeof event.max === 'number' ? event.max : base.max,
            startedAt: typeof base.startedAt === 'number' ? base.startedAt : now,
          }
        case 'executed': {
          const files = Array.isArray(event.files) ? event.files : []
          const merged = files.length === 0 ? base.files : [...new Set([...base.files, ...files])]
          return {
            ...base,
            promptId: event.promptId ?? base.promptId,
            node: event.node ?? base.node,
            files: merged.slice(-8),
          }
        }
        case 'execution_success':
          return {
            ...base,
            status: 'success',
            promptId: event.promptId ?? base.promptId,
            value: null,
            max: null,
            preview: null,
            cancel: 'none',
          }
        case 'execution_error':
          return {
            ...base,
            status: 'error',
            promptId: event.promptId ?? base.promptId,
            error: event.error ?? null,
            preview: null,
            cancel: 'none',
          }
        case 'execution_interrupted':
          return {
            ...base,
            status: 'interrupted',
            promptId: event.promptId ?? base.promptId,
            preview: null,
            cancel: 'none',
          }
        case 'preview': {
          const preview = readPreview(event.preview)
          if (preview === null) return base
          return { ...base, preview, promptId: preview.promptId ?? base.promptId }
        }
        case 'cancel':
          if (base.status !== 'running') return base
          return { ...base, cancel: event.state === 'busy' ? 'busy' : event.state === 'failed' ? 'failed' : 'none' }
        default:
          return base
      }
    }

    /**
     * The one line the bar shows for a run.
     *
     * Node and step progress come from `progress_state` (or `progress`), the
     * seconds from the recorded start time, and a failed Cancel replaces the
     * line. Empty when there is nothing to say, so the bar keeps its space.
     * @param {any} run - state from `applyRunEvent`.
     * @param {(key: string) => string} t - translator.
     * @param {number} [now] - current time in milliseconds.
     * @returns {string} label, possibly empty.
     */
    function runLabel(run, t, now = Date.now()) {
      if (run === null || run === undefined) return ''
      if (run.cancel === 'failed') return t('runCancelFailed')
      if (run.status === 'queued') return t('queued')
      if (run.status === 'running') {
        const parts = []
        if (run.node !== null && run.node !== undefined && String(run.node) !== '') {
          parts.push(t('runNode').replace('{{node}}', String(run.node)))
        }
        if (typeof run.value === 'number' && typeof run.max === 'number' && run.max > 0) {
          parts.push(`${run.value}/${run.max}`)
        }
        if (typeof run.startedAt === 'number' && Number.isFinite(run.startedAt)) {
          const seconds = Math.max(0, Math.floor((now - run.startedAt) / 1000))
          parts.push(t('runSeconds').replace('{{seconds}}', String(seconds)))
        }
        return parts.join(' · ')
      }
      if (run.status === 'error') return t('runFailed')
      if (run.status === 'interrupted') return t('runInterrupted')
      return ''
    }

    /**
     * The Cancel button's label: a request in flight replaces the verb.
     * @param {any} run - state from `applyRunEvent`.
     * @param {(key: string) => string} t - translator.
     * @returns {string} label.
     */
    function cancelLabel(run, t) {
      return run?.cancel === 'busy' ? t('runCancelling') : t('runCancel')
    }

    /**
     * Kinds a burst may collapse to the latest copy. Anything else is a
     * different fact: `execution_success` followed by `status` must not
     * disappear, or the Host's run record stays `running` after the graph
     * has finished.
     */
    const REPLACEABLE_RELAY_KINDS = new Set(['progress', 'status', 'executing'])

    /**
     * Fold one event into the relay box.
     *
     * Same-kind progress, status, and executing replace whatever is waiting,
     * because the Host only needs the latest of those. A different kind is
     * returned so the caller posts it now; the new event waits for the next gap.
     * @param {{ pending: object | null }} box - the relay's one waiting slot.
     * @param {object} event - the event just mapped from the editor bus.
     * @returns {object | null} the event to post immediately, when one was displaced.
     */
    function offerRelayEvent(box, event) {
      const pending = box.pending
      if (pending !== null && pending.kind === event.kind && REPLACEABLE_RELAY_KINDS.has(event.kind)) {
        box.pending = event
        return null
      }
      if (pending !== null) {
        box.pending = event
        return pending
      }
      box.pending = event
      return null
    }

    /** Event kinds the editor's bus dispatches that the Host records. */
    const PANEL_EVENTS = [
      'status',
      'execution_start',
      'execution_cached',
      'executing',
      'progress',
      'executed',
      'execution_success',
      'execution_error',
      'execution_interrupted',
    ]

    /** Event kinds the panel reads but the Host does not record. */
    const LOCAL_EVENTS = ['progress_state']

    /**
     * Preview kinds carry a Blob. They feed the bar's thumbnail only; the
     * Host's event route takes JSON and has no use for the binary.
     */
    const PREVIEW_EVENTS = ['b_preview', 'b_preview_with_metadata']

    /**
     * Reduce one event the editor's own bus delivered to the shape the Host
     * stores.
     *
     * The frontend dispatches these from the `api` object behind the iframe's
     * WebSocket, so the panel can read the same events the editor renders
     * instead of opening a socket of its own. The payload is not uniform:
     * `executing` carries only the node id, `status` only the queue state, and
     * everything else the raw message body. Kinds the panel does not use
     * return null, and `progress_state` is mapped for the bar only.
     */
    function mapApiEvent(kind, detail) {
      const data = detail !== null && typeof detail === 'object' ? detail : {}
      const promptId = typeof data.prompt_id === 'string' ? data.prompt_id : null
      const node = typeof data.node === 'string' ? data.node : null
      switch (kind) {
        case 'status':
          return { kind, queueRemaining: data?.exec_info?.queue_remaining ?? null }
        case 'executing':
          return { kind, promptId, node: typeof detail === 'string' ? detail : node }
        case 'progress':
          return { kind, promptId, node, value: data.value ?? null, max: data.max ?? null }
        case 'progress_state': {
          const summary = progressSummary(data)
          if (summary === null) return null
          return { kind, promptId, node: summary.node, value: summary.value, max: summary.max }
        }
        case 'executed':
          return { kind, promptId, node, files: outputFiles(data) }
        case 'execution_error':
          return {
            kind,
            promptId,
            node: typeof data.node_id === 'string' || Number.isSafeInteger(data.node_id) ? String(data.node_id) : node,
            error: typeof data.exception_message === 'string'
              ? data.exception_message
              : (typeof data.exception_type === 'string' ? data.exception_type : 'execution error'),
          }
        case 'execution_start':
        case 'execution_cached':
        case 'execution_success':
        case 'execution_interrupted':
          return { kind, promptId }
        default:
          return null
      }
    }

    /**
     * Start relaying one editor api's execution events to the panel.
     *
     * Returns a disposer that removes every listener again. Kept apart from the
     * effect so the wiring itself — every kind subscribed, the payload mapped,
     * the local kinds kept away from the Host, nothing left behind — is
     * testable without a DOM.
     */
    function relayEditorEvents(api, { applyEvent, postEvent }) {
      const listeners = []
      const listen = (kind, listener) => {
        try {
          api.addEventListener(kind, listener)
          listeners.push([kind, listener])
        } catch {
          // A frontend that refuses a listener name is not fatal: the panel
          // still syncs, only the progress readouts stay empty.
        }
      }
      for (const kind of PANEL_EVENTS) {
        listen(kind, event => {
          const mapped = mapApiEvent(kind, event?.detail)
          if (mapped === null) return
          applyEvent(mapped)
          postEvent(mapped)
        })
      }
      for (const kind of LOCAL_EVENTS) {
        listen(kind, event => {
          const mapped = mapApiEvent(kind, event?.detail)
          if (mapped !== null) applyEvent(mapped)
        })
      }
      for (const kind of PREVIEW_EVENTS) {
        listen(kind, event => {
          const preview = readPreview(event?.detail)
          if (preview !== null) applyEvent({ kind: 'preview', preview })
        })
      }
      return () => {
        for (const [kind, listener] of listeners) {
          try {
            api.removeEventListener(kind, listener)
          } catch {
            // The iframe reloaded: its realm, and the api with it, are gone.
          }
        }
      }
    }

    /**
     * The client id the embedded ComfyUI frontend is connected with.
     *
     * ComfyUI addresses execution events to the client that queued the prompt
     * (`server.send_sync(..., server.client_id)`). A Host-queued prompt has to
     * carry the id of a socket the editor is listening on, or the run happens
     * with no queue entry, no node progress, no preview, and nothing in the
     * panel's history. Two sources hold it, and the editor's own `api` is the
     * authoritative one: `window.name` and `sessionStorage` are what ComfyUI's
     * api keeps for the id the server assigned.
     * @param {Window | null | undefined} win - the editor iframe's window.
     * @param {any} app - the editor's `comfyAPI.app.app`, when it has one.
     * @returns {string | null} the id to queue under, or `null` when unknown.
     */
    function frontendClientId(win, app) {
      const usable = value => typeof value === 'string' && /^[0-9a-z]{8,64}$/i.test(value)
      if (usable(app?.api?.clientId)) return app.api.clientId
      if (win === null || win === undefined) return null
      try {
        if (usable(win.name)) return win.name
        const stored = win.sessionStorage?.getItem('clientId')
        if (usable(stored)) return stored
      } catch {
        // Cross-origin iframe or blocked storage: the Host falls back to its
        // own client id, and the run stays invisible to the UI.
      }
      return null
    }

    /**
     * The embedded editor's app, but only once its graph exists.
     *
     * Reading `rootGraph` before setup makes the frontend log "ComfyApp graph
     * accessed before initialization", and the first sync tick lands exactly in
     * that window. `isGraphReady` answers without touching the getter; older
     * frontends do not expose it, so an undefined answer falls through and
     * behaves as before.
     * @param {any} win - the editor iframe's window (`comfyAPI` is the frontend's own global).
     * @returns {any | null} the app when its graph is ready, else null.
     */
    function panelApp(win) {
      const app = win?.comfyAPI?.app?.app
      if (app === undefined || app === null) return null
      if (app.isGraphReady === false) return null
      return app
    }

    /**
     * The label ComfyUI gives a workflow that has no file, plus its "(2)" copies.
     *
     * Older frontends left `filename` empty for a temporary canvas. 1.57 writes
     * this label instead — the same string its own store compares against to
     * decide a workflow needs saving — so a panel that only checks for an empty
     * name reports it as the session's file and hands the model a name no file
     * has.
     */
    const UNSAVED_WORKFLOW = /^Unsaved Workflow(?: \(\d+\))?$/u

    /**
     * The name the editor would save its workflow under, or null when the
     * canvas has never been saved.
     *
     * ComfyUI derives the tab label, and the path Save writes to, from the
     * active workflow's `filename`: a temporary canvas has none, which is why
     * the tab reads "Unsaved Workflow". The Host uses this value as the
     * session's workflow name, so the two sides name the same graph the same
     * way. That placeholder is not a name — see `UNSAVED_WORKFLOW`.
     * @param {any} app - the editor's `comfyAPI.app.app`.
     * @returns {string | null} the workflow path relative to workflows/, without `.json`.
     */
    function workflowNameFromEditor(app) {
      const workflow = app?.extensionManager?.workflow?.activeWorkflow
      const filename = typeof workflow?.filename === 'string' ? workflow.filename : ''
      const base = filename.split(/[\\/]/).pop() ?? ''
      const name = base.replace(/\.json$/i, '').trim()
      if (name.length === 0 || UNSAVED_WORKFLOW.test(name)) return null
      const path = workflow.path
      if (typeof path === 'string' && path.startsWith('workflows/') && path.endsWith(`/${name}.json`)) {
        return path.slice('workflows/'.length, -5)
      }
      return name
    }

    /**
     * The editor's open workflows, as the host's tab list is built from.
     *
     * 1.57 keeps them on the workflow store; a frontend without that store
     * reports no tabs rather than an error, because the graph beside them still
     * syncs. An entry without a path cannot be addressed, so it is dropped.
     * @param {any} app - the editor's `comfyAPI.app.app`.
     * @returns {any[]} the open workflows, in tab order.
     */
    function openTabEntries(app) {
      const raw = app?.extensionManager?.workflow?.openWorkflows
      const list = Array.isArray(raw) ? raw : Array.isArray(raw?.value) ? raw.value : []
      return list.filter(workflow => typeof workflow?.path === 'string' && workflow.path.trim().length > 0)
    }

    /**
     * The label a tab shows, or null when the frontend never named it.
     *
     * Unlike a session's workflow name, a tab's "Unsaved Workflow" label is its
     * identity here: it is how the user names the tab they want closed.
     * @param {any} workflow - one entry of the store's `openWorkflows`.
     * @returns {string | null} the label without `.json`.
     */
    function tabLabel(workflow) {
      const filename = typeof workflow?.filename === 'string' ? workflow.filename : ''
      const base = filename.split(/[\\/]/).pop() ?? ''
      const label = base.replace(/\.json$/i, '').trim()
      return label.length > 0 ? label : null
    }

    /**
     * The editor's open tabs as the Host stores them.
     *
     * The Host mirrors one graph, so it cannot otherwise tell a settled session
     * from one whose user is looking at a different tab.
     * @param {any} app - the editor's `comfyAPI.app.app`.
     * @returns {{name: string | null, path: string, temporary: boolean, modified: boolean, active: boolean}[]} the tabs.
     */
    function readTabs(app) {
      const manager = app?.extensionManager?.workflow
      return openTabEntries(app).map(workflow => ({
        name: tabLabel(workflow),
        path: workflow.path,
        temporary: workflow?.isTemporary === true,
        modified: workflow?.isModified === true,
        active: typeof manager?.isActive === 'function' ? manager.isActive(workflow) === true : false,
      }))
    }

    /**
     * The open workflow a tab command addresses.
     *
     * A path is exact, so it settles the case two files share a label. A label
     * is what the user reads, and is enough whenever it is unique — the common
     * case.
     * @param {any} app - the editor's `comfyAPI.app.app`.
     * @param {{name?: string | null, path?: string | null}} target - a tab's label, its path, or both.
     * @returns {any} that tab's workflow.
     */
    function findTab(app, { name = null, path = null } = {}) {
      const entries = openTabEntries(app)
      const wantedPath = typeof path === 'string' ? path.trim() : ''
      if (wantedPath.length > 0) {
        const byPath = entries.find(workflow => workflow.path === wantedPath)
        if (byPath === undefined) throw new Error(`No open tab has the path "${wantedPath}"`)
        return byPath
      }
      const wanted = typeof name === 'string' ? name.trim() : ''
      const matches = entries.filter(workflow => tabLabel(workflow) === wanted)
      if (matches.length === 0) {
        throw new Error(`No open tab is named "${wanted}"; read the tabs from the session's status first`)
      }
      if (matches.length > 1) {
        // Two files in different folders can share a label; the path is the
        // identity, so name the candidates instead of leaving a dead end.
        throw new Error(`More than one open tab is named "${wanted}"; address one by its path instead: ${matches.map(match => match.path).join(', ')}`)
      }
      return matches[0]
    }

    /**
     * Show a Host-side workflow name in the editor's tab.
     *
     * The frontend shows the tab from `filename`, which carries no extension,
     * and identifies the workflow by `path`, under `workflows/`. Writing either
     * in another shape makes `getWorkflowByPath` miss the workflow — which
     * freezes its modified dot — and can send the next Save to a different
     * file than the one the tab names.
     * @param {any} app - the editor's `comfyAPI.app.app`.
     * @param {string} name - the workflow name relative to workflows/.
     * @returns {boolean} whether the label was changed.
     */
    function bindWorkflowLabel(app, name) {
      const workflow = app?.extensionManager?.workflow?.activeWorkflow
      if (workflow === null || workflow === undefined) return false
      if (typeof name !== 'string' || name.length === 0) return false
      workflow.filename = name.split('/').pop()
      workflow.path = `workflows/${name}.json`
      return true
    }

    /**
     * Whether ComfyUI's user data already holds a workflow file with this name.
     *
     * The request goes through the editor's own `api.fetchApi`, the same call
     * its workflow browser makes: a bare `/api/userdata` would resolve against
     * the DSH origin instead of the `/comfyui/` proxy prefix.
     * @param {any} win - the editor iframe's window (`comfyAPI` is its own global).
     * @param {string} name - the workflow name, without `.json`.
     * @returns {Promise<boolean>} true when `workflows/<name>.json` is listed.
     */
    async function workflowFileExists(win, name) {
      const api = win?.comfyAPI?.app?.app?.api ?? win?.comfyAPI?.api?.api
      if (typeof api?.fetchApi !== 'function') return false
      try {
        const response = await api.fetchApi('/userdata?dir=workflows&recurse=true')
        if (response?.ok !== true) return false
        const list = await response.json()
        return Array.isArray(list) && list.includes(`${name}.json`)
      } catch {
        return false
      }
    }

    function findNode(graph, id) {
      if (typeof graph.getNodeById === 'function') return graph.getNodeById(id)
      // Node ids may be strings (see projectGraph); compare numerically.
      const wanted = Number(id)
      return graph._nodes_by_id?.[id]
        ?? graph._nodes_by_id?.[wanted]
        ?? (Array.isArray(graph._nodes) ? graph._nodes.find(node => Number(node.id) === wanted) : undefined)
    }

    function coerceWidgetValue(widget, value) {
      if (widget === undefined) return value
      if (typeof widget.value === 'number') {
        const number = typeof value === 'number' ? value : Number(value)
        if (Number.isFinite(number)) return number
      }
      if (typeof widget.value === 'boolean') return value === true || value === 'true'
      if (typeof widget.value === 'string') return String(value)
      return value
    }

    const MAX_VALUE_STRING = 240
    const MAX_PROJECTED_ENTRIES = 64

    /** Bound one widget value to JSON-safe data the Host can store and a model can read. */
    function projectValue(value, depth = 0) {
      if (value === null || typeof value === 'boolean') return value
      if (typeof value === 'number') return Number.isFinite(value) ? value : String(value)
      if (typeof value === 'string') return value.length > MAX_VALUE_STRING ? `${value.slice(0, MAX_VALUE_STRING)}…` : value
      if (depth >= 2) return '…'
      if (Array.isArray(value)) return value.slice(0, MAX_PROJECTED_ENTRIES).map(item => projectValue(item, depth + 1))
      if (typeof value === 'object') {
        const out = Object.create(null)
        for (const [key, item] of Object.entries(value).slice(0, MAX_PROJECTED_ENTRIES)) {
          if (key === '__proto__') continue
          out[key] = projectValue(item, depth + 1)
        }
        return out
      }
      return String(value)
    }

    /** The command ComfyUI's own "zoom to fit" button runs. */
    const FIT_COMMAND = 'Comfy.Canvas.FitView'

    /** Visible graph rect for the live camera; `screen = (graph + offset) * scale`. */
    function visibleRect(canvas) {
      const ds = canvas?.ds
      const element = canvas?.canvas
      const width = element?.clientWidth ?? 0
      const height = element?.clientHeight ?? 0
      if (ds === null || ds === undefined || width <= 0 || height <= 0) return null
      const scale = Number(ds.scale) > 0 ? Number(ds.scale) : 1
      const offsetX = Number(ds.offset?.[0])
      const offsetY = Number(ds.offset?.[1])
      if (!Number.isFinite(offsetX) || !Number.isFinite(offsetY)) return null
      return {
        width,
        height,
        scale,
        left: -offsetX,
        top: -offsetY,
        right: width / scale - offsetX,
        bottom: height / scale - offsetY,
      }
    }

    /** Graph-space bounds of every node, ignoring anything without geometry. */
    function nodeBounds(graph) {
      const nodes = Array.isArray(graph?._nodes) ? graph._nodes : []
      const at = (pair, index) => (pair !== null && pair !== undefined ? Number(pair[index]) : Number.NaN)
      let minX = Infinity
      let minY = Infinity
      let maxX = -Infinity
      let maxY = -Infinity
      for (const node of nodes) {
        const x = at(node?.pos, 0)
        const y = at(node?.pos, 1)
        const w = at(node?.size, 0)
        const h = at(node?.size, 1)
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) continue
        minX = Math.min(minX, x)
        minY = Math.min(minY, y)
        maxX = Math.max(maxX, x + w)
        maxY = Math.max(maxY, y + h)
      }
      if (!Number.isFinite(minX) || maxX <= minX || maxY <= minY) return null
      return { minX, minY, maxX, maxY }
    }

    /** Whether the current camera already shows every node. */
    function viewShowsAll(app) {
      const view = visibleRect(app?.canvas)
      const bounds = nodeBounds(app?.rootGraph ?? app?.graph)
      if (view === null || bounds === null) return false
      const margin = (view.right - view.left) * 0.02
      return bounds.minX >= view.left + margin && bounds.maxX <= view.right - margin
        && bounds.minY >= view.top + margin && bounds.maxY <= view.bottom - margin
    }

    /**
     * Frame the graph the way ComfyUI itself does: run its `FitView` command,
     * which is the exact code path behind the editor's own zoom-to-fit button
     * and therefore respects its margins, sidebars, and selection rules. The
     * bounding-box fallback uses the same camera semantics
     * (`screen = (graph + offset) * scale`) for frontends without commands.
     */
    async function fitCanvas(app) {
      // FitView toasts "Empty canvas" when the graph has no nodes. A load of
      // an empty workflow must not show a toast the user did not ask for.
      if (nodeBounds(app?.rootGraph ?? app?.graph) === null) return false
      const command = app?.extensionManager?.command
      if (typeof command?.execute === 'function') {
        try {
          await command.execute(FIT_COMMAND)
          return true
        } catch {
          // Fall through to the local fit.
        }
      }
      return fitCanvasByBounds(app)
    }

    /** Local fallback: fit the nodes' bounding box into the visible area. */
    function fitCanvasByBounds(app) {
      const canvas = app?.canvas
      const ds = canvas?.ds
      const view = visibleRect(canvas)
      const bounds = nodeBounds(app?.rootGraph ?? app?.graph)
      if (ds === null || ds === undefined || view === null || bounds === null) return false
      const graphWidth = bounds.maxX - bounds.minX
      const graphHeight = bounds.maxY - bounds.minY
      const scale = Math.min(view.width / graphWidth, view.height / graphHeight) * 0.9
      ds.scale = Math.max(ds.min_scale ?? 0.1, Math.min(ds.max_scale ?? 10, scale))
      const centerX = (bounds.minX + bounds.maxX) / 2
      const centerY = (bounds.minY + bounds.maxY) / 2
      ds.offset = [
        view.width / (2 * ds.scale) - centerX,
        view.height / (2 * ds.scale) - centerY,
      ]
      canvas.setDirty?.(true, true)
      return true
    }

    /** Gap before a load checks whether the frontend restored another camera. */
    const FRAME_SETTLE_MS = 700

    /**
     * Frame every node, and stop a FitView animation that would undo it.
     *
     * FitView frames the selection when one exists and then animates for about
     * 350ms. A selected node is left near 250% with the rest of the graph
     * off-screen. Writing the bounds camera afterwards both shows every node
     * and aborts that animation: litegraph drops it when the scale or offset
     * changes underneath.
     * @param {any} app - the editor's `comfyAPI.app.app`.
     * @returns {Promise<boolean>} whether the bounds camera was applied.
     */
    async function frameGraphNow(app) {
      await fitCanvas(app)
      return fitCanvasByBounds(app)
    }

    /**
     * Frame a loaded graph so the next screenshot shows every node.
     *
     * The frontend can write a cached camera after `loadGraphData` returns,
     * once the canvas is visible. The first fit lands immediately; two later
     * checks repeat it if that restore won.
     * @param {any} app - the editor's `comfyAPI.app.app`.
     * @param {{settleMs?: number}} [options] - `settleMs` is the gap between checks. Tests pass a short gap; the panel uses {@link FRAME_SETTLE_MS}.
     * @returns {Promise<boolean>} whether the view contains every node.
     */
    async function frameLoadedGraph(app, options = {}) {
      const settleMs = Number.isFinite(options.settleMs) ? options.settleMs : FRAME_SETTLE_MS
      const graph = () => app?.rootGraph ?? app?.graph
      if (nodeBounds(graph()) === null) return false
      if (!viewShowsAll(app)) await frameGraphNow(app)
      for (let attempt = 0; attempt < 2; attempt += 1) {
        await new Promise(resolve => setTimeout(resolve, settleMs))
        if (nodeBounds(graph()) === null) return false
        if (viewShowsAll(app)) return true
        await frameGraphNow(app)
      }
      return viewShowsAll(app)
    }

    /**
     * Outline the nodes a model edit touched for a moment. The highlight is a
     * canvas overlay, not `node.color`, because node colors serialize and
     * would turn a cosmetic flash into a workflow revision.
     */
    function flashNodes(app, ids) {
      if (ids === undefined || ids.size === 0) return
      const canvas = app.canvas
      if (canvas === null || canvas === undefined || typeof canvas.setDirty !== 'function') return
      const previous = canvas.onDrawForeground
      const until = Date.now() + 1600
      canvas.onDrawForeground = function drawEditHighlight(ctx, graph) {
        if (typeof previous === 'function') previous.call(this, ctx, graph)
        if (Date.now() > until) {
          canvas.onDrawForeground = previous
          return
        }
        const scale = this.ds?.scale ?? 1
        ctx.save()
        ctx.strokeStyle = 'rgba(96, 165, 250, .95)'
        ctx.lineWidth = 3 / scale
        for (const node of Array.isArray(graph?._nodes) ? graph._nodes : []) {
          if (!ids.has(Number(node.id))) continue
          const x = Number(node.pos?.[0])
          const y = Number(node.pos?.[1])
          const w = Number(node.size?.[0])
          const h = Number(node.size?.[1])
          if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) continue
          const pad = 5 / scale
          ctx.strokeRect(x - pad, y - pad, w + pad * 2, h + pad * 2)
        }
        ctx.restore()
        this.setDirty(true, false)
      }
      canvas.setDirty(true, true)
    }

    /** One short, human-readable line per model edit, for the panel toast. */
    function describeOperation(operation, result) {
      switch (operation?.op) {
        case 'add_node':
          return `+${result?.type ?? operation.type ?? '?'} #${result?.id ?? '?'}`
        case 'remove_node':
          return `-${operation.id}`
        case 'set_widget':
          return `#${operation.id}.${operation.name}=${JSON.stringify(operation.value)}`
        case 'connect':
          return `#${operation.from?.id}:${operation.from?.output}→#${operation.to?.id}.${operation.to?.input}`
        case 'disconnect':
          return `#${operation.to?.id}.${operation.to?.input} ×`
        case 'move_node': {
          const [x, y] = Array.isArray(result?.pos) ? result.pos : []
          return `#${operation.id} @${x},${y}`
        }
        default:
          return String(operation?.op ?? '?')
      }
    }

    /**
     * Build the semantic projection from the live LiteGraph nodes, where widget
     * and input names are known. An input becomes `"<sourceNodeId>:<slot>"`,
     * matching what comfyui_edit's connect.from expects.
     */
    function projectGraph(app) {
      const graph = app.rootGraph ?? app.graph
      const nodes = Array.isArray(graph?._nodes) ? graph._nodes : []
      const links = graph?.links instanceof Map ? graph.links : new Map(Object.entries(graph?.links ?? {}))
      const linkOf = id => links.get(id) ?? links.get(String(id))
      const projected = []
      for (const node of nodes) {
        if (node === null || typeof node !== 'object') continue
        // LiteGraph 0.4x keeps node ids and link endpoints as strings while the
        // serialized workflow writes numbers. The panel posts numbers. The Host
        // also accepts the canonical spelling (`"9"`) and drops any other spelling.
        const id = Number(node.id)
        if (!Number.isSafeInteger(id) || typeof node.type !== 'string') continue
        const widgets = Object.create(null)
        for (const widget of Array.isArray(node.widgets) ? node.widgets : []) {
          if (widget === null || typeof widget !== 'object' || widget.value === undefined) continue
          const name = typeof widget.name === 'string' && widget.name.length > 0 ? widget.name : null
          if (name === null || name === '__proto__') continue
          widgets[name] = projectValue(widget.value)
        }
        const inputs = Object.create(null)
        for (const input of Array.isArray(node.inputs) ? node.inputs : []) {
          if (input === null || typeof input !== 'object') continue
          if (input.link === null || input.link === undefined) continue
          const link = linkOf(input.link)
          if (link === null || typeof link !== 'object') continue
          const originId = Number(link.origin_id)
          const originSlot = Number(link.origin_slot)
          if (!Number.isSafeInteger(originId) || !Number.isSafeInteger(originSlot)) continue
          inputs[String(input.name)] = `${originId}:${originSlot}`
        }
        const entry = { id, type: node.type, widgets, inputs }
        if (typeof node.title === 'string' && node.title.length > 0 && node.title !== node.type) entry.title = node.title
        if (node.mode === 2) entry.mode = 'mute'
        else if (node.mode === 4) entry.mode = 'bypass'
        projected.push(entry)
      }
      projected.sort((left, right) => left.id - right.id)
      const selected = Object.keys(app.canvas?.selected_nodes ?? {})
        .map(Number)
        .filter(Number.isInteger)
      return {
        nodes: projected,
        linkCount: links.size,
        selection: selected,
      }
    }

    /** Apply one host edit inside the iframe's LiteGraph editor. */
    function applyOperation({ graph, LiteGraph, app, operation }) {
      const op = operation?.op
      if (op === 'add_node') {
        const node = LiteGraph.createNode(operation.type)
        if (node === undefined || node === null) throw new Error(`Unknown node type "${operation.type}"`)
        if (Array.isArray(operation.pos)) node.pos = operation.pos
        if (Number.isInteger(operation.id)) node.id = operation.id
        const widgets = Object.entries(operation.widgets ?? {})
        const requireWidget = name => {
          const widget = node.widgets?.find(candidate => candidate.name === name)
          if (widget === undefined) throw new Error(`Node ${node.id} (${operation.type}) has no widget "${name}"`)
          return widget
        }
        for (const [name] of widgets) requireWidget(name)
        graph.add(node)
        if (findNode(graph, node.id) !== node) throw new Error(`ComfyUI did not add node ${node.id} (${operation.type})`)
        for (const [name, value] of widgets) {
          const widget = requireWidget(name)
          widget.value = coerceWidgetValue(widget, value)
          widget.callback?.(widget.value, app?.canvas, node)
        }
        graph.setDirtyCanvas?.(true, true)
        return { op, id: node.id, type: node.type }
      }
      // connect/disconnect name their target either as `id` or as `to.id`; both
      // spellings reach the same node, so a caller that only reads the shape of
      // `to` still lands on the right slot.
      const linking = op === 'connect' || op === 'disconnect'
      const targetId = linking && !Number.isInteger(operation.id) ? operation.to?.id : operation.id
      const node = findNode(graph, targetId)
      if (node === undefined || node === null) {
        throw new Error(linking
          ? `Target node ${targetId ?? '(missing)'} not found; ${op} needs "id" or "to.id"`
          : `Node ${operation.id} not found`)
      }
      if (op === 'move_node') {
        // Repositioning is the one edit that changes nothing but `pos`: doing it
        // with remove+add would drop every link and widget value the node holds.
        const pos = operation.pos
        if (!Array.isArray(pos) || pos.length < 2 || !Number.isFinite(Number(pos[0])) || !Number.isFinite(Number(pos[1]))) {
          throw new Error(`Node ${operation.id} needs "pos": [x, y]`)
        }
        node.pos = [Number(pos[0]), Number(pos[1])]
        graph.setDirtyCanvas?.(true, true)
        return { op, id: node.id, pos: node.pos }
      }
      if (op === 'remove_node') {
        graph.remove(node)
        if (findNode(graph, node.id) != null) throw new Error(`ComfyUI did not remove node ${node.id}`)
        graph.setDirtyCanvas?.(true, true)
        return { op, id: operation.id }
      }
      if (op === 'set_widget') {
        const widget = node.widgets?.find(candidate => candidate.name === operation.name)
        if (widget === undefined) throw new Error(`Node ${operation.id} has no widget "${operation.name}"`)
        widget.value = coerceWidgetValue(widget, operation.value)
        widget.callback?.(widget.value, app?.canvas, node)
        return { op, id: operation.id, name: operation.name, value: widget.value }
      }
      if (op === 'connect' || op === 'disconnect') {
        const inputs = node.inputs ?? []
        const slot = inputs.findIndex(input => input.name === operation.to?.input)
        if (slot === -1) throw new Error(`Node ${node.id} has no input "${operation.to?.input}"`)
        if (op === 'connect') {
          const source = findNode(graph, operation.from?.id)
          if (source === undefined || source === null) throw new Error(`Source node ${operation.from?.id} not found`)
          const output = operation.from?.output ?? 0
          if (typeof source.connect !== 'function') throw new Error(`Source node ${source.id} cannot connect outputs`)
          const accepted = source.connect(output, node, slot)
          const connectedSlot = node.inputs?.findIndex(input => input.name === operation.to?.input)
          const linkId = node.inputs?.[connectedSlot]?.link
          const links = graph.links
          const link = linkId == null ? undefined : links?.get?.(linkId) ?? links?.get?.(String(linkId)) ?? links?.[linkId]
          if (!accepted || link == null
            || String(link.origin_id) !== String(source.id) || link.origin_slot !== output
            || String(link.target_id) !== String(node.id) || link.target_slot !== connectedSlot) {
            throw new Error(`ComfyUI did not connect ${source.id}:${output} to ${node.id}.${operation.to?.input}`)
          }
          return { op, from: operation.from, to: { id: node.id, input: operation.to?.input }, slot: connectedSlot }
        }
        if (typeof node.disconnectInput === 'function') node.disconnectInput(slot)
        else if (inputs[slot]?.link !== null && inputs[slot]?.link !== undefined) graph.removeLink(inputs[slot].link)
        if (node.inputs?.find(input => input.name === operation.to?.input)?.link != null) {
          throw new Error(`ComfyUI did not disconnect ${node.id}.${operation.to?.input}`)
        }
        graph.setDirtyCanvas?.(true, true)
        return { op, id: node.id, input: operation.to?.input }
      }
      throw new Error(`Unknown operation "${op}"`)
    }

    /**
     * @typedef {'completed' | 'partial' | 'rolled_back' | 'rollback_failed' | 'sync_unconfirmed'} EditOutcome
     * @typedef {{applied: number, nodes: number, links: number, operations: any[],
     *   failed: {index: number, op: string | null, error: string} | null,
     *   revision: number | null, syncError: string | null, state?: EditOutcome}} EditReceipt
     */

    class EditBatchError extends Error {
      /** @param {EditReceipt} receipt */
      constructor(receipt) {
        const failure = receipt.failed
        super([
          failure === null ? null : `Edit at index ${failure.index} failed: ${failure.error}`,
          receipt.syncError,
        ].filter(Boolean).join('. '))
        this.receipt = receipt
      }
    }

    class WorkflowChangedError extends Error {
      constructor(message = 'The active graph changed after it was read.') {
        super(message)
        this.code = 'WORKFLOW_CHANGED'
        this.retryable = false
      }
    }

    /**
     * Receipts the Host has not accepted yet, oldest first.
     *
     * A claimed command is never handed out again, so a receipt whose POST
     * failed cannot wait for its command to be redelivered. The poll loop
     * resends these after every successful poll instead. Expired entries are
     * dropped here; accepted ones stay until they expire so a command id that
     * did come back is answered from the cache rather than run again.
     *
     * @param {Map<string, { at: number, payload: any, accepted: boolean }>} cache - the panel's receipt cache.
     * @param {number} now - current time.
     * @param {number} ttlMs - how long a receipt is kept.
     * @returns {any[]} payloads still waiting for the Host.
     */
    function unacceptedReceipts(cache, now, ttlMs) {
      const pending = []
      for (const [id, entry] of [...cache.entries()].sort((a, b) => a[1].at - b[1].at)) {
        if (now - entry.at > ttlMs) {
          cache.delete(id)
          continue
        }
        if (entry.accepted !== true) pending.push(entry.payload)
      }
      return pending
    }

    /**
     * Resend every receipt the Host has not accepted, without running anything.
     * @param {Map<string, { at: number, payload: any, accepted: boolean }>} cache - the panel's receipt cache.
     * @param {(payload: any) => Promise<boolean>} post - sends one cached payload and reports whether the Host accepted it.
     * @param {number} [now] - current time.
     * @param {number} [ttlMs] - how long a receipt is kept.
     * @returns {Promise<number>} how many receipts the Host accepted this time.
     */
    async function flushCommandReceipts(cache, post, now = Date.now(), ttlMs = COMMAND_RECEIPT_TTL_MS) {
      let accepted = 0
      for (const payload of unacceptedReceipts(cache, now, ttlMs)) {
        let ok = false
        try {
          ok = await post(payload) === true
        } catch {
          ok = false
        }
        if (!ok) continue
        const entry = cache.get(payload.id)
        if (entry !== undefined) entry.accepted = true
        accepted += 1
      }
      return accepted
    }

    /**
     * UI-workflow signature of the live canvas, matching the Host's graphSignature.
     * Selection and the API prompt are omitted on purpose.
     * @param {any} app
     * @returns {string}
     */
    function liveGraphSignature(app) {
      const graph = app?.rootGraph ?? app?.graph
      if (graph === undefined || graph === null || typeof graph.serialize !== 'function') {
        throw new Error('ComfyUI graph is not ready')
      }
      const workflow = JSON.parse(JSON.stringify(graph.serialize()))
      if (workflow.extra !== null && typeof workflow.extra === 'object' && !Array.isArray(workflow.extra)) {
        delete workflow.extra.ds
        if (Object.keys(workflow.extra).length === 0) delete workflow.extra
      }
      return JSON.stringify(workflow)
    }

    /**
     * Path of the editor's active tab, or null when none is marked active.
     * @param {any} app
     * @returns {string | null}
     */
    function activeTabIdFromApp(app) {
      const active = readTabs(app).find(tab => tab.active === true)
      return typeof active?.path === 'string' && active.path.length > 0 ? active.path : null
    }

    /**
     * Refuse an edit whose Host target no longer matches this panel's live state.
     * @param {any} app
     * @param {any} command
     * @param {string | null | undefined} connectionId
     */
    function assertEditTarget(app, command, connectionId) {
      const targetConnectionId = typeof command?.targetConnectionId === 'string' ? command.targetConnectionId : ''
      if (targetConnectionId.length > 0 && connectionId !== targetConnectionId) {
        throw new WorkflowChangedError()
      }
      const targetTabId = typeof command?.targetTabId === 'string' ? command.targetTabId : ''
      if (targetTabId.length > 0 && activeTabIdFromApp(app) !== targetTabId) {
        throw new WorkflowChangedError()
      }
      const targetGraphSignature = typeof command?.targetGraphSignature === 'string' ? command.targetGraphSignature : ''
      if (targetGraphSignature.length > 0 && liveGraphSignature(app) !== targetGraphSignature) {
        throw new WorkflowChangedError()
      }
    }

    /**
     * Run the edit batch without capturing history or syncing.
     * @param {any} app
     * @param {any[]} operations
     * @param {any} liteGraph
     * @returns {{applied: any[], failed: EditReceipt['failed'], touched: Set<number>, parts: string[], nodes: number, links: number}}
     */
    function executeOperations(app, operations, liteGraph) {
      const graph = app.rootGraph ?? app.graph
      if (graph === undefined || graph === null || liteGraph == null) throw new Error('ComfyUI graph is not ready')
      const applied = []
      const touched = new Set()
      const parts = []
      /** @type {EditReceipt['failed']} */
      let failed = null
      for (const [index, operation] of operations.entries()) {
        let result
        try {
          result = applyOperation({ graph, LiteGraph: liteGraph, app, operation })
        } catch (error) {
          failed = { index, op: operation?.op ?? null, error: error instanceof Error ? error.message : String(error) }
          break
        }
        applied.push(result)
        const ids = [operation?.id, result?.id, operation?.to?.id, operation?.from?.id]
        for (const id of ids) if (Number.isSafeInteger(Number(id))) touched.add(Number(id))
        parts.push(describeOperation(operation, result))
      }
      return {
        applied,
        failed,
        touched,
        parts,
        nodes: graph._nodes?.length ?? 0,
        links: graph.links?.size ?? Object.keys(graph.links ?? {}).length,
      }
    }

    /**
     * Mark the canvas dirty, capture ComfyUI's native change tracker, and toast.
     * @param {any} app
     * @param {{applied: any[], parts: string[], touched: Set<number>, onApplied?: (summary: string, touched: Set<number>) => void}} batch
     */
    function finalizeEditorState(app, { applied, parts, touched, onApplied }) {
      const graph = app.rootGraph ?? app.graph
      try {
        graph?.setDirtyCanvas?.(true, true)
        if (applied.length > 0) captureEditorState(app)
        if (parts.length > 0) onApplied?.(parts.join(' · '), touched)
      } catch {
        // A redraw or toast failure must not prevent the graph from syncing.
      }
    }

    /**
     * Ask the Host to acknowledge the current canvas. Never rolls the canvas back.
     * @param {EditReceipt} receipt
     * @param {() => Promise<number | null>} sync
     * @returns {Promise<EditReceipt>}
     */
    async function synchronizeResult(receipt, sync) {
      const unconfirmed = 'The Host did not confirm the updated graph. Check the editor before retrying the edit'
      try {
        const revision = await sync()
        if (Number.isSafeInteger(revision)) receipt.revision = revision
        else {
          receipt.syncError = unconfirmed
          receipt.state = 'sync_unconfirmed'
        }
      } catch (error) {
        receipt.syncError = `${unconfirmed} (${error instanceof Error ? error.message : String(error)})`
        receipt.state = 'sync_unconfirmed'
      }
      return receipt
    }

    /**
     * Restore a pre-batch UI workflow and verify the live signature matches.
     * @param {any} app
     * @param {any} snapshot
     * @returns {Promise<boolean>}
     */
    async function restoreEditSnapshot(app, snapshot) {
      const expected = JSON.stringify((() => {
        const copy = JSON.parse(JSON.stringify(snapshot))
        if (copy.extra !== null && typeof copy.extra === 'object' && !Array.isArray(copy.extra)) {
          delete copy.extra.ds
          if (Object.keys(copy.extra).length === 0) delete copy.extra
        }
        return copy
      })())
      try {
        const active = app?.extensionManager?.workflow?.activeWorkflow ?? null
        await applyWorkflowGraph(app, snapshot, active)
        captureEditorState(app)
        return liveGraphSignature(app) === expected
      } catch {
        return false
      }
    }

    /**
     * Apply edits in order and sync the graph even if an operation fails after mutating it.
     * @param {any} app - the editor's `comfyAPI.app.app`.
     * @param {any[]} operations - the edit batch.
     * @param {{liteGraph: any, sync: () => Promise<number | null>, onApplied?: (summary: string, touched: Set<number>) => void, atomic?: boolean}} hooks
     *   `sync` returns the revision acknowledged by the Host.
     * @returns {Promise<EditReceipt>}
     */
    async function applyEdits(app, operations, { liteGraph, sync, onApplied, atomic = false }) {
      const graph = app.rootGraph ?? app.graph
      if (graph === undefined || graph === null || liteGraph == null) throw new Error('ComfyUI graph is not ready')
      /** @type {any | null} */
      let snapshot = null
      if (atomic === true && typeof graph.serialize === 'function') {
        try { snapshot = JSON.parse(JSON.stringify(graph.serialize())) } catch { snapshot = null }
      }
      const batch = executeOperations(app, operations, liteGraph)
      if (batch.failed !== null && atomic === true) {
        /** @type {EditReceipt} */
        const receipt = {
          applied: 0,
          nodes: batch.nodes,
          links: batch.links,
          operations: [],
          failed: batch.failed,
          revision: null,
          syncError: null,
          state: 'rollback_failed',
        }
        if (snapshot !== null) {
          const restored = await restoreEditSnapshot(app, snapshot)
          if (restored) {
            receipt.state = 'rolled_back'
            receipt.nodes = graph._nodes?.length ?? receipt.nodes
            receipt.links = graph.links?.size ?? Object.keys(graph.links ?? {}).length
            await synchronizeResult(receipt, sync)
            throw new EditBatchError(receipt)
          }
        }
        // Restore failed: leave the partial canvas, finalize and sync so the Host sees it.
        finalizeEditorState(app, { applied: batch.applied, parts: batch.parts, touched: batch.touched, onApplied })
        receipt.applied = batch.applied.length
        receipt.operations = batch.applied
        receipt.nodes = graph._nodes?.length ?? receipt.nodes
        receipt.links = graph.links?.size ?? Object.keys(graph.links ?? {}).length
        await synchronizeResult(receipt, sync)
        throw new EditBatchError(receipt)
      }
      finalizeEditorState(app, { applied: batch.applied, parts: batch.parts, touched: batch.touched, onApplied })
      /** @type {EditReceipt} */
      const receipt = {
        applied: batch.applied.length,
        nodes: graph._nodes?.length ?? batch.nodes,
        links: graph.links?.size ?? Object.keys(graph.links ?? {}).length,
        operations: batch.applied,
        failed: batch.failed,
        revision: null,
        syncError: null,
        state: batch.failed === null ? 'completed' : 'partial',
      }
      await synchronizeResult(receipt, sync)
      // A sync failure must not roll the canvas back: the user may have edited since.
      if (batch.failed !== null || receipt.syncError !== null) throw new EditBatchError(receipt)
      return receipt
    }

    /**
     * Record a graph change the panel made in the active tab's history.
     *
     * ComfyUI captures the canvas after the user's own mouse and keyboard
     * input. A panel edit has neither, so the tab kept `isModified` false and
     * an older `activeState`: opening the same file again replaced the edit,
     * and loading that tab again brought back the graph from before it.
     * @param {any} app - the editor's `comfyAPI.app.app`.
     * @returns {void}
     */
    function captureEditorState(app) {
      const tracker = app?.extensionManager?.workflow?.activeWorkflow?.changeTracker
      try {
        if (typeof tracker?.captureCanvasState === 'function') tracker.captureCanvasState()
        else if (typeof tracker?.checkState === 'function') tracker.checkState()
      } catch {
        // History is the editor's; a refused capture must not fail the edit.
      }
    }

    /**
     * Capture the editor canvas as a PNG data URL.
     *
     * The panel is the only place that can see the graph: the Host stores the
     * workflow JSON, not the pixels. LiteGraph paints every node, link, and
     * widget on one 2D canvas, so its `toDataURL` is exactly what the user is
     * looking at — zoom, pan and selection included.
     */
    function captureGraph(app) {
      const canvas = app?.canvas?.canvas
      if (canvas === undefined || canvas === null || typeof canvas.toDataURL !== 'function') {
        throw new Error('The editor canvas is not ready; if ComfyUI is stopped, start it from the panel and retry')
      }
      let dataUrl = canvas.toDataURL('image/png')
      if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/png')) {
        throw new Error('The editor canvas refused to serialize as PNG')
      }
      // The result route rejects a body over 1_000_000 characters before the
      // command is answered, and the panel used to swallow that 413. Shrink
      // until the data URL fits, with room for the JSON around it, and report
      // the size actually sent.
      const budget = 900_000
      let width = canvas.width
      let height = canvas.height
      let source = canvas
      while (dataUrl.length > budget && width > 1 && height > 1
        && typeof document !== 'undefined' && typeof document.createElement === 'function') {
        const copy = document.createElement('canvas')
        width = Math.max(1, Math.round(width / 2))
        height = Math.max(1, Math.round(height / 2))
        copy.width = width
        copy.height = height
        copy.getContext('2d')?.drawImage(source, 0, 0, width, height)
        const next = copy.toDataURL('image/png')
        if (typeof next !== 'string' || !next.startsWith('data:image/png') || next.length >= dataUrl.length) break
        dataUrl = next
        source = copy
      }
      if (dataUrl.length > budget) {
        throw new Error('The screenshot is too large for the command channel; zoom out and retry')
      }
      return { kind: 'screenshot', dataUrl, width, height }
    }

    /**
     * Replace the editor's graph with a saved UI workflow.
     *
     * `loadGraphData` is the same entry ComfyUI's own Load uses: it cleans the
     * current graph, configures the new one, and runs the frontend's load
     * hooks. The saved camera is ignored (`restore_view` false) because synced
     * workflows strip view state; the caller frames the result instead.
     *
     * Its fourth argument is the workflow the graph belongs to. Passed null, the
     * frontend opens a temporary one — a second tab labelled "Unsaved
     * Workflow", with no file path for the next sync to report. Passed the
     * workflow the store already holds, the graph lands in that tab and keeps
     * its file identity.
     * @param {any} app - the editor's `comfyAPI.app.app`.
     * @param {any} workflow - a serialized UI workflow.
     * @param {any | null} [target] - the store's workflow for the file being loaded.
     * @returns {Promise<{nodes: number, links: number}>} the loaded graph's size.
     */
    async function applyWorkflowGraph(app, workflow, target = null) {
      if (workflow === null || typeof workflow !== 'object' || Array.isArray(workflow) || !Array.isArray(workflow.nodes)) {
        throw new Error('The saved workflow is not a ComfyUI UI workflow')
      }
      if (typeof app?.loadGraphData !== 'function') {
        throw new Error('This ComfyUI frontend cannot load a workflow; reload the panel')
      }
      await app.loadGraphData(workflow, true, false, target)
      const graph = app.rootGraphOrUndefined ?? app.rootGraph ?? app.graph
      graph?.setDirtyCanvas?.(true, true)
      const links = graph?.links instanceof Map ? graph.links.size : Object.keys(graph?.links ?? {}).length
      return { nodes: graph?._nodes?.length ?? workflow.nodes.length, links }
    }

    /**
     * The workflow the editor's store holds for `workflows/<name>.json`.
     *
     * Loading into this object keeps the file's tab, Save destination and
     * synced workflow name together.
     * @param {any} app - the editor's `comfyAPI.app.app`.
     * @param {string | null | undefined} name - the workflow name being loaded.
     * @returns {any | null} the store's workflow for that file, or null.
     */
    function fileWorkflow(app, name) {
      if (typeof name !== 'string' || name.length === 0) return null
      const manager = app?.extensionManager?.workflow
      if (typeof manager?.getWorkflowByPath !== 'function') return null
      return manager.getWorkflowByPath(`workflows/${name}.json`) ?? null
    }

    /**
     * Whether this tab is a draft the user has not saved to a file.
     *
     * ComfyUI names those tabs "Unsaved Workflow" and numbered copies. Loading
     * must replace one of these instead of opening another beside it.
     * @param {any} workflow - one entry of the store's `openWorkflows`.
     * @returns {boolean} true when the tab is temporary or carries that label.
     */
    function isDraftTab(workflow) {
      if (workflow === null || workflow === undefined) return false
      if (workflow.isTemporary === true) return true
      const label = tabLabel(workflow)
      return label !== null && UNSAVED_WORKFLOW.test(label)
    }

    /** @param {any} app - editor at the instant New session is clicked. @returns {boolean} */
    function hasUnsavedWorkflow(app) {
      const active = app?.extensionManager?.workflow?.activeWorkflow
      if (active?.isModified === true || openTabEntries(app).some(tab => tab.isModified === true)) return true
      // A newly imported graph can be temporary before the first edit.
      return isDraftTab(active) && (app.rootGraph ?? app.graph)?._nodes?.length > 0
    }

    /** 0-node graph used when the frontend does not publish `blankGraph`. */
    const BLANK_WORKFLOW = {
      last_node_id: 0,
      last_link_id: 0,
      nodes: [],
      links: [],
      groups: [],
      config: {},
      extra: {},
      version: 0.4,
    }

    /**
     * A graph with no nodes, cloned so the editor can mutate its own copy.
     *
     * `comfyAPI.defaultGraph.blankGraph` is the frontend's empty workflow.
     * A missing value, or one that already contains nodes, falls back to the
     * same shape. The default workflow is not empty and must not be used here.
     * @param {any} win - the editor iframe's window, if it is up.
     * @returns {any} a workflow whose `nodes` array is empty.
     */
    function blankWorkflowGraph(win) {
      const source = win?.comfyAPI?.defaultGraph?.blankGraph
      const candidate = source !== null && typeof source === 'object' && !Array.isArray(source) ? source : BLANK_WORKFLOW
      let copy
      try {
        copy = JSON.parse(JSON.stringify(candidate))
      } catch {
        copy = JSON.parse(JSON.stringify(BLANK_WORKFLOW))
      }
      if (!Array.isArray(copy.nodes) || copy.nodes.length !== 0) copy = JSON.parse(JSON.stringify(BLANK_WORKFLOW))
      if (!Array.isArray(copy.links)) copy.links = []
      return copy
    }

    /**
     * How many nodes the live graph has, or null when the graph is not readable.
     * @param {any} app - the editor's `comfyAPI.app.app`.
     * @returns {number | null}
     */
    function liveNodeCount(app) {
      const graph = app?.rootGraphOrUndefined ?? app?.rootGraph ?? app?.graph
      const nodes = graph?._nodes
      return Array.isArray(nodes) ? nodes.length : null
    }

    /**
     * Whether a session change should restore a tab, open a blank one, or stay off the mirror.
     *
     * A known tab is restored. No mirror, or an empty one, may open a blank tab.
     * An existing graph, or a summary that could not be read, is left alone.
     * @param {boolean} known - this page still has that session's tab open.
     * @param {{ found?: boolean, nodes?: number | null } | null | undefined} summary - `GET /api/comfyui/state`, or null when it could not be read.
     * @returns {'restore' | 'blank' | 'occupied'}
     */
    function sessionCanvasAction(known, summary) {
      if (known === true) return 'restore'
      if (summary?.found === false) return 'blank'
      if (summary?.found === true && summary.nodes === 0) return 'blank'
      return 'occupied'
    }

    /**
     * The mirror summary already returned by `GET /api/comfyui/state`.
     *
     * Only `found` and `nodes` are used, to decide whether a session this page
     * has never shown may be given a blank tab. The workflow body is not required.
     * @param {string} sessionId
     * @returns {Promise<{ found: boolean, nodes: number | null } | null>} null when the summary cannot be read.
     */
    async function readSessionMirror(sessionId) {
      if (typeof sessionId !== 'string' || sessionId.length === 0) return null
      try {
        const response = await fetch(`${STATE_URL}?sessionId=${encodeURIComponent(sessionId)}`, { cache: 'no-store' })
        if (!response.ok) return null
        const body = await response.json()
        if (body?.ok !== true) return null
        return {
          found: body.found === true,
          nodes: typeof body.nodes === 'number' ? body.nodes : null,
        }
      } catch {
        return null
      }
    }

    /**
     * Make `tab` the active graph again, when it is still open.
     * @param {any} app
     * @param {any} tab
     * @returns {Promise<boolean>} false when the tab is gone or did not become active.
     */
    async function showOpenTab(app, tab) {
      if (app == null || tab == null) return false
      if (!openTabEntries(app).includes(tab)) return false
      const manager = app.extensionManager?.workflow
      if (typeof manager?.isActive === 'function' && manager.isActive(tab) === true) return true
      await activateTab(app, tab)
      return typeof manager?.isActive !== 'function' || manager.isActive(tab) === true
    }

    /**
     * Close a temporary tab only when it is inactive and unmodified.
     * @param {any} app
     * @param {any} tab
     * @param {any} current - the tab that must stay.
     * @returns {Promise<void>}
     */
    async function closeIdleTab(app, tab, current) {
      if (tab == null || tab === current || tab.isModified === true) return
      const manager = app?.extensionManager?.workflow
      if (typeof manager?.closeWorkflow !== 'function') return
      if (typeof manager.isActive === 'function' && manager.isActive(tab) === true) return
      try {
        await manager.closeWorkflow(tab)
      } catch {
        // An extra blank tab is better than losing the graph the user was editing.
      }
    }

    /**
     * Open a new 0-node tab without replacing the one that is showing.
     *
     * `createNewTemporary` registers a new tab, then `loadGraphData` shows the
     * empty graph there. A null fourth argument writes the active tab, so it
     * is only the fallback. The live node count has to be 0 afterwards.
     * A frontend that writes the default graph, or replaces the current tab,
     * is rolled back from the live snapshot.
     * @param {any} app - the editor's `comfyAPI.app.app`.
     * @param {any} graph - a workflow whose `nodes` array is empty.
     * @returns {Promise<{ previous: any, active: any, nodes: number }>}
     */
    async function openBlankTab(app, graph) {
      const workflow = graph ?? blankWorkflowGraph(null)
      if (!Array.isArray(workflow?.nodes) || workflow.nodes.length !== 0) {
        throw new Error('The blank workflow is not empty')
      }
      const manager = app?.extensionManager?.workflow
      const previous = manager?.activeWorkflow ?? null
      let backup = null
      const live = app?.rootGraph ?? app?.graph
      if (typeof live?.serialize === 'function') {
        try { backup = JSON.parse(JSON.stringify(live.serialize())) } catch { backup = null }
      }
      if (backup == null) {
        const state = previous?.activeState ?? previous?.initialState ?? null
        if (state !== null && typeof state === 'object') {
          try { backup = JSON.parse(JSON.stringify(state)) } catch { backup = null }
        }
      }
      const restore = async () => {
        if (previous != null && backup != null) {
          try {
            await applyWorkflowGraph(app, backup, previous)
          } catch {
            // The caller reports the failed open. The previous tab stays listed.
          }
        }
      }
      let loaded
      try {
        const managerCreate = manager?.createNewTemporary
        const target = typeof managerCreate === 'function' ? managerCreate.call(manager, undefined, workflow) : null
        loaded = await applyWorkflowGraph(app, workflow, target ?? null)
      } catch (error) {
        await restore()
        throw error
      }
      const nodes = liveNodeCount(app)
      const active = manager?.activeWorkflow ?? null
      const previousKept = previous == null || openTabEntries(app).includes(previous)
      const openedNew = previous == null || (active != null && active !== previous)
      if (nodes !== 0 || loaded.nodes !== 0 || !previousKept || !openedNew) {
        await restore()
        throw new Error(nodes !== 0 || loaded.nodes !== 0
          ? 'The new tab is not an empty graph'
          : 'The current tab could not be kept')
      }
      return { previous, active, nodes: 0 }
    }

    /**
     * Point the editor at the graph that belongs to `sessionId`. Nothing here posts.
     *
     * The tab left behind is remembered. A known tab is activated, edits included.
     * An unknown session opens a new 0-node tab beside it. Failure leaves the
     * previous tab active again.
     * @param {any} app
     * @param {{ sessionId: string, from: string | null, tabs: Map<string, any>, blank: any }} move
     * @returns {Promise<{ action: 'restore' | 'blank', tab: any, nodes: number }>}
     */
    async function adoptSessionCanvas(app, { sessionId, from, tabs, blank }) {
      const manager = app?.extensionManager?.workflow
      const active = manager?.activeWorkflow ?? null
      if (typeof from === 'string' && from.length > 0 && from !== sessionId && active != null) tabs.set(from, active)
      const known = tabs.get(sessionId)
      try {
        if (known != null && openTabEntries(app).includes(known)) {
          if (await showOpenTab(app, known) !== true) throw new Error('The session tab did not become active')
          return { action: 'restore', tab: known, nodes: liveNodeCount(app) ?? 0 }
        }
        const opened = await openBlankTab(app, blank ?? blankWorkflowGraph(null))
        if (opened.active != null) tabs.set(sessionId, opened.active)
        return { action: 'blank', tab: opened.active, nodes: 0 }
      } catch (error) {
        const back = typeof from === 'string' ? tabs.get(from) : null
        if (back != null) await showOpenTab(app, back).catch(() => {})
        throw error
      }
    }

    /**
     * The open tab whose label is exactly `name`, when only one tab has it.
     *
     * `getWorkflowByPath` misses a tab whose path was not reindexed, and two
     * tabs can share a label. One match is the tab the user is naming; none
     * or several is not a guess.
     * @param {any} app - the editor's `comfyAPI.app.app`.
     * @param {string | null | undefined} name - the workflow name being loaded.
     * @returns {any | null} that tab, or null.
     */
    function namedOpenTab(app, name) {
      if (typeof name !== 'string' || name.length === 0) return null
      const matches = openTabEntries(app).filter(workflow => tabLabel(workflow) === name)
      return matches.length === 1 ? matches[0] : null
    }

    /**
     * The workflow object a load should land in, so the frontend does not open
     * a new temporary tab.
     *
     * A file the store knows wins, then a single open tab with that label,
     * then the active draft. Null is only for a load that has nowhere to land:
     * no named file, no matching tab, and the active tab is a different saved
     * file. The frontend then opens one temporary tab, which is the first draft
     * rather than a second one.
     * @param {any} app - the editor's `comfyAPI.app.app`.
     * @param {string | null | undefined} name - the workflow name being loaded.
     * @returns {any | null} the workflow that owns the loaded graph.
     */
    function loadTarget(app, name) {
      const file = fileWorkflow(app, name)
      if (file !== null && file !== undefined) return file
      const named = namedOpenTab(app, name)
      if (named !== null) return named
      const active = app?.extensionManager?.workflow?.activeWorkflow ?? null
      if (isDraftTab(active)) return active
      return null
    }

    /**
     * Close a draft that a load just left, when it has no edits to keep.
     *
     * Opening a file's own tab used to leave the previous "Unsaved Workflow"
     * beside it. A modified draft stays: that work is not the graph this load
     * replaced, and only the user can discard it. The store removes a tab by
     * path, so a draft whose path was rewritten onto the file just opened is
     * left in place: closing it would remove that file too.
     * @param {any} app - the editor's `comfyAPI.app.app`.
     * @param {any} previous - the tab that was active before the load.
     * @param {any} target - the workflow the load landed in.
     * @returns {Promise<void>}
     */
    async function closeReplacedDraft(app, previous, target) {
      if (previous === null || previous === undefined || previous === target) return
      if (!isDraftTab(previous) || previous.isModified === true) return
      if (typeof previous.path === 'string' && previous.path === target?.path) return
      const manager = app?.extensionManager?.workflow
      if (typeof manager?.isActive === 'function' && manager.isActive(previous) === true) return
      if (typeof manager?.closeWorkflow !== 'function') return
      try {
        await manager.closeWorkflow(previous)
      } catch {
        // The loaded graph is already showing. A draft that will not close
        // is the old extra tab, not a failed load.
      }
    }

    /**
     * Load a saved workflow and prove the Host received it.
     *
     * `syncNow` reports a failed state POST through the bar and returns, so a
     * caller that ignores it would tell the model the load succeeded while the
     * Host still mirrors the previous graph. Here the sync result is load-bearing:
     * a workflow that loaded but did not reach the Host is an error.
     * @param {any} app - the editor's `comfyAPI.app.app`.
     * @param {any} workflow - a serialized UI workflow.
     * @param {{fit: (app: any) => Promise<unknown>, sync: () => Promise<boolean>, name?: string | null}} hooks
     *   `fit` frames the loaded graph; `sync` reports whether the state POST
     *   landed; `name` is the workflow the Host asked for, so a file-backed
     *   load can land in its own tab instead of opening another draft.
     * @returns {Promise<{applied: number, nodes: number, links: number, operations: {op: string}[]}>}
     */
    async function loadWorkflow(app, workflow, { fit, sync, name = null }) {
      if (name && !fileWorkflow(app, name)) await refreshWorkflowFiles(app)
      const previous = app?.extensionManager?.workflow?.activeWorkflow ?? null
      const target = loadTarget(app, name)
      const value = await applyWorkflowGraph(app, workflow, target)
      await closeReplacedDraft(app, previous, target)
      // Synced workflows carry no camera, so frame the loaded graph instead of
      // leaving it wherever the previous workflow was panned to. A framing
      // failure must not fail the load.
      await fit(app).catch(() => {})
      if (!(await sync())) {
        throw new Error('The workflow loaded, but the Host did not receive it; retry Sync')
      }
      return { applied: 1, nodes: value.nodes, links: value.links, operations: [{ op: 'load_workflow' }] }
    }

    /**
     * Load one tab's own state into the canvas, without reading the file.
     *
     * A tab that is already open keeps its edits in `activeState`, so this is
     * what "switch to that tab" means: the graph the user left there, not the
     * file's older copy.
     * @param {any} app - the editor's `comfyAPI.app.app`.
     * @param {any} workflow - the store's workflow for that tab.
     * @returns {Promise<{nodes: number, links: number}>} the loaded graph's size.
     */
    async function activateTab(app, workflow) {
      if (workflow?.isLoaded !== true && typeof workflow?.load === 'function') await workflow.load()
      const state = workflow?.activeState ?? workflow?.initialState
      if (state === null || state === undefined) throw new Error('That tab has no graph to load')
      return applyWorkflowGraph(app, JSON.parse(JSON.stringify(state)), workflow)
    }

    /**
     * Switch the editor to a tab that is already open.
     * @param {any} app - the editor's `comfyAPI.app.app`.
     * @param {{name?: string | null, path?: string | null}} target - which tab; see `findTab`.
     * @param {{fit: (app: any) => Promise<unknown>, sync: () => Promise<boolean>}} hooks - framing and mirroring.
     * @returns {Promise<{switched: string, path: string, nodes: number, links: number}>} the tab that is now active.
     */
    async function switchTab(app, target, { fit, sync }) {
      const workflow = findTab(app, target)
      const value = await activateTab(app, workflow)
      await fit(app).catch(() => {})
      if (!(await sync())) throw new Error('The tab switched, but the Host did not receive it; retry Sync')
      return { switched: tabLabel(workflow) ?? workflow.path, path: workflow.path, nodes: value.nodes, links: value.links }
    }

    /**
     * Close one tab the user asked to close.
     *
     * A tab with a file and unsaved changes goes through ComfyUI's own dialog,
     * which offers save, close-without-saving, and cancel; the command returns
     * while that dialog is open, because the user may answer long after a
     * command's lifetime. Everything the dialog needs is checked *before* that
     * answer, so `awaiting-confirmation` only ever means a dialog is really
     * open. A temporary tab with changes is refused: it has no file to save
     * them to, and only the user can decide to discard them.
     * @param {any} app - the editor's `comfyAPI.app.app`.
     * @param {{name?: string | null, path?: string | null}} target - which tab; see `findTab`.
     * @param {{sync: () => Promise<boolean>}} hooks - mirroring after the close.
     * @returns {Promise<{status: 'closed' | 'awaiting-confirmation', name: string, path: string, remaining?: (string | null)[]}>} what happened.
     */
    async function closeTab(app, target, { sync }) {
      const workflow = findTab(app, target)
      const label = tabLabel(workflow) ?? workflow.path
      if (workflow.isModified === true) {
        if (workflow.isTemporary === true) {
          throw new Error(`The tab "${label}" has unsaved changes and no file to save them to; ask the user to close it in ComfyUI, or save it as a workflow first`)
        }
        const dialog = app?.extensionManager?.dialog
        const manager = app?.extensionManager?.workflow
        if (typeof dialog?.confirm !== 'function' || typeof manager?.saveWorkflow !== 'function') {
          throw new Error('This ComfyUI frontend cannot ask whether to save; close the tab in its own UI')
        }
        void closeModifiedTab(app, workflow, { dialog, sync }).catch(error => {
          console.error('dsh-comfyui: closing the tab failed', error)
        })
        return { status: 'awaiting-confirmation', name: label, path: workflow.path }
      }
      await performClose(app, workflow, { sync })
      return { status: 'closed', name: label, path: workflow.path, remaining: readTabs(app).map(tab => tab.name) }
    }

    /**
     * Ask the user whether to save, then close — through ComfyUI's own dialog.
     * @param {any} app - the editor's `comfyAPI.app.app`.
     * @param {any} workflow - the tab's workflow; it has a file and unsaved changes.
     * @param {{dialog: any, sync: () => Promise<boolean>}} hooks - the dialog that asks, and mirroring.
     * @returns {Promise<void>} resolves once the tab closed, or the user cancelled.
     */
    async function closeModifiedTab(app, workflow, { dialog, sync }) {
      const manager = app?.extensionManager?.workflow
      const label = tabLabel(workflow) ?? workflow.path
      // `dirtyClose` is the dialog ComfyUI itself shows on a tab's ×: confirm
      // saves, deny closes without saving, cancel keeps the tab.
      const answer = await dialog.confirm({
        title: 'Close a workflow',
        message: `"${label}" has unsaved changes.`,
        type: 'dirtyClose',
        itemList: [workflow.path],
        denyLabel: 'Close without saving',
      })
      if (answer !== true && answer !== false) return
      if (answer === true) {
        try {
          await manager.saveWorkflow(workflow)
        } catch (error) {
          // Losing the work is worse than a close the user has to repeat.
          console.error('dsh-comfyui: the workflow did not save, so its tab stays open', error)
          return
        }
      }
      await performClose(app, workflow, { sync })
    }

    /**
     * Remove a tab from the editor, moving the active tab first when needed.
     *
     * The store's close drops the entry without touching the canvas, so closing
     * the active tab would leave the editor showing a workflow it no longer
     * lists. With a neighbour we move to it; as the last tab we ask the editor
     * for its default workflow, which is what ComfyUI's own close does.
     * @param {any} app - the editor's `comfyAPI.app.app`.
     * @param {any} workflow - the tab's workflow.
     * @param {{sync: () => Promise<boolean>}} hooks - mirroring after the close.
     * @returns {Promise<void>} resolves once the tab is closed.
     */
    async function performClose(app, workflow, { sync }) {
      const manager = app?.extensionManager?.workflow
      if (typeof manager?.closeWorkflow !== 'function') {
        throw new Error('This ComfyUI frontend cannot close a tab; reload the panel')
      }
      const active = typeof manager.isActive === 'function' && manager.isActive(workflow) === true
      if (active) {
        const neighbour = openTabEntries(app).find(entry => entry !== workflow)
        if (neighbour !== undefined) await activateTab(app, neighbour)
        else if (typeof app?.loadGraphData === 'function') await app.loadGraphData()
      }
      manager.closeWorkflow(workflow)
      if (!(await sync())) throw new Error('The tab closed, but the Host did not receive it; retry Sync')
    }

    /**
     * The editor surface one sync reads, bound to the app it was read from.
     *
     * A push needs exactly these seven facts and nothing else from the iframe,
     * which is what lets test/client-ops.mjs drive the loop with a fake editor.
     * @param {any} app - the editor's `comfyAPI.app.app`.
     * @param {Window | null | undefined} win - the editor iframe's window, for the socket id.
     * @returns {any} the adapter `createSync` consumes.
     */
    function editorAdapter(app, win) {
      const graph = app.rootGraph ?? app.graph
      return {
        graph: () => graph,
        serialize: () => graph.serialize(),
        selection: () => Object.keys(app.canvas?.selected_nodes ?? {})
          .map(Number)
          .filter(Number.isInteger),
        name: () => workflowNameFromEditor(app),
        tabs: () => readTabs(app),
        clientId: () => frontendClientId(win, app),
        project: () => projectGraph(app),
        toPrompt: () => app.graphToPrompt(),
      }
    }

    /**
     * The sync loop with no browser around it.
     *
     * A push used to mix serialization, the camera strip, the generation
     * guard, the name rule, prompt conversion, the POST body, revision
     * adoption and React state updates. Everything but the transport and the
     * rendering lives here, so the same decisions run against a fake editor
     * and a fake `post` in test/client-ops.mjs.
     * @param {object} options - the loop's collaborators.
     * @param {string | null | undefined} options.sessionId - the session every push reports under; a missing id posts nothing.
     * @param {() => any | null} options.editor - returns the adapter for the editor to sync now, or null before the panel has booted it.
     * @param {(payload: any) => Promise<any | null>} options.post - sends one state body and resolves to its parsed response, or null when the body cannot be parsed.
     * @param {() => number} options.now - the clock for the last-sync stamp.
     * @param {() => void} [options.onPost] - called once a push decides to post, so the caller can show its pending state. A superseded push does not call it.
     * @param {() => string} [options.bridgeError] - the message for a push whose editor exposes no graph.
     * @param {() => boolean} [options.allow] - when false, a push posts nothing and does not read the editor. The canvas is moving between sessions.
     * @returns {{push: (force?: boolean) => Promise<any>, snapshot: () => any, reset: () => void, adopt: (name: string) => void, settled: () => Promise<any>}}
     *   `push` reports the decision; `snapshot` reads what the last successful
     *   push left; `reset` forgets the signature and names, as an iframe reload
     *   must; `adopt` remembers a name the panel itself put into the editor so
     *   the next push does not report it as a user rename; `settled` waits for
     *   the newest push that decided to post.
     */
    function createSync({ sessionId, editor, post, now, onPost, bridgeError, allow }) {
      let revision = 0
      let pushSeq = 0
      let lastJson = ''
      /** The tab list travels outside the graph, so it needs its own signature. */
      let lastTabsJson = ''
      let lastClientId = null
      /** @type {string | null | undefined} */
      let lastEditorName
      /** @type {string | null | undefined} */
      let lastHostName
      /** @type {string | null} */
      let displayName = null
      let lastNodes = 0
      let lastLinks = 0
      let lastTabs = 0
      let lastAt = 0
      /**
       * Bumped only by a push that will try to post. A quiet tick must not
       * take a number: it would cancel an in-flight post that the Host is
       * about to accept, and the next tick would then see no change.
       */
      let generation = 0
      /**
       * The newest push that has decided to post. An older call waits for this
       * instead of reporting failure while that newer snapshot is on its way.
       * @type {Promise<any>}
       */
      let latest = Promise.resolve({ posted: false })

      /**
       * What the last successful sync left behind, for a caller that has no
       * state of its own.
       * @returns {{revision: number, name: string | null, nodes: number, links: number, tabs: number, at: number}} the remembered snapshot.
       */
      function snapshot() {
        return { revision, name: displayName, nodes: lastNodes, links: lastLinks, tabs: lastTabs, at: lastAt }
      }

      /**
       * Forget the last signature and both names, so the next push reports them
       * again. A reloaded editor is a different editor, even when its
       * autosaved graph serializes the same.
       * @returns {void}
       */
      function reset() {
        lastJson = ''
        lastTabsJson = ''
        lastEditorName = undefined
        lastHostName = undefined
      }

      /**
       * Remember a name the panel bound into the editor's tab, so the next push
       * does not report the panel's own rename as one the user just made.
       * @param {string} name - the name the editor now carries.
       * @returns {void}
       */
      function adopt(name) {
        lastEditorName = name
      }

      /**
       * Post one editor snapshot to the Host unless it is unchanged.
       * @param {boolean} [force] - post even when the graph and the name are unchanged.
       * @returns {Promise<any>} `{posted, revision, name, nodes, links, at, adoptName}`.
       */
      async function push(force = false) {
        if (sessionId === undefined || sessionId === null) return { posted: false, ...snapshot() }
        if (allow?.() === false) return { posted: false, held: true, ...snapshot() }
        return pushOnce(force)
      }

      /**
       * The body of one push, after the session check.
       * @param {boolean} force - post even when nothing changed.
       * @returns {Promise<any>} what the caller should render.
       */
      async function pushOnce(force) {
        const view = editor()
        if (view === null || view === undefined) throw new Error(bridgeError?.() ?? 'The editor is not ready')
        const graph = view.graph()
        if (graph === null || graph === undefined || typeof graph.serialize !== 'function') {
          throw new Error(bridgeError?.() ?? 'The editor is not ready')
        }
        // ComfyUI addresses execution events to the client that queued the
        // prompt, so the Host has to queue as this iframe or the run never
        // appears in the panel's own queue, previews, or history. Both sources
        // matter: the editor's socket id, and the window that assigned it.
        const clientId = view.clientId()
        if (clientId !== lastClientId) {
          lastClientId = clientId
          force = true
        }
        const workflow = JSON.parse(JSON.stringify(view.serialize()))
        // The frontend stamps `extra.ds` (zoom and pan) on every serialization,
        // so scrolling, zooming, or resizing the panel would otherwise look
        // like an edit and grow the revision the model reads.
        if (workflow.extra !== null && typeof workflow.extra === 'object') {
          delete workflow.extra.ds
          if (Object.keys(workflow.extra).length === 0) delete workflow.extra
        }
        const selection = view.selection()
        const json = `${JSON.stringify(workflow)}|${selection.join(',')}`
        // The name lives outside the graph JSON, so a rename alone would never
        // reach the Host. It travels only when it changed, and the first sync
        // reports a file the editor already had: a quiet re-sync must not clear
        // a name that a workflow tool gave this session.
        const editorName = view.name()
        // The open tabs are page state beside the graph: switching a tab changes
        // none of the graph JSON, so without their own comparison the Host would
        // keep a tab list from before the switch.
        const tabs = view.tabs()
        const tabsJson = JSON.stringify(tabs)
        const firstSync = lastEditorName === undefined
        const renamed = firstSync ? editorName !== null : lastEditorName !== editorName
        if (!force && json === lastJson && !renamed && tabsJson === lastTabsJson) {
          return { posted: false, ...snapshot() }
        }
        // Taken before the prompt conversion and the POST, so a slower push
        // carries an earlier stamp even when its response arrives last. Not
        // named `syncedAt`: that string is the bar's "synced at" label. A quiet
        // tick never reaches here, so it cannot supersede a push that is posting.
        const started = ++generation
        const pushedAt = now() * 1000 + (pushSeq % 1000)
        pushSeq += 1
        /** @type {(value: any) => void} */
        let finish = () => {}
        /** @type {(error: unknown) => void} */
        let fail = () => {}
        const run = new Promise((resolve, reject) => {
          finish = resolve
          fail = reject
        })
        // Assigned before `send` can await, so a push that loses the race waits
        // for this promise and never for itself.
        latest = run
        // A newer push owns the bar, while an edit receipt needs the revision
        // acknowledged for its own snapshot.
        /** @param {number | null} [hostRevision] */
        const latestView = async (hostRevision = null) => ({ ...await latest, hostRevision })
        void send().then(finish, fail)
        return run

        /**
         * Post this snapshot, or wait for the newer one that took the generation.
         * @returns {Promise<any>} the current bar state and this snapshot's acknowledged revision.
         */
        async function send() {
          let semantic = null
          try {
            semantic = view.project()
          } catch {
            // A projection failure must not block the raw workflow sync.
          }
          let prompt = null
          try {
            const converted = await view.toPrompt()
            prompt = converted?.output ?? null
          } catch {
            // A graph that cannot be converted yet (missing links, empty graph)
            // still syncs; the run tool will report the missing prompt.
          }
          // A newer push started while this one was converting the graph. Posting
          // this snapshot would store an older workflow under a higher revision.
          // Let the newer push render its result. This snapshot has no receipt.
          if (started !== generation) return latestView()
          lastJson = json
          lastTabsJson = tabsJson
          onPost?.()
          revision += 1
          const nodes = Array.isArray(workflow.nodes) ? workflow.nodes.length : 0
          const links = Array.isArray(workflow.links) ? workflow.links.length : 0
          try {
            const saved = await post({
              sessionId,
              workflow,
              prompt,
              semantic,
              revision,
              clientId,
              // The file the editor has open, on every push: the Host drops a name
              // that no longer describes the canvas, and a quiet re-sync would
              // otherwise leave the old one attached.
              file: editorName,
              pushedAt,
              tabs,
              // A canvas without a file reports only that. `file: null` is what
              // tells the Host to drop a name that came from a file, while a name a
              // workflow tool gave the canvas survives a temporary tab.
              ...(renamed && editorName !== null ? { name: editorName } : {}),
            })
            const savedRevision = Number.isSafeInteger(saved?.revision) ? saved.revision : null
            const hostRevision = saved?.accepted === true ? savedRevision : null
            // A response can arrive after a newer snapshot takes over the bar.
            // Keep the acknowledgement for this push even in that case.
            if (started !== generation) return latestView(hostRevision)
            if (saved?.accepted === false) throw new Error('The Host already received a newer workflow snapshot')
            // The Host keeps the revision monotonic across page reloads, so adopt
            // its number even when an older Host lacks snapshot acknowledgement.
            revision = Math.max(revision, savedRevision ?? revision)
            lastEditorName = editorName
            const hostName = typeof saved?.name === 'string' && saved.name.length > 0 ? saved.name : null
            // Only a name the Host *changed* is pushed into the editor: a steady
            // name must not fight a file the user opened in the meantime.
            const hostRenamed = lastHostName !== hostName
            lastHostName = hostName
            // An unparseable body says nothing about the name; a body without one
            // means the Host cleared it.
            if (saved !== null && saved !== undefined) displayName = hostName
            lastNodes = nodes
            lastLinks = links
            lastTabs = tabs.length
            lastAt = now()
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
            }
          } catch (error) {
            // A newer push owns the bar. This POST has no acknowledgement.
            if (started !== generation) return latestView()
            // The signature no longer matches what the Host holds, so the next
            // tick has to retry this graph instead of skipping it as unchanged.
            lastJson = ''
            throw error
          }
        }
      }

      /** @returns {Promise<any>} the newest push that decided to post. */
      function settled() {
        return latest
      }

      return { push, snapshot, reset, adopt, settled }
    }

    function ComfyPanel({ sessionId, t, compact, assistantOpen, onToggleAssistant, onDraft, panelDirtyRef, panelSessionRef, onSession }) {
      const iframeRef = useRef(null)
      /** Tabs this document has shown, keyed by the session that was mirroring them. */
      const canvasBox = useRef({
        tabs: /** @type {Map<string, any>} */ (new Map()),
        hold: false,
        ready: /** @type {string | null} */ (null),
        pending: /** @type {any} */ (null),
        from: /** @type {string | null} */ (null),
        deferred: false,
      })
      const appRef = useRef(null)
      const lastForcedAtRef = useRef(0)
      /** Set by an iframe load: the next tick must post even if it looks unchanged. */
      const forceNextRef = useRef(false)
      const fittedRef = useRef(false)
      /** `name -> whether workflows/<name>.json exists`, so each name is asked once. */
      const workflowFileCacheRef = useRef(new Map())
      const [status, setStatus] = useState('loading')
      const [bootSeconds, setBootSeconds] = useState(0)
      const [stats, setStats] = useState({ nodes: 0, links: 0, revision: 0, name: null, tabs: 0 })
      const [message, setMessage] = useState('')
      const [run, setRun] = useState(null)
      const runRef = useRef(null)
      runRef.current = run
      /** Pending fallback for a successful Cancel; see `cancelRun`. */
      const cancelTimerRef = useRef(null)
      /** Bumped once a second while a run with a start time is on screen. */
      const [runClock, setRunClock] = useState(0)
      const [previewUrl, setPreviewUrl] = useState('')
      const [lastSyncAt, setLastSyncAt] = useState(0)
      const [notice, setNotice] = useState(null)
      const eventRef = useRef({ pending: null, timer: null, sentAt: 0 })
      const servicePoll = useRef(null)
      /** Bumped by `reload()`: a new key is a new iframe element. */
      const [frameKey, setFrameKey] = useState(0)
      const previousService = useRef(null)
      const [service, setService] = useState(null)
      const [page, setPage] = useState('canvas')
      const canvasButton = useRef(/** @type {HTMLButtonElement | null} */ (null))
      // Clicks on page whitespace and disappearing controls can leave focus on body.
      // Listen after menus and the Assistant have had a chance to consume Escape.
      useEffect(() => {
        if (page === 'canvas' || (compact && assistantOpen)) return undefined
        const escape = event => {
          if (event.key !== 'Escape' || event.defaultPrevented || event.repeat || isComposingKey(event)) return
          const desk = canvasButton.current?.closest('.dsh-comfyui-desk')
          if (!desk?.getClientRects().length || desk.closest('[inert], [aria-hidden="true"]')) return
          if (event.target !== document.body && event.target !== document && !desk.contains(event.target)) return
          if (document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return
          event.preventDefault()
          event.stopPropagation()
          const back = /** @type {HTMLButtonElement | null} */ (desk.querySelector('.dsh-comfyui-library [data-back]'))
          if (back) return back.click()
          setPage('canvas')
          canvasButton.current?.focus()
        }
        document.addEventListener('keydown', escape)
        return () => document.removeEventListener('keydown', escape)
      }, [page, compact, assistantOpen])
      const discovery = useRef(null)
      const [serviceEdits, setServiceEdits] = useState({})
      const { values: form, dirty: settingsDirty, editable, needsSave } = serviceForm(service, serviceEdits)
      const [serviceReadError, setServiceReadError] = useState(false)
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
      // Read by the boot clock below; the overlay recomputes the same two facts
      // through `overlayPlan` so the rule itself stays testable.
      const serverStarting = service !== null
        && (service.state === 'starting' || service.state === 'restarting')
      const serverStopped = service !== null && service.health === false && !serverStarting && !probeMissed(service)
      // A number, not the snapshot: the interval must not be rebuilt by every
      // response, or each fetch would schedule the next one immediately.
      const servicePeriod = servicePollMs(service)

      const readApp = useCallback(() => {
        const app = panelApp(iframeRef.current?.contentWindow)
        if (app === null) return null
        appRef.current = app
        return app
      }, [])

      const readEditor = useCallback(() => {
        const app = readApp()
        return app === null ? null : editorAdapter(app, iframeRef.current?.contentWindow)
      }, [readApp])

      const previewRef = useRef(false)
      useLayoutEffect(() => {
        panelDirtyRef.current = () => settingsDirty || previewRef.current || hasUnsavedWorkflow(readApp())
        return () => { panelDirtyRef.current = null }
      }, [panelDirtyRef, settingsDirty, readApp])

      // One loop per session: it owns the last signature, both names and the
      // revision, which have to survive every re-render.
      const loopRef = useRef(null)
      // Kept in refs so the loop always calls the current locale-bound `post`
      // and translator without being rebuilt when the locale changes.
      const tRef = useRef(t)
      tRef.current = t
      const postRef = useRef(null)
      const post = useCallback(async payload => {
        // The body names the session the push captured. An in-flight push from
        // the previous session must not be retargeted by the query string.
        const id = typeof payload?.sessionId === 'string' && payload.sessionId.length > 0 ? payload.sessionId : sessionId
        const response = await fetch(`${STATE_URL}?sessionId=${encodeURIComponent(id)}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        })
        if (!response.ok) throw new Error(`${t('syncFailed')} HTTP ${response.status}`)
        return response.json().catch(() => null)
      }, [sessionId, t])
      postRef.current = post
      // The first session adopts whatever the iframe restored. A later id holds
      // the mirror until that session's own tab is the one on screen.
      if (canvasBox.current.ready === null && typeof sessionId === 'string' && sessionId.length > 0) {
        canvasBox.current.ready = sessionId
      }
      if (canvasBox.current.ready !== sessionId) canvasBox.current.hold = true
      if (loopRef.current === null || loopRef.current.sessionId !== sessionId) {
        loopRef.current = {
          sessionId,
          sync: createSync({
            sessionId,
            editor: readEditor,
            post: payload => postRef.current(payload),
            now: () => Date.now(),
            onPost: () => {
              // A post makes this graph the known one, so an iframe load's
              // pending invalidation is satisfied.
              forceNextRef.current = false
              setStatus('syncing')
              setMessage('')
            },
            bridgeError: () => tRef.current('bridgeUnavailable'),
            allow: () => canvasBox.current.hold !== true && canvasBox.current.ready === sessionId,
          }),
        }
      }
      const loop = loopRef.current.sync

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
          if (!request.signal.aborted) setServiceReadError(true)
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
          setServiceNote({
            tone: 'error',
            launch: action === 'start' || action === 'restart',
            text: signal.aborted ? t('serverTimedOut') : `${t(action === 'check' ? 'serverCheckFailed' : 'serverFailed')}: ${error instanceof Error ? error.message : String(error)}`,
          })
        } finally {
          setServiceBusy(false)
        }
      }

      /**
       * Adopt a name the Host holds for this session.
       *
       * The bar always shows it. The editor's tab follows only when the file
       * really exists, so a stale session label cannot redirect Save.
       * @param {any} app - the editor's `comfyAPI.app.app`.
       * @param {string} name - the Host's name for this session's workflow.
       * @returns {Promise<boolean>} whether the editor's label changed.
       */
      const adoptWorkflowName = useCallback(async (app, name) => {
        const win = iframeRef.current?.contentWindow
        if (win === null || win === undefined) return false
        if (typeof name !== 'string' || name.length === 0) return false
        const cache = workflowFileCacheRef.current
        let exists = cache.get(name)
        if (exists === undefined) {
          exists = await workflowFileExists(win, name)
          cache.set(name, exists)
        }
        if (!exists) return false
        if (!bindWorkflowLabel(app, name)) return false
        // The editor now carries the name, so the next sync must not report it
        // back as if it were a rename the user just made.
        loopRef.current?.sync.adopt(name)
        return true
      }, [])

      /**
       * Render one push's decision.
       *
       * These updates used to sit inside the push callback; keeping them here
       * leaves the loop free of React while both callers (the timer and the
       * manual sync) still show the same result.
       * @param {any} app - the editor the push read.
       * @param {any} result - the object `sync.push` resolved with.
       * @returns {void}
       */
      const applySync = useCallback((app, result) => {
        if (result.posted !== true) return
        setStats({ nodes: result.nodes, links: result.links, revision: result.revision, name: result.name, tabs: result.tabs })
        // A tool can name the session (save, load) while the panel is open; the
        // editor's tab follows when the file it names really exists.
        if (result.adoptName !== null) void adoptWorkflowName(app, result.adoptName)
        setLastSyncAt(result.at)
        setStatus('ready')
        // A fresh editor opens at ComfyUI's default camera, which leaves parts
        // of the graph off-screen. Frame it once. A later sync must not jump
        // the camera out from under the user.
        if (!fittedRef.current && visibleRect(app.canvas) !== null
          && nodeBounds(app.rootGraph ?? app.graph) !== null) {
          fittedRef.current = true
          void frameLoadedGraph(app).catch(() => {})
        }
      }, [adoptWorkflowName])

      const pushNow = useCallback(async (force) => {
        const app = readApp()
        if (app === null) {
          setStatus('loading')
          setMessage(t('bridgeUnavailable'))
          return { posted: false }
        }
        try {
          const result = await loop.push(force)
          applySync(app, result)
          return result
        } catch (error) {
          setStatus('error')
          setMessage(error instanceof Error ? error.message : String(error))
          throw error
        }
      }, [applySync, loop, readApp, t])

      const syncNow = useCallback(async (force = true) => {
        try {
          return (await pushNow(force)).posted === true
        } catch {
          return false
        }
      }, [pushNow])

      const sessionCanvasRef = useRef({ pushNow, readApp, onSession })
      sessionCanvasRef.current = { pushNow, readApp, onSession }

      /**
       * Open a 0-node tab for a new session while this session is still current.
       *
       * Returns true when that tab is showing and the mirror is held. Returns
       * null when the editor is not up yet: the conversation may still switch,
       * and sync stays held until a blank tab exists. Returns false when the
       * editor was up but the blank tab failed; the previous tab is back and
       * the caller must not change sessions.
       * @returns {Promise<true | false | null>}
       */
      const prepareNew = useCallback(async () => {
        const box = canvasBox.current
        const app = readApp()
        if (app === null) {
          box.deferred = true
          return null
        }
        box.deferred = false
        if (box.pending != null) return false
        const from = sessionId
        const active = app.extensionManager?.workflow?.activeWorkflow ?? null
        box.hold = true
        box.from = from
        if (active != null) box.tabs.set(from, active)
        try {
          await loop.settled()
          const opened = await openBlankTab(app, blankWorkflowGraph(iframeRef.current?.contentWindow))
          if (canvasBox.current.from !== from) throw new Error('The session changed while opening a blank tab')
          box.pending = opened.active
          return true
        } catch (error) {
          box.pending = null
          const previous = typeof from === 'string' ? box.tabs.get(from) : null
          const restored = previous == null || await showOpenTab(app, previous).catch(() => false)
          box.from = null
          box.hold = restored === true ? false : true
          if (restored === true && typeof from === 'string') box.ready = from
          if (restored === true) {
            loop.reset()
            try { await pushNow(true) } catch { /* the tick retries the restored graph */ }
          }
          setStatus('error')
          setMessage(error instanceof Error ? error.message : String(error))
          return false
        }
      }, [loop, pushNow, readApp, sessionId])

      /** Drop a prepared blank tab and mirror the session that is still current. */
      const abortNew = useCallback(async () => {
        const box = canvasBox.current
        const app = readApp()
        const blank = box.pending
        const from = box.from ?? box.ready
        const previous = typeof from === 'string' ? box.tabs.get(from) : null
        box.pending = null
        box.from = null
        box.deferred = false
        const restored = previous == null || await showOpenTab(app, previous).catch(() => false)
        if (app != null && blank != null) await closeIdleTab(app, blank, previous)
        if (restored !== true) {
          box.hold = true
          return
        }
        box.hold = false
        if (typeof from === 'string') box.ready = from
        loop.reset()
        try { await pushNow(true) } catch { /* the tick retries */ }
      }, [loop, pushNow, readApp])

      useLayoutEffect(() => {
        if (panelSessionRef == null) return undefined
        panelSessionRef.current = { prepareNew, abortNew }
        return () => {
          if (panelSessionRef.current?.prepareNew === prepareNew) panelSessionRef.current = null
        }
      }, [abortNew, panelSessionRef, prepareNew])

      // Bind the open editor to the session id without posting the previous graph.
      useEffect(() => {
        const box = canvasBox.current
        if (box.ready === sessionId && box.pending == null && box.hold !== true) return undefined
        let cancelled = false
        /** @type {ReturnType<typeof setTimeout> | undefined} */
        let timer
        const target = sessionId
        const attempt = async () => {
          if (cancelled) return
          const app = sessionCanvasRef.current.readApp()
          if (app === null) {
            timer = setTimeout(() => { void attempt() }, 400)
            return
          }
          const sync = loopRef.current?.sync
          try {
            await sync?.settled?.()
            if (cancelled) return
            if (box.pending != null) {
              const active = app.extensionManager?.workflow?.activeWorkflow ?? null
              if (active !== box.pending || liveNodeCount(app) !== 0) {
                throw new Error('The new tab is not an empty graph')
              }
              box.tabs.set(target, box.pending)
              box.pending = null
              box.from = null
            } else {
              const known = box.tabs.get(target)
              const knownOpen = known != null && openTabEntries(app).includes(known)
              if (!knownOpen) {
                const summary = await readSessionMirror(target)
                if (cancelled) return
                if (sessionCanvasAction(false, summary) === 'occupied') {
                  setStatus('error')
                  setMessage('This session already has a graph. This page will not overwrite it.')
                  return
                }
              }
              box.from = box.ready
              await adoptSessionCanvas(app, {
                sessionId: target,
                from: box.ready,
                tabs: box.tabs,
                blank: blankWorkflowGraph(iframeRef.current?.contentWindow),
              })
              if (cancelled) return
              box.from = null
            }
            if (cancelled) return
            box.deferred = false
            box.ready = target
            box.hold = false
            sync?.reset()
            try {
              await sessionCanvasRef.current.pushNow(true)
            } catch {
              // The canvas is already this session's graph. The tick retries the post.
            }
          } catch (error) {
            if (cancelled) return
            const back = typeof box.from === 'string' ? box.from : box.ready
            const deferred = box.deferred === true
            box.pending = null
            box.from = null
            box.deferred = false
            if (!deferred && typeof back === 'string' && back !== target) {
              await showOpenTab(app, box.tabs.get(back)).catch(() => {})
              box.ready = back
              box.hold = false
              sessionCanvasRef.current.onSession?.(back)
            } else {
              box.hold = true
            }
            setStatus('error')
            setMessage(error instanceof Error ? error.message : String(error))
          }
        }
        void attempt()
        return () => {
          cancelled = true
          clearTimeout(timer)
        }
      }, [sessionId])

      const applyOperations = useCallback(async (app, operations, options = {}) => {
        return applyEdits(app, operations, {
          liteGraph: iframeRef.current?.contentWindow?.LiteGraph,
          sync: async () => (await pushNow(true)).hostRevision ?? null,
          atomic: options.atomic === true,
          onApplied: (summary, touched) => {
            setNotice({ text: `${t('modelEdited')}: ${summary}`, at: Date.now() })
            flashNodes(app, touched)
          },
        })
      }, [pushNow, t])

      const applyWorkflow = useCallback((app, workflow, name) => loadWorkflow(app, workflow, {
        fit: target => frameLoadedGraph(target),
        sync: () => syncNow(true),
        name,
      }), [syncNow])

      const switchToTab = useCallback((app, target) => switchTab(app, target, {
        fit: target => frameLoadedGraph(target),
        sync: () => syncNow(true),
      }), [syncNow])

      const closeEditorTab = useCallback((app, target) => closeTab(app, target, {
        sync: () => syncNow(true),
      }), [syncNow])

      const runCommand = useCallback(async (app, command) => {
        if (command.kind === 'screenshot') return captureGraph(app)
        if (command.kind === 'workflow') return applyWorkflow(app, command.workflow, command.name)
        if (command.kind === 'switch-tab') return switchToTab(app, { name: command.name, path: command.path })
        if (command.kind === 'close-tab') return closeEditorTab(app, { name: command.name, path: command.path })
        // Edit commands carry the Host's view of connection, tab and graph so a
        // user change during the sync interval is caught even before revision moves.
        assertEditTarget(app, command, connectionIdRef.current)
        return applyOperations(app, command.operations ?? [], { atomic: command.atomic === true })
      }, [applyOperations, applyWorkflow, switchToTab, closeEditorTab])

      const commandRef = useRef(null)
      commandRef.current = runCommand
      const connectionIdRef = useRef(
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `panel-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      )
      const receiptCacheRef = useRef(new Map())

      const rememberReceipt = useCallback((payload) => {
        const cache = receiptCacheRef.current
        const now = Date.now()
        for (const [id, entry] of cache) {
          if (now - entry.at > COMMAND_RECEIPT_TTL_MS) cache.delete(id)
        }
        // A resend keeps the first stamp, so retrying cannot keep an entry alive forever.
        const previous = cache.get(payload.id)
        cache.set(payload.id, { at: previous?.at ?? now, payload, accepted: false })
        if (cache.size <= COMMAND_RECEIPT_CACHE_MAX) return
        const ordered = [...cache.entries()].sort((a, b) => a[1].at - b[1].at)
        const excess = ordered.length - COMMAND_RECEIPT_CACHE_MAX
        for (let i = 0; i < excess; i += 1) cache.delete(ordered[i][0])
      }, [])

      const markReceiptAccepted = (id) => {
        const entry = receiptCacheRef.current.get(id)
        if (entry !== undefined) entry.accepted = true
      }

      /**
       * POST one receipt. `retries` is the number of immediate resends; the
       * background flush uses 0 and relies on the next poll cycle instead.
       */
      const postCommandResult = useCallback(async (payload, retries = COMMAND_RECEIPT_RETRIES) => {
        const body = {
          ...payload,
          connectionId: connectionIdRef.current,
        }
        rememberReceipt(body)
        let lastError = null
        for (let attempt = 0; attempt <= retries; attempt += 1) {
          try {
            const response = await fetch(COMMAND_RESULT_URL, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(body),
            })
            if (response.ok) {
              markReceiptAccepted(body.id)
              return true
            }
            lastError = new Error(`command result HTTP ${response.status}`)
          } catch (error) {
            lastError = error
          }
        }
        if (retries > 0) console.warn('dsh-comfyui: failed to post command result; it will be resent on the next poll', lastError)
        return false
      }, [rememberReceipt])

      useEffect(() => {
        if (sessionId === undefined || sessionId === null) return undefined
        let disposed = false
        const abort = new AbortController()
        const loop = async () => {
          while (!disposed) {
            try {
              const response = await fetch(COMMAND_POLL_URL, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                  sessionId,
                  timeoutMs: 20000,
                  connectionId: connectionIdRef.current,
                }),
                signal: abort.signal,
              })
              if (!response.ok) throw new Error(`command poll HTTP ${response.status}`)
              const data = await response.json()
              // The Host answered, so the result route is reachable again:
              // resend receipts that failed earlier, one attempt each.
              await flushCommandReceipts(receiptCacheRef.current, payload => postCommandResult(payload, 0))
              const command = data?.command
              if (command === undefined || command === null) continue
              const cached = typeof command.id === 'string' ? receiptCacheRef.current.get(command.id) : undefined
              if (cached !== undefined) {
                await postCommandResult(cached.payload)
                continue
              }
              if (disposed) {
                await postCommandResult({
                  sessionId,
                  id: command.id,
                  ok: false,
                  error: 'The ComfyUI editor is closed. Return to ComfyUI and retry.',
                })
                break
              }
              let payload
              try {
                const app = readApp()
                if (app === null) throw new Error('The ComfyUI panel is still loading')
                const value = await commandRef.current(app, command)
                payload = { sessionId, id: command.id, ok: true, value }
              } catch (error) {
                if (error instanceof WorkflowChangedError || error?.code === 'WORKFLOW_CHANGED') {
                  payload = {
                    sessionId,
                    id: command.id,
                    ok: false,
                    error: error instanceof Error ? error.message : 'The active graph changed after it was read.',
                    value: {
                      ok: false,
                      code: 'WORKFLOW_CHANGED',
                      message: error instanceof Error ? error.message : 'The active graph changed after it was read.',
                      retryable: false,
                    },
                  }
                } else {
                  payload = {
                    sessionId,
                    id: command.id,
                    ok: false,
                    error: error instanceof Error ? error.message : String(error),
                    ...(error instanceof EditBatchError ? { value: error.receipt } : {}),
                  }
                }
              }
              await postCommandResult(payload)
            } catch {
              if (disposed) break
              await new Promise(resolve => setTimeout(resolve, 3000))
            }
          }
        }
        void loop()
        return () => {
          disposed = true
          abort.abort()
        }
      }, [postCommandResult, readApp, sessionId])

      const postEvent = useCallback((event) => {
        if (sessionId === undefined || sessionId === null) return
        const box = eventRef.current
        const send = payload => {
          void fetch(EVENT_URL, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId, event: payload }),
          }).catch(() => {})
        }
        const displaced = offerRelayEvent(box, event)
        if (displaced !== null) send(displaced)
        if (box.timer !== null) return
        const wait = Math.max(0, 200 - (Date.now() - box.sentAt))
        box.timer = setTimeout(() => {
          box.timer = null
          const payload = box.pending
          box.pending = null
          if (payload === null) return
          box.sentAt = Date.now()
          send(payload)
        }, wait)
      }, [sessionId])

      const applyEvent = useCallback((event) => {
        setRun(current => applyRunEvent(current, event, Date.now()))
      }, [])

      /**
       * Drop the fallback timer a successful Cancel armed, if any.
       * @returns {void}
       */
      const clearCancelTimer = useCallback(() => {
        if (cancelTimerRef.current === null) return
        clearTimeout(cancelTimerRef.current)
        cancelTimerRef.current = null
      }, [])

      /**
       * Ask ComfyUI to stop this session's prompt.
       *
       * The button is disabled while the request is in flight and returns on a
       * failure; a success waits for `execution_interrupted` / `execution_error`
       * to end the run, because the server may still be tearing down the last
       * node. If that event never arrives, the fallback re-enables the button
       * after `CANCEL_FALLBACK_MS` and leaves the progress line untouched.
       * No response, including a network error, reaches the console as an
       * exception: the bar says it could not cancel and keeps the run.
       * @returns {Promise<void>} resolves when the request settles.
       */
      const cancelRun = useCallback(async () => {
        const current = runRef.current
        if (current === null || current === undefined || current.status !== 'running') return
        if (current.cancel === 'busy') return
        const promptId = typeof current.promptId === 'string' ? current.promptId : ''
        if (promptId === '') return
        clearCancelTimer()
        setRun(value => (value !== null && value.promptId === promptId && value.status === 'running')
          ? applyRunEvent(value, { kind: 'cancel', state: 'busy' })
          : value)
        try {
          const response = await fetch(INTERRUPT_URL, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ prompt_id: promptId }),
          })
          if (!response.ok) throw new Error(`HTTP ${response.status}`)
          cancelTimerRef.current = setTimeout(() => {
            cancelTimerRef.current = null
            setRun(value => (value !== null && value.promptId === promptId && value.status === 'running' && value.cancel === 'busy')
              ? applyRunEvent(value, { kind: 'cancel', state: 'none' })
              : value)
          }, CANCEL_FALLBACK_MS)
        } catch {
          clearCancelTimer()
          setRun(value => (value !== null && value.promptId === promptId && value.status === 'running')
            ? applyRunEvent(value, { kind: 'cancel', state: 'failed' })
            : value)
        }
      }, [clearCancelTimer])

      // The fallback belongs to one run. A new prompt or a status change makes
      // it irrelevant; progress updates on the same running prompt leave it
      // armed, or a busy server would keep the button disabled forever.
      const cancelScope = run === null ? '' : `${run.promptId ?? ''}:${run.status ?? ''}`
      useEffect(() => clearCancelTimer, [cancelScope, clearCancelTimer])

      // Execution events follow the socket that queued the prompt, and that is
      // the editor's own. Reading them from its event bus is what lets the
      // Host's progress, the digest and `comfyui_progress` see a run at all: a
      // socket the panel opened for itself would receive nothing but `status`,
      // because no prompt ever queues under that id.
      useEffect(() => {
        if (sessionId === undefined || sessionId === null) return undefined
        let attached = null
        const detach = () => {
          if (attached === null) return
          attached.detach()
          attached = null
        }
        // The shim exposes the api inside the app; the namespace path is the
        // fallback for a frontend whose app object no longer carries it.
        const editorApi = () => {
          const win = iframeRef.current?.contentWindow
          for (const candidate of [win?.comfyAPI?.app?.app?.api, win?.comfyAPI?.api?.api]) {
            if (typeof candidate?.addEventListener === 'function') return candidate
          }
          return null
        }
        const attach = () => {
          const api = editorApi()
          if (api === null) return
          if (attached !== null && attached.api === api) return
          detach()
          attached = { api, detach: relayEditorEvents(api, { applyEvent, postEvent }) }
        }
        attach()
        // The iframe finishes booting after this effect runs, and every reload
        // brings a new api: keep checking until we are attached to the current
        // one, and re-attach when it changes.
        const timer = setInterval(attach, 1000)
        return () => {
          clearInterval(timer)
          detach()
        }
      }, [applyEvent, postEvent, sessionId])

      // One interval while a run with a start time is on screen; its cleanup
      // covers the run ending, a reload, and unmounting the panel.
      const runningStartedAt = run !== null && run.status === 'running' && typeof run.startedAt === 'number'
        ? run.startedAt
        : null
      useEffect(() => {
        if (runningStartedAt === null) return undefined
        const timer = setInterval(() => setRunClock(Date.now()), 1000)
        return () => clearInterval(timer)
      }, [runningStartedAt])

      // The preview Blob becomes an object URL only here. Replacing the
      // preview or ending the run runs this cleanup, which revokes the old URL,
      // so a run that produces dozens of previews leaks no object URLs.
      const previewBlob = run?.preview?.blob ?? null
      useEffect(() => {
        if (previewBlob === null) {
          setPreviewUrl('')
          return undefined
        }
        if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return undefined
        let url = ''
        try {
          url = URL.createObjectURL(previewBlob)
        } catch {
          setPreviewUrl('')
          return undefined
        }
        setPreviewUrl(url)
        return () => URL.revokeObjectURL(url)
      }, [previewBlob])

      useEffect(() => {
        if (sessionId === undefined || sessionId === null) return undefined
        let disposed = false
        let timer
        const tick = async () => {
          if (disposed) return
          if (document.visibilityState !== 'visible') return
          const app = readApp()
          if (app === null) {
            setStatus(current => current === 'ready' ? 'loading' : current)
            return
          }
          try {
            const due = Date.now() - lastForcedAtRef.current > 30000
            if (due) lastForcedAtRef.current = Date.now()
            const force = forceNextRef.current || due
            forceNextRef.current = false
            applySync(app, await loop.push(force))
          } catch (error) {
            setStatus('error')
            setMessage(error instanceof Error ? error.message : String(error))
          }
        }
        timer = setInterval(() => { void tick() }, 1200)
        void tick()
        return () => {
          disposed = true
          clearInterval(timer)
        }
      }, [applySync, loop, readApp, sessionId])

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

      // Remounting, not navigating: ComfyUI arms a beforeunload guard while the
      // workflow has unsaved changes, and assigning `src` makes the browser ask
      // "leave this page?" about a reload the user never asked for. Replacing
      // the element drops the old document without a navigation (pagehide, no
      // beforeunload), and the new one starts from the same URL.
      const reload = useCallback(() => {
        if (iframeRef.current === null) return
        // The new page fetches its own autosaved graph, so the signature and
        // the name the old one carried say nothing about it. Tabs remembered
        // from the previous document are not that graph. A switch that is
        // still waiting keeps the hold, so the autosave is not posted as the
        // new session.
        const box = canvasBox.current
        box.tabs.clear()
        box.pending = null
        box.from = null
        if (box.hold !== true && typeof sessionId === 'string' && sessionId.length > 0) box.ready = sessionId
        loopRef.current?.sync.reset()
        appRef.current = null
        fittedRef.current = false
        workflowFileCacheRef.current.clear()
        setRun(null)
        setStatus('loading')
        setMessage('')
        setFrameKey(key => key + 1)
      }, [sessionId])
      // Remember an actual stop/start through any missed probes during boot.
      useEffect(() => {
        if (service === null) return
        const previous = previousService.current
        if (probeMissed(service) && previous?.health === false) return
        previousService.current = service
        if (shouldReloadEditor(previous, service, !!appRef.current)) reload()
      }, [service, reload])

      useEffect(() => {
        // The boot clock also runs while the Host is starting the child process:
        // "Starting ComfyUI… 12s" is the difference between a progress report
        // and a spinner that looks hung. It must not run while the server is
        // stopped, or an hour of waiting would turn the first second of a real
        // start into "the editor did not load".
        const counting = !serverStopped && (status === 'loading' || serverStarting)
        if (!counting) {
          setBootSeconds(0)
          return undefined
        }
        setBootSeconds(0)
        const started = Date.now()
        const timer = setInterval(() => {
          setBootSeconds(Math.round((Date.now() - started) / 1000))
        }, 1000)
        return () => clearInterval(timer)
      }, [serverStarting, serverStopped, status])

      // A model edit is announced once and fades; it is a glance, not a log.
      useEffect(() => {
        if (notice === null) return undefined
        const timer = setTimeout(() => setNotice(null), 4500)
        return () => clearTimeout(timer)
      }, [notice])

      // Fixed 24-hour HH:MM: `toLocaleTimeString` can grow "12:59 PM" or a
      // localized 上午/下午 marker and wrap a narrow bar.
      const syncTime = new Date(lastSyncAt)
      const syncClock = `${String(syncTime.getHours()).padStart(2, '0')}:${String(syncTime.getMinutes()).padStart(2, '0')}`
      const syncLabel = status === 'syncing'
        ? t('syncPending')
        : (lastSyncAt > 0 ? t('syncedAt').replace('{{time}}', syncClock) : '')
      // The label is one pure function so node, steps, seconds and cancel
      // failures cannot drift apart; the ticking clock is the only state it
      // reads beyond the run.
      const runText = runLabel(run, t, runningStartedAt === null ? Date.now() : Math.max(Date.now(), runClock))
      const filesTitle = run !== null && Array.isArray(run.files) && run.files.length > 0
        ? run.files.join(' · ')
        : ''
      const previewNode = run?.preview?.nodeId
      const previewTitle = previewNode === null || previewNode === undefined
        ? filesTitle
        : [t('runNode').replace('{{node}}', String(previewNode)), filesTitle].filter(part => part !== '').join(' · ')

      if (sessionId === undefined || sessionId === null) {
        return h('div', { className: 'dsh-comfyui-panel' },
          h('div', { className: 'dsh-comfyui-notice' }, t('noSession')),
        )
      }

      const dir = form.cwd.trim()
      const plan = barPlan({ status, service, busy: serviceBusy || serviceReadError, dir, t })
      const stage = overlayPlan({ status, service, bootSeconds, dir, t })
      const failure = serviceNote?.tone === 'error' ? serviceNote.text : stage.failed ? stage.hint : ''
      // The canvas shortcut must never implicitly save a settings draft.
      if (stage.stage === 'stopped') {
        if (needsSave || serviceNote?.launch || serviceReadError) stage.canStart = false
        if (serviceReadError || serviceNote?.launch) stage.hint = serviceReadError ? t('serverReadError') : failure
        else if (needsSave && !stage.needDir) stage.hint = t('serverPick')
      }
      const mode = service?.remote ? 'serverRemote' : service?.configured ? 'serverProfile'
        : service?.attached ? 'serverAttached' : plan.healthy && !plan.owned ? 'barExternal' : 'serverPanel'
      const cpuAdvice = cpuModeFix(service, t, 'serverCpuModeFixHere')
      const navigate = next => {
        if (compact && assistantOpen) onToggleAssistant()
        setPage(next)
        if (next === 'canvas') canvasButton.current?.focus()
      }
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
          spellCheck: false, disabled: serviceBusy, onChange: event => editService(key, event.target.value) }))
      const checkField = (key, label) => h('label', { className: 'dsh-comfyui-check' },
        h('input', { type: 'checkbox', name: key, checked: form[key], disabled: serviceBusy,
          onChange: event => editService(key, event.target.checked) }), t(label))
      const hint = text => h('div', { className: 'dsh-comfyui-sheet-hint' }, text)
      const settingsPage = page === 'server' && h('section', {
        className: 'dsh-comfyui-page dsh-comfyui-settings-sheet', 'aria-label': t('settings'),
      },
        pageHeading(t('serverTitle')),
        h('div', { className: 'dsh-comfyui-server-card' },
          h('div', { className: 'dsh-comfyui-library-row' },
            h('strong', null, t('serverControls')),
            service && h('span', { className: 'dsh-comfyui-server-mode' }, t(mode)),
          ),
          h('div', { className: 'dsh-comfyui-library-row' },
            h('div', { style: { marginInlineEnd: 'auto', minWidth: 0 } },
              service && h('code', { className: 'dsh-comfyui-server-origin' }, service.origin),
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
          service?.configured && !service.remote && hint(t('serverProfileHint')),
          failure && h('div', { className: 'dsh-comfyui-sheet-message', role: 'alert' }, failure,
            stage.log && h('div', null, h('code', null, stage.log))),
          serviceNote?.tone === 'refresh' && h('span', { className: 'dsh-comfyui-sheet-saved', role: 'status' }, serviceNote.text),
          service?.durable === false && h('div', { className: 'dsh-comfyui-sheet-message', role: 'status' }, t('serverMemory')),
        ),
        editable && h('div', { className: 'dsh-comfyui-server-card' },
          h('strong', null, t('directories')),
          h('div', { className: 'dsh-comfyui-library-row dsh-comfyui-path-row' },
            pathField('cwd', 'serverDir', 'serverDirHint'),
            libraryButton(t('serverCheck'), () => { void serviceAction('check') }, serviceBusy || !dir),
          ),
          checkedPath?.cwd === form.cwd && h('div', { className: 'dsh-comfyui-sheet-saved', role: 'status' },
            t('serverChecked'), ' · ', h('code', null, checkedPath.command)),
          cpuAdvice && hint(cpuAdvice),
          h('details', { key: cpuAdvice, open: cpuAdvice ? true : undefined },
            h('summary', null, t('serverAdvanced')),
            hint(t('serverPathHelp')),
            pathField('inputDir', 'serverInputDir', 'serverInputDirHint'),
            pathField('outputDir', 'serverOutputDir', 'serverOutputDirHint'),
            checkField('cpuMode', 'serverCpuMode'), hint(t('serverCpuModeHint')),
          ),
          nextStart && h('div', { className: 'dsh-comfyui-callout', role: 'status', 'data-saved': nextStart === 'serverPending' }, t(nextStart)),
          h('div', { className: 'dsh-comfyui-sheet-foot' },
            checkField('autoStart', 'serverAutoStart'),
            serviceNote?.tone === 'ok' && h('span', { className: 'dsh-comfyui-sheet-saved', role: 'status' }, serviceNote.text),
            h('div', { className: 'dsh-comfyui-library-row' },
              settingsDirty && nextStart !== 'serverNext' && hint(t('serverDirty')),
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

      return h(React.Fragment, null,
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
          page, canvasButton, onPage: navigate,
          assistantOpen, onToggleAssistant, t,
          onCancel: () => { void cancelRun() },
        }),
        h('div', { className: 'dsh-comfyui-panel', inert: compact && assistantOpen ? 'inert' : undefined },
          message === '' ? null : h('div', { className: 'dsh-comfyui-notice', 'data-tone': status === 'error' ? 'error' : 'info' }, message),
          // Keep the editor at its real size. React 18 forwards inert only as a string attribute.
          h('div', { className: 'dsh-comfyui-stage', inert: page === 'canvas' ? undefined : 'inert' },
            h('iframe', {
              key: frameKey,
              ref: iframeRef,
              className: 'dsh-comfyui-frame',
              title: t('title'),
              src: PANEL_URL,
              allow: 'clipboard-read; clipboard-write; fullscreen',
              onLoad: () => {
                const box = canvasBox.current
                box.tabs.clear()
                box.pending = null
                box.from = null
                if (box.hold !== true && typeof sessionId === 'string' && sessionId.length > 0) box.ready = sessionId
                forceNextRef.current = true
                appRef.current = null
                fittedRef.current = false
                setStatus('loading')
              },
            }),
            // The iframe paints ComfyUI's own splash first; without this the
            // panel looks stuck on a white rectangle while the frontend boots.
            // A stopped server, a starting one, and a stuck frontend each get
            // their own face: only the last untouched state is a bare spinner.
            h(StageOverlay, {
              stage,
              t,
              onReload: reload, startDisabled: plan.actions[0].disabled,
              onRecover: () => stage.canStart ? void serviceAction('start') : navigate('server'),
            }),
            notice === null ? null : h('div', { className: 'dsh-comfyui-toast' }, notice.text),
          ),
          settingsPage,
          page === 'latest-run' ? h(OutputsPage, { sessionId, t, onCanvas: () => navigate('canvas') }) : null,
          ['library', 'civitai', 'inputs', 'models'].includes(page) ? h(LibraryPage, {
            key: page, page, sessionId, t, canvasName: stats.name, discovery, onDraft, previewRef,
            onDiscover: () => navigate('civitai'),
            readCanvas: () => {
              const app = readApp()
              const graph = app?.rootGraph ?? app?.graph
              if (!graph?.serialize) throw new Error(t('editorNeeded'))
              return graph.serialize()
            },
            onSaved: () => { void refreshWorkflowFiles(readApp()).catch(() => {}) },
            onOpen: async (workflow, name, options) => {
              const app = readApp()
              if (!app) throw new Error(t('editorNeeded'))
              const opened = await openCheckedWorkflow(app, workflow, {
                name,
                label: typeof options?.label === 'string' ? options.label : null,
                copy: options?.copy === true,
                sync: async () => (await pushNow(true)).hostRevision != null,
                failure: t('tabFailed'),
              })
              if (opened.preserved) setNotice({ text: t('draftKept') })
              setPage(current => current === page ? 'canvas' : current)
            },
            addImage: async name => {
              const app = readApp()
              if (!app) throw new Error(t('editorNeeded'))
              const bounds = nodeBounds(app.rootGraph ?? app.graph)
              const pos = bounds ? [bounds.maxX + 80, bounds.minY] : [0, 0]
              await applyEdits(app, [{ op: 'add_node', type: 'LoadImage', widgets: { image: name }, pos }], {
                liteGraph: iframeRef.current?.contentWindow?.LiteGraph,
                sync: async () => (await pushNow(true)).hostRevision ?? null,
                onApplied: (_, ids) => {
                  // The editor cached its combo choices before this upload.
                  const node = findNode(app.rootGraph ?? app.graph, ids.values().next().value)
                  const values = node?.widgets?.find(widget => widget.name === 'image')?.options?.values
                  if (Array.isArray(values) && !values.includes(name)) values.push(name)
                  flashNodes(app, ids)
                },
              })
              await frameLoadedGraph(app).catch(() => {})
              setPage(current => current === page ? 'canvas' : current)
            },
          }) : null,
        ),
      )
    }

    /** Locale bound in `apply`. The main panel renders after that assignment. */
    let deskT = key => key
    /**
     * The client context, bound in `apply`. Remotes are read through it on
     * every use: the session and permission namespaces are registered by their
     * own plugins, and one that applies after this plugin would otherwise stay
     * missing for the life of the page — which is what an empty model and
     * permission chip looked like.
     */
    let deskCtx = null

    /**
     * One remote namespace, resolved now.
     * @param {string} name - the namespace, without the `remote.` prefix.
     * @returns {any} the namespace, or null before it exists.
     */
    function deskRemote(name) {
      return deskCtx === null ? null : remoteNamespace(deskCtx, `remote.${name}`)
    }

    /**
     * Read one remote namespace. A missing service leaves the menu empty
     * instead of taking the panel down.
     * @param {any} ctx - the client context.
     * @param {string} name - the Cordis service name.
     * @returns {any} the namespace, or null.
     */
    function remoteNamespace(ctx, name) {
      try {
        // A namespace that its own plugin has not registered yet reads as
        // absent, which is why callers resolve it per use instead of once.
        return ctx.get(name) ?? null
      } catch {
        return null
      }
    }

    /** Badge outline of the ComfyUI mark: a rounded square on a 520 grid. */
    const COMFY_BADGE = 'M0 184.335C0 119.812 0 87.5502 12.5571 62.9055C23.6026 41.2274 41.2274 23.6026 62.9055 12.5571C87.5502 0 119.812 0 184.335 0H335.665C400.188 0 432.45 0 457.094 12.5571C478.773 23.6026 496.397 41.2274 507.443 62.9055C520 87.5502 520 119.812 520 184.335V335.665C520 400.188 520 432.45 507.443 457.094C496.397 478.773 478.773 496.397 457.094 507.443C432.45 520 400.188 520 335.665 520H184.335C119.812 520 87.5502 520 62.9055 507.443C41.2274 496.397 23.6026 478.773 12.5571 457.094C0 432.45 0 400.188 0 335.665V184.335Z'
    /** The C inside it, knocked out of the badge. */
    const COMFY_MARK = 'M176.484 428.831C168.649 428.831 162.327 425.919 158.204 420.412C153.966 414.755 152.861 406.857 155.171 398.749L164.447 366.178C165.187 363.585 164.672 360.794 163.059 358.636C161.446 356.483 158.921 355.216 156.241 355.216H129.571C121.731 355.216 115.409 352.308 111.289 346.802C107.051 341.14 105.946 333.242 108.258 325.134L140.124 213.748L143.642 201.51C148.371 184.904 165.62 171.407 182.097 171.407H214.009C217.817 171.407 221.167 168.868 222.215 165.183L232.769 128.135C237.494 111.545 254.742 98.048 271.219 98.048L339.468 97.9264L389.431 97.9221C397.268 97.9221 403.59 100.831 407.711 106.337C411.949 111.994 413.054 119.892 410.744 128L396.457 178.164C391.734 194.75 374.485 208.242 358.009 208.242L289.607 208.372H257.706C253.902 208.372 250.557 210.907 249.502 214.588L222.903 307.495C222.159 310.093 222.673 312.892 224.291 315.049C225.904 317.202 228.428 318.469 231.107 318.469C231.113 318.469 276.307 318.381 276.307 318.381H326.122C333.959 318.381 340.281 321.29 344.402 326.796C348.639 332.457 349.744 340.355 347.433 348.463L333.146 398.619C328.423 415.209 311.174 428.701 294.698 428.701L226.299 428.831H176.484Z'

    /**
     * The official ComfyUI mark, with the C cut out of the solid badge.
     * @param {{ size?: number }} props - the shell's icon size.
     * @returns {any} the svg.
     */
    function PanelIcon({ size }) {
      const s = size || 18
      return h('svg', {
        width: s,
        height: s,
        viewBox: '0 0 520 520',
        'aria-hidden': 'true',
      },
      h('path', { d: `${COMFY_BADGE} ${COMFY_MARK}`, fill: 'currentColor', fillRule: 'evenodd' }),
      )
    }

    // ── Markdown ────────────────────────────────────────────────────────────
    // A reply is markdown, and a full engine is a dependency this bundle
    // cannot carry, so this is the subset a reply actually uses. Everything
    // below builds React children, never HTML: a graph title or a tool result
    // cannot inject markup into the DSH page.

    /** Link schemes the column renders; anything else stays plain text. */
    const SAFE_LINK = /^(?:https?:|mailto:)/iu
    /** A fenced block's opening line: three backticks or three tildes, then a language. */
    const FENCE_OPEN = /^\s*(```|~~~)\s*([^\s`]*)\s*$/u
    /** An inline code span. */
    const INLINE_CODE = new RegExp('^`([^`]+)`', 'u')
    /** A heading: one to six hashes and a space. */
    const HEADING = /^(#{1,6})\s+(.*)$/u
    /** A horizontal rule: three or more of one marker. */
    const RULE = /^\s*([-*_])(?:\s*\1){2,}\s*$/u
    /** A blockquote line. */
    const QUOTE = /^\s*>\s?(.*)$/u
    /** A list item: a bullet, or "1." / "1)". */
    const LIST_ITEM = /^\s*([-*+]|\d+[.)])\s+(.*)$/u
    /** A table's separator row, under a header row. */
    const TABLE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/u

    /**
     * Split one line into inline tokens.
     *
     * Only the five spans a reply uses are recognised — code, strong,
     * emphasis, strike, and links — and the underscore is deliberately not an
     * emphasis marker: tool names and paths are full of snake_case, and a
     * renderer that italicises them makes every tool name look broken.
     *
     * @param {string} line - one line of markdown.
     * @returns {{ type: string, text: string, href?: string }[]} tokens in order.
     */
    function parseInline(line) {
      /** @type {{ type: string, text: string, href?: string }[]} */
      const tokens = []
      let rest = String(line ?? '')
      while (rest.length > 0) {
        const code = INLINE_CODE.exec(rest)
        if (code !== null) {
          tokens.push({ type: 'code', text: code[1] })
          rest = rest.slice(code[0].length)
          continue
        }
        // An image is not a link with a stray bang. A workspace path is not a
        // URL the page can open, so it stays a token and the renderer says so.
        const image = /^!\[([^\]]*)\]\(([^)\s]+)\)/u.exec(rest)
        if (image !== null) {
          tokens.push({ type: 'image', text: image[1], href: image[2] })
          rest = rest.slice(image[0].length)
          continue
        }
        const link = /^\[([^\]]*)\]\(([^)\s]+)\)/u.exec(rest)
        if (link !== null) {
          tokens.push({ type: 'link', text: link[1].length > 0 ? link[1] : link[2], href: link[2] })
          rest = rest.slice(link[0].length)
          continue
        }
        const strong = /^\*\*([^*]+)\*\*/u.exec(rest) ?? /^__([^_]+)__/u.exec(rest)
        if (strong !== null) {
          tokens.push({ type: 'strong', text: strong[1] })
          rest = rest.slice(strong[0].length)
          continue
        }
        const strike = /^~~([^~]+)~~/u.exec(rest)
        if (strike !== null) {
          tokens.push({ type: 'strike', text: strike[1] })
          rest = rest.slice(strike[0].length)
          continue
        }
        const em = /^\*([^*\n]+)\*/u.exec(rest)
        if (em !== null) {
          tokens.push({ type: 'em', text: em[1] })
          rest = rest.slice(em[0].length)
          continue
        }
        const plain = /^[^`\[\]*_~\n]+/u.exec(rest)
        if (plain !== null) {
          tokens.push({ type: 'text', text: plain[0] })
          rest = rest.slice(plain[0].length)
          continue
        }
        tokens.push({ type: 'text', text: rest[0] })
        rest = rest.slice(1)
      }
      // A lone character that starts no span (the underscore in a tool name,
      // a bracket that opens nothing) arrives as its own token. Join runs of
      // plain text so the caller sees words, not characters.
      const merged = []
      for (const token of tokens) {
        const last = merged[merged.length - 1]
        if (token.type === "text" && last !== undefined && last.type === "text") last.text += token.text
        else merged.push({ ...token })
      }
      return merged
    }

    /**
     * Parse a message into the blocks the column renders.
     *
     * A wrapped list item starts a paragraph instead of continuing the bullet:
     * that is what the model's own wrapping looks like, and joining it needs
     * indentation state this subset does not carry.
     *
     * @param {string} text - the markdown source.
     * @returns {any[]} blocks: paragraph, heading, code, list, quote, table, hr.
     */
    function parseMarkdown(text) {
      const lines = String(text ?? '').replace(/\r\n?/gu, '\n').split('\n')
      /** @type {any[]} */
      const blocks = []
      /** Whether this line opens a block that ends a paragraph. */
      const startsBlock = (line, next) => /^\s*$/u.test(line)
        || FENCE_OPEN.test(line) || HEADING.test(line) || RULE.test(line)
        || QUOTE.test(line) || LIST_ITEM.test(line)
        || (line.includes('|') && typeof next === 'string' && TABLE_RULE.test(next))
      let index = 0
      while (index < lines.length) {
        const line = lines[index]
        if (/^\s*$/u.test(line)) {
          index += 1
          continue
        }
        const fence = FENCE_OPEN.exec(line)
        if (fence !== null) {
          const closing = new RegExp('^\\s*' + fence[1] + '\\s*$', 'u')
          /** @type {string[]} */
          const body = []
          index += 1
          while (index < lines.length && !closing.test(lines[index])) {
            body.push(lines[index])
            index += 1
          }
          index += 1
          blocks.push({ type: 'code', lang: fence[2], text: body.join('\n') })
          continue
        }
        const heading = HEADING.exec(line)
        if (heading !== null) {
          blocks.push({ type: 'heading', level: heading[1].length, text: heading[2] })
          index += 1
          continue
        }
        if (RULE.test(line)) {
          blocks.push({ type: 'hr' })
          index += 1
          continue
        }
        if (QUOTE.test(line)) {
          /** @type {string[]} */
          const body = []
          while (index < lines.length) {
            const quoted = QUOTE.exec(lines[index])
            if (quoted === null) break
            body.push(quoted[1])
            index += 1
          }
          blocks.push({ type: 'quote', text: body.join('\n') })
          continue
        }
        if (line.includes('|') && index + 1 < lines.length && TABLE_RULE.test(lines[index + 1])) {
          const cells = value => value.replace(/^\s*\|/u, '').replace(/\|\s*$/u, '').split('|').map(cell => cell.trim())
          /** @type {string[][]} */
          const rows = []
          index += 2
          while (index < lines.length && lines[index].includes('|') && !/^\s*$/u.test(lines[index])) {
            rows.push(cells(lines[index]))
            index += 1
          }
          blocks.push({ type: 'table', header: cells(line), rows })
          continue
        }
        const item = LIST_ITEM.exec(line)
        if (item !== null) {
          const ordered = /^\d/u.test(item[1])
          /** @type {string[]} */
          const items = []
          while (index < lines.length) {
            const next = LIST_ITEM.exec(lines[index])
            if (next === null || /^\d/u.test(next[1]) !== ordered) break
            items.push(next[2])
            index += 1
          }
          blocks.push({ type: 'list', ordered, items })
          continue
        }
        /** @type {string[]} */
        const paragraph = [line]
        index += 1
        while (index < lines.length && !startsBlock(lines[index], lines[index + 1])) {
          paragraph.push(lines[index])
          index += 1
        }
        blocks.push({ type: 'paragraph', text: paragraph.join('\n') })
      }
      return blocks
    }

    /**
     * Render inline tokens as React children.
     * @param {{ type: string, text: string, href?: string }[]} tokens - from parseInline.
     * @returns {any[]} children in order.
     */
    function renderInline(tokens) {
      return tokens.map((token, index) => {
        const key = 'i' + index
        if (token.type === 'code') return h('code', { key, className: 'dsh-comfyui-md-inline-code' }, token.text)
        if (token.type === 'strong') return h('strong', { key }, token.text)
        if (token.type === 'em') return h('em', { key }, token.text)
        if (token.type === 'strike') return h('del', { key }, token.text)
        if (token.type === 'image') {
          const href = typeof token.href === 'string' ? token.href : ''
          const name = token.text !== '' ? token.text : href
          if (SAFE_LINK.test(href)) {
            return h('img', { key, className: 'dsh-comfyui-md-image', src: href, alt: name })
          }
          return h('span', { key, className: 'dsh-comfyui-md-file' }, token.text !== '' ? `${token.text}: ${href}` : href)
        }
        if (token.type === 'link') {
          // A non-http scheme stays text: a reply must not be able to ship a
          // javascript: link onto the DSH page.
          if (typeof token.href !== 'string' || !SAFE_LINK.test(token.href)) return h('span', { key }, token.text)
          return h('a', { key, href: token.href, target: '_blank', rel: 'noreferrer noopener' }, token.text)
        }
        return token.text
      })
    }

    /**
     * Copy text to the clipboard.
     * @param {string} text - what to copy.
     * @returns {Promise<boolean>} whether the browser took it.
     */
    async function copyText(text) {
      try {
        if (typeof navigator === 'undefined' || navigator.clipboard === undefined) return false
        await navigator.clipboard.writeText(text)
        return true
      } catch {
        return false
      }
    }

    /**
     * One fenced block, with its own copy control.
     * @param {{ lang?: string, text: string, t: (key: string) => string }} props - language, body, locale.
     * @returns {any} the block.
     */
    function CodeBlock({ lang, text, t }) {
      const [copied, setCopied] = useState(false)
      const label = typeof lang === 'string' && lang.length > 0 ? lang : t('codeBlock')
      return h('div', { className: 'dsh-comfyui-md-code' },
        h('div', { className: 'dsh-comfyui-md-code-head' },
          h('span', { className: 'dsh-comfyui-md-lang' }, label),
          h('button', {
            type: 'button',
            className: 'dsh-comfyui-md-copy',
            'aria-label': copied ? t('copied') : t('copy'),
            onClick: () => {
              void copyText(text).then(ok => {
                if (!ok) return
                setCopied(true)
                setTimeout(() => setCopied(false), 1400)
              })
            },
          }, copied ? t('copied') : t('copy')),
        ),
        h('pre', { className: 'dsh-comfyui-md-pre' }, h('code', null, text)),
      )
    }

    /**
     * Render a message as markdown.
     * @param {string} text - the message body.
     * @param {(key: string) => string} t - the locale bound in apply.
     * @returns {any} one element wrapping the blocks.
     */
    function renderMarkdown(text, t) {
      return h('div', { className: 'dsh-comfyui-md' }, ...parseMarkdown(text).map((block, index) => {
        const key = 'b' + index
        if (block.type === 'code') return h(CodeBlock, { key, lang: block.lang, text: block.text, t })
        // A reply's own headings are never document headings: keep them one
        // step down so a single "#" cannot out-size the column's title.
        if (block.type === 'heading') return h('h' + Math.min(4, block.level + 1), { key, className: 'dsh-comfyui-md-heading' }, renderInline(parseInline(block.text)))
        if (block.type === 'hr') return h('hr', { key, className: 'dsh-comfyui-md-rule' })
        if (block.type === 'quote') return h('blockquote', { key, className: 'dsh-comfyui-md-quote' }, renderInline(parseInline(block.text)))
        if (block.type === 'list') {
          return h(block.ordered ? 'ol' : 'ul', { key, className: 'dsh-comfyui-md-list' },
            block.items.map((item, itemIndex) => h('li', { key: itemIndex }, renderInline(parseInline(item)))))
        }
        if (block.type === 'table') {
          return h('div', { key, className: 'dsh-comfyui-md-table-wrap' },
            h('table', { className: 'dsh-comfyui-md-table' },
              h('thead', null, h('tr', null, block.header.map((cell, cellIndex) => h('th', { key: cellIndex }, renderInline(parseInline(cell)))))),
              h('tbody', null, block.rows.map((row, rowIndex) => h('tr', { key: rowIndex },
                row.map((cell, cellIndex) => h('td', { key: cellIndex }, renderInline(parseInline(cell)))))))))
        }
        return h('p', { key, className: 'dsh-comfyui-md-p' }, renderInline(parseInline(block.text)))
      }))
    }

    /**
     * A row's copy control: its label flips for a moment so a click is visible.
     * What it copies is the row's source, not its rendering.
     * @param {{ text: string, t: (key: string) => string }} props - source and locale.
     * @returns {any} the button.
     */
    function CopyRow({ text, t }) {
      const [copied, setCopied] = useState(false)
      return h('button', {
        type: 'button',
        className: 'dsh-comfyui-dock-action',
        'aria-label': copied ? t('copied') : t('copy'),
        onClick: () => {
          void copyText(text).then(ok => {
            if (!ok) return
            setCopied(true)
            setTimeout(() => setCopied(false), 1400)
          })
        },
      }, copied ? t('copied') : t('copy'))
    }

    /**
     * A clock label for one event time.
     * @param {number} at - epoch milliseconds.
     * @returns {string} HH:MM in the page zone.
     */
    function formatClock(at) {
      const date = new Date(at)
      return String(date.getHours()).padStart(2, "0") + ":" + String(date.getMinutes()).padStart(2, "0")
    }

    /**
     * A short duration for a finished tool call.
     * @param {number} ms - milliseconds.
     * @returns {string} "800ms", "1.2s", or "3m".
     */
    function formatDuration(ms) {
      if (ms < 1000) return Math.round(ms) + "ms"
      if (ms < 60000) return (ms / 1000).toFixed(ms < 10000 ? 1 : 0) + "s"
      return Math.round(ms / 60000) + "m"
    }

    /**
     * One row of the `/` menu.
     * @typedef {{name: string, label: string, detail: string, glyph: string | null, action: 'claim' | 'run', more: boolean}} CommandRow
     */

    /**
     * Rows the menu leaves out. The model and the permission are the chips
     * beside the field — one place to change each — and feedback is about the
     * session rather than the canvas this page shows. Every one of them still
     * runs when the line is typed.
     */
    const HIDDEN_COMMANDS = new Set(['feedback', 'permission', 'model'])

    /**
     * The menu face of one built-in Host command: its two dictionary keys and
     * the glyph that goes with them.
     */
    const COMMAND_FACES = {
      goal: { label: 'commandGoal', detail: 'commandGoalDetail', glyph: 'goal' },
      plan: { label: 'commandPlan', detail: 'commandPlanDetail', glyph: 'plan' },
      compact: { label: 'commandCompact', detail: 'commandCompactDetail', glyph: 'compact' },
      export: { label: 'commandExport', detail: 'commandExportDetail', glyph: 'export' },
    }


    /**
     * The `/` menu's two sections, split the way the native composer splits
     * them: a command that declares an argument is put into the composer so the
     * argument can be typed, and one that takes none runs where it is.
     *
     * Picking a command used to execute it as it stood, so every command that
     * needs text answered with its own usage line and nothing else happened.
     * @param {any} commands - the session's command catalog.
     * @param {(key: string) => string} t - the locale.
     * @returns {{title: string, rows: CommandRow[]}[]} non-empty sections.
     */
    function commandSections(commands, t) {
      // Nothing to draw before the catalog is read: a menu holding only the
      // contributed model row would claim the session has one command.
      if (!Array.isArray(commands)) return []
      const add = []
      const run = []
      for (const command of commands) {
        const name = typeof command?.name === 'string' ? command.name : ''
        if (name.length === 0 || HIDDEN_COMMANDS.has(name)) continue
        const face = COMMAND_FACES[name]
        const row = {
          name,
          label: face === undefined ? name : t(face.label),
          detail: face === undefined
            ? (typeof command?.description === 'string' ? command.description : '')
            : t(face.detail),
          glyph: face === undefined ? null : face.glyph,
          // Only the native menu's own rule sends a row to Add: it puts something
          // into the line. A declared input is that rule's signal.
          /** @type {'claim' | 'run'} */
          action: command?.input !== undefined && command?.input !== null ? 'claim' : 'run',
          more: command?.input !== undefined && command?.input !== null,
        }
        if (row.action === 'claim') add.push(row)
        else run.push(row)
      }
      return [
        { title: t('sectionAdd'), rows: add },
        { title: t('sectionCommands'), rows: run },
      ].filter(section => section.rows.length > 0)
    }

    /**
     * The rows the `/` menu offers for one query.
     *
     * An empty query is the whole catalog in the native menu's two sections; a
     * typed one is a single ranked list — a name that starts with the query,
     * then a name or a label that contains it — because two headings over three
     * filtered rows read as more structure than there is.
     * @param {any} commands - the session's command catalog.
     * @param {string} query - what the reader typed after the slash.
     * @param {(key: string) => string} t - the locale.
     * @returns {{title: string | null, rows: CommandRow[]}[]} the sections to draw.
     */
    function slashMenu(commands, query, t) {
      const sections = commandSections(commands, t)
      if (query.length === 0) return sections
      const needle = query.toLowerCase()
      const ranked = []
      for (const row of sections.flatMap(section => section.rows)) {
        const name = row.name.toLowerCase()
        const label = row.label.toLowerCase()
        const rank = name.startsWith(needle) ? 0 : label.includes(needle) ? 1 : name.includes(needle) ? 2 : -1
        if (rank >= 0) ranked.push({ row, rank })
      }
      return ranked.length === 0
        ? []
        : [{ title: null, rows: ranked.sort((left, right) => left.rank - right.rank).map(entry => entry.row) }]
    }

    /** 16px line glyphs for the built-in commands, drawn like the column's own. */
    function commandGlyph(kind) {
      /** @type {Record<string, string[]>} */
      const paths = {
        goal: ['M8 1.6a6.4 6.4 0 1 0 0 12.8A6.4 6.4 0 0 0 8 1.6Z', 'M8 4.8a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 0 0 0-6.4Z', 'M8 7.4v1.2'],
        plan: ['M3 4.4h10', 'M3 8h10', 'M3 11.6h5.5'],
        compact: ['M2.6 6h10.8', 'M2.6 10h10.8'],
        export: ['M8 2.6v7.2', 'M5.2 7.2 8 10l2.8-2.8', 'M3 12.4h10'],
      }
      const list = paths[kind]
      if (list === undefined) return null
      return h('svg', {
        width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': 'true',
      }, ...list.map((d, index) => h('path', { key: String(index), d })))
    }

    /**
     * What one command execution answered, or null when it said nothing.
     *
     * A slash command runs on the session, not on this column: `/compact`
     * rewrites history the column does not draw, so the command's own text is
     * the only place its outcome can show up here.
     * @param {any} result - the remote's `{ ok, value }` for one execution.
     * @returns {{ tone: 'ok' | 'error', text: string } | null} the message to show.
     */
    function commandOutcome(result) {
      if (result?.ok !== true) return null
      const value = result.value
      // The Host answers `{ commandId, result: { kind, text } }`; a shell that
      // forwarded only the result itself is accepted too.
      const outcome = value?.result ?? value
      if (typeof outcome?.text !== 'string' || outcome.text.length === 0) return null
      return { tone: outcome.kind === 'error' ? 'error' : 'ok', text: outcome.text }
    }

    /** @typedef {import('./desk.js').DeskRow & { messageId?: string }} DockTranscriptRow */
    /** @typedef {{ cursor: number, running: boolean, queue: readonly any[] | null }} DockSessionState */
    /** @typedef {{ seq: number, running: boolean }} DockTurn */
    /** @typedef {{ id: string, text: string, accepted: boolean }} DockSubmission */
    /** @typedef {{ rows: DockTranscriptRow[], queue: DockTranscriptRow[], live: string, running: boolean, reconnecting: boolean, truncated: boolean, observed: Set<string> }} DockView */

    const DOCK_HISTORY_LIMIT = 40
    const dockTurnLabels = new Map([
      ['error', 'assistantTurnFailed'], ['aborted', 'assistantTurnAborted'],
      ['blocked', 'assistantTurnBlocked'], ['interrupted', 'assistantTurnInterrupted'],
      ['max-tokens', 'assistantTurnMaxTokens'],
    ])

    /** @param {unknown} content - DSH message blocks. */
    function dockText(content) {
      return Array.isArray(content) ? content
        .filter(block => block?.type === 'text' && typeof block.text === 'string')
        .map(block => block.text).join('\n').trim() : ''
    }

    /**
     * Image attachments a tool result carried. At most four, the same cap the
     * run tools use. The reference is kept whole so the session can read it.
     * @param {unknown} content - DSH message blocks.
     * @returns {object[]} image references.
     */
    function dockImages(content) {
      if (!Array.isArray(content)) return []
      /** @type {object[]} */
      const images = []
      for (const block of content) {
        const attachment = block?.type === 'image' ? block.attachment : null
        if (attachment === null || typeof attachment !== 'object') continue
        if (typeof attachment.attachmentId !== 'string' || attachment.attachmentId === '') continue
        if (typeof attachment.mediaType !== 'string' || !attachment.mediaType.startsWith('image/')) continue
        images.push(attachment)
        if (images.length === 4) break
      }
      return images
    }

    /** @param {unknown} value - one tool card detail. */
    function dockToolText(value) {
      const text = typeof value === 'string' ? value.trim() : ''
      return text.length > 800 ? text.slice(0, 800) + '…' : text
    }

    /** Same recommendation suffix the installed question card strips. */
    const QUESTION_RECOMMENDED = /\s*(?:\((?:recommended|推荐)\)|（(?:recommended|推荐)）)\s*$/iu

    /** @param {unknown} value @returns {value is Record<string, unknown>} */
    function questionRecord(value) {
      return value !== null && typeof value === 'object' && !Array.isArray(value)
    }

    /**
     * @param {unknown} raw - tool arguments, `{ questions }`, or the question array.
     * @returns {import('./desk.js').DeskQuestion[] | null} a batch the card can render.
     */
    function parseClientQuestions(raw) {
      let parsed = raw
      if (typeof raw === 'string') {
        try { parsed = JSON.parse(raw) } catch { return null }
      }
      const list = Array.isArray(parsed) ? parsed : (questionRecord(parsed) && Array.isArray(parsed.questions) ? parsed.questions : null)
      if (list === null || list.length === 0) return null
      /** @type {import('./desk.js').DeskQuestion[]} */
      const questions = []
      const ids = new Set()
      for (const item of list) {
        if (!questionRecord(item) || typeof item.id !== 'string' || item.id === '' || typeof item.question !== 'string' || item.question === '') return null
        if (ids.has(item.id) || (questionRecord(item.intent) && item.intent.kind === 'approval')) return null
        ids.add(item.id)
        /** @type {{ label: string, description?: string }[]} */
        const options = []
        if (item.options !== undefined) {
          if (!Array.isArray(item.options)) return null
          for (const option of item.options) {
            if (!questionRecord(option) || typeof option.label !== 'string' || option.label === '') return null
            /** @type {{ label: string, description?: string }} */
            const entry = { label: option.label }
            if (typeof option.description === 'string' && option.description !== '') entry.description = option.description
            options.push(entry)
          }
        }
        /** @type {import('./desk.js').DeskQuestion} */
        const question = {
          id: item.id,
          question: item.question,
          multi: item.multi_select === true || item.multiSelect === true,
          options,
        }
        if (typeof item.header === 'string' && item.header !== '') question.header = item.header
        if (typeof item.detail === 'string' && item.detail !== '') question.detail = item.detail
        questions.push(question)
      }
      return questions
    }

    /** @param {string} label @returns {string} */
    function questionRecommendedLabel(label) {
      return QUESTION_RECOMMENDED.test(label) ? label.replace(QUESTION_RECOMMENDED, '') : label
    }

    /**
     * A question as the dock or the native pending card may spell it.
     * `multi` is the dock fold; `multiSelect` is the installed pending object.
     * @typedef {{ id: string, question: string, header?: string, detail?: string, multi?: boolean, multiSelect?: boolean, options?: { label: string, description?: string }[] }} ClientQuestion
     */

    /**
     * @param {ClientQuestion} question
     * @param {string} label
     * @returns {string}
     */
    function questionSubmittedLabel(question, label) {
      const stripped = questionRecommendedLabel(label)
      return (question.options ?? []).some(option => option.label === stripped) ? label : stripped
    }

    /**
     * @param {ClientQuestion} question
     * @param {string} value
     * @returns {string}
     */
    function questionRecordedLabel(question, value) {
      const options = question.options ?? []
      return options.find(option => option.label === value)?.label
        ?? options.find(option => questionRecommendedLabel(option.label) === value)?.label
        ?? value
    }

    /**
     * @param {readonly ClientQuestion[]} questions
     * @param {readonly { selected?: string[], custom?: string, skipped?: boolean }[]} drafts
     * @returns {{ ok: true, answers: import('./desk.js').DeskAnswer[] } | { ok: false, code: 'INCOMPLETE' }}
     */
    function questionDraftBatch(questions, drafts) {
      if (!Array.isArray(questions) || !Array.isArray(drafts) || drafts.length !== questions.length) {
        return { ok: false, code: 'INCOMPLETE' }
      }
      /** @type {import('./desk.js').DeskAnswer[]} */
      const answers = []
      for (let index = 0; index < questions.length; index += 1) {
        const question = questions[index]
        const draft = questionRecord(drafts[index]) ? drafts[index] : {}
        const custom = typeof draft.custom === 'string' ? draft.custom.trim() : ''
        if (draft.skipped === true) {
          answers.push({ id: question.id, selected: [] })
          continue
        }
        const selected = Array.isArray(draft.selected) ? draft.selected.filter(item => typeof item === 'string') : []
        if (selected.length === 0 && custom === '') return { ok: false, code: 'INCOMPLETE' }
        /** @type {import('./desk.js').DeskAnswer} */
        const answer = {
          id: question.id,
          selected: !(question.multi === true || question.multiSelect === true) && custom !== ''
            ? []
            : selected.map(label => questionSubmittedLabel(question, label)),
        }
        if (custom !== '') answer.custom = custom
        answers.push(answer)
      }
      return { ok: true, answers }
    }

    /**
     * @param {readonly ClientQuestion[]} questions
     * @param {readonly any[] | null | undefined} answers
     * @returns {{ selected: string[], custom: string, skipped: boolean }[]}
     */
    function initialQuestionDrafts(questions, answers) {
      /** @type {Map<string, import('./desk.js').DeskAnswer>} */
      const byId = new Map()
      if (Array.isArray(answers)) {
        for (const item of answers) {
          if (questionRecord(item) && typeof item.id === 'string') {
            byId.set(item.id, /** @type {import('./desk.js').DeskAnswer} */ (item))
          }
        }
      }
      return questions.map(question => {
        const recorded = byId.get(question.id)
        if (recorded !== undefined) {
          const custom = typeof recorded.custom === 'string' ? recorded.custom : ''
          const selected = Array.isArray(recorded.selected) ? recorded.selected.filter(item => typeof item === 'string') : []
          return {
            selected: selected.map(value => questionRecordedLabel(question, value)),
            custom,
            skipped: selected.length === 0 && custom.trim() === '',
          }
        }
        const options = question.options ?? []
        const pool = question.multi === true || question.multiSelect === true ? options : options.slice(0, 1)
        return {
          selected: pool.filter(option => option.label !== questionRecommendedLabel(option.label)).map(option => option.label),
          custom: '',
          skipped: false,
        }
      })
    }

    /**
     * @param {readonly import('./desk.js').DeskQuestion[]} questions
     * @param {unknown} parsed
     * @returns {import('./desk.js').DeskAnswer[] | null}
     */
    function questionAnswersMatching(questions, parsed) {
      if (!questionRecord(parsed) || !Array.isArray(parsed.answers) || parsed.answers.length !== questions.length) return null
      const ids = new Set(questions.map(question => question.id))
      const used = new Set()
      /** @type {import('./desk.js').DeskAnswer[]} */
      const answers = []
      for (const item of parsed.answers) {
        if (!questionRecord(item) || typeof item.id !== 'string' || !ids.has(item.id) || used.has(item.id)) return null
        if (!Array.isArray(item.selected) || !item.selected.every(value => typeof value === 'string')) return null
        if (item.custom !== undefined && typeof item.custom !== 'string') return null
        used.add(item.id)
        /** @type {import('./desk.js').DeskAnswer} */
        const answer = { id: item.id, selected: item.selected }
        if (typeof item.custom === 'string' && item.custom !== '') answer.custom = item.custom
        answers.push(answer)
      }
      return used.size === ids.size ? answers : null
    }

    /**
     * The observable that lists the session's live question.
     * Installed 0.3.0-rc.1 has `pendingInteractions`. A later build has
     * `sessionStatus` instead. Reading the one that is absent throws, so the
     * missing property is never touched after the first failure.
     * @param {any} ui - `ctx.get('uiSession')`.
     * @returns {{ getSnapshot: () => any, subscribe: (listener: () => void) => () => void } | null}
     */
    function questionFeed(ui) {
      if (ui == null) return null
      try {
        const source = ui.pendingInteractions
        if (typeof source?.getSnapshot === 'function' && typeof source.subscribe === 'function') return source
      } catch { /* this build has no pendingInteractions */ }
      try {
        const source = ui.sessionStatus
        if (typeof source?.getSnapshot === 'function' && typeof source.subscribe === 'function') return source
      } catch { /* this build has no sessionStatus */ }
      return null
    }

    /**
     * @param {any} entry - the map value: the card, or a status row that holds `pendingInteraction`.
     * @returns {any} the card object, or null.
     */
    function questionEntry(entry) {
      if (entry == null || typeof entry !== 'object') return null
      try {
        if (typeof entry.answer === 'function') return entry
      } catch { return null }
      try {
        return entry.pendingInteraction ?? null
      } catch { return null }
    }

    /**
     * The published question card for this desk session, if the official UI owns one.
     * Anything else — an approval, another session, a closed card — is left alone.
     * @param {any} interaction - one pending question card.
     * @param {string | null} sessionId - the desk session on screen.
     * @returns {any} the card, or null.
     */
    function questionInteraction(interaction, sessionId) {
      if (!questionRecord(interaction) || sessionId === null || interaction.sessionId !== sessionId) return null
      if (interaction.kind !== 'question' && interaction.kind !== 'plan-review') return null
      if (typeof interaction.answer !== 'function' || typeof interaction.subscribe !== 'function') return null
      if (!Array.isArray(interaction.questions) || interaction.questions.length === 0) return null
      const snap = typeof interaction.snapshot === 'function' ? interaction.snapshot() : null
      if (snap?.closed === true) return null
      return interaction
    }

    /**
     * The question card `uiSession` currently publishes for this desk session.
     * @param {string | null} sessionId - the desk session on screen.
     * @returns {any} that card, or null when none is published.
     */
    function readQuestionInteraction(sessionId) {
      let ui = null
      try { ui = deskCtx === null ? null : deskCtx.get('uiSession') } catch { ui = null }
      const source = questionFeed(ui)
      if (source === null) return null
      let map = null
      try { map = source.getSnapshot() } catch { return null }
      const entry = typeof map?.get === 'function' ? map.get(sessionId) : null
      return questionInteraction(questionEntry(entry), sessionId)
    }

    /**
     * The transcript row a live card belongs on. A named call matches its id.
     * A blocking card has no call id, so it joins the latest unresolved row
     * whose question ids and text are the same.
     * @param {readonly any[]} rows - the rows on screen.
     * @param {any} live - the published question card.
     * @returns {any} the row, or null when the card has no row yet.
     */
    function questionRowFor(rows, live) {
      if (!Array.isArray(rows) || live == null || !Array.isArray(live.questions)) return null
      if (typeof live.callId === 'string' && live.callId !== '') {
        return rows.find(row => row?.callId === live.callId && Array.isArray(row.questions)) ?? null
      }
      const same = (left, right) => left?.id === right?.id && left?.question === right?.question
      for (let index = rows.length - 1; index >= 0; index -= 1) {
        const row = rows[index]
        if (!Array.isArray(row?.questions) || row.questions.length !== live.questions.length) continue
        if (row.questionState === 'settled' || row.questionState === 'error') continue
        if (row.questions.every((item, itemIndex) => same(item, live.questions[itemIndex]))) return row
      }
      return null
    }

    /**
     * @param {string | null} sessionId - the desk session on screen.
     * @param {string | null} callId - the tool call, when the row has one.
     * @returns {any} the live card for this call, after asking the official UI to show a hidden one.
     */
    function questionCardFor(sessionId, callId) {
      const read = () => {
        const card = readQuestionInteraction(sessionId)
        if (card === null) return null
        if (typeof callId === 'string' && typeof card.callId === 'string' && card.callId !== '' && card.callId !== callId) return null
        return card
      }
      const direct = read()
      if (direct !== null || typeof callId !== 'string' || deskCtx === null) return direct
      let panels = null
      try { panels = deskCtx.get('userQuestionPanels') } catch { panels = null }
      if (typeof panels?.reveal === 'function') panels.reveal(sessionId, callId)
      return read()
    }

    /**
     * @param {any} row - the question row being finished.
     * @param {any} data - `tool/result` data.
     */
    function paintClientQuestionResult(row, data) {
      const message = data.message
      const code = data.error?.code ?? message?.error?.code
      if (code === 'TOOL_OUTCOME_UNKNOWN') {
        row.questionState = 'continued'
        if (row.status !== 'error') row.status = 'done'
        delete row.result
        return
      }
      const text = dockText(message?.content)
      let parsed = null
      if (text !== '') {
        try { parsed = JSON.parse(text) } catch { parsed = null }
      }
      if (questionRecord(parsed) && parsed.pending === true) {
        row.questionState = 'continued'
        if (row.status !== 'error') row.status = 'done'
        delete row.result
        return
      }
      const errored = data.isError === true || message?.isError === true
      if (!errored && Array.isArray(row.questions)) {
        const answers = questionAnswersMatching(row.questions, parsed)
        if (answers !== null) {
          row.questionState = 'settled'
          row.answers = answers
          row.status = 'done'
          delete row.result
          return
        }
      }
      if (errored) row.questionState = 'error'
    }

    /**
     * Fold one follow generation. A new snapshot replaces both the durable
     * window and the transient attempt, even when the Host revision restarts.
     */
    function createDockHistory() {
      /** @type {DockTranscriptRow[]} */
      let rows = []
      /** @type {Map<string, DockTranscriptRow>} */
      const calls = new Map()
      /** @type {Set<string>} */
      const observed = new Set()
      /** @type {DockTurn | null} */
      let turn = null
      let cursor = -1
      let truncated = false
      /** @type {number | undefined} */
      let revision
      /** @type {{ id: string, turn: number, step: number, after: number, next: number, text: string, settlement?: { seq: number, type: string } } | null} */
      let attempt = null

      const remember = id => {
        if (typeof id !== 'string') return
        observed.add(id)
        if (observed.size > DOCK_HISTORY_LIMIT) observed.delete(observed.values().next().value)
      }

      /** @param {any} event - one durable DSH session event. */
      function append(event) {
        const { data, seq, time } = event
        if (data === null || typeof data !== 'object') return
        /** @type {DockTranscriptRow | undefined} */
        let row
        if (event.type === 'turn/start' || event.type === 'turn/end') {
          turn = { seq, running: event.type === 'turn/start' }
          const status = typeof data.reason === 'string' ? data.reason : data.reason?.kind
          if (!turn.running && dockTurnLabels.has(status)) {
            row = { id: String(seq), role: 'turn', status, text: typeof data.reason?.error?.message === 'string' ? data.reason.error.message : '' }
          }
        } else if (event.type === 'agent/inbox/spliced' && Array.isArray(data.inserted)) {
          for (const item of data.inserted) remember(item?.source?.kind === 'user' ? item.source.rpcId : undefined)
        } else if (event.type === 'user/message' || event.type === 'assistant/message') {
          const message = data.message ?? data
          const isUser = event.type === 'user/message'
          if (isUser && message.source?.kind === 'user-question-reply') {
            const callId = message.source.callId
            if (typeof callId === 'string') {
              const text = dockText(message.content)
              let parsed = null
              if (text !== '') {
                try { parsed = JSON.parse(text) } catch { parsed = null }
              }
              rows = rows.map(item => {
                if (item.callId !== callId || !Array.isArray(item.questions)) return item
                const answers = questionAnswersMatching(item.questions, parsed) ?? []
                return {
                  ...item, questionState: 'settled', answers,
                  status: item.status === 'error' ? item.status : 'done',
                }
              })
            }
            return
          }
          if (isUser && message.source?.kind !== 'user') return
          const rpcId = isUser ? message.source?.rpcId : undefined
          remember(rpcId)
          const text = dockText(message.content)
          if (text === '') return
          row = { id: String(seq), role: isUser ? 'user' : 'assistant', text }
          if (typeof rpcId === 'string') row.rpcId = rpcId
          if (isUser && typeof message.id === 'string') row.messageId = message.id
          if (!isUser && typeof data.usage?.outputTokens === 'number') row.tokens = data.usage.outputTokens
        } else if (event.type === 'tool/call') {
          const name = typeof data.name === 'string' && data.name.length > 0 ? data.name : 'tool'
          row = { id: String(seq), role: 'tool', name, text: name, status: 'running' }
          const args = dockToolText(data.arguments)
          if (args !== '' && !/^\{\s*\}$/u.test(args)) row.args = args
          if (name === 'ask_user_question') {
            const questions = parseClientQuestions(data.arguments)
            if (questions !== null) {
              row.questions = questions
              row.questionState = 'open'
              if (typeof data.callId === 'string' && data.callId !== '') row.callId = data.callId
              delete row.args
            }
          }
          if (typeof data.callId === 'string') calls.set(data.callId, row)
        } else if (event.type === 'tool/result') {
          const callId = data.toolCallId ?? data.message?.toolCallId ?? data.message?.source?.callId
          const call = calls.get(callId)
          if (call === undefined) return
          const result = dockToolText(dockText(data.message?.content))
          const images = dockImages(data.message?.content)
          const status = data.isError === true || data.message?.isError === true ? 'error' : 'done'
          const duration = typeof time === 'number' && typeof call.at === 'number' && time >= call.at
            ? { durationMs: time - call.at } : {}
          const finished = {
            ...call, ...duration, status,
            ...(result === '' ? {} : { result }),
            ...(images.length === 0 ? {} : { images }),
          }
          if (Array.isArray(finished.questions)) paintClientQuestionResult(finished, data)
          rows = rows.map(item => item === call ? finished : item)
          calls.delete(callId)
        }
        if (row === undefined) return
        if (typeof time === 'number') row.at = time
        rows.push(row)
        if (rows.length > DOCK_HISTORY_LIMIT) {
          const first = rows.shift()
          truncated = true
          for (const [id, call] of calls) if (call === first) calls.delete(id)
        }
      }

      /** @param {any} frame - one DSH session.follow frame. */
      function accept(frame) {
        if (frame.type === 'snapshot') {
          rows = []
          calls.clear()
          observed.clear()
          turn = null
          cursor = frame.cursor
          truncated = frame.hasMore === true
          for (const record of frame.records) if (record.type === 'event') append(record.event)
          revision = frame.assistantStream?.revision
          const active = frame.assistantStream?.activeAttempt
          attempt = active === undefined ? null : {
            id: active.attemptId, turn: active.turn, step: active.step, after: active.startedAfterSeq, next: active.nextIndex,
            text: active.stream.map(member => {
              if (member.type === 'text-chunks') return member.texts.join('')
              return member.type === 'chunk' && member.chunk?.type === 'text-delta' ? member.chunk.text : ''
            }).join(''),
          }
        } else if (frame.type === 'event') {
          const event = frame.event
          if (event.seq <= cursor) return
          if (event.seq !== cursor + 1) throw new Error('Session event sequence skipped')
          cursor = event.seq
          if (attempt !== null && (event.type === 'assistant/attempt' || event.type === 'assistant/message') &&
            event.seq > attempt.after && event.data?.turn === attempt.turn && event.data?.step === attempt.step &&
            (event.type !== 'assistant/message' || typeof event.surfaceOp !== 'object')) {
            attempt.settlement = { seq: event.seq, type: event.type }
            attempt.text = ''
          }
          append(event)
        } else if (frame.type === 'assistant-stream') {
          const live = frame.frame
          if (live.revision !== (revision ?? 0) + 1) throw new Error('Assistant stream revision skipped')
          revision = live.revision
          if (live.type === 'start') {
            if (attempt !== null) throw new Error('Assistant stream attempt did not end')
            attempt = { id: live.attemptId, turn: live.turn, step: live.step, after: live.startedAfterSeq, next: 0, text: '' }
          } else if (attempt !== null && attempt.id === live.attemptId) {
            if (live.index !== attempt.next) throw new Error('Assistant stream chunk skipped')
            if (live.type === 'chunk') {
              attempt.next += 1
              if (live.chunk?.type === 'text-delta') attempt.text += live.chunk.text
            } else if (live.type === 'end') {
              if (live.outcome.kind === 'committed' &&
                (live.outcome.seq !== attempt.settlement?.seq || live.outcome.eventType !== attempt.settlement?.type)) {
                throw new Error('Assistant stream settlement missing')
              }
              attempt = null
            }
          }
        }
      }

      return {
        accept,
        read: () => ({ cursor, turn, rows: [...rows], truncated, live: attempt?.text.trim() ?? '', observed: new Set(observed) }),
      }
    }

    /** @param {readonly any[]} records - session history records. @returns {DockTranscriptRow[]} */
    function dockRowsFromRecords(records) {
      const history = createDockHistory()
      history.accept({ type: 'snapshot', cursor: -1, records: Array.isArray(records) ? records : [] })
      return history.read().rows
    }

    /**
     * Combine durable turn boundaries with the latest queue and running sample.
     *
     * A boundary newer than the sample wins. Otherwise the sample does, so an
     * idle agent stops "thinking" after a failure, a cancel, or a line that is
     * only queued — even when the log's last `turn/start` was never closed.
     * @param {{ turn: DockTurn | null, rows: DockTranscriptRow[], truncated: boolean, live: string, observed: Set<string> }} history - the current transcript.
     * @param {DockSessionState | null} state - complete sample from observeState or its fallback.
     * @param {boolean} reconnecting - whether a previously opened stream is unavailable.
     * @returns {DockView} the right column's current view.
     */
    function dockView(history, state, reconnecting) {
      const { turn, rows, truncated, live, observed } = history
      const admitted = new Set(rows.filter(row => row.role === 'user').flatMap(row => [row.rpcId, row.messageId].filter(Boolean)))
      const queue = []
      for (const item of state?.queue ?? []) {
        if (!['queued', 'steering'].includes(item.placement) || admitted.has(item.rpcId) || admitted.has(item.id)) continue
        const text = dockText(item.content)
        if (text !== '') queue.push({ id: 'queue-' + item.id, role: 'user', text, status: 'queued', rpcId: item.rpcId })
      }
      const running = turn !== null && (state === null || turn.seq > state.cursor) ? turn.running : state?.running === true
      return { rows, queue, running, reconnecting, truncated, live, observed }
    }

    /**
     * Keep the DSH journal and state subscriptions scoped to this mounted desk.
     * HTTP snapshots cover older DSH hosts and gaps while the carrier reconnects.
     * A healthy journal stream does not re-read the transcript; `identify` checks
     * only the desk session id, so another window's New is adopted without a
     * second copy of the history.
     * @param {string} sessionId - the desk session to display.
     * @param {{ lookup: () => any, load: (signal: AbortSignal) => Promise<any>, publish: (view: DockView) => void, adopt: (id: string) => void | boolean, identify?: (signal: AbortSignal) => Promise<string | null>, retryMs?: number }} options - session I/O and the view destination. `adopt` returning false keeps this subscription.
     * @param {AbortSignal} signal - the owner unmounted or changed sessions.
     */
    function watchDesk(sessionId, { lookup, load, publish, adopt, identify, retryMs = 2000 }, signal) {
      let history = createDockHistory().read()
      /** @type {DockSessionState | null} */
      let remoteState = null
      /** @type {DockSessionState | null} */
      let httpState = null
      let remoteStamp = 0
      let httpStamp = 0
      let stateStamp = 0
      let native = false
      let openedNative = false
      let replaced = false
      let polling = false
      let identifying = false
      const alive = () => !signal.aborted && !replaced
      /**
       * The sample the column should trust.
       *
       * While the journal stream is up, observeState is live and the transcript
       * is not polled. While it is down, a newer cursor wins, so a stale
       * `running` sample cannot hide a later idle transcript. The same cursor
       * keeps whichever sample arrived later: a queue or running change does
       * not move the cursor.
       * @returns {DockSessionState | null} the sample to fold into the view.
       */
      const preferredState = () => {
        if (remoteState === null) return httpState
        if (httpState === null || native) return remoteState
        const remoteCursor = typeof remoteState.cursor === 'number' ? remoteState.cursor : -1
        const httpCursor = typeof httpState.cursor === 'number' ? httpState.cursor : -1
        if (httpCursor !== remoteCursor) return httpCursor > remoteCursor ? httpState : remoteState
        return httpStamp >= remoteStamp ? httpState : remoteState
      }
      const show = () => {
        if (alive()) publish(dockView(history, preferredState(), openedNative && !native))
      }
      /** @param {DockSessionState | null} state - one observeState or state() sample. */
      const rememberRemote = state => {
        remoteState = state
        remoteStamp = ++stateStamp
      }
      /** @param {DockSessionState | null} state - one transcript `state` sample. */
      const rememberHttp = state => {
        httpState = state
        httpStamp = ++stateStamp
      }
      const pause = () => new Promise(resolve => {
        if (signal.aborted) { resolve(undefined); return }
        const finish = () => {
          clearTimeout(timer)
          signal.removeEventListener('abort', finish)
          resolve(undefined)
        }
        const timer = setTimeout(finish, retryMs)
        signal.addEventListener('abort', finish, { once: true })
      })
      const poll = async () => {
        if (!alive() || native || polling) return
        polling = true
        try {
          const body = await load(signal)
          if (!alive() || native || body?.ok !== true) return
          if (typeof body.sessionId === 'string' && body.sessionId !== sessionId) {
            if (adopt(body.sessionId) === false) return
            replaced = true
            return
          }
          if (!Array.isArray(body.rows)) return
          const cursor = typeof body.cursor === 'number' ? body.cursor : history.cursor
          if (cursor < history.cursor) return
          history = {
            cursor, rows: body.rows, truncated: body.truncated === true, turn: body.turn ?? null, live: '',
            observed: new Set(body.rows.map(row => row.rpcId).filter(id => typeof id === 'string')),
          }
          rememberHttp(body.state ?? null)
          show()
        } catch { /* the next retry reads a fresh snapshot */ }
        finally { polling = false }
      }
      const checkIdentity = async () => {
        if (!alive() || !native || identifying || typeof identify !== 'function') return
        identifying = true
        try {
          const found = await identify(signal)
          if (!alive() || !native) return
          if (typeof found === 'string' && found.length > 0 && found !== sessionId) {
            if (adopt(found) === false) return
            replaced = true
          }
        } catch { /* the next interval reads the id again */ }
        finally { identifying = false }
      }
      const watchIdentity = async () => {
        if (typeof identify !== 'function') return
        while (alive()) {
          if (native) await checkIdentity()
          if (alive()) await pause()
        }
      }
      const follow = async () => {
        let assistantStream = true
        while (alive()) {
          const remote = lookup()
          if (typeof remote?.follow === 'function') {
            const journal = createDockHistory()
            try {
              const request = { address: { kind: 'session', sessionId }, maxMessages: DOCK_HISTORY_LIMIT }
              const frames = remote.follow(assistantStream ? { ...request, assistantStream: true } : request, signal)
              for await (const frame of frames) {
                if (!alive()) return
                if (!native && frame.type !== 'snapshot') throw new Error('Session follow did not open with a snapshot')
                journal.accept(frame)
                native = true
                openedNative = true
                httpState = null
                history = journal.read()
                show()
              }
            } catch (error) {
              const code = /** @type {{ code?: string } | null} */ (error)?.code
              if (assistantStream && !native && (code === 'gateway/input-invalid' || code === 'gateway/arguments-invalid')) {
                assistantStream = false
                continue
              }
            }
            native = false
            history = { ...history, live: '' }
            show()
          }
          await poll()
          if (alive()) await pause()
        }
      }
      const observeState = async () => {
        let useStream = true
        while (alive()) {
          const remote = lookup()
          try {
            if (useStream && typeof remote?.observeState === 'function') {
              for await (const state of remote.observeState({ sessionId }, signal)) {
                if (!alive()) return
                rememberRemote(state)
                show()
              }
            } else if (typeof remote?.state === 'function') {
              const result = await remote.state({ sessionId }, signal)
              if (!alive()) return
              rememberRemote(result?.ok === true ? result.value : null)
              show()
            }
          } catch (error) {
            const code = /** @type {{ code?: string } | null} */ (error)?.code
            if (code === 'gateway/method-unavailable' || code === 'gateway/lookup-not-found' || code === 'gateway/invocation-unavailable') useStream = false
            remoteState = null
            show()
          }
          if (alive()) await pause()
        }
      }
      void follow()
      void observeState()
      void watchIdentity()
      return { refresh: poll }
    }

    /**
     * Pictures a tool attached, read through the session that owns them.
     * A missing read leaves the card's text; it does not show a broken image.
     * @param {{ images: object[], sessionId: string | null }} props - references and the desk session.
     * @returns {any} the pictures, or null before they arrive.
     */
    function DockImages({ images, sessionId }) {
      const [srcs, setSrcs] = useState(() => images.map(() => ''))
      useEffect(() => {
        let cancelled = false
        const session = deskRemote('session')
        if (sessionId === null || session === null || typeof session.attachment !== 'function') return undefined
        void Promise.all(images.map(async attachment => {
          try {
            const result = await session.attachment({ sessionId, attachment })
            const value = result?.ok === true ? result.value : result
            const data = value?.data
            const media = value?.attachment?.mediaType
            if (typeof data !== 'string' || data === '' || !/^image\/(?:png|jpeg|webp|gif)$/u.test(String(media ?? ''))) return ''
            return `data:${media};base64,${data}`
          } catch {
            return ''
          }
        })).then(loaded => {
          if (!cancelled) setSrcs(loaded)
        })
        return () => { cancelled = true }
      }, [images, sessionId])
      const shown = srcs.flatMap((src, index) => src === '' ? [] : [h('img', {
        key: typeof images[index]?.attachmentId === 'string' ? images[index].attachmentId : String(index),
        className: 'dsh-comfyui-dock-image',
        src,
        alt: typeof images[index]?.name === 'string' ? images[index].name : '',
      })])
      if (shown.length === 0) return null
      return h('div', { className: 'dsh-comfyui-dock-images' }, shown)
    }

    /**
     * Select, type, or skip, then send through the official pending card.
     * The questions stay in the shape that card already published.
     * @param {{ questions: readonly any[], answers?: readonly any[] | null, state?: string, callId?: string | null, sessionId?: string | null, asked?: any, t: (key: string) => string }} props
     * @returns {any}
     */
    function QuestionCard({ questions, answers = null, state = 'open', callId = null, sessionId = null, asked = null, t }) {
      const recorded = answers ?? (Array.isArray(asked?.review) ? asked.review : null)
      const snap = typeof asked?.snapshot === 'function' ? asked.snapshot() : null
      const phase = state === 'settled' || state === 'error' ? state
        : snap?.state === 'continued' || state === 'continued' ? 'continued' : 'open'
      const [drafts, setDrafts] = useState(initialQuestionDrafts(questions, recorded))
      const [busy, setBusy] = useState(false)
      const [sent, setSent] = useState(false)
      const [fault, setFault] = useState('')
      const sentRef = useRef(false)
      const lock = useRef(false)
      const locked = phase === 'settled' || phase === 'error' || sent || asked?.review != null
      const frozen = locked || busy
      const statusKey = sent ? 'questionSent' : phase === 'settled' ? 'questionAnswered'
        : phase === 'error' ? 'questionFailed' : phase === 'continued' ? 'questionContinued' : 'questionOpen'
      const change = (index, next) => {
        asked?.engage?.()
        setDrafts(current => current.map((item, itemIndex) => itemIndex === index ? next : item))
      }
      const submit = event => {
        event.preventDefault()
        if (lock.current || sentRef.current || locked) return
        const batch = questionDraftBatch(questions, drafts)
        if (!batch.ok) { setFault(t('questionIncomplete')); return }
        const card = (asked && typeof asked.answer === 'function' ? asked : null) ?? questionCardFor(sessionId, callId)
        if (card === null) { setFault(t('questionUnavailable')); return }
        lock.current = true
        setBusy(true)
        setFault('')
        card.engage?.()
        void Promise.resolve(card.answer({ answers: batch.answers })).then(() => {
          sentRef.current = true
          setSent(true)
        }, error => {
          const code = error?.code ?? error?.cause?.code
          const message = typeof error?.message === 'string' ? error.message : ''
          if (code === 'REPLY_QUEUED' || message.includes('already queued')) {
            sentRef.current = true
            setSent(true)
          } else setFault(t('questionUnavailable'))
        }).finally(() => { lock.current = false; setBusy(false) })
      }
      return h('form', {
        className: 'dsh-comfyui-question',
        'data-call-id': callId ?? asked?.callId ?? '',
        'data-state': sent ? 'sent' : phase,
        onSubmit: submit,
      },
      h('div', { className: 'dsh-comfyui-question-kicker' },
        h('strong', null, t('questionTitle')),
        h('span', { 'data-question-status': '' }, t(statusKey))),
      questions.map((question, index) => {
        const draft = drafts[index] ?? { selected: [], custom: '', skipped: false }
        const multi = question.multi === true || question.multiSelect === true
        const options = Array.isArray(question.options) ? question.options : []
        return h('div', {
          key: question.id, className: 'dsh-comfyui-question-item', 'data-question-id': question.id,
          'data-skipped': draft.skipped ? 'true' : 'false',
        },
          typeof question.header === 'string' && question.header !== '' && question.header !== question.question
            ? h('p', { className: 'dsh-comfyui-question-header' }, question.header) : null,
          h('p', { className: 'dsh-comfyui-question-text' }, question.question),
          multi ? h('p', { className: 'dsh-comfyui-question-hint' }, t('questionMulti')) : null,
          typeof question.detail === 'string' && question.detail !== ''
            ? h('div', { className: 'dsh-comfyui-question-detail' }, renderMarkdown(question.detail, t)) : null,
          options.length === 0 ? null : h('div', { className: 'dsh-comfyui-question-options', role: multi ? 'group' : 'radiogroup' },
            options.map(option => {
              const checked = draft.selected.includes(option.label)
              const recommended = option.label !== questionRecommendedLabel(option.label)
              return h('button', {
                key: option.label, type: 'button', className: 'dsh-comfyui-question-option',
                'data-label': option.label, role: multi ? 'checkbox' : 'radio', 'aria-checked': checked, disabled: frozen,
                onClick: () => {
                  if (frozen) return
                  const selected = multi
                    ? (checked ? draft.selected.filter(label => label !== option.label) : [...draft.selected, option.label])
                    : [option.label]
                  change(index, { selected, custom: multi ? draft.custom : '', skipped: false })
                },
              },
              h('span', { className: 'dsh-comfyui-question-option-label' },
                questionRecommendedLabel(option.label),
                recommended ? h('span', { className: 'dsh-comfyui-question-badge' }, t('questionRecommended')) : null),
              typeof option.description === 'string' && option.description !== ''
                ? h('span', { className: 'dsh-comfyui-question-option-detail' }, option.description) : null)
            })),
          draft.skipped ? h('p', { className: 'dsh-comfyui-question-note', 'data-skipped-label': '' }, t('questionSkipped')) : null,
          !frozen || draft.custom !== '' ? h('textarea', {
            className: 'dsh-comfyui-question-custom', rows: 2, value: draft.custom, disabled: frozen,
            placeholder: t('questionCustom'), 'aria-label': t('questionCustom'),
            onChange: event => change(index, { selected: multi ? draft.selected : [], custom: event.target.value, skipped: false }),
          }) : null,
          frozen ? null : h('div', { className: 'dsh-comfyui-question-actions' },
            h('button', {
              type: 'button', className: 'dsh-comfyui-question-skip', 'data-action': 'skip',
              onClick: () => change(index, { selected: [], custom: '', skipped: true }),
            }, t('questionSkip'))))
      }),
      locked ? null : h('div', { className: 'dsh-comfyui-question-actions' },
        h('button', { type: 'submit', className: 'dsh-comfyui-question-submit', 'data-action': 'submit', disabled: busy }, t('questionSubmit'))),
      fault === '' ? null : h('p', { className: 'dsh-comfyui-question-fault', role: 'alert' }, fault))
    }

    /**
     * One row of the column: a bubble of markdown, a turn outcome, a question, or a tool card.
     * @param {{ row: DockTranscriptRow, t: (key: string) => string, sessionId?: string | null, asked?: any }} props - the row, the locale, the session, and the live question card when it is this call.
     * @returns {any} the row.
     */
    function DockRow({ row, t, sessionId = null, asked = null }) {
      const [expanded, setExpanded] = useState(false)
      if (row.role === 'turn') {
        const label = dockTurnLabels.get(row.status)
        return h('div', { className: 'dsh-comfyui-dock-note', 'data-role': 'turn', 'data-status': row.status, 'data-tone': row.status === 'aborted' ? 'ok' : 'error' },
          label === undefined ? null : h('strong', null, t(label)),
          row.text === '' ? null : h('div', null, row.text))
      }
      if (row.role === 'tool' && Array.isArray(row.questions) && row.questions.length > 0) {
        return h(QuestionCard, {
          questions: row.questions,
          answers: row.answers ?? null,
          state: row.questionState ?? 'open',
          callId: row.callId ?? null,
          sessionId,
          asked: asked && (typeof asked.callId !== 'string' || asked.callId === '' || asked.callId === row.callId) ? asked : null,
          t,
        })
      }
      if (row.role === "tool") {
        const status = row.status === "error" ? t("toolFailed") : row.status === "done" ? t("toolDone") : t("toolRunning")
        const timing = typeof row.durationMs === "number" ? " · " + formatDuration(row.durationMs) : ""
        const hasDetail = typeof row.args === "string" || typeof row.result === "string"
        return h("div", { className: "dsh-comfyui-dock-row", "data-role": "tool" },
          h("div", { className: "dsh-comfyui-dock-card", "data-status": row.status ?? "running" },
            h("button", {
              type: "button",
              className: "dsh-comfyui-dock-card-head",
              disabled: !hasDetail,
              "aria-expanded": expanded,
              onClick: () => setExpanded(value => !value),
            },
              h("span", { className: "dsh-comfyui-dock-card-mark", "aria-hidden": "true" }, hasDetail ? icon(expanded ? 'down' : 'right', 14) : '·'),
              h("span", { className: "dsh-comfyui-dock-card-name" }, typeof row.name === "string" ? row.name : row.text),
              h("span", { className: "dsh-comfyui-dock-card-status" }, status + timing),
            ),
            Array.isArray(row.images) && row.images.length > 0
              ? h(DockImages, { images: row.images, sessionId })
              : null,
            expanded
              ? h("div", { className: "dsh-comfyui-dock-card-body" },
                typeof row.args === "string"
                  ? h("div", { className: "dsh-comfyui-dock-card-block" },
                    h("span", { className: "dsh-comfyui-dock-card-label" }, t("toolArgs")),
                    h("pre", { className: "dsh-comfyui-dock-card-pre" }, row.args))
                  : null,
                typeof row.result === "string"
                  ? h("div", { className: "dsh-comfyui-dock-card-block" },
                    h("span", { className: "dsh-comfyui-dock-card-label" }, t("toolResult")),
                    h("pre", { className: "dsh-comfyui-dock-card-pre" }, row.result))
                  : null)
              : null,
          ))
      }
      const stamp = typeof row.at === "number" ? formatClock(row.at) : ""
      const tokens = typeof row.tokens === "number" ? t("tokens").replace("{{count}}", String(row.tokens)) : ""
      return h("div", { className: "dsh-comfyui-dock-row", "data-role": row.role, 'data-status': row.status },
        h("div", { className: "dsh-comfyui-dock-msg" }, renderMarkdown(row.text, t)),
        h("div", { className: "dsh-comfyui-dock-meta" },
          stamp.length > 0 ? h("span", null, stamp) : null,
          tokens.length > 0 ? h("span", null, tokens) : null,
          row.status === 'queued' ? h('span', null, t('assistantQueued')) : null,
          row.status === 'sending' ? h('span', null, t('assistantSending')) : null,
          row.role === "assistant" && row.status !== 'streaming' ? h(CopyRow, { text: row.text, t }) : null))
    }

    /** Some IMEs end composition just before the confirming keydown.
     * @param {{isComposing?: boolean, keyCode?: number}} event @returns {boolean} */
    function isComposingKey(event) {
      return event.isComposing === true || event.keyCode === 229
    }

    /**
     * The session's composer. A line is admitted to the desk session, not answered here.
     * @param {{ t: (key: string) => string, sessionId: string | null, open: boolean, floating: boolean, width: number | undefined, carry: { text: string, message: string } | null, draftRef: { current: ((text: string) => void) | null }, panelDirtyRef: { current: (() => boolean) | null }, panelSessionRef: { current: { prepareNew?: () => Promise<true | false | null>, abortNew?: () => Promise<void> } | null } | null, followRef: {current: ((id: string) => boolean) | null}, onSession: (sessionId: string, carry?: { text: string, message: string }) => void }} props - the dock's session and layout controls.
     * @returns {any} the column.
     */
    function AssistantDock({ t, sessionId, open, floating, width, carry, onSession, draftRef, panelDirtyRef, panelSessionRef, followRef }) {
      /** @type {[DockView, (view: DockView) => void]} */
      const [view, setView] = useState(() => dockView(createDockHistory().read(), null, false))
      /** @type {[DockSubmission[], (update: (items: DockSubmission[]) => DockSubmission[]) => void]} */
      const [pending, setPending] = useState([])
      const [draft, setDraft] = useState(carry?.text ?? '')
      const [otherSession, setOtherSession] = useState(null)
      const [busy, setBusy] = useState(false)
      /** @type {[null | { message: string, text: string, requestId?: string }, any]} */
      const [error, setError] = useState(carry === null ? null : { message: carry.message, text: '' })
      /** Whether the log follows new turns; a reader who scrolled up keeps their place. */
      const [stick, setStick] = useState(true)
      /** Which menu page is open: null, "root", "model", or "preset". */
      const [menu, setMenu] = useState(null)
      /** Full access waits for the same confirmation the native picker shows. */
      const [confirmPreset, setConfirmPreset] = useState(null)
      /** The model catalog and permission presets the menu offers. */
      const [options, setOptions] = useState(null)
      const [menuBusy, setMenuBusy] = useState(false)
      const [menuError, setMenuError] = useState("")
      /** What the last command answered: the only place its outcome is visible. */
      const [note, setNote] = useState(
        /** @type {{ tone: 'ok' | 'error', text: string } | null} */ (null),
      )
      useEffect(() => {
        if (note === null) return undefined
        const timer = setTimeout(() => setNote(null), 6000)
        return () => clearTimeout(timer)
      }, [note])
      const [questionLive, setQuestionLive] = useState(null)
      const [questionTick, setQuestionTick] = useState(0)
      useEffect(() => {
        if (sessionId === null) return undefined
        let ui = null
        try { ui = deskCtx === null ? null : deskCtx.get('uiSession') } catch { ui = null }
        const source = questionFeed(ui)
        if (source === null) return undefined
        const read = () => {
          let map = null
          try { map = source.getSnapshot() } catch { map = null }
          const entry = typeof map?.get === 'function' ? map.get(sessionId) : null
          setQuestionLive(questionInteraction(questionEntry(entry), sessionId))
        }
        read()
        return source.subscribe(read)
      }, [sessionId, open])
      useEffect(() => {
        if (typeof questionLive?.subscribe !== 'function') return undefined
        return questionLive.subscribe(() => setQuestionTick(value => value + 1))
      }, [questionLive])
      const logRef = useRef(null)
      const inputRef = useRef(/** @type {HTMLTextAreaElement | null} */ (null))
      useLayoutEffect(() => {
        if (floating) inputRef.current?.focus({ preventScroll: true })
      }, [floating])
      useLayoutEffect(() => {
        draftRef.current = text => {
          setDraft(current => current ? `${current}\n${text}` : text)
          requestAnimationFrame(() => inputRef.current?.focus())
        }
        return () => { draftRef.current = null }
      }, [draftRef])
      useLayoutEffect(() => {
        const field = inputRef.current
        if (field === null) return
        field.style.overflowY = 'hidden'
        field.style.height = 'auto'
        field.style.height = `${field.scrollHeight}px`
        field.style.overflowY = ''
      }, [draft, open, width])
      /** Which row of the `/` menu is highlighted, and whether Esc closed it. */
      const [slashIndex, setSlashIndex] = useState(0)
      const [slashDismissed, setSlashDismissed] = useState(false)
      const held = useRef({ model: null, preset: null })
      const follow = useRef(null)
      const busyRef = useRef(false)
      busyRef.current = busy
      // Bumped when the session prop changes, so a frame already in flight from
      // the previous follow cannot publish into the next conversation.
      const epoch = useRef(0)
      // Drop the previous session's rows before paint. The first id arrives
      // with nothing local to discard; a later switch must not keep it, and a
      // carried draft is the line the session change failed to admit.
      const [boundSession, setBoundSession] = useState(sessionId)
      // Both focus and the desk watcher can discover a change in another tab.
      useLayoutEffect(() => {
        followRef.current = id => {
          if (id === sessionId) { setOtherSession(null); return false }
          if (busy) return false
          if (draft.trim() || panelDirtyRef.current?.()) {
            setOtherSession(id)
            return false
          }
          onSession(id)
          return true
        }
        return () => { followRef.current = null }
      }, [busy, draft, followRef, onSession, panelDirtyRef, sessionId])
      if (boundSession !== sessionId) {
        const previous = boundSession
        setOtherSession(null)
        setBoundSession(sessionId)
        epoch.current += 1
        held.current = { model: null, preset: null }
        if (previous !== null) {
          setView(dockView(createDockHistory().read(), null, false))
          setPending(() => [])
          setBusy(false)
          setStick(true)
          setSlashDismissed(false)
          setSlashIndex(0)
          setMenu(null)
          setConfirmPreset(null)
          if (carry !== null && carry !== undefined) {
            setDraft(typeof carry.text === 'string' ? carry.text : '')
            setError({ message: typeof carry.message === 'string' ? carry.message : '', text: '' })
          } else {
            setDraft('')
            setError(null)
          }
        }
      }
      useEffect(() => {
        if (sessionId === null) return undefined
        const generation = epoch.current
        const controller = new AbortController()
        const current = () => epoch.current === generation
        let identityProbe = true
        follow.current = watchDesk(sessionId, {
          lookup: () => deskRemote('session'),
          load: async signal => (await fetch(DESK_TRANSCRIPT_URL, { signal })).json(),
          publish: next => { if (current()) setView(next) },
          adopt: id => {
            if (!current() || busyRef.current) return false
            return followRef.current?.(id) ?? false
          },
          // `?current=1` reads the bound id. `current: true` marks a Host that
          // does not resume an agent for that read. An older answer stops the
          // poll; focus and a chat 409 still notice a switch.
          identify: async signal => {
            if (identityProbe === false) return null
            const body = await (await fetch(DESK_URL + '?current=1', { signal })).json()
            if (body?.current !== true) {
              identityProbe = false
              return null
            }
            return body?.ok === true && typeof body.sessionId === 'string' ? body.sessionId : null
          },
        }, controller.signal)
        return () => controller.abort()
      }, [sessionId, onSession])
      const pendingVisible = item => !view.observed.has(item.id) && !view.queue.some(row => row.rpcId === item.id)
      useEffect(() => {
        setPending(current => current.some(item => !pendingVisible(item)) ? current.filter(pendingVisible) : current)
      }, [view])
      const thinking = !view.reconnecting && view.running && questionLive == null
      useEffect(() => {
        const log = logRef.current
        if (log === null || !open || !stick) return
        log.scrollTop = log.scrollHeight
      }, [view, pending, open, stick])
      const onScroll = event => {
        const log = event.currentTarget
        setStick(log.scrollHeight - log.scrollTop - log.clientHeight < 64)
      }
      const jumpToLatest = () => {
        const log = logRef.current
        if (log !== null) log.scrollTop = log.scrollHeight
        setStick(true)
      }
      /**
       * Admit one line to the desk session.
       * @param {string} message - the trimmed text.
       * @param {{ retry?: boolean, requestId?: string }} [options] - retries keep the draft and request identity.
       * @returns {Promise<void>}
       */
      const admit = useCallback(async (message, options = /** @type {{ retry?: boolean, requestId?: string }} */ ({})) => {
        const { retry = false, requestId } = options
        const generation = epoch.current
        const current = () => epoch.current === generation
        if (busy || message.length === 0) return
        if (sessionId === null) {
          setError({ message: t('assistantClosed'), text: message })
          return
        }
        // A line that starts with a slash is a command, not a prompt: the same
        // rule the native composer follows. Running it here is also what makes
        // the menu's claim rows work — they only put `/<name> ` in the composer.
        if (message.trim().startsWith('/')) {
          const commands = deskRemote('commands')
          if (commands === null) {
            setError({ message: t('commandFailed'), text: message })
            return
          }
          setBusy(true)
          setError(null)
          if (!retry) setDraft('')
          const result = await remoteCall(() => commands.execute(sessionId, message.trim(), []))
          if (!current()) return
          setBusy(false)
          const outcome = commandOutcome(result)
          if (outcome !== null) setNote(outcome)
          else {
            setError({ message: result?.error?.message ?? t('commandFailed'), text: message })
            if (retry) setDraft(message)
          }
          void follow.current?.refresh()
          return
        }
        const id = requestId ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
        const failed = detail => {
          setPending(current => current.filter(item => item.id !== id))
          setDraft(current => current === '' ? message : current)
          setError({ message: detail || t('assistantFailed'), text: message, requestId: id })
        }
        setBusy(true)
        setError(null)
        setStick(true)
        setPending(current => [...current, { id, text: message, accepted: false }])
        if (!retry) setDraft('')
        try {
          const response = await fetch(DESK_CHAT_URL, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ message, sessionId, requestId: id }),
          })
          if (!current()) return
          const body = await response.json().catch(() => null)
          if (!current()) return
          if (response.status === 409 && typeof body?.sessionId === 'string' && body.sessionId !== sessionId) {
            setPending(current => current.filter(item => item.id !== id))
            setDraft(current => current === '' ? message : current)
            setError({ message: t('assistantSessionChanged'), text: '' })
            if (panelDirtyRef.current?.() || inputRef.current?.value?.trim()) {
              setError(null)
              setOtherSession(body.sessionId)
            } else onSession(body.sessionId, { text: message, message: t('assistantSessionChanged') })
          } else if (body?.ok !== true) {
            failed(typeof body?.error === 'string' ? body.error : '')
          } else {
            setPending(current => current.map(item => item.id === id ? { ...item, accepted: true } : item))
            void follow.current?.refresh()
          }
        } catch {
          if (current()) failed('')
        } finally {
          if (current()) setBusy(false)
        }
      }, [busy, onSession, sessionId, t])
      const remoteCall = async fn => {
        try {
          return await fn()
        } catch {
          return null
        }
      }
      const loadOptions = useCallback(async () => {
        const session = deskRemote('session')
        const models = deskRemote('models')
        const presets = deskRemote('permissionPresets')
        const commands = deskRemote('commands')
        // Older DSH clients expose the catalog on the session namespace.
        const catalog = await remoteCall(() => models === null ? session?.modelCatalog() : models.catalog())
        const presetCatalog = presets === null ? null : await remoteCall(() => presets.catalog())
        const listed = sessionId === null || commands === null ? null : await remoteCall(() => commands.list(sessionId))
        // The catalog has no "current". The session projection does: `permissions`
        // is `{ currentValue }`, and `modelSelection` is the provider and model.
        const projected = session === null || sessionId === null
          ? null
          : await remoteCall(() => session.projections({ sessionId }))
        const values = projected?.ok === true && projected.value?.kind === 'sequenced'
          ? projected.value.values
          : null
        const projectedModel = values?.modelSelection
        let model = projectedModel !== null && typeof projectedModel === 'object' && typeof projectedModel.provider === 'string'
          ? projectedModel
          : (catalog?.ok === true ? catalog.value?.default ?? null : null)
        const heldModel = held.current.model
        if (heldModel !== null) {
          if (model?.provider === heldModel.provider && model?.model === heldModel.model) held.current.model = null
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
       * @param {'menu' | 'note'} where - a picker keeps its list open and reports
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
        setMenu(null)
        void loadOptions()
      }
      const chooseModel = (provider, model) => {
        setMenuBusy(true)
        setMenuError("")
        const session = deskRemote('session')
        if (session === null || sessionId === null) {
          setMenuBusy(false)
          finishOption(null)
          return
        }
        void remoteCall(() => session.selectModel({ sessionId, provider, model }))
          .then(result => {
            const selected = result?.ok === true ? (result.value?.selected ?? { provider, model }) : null
            if (selected !== null && typeof selected.provider === 'string') {
              held.current.model = selected
              setOptions(current => current === null ? current : { ...current, model: selected, modelFailed: false })
            }
            finishOption(result)
          })
          .finally(() => setMenuBusy(false))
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
            const failed = result === null || result.ok !== true || result.value === undefined
            if (!failed) {
              held.current.preset = value
              setOptions(current => current === null ? current : { ...current, preset: value })
            }
            finishOption(failed ? { ok: false, error: { message: result?.error?.message || t('optionFailed') } } : result)
          })
          .finally(() => setMenuBusy(false))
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
          .then(result => finishOption(result, 'note'))
          .finally(() => setMenuBusy(false))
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
      const menuCommand = (row, selected) => h('button', {
        key: 'c-' + row.name,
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
        onClick: () => pickCommand(row),
      },
        row.glyph === null ? null : h('span', { className: 'dsh-comfyui-dock-menu-icon' }, commandGlyph(row.glyph)),
        h('span', { className: 'dsh-comfyui-dock-menu-choice' },
          h('span', { className: 'dsh-comfyui-dock-menu-label' }, row.label),
          row.detail.length > 0 ? h('span', { className: 'dsh-comfyui-dock-menu-detail' }, row.detail) : null))

      const menuRows = () => {
        if (menu === 'model') {
          if (options === null) return [h("p", { key: "load", className: "dsh-comfyui-dock-menu-empty" }, t("loading"))]
          if (options.modelFailed) return [h("p", { key: "fail", className: "dsh-comfyui-dock-menu-empty" }, t("optionsFailed"))]
          const rows = []
          for (const group of options.models) {
            const name = typeof group?.name === 'string' ? group.name : String(group?.id ?? '')
            rows.push(h('p', { key: 'g-' + String(group?.id), className: 'dsh-comfyui-dock-menu-head' }, name))
            for (const item of Array.isArray(group?.models) ? group.models : []) {
              const modelId = String(item?.id ?? '')
              const active = options.model?.provider === group?.id && options.model?.model === item?.id
              rows.push(menuRow('m-' + String(group?.id) + '-' + modelId, typeof item?.name === 'string' ? item.name : modelId, active, () => chooseModel(String(group?.id), modelId)))
            }
          }
          if (rows.length === 0) rows.push(h("p", { key: "none", className: "dsh-comfyui-dock-menu-empty" }, t("optionsEmpty")))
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
      const send = event => {
        event.preventDefault()
        void admit(draft.trim())
      }
      const startNew = () => {
        if (busy) return
        if ((draft.trim() || panelDirtyRef.current?.()) && !window.confirm(t('assistantNewConfirm'))) return
        const generation = epoch.current
        setBusy(true)
        setError(null)
        const fail = message => {
          if (epoch.current !== generation) return
          setError({ message: message || t('assistantFailed'), text: '' })
        }
        void (async () => {
          let prepared = null
          try {
            const prepare = panelSessionRef?.current?.prepareNew
            prepared = typeof prepare === 'function' ? await prepare() : null
            if (epoch.current !== generation) {
              if (prepared === true) await panelSessionRef?.current?.abortNew?.()
              return
            }
            // false: the editor was up and the blank tab failed. Stay here.
            if (prepared === false) {
              fail(t('assistantFailed'))
              return
            }
            const response = await fetch(DESK_URL, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ action: 'new' }),
            })
            const body = await response.json().catch(() => null)
            if (epoch.current !== generation) {
              if (prepared === true) await panelSessionRef?.current?.abortNew?.()
              return
            }
            if (body?.ok === true && typeof body.sessionId === 'string') onSession(body.sessionId)
            else {
              if (prepared === true) await panelSessionRef?.current?.abortNew?.()
              fail(typeof body?.error === 'string' && body.error.length > 0 ? body.error : t('assistantFailed'))
            }
          } catch {
            if (prepared === true) await panelSessionRef?.current?.abortNew?.().catch(() => {})
            fail(t('assistantFailed'))
          } finally {
            if (epoch.current === generation) setBusy(false)
          }
        })()
      }
      const shown = [...view.rows]
      if (view.live !== '') shown.push({ id: 'live', role: 'assistant', text: view.live, status: 'streaming' })
      shown.push(...view.queue)
      for (const item of pending.filter(pendingVisible)) {
        shown.push({ id: 'pending-' + item.id, role: 'user', text: item.text, status: item.accepted ? 'queued' : 'sending' })
      }
      const displayedError = error?.requestId !== undefined && !pendingVisible({ id: error.requestId }) ? null : error
      const waiting = questionLive != null
      const badge = view.reconnecting ? 'assistantReconnecting' : waiting ? 'questionOpen' : thinking ? 'assistantWorking' : view.queue.length > 0 ? 'assistantQueued' : null
      // The `/` menu is a leading-token trigger, the way the native composer's
      // is: it belongs to the command name being typed and closes when the
      // reader types past it into the argument.
      const leading = draft.trimStart()
      const slashQuery = leading.startsWith('/') && !/^\/\S*\s/u.test(leading) ? leading.slice(1) : null
      const slashOpen = slashQuery !== null && !slashDismissed
      const slashSections = slashOpen ? slashMenu(options?.commands, slashQuery, t) : []
      const slashRows = slashSections.flatMap(section => section.rows)
      const active = slashRows.length === 0 ? 0 : Math.min(slashIndex, slashRows.length - 1)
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
      return h('aside', {
        id: DOCK_ID,
        className: 'dsh-comfyui-dock',
        hidden: !open,
        style: { width },
        'aria-label': t('assistant'),
        onKeyDown: event => {
          if (event.key !== 'Escape' || event.defaultPrevented || isComposingKey(event.nativeEvent)) return
          if (!slashOpen && menu === null) return
          event.preventDefault()
          event.stopPropagation()
          if (slashOpen) setSlashDismissed(true)
          setConfirmPreset(null)
          setMenu(null)
          inputRef.current?.focus({ preventScroll: true })
        },
      },
        h('header', { className: 'dsh-comfyui-dock-head' },
          h('div', { className: 'dsh-comfyui-dock-title' },
            h('strong', null, t('assistant')),
            badge === null ? null : h('span', { className: 'dsh-comfyui-dock-badge', role: 'status' }, t(badge)),
          ),
          h('button', {
            type: 'button',
            className: 'dsh-comfyui-button dsh-comfyui-dock-new',
            disabled: busy || sessionId === null,
            onClick: startNew,
          }, t('assistantNew')),
        ),
        open ? h('div', { className: 'dsh-comfyui-dock-log', ref: logRef, onScroll },
          view.truncated && shown.length > 0
            ? h('p', { className: 'dsh-comfyui-dock-truncated' }, t('truncated'))
            : null,
          shown.map(row => h(DockRow, {
            key: row.id, row, t, sessionId,
            asked: questionTick >= 0 && questionRowFor(shown, questionLive)?.id === row.id ? questionLive : null,
          })),
          questionLive && questionRowFor(shown, questionLive) == null
            ? h(QuestionCard, {
              key: questionLive.key ?? questionLive.callId ?? 'live-question',
              questions: questionLive.questions,
              state: questionLive.snapshot?.().state === 'continued' ? 'continued' : 'open',
              callId: questionLive.callId ?? null,
              sessionId, asked: questionLive, t,
            })
            : null,
          thinking && view.live === '' ? h('div', { className: 'dsh-comfyui-dock-row', 'data-role': 'assistant', 'data-thinking': 'true' },
            h('div', { className: 'dsh-comfyui-thinking' },
              h('span', { className: 'dsh-comfyui-thinking-dot' }),
              h('span', { className: 'dsh-comfyui-thinking-dot' }),
              h('span', { className: 'dsh-comfyui-thinking-dot' }),
              h('span', { className: 'dsh-comfyui-thinking-label' }, t('assistantThinking')))) : null,
        ) : null,
        open ? h('button', {
          type: 'button',
          className: 'dsh-comfyui-dock-jump',
          hidden: stick || shown.length === 0,
          onClick: jumpToLatest,
        }, t('assistantJump')) : null,
        open && otherSession && h('div', { className: 'dsh-comfyui-dock-note', role: 'status' },
          t('assistantOtherSession'), ' ', libraryButton(t('assistantSwitch'), () => {
            if (window.confirm(t('assistantSwitchConfirm'))) onSession(otherSession)
          }, busy)),
        open && note !== null
          ? h('div', { className: 'dsh-comfyui-dock-note', 'data-tone': note.tone }, note.text)
          : null,
        open && displayedError !== null ? h('div', { className: 'dsh-comfyui-dock-error' },
          h('span', { className: 'dsh-comfyui-dock-error-text' }, displayedError.message),
          displayedError.text.length > 0 && !busy
            ? h('button', {
              type: 'button',
              className: 'dsh-comfyui-dock-retry',
              onClick: () => { void admit(displayedError.text, { retry: true, requestId: displayedError.requestId }) },
            }, t('retry'))
            : null) : null,
        open ? h('div', {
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
            onClick: () => { setOptions(null); void loadOptions(); setMenu('model') },
          }, typeof options?.model?.model === 'string' ? options.model.model : t('model')),
        ) : null,
        open ? h('form', { className: 'dsh-comfyui-dock-form', onSubmit: send },
          h('textarea', {
            ref: inputRef,
            className: 'dsh-comfyui-dock-input',
            rows: 1,
            value: draft,
            placeholder: t('assistantPlaceholder'),
            'aria-label': t('assistantPlaceholder'),
            onChange: event => {
              setDraft(event.target.value)
              setSlashIndex(0)
              setSlashDismissed(false)
            },
            onKeyDown: event => {
              if (isComposingKey(event.nativeEvent)) return
              if (slashOpen) {
                if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                  event.preventDefault()
                  if (slashRows.length > 0) {
                    const step = event.key === 'ArrowDown' ? 1 : -1
                    setSlashIndex((active + step + slashRows.length) % slashRows.length)
                  }
                  return
                }
                if (event.key === 'Enter' && !event.shiftKey && slashRows.length > 0) {
                  event.preventDefault()
                  pickCommand(slashRows[active])
                  return
                }
              }
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault()
                event.currentTarget.form?.requestSubmit()
              }
            },
          }),
          h('button', {
            className: 'dsh-comfyui-send',
            type: 'submit',
            disabled: busy || draft.trim() === '',
            'aria-label': busy ? t('assistantSending') : t('assistantSend'),
          }, icon('send', 17)),
          slashOpen
            ? h('div', {
              className: 'dsh-comfyui-dock-menu',
              role: 'listbox',
              'aria-label': t('sectionCommands'),
            },
              // Commands come from the session registry, so a plugin that adds
              // /rewind appears here without this file knowing it. An empty
              // query is the native menu's two sections; a typed one is the
              // ranked matches.
              slashSections.length === 0
                ? h('p', { key: 'none', className: 'dsh-comfyui-dock-menu-empty' }, t('optionsEmpty'))
                : slashSections.map((section, sectionIndex) => h('div', { key: 's' + String(sectionIndex) },
                  section.title === null
                    ? null
                    : h('p', { className: 'dsh-comfyui-dock-menu-head' }, section.title),
                  section.rows.map(row => menuCommand(row, slashRows[active] === row)))))
            : menu !== null
              ? h('div', { className: 'dsh-comfyui-dock-menu' },
                menuError.length > 0 ? h('p', { className: 'dsh-comfyui-dock-menu-error' }, menuError) : null,
                ...menuRows())
              : null,
        ) : null,
      )
    }
    /** @param {number} deskWidth @returns {{ min: number, max: number }} */
    function dockWidthBounds(deskWidth) {
      const available = Math.max(0, deskWidth - DOCK_HANDLE_WIDTH)
      const min = Math.min(DOCK_MIN_WIDTH, Math.floor(available * 0.45))
      // Reserve room for the canvas, scaling its minimum down on narrow desks.
      const canvasMin = Math.min(CANVAS_MIN_WIDTH, Math.floor(available / 2))
      return { min, max: Math.min(DOCK_MAX_WIDTH, available - canvasMin) }
    }

    /** Main column: the editor for the desk session, and that session's composer. */
    function Desk() {
      const [{ sessionId, carry }, setSession] = useState({ sessionId: null, carry: null })
      const draftRef = useRef(null)
      const panelDirtyRef = useRef(null)
      const panelSessionRef = useRef(null)
      const followRef = useRef(null)
      const opener = useRef(/** @type {HTMLElement | null} */ (null))
      const [wideOpen, setWideOpen] = useState(true)
      const [compactOpen, setCompactOpen] = useState(false)
      const [failed, setFailed] = useState(null)
      const [deskWidth, setDeskWidth] = useState(null)
      const [preferredWidth, setPreferredWidth] = useState(DOCK_DEFAULT_WIDTH)
      const [resizing, setResizing] = useState(false)
      const deskRef = useRef(/** @type {HTMLDivElement | null} */ (null))
      const drag = useRef(/** @type {{ id: number, x: number, width: number } | null} */ (null))
      const compact = deskWidth !== null && deskWidth < DESK_SPLIT_MIN_WIDTH
      const open = compact ? compactOpen : wideOpen
      const split = open && !compact
      const { min, max } = deskWidth === null
        ? { min: DOCK_MIN_WIDTH, max: DOCK_MAX_WIDTH }
        : dockWidthBounds(deskWidth)
      const width = Math.max(min, Math.min(max, preferredWidth))
      useLayoutEffect(() => {
        const desk = deskRef.current
        if (desk === null) return undefined
        const { paddingLeft, paddingRight } = getComputedStyle(desk)
        setDeskWidth(Math.floor(desk.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight)))
        const observer = new ResizeObserver(([entry]) => {
          const measuredWidth = Math.floor(entry.contentRect.width)
          if (measuredWidth < DESK_SPLIT_MIN_WIDTH && drag.current !== null) {
            drag.current = null
            setResizing(false)
          }
          setDeskWidth(measuredWidth)
        })
        observer.observe(desk)
        return () => observer.disconnect()
      }, [])
      /** @param {number} next */
      function resize(next) {
        setPreferredWidth(Math.max(min, Math.min(max, Math.round(next))))
      }
      /** @param {PointerEvent & { currentTarget: HTMLElement }} event */
      function startResize(event) {
        if (event.button !== 0 || drag.current !== null) return
        event.preventDefault()
        event.currentTarget.focus({ preventScroll: true })
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = { id: event.pointerId, x: event.clientX, width }
        setResizing(true)
      }
      /** @param {PointerEvent} event */
      function moveResize(event) {
        const start = drag.current
        if (start?.id === event.pointerId) resize(start.width + start.x - event.clientX)
      }
      function endResize() {
        drag.current = null
        setResizing(false)
      }
      function toggleAssistant() {
        endResize()
        if (compact && !open) {
          const active = document.activeElement
          opener.current = active instanceof HTMLElement && deskRef.current?.contains(active) ? active : null
        }
        if (compact) setCompactOpen(value => !value)
        else setWideOpen(value => !value)
      }
      /** @param {PointerEvent} event */
      function finishPointerResize(event) {
        if (drag.current?.id === event.pointerId) endResize()
      }
      /** @param {KeyboardEvent} event */
      function resizeWithKey(event) {
        switch (event.key) {
          case 'ArrowLeft': resize(width + DOCK_KEY_STEP); break
          case 'ArrowRight': resize(width - DOCK_KEY_STEP); break
          case 'Home': resize(min); break
          case 'End': resize(max); break
          default: return
        }
        event.preventDefault()
      }
      const onSession = useCallback((id, draft = null) => {
        setSession(current => current.sessionId === sessionId && id !== sessionId ? { sessionId: id, carry: draft } : current)
      }, [sessionId])
      useEffect(() => {
        const controller = new AbortController()
        const read = () => fetch(DESK_URL, { signal: controller.signal })
          .then(response => response.json())
          .then(body => {
            if (controller.signal.aborted) return
            if (body?.ok === true && typeof body.sessionId === 'string') followRef.current?.(body.sessionId)
            else setFailed(typeof body?.error === 'string' ? body.error : deskT('assistantFailed'))
          })
          .catch(() => { if (!controller.signal.aborted) setFailed(deskT('assistantFailed')) })
        if (sessionId === null) void read()
        window.addEventListener('focus', read)
        return () => {
          controller.abort()
          window.removeEventListener('focus', read)
        }
      }, [onSession, sessionId])
      return h('div', {
        className: 'dsh-comfyui-desk',
        ref: deskRef,
        onKeyDown: event => {
          if (!compact || !open || event.key !== 'Escape' || event.defaultPrevented || isComposingKey(event.nativeEvent)) return
          event.preventDefault()
          event.stopPropagation()
          setCompactOpen(false)
          // Restore focus after React removes inert from the underlying page.
          requestAnimationFrame(() => {
            const target = opener.current?.isConnected ? opener.current : deskRef.current?.querySelector('.dsh-comfyui-assistant-toggle')
            target?.focus({ preventScroll: true })
          })
        },
        'data-compact': compact ? '' : undefined,
        'data-split': split ? '' : undefined,
        'data-resizing': resizing ? '' : undefined,
      },
        h('style', null, CSS),
        sessionId === null
          ? h('div', { className: 'dsh-comfyui-panel' },
            h('div', { className: 'dsh-comfyui-notice' }, failed ?? deskT('loading')),
          )
          : h(ComfyPanel, { sessionId, t: deskT, compact, assistantOpen: open, onToggleAssistant: toggleAssistant, panelDirtyRef, panelSessionRef, onSession,
            onDraft: text => {
              if (!open) toggleAssistant()
              draftRef.current?.(text)
            },
          }),
        split ? h('div', {
          className: 'dsh-comfyui-dock-resize',
          role: 'separator',
          tabIndex: 0,
          'aria-label': deskT('assistantResize'),
          title: deskT('assistantResize'),
          'aria-orientation': 'vertical',
          'aria-controls': DOCK_ID,
          'aria-valuemin': min,
          'aria-valuemax': max,
          'aria-valuenow': width,
          onPointerDown: startResize,
          onPointerMove: moveResize,
          onPointerUp: finishPointerResize,
          onPointerCancel: finishPointerResize,
          onLostPointerCapture: finishPointerResize,
          onKeyDown: resizeWithKey,
        }) : null,
        h(AssistantDock, {
          draftRef, panelDirtyRef, panelSessionRef, followRef,
          t: deskT,
          sessionId,
          open,
          floating: compact && open,
          width: split ? width : undefined,
          carry,
          onSession,
        }),
      )
    }

    return {
      inject: {
        slots: { required: true },
        locale: { required: true },
        uiSession: { required: false },
        userQuestionPanels: { required: false },
      },
      // Editor operations, dictionaries, and the bar/stage rules, exposed for
      // test/client-ops.mjs. The Host loader reads only `inject` and `apply`.
      __ops: { unacceptedReceipts, flushCommandReceipts, dependencyDraft, openLibraryCopy, openCheckedWorkflow, applyOperation, applyEdits, executeOperations, finalizeEditorState, synchronizeResult, restoreEditSnapshot, liveGraphSignature, activeTabIdFromApp, assertEditTarget, WorkflowChangedError, EditBatchError, captureGraph, applyWorkflowGraph, loadWorkflow, switchTab, closeTab, readTabs, tabLabel, coerceWidgetValue, frontendClientId, panelApp, workflowNameFromEditor, bindWorkflowLabel, mapApiEvent, offerRelayEvent, relayEditorEvents, readPreview, progressSummary, applyRunEvent, runLabel, cancelLabel, TopBar, RunSummary, barPlan, overlayPlan, serviceForm, servicePollMs, shouldReloadEditor, StageOverlay, projectGraph, fitCanvas, frameLoadedGraph, viewShowsAll, describeOperation, en, zh, createSync, parseMarkdown, parseInline, renderInline, renderMarkdown, commandOutcome, DockRow, commandSections, slashMenu, watchDesk, dockWidthBounds, hasUnsavedWorkflow, isComposingKey, blankWorkflowGraph, openBlankTab, adoptSessionCanvas, sessionCanvasAction, liveNodeCount, QuestionCard, questionFeed, questionEntry, questionDraftBatch, dockRowsFromRecords, questionRowFor },
      apply(ctx) {
        const t = ctx.locale.bind(NS)
        // A cordis context throws on an uninjected service property, and that
        // throw took the whole client plugin down with it. Both access paths
        // are tried, and a deployment without either leaves the menu empty
        // instead of removing the panel from the sidebar.
        deskCtx = ctx
        deskT = t
        ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'dsh-comfyui: dictionaries')
        ctx.effect(() => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_KEY,
          order: 7,
          label: () => t('title'),
        }, PanelIcon)), 'dsh-comfyui: sidebar entry')
        ctx.effect(() => ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_KEY,
        }, Desk)), 'dsh-comfyui: main panel')
      },
    }
  },
})
