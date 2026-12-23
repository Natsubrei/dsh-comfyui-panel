/**
 * Browser half of the dsh-comfyui P0 bundle.
 *
 * Source lives under client/; scripts/build-client.mjs bundles this entry into
 * the self-contained client.js that DSH serves. React stays a loader inject.
 */

import {
  panelApp, frontendClientId,
  getCapabilities, isEditorReady,
  UNSAVED_WORKFLOW, workflowNameFromEditor, openTabEntries, tabLabel, readTabs, findTab, bindWorkflowLabel, workflowFileExists,
  findNode, coerceWidgetValue, projectValue, projectGraph, applyOperation, describeOperation,
  visibleRect, nodeBounds, viewShowsAll, fitCanvas, fitCanvasByBounds, frameGraphNow, frameLoadedGraph, flashNodes,
  captureEditorState, captureGraph,
  applyWorkflowGraph, fileWorkflow, isDraftTab, hasUnsavedWorkflow, blankWorkflowGraph, liveNodeCount,
  sessionCanvasAction, readSessionMirror, showOpenTab, closeIdleTab, openBlankTab, adoptSessionCanvas,
  namedOpenTab, loadTarget, closeReplacedDraft, loadWorkflow, activateTab, switchTab, closeTab, closeModifiedTab, performClose,
  EditBatchError, WorkflowChangedError, AtomicSnapshotUnavailableError, liveGraphSignature, activeTabIdFromApp, assertEditTarget,
  executeOperations, finalizeEditorState, synchronizeResult, restoreEditSnapshot, applyEdits,
  isBlob, readPreview, progressSummary, outputFiles, emptyRun, applyRunEvent, runLabel, cancelLabel,
  offerRelayEvent, mapApiEvent, relayEditorEvents,
  createEditorAdapter, refreshWorkflowFiles,
} from './editor/index.js'
import { refreshNodeDefs, isUntouchedBlank } from './editor/tabs.js'
import {
  createSync,
  unacceptedReceipts,
  flushCommandReceipts,
} from './bridge/index.js'
import { describeTool, prettyDetail, toolDetail } from './assistant/tools.js'

import { layoutStyles } from './styles/layout.js'
import { resourcesStyles } from './styles/resources.js'
import { conversationStyles } from './styles/conversation.js'
import { workbenchStyles } from './styles/workbench.js'
import { mediaStyles } from './styles/media.js'
import { workflowStyles } from './styles/workflows.js'
import { assistantStyles } from './styles/assistant.js'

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
    // Below this width the default two-pane plan leaves ComfyUI's own toolbar
    // clipped. Fold the Assistant over the page until the canvas has room.
    const DESK_SPLIT_MIN_WIDTH = 900
    const DOCK_KEY_STEP = 16

    const en = {
      askLibrary: 'Ask Assistant', draftCheck: 'Help me check these workflow dependencies against my installed models. Suggest alternatives before making changes.',
      draftModel: 'Use this installed model in the current workflow', sourceOnly: 'Open the source for other formats', tooLarge: 'Over 12 MB',
      canvas: 'Canvas', discoverNav: 'Discover', myFlows: 'My workflows', findFlows: 'Discover workflows', checkTitle: 'Workflow preview',
      flowNameAsc: 'Name A–Z', flowNameDesc: 'Name Z–A', flowPath: 'Folder', flowFolders: 'All folders',
      flowLoaded: 'Loaded', flowAll: 'All formats', flowReady: 'Previewable', flowFilter: 'Filter loaded workflows',
      flowResults: 'Results for “{{query}}”', flowReset: 'Reset filters', flowRefresh: 'Refresh workflows',
      flowNoResults: 'No workflows found. Try fewer keywords or a different model name.',
      flowNoneLoaded: 'No loaded workflows match this filter.', flowAccess: 'Civitai requires access. Sign in on Civitai to download the file, then import it here.',
      flowOffline: 'Could not reach Civitai. Retry or import a local file.', flowSlow: 'Civitai is limiting requests. Please try again later.',
      flowSaveHint: 'Choose a new name. Existing files are never overwritten.', flowDraft: 'Open as draft',
      flowCopyHint: 'Open a copy to edit in a separate tab without changing the saved file.', flowNodeTypes: 'Node types',
      inputTitle: 'Input images', outputTitle: 'Run outputs', modelTitle: 'Installed models', serverTitle: 'Server settings',
      directories: 'Startup settings', serverControls: 'Connection',
      graphDetails: 'Workflow details', diagnostics: 'Diagnostics', storagePaths: 'Asset folders',
      serverLogPath: 'Log file', processor: 'Processing', serverRequired: 'Enter a ComfyUI directory to save.',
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
      canvasHint: 'Checks nodes, supported model loaders and input images. Other requirements can still affect a run.',
      local: 'Workflows', discover: 'Civitai', inputs: 'Inputs', outputs: 'Outputs', models: 'Models',
      discoverIntro: 'Explore public workflows from Civitai. Read the author’s notes and check dependencies before opening a workflow.',
      authorNotes: 'Author’s description',
      findLocal: 'Filter workflows', findOnline: 'Search Civitai workflows', search: 'Search', filterFiles: 'Filter filenames',
      selectFile: 'Import JSON / ZIP', uploadInput: 'Upload image', checkCanvas: 'Check current canvas',
      fileLimit: 'Choose a workflow up to 12 MB or an input image up to 20 MB.',
      workflowChanged: 'The file changed after preview. Review the updated workflow before opening it.',
      imageFormat: 'Choose a PNG, JPEG or WebP image.',
      mediaPreview: 'Preview', mediaClose: 'Close preview', mediaFailed: 'Preview unavailable', mediaVideo: 'Video', mediaFile: 'File',
      mediaUploading: 'Uploading image…', mediaDetails: 'Run details', mediaSource: 'Run', mediaInstalled: 'Installed',
      mediaActual: 'Actual size', mediaFit: 'Fit to window',
      emptyModels: 'No models installed in this category.', emptyModelsPath: 'Expected under models/{{folder}} on the connected ComfyUI.',
      emptyLocal: 'No files in workflows/ yet. Save the current canvas or import a workflow.',
      saveCanvas: 'Save current canvas', clearFilter: 'Clear filter', uploaded: 'Uploaded', uploadKept: 'Existing image kept', uploadCopy: 'Saved as a copy', showInput: 'Show upload',
      localFolder: 'Files in the connected ComfyUI workflows/ folder',
      emptyInputs: 'Upload a PNG, JPEG or WebP, or copy an image from Outputs.',
      noMatches: 'No matches. Try a different search or category.', moreResults: 'Load more', sourcePage: 'Source',
      byDownloads: 'Most downloaded', byRating: 'Highest rated', byDate: 'Newest', sortBy: 'Sort by',
      downloads: 'downloads', checkFlow: 'Preview', backList: 'Back to results',
      checkClear: 'No missing dependencies detected', checkMissing: 'Missing dependencies', checkUnknown: 'Some dependencies could not be verified',
      missingImages: 'Missing input images',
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
      copyInput: 'Copy to inputs', copiedInput: 'Available in Inputs', addImage: 'Add to canvas', copyName: 'Copy name', copiedName: 'Copied', modelRefresh: 'Refresh models', pickFolder: 'Model category',
      inputHint: 'Add a LoadImage node to the canvas with the selected image.', modelHint: 'Installed on the connected ComfyUI server.',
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
      viewOnly: 'View only — another window is editing',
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
      runOverrides: 'Temporary overrides: {{fields}}. The canvas and PNG workflow metadata were not changed.',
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
      dockStop: 'Stop assistant response', dockStopFailed: 'Could not stop the response. Try again.',
      dockDismiss: 'Dismiss', dockPreview: 'Preview image', dockImageError: 'Image unavailable',
      dockRemove: 'Remove attachment', dockAttachmentError: 'Paste a non-empty UTF-8 text, Markdown or JSON file. Upload images in Inputs.',
      dockLimit: 'Message and attachments must fit within 4,000 characters.', dockCommandFile: 'Remove attachments before running a command.',
      dockTool: 'Tool', dockOverrides: 'Temporary changes', dockError: 'Error', dockDetails: 'Details',
      dockEmpty: 'Ask about your workflow or describe a change.', dockSendHint: 'Enter to send · Shift+Enter for a new line',
      readingGraph: 'Reading workflow', readGraph: 'Read workflow', editingGraph: 'Editing workflow', editedGraph: 'Updated workflow',
      editedNodes: 'Edited nodes · {{n}}', appliedChanges: 'Applied changes · {{n}}', editFailed: 'Edit failed',
      editPartial: 'Some edits failed', editRestored: 'Edit failed · workflow restored', editRestoreFailed: 'Edit and restore failed',
      editSyncFailed: 'Could not sync edits', unknownOutcome: 'Outcome unknown · check before retrying',
      generatingImage: 'Generating image', runReturned: 'Generation request processed', imageQueued: 'Generation queued',
      imageComplete: 'Image generation complete', runStopped: 'Generation cancelled', runWaitExpired: 'Wait timed out · check progress',
      checkingRun: 'Checking progress', checkedRun: 'Checked progress', readingOutputs: 'Reading outputs', readOutputs: 'Read outputs',
      takingShot: 'Capturing canvas', tookShot: 'Captured canvas', readingNodes: 'Reading node details', readNodes: 'Read node details',
      cancellingRun: 'Requesting cancellation', cancelReturned: 'Cancellation request processed',
      savingGraph: 'Saving workflow', savedGraph: 'Saved workflow', openingGraph: 'Opening workflow', openedGraph: 'Opened workflow',
      listingGraphs: 'Listing workflows', listedGraphs: 'Listed workflows', checkingGraph: 'Checking workflow', checkedGraph: 'Checked workflow',
      switchingGraph: 'Switching workflow', switchedGraph: 'Switched workflow', closingGraph: 'Closing workflow', closedGraph: 'Closed workflow',
      exportingGraph: 'Exporting workflow', exportedGraph: 'Exported workflow', importingGraph: 'Importing workflow', importedGraph: 'Imported workflow',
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
      effort: 'Effort', effortDefault: 'Default',
      effortOff: 'Off', effortLow: 'Low', effortMedium: 'Medium', effortHigh: 'High', effortMax: 'Max',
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
      close: 'Close',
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
      approvalTitle: 'Approval required',
      approvalOpen: 'Waiting for approval',
      approvalEscalation: 'Allow {{tool}} to run?',
      approvalAllow: 'Allow once',
      approvalReject: 'Reject',
      approvalSent: 'Decision sent',
      approvalUnavailable: 'Could not send the decision. Try again.',
      approvalHint: 'Review the tool and arguments before allowing.',
      approvalNoArgs: 'Arguments are unavailable here. Check the original request before allowing.',
      runInterruptedAssistantRunning: 'Run interrupted — assistant is still running',
      stopAssistantToo: 'Stop assistant',
      civitaiLoginTitle: 'Sign in to Civitai to download this workflow',
      openSourcePage: 'Open source page',
      importLocalFile: 'Import local file',
      civitaiKeySummary: 'How to enable direct preflight with CIVITAI_API_KEY',
      civitaiKeyHelp: 'Set CIVITAI_API_KEY in your DSH environment before starting DSH to download login-gated Civitai workflows directly.',
      flowPeriod: 'Ranking period', flowDay: 'Today', flowWeek: 'This week', flowMonth: 'This month', flowYear: 'This year', flowAllTime: 'All time',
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
      flowNameAsc: '名称升序', flowNameDesc: '名称降序', flowPath: '按文件夹', flowFolders: '全部文件夹',
      flowLoaded: '已加载', flowAll: '全部格式', flowReady: '可预览', flowFilter: '筛选已加载的工作流',
      flowResults: '“{{query}}”的搜索结果', flowReset: '重置筛选', flowRefresh: '刷新工作流',
      flowNoResults: '没有找到工作流。试试更短的关键词或其他模型名称。',
      flowNoneLoaded: '已加载的工作流中没有符合筛选条件的结果。', flowAccess: 'Civitai 需要授权。可登录 Civitai 下载文件，再从本地导入。',
      flowOffline: '暂时无法连接 Civitai。请重试或从本地导入文件。', flowSlow: 'Civitai 请求过于频繁，请稍后重试。',
      flowSaveHint: '请使用新名称，已有文件不会被覆盖。', flowDraft: '作为草稿打开',
      flowCopyHint: '打开副本可在新标签中编辑，原文件保持不变。', flowNodeTypes: '节点类型',
      inputTitle: '输入图片', outputTitle: '运行输出', modelTitle: '已安装模型', serverTitle: '服务设置',
      directories: '启动配置', serverControls: '当前连接',
      graphDetails: '工作流详情', diagnostics: '诊断信息', storagePaths: '素材目录',
      serverLogPath: '日志文件', processor: '计算方式', serverRequired: '填写 ComfyUI 目录后即可保存。',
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
      canvasHint: '检查节点、支持的模型加载器和输入图片。实际运行仍可能受其他依赖、显存等因素影响。',
      local: '工作流', discover: 'Civitai', inputs: '输入', outputs: '输出', models: '模型',
      discoverIntro: '浏览 Civitai 上的公开工作流。先看作者介绍，再预检所需的节点和模型。',
      authorNotes: '作者介绍',
      findLocal: '筛选本地工作流', findOnline: '搜索 Civitai 工作流', search: '搜索', filterFiles: '按文件名筛选',
      selectFile: '导入 JSON / ZIP', uploadInput: '上传图片', checkCanvas: '检查当前画布',
      fileLimit: '工作流最大 12 MB，输入图片最大 20 MB。',
      workflowChanged: '文件在预检后有变更，已更新预检结果。请确认后再次打开。',
      imageFormat: '请选择 PNG、JPEG 或 WebP 图片。',
      mediaPreview: '预览', mediaClose: '关闭预览', mediaFailed: '无法预览', mediaVideo: '视频', mediaFile: '文件',
      mediaUploading: '正在上传图片…', mediaDetails: '运行详情', mediaSource: '来源任务', mediaInstalled: '已安装',
      mediaActual: '原始尺寸', mediaFit: '适应窗口',
      emptyModels: '此分类下还没有安装模型。', emptyModelsPath: '可在已连接的 ComfyUI 的 models/{{folder}} 下查看。',
      emptyLocal: 'workflows/ 目录里还没有文件。可以保存当前画布，或导入工作流。',
      saveCanvas: '保存当前画布', clearFilter: '清除筛选', uploaded: '已上传', uploadKept: '未重复保存，沿用已有图片', uploadCopy: '已另存为副本', showInput: '查看新图',
      localFolder: '当前 ComfyUI 连接下的 workflows/ 目录',
      emptyInputs: '上传 PNG、JPEG 或 WebP，也可以从「输出」复制图片到这里。',
      noMatches: '没有匹配结果，试试其他关键词或分类。', moreResults: '加载更多', sourcePage: '原页',
      byDownloads: '下载最多', byRating: '评分最高', byDate: '最新发布', sortBy: '排序方式',
      downloads: '次下载', checkFlow: '预检', backList: '返回列表',
      checkClear: '未发现缺失的依赖', checkMissing: '缺少依赖', checkUnknown: '部分依赖无法确认',
      missingImages: '缺少输入图片',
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
      copyInput: '复制到输入', copiedInput: '已加入输入', addImage: '添加到画布', copyName: '复制名称', copiedName: '已复制', modelRefresh: '刷新模型', pickFolder: '模型分类',
      inputHint: '选择图片，为当前画布添加一个 LoadImage 节点。', modelHint: '这里显示已连接的 ComfyUI 上安装的模型。',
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
      viewOnly: '只读 — 另一个窗口正在编辑',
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
      runOverrides: '本次使用了临时覆盖参数：{{fields}}。画布和 PNG 中的工作流元数据未改动。',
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
      dockStop: '停止助手回复', dockStopFailed: '未能停止回复，请重试。',
      dockDismiss: '关闭提示', dockPreview: '预览图片', dockImageError: '图片暂时无法加载',
      dockRemove: '移除附件', dockAttachmentError: '请粘贴非空 UTF-8 文本、Markdown 或 JSON 文件。图片请到输入页上传。',
      dockLimit: '消息与附件合计不能超过 4000 个字符。', dockCommandFile: '执行命令前请移除附件。',
      dockTool: '工具', dockOverrides: '本次运行的临时调整', dockError: '错误', dockDetails: '详情',
      dockEmpty: '可以询问当前工作流，或描述想做的改动。', dockSendHint: 'Enter 发送 · Shift+Enter 换行',
      readingGraph: '正在读取工作流', readGraph: '已读取工作流', editingGraph: '正在编辑工作流', editedGraph: '已更新工作流',
      editedNodes: '已修改 {{n}} 个节点', appliedChanges: '已应用 {{n}} 项操作', editFailed: '编辑失败',
      editPartial: '部分编辑失败', editRestored: '编辑失败，已恢复原工作流', editRestoreFailed: '编辑失败，未能恢复原工作流',
      editSyncFailed: '编辑结果同步失败', unknownOutcome: '结果未知，请先核实再重试',
      generatingImage: '正在生成图像', runReturned: '已处理生成请求', imageQueued: '生成任务已排队',
      imageComplete: '图像生成完成', runStopped: '已取消生成', runWaitExpired: '等待超时，请检查生成进度',
      checkingRun: '正在查询进度', checkedRun: '已查询进度', readingOutputs: '正在读取输出', readOutputs: '已读取输出',
      takingShot: '正在截取画布', tookShot: '已截取画布', readingNodes: '正在读取节点信息', readNodes: '已读取节点信息',
      cancellingRun: '正在请求取消生成', cancelReturned: '已处理取消请求',
      savingGraph: '正在保存工作流', savedGraph: '已保存工作流', openingGraph: '正在打开工作流', openedGraph: '已打开工作流',
      listingGraphs: '正在读取工作流列表', listedGraphs: '已读取工作流列表', checkingGraph: '正在检查工作流', checkedGraph: '已检查工作流',
      switchingGraph: '正在切换工作流', switchedGraph: '已切换工作流', closingGraph: '正在关闭工作流', closedGraph: '已关闭工作流',
      exportingGraph: '正在导出工作流', exportedGraph: '已导出工作流', importingGraph: '正在导入工作流', importedGraph: '已导入工作流',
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
      effort: '思考强度', effortDefault: '默认',
      effortOff: '关闭', effortLow: '低', effortMedium: '中', effortHigh: '高', effortMax: '极高',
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
      close: '关闭',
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
      approvalTitle: '需要审批',
      approvalOpen: '等待审批',
      approvalEscalation: '允许运行 {{tool}} 吗？',
      approvalAllow: '允许本次',
      approvalReject: '拒绝',
      approvalSent: '已提交决定',
      approvalUnavailable: '决定没有送出，请再试一次。',
      approvalHint: '允许前请核对工具名称和参数。',
      approvalNoArgs: '此处没有工具参数，请先核对原始请求再决定是否允许。',
      runInterruptedAssistantRunning: '已中断生图，助手仍在运行',
      stopAssistantToo: '同时停止助手',
      civitaiLoginTitle: '这个工作流要先登录 Civitai 才能下载',
      openSourcePage: '打开原页',
      importLocalFile: '导入本地文件',
      civitaiKeySummary: '如何配置 CIVITAI_API_KEY 直接预检',
      civitaiKeyHelp: '在启动 DSH 前设置 CIVITAI_API_KEY 环境变量，即可直接下载需要登录的 Civitai 工作流进行预检。',
      flowPeriod: '榜单时间范围', flowDay: '今日', flowWeek: '本周', flowMonth: '本月', flowYear: '本年', flowAllTime: '全部时间',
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

    const CSS = [layoutStyles(DOCK_DEFAULT_WIDTH), resourcesStyles, conversationStyles,
      workbenchStyles, workflowStyles, mediaStyles, assistantStyles].join('\n')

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
      chat: 'M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-9l-5 3v-3a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM8 9h8M8 13h5',
      copy: 'M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1ZM15 9V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h3',
      refresh: 'M20 11a8 8 0 0 0-14.9-3M4 5v4h4M4 13a8 8 0 0 0 14.9 3M20 19v-4h-4',
      check: 'm5 12 4.5 4.5L19 7',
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
    function TopBar({ stats, syncLabel, syncAt, syncAlert, settingsDirty, runText, previewUrl, previewTitle, filesTitle, run, plan, page, canvasButton, assistantOpen, approvalPending, onPage, onCancel, onToggleAssistant, t }) {
      const assistantLabel = approvalPending ? `${t('assistant')} · ${t('approvalOpen')}` : t('assistant')
      const counts = graphCounts(t, stats)
      const name = typeof stats.name === 'string' ? stats.name : ''
      // Revision stays in the tooltip alongside the synced graph name.
      const statTitle = `${counts} · rev ${stats.revision}`
      const canCancel = run !== null && run !== undefined
        && run.status === 'running'
        && typeof run.promptId === 'string' && run.promptId.length > 0
      return h('header', { className: 'dsh-comfyui-bar' },
        h('details', {
          className: 'dsh-comfyui-bar-title',
          onBlur: event => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false },
          onKeyDown: event => {
            if (event.key !== 'Escape' || !event.currentTarget.open) return
            event.preventDefault()
            event.stopPropagation()
            event.currentTarget.open = false
            event.currentTarget.querySelector('summary').focus()
          },
        },
          h('summary', { title: [name, t('graphDetails'), statTitle, syncLabel].filter(Boolean).join(' · ') },
            h('span', { className: 'dsh-comfyui-bar-mark' }, h(PanelIcon, { size: 18 })),
            h('span', { className: 'dsh-comfyui-current' }, name || t('title')),
            icon('down', 13),
            syncAlert && h('span', { className: 'dsh-comfyui-sync-alert', role: 'status' }, syncAlert),
          ),
          h('div', { className: 'dsh-comfyui-graph-info' },
            h('strong', null, name || t('graphDetails')),
            syncAt > 0 && h('p', { style: { margin: 0 } }, counts, ` · rev ${stats.revision}`),
            h('span', null, syncLabel || plan.label),
          ),
        ),
        h('nav', { className: 'dsh-comfyui-nav', 'aria-label': t('title'), onKeyDown: event => {
          const buttons = Array.from(event.currentTarget.querySelectorAll('button'))
          const i = buttons.indexOf(event.target)
          const target = { ArrowLeft: (i + buttons.length - 1) % buttons.length, ArrowRight: (i + 1) % buttons.length,
            Home: 0, End: buttons.length - 1 }[event.key]
          if (target === undefined || event.altKey || event.ctrlKey || event.metaKey) return
          event.preventDefault()
          buttons[target].focus()
        } },
          ...Object.entries(pages).map(([id, key]) => h('button', {
            key: id, type: 'button', 'data-tool': id, ref: id === 'canvas' ? canvasButton : undefined,
            'aria-current': page === id ? 'page' : undefined, title: id === 'civitai' ? t('findOnline') : id === 'canvas' ? `${t(key)} · Esc` : t(key),
            onClick: () => onPage(id),
          }, icon(/** @type {keyof typeof pages} */ (id), 16), h('span', null, t(key)),
          id === 'server' && settingsDirty && h('span', { className: 'dsh-comfyui-dirty', title: t('serverDirty'), 'aria-label': t('serverDirty') }))),
        ),
        h('div', { className: 'dsh-comfyui-bar-controls' },
          h('div', { className: 'dsh-comfyui-status', title: plan.chipTitle },
            h('button', { type: 'button', className: 'dsh-comfyui-state-chip', 'data-tone': plan.tone,
              title: `${plan.chipTitle} · ${t('settings')}`, onClick: () => onPage('server') },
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
          'data-approval': approvalPending && !assistantOpen ? 'pending' : undefined,
          'aria-label': assistantLabel,
          title: assistantLabel,
          onClick: onToggleAssistant,
        }, icon(assistantOpen ? 'assistant' : 'chat', 18)),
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
      const [error, setErrorState] = useState('')
      const [errorCode, setErrorCode] = useState('')
      const setError = value => {
        setErrorState(value)
        setErrorCode('')
      }
      useLayoutEffect(() => () => pending.current?.abort(), [])
      const run = async (operation, label = 'waitingLibrary') => {
        pending.current?.abort()
        const controller = new AbortController()
        pending.current = controller
        setBusy(label)
        setErrorState('')
        setErrorCode('')
        try { await operation(controller.signal) } catch (failure) {
          if (controller.signal.aborted) return
          const code = typeof failure?.code === 'string' ? failure.code : ''
          setErrorCode(code)
          const message = failure instanceof Error ? failure.message : String(failure)
          const key = code === 'civitai_access' || /CIVITAI_API_KEY/.test(message) ? 'loginDownload'
            : /Workflow already exists/.test(message) ? 'duplicateWorkflow'
              : /^(Invalid workflow filename|name (must|is required))/.test(message) ? 'invalidName'
                : /12 MB|20 MB/.test(message) ? 'fileLimit'
                  : /workflow JSON|end of central directory/i.test(message) ? 'invalidGraph'
                    : /fetch failed|Failed to fetch|timed out|^(?:ComfyUI )?HTTP 50[234]$/i.test(message) ? 'offlineLibrary' : null
          setErrorState(key ? t(key) : message)
        } finally {
          if (!controller.signal.aborted) setBusy('')
        }
      }
      const feedback = error ? h('div', { className: 'dsh-comfyui-sheet-message', role: 'alert' }, error)
        : busy ? h('div', { className: 'dsh-comfyui-sheet-hint', role: 'status' }, t(busy)) : null
      return { run, busy: !!busy, feedback, error, errorCode, setError }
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
      if (!response.ok || !data) {
        const err = new Error(data?.error ?? `HTTP ${response.status}`)
        if (typeof data?.code === 'string' && data.code !== '') /** @type {any} */ (err).code = data.code
        throw err
      }
      return data
    }

    function SearchField({ value, onChange, placeholder, t }) {
      const field = useRef(null)
      const clear = () => { onChange(''); field.current?.focus() }
      return h('div', { className: 'dsh-comfyui-filter' }, icon('search', 16),
        h('input', { type: 'search', ref: field, value, placeholder, 'aria-label': placeholder,
          onChange: event => onChange(event.target.value),
          onKeyDown: event => {
            if (event.key !== 'Escape' || !value || isComposingKey(event.nativeEvent)) return
            event.preventDefault(); event.stopPropagation(); clear()
          } }),
        value && h('button', { type: 'button', title: t('clearFilter'), 'aria-label': t('clearFilter'), onClick: clear }, icon('clear', 15)))
    }

    /**
     * @param {string} label
     * @param {() => void | Promise<void>} onClick
     * @param {boolean} [disabled]
     * @param {boolean} [primary]
     * @param {boolean} [loading] In-flight spinner. Defaults to `disabled`; pass false when disabled is not a request.
     */
    function libraryButton(label, onClick, disabled = false, primary = false, loading = undefined) {
      const busy = loading === undefined ? !!disabled : !!loading
      return h('button', {
        type: 'button', className: 'dsh-comfyui-button', disabled, 'data-primary': primary ? 'true' : undefined,
        'aria-busy': busy ? 'true' : undefined, onClick,
      }, label)
    }

    /**
     * One compact row for a page that could not load, so recovery actions stay
     * beside the message instead of stretching across the page.
     * @param {string} message - the failure text.
     * @param {any[]} actions - buttons, in display order.
     * @returns {any} the banner.
     */
    function libraryStateBanner(message, actions = []) {
      return h('div', { className: 'dsh-comfyui-state-banner', role: 'alert' },
        h('span', { className: 'dsh-comfyui-state-text' }, message),
        actions.length > 0 ? h('div', { className: 'dsh-comfyui-state-actions' }, ...actions) : null,
      )
    }

    /**
     * @param {{ disabled?: boolean, title?: string, onClick: () => void } | null | undefined} start - a stopped server's start control, when it can run.
     * @param {(key: string) => string} t - locale.
     * @returns {any} the button, or null.
     */
    function libraryStartButton(start, t) {
      if (start === null || start === undefined) return null
      return h('button', {
        type: 'button', className: 'dsh-comfyui-button', 'data-action': 'start',
        disabled: start.disabled === true, title: start.title, onClick: start.onClick,
      }, icon('start', 15), t('serverStart'))
    }

    function FilePicker({ label, images, onFile, busy, primary = true, inputRef = null }) {
      const localRef = useRef(null)
      const ref = inputRef ?? localRef
      return h(React.Fragment, null,
        h('input', { type: 'file', hidden: true, ref, accept: images ? '.png,.jpg,.jpeg,.webp' : '.json,.zip',
          onChange: event => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) onFile(file)
          },
        }), h('button', { type: 'button', className: 'dsh-comfyui-button', 'data-primary': primary ? 'true' : undefined,
          onClick: () => ref.current?.click(), disabled: busy, 'aria-busy': busy ? 'true' : undefined }, icon('upload'), label),
      )
    }

    /** Only explicit clicks place a quoted, bounded summary in the editable draft. */
    function dependencyDraft(t, entry, dependencies) {
      const details = {
        workflow: entry.name, versionId: entry.versionId,
        missingNodes: [...new Set(dependencies.missingNodes.map(node => node.type))].slice(0, 20),
        missingModels: [...new Set(dependencies.missingModels.map(item => item.value))].slice(0, 20),
        missingInputs: [...new Set((dependencies.missingInputs ?? []).map(item => item.value))].slice(0, 20),
        unverified: dependencies.unverified.length,
      }
      return `${t('draftCheck')}\n${JSON.stringify(details).slice(0, 3000)}`
    }

    /** Show the checked graph, including the selected member in multi-workflow archives. */
    function WorkflowPreview({ t, sessionId, selection, onBack, onOpen, onSaved, onDraft }) {
      const { run, busy, feedback, error, setError } = useLibraryTask(t)
      const invalid = error === t('duplicateWorkflow') || error === t('invalidName')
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
        onSaved(result.name)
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
        await onOpen(report.workflow, file, { label, copy, signal })
      }, 'openingLibrary')
      const deps = report?.dependencies
      const types = deps && [...new Set(deps.missingNodes.map(item => item.type))]
      const nodeTypes = [...new Set((report?.workflow?.nodes ?? []).map(node => node?.type).filter(type => typeof type === 'string'))]
      const source = selection.source
      const hasFile = !!saved || !entry.workflow
      const canSave = !busy && !invalid && !!name.trim() && name.trim() !== saved
      return h(React.Fragment, null,
        h('div', { className: 'dsh-comfyui-library-row' },
          h('button', { type: 'button', autoFocus: true, 'data-back': true, className: 'dsh-comfyui-button', onClick: onBack, disabled: busy && !!report }, icon('back'), t('backList')),
          selection.files.length > 1 ? h('select', { 'aria-label': t('chooseEntry'), value: index,
            onChange: e => { setReport(null); setIndex(Number(e.target.value)) }, disabled: busy },
          selection.files.map((item, i) => h('option', { key: i, value: i }, item.name))) : null,
        ),
        pageHeading(entry.name, t('checkTitle'), source && h('a', { className: 'dsh-comfyui-flow-source', href: source.url, target: '_blank', rel: 'noopener noreferrer' }, t('sourcePage'), icon('external', 14))),
        source?.description && h('details', { className: 'dsh-comfyui-author-notes' },
          h('summary', null, t('authorNotes')), h('p', { dir: 'auto' }, source.description)),
        feedback,
        !report ? (busy ? null : libraryButton(t('retry'), check)) : h(React.Fragment, null,
          h('div', { className: 'dsh-comfyui-library-list dsh-comfyui-flow-review' },
            source && h('div', { className: 'dsh-comfyui-sheet-hint' }, [source.name, source.author, source.base, source.format].filter(Boolean).join(' · ')),
            h('div', { className: 'dsh-comfyui-library-result', 'data-status': deps.status },
              h('strong', null, t(deps.status === 'clear' ? 'checkClear' : deps.status === 'missing' ? 'checkMissing' : 'checkUnknown')),
              h('p', null, graphCounts(t, report)),
              deps.status === 'clear' ? null : libraryButton(t('askLibrary'), () => onDraft(dependencyDraft(t, entry, deps))),
              types.length ? h('p', null, t('missingTypes'), ' · ', types.join(', ')) : null,
              ...[...deps.missingModels, ...(deps.missingInputs ?? [])].map(item => h('div', { key: `${item.nodeId}-${item.input}` },
                t(item.input === 'image' ? 'missingImages' : 'missingFiles'), ` · #${item.nodeId} ${item.value}`,
                item.candidates.length ? h('details', { open: deps.missingModels.length + (deps.missingInputs?.length ?? 0) === 1 }, h('summary', null, t('installedOptions')), item.candidates.join(', ')) : null)),
              deps.unverified.length ? h('details', null, h('summary', null, `${t('unchecked')} (${deps.unverified.length})`),
                deps.unverified.map((item, i) => h('p', { key: i }, [item.type, item.input, item.reason].filter(Boolean).join(' · ')))) : null,
            ),
            nodeTypes.length > 0 && h('details', null, h('summary', null, `${t('flowNodeTypes')} (${nodeTypes.length})`),
              h('div', { className: 'dsh-comfyui-flow-types' }, nodeTypes.map(type => h('span', { key: type }, type)))),
            h('p', { className: 'dsh-comfyui-sheet-hint' }, t(selection.canvas || !entry.workflow ? 'canvasHint' : 'reviewHint')),
          ),
          h('div', { className: 'dsh-comfyui-flow-actions' },
            saved ? h('strong', { className: 'dsh-comfyui-sheet-saved', role: 'status' }, t('savedWorkflow'), ` · workflows/${saved}.json`) : null,
            h(entry.workflow ? React.Fragment : 'details', null,
              !entry.workflow && h('summary', null, t('saveWorkflow')),
              h('form', { className: 'dsh-comfyui-library-row', onSubmit: event => { event.preventDefault(); if (canSave) void save() } },
                h('label', { className: 'dsh-comfyui-sheet-hint', htmlFor: 'dsh-comfyui-filename' }, t('fileName')),
                h('input', { id: 'dsh-comfyui-filename', placeholder: t('fileName'), value: name, disabled: busy,
                  'aria-invalid': invalid, 'aria-describedby': 'dsh-comfyui-flow-save-hint', onChange: event => { setName(event.target.value); if (invalid) setError('') } }),
                h('button', { type: 'submit', className: 'dsh-comfyui-button', 'data-primary': !hasFile, disabled: !canSave }, icon('save'), t('saveWorkflow')),
              ),
              h('span', { id: 'dsh-comfyui-flow-save-hint', className: 'dsh-comfyui-sheet-hint' }, t('flowSaveHint')),
            ),
            !selection.canvas && h('div', { className: 'dsh-comfyui-library-row' },
              hasFile && h('span', { className: 'dsh-comfyui-sheet-hint' }, t('flowCopyHint')),
              hasFile && libraryButton(t('openCopy'), () => open(true), busy),
              libraryButton(t(hasFile ? 'openWorkflow' : 'flowDraft'), () => open(), busy, hasFile),
            ),
          ),
        ),
      )
    }

    function WorkflowBrowser({ t, sessionId, online, start, serverReady, onOpen, onSaved, readCanvas, canvasName, onDraft, discovery, heading, previewRef }) {
      const { run, busy, feedback, error, errorCode, setError } = useLibraryTask(t)
      const [blockedItem, setBlockedItem] = useState(null)
      const fileInputRef = useRef(null)
      const [importing, setImporting] = useState(false)
      const invalid = error === t('duplicateWorkflow') || error === t('invalidName')
      // Retain public search results when comparing a workflow with installed models.
      const previous = online ? discovery.current : null
      const [query, setQuery] = useState(previous?.query ?? '')
      const [sort, setSort] = useState(previous?.sort ?? (online ? 'Most Downloaded' : 'name'))
      const [period, setPeriod] = useState(previous?.period ?? 'Week')
      const [filter, setFilter] = useState(previous?.filter ?? '')
      const [result, setResult] = useState(previous?.result ?? null)
      const [selection, setSelection] = useState(null)
      const [notes, setNotes] = useState(null)
      const [saveTarget, setSaveTarget] = useState(null)
      const [savedName, setSavedName] = useState('')
      useLayoutEffect(() => {
        previewRef.current = selection !== null || saveTarget !== null
        return () => { previewRef.current = false }
      }, [previewRef, selection, saveTarget])
      const list = useRef(null)
      const scroll = useRef(previous?.scroll ?? 0)
      useLayoutEffect(() => () => {
        if (online) discovery.current = { query, sort, period, filter, result, scroll: selection ? scroll.current : list.current?.scrollTop }
      }, [online, query, sort, period, filter, result, selection])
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
      const startSave = () => {
        trigger.current = document.activeElement
        setError('')
        setSavedName('')
        setSaveTarget({ name: canvasName ? `${canvasName} (2)` : '' })
      }
      const endSave = () => {
        setError('')
        setSaveTarget(null)
        restoreSaveFocus.current = true
      }
      const afterSave = name => {
        onSaved()
        if (online) return
        setQuery('')
        setFilter('')
        setSavedName(name)
        void search()
      }
      const saveFile = event => {
        event.preventDefault()
        if (busy || invalid || !saveTarget.name.trim()) return
        void run(async signal => {
          const { name } = saveTarget
          const workflow = readCanvas()
          const file = await request({ action: 'save', name, workflow }, signal)
          endSave()
          afterSave(file.name)
        }, 'savingWorkflow')
      }
      const search = (next = false, { order = sort, input = query, range = period } = {}) => run(async signal => {
        setBlockedItem(null)
        // A cursor belongs to one successful search. A failed replacement
        // leaves the new filters in place with a retry, never stale cards.
        if (online && !next) setResult(null)
        const term = next ? result.query : input.trim()
        const data = await request(online ? { action: 'search', query: term, sort: order, period: range, cursor: next ? result.nextCursor : '' } : { action: 'local' }, signal)
        const combined = next ? [...result.items, ...data.items] : data.items
        const items = online ? [...new Map(combined.map(item => [item.versionId, item])).values()] : combined
        setResult({ ...data, query: term, items })
        if (!next && list.current) list.current.scrollTop = 0
      })
      // Disable the preview actions before the first paint while the list loads.
      useLayoutEffect(() => { if (!result) void search() }, [])
      const choose = (loadFiles, canvas = false, source = null) => {
        trigger.current = document.activeElement
        setSavedName('')
        setBlockedItem(null)
        return run(async signal => {
          try {
            const files = await loadFiles(signal)
            signal.throwIfAborted()
            scroll.current = list.current?.scrollTop ?? 0
            setSelection({ files, canvas, named: !!canvasName, source })
          } catch (failure) {
            if (!signal.aborted && source && failure?.code === 'civitai_access') {
              setBlockedItem(source)
            }
            throw failure
          }
        })
      }
      useLayoutEffect(() => {
        if (selection || !list.current) return
        list.current.scrollTop = scroll.current
        trigger.current?.focus?.({ preventScroll: true })
      }, [selection])
      const items = result?.items ?? []
      const term = query.trim().toLowerCase()
      const folderOf = item => item.name.slice(0, item.name.lastIndexOf('/') + 1)
      const titleOf = item => item.name.slice(folderOf(item).length)
      const supported = item => !!item.format && item.sizeKB * 1024 <= 12_000_000
      const { compare } = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
      const folders = online ? [] : [...new Set(items.map(item => `workflows/${folderOf(item)}`))].sort(compare)
      const rows = online
        ? items.filter(item => !filter || (filter === 'preview' ? supported(item) : item.format === filter))
        : items.filter(item => (!filter || `workflows/${folderOf(item)}` === filter) && item.name.toLowerCase().includes(term))
          .sort((a, b) => sort === 'folder' ? compare(a.name, b.name)
            : compare(titleOf(a), titleOf(b)) * (sort === 'desc' ? -1 : 1) || compare(a.name, b.name))
      useLayoutEffect(() => {
        if (selection || busy || !savedName) return
        list.current?.querySelector('[data-recent]')?.scrollIntoView({ block: 'nearest' })
      }, [selection, busy, savedName, result])
      const top = () => { if (list.current) list.current.scrollTop = 0 }
      const updateQuery = value => {
        setQuery(value.slice(0, 120))
        if (!online) top()
        else if (!value && (result?.query || !result)) void search(false, { input: '' })
      }
      const reset = () => {
        setFilter('')
        if (!online || !items.length) updateQuery('')
        top()
      }
      const onlineError = online && error && (
        /Civitai HTTP 40[13]/.test(error) || (!result && error === t('loginDownload')) ? t('flowAccess')
          : /Civitai HTTP 429/.test(error) ? t('flowSlow')
            : error === t('offlineLibrary') || /Civitai HTTP 5|Invalid Civitai (response|results)/.test(error) ? t('flowOffline') : '')
      const loadError = !result && error ? (onlineError || error) : ''
      const loadBanner = loadError || (!online && result?.warning ? t('localWarning') : '')
      const wasReady = useRef(serverReady)
      useEffect(() => {
        const was = wasReady.current
        wasReady.current = serverReady
        // Starting ComfyUI from the banner should reveal the list, not leave
        // the error until the user presses Retry a second time.
        if (!online && serverReady && !was && loadBanner && !busy) void search()
      }, [serverReady])
      const pick = file => {
        if (file.size > 12_000_000) return setError(t('fileLimit'))
        setImporting(true)
        void choose(async signal => (await request({ action: 'file' }, signal, file)).files)
          .then(() => setImporting(false))
      }
      return h(React.Fragment, null,
        h('input', { type: 'file', hidden: true, ref: fileInputRef, accept: '.json,.zip',
          onChange: event => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) pick(file)
          },
        }),
        h('div', { style: { display: selection ? 'none' : 'contents' } },
          heading,
          saveTarget ? h('form', { key: 'save', className: 'dsh-comfyui-library-row dsh-comfyui-callout', onSubmit: saveFile },
            h('label', { htmlFor: 'dsh-comfyui-save-name' }, t('saveCanvas')),
            h('input', { id: 'dsh-comfyui-save-name', autoFocus: true, value: saveTarget.name, placeholder: t('fileName'), disabled: busy,
              'aria-invalid': invalid, 'aria-describedby': invalid ? 'dsh-comfyui-save-error' : undefined,
              onFocus: e => e.target.select(), onChange: e => { setError(''); setSaveTarget({ ...saveTarget, name: e.target.value }) } }),
            h('button', { type: 'button', className: 'dsh-comfyui-button', 'data-back': true, onClick: endSave, disabled: busy }, t('confirmCancel')),
            h('button', { type: 'submit', className: 'dsh-comfyui-button', 'data-primary': true, disabled: busy || invalid || !saveTarget.name.trim() }, icon('save'), t('saveWorkflow')),
            !invalid && h('span', { className: 'dsh-comfyui-sheet-hint dsh-comfyui-flow-note' }, t('flowSaveHint')),
            invalid && h('div', { className: 'dsh-comfyui-sheet-message', id: 'dsh-comfyui-save-error', role: 'alert' }, error),
          ) : h('form', { key: 'search', className: 'dsh-comfyui-flow-tools', onSubmit: e => { e.preventDefault(); if (online) void search() } },
            h('div', { className: 'dsh-comfyui-library-row' },
              h(SearchField, { value: query, onChange: updateQuery, placeholder: t(online ? 'findOnline' : 'findLocal'), t }),
              online ? h('button', { className: 'dsh-comfyui-button', type: 'submit', 'data-primary': true }, icon('search'), t('search'))
                : h('button', { className: 'dsh-comfyui-button', type: 'button', 'data-check-canvas': true, disabled: busy, 'aria-busy': busy ? 'true' : undefined,
                  onClick: () => choose(() => [{ name: canvasName || t('title'), workflow: readCanvas() }], true),
                }, icon('canvas'), t('checkCanvas')),
              !online && h('button', { type: 'button', className: 'dsh-comfyui-button',
                disabled: importing, 'aria-busy': importing ? 'true' : undefined,
                onClick: () => fileInputRef.current?.click() }, icon('upload'), t('selectFile')),
              !online && h('button', { type: 'button', className: 'dsh-comfyui-button', 'data-primary': 'true', 'data-save-canvas': true,
                ref: saveButton, disabled: busy, 'aria-busy': busy ? 'true' : undefined, onClick: startSave }, icon('save'), t('saveCanvas')),
            ),
            h('div', { className: 'dsh-comfyui-library-row dsh-comfyui-flow-sort' },
              h('span', { role: 'status', className: 'dsh-comfyui-sheet-hint' }, result && !result.warning && [
                online && result.query ? t('flowResults').replace('{{query}}', () => result.query) : '',
                `${t(online ? 'flowLoaded' : 'local')} ${rows.length === items.length ? items.length : `${rows.length} / ${items.length}`}`,
              ].filter(Boolean).join(' · ')),
              online && h('select', { 'aria-label': t('flowPeriod'), 'data-period': '', value: period, onChange: e => {
                setPeriod(e.target.value)
                void search(false, { range: e.target.value })
              } }, [['Day', 'flowDay'], ['Week', 'flowWeek'], ['Month', 'flowMonth'], ['Year', 'flowYear'], ['AllTime', 'flowAllTime']]
                .map(([value, key]) => h('option', { key: value, value }, t(key)))),
              h('select', { 'aria-label': t('sortBy'), value: sort, onChange: e => {
                setSort(e.target.value)
                if (online) void search(false, { order: e.target.value })
                else top()
              } }, (online ? [['Most Downloaded', 'byDownloads'], ['Highest Rated', 'byRating'], ['Newest', 'byDate']]
                : [['name', 'flowNameAsc'], ['desc', 'flowNameDesc'], ['folder', 'flowPath']]).map(([value, label]) => h('option', { key: value, value }, t(label)))),
              (online || folders.length > 1 || filter) && h('select', { 'aria-label': t(online ? 'flowFilter' : 'flowFolders'), value: filter,
                onChange: e => { setFilter(e.target.value); top() } },
                h('option', { value: '' }, t(online ? 'flowAll' : 'flowFolders')),
                online && h('option', { value: 'preview' }, t('flowReady')),
                (online ? ['JSON', 'ZIP'] : folders).map(value => h('option', { key: value, value }, value))),
              !online && h('button', { type: 'button', className: 'dsh-comfyui-button', 'aria-label': t('flowRefresh'), title: t('flowRefresh'), disabled: busy,
                'aria-busy': busy ? 'true' : undefined,
                onClick: () => { setFilter(''); setSavedName(''); void search() } },
                h('svg', { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
                  h('path', { d: 'M20 5v6h-6M20 11a8 8 0 1 0-1.3 5.5' }))),
            ),
          ),
          saveTarget && invalid ? null
            : online && blockedItem && errorCode === 'civitai_access' && !busy ? h('div', { className: 'dsh-comfyui-civitai-access', role: 'alert' },
              h('p', { className: 'dsh-comfyui-civitai-access-title' }, t('civitaiLoginTitle'), ' · ', h('bdi', null, blockedItem.name)),
              h('div', { className: 'dsh-comfyui-civitai-access-actions' },
                h('a', { className: 'dsh-comfyui-button', 'data-primary': 'true', href: blockedItem.url, target: '_blank', rel: 'noopener noreferrer' }, t('openSourcePage'), icon('external', 14)),
                h('button', { type: 'button', className: 'dsh-comfyui-button', disabled: importing, 'aria-busy': importing ? 'true' : undefined,
                  onClick: () => fileInputRef.current?.click() }, icon('upload'), t('importLocalFile')),
              ),
              h('details', null,
                h('summary', null, t('civitaiKeySummary')),
                h('p', null, t('civitaiKeyHelp')),
              ),
            )
            : loadBanner && !busy ? libraryStateBanner(loadBanner, [
              libraryButton(t('retry'), () => search()),
              !online ? libraryStartButton(start, t) : null,
            ].filter(Boolean))
              : feedback,
          savedName && h('span', { className: 'dsh-comfyui-sheet-saved', role: 'status' }, `${t('savedWorkflow')} · workflows/${savedName}.json`),
          h('div', { ref: list, className: 'dsh-comfyui-library-list dsh-comfyui-flow-list', 'aria-busy': busy, 'data-kind': online ? 'search' : 'local', inert: saveTarget ? 'inert' : undefined },
            result && !result.warning && !rows.length && !busy ? h('div', { className: 'dsh-comfyui-flow-empty' },
              icon(items.length || online ? 'search' : 'library', 28),
              h('span', null, t(online ? items.length ? 'flowNoneLoaded' : 'flowNoResults' : items.length ? 'noMatches' : 'emptyLocal')),
              (filter || term || (online && result.query)) && libraryButton(t('flowReset'), reset),
            ) : null,
            ...rows.map((item, index) => {
              if (!online) return h('article', { key: item.name, className: 'dsh-comfyui-library-item', 'data-recent': savedName === item.name ? '' : undefined },
                h('span', { className: 'dsh-comfyui-art', 'aria-hidden': true }, icon('canvas', 20)),
                h('div', null, h('strong', { title: item.name }, titleOf(item)),
                  h('span', { className: 'dsh-comfyui-sheet-hint', title: `workflows/${item.name}.json` }, `workflows/${folderOf(item)}`)),
                h('button', { type: 'button', className: 'dsh-comfyui-button', 'aria-label': `${t('checkFlow')} ${item.name}`, disabled: busy,
                  'aria-busy': busy ? 'true' : undefined,
                  onClick: () => choose(() => [item]) }, t('checkFlow'), icon('right', 14)),
              )
              const info = [item.author, item.base]
              return h('article', { key: item.versionId ?? index, className: 'dsh-comfyui-library-item' },
                h('span', { className: 'dsh-comfyui-art', 'aria-hidden': true }, icon('canvas', 36),
                  item.thumbnail ? h('img', { src: item.thumbnail, alt: '', loading: 'lazy', referrerPolicy: 'no-referrer', crossOrigin: 'anonymous', onError: e => { e.target.hidden = true } }) : null),
                h('div', null, h('strong', { title: item.name }, item.name),
                  h('span', { className: 'dsh-comfyui-sheet-hint dsh-comfyui-flow-meta', title: info.filter(Boolean).join(' · ') }, info.filter(Boolean).join(' · ')),
                  item.description && h('button', {
                    type: 'button', className: 'dsh-comfyui-flow-notes', title: t('authorNotes'),
                    'aria-haspopup': 'dialog', onClick: () => setNotes(item),
                  }, h('span', { dir: 'auto' }, item.description), icon('right', 14)),
                  h('span', { className: 'dsh-comfyui-sheet-hint' }, `${item.downloads.toLocaleString()} ${t('downloads')}`),
                  h('div', { className: 'dsh-comfyui-library-row' },
                    supported(item) ? h('button', { type: 'button', className: 'dsh-comfyui-button', 'aria-label': `${t('checkFlow')} ${item.name}`, disabled: busy,
                      'aria-busy': busy ? 'true' : undefined,
                      onClick: () => choose(async signal => (await request({ action: 'download', versionId: item.versionId }, signal)).files.map(file => ({ ...file, versionId: item.versionId })), false, item) }, t('checkFlow'))
                      : h('span', { className: 'dsh-comfyui-sheet-hint' }, t(item.format ? 'tooLarge' : 'sourceOnly')),
                    h('a', { href: item.url, target: '_blank', rel: 'noopener noreferrer' }, t('sourcePage'), icon('external', 14)),
                  ),
                ),
              )
            }),
            result?.nextCursor ? libraryButton(t('moreResults'), () => search(true), busy || query.trim() !== result.query, false, !!busy) : null,
          ),
        ),
        selection ? h(WorkflowPreview, { t, sessionId, selection, onBack: () => setSelection(null), onOpen, onDraft,
          onSaved: afterSave,
        }) : null,
        notes !== null && selection === null ? h(AuthorNotesDialog, {
          item: notes, onClose: () => setNotes(null), t,
        }) : null,
      )
    }

    /**
     * The full author description in a modal, so opening it does not stretch
     * one card and the rest of its Discover row.
     * @param {{ item: { name: string, description: string }, onClose: () => void, t: (key: string) => string }} props - the result and close action.
     * @returns {any} the dialog.
     */
    function AuthorNotesDialog({ item, onClose, t }) {
      const ref = useRef(null)
      useLayoutEffect(() => {
        const dialog = ref.current
        const trigger = document.activeElement
        dialog.showModal()
        dialog.querySelector('[data-notes-close]')?.focus({ preventScroll: true })
        return () => {
          dialog.close()
          if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true })
        }
      }, [])
      return h('dialog', {
        ref, className: 'dsh-comfyui-notes-dialog', 'aria-label': `${t('authorNotes')} · ${item.name}`,
        onCancel: event => { event.preventDefault(); onClose() },
        onKeyDown: event => { if (event.key === 'Escape') event.stopPropagation() },
        onClick: event => { if (event.target === event.currentTarget) onClose() },
      },
        h('header', null,
          h('div', { className: 'dsh-comfyui-notes-heading' },
            h('span', null, t('authorNotes')),
            h('strong', { title: item.name }, item.name)),
          h('button', {
            type: 'button', className: 'dsh-comfyui-button dsh-comfyui-notes-close',
            'data-notes-close': '', 'aria-label': t('close'), title: t('close'), onClick: onClose,
          }, icon('clear', 16)),
        ),
        h('div', { className: 'dsh-comfyui-notes-body', dir: 'auto', tabIndex: 0 }, item.description),
      )
    }

    /** @param {{src: string, name: string, onClose: () => void, t: (key: string) => string, run?: any}} props */
    function MediaPreview({ src, name, onClose, t, run }) {
      const ref = useRef(null)
      const [size, setSize] = useState('')
      const [failed, setFailed] = useState(false)
      const [actual, setActual] = useState(false)
      useLayoutEffect(() => {
        const dialog = ref.current
        const trigger = document.activeElement
        dialog.showModal()
        dialog.querySelector('[data-media-close]')?.focus({ preventScroll: true })
        return () => {
          dialog.close()
          if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true })
        }
      }, [])
      return h('dialog', {
        ref, className: 'dsh-comfyui-media-dialog', 'aria-label': `${t('mediaPreview')} · ${name}`,
        onCancel: event => { event.preventDefault(); onClose() },
        onKeyDown: event => { if (event.key === 'Escape') event.stopPropagation() },
        onClick: event => { if (event.target === event.currentTarget) onClose() },
      }, h('header', null,
        h('strong', { title: name }, name), size && h('span', null, size),
        size && libraryButton(t(actual ? 'mediaFit' : 'mediaActual'), () => setActual(!actual)),
        h('button', { type: 'button', className: 'dsh-comfyui-button', 'data-media-close': '', 'aria-label': t('mediaClose'), title: t('mediaClose'), onClick: onClose }, icon('clear'))),
      failed ? h('p', { role: 'alert' }, t('mediaFailed')) : h('div', { className: 'dsh-comfyui-media-stage', 'data-actual': actual, tabIndex: actual ? 0 : -1 },
        h('img', {
          src, alt: name, onError: () => setFailed(true),
          onLoad: event => setSize(`${event.currentTarget.naturalWidth} × ${event.currentTarget.naturalHeight}`),
        })),
      run ? h('footer', null,
        h('span', null, `${t('mediaSource')} · ${run.promptId}`),
        run.startedAt != null && h('span', null, new Date(run.startedAt).toLocaleString()),
        Object.entries(run.seeds ?? {}).map(([id, seed]) => seed?.field && !seed.overridden && h('code', { key: id }, `${id}.${seed.field} = ${seed.value}`)),
        run.overrides?.map(item => h('code', { key: `${item.nodeId}.${item.field}` }, `${item.nodeId}.${item.field} = ${JSON.stringify(item.to)}`)),
      ) : null)
    }

    /** One lazy thumbnail per asset. Only explicit preview loads the original. */
    function mediaTile({ name, url, t, onPreview, kind = 'image', output = false }) {
      const image = kind === 'image'
      const label = `${t('mediaPreview')} · ${name}`
      const thumbnail = image ? h('img', { src: `${url}&preview=webp`, alt: '', loading: 'lazy', decoding: 'async',
        // Dimensions describe the decoded preview. Read the original only when opened.
        onLoad: event => {
          const img = event.currentTarget
          const tile = img.closest('.dsh-comfyui-media-tile')
          if (tile) tile.dataset.size = `${img.naturalWidth} × ${img.naturalHeight}`
        },
        onError: event => { event.currentTarget.hidden = true } }) : null
      const fallback = h('span', { className: 'dsh-comfyui-media-fallback' },
        icon(image ? 'inputs' : kind === 'video' ? 'start' : 'library', 24),
        image ? t('mediaFailed') : `${t(kind === 'video' ? 'mediaVideo' : 'mediaFile')} · ${name.split('.').pop().toUpperCase()}`)
      const preview = { type: 'button', onClick: () => onPreview({ src: url, name }), 'aria-label': label, title: label, 'aria-haspopup': 'dialog' }
      return h('div', { key: url, className: 'dsh-comfyui-media-tile' },
        output ? h('a', { className: 'dsh-comfyui-media-link', href: url, download: name,
          'aria-label': t('runDownload').replace('{{filename}}', () => name) },
        thumbnail, fallback, h('span', { className: 'dsh-comfyui-run-file' },
          h('span', { title: name }, name), h('span', null, t('download'))))
          : h('button', { ...preview, className: 'dsh-comfyui-media-link' }, thumbnail, fallback, h('strong', { title: name }, name)),
        output && image && onPreview ? h('button', { ...preview, className: 'dsh-comfyui-media-zoom' }, icon('search')) : null)
    }

    function ResourceBrowser({ t, sessionId, images, start, serverReady, addImage, onDraft }) {
      const { run, busy, feedback, error, setError } = useLibraryTask(t)
      const [query, setQuery] = useState('')
      const [folder, setFolder] = useState(undefined)
      const [categories, setCategories] = useState(null)
      const [data, setData] = useState(null)
      const [notice, setNotice] = useState('')
      const [copied, setCopied] = useState('')
      const [uploads, setUploads] = useState([])
      const [preview, setPreview] = useState(null)
      const [uploading, setUploading] = useState('')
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
      useEffect(() => {
        if (!copied) return undefined
        const timer = setTimeout(() => setCopied(''), 1600)
        return () => clearTimeout(timer)
      }, [copied])
      const pinned = data ? uploads.filter(name => name.toLowerCase().includes(data.query.trim().toLowerCase())) : []
      const rows = pinned.length ? [...new Set([...pinned, ...data.items])] : data?.items
      const initialError = !data && error && !busy ? error : ''
      const wasReady = useRef(serverReady)
      useEffect(() => {
        const was = wasReady.current
        wasReady.current = serverReady
        if (serverReady && !was && initialError && !busy) void search()
      }, [serverReady])
      const upload = file => {
        setNotice('')
        if (!/\.(png|jpe?g|webp)$/i.test(file.name)) return setError(t('imageFormat'))
        if (file.size > 20 * 1024 * 1024) return setError(t('fileLimit'))
        setUploading(file.name)
        void run(async signal => {
          const requested = file.name.split(/[\\/]/).pop()
          const known = new Set([...(data?.items ?? []), ...uploads])
          const { input } = await libraryRequest(sessionId, { action: 'upload' }, signal, file)
          // Pin the server's final filename independently of the paginated results.
          setUploads(previous => [input, ...previous.filter(name => name !== input)])
          const label = input !== requested ? t('uploadCopy')
            : known.has(requested) ? t('uploadKept')
              : t('uploaded')
          setNotice(`${label} · ${input !== requested ? `${requested} → ` : ''}${input}`)
          if (!data) setData({ query, items: [], nextOffset: null })
        }, 'mediaUploading').finally(() => setUploading(''))
      }
      return h(React.Fragment, null,
        h('form', { className: 'dsh-comfyui-library-row dsh-comfyui-media-tools', onSubmit: event => { event.preventDefault(); if (!busy) void search() } },
          categories ? h('select', { value: folder, 'aria-label': t('pickFolder'), title: t('pickFolder'), onChange: event => { void search(event.target.value) } },
            categories.map(name => h('option', { key: name, value: name }, name))) : null,
          h(SearchField, { value: query, placeholder: t('filterFiles'), t, onChange: value => {
            setQuery(value.slice(0, 120))
            if (!value && !uploading && data?.query) clear()
          } }),
          h('button', { className: 'dsh-comfyui-button', type: 'submit', disabled: busy, 'aria-busy': busy ? 'true' : undefined, 'data-primary': !images ? 'true' : undefined }, icon('search'), t('search')),
          !images ? h('button', {
            className: 'dsh-comfyui-button dsh-comfyui-icon-button', type: 'button', disabled: busy,
            title: t('modelRefresh'), 'aria-label': t('modelRefresh'),
            onClick: () => { void search(folder) },
          }, icon('refresh')) : null,
          images ? h(FilePicker, { images, busy, label: t('uploadInput'), onFile: upload }) : null,
        ),
        uploading ? h('div', { className: 'dsh-comfyui-media-upload', role: 'status' },
          h('progress', { 'aria-label': t('mediaUploading') }), h('span', null, `${t('mediaUploading')} ${uploading}`))
          : initialError ? libraryStateBanner(initialError, [
            libraryButton(t('retry'), () => search()),
            libraryStartButton(start, t),
          ].filter(Boolean))
            : feedback,
        notice ? h('div', { role: 'status', className: 'dsh-comfyui-library-row' },
          h('span', { className: 'dsh-comfyui-sheet-saved' }, notice),
          data && uploaded && !pinned.includes(uploaded) ? h(React.Fragment, null,
            h('span', { className: 'dsh-comfyui-sheet-hint' }, t('hiddenInput')), libraryButton(t('showInput'), clear, busy)) : null) : null,
        data && !rows.length && !busy ? h('p', { className: 'dsh-comfyui-sheet-hint' },
          data.query.trim() ? t('noMatches')
            : images ? t('emptyInputs')
              : [t('emptyModels'), folder ? t('emptyModelsPath').replace('{{folder}}', folder) : null].filter(Boolean).join(' ')) : null,
        !images && rows?.length ? h('p', { className: 'dsh-comfyui-sheet-hint dsh-comfyui-model-count' },
          `${t('mediaInstalled')} ${data.total ?? rows.length}`) : null,
        h('div', { ref: results, className: `dsh-comfyui-library-list ${images ? 'dsh-comfyui-gallery' : 'dsh-comfyui-models'}`, 'data-kind': images ? 'inputs' : 'models' },
          rows?.map(name => {
            if (images) return h('article', { className: 'dsh-comfyui-media-card', key: name, 'data-recent': notice && name === uploaded ? '' : undefined },
              mediaTile({ name, url: `${PANEL_URL}view?${new URLSearchParams({ type: 'input', filename: name })}`, t, onPreview: setPreview }),
              libraryButton(t('addImage'), () => run(() => addImage(name)), busy))
            const parts = name.split(/[\\/]/)
            const filename = parts.pop()
            const path = [data.folder, ...parts].join('/')
            const isCopied = copied === name
            return h('article', { className: 'dsh-comfyui-model-row', key: name },
              icon('models', 17),
              h('div', { title: `${data.folder}/${name}` }, h('strong', null, filename), h('span', null, path)),
              h('button', {
                className: 'dsh-comfyui-button dsh-comfyui-icon-button dsh-comfyui-model-copy', type: 'button',
                title: isCopied ? t('copiedName') : `${t('copyName')} · ${name}`,
                'aria-label': `${t('copyName')} · ${filename}`,
                onClick: async () => {
                  setNotice('')
                  setError('')
                  if (await copyText(name)) setCopied(name)
                  else setError(t('copyFailed'))
                },
              }, icon(isCopied ? 'check' : 'copy')))
          }),
          data?.nextOffset != null ? libraryButton(t('moreResults'), () => search(folder, true), busy) : null,
        ),
        preview && h(MediaPreview, { ...preview, onClose: () => setPreview(null), t }),
      )
    }

    /** Shared page headings keep the search controls and status messages in the same place. */
    function pageHeading(title, subtitle = '', actions = null) {
      return h('header', { className: 'dsh-comfyui-page-head' },
        h('div', null, h('h2', null, title), subtitle ? h('p', null, subtitle) : null), actions)
    }

    function LibraryPage({ page, t, sessionId, start, serverReady, onOpen, onSaved, readCanvas, addImage, canvasName, onDraft, discovery, previewRef }) {
      const [title, hint] = {
        inputs: ['inputTitle', 'inputHint'], models: ['modelTitle', 'modelHint'],
        civitai: ['findFlows', 'discoverIntro'], library: ['myFlows', 'localFolder'],
      }[page]
      const heading = pageHeading(t(title), hint && t(hint))
      return h('section', { className: 'dsh-comfyui-page dsh-comfyui-library', 'aria-label': t(title) },
        ['inputs', 'models'].includes(page)
          ? h(React.Fragment, null, heading, h(ResourceBrowser, { t, sessionId, images: page === 'inputs', start, serverReady, addImage, onDraft }))
          : h(WorkflowBrowser, { t, sessionId, online: page === 'civitai', start, serverReady, readCanvas, onOpen, onSaved, canvasName, onDraft, discovery, heading, previewRef }),
      )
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
     * @param {{ name?: string | null, label?: string | null, copy?: boolean, sync: () => Promise<boolean>, failure: string, signal?: AbortSignal }} options
     *   `sync` reports whether the Host accepted the graph. `failure` is thrown
     *   when the editor cannot show the tab this open asked for.
     * @returns {Promise<{ path: string, name: string | null, reused: boolean, preserved: boolean }>}
     *   the tab now showing. `preserved` means a modified draft was not replaced.
     */
    async function openCheckedWorkflow(app, workflow, { name = null, label = null, copy = false, sync, failure, signal }) {
      const manager = app?.extensionManager?.workflow
      if (!manager?.openWorkflows || typeof manager.isActive !== 'function') throw new Error(failure)
      const fileName = copy ? null : workflowKey(name)
      if (fileName && !fileWorkflow(app, fileName)) await refreshWorkflowFiles(app)
      signal?.throwIfAborted()
      // An edit the change tracker has not seen yet still counts as a draft.
      captureEditorState(app)
      const previousTab = openTabEntries(app).find(tab => manager.isActive(tab) === true) ?? null
      const previousBlank = previousTab !== null && isUntouchedBlank(app, previousTab)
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
          if (manager.isActive(open) !== true) await activateTab(app, open, signal)
        } else {
          await applyWorkflowGraph(app, structuredClone(workflow), open, signal)
        }
      } else if (fileName !== null) {
        const indexed = fileWorkflow(app, fileName)
        if (indexed == null) throw new Error(failure)
        target = indexed
        await applyWorkflowGraph(app, structuredClone(workflow), indexed, signal)
      } else {
        target = temporaryLoadTarget(app, label, workflow)
        await applyWorkflowGraph(app, structuredClone(workflow), target, signal)
      }
      signal?.throwIfAborted()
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
      if (previousBlank) await closeReplacedDraft(app, previousTab, target, previousBlank)
      signal?.throwIfAborted()
      await frameLoadedGraph(app).catch(() => {})
      signal?.throwIfAborted()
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
     * @param {{run: any, runs?: {promptId: string, submittedAt?: number}[], t: (key: string) => string, promptId?: string, onSelect?: (id: string) => void, onMore?: (offset: number) => void, onReuse?: (id: string) => void, onCanvas?: () => void, onPreview?: (preview: {src: string, name: string}) => void, busy?: boolean, readFailed?: boolean}} props - the selected run and its siblings.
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
        Array.isArray(run.overrides) && run.overrides.length > 0
          ? h('span', { className: 'dsh-comfyui-sheet-hint', role: 'status' }, t('runOverrides').replace('{{fields}}', () => run.overrides.map(item => `${item.nodeId}.${item.field}`).join(', ')))
          : null,
        run.error == null ? null : h('div', { className: 'dsh-comfyui-sheet-message' }, run.error),
        items.length > 0 ? h('ul', { className: 'dsh-comfyui-run-images dsh-comfyui-gallery' }, items.map(item => {
          const url = `${PANEL_URL}view?${new URLSearchParams({ filename: item.filename, subfolder: item.subfolder, type: 'output' })}`
          return h('li', { key: item.id, className: 'dsh-comfyui-media-card' },
            mediaTile({ name: item.filename, url, kind: item.kind, t, output: true, onPreview: props.onPreview }),
            props.onReuse && /\.(png|jpe?g|webp)$/i.test(item.filename) ? h('button', {
            className: 'dsh-comfyui-button dsh-comfyui-reuse', type: 'button', disabled: props.busy,
            'aria-busy': props.busy ? 'true' : undefined,
            onClick: () => props.onReuse(item.id),
          }, t('copyInput')) : null)
        })) : (run.status === 'completed' && !run.offset ? h('span', { className: 'dsh-comfyui-sheet-hint' }, t('runNoImages')) : null),
        run.previousOffset == null ? null : libraryButton(t('runPrevious'), () => onMore(run.previousOffset)),
        run.nextOffset == null ? null : libraryButton(t('runMore'), () => onMore(run.nextOffset)),
        h('details', { className: 'dsh-comfyui-media-details' }, h('summary', null, t('mediaDetails')),
          h('code', { className: 'dsh-comfyui-run-id', title: 'prompt_id' }, run.promptId)),
      )
    }

    /** @param {{sessionId: string, t: (key: string) => string, onCanvas: () => void}} props */
    function OutputsPage({ sessionId, t, onCanvas }) {
      const { run, busy, feedback } = useLibraryTask(t)
      const sheet = useRef(null)
      const [preview, setPreview] = useState(null)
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
            onPreview: item => setPreview({ ...item, run: body.run }),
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
        pageHeading(t('outputTitle')), content,
        preview && h(MediaPreview, { ...preview, onClose: () => setPreview(null), t }))
    }





    /** The bar's run state before any event. */





    /** Event kinds the editor's bus dispatches that the Host records. */














    /** The command ComfyUI's own "zoom to fit" button runs. */

    /** Graph-space bounds of every node, ignoring anything without geometry. */

    /** Whether the current camera already shows every node. */


    /** Local fallback: fit the nodes' bounding box into the visible area. */

    /** Gap before a load checks whether the frontend restored another camera. */



    /** One short, human-readable line per model edit, for the panel toast. */


    /** Apply one host edit inside the iframe's LiteGraph editor. */


















    /** @param {any} app - editor at the instant New session is clicked. @returns {boolean} */

    /** 0-node graph used when the frontend does not publish `blankGraph`. */




















    function ComfyPanel({ sessionId, t, compact, assistantOpen, approvalPending, onToggleAssistant, onDraft, onRunCancelled, panelDirtyRef, panelSessionRef, onSession }) {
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
      const [editingWindow, setEditingWindow] = useState(true)
      // connectionIdRef is created with the panel so sync can name this window.
      const eventRef = useRef({ pending: null, timer: null, sentAt: 0 })
      const servicePoll = useRef(null)
      /** Bumped by `reload()`: a new key is a new iframe element. */
      const [frameKey, setFrameKey] = useState(0)
      const previousService = useRef(null)
      const [service, setService] = useState(null)
      const [page, setPage] = useState('canvas')
      useLayoutEffect(() => { setNotice(null) }, [sessionId, frameKey])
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
        return app === null ? null : createEditorAdapter(app, iframeRef.current?.contentWindow)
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
            connectionId: () => connectionIdRef.current,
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
        // A snapshot the Host refused because this window is not the editor
        // was not stored. Do not show it as a successful sync.
        if (result.accepted === false) {
          setStatus(current => current === 'syncing' ? 'ready' : current)
          return
        }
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
          const result = await pushNow(force)
          return result.posted === true && result.accepted !== false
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

      const editorHooks = useCallback(() => ({
        liteGraph: iframeRef.current?.contentWindow?.LiteGraph,
        sync: async () => (await pushNow(true)).hostRevision ?? null,
      }), [pushNow])

      const applyOperations = useCallback(async (app, operations, options = {}) => {
        const adapter = createEditorAdapter(app, iframeRef.current?.contentWindow, editorHooks())
        return adapter.applyEdits(operations, {
          atomic: options.atomic === true,
          onApplied: options.onApplied ?? ((summary, touched) => {
            setNotice({ text: `${t('modelEdited')}: ${summary}`, at: Date.now() })
            flashNodes(app, touched)
          }),
        })
      }, [editorHooks, t])

      const applyWorkflow = useCallback((app, workflow, name) => {
        const adapter = createEditorAdapter(app, iframeRef.current?.contentWindow, {
          sync: async () => syncNow(true),
        })
        return adapter.loadWorkflow(workflow, {
          fit: () => adapter.frameLoadedGraph(),
          name,
        })
      }, [syncNow])

      const switchToTab = useCallback((app, target) => {
        const adapter = createEditorAdapter(app, iframeRef.current?.contentWindow, {
          sync: async () => syncNow(true),
        })
        return adapter.switchTab(target, { fit: () => adapter.frameLoadedGraph() })
      }, [syncNow])

      const closeEditorTab = useCallback((app, target) => {
        const adapter = createEditorAdapter(app, iframeRef.current?.contentWindow, {
          sync: async () => syncNow(true),
        })
        return adapter.closeTab(target)
      }, [syncNow])

      const runCommand = useCallback(async (app, command) => {
        if (command.kind === 'screenshot') {
          return createEditorAdapter(app, iframeRef.current?.contentWindow).captureScreenshot()
        }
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
              if (typeof data?.editing === 'boolean') {
                setEditingWindow(data.editing)
                // Confirmation, not the initial editingWindow=true default.
                // If this window was rejected as not_editor before it held
                // edit rights, post the current graph now.
                loopRef.current?.sync?.setEditing?.(data.editing)
              }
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
                } else if (error instanceof AtomicSnapshotUnavailableError || error?.code === 'ATOMIC_SNAPSHOT_UNAVAILABLE') {
                  payload = {
                    sessionId,
                    id: command.id,
                    ok: false,
                    error: error instanceof Error ? error.message : 'Atomic edit refused: the editor could not snapshot the canvas, so nothing was changed.',
                    value: {
                      ok: false,
                      code: 'ATOMIC_SNAPSHOT_UNAVAILABLE',
                      message: error instanceof Error ? error.message : 'Atomic edit refused: the editor could not snapshot the canvas, so nothing was changed.',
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
          if (runRef.current?.promptId !== promptId || runRef.current.status !== 'running') return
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
      // A 200 from /interrupt also covers a prompt that has already finished.
      const previousRun = useRef(null)
      useEffect(() => {
        const before = previousRun.current
        previousRun.current = { sessionId, run }
        if (before?.sessionId === sessionId && confirmedInterrupt(before.run, run)) onRunCancelled?.()
      }, [run, sessionId, onRunCancelled])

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
      const syncBase = status === 'syncing'
        ? t('syncPending')
        : (lastSyncAt > 0 ? t('syncedAt').replace('{{time}}', syncClock) : '')
      const syncLabel = editingWindow
        ? syncBase
        : [syncBase, t('viewOnly')].filter(part => part !== '').join(' · ')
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
      const startAction = plan.actions.find(action => action.action === 'start')
      const libraryStart = stage.stage === 'stopped' && stage.canStart && startAction !== undefined
        ? { disabled: startAction.disabled, title: startAction.title, onClick: () => { void serviceAction('start') } }
        : null
      const serverReady = service?.health === true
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
        pageHeading(t('serverTitle'), '', settingsDirty && h('span', { role: 'status', className: 'dsh-comfyui-unsaved' }, t('serverDirty'))),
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
          (service?.pid || service?.logPath || lastSyncAt > 0) && h('details', { className: 'dsh-comfyui-diagnostic' },
            h('summary', null, t('diagnostics')),
            service?.pid ? h('div', null, 'PID ', h('code', null, service.pid)) : null,
            service?.logPath && !stage.log && h('div', null, t('serverLogPath'), ' · ', h('code', null, service.logPath)),
            lastSyncAt > 0 && h('div', null, t('canvas'), ' · ', graphCounts(t, stats), ` · rev ${stats.revision} · `, syncLabel)),
        ),
        editable && h('div', { className: 'dsh-comfyui-server-card' },
          h('strong', null, t('directories')),
          h('div', { className: 'dsh-comfyui-library-row dsh-comfyui-path-row' },
            pathField('cwd', 'serverDir', 'serverDirHint'),
            libraryButton(t('serverCheck'), () => { void serviceAction('check') }, serviceBusy || !dir, false, !!serviceBusy),
          ),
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

      return h(React.Fragment, null,
        h(TopBar, {
          stats,
          settingsDirty,
          syncAlert: !editingWindow ? t('viewOnly') : status === 'syncing' ? t('syncPending') : '',
          syncLabel,
          syncAt: lastSyncAt,
          runText,
          previewUrl,
          previewTitle,
          filesTitle,
          run,
          plan,
          page, canvasButton, onPage: navigate,
          assistantOpen, approvalPending, onToggleAssistant, t,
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
            key: `${sessionId}:${frameKey}:${page}`, page, sessionId, t, start: libraryStart, serverReady, canvasName: stats.name, discovery, onDraft, previewRef,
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
                signal: options?.signal,
                sync: async () => (await pushNow(true)).hostRevision != null,
                failure: t('tabFailed'),
              })
              if (opened.preserved) setNotice({ text: t('draftKept') })
              setPage(current => current === page ? 'canvas' : current)
            },
            addImage: async name => {
              const app = readApp()
              if (!app) throw new Error(t('editorNeeded'))
              await refreshNodeDefs(app)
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

    /** Human label for a reasoning effort id; falls back to the adapter name. */
    function effortLabel(id, fallback, t) {
      const map = {
        off: 'effortOff', low: 'effortLow', medium: 'effortMedium', high: 'effortHigh', max: 'effortMax',
      }
      const key = id === undefined || id === '' ? 'effortDefault' : map[id]
      return key !== undefined ? t(key) : (fallback || String(id || t('effortDefault')))
    }

    /** Providers whose own routes accept `off` but do not offer it in their picker. */
    const OFF_HIDDEN_PROVIDERS = new Set(['deepseek-account', 'deepseek-official'])

    /**
     * Current model selection from a session projection's `modelSelection`
     * value. DSH versions expose `{ next, lastUsed }` (older ones a bare
     * `{ provider, model }`); the pending `next` wins when present.
     * @param {any} value - the `values.modelSelection` projection value.
     * @returns {any | null} the resolved selection, or null.
     */
    function resolveProjectedModel(value) {
      const candidate = value?.next ?? value?.lastUsed ?? value
      return candidate !== null && typeof candidate === 'object' && typeof candidate.provider === 'string'
        ? candidate
        : null
    }

    /**
     * The effort choices offered for the current model entry.
     * @param {any} entry - the model catalog item (`item.reasoning` optional).
     * @param {string} provider - provider route id.
     * @param {(key: string) => string} t - locale.
     * @returns {{ id?: string, label: string }[]} choices; empty when the model has no effort levels.
     */
    function modelEffortChoices(entry, provider, t) {
      const efforts = Array.isArray(entry?.reasoning?.efforts) ? entry.reasoning.efforts : []
      if (efforts.length === 0) return []
      const defaultEffort = entry.reasoning.defaultEffort
      const hideOff = OFF_HIDDEN_PROVIDERS.has(String(provider))
      /** @type {{ id?: string, label: string }[]} */
      const rows = defaultEffort === undefined ? [{ id: undefined, label: t('effortDefault') }] : []
      for (const effort of efforts) {
        if (hideOff && effort?.id === 'off' && effort.id !== defaultEffort) continue
        rows.push({ id: String(effort.id), label: effortLabel(String(effort.id), effort?.name, t) })
      }
      return rows
    }

    /** Link schemes the column renders; anything else stays plain text. */
    const SAFE_LINK = /^(?:https?:|mailto:)/iu
    /** A fenced block's opening line: three backticks or three tildes, then a language. */
    const FENCE_OPEN = /^\s*(```|~~~)\s*([^\s`]*)\s*$/u
    /** An inline code span: single or double backticks. */
    const INLINE_CODE = new RegExp('^(?:(``)([\\s\\S]+?)\\1|`([^`\\n]+)`)', 'u')
    /** A heading: one to six hashes and a space. */
    const HEADING = /^(#{1,6})\s+(.*)$/u
    /** A horizontal rule: three or more of one marker. */
    const RULE = /^\s*([-*_])(?:\s*\1){2,}\s*$/u
    /** A blockquote line. */
    const QUOTE = /^\s*>\s?(.*)$/u
    /** A list item: a bullet, or "1." / "1)". */
    const LIST_ITEM = /^( *)([-*+]|\d+[.)])\s+(.*)$/u
    /** A table's separator row, under a header row. */
    const TABLE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/u
    /** A bare http(s) URL in running text; trailing unmatched parens are stripped below. */
    const BARE_URL = /^https?:\/\/[^\s<>"'`]+/iu

    /** Join soft-wrapped lines: no space between CJK characters, one space otherwise. */
    function joinSoftLines(lines) {
      let out = ''
      for (const raw of lines) {
        const line = String(raw).trim()
        if (line === '') continue
        if (out === '') { out = line; continue }
        const prev = out.at(-1)
        const next = line[0]
        const cjk = /[⺀-鿿豈-﫿＀-￯]/u
        out += (cjk.test(prev) && cjk.test(next)) ? line : ' ' + line
      }
      return out
    }

    /**
     * Split one line into inline tokens.
     *
     * Code, strong, bold-italic, emphasis, strike, images, links and bare URLs
     * are recognised; the underscore is deliberately not an emphasis marker:
     * tool names and paths are full of snake_case, and a renderer that
     * italicises them makes every tool name look broken.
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
          tokens.push({ type: 'code', text: (code[2] ?? code[3] ?? '').trim() })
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
        const bare = BARE_URL.exec(rest)
        if (bare !== null) {
          let url = bare[0]
          // Strip punctuation wrapping or punctuating the URL, keeping balanced parens.
          url = url.replace(/[，。；：！？、.,;:!?]+$/u, '')
          while (url.endsWith(')')) {
            const opens = (url.match(/\(/gu) ?? []).length
            const closes = (url.match(/\)/gu) ?? []).length
            if (closes > opens) url = url.slice(0, -1).replace(/[.,;:!?，。]+$/u, '')
            else break
          }
          tokens.push({ type: 'link', text: url, href: url })
          rest = bare[0].slice(url.length) + rest.slice(bare[0].length)
          continue
        }
        const boldEm = /^\*\*\*([^*]+)\*\*\*/u.exec(rest)
        if (boldEm !== null) {
          tokens.push({ type: 'strongEm', text: boldEm[1] })
          rest = rest.slice(boldEm[0].length)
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
        const plain = /^[^`\[\]*_~hH\n]+/u.exec(rest)
        if (plain !== null) {
          tokens.push({ type: 'text', text: plain[0] })
          rest = rest.slice(plain[0].length)
          continue
        }
        const nonUrl = /^https?:?(?!\/\/)./iu.exec(rest)
        if (nonUrl !== null) {
          tokens.push({ type: 'text', text: nonUrl[0] })
          rest = rest.slice(nonUrl[0].length)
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
            if (quoted !== null) { body.push(quoted[1]); index += 1; continue }
            // Lazy continuation of a quoted paragraph and blank quote separators.
            if (/^\s*$/u.test(lines[index]) && QUOTE.test(lines[index + 1] ?? '')) {
              body.push(''); index += 1; continue
            }
            break
          }
          blocks.push({ type: 'quote', text: body.join('\n') })
          continue
        }
        if (line.includes('|') && index + 1 < lines.length && TABLE_RULE.test(lines[index + 1])) {
          const splitRow = value => {
            const clean = value.trim().replace(/^\|/u, '').replace(/(?<!\\)\|$/u, '').replace(/\\\|/gu, '\u0000')
            return clean.split('|').map(cell => cell.trim().replace(/\u0000/gu, '|'))
          }
          const align = splitRow(lines[index + 1]).map(cell => {
            const left = cell.startsWith(':'), right = cell.endsWith(':')
            return left && right ? 'center' : right ? 'right' : left ? 'left' : undefined
          })
          const header = splitRow(line)
          /** @type {string[][]} */
          const rows = []
          index += 2
          while (index < lines.length && lines[index].includes('|') && !/^\s*$/u.test(lines[index])) {
            rows.push(splitRow(lines[index]))
            index += 1
          }
          const block = { type: 'table', header, rows }
          if (align.some(value => value !== undefined)) {
            Object.defineProperty(block, 'align', { value: align, enumerable: false })
          }
          blocks.push(block)
          continue
        }
        const item = LIST_ITEM.exec(line)
        if (item !== null) {
          const ordered = /^\d/u.test(item[2])
          /** @type {string[]} */
          const items = []
          /** @type {{ text: string, checked?: boolean, sub?: string[] }[]} */
          const details = []
          const nextItemIndex = from => {
            let cursor = from
            while (cursor < lines.length && /^\s*$/u.test(lines[cursor])) cursor += 1
            return cursor
          }
          while (index < lines.length) {
            index = nextItemIndex(index)
            const next = index < lines.length ? LIST_ITEM.exec(lines[index]) : null
            if (next === null || /^\d/u.test(next[2]) !== ordered || next[1].length >= 2) break
            let bodyText = next[3]
            let checked
            const task = /^\[([ xX])\]\s+(.*)$/u.exec(bodyText)
            if (task !== null) { checked = task[1].toLowerCase() === 'x'; bodyText = task[2] }
            items.push(bodyText)
            details.push(checked === undefined ? { text: bodyText } : { text: bodyText, checked })
            index += 1
            // Indented continuation lines and nested bullets stay on this item.
            while (index < lines.length) {
              const raw = lines[index]
              if (/^\s*$/u.test(raw)) {
                const ahead = nextItemIndex(index)
                const after = ahead < lines.length ? LIST_ITEM.exec(lines[ahead]) : null
                if (after !== null && after[1].length >= 2 && /^\d/u.test(after[2]) === ordered) {
                  index = ahead
                  continue
                }
                break
              }
              const indent = /^( *)/u.exec(raw)[1].length
              const sub = LIST_ITEM.exec(raw)
              if (indent >= 2 && sub !== null) {
                details[details.length - 1].sub = details[details.length - 1].sub ?? []
                details[details.length - 1].sub.push(sub[3])
                index += 1
              } else if (indent >= 2) {
                details[details.length - 1].text = joinSoftLines([details[details.length - 1].text, raw])
                index += 1
              } else {
                break
              }
            }
            // Stop at blank lines unless another same-kind item follows.
            const ahead = nextItemIndex(index)
            const after = ahead < lines.length ? LIST_ITEM.exec(lines[ahead]) : null
            if (after !== null && after[1].length === 0 && /^\d/u.test(after[2]) === ordered) {
              index = ahead
              continue
            }
            break
          }
          const block = { type: 'list', ordered, items }
          if (details.some((entry, i) => entry.checked !== undefined || entry.text !== items[i] || (entry.sub && entry.sub.length))) {
            Object.defineProperty(block, 'details', { value: details, enumerable: false })
          }
          blocks.push(block)
          continue
        }
        /** @type {string[]} */
        const paragraph = [line]
        index += 1
        while (index < lines.length && !startsBlock(lines[index], lines[index + 1])) {
          paragraph.push(lines[index])
          index += 1
        }
        blocks.push({ type: 'paragraph', text: joinSoftLines(paragraph) })
      }
      return blocks
    }

    /**
     * Render inline tokens as React children.
     * @param {{ type: string, text: string, href?: string }[]} tokens - from parseInline.
     * @returns {any[]} children in order.
     */
    function renderInline(tokens, depth = 0) {
      const nested = text => depth >= 4 ? [text] : renderInline(parseInline(text), depth + 1)
      return tokens.map((token, index) => {
        const key = 'i' + index
        if (token.type === 'code') return h('code', { key, className: 'dsh-comfyui-md-inline-code' }, token.text)
        if (token.type === 'strong') return h('strong', { key }, ...nested(token.text))
        if (token.type === 'strongEm') return h('strong', { key, className: 'dsh-comfyui-md-strongem' }, h('em', null, ...nested(token.text)))
        if (token.type === 'em') return h('em', { key }, ...nested(token.text))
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
          const label = token.text === token.href ? [token.text] : nested(token.text)
          return h('a', { key, href: token.href, target: '_blank', rel: 'noreferrer noopener' }, ...label)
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
     * @param {boolean} [preserveLines] - keep literal line breaks (user messages).
     * @returns {any} one element wrapping the blocks.
     */
    function renderMarkdown(text, t, preserveLines = false) {
      if (preserveLines) {
        const lines = String(text ?? '').replace(/\r\n?/gu, '\n').split('\n')
        return h('div', { className: 'dsh-comfyui-md dsh-comfyui-md-plain' }, ...lines.map((line, index) =>
          h('div', { key: 'l' + index, className: 'dsh-comfyui-md-line' },
            line.length > 0 ? renderInline(parseInline(line)) : ' ')))
      }
      return h('div', { className: 'dsh-comfyui-md' }, ...parseMarkdown(text).map((block, index) => {
        const key = 'b' + index
        if (block.type === 'code') return h(CodeBlock, { key, lang: block.lang, text: block.text, t })
        // A reply's own headings are never document headings: keep them one
        // step down so a single "#" cannot out-size the column's title.
        if (block.type === 'heading') return h('h' + Math.min(4, block.level + 1), { key, className: 'dsh-comfyui-md-heading', 'data-level': Math.min(4, block.level + 1) }, ...renderInline(parseInline(block.text)))
        if (block.type === 'hr') return h('hr', { key, className: 'dsh-comfyui-md-rule' })
        if (block.type === 'quote') {
          return h('blockquote', { key, className: 'dsh-comfyui-md-quote' },
            ...parseMarkdown(block.text).map((inner, innerIndex) => h('p', { key: 'q' + innerIndex, className: 'dsh-comfyui-md-quote-p' },
              ...renderInline(parseInline(inner.text ?? '')))))
        }
        if (block.type === 'list') {
          const items = block.details ?? block.items.map(item => ({ text: item }))
          const children = items.map((entry, itemIndex) => {
            const isTask = entry.checked !== undefined
            const bodyChildren = renderInline(parseInline(entry.text))
            if (Array.isArray(entry.sub) && entry.sub.length > 0) {
              bodyChildren.push(h('ul', { key: 'sub', className: 'dsh-comfyui-md-list dsh-comfyui-md-sublist' },
                ...entry.sub.map((subItem, subIndex) => h('li', { key: subIndex }, ...renderInline(parseInline(subItem))))))
            }
            const kids = []
            if (isTask) kids.push(h('span', { key: 'check', className: 'dsh-comfyui-md-check', 'aria-hidden': true }, entry.checked ? '✓' : ''))
            kids.push(h('span', { key: 'body', className: isTask ? 'dsh-comfyui-md-task-body' : undefined }, ...bodyChildren))
            return h('li', {
              key: itemIndex,
              className: isTask ? 'dsh-comfyui-md-task' : undefined,
              'data-checked': isTask ? String(entry.checked) : undefined,
            }, ...kids)
          })
          return h(block.ordered ? 'ol' : 'ul', { key, className: 'dsh-comfyui-md-list' }, ...children)
        }
        if (block.type === 'table') {
          const align = block.align ?? []
          const alignStyle = colIndex => align[colIndex] ? { textAlign: align[colIndex] } : undefined
          const headRow = h('tr', null, ...block.header.map((cell, cellIndex) =>
            h('th', { key: cellIndex, style: alignStyle(cellIndex) }, ...renderInline(parseInline(cell)))))
          const bodyRows = block.rows.map((row, rowIndex) =>
            h('tr', { key: rowIndex }, ...block.header.map((_, cellIndex) =>
              h('td', { key: cellIndex, style: alignStyle(cellIndex) }, ...renderInline(parseInline(row[cellIndex] ?? ''))))))
          return h('div', { key, className: 'dsh-comfyui-md-table-wrap' },
            h('table', { className: 'dsh-comfyui-md-table' }, h('thead', null, headRow), h('tbody', null, ...bodyRows)))
        }
        return h('p', { key, className: 'dsh-comfyui-md-p' }, ...renderInline(parseInline(block.text)))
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

    /** @typedef {import('../desk.js').DeskRow & { messageId?: string }} DockTranscriptRow */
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

    /** Same recommendation suffix the installed question card strips. */
    const QUESTION_RECOMMENDED = /\s*(?:\((?:recommended|推荐)\)|（(?:recommended|推荐)）)\s*$/iu

    /** @param {unknown} value @returns {value is Record<string, unknown>} */
    function questionRecord(value) {
      return value !== null && typeof value === 'object' && !Array.isArray(value)
    }

    /**
     * @param {unknown} raw - tool arguments, `{ questions }`, or the question array.
     * @returns {import('../desk.js').DeskQuestion[] | null} a batch the card can render.
     */
    function parseClientQuestions(raw) {
      let parsed = raw
      if (typeof raw === 'string') {
        try { parsed = JSON.parse(raw) } catch { return null }
      }
      const list = Array.isArray(parsed) ? parsed : (questionRecord(parsed) && Array.isArray(parsed.questions) ? parsed.questions : null)
      if (list === null || list.length === 0) return null
      /** @type {import('../desk.js').DeskQuestion[]} */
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
        /** @type {import('../desk.js').DeskQuestion} */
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
     * @returns {{ ok: true, answers: import('../desk.js').DeskAnswer[] } | { ok: false, code: 'INCOMPLETE' }}
     */
    function questionDraftBatch(questions, drafts) {
      if (!Array.isArray(questions) || !Array.isArray(drafts) || drafts.length !== questions.length) {
        return { ok: false, code: 'INCOMPLETE' }
      }
      /** @type {import('../desk.js').DeskAnswer[]} */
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
        /** @type {import('../desk.js').DeskAnswer} */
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
      /** @type {Map<string, import('../desk.js').DeskAnswer>} */
      const byId = new Map()
      if (Array.isArray(answers)) {
        for (const item of answers) {
          if (questionRecord(item) && typeof item.id === 'string') {
            byId.set(item.id, /** @type {import('../desk.js').DeskAnswer} */ (item))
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
     * @param {readonly import('../desk.js').DeskQuestion[]} questions
     * @param {unknown} parsed
     * @returns {import('../desk.js').DeskAnswer[] | null}
     */
    function questionAnswersMatching(questions, parsed) {
      if (!questionRecord(parsed) || !Array.isArray(parsed.answers) || parsed.answers.length !== questions.length) return null
      const ids = new Set(questions.map(question => question.id))
      const used = new Set()
      /** @type {import('../desk.js').DeskAnswer[]} */
      const answers = []
      for (const item of parsed.answers) {
        if (!questionRecord(item) || typeof item.id !== 'string' || !ids.has(item.id) || used.has(item.id)) return null
        if (!Array.isArray(item.selected) || !item.selected.every(value => typeof value === 'string')) return null
        if (item.custom !== undefined && typeof item.custom !== 'string') return null
        used.add(item.id)
        /** @type {import('../desk.js').DeskAnswer} */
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
     * One pending DSH approval interaction for this desk session.
     * Does not call delegate().
     * @param {any} interaction - one pending interaction from uiSession.
     * @param {string | null} sessionId - the desk session on screen.
     * @returns {any} the approval interaction, or null.
     */
    function approvalInteraction(interaction, sessionId) {
      if (!questionRecord(interaction) || sessionId === null || interaction.sessionId !== sessionId) return null
      if (interaction.kind !== 'approval') return null
      if (typeof interaction.answer !== 'function') return null
      if (interaction.answerable === false) return null
      if (typeof interaction.toolName !== 'string' || interaction.toolName === '') return null
      return interaction
    }

    /**
     * The tool row a live approval card belongs on.
     * @param {readonly any[]} rows - the rows on screen.
     * @param {any} approval - the published approval interaction.
     * @returns {any} the matching tool row, or null.
     */
    function approvalRowFor(rows, approval) {
      if (!Array.isArray(rows) || approval == null) return null
      if (typeof approval.callId !== 'string' || approval.callId === '') return null
      return rows.find(row => row?.role === 'tool' && typeof row.callId === 'string' && row.callId !== '' && row.callId === approval.callId) ?? null
    }

    /**
     * Whether cancelling a ComfyUI run should offer to stop a still-running assistant.
     * @param {boolean} cancelled
     * @param {boolean} assistantRunning
     * @returns {boolean}
     */
    function shouldOfferStopAssistant(cancelled, assistantRunning) {
      return cancelled === true && assistantRunning === true
    }

    /** @param {any} before @param {any} after @returns {boolean} */
    function confirmedInterrupt(before, after) {
      return before?.status === 'running' && before.cancel === 'busy' && !!before.promptId
        && after?.status === 'interrupted' && before.promptId === after.promptId
    }

    /**
     * A named call matches its id. A blocking card joins the latest unresolved
     * row whose question ids and text are the same.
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
          const images = dockImages(message.content)
          if (text === '' && !images.length) return
          row = { id: String(seq), role: isUser ? 'user' : 'assistant', text }
          if (images.length) row.images = images
          if (typeof rpcId === 'string') row.rpcId = rpcId
          if (isUser && typeof message.id === 'string') row.messageId = message.id
          if (!isUser && typeof data.usage?.outputTokens === 'number') row.tokens = data.usage.outputTokens
        } else if (event.type === 'tool/call') {
          const name = typeof data.name === 'string' && data.name.length > 0 ? data.name : 'tool'
          row = { id: String(seq), role: 'tool', name, text: name, status: 'running' }
          if (typeof data.callId === 'string' && data.callId !== '') row.callId = data.callId
          const args = toolDetail(data.arguments)
          if (args !== '' && !/^\{\s*\}$/u.test(args)) row.args = args
          if (name === 'ask_user_question') {
            const questions = parseClientQuestions(data.arguments)
            if (questions !== null) {
              row.questions = questions
              row.questionState = 'open'
              delete row.args
            }
          }
          if (typeof data.callId === 'string') calls.set(data.callId, row)
        } else if (event.type === 'tool/result') {
          const callId = data.toolCallId ?? data.message?.toolCallId ?? data.message?.source?.callId
          const call = calls.get(callId)
          if (call === undefined) return
          const result = toolDetail(dockText(data.message?.content) || data.error?.message || data.message?.error?.message || '')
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
     * @param {{ images: any[], sessionId: string | null, t: (key:string)=>string }} props - references and the desk session.
     * @returns {any} the pictures, or null before they arrive.
     */
    function DockImages({ images, sessionId, t }) {
      const [srcs, setSrcs] = useState(null)
      const [preview, setPreview] = useState(null)
      const [attempt, setAttempt] = useState(0)
      useEffect(() => {
        let cancelled = false
        const session = deskRemote('session')
        if (sessionId === null || session === null || typeof session.attachment !== 'function') { setSrcs([]); return undefined }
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
      }, [images, sessionId, attempt])
      if (srcs === null) return h('div', { className: 'dsh-comfyui-dock-meta', role: 'status' }, t('loading'))
      const shown = srcs.flatMap((src, index) => {
        if (!src) return []
        const name = images[index]?.name || `image-${index + 1}.${src.slice(11, src.indexOf(';'))}`
        return [h('figure', { key: index },
          h('button', { type: 'button', title: t('dockPreview'), 'aria-label': `${t('dockPreview')} · ${name}`, onClick: () => setPreview({ src, name }) },
            h('img', { className: 'dsh-comfyui-dock-image', src, alt: name, loading: 'lazy' })),
          h('a', { href: src, download: name }, t('download')))]
      })
      return h('div', { className: 'dsh-comfyui-dock-images' }, shown,
        shown.length < images.length ? h('button', { type: 'button', className: 'dsh-comfyui-dock-retry', onClick: () => { setSrcs(null); setAttempt(n => n + 1) } }, t('dockImageError'), ' · ', t('retry')) : null,
        preview ? h(MediaPreview, { ...preview, onClose: () => setPreview(null), t }) : null)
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
        h('button', { type: 'submit', className: 'dsh-comfyui-question-submit', 'data-action': 'submit', disabled: busy, 'aria-busy': busy ? 'true' : undefined }, t('questionSubmit'))),
      fault === '' ? null : h('p', { className: 'dsh-comfyui-question-fault', role: 'alert' }, fault))
    }

    /**
     * Inline or standalone approval card for a pending DSH tool approval.
     * @param {{ approval: any, args?: any, t: (key: string, params?: any) => string, resolveText?: (value: any) => string }} props
     * @returns {any}
     */
    function ApprovalCard({ approval, args = null, t, resolveText }) {
      const [state, setState] = useState('open')
      const [busy, setBusy] = useState(false)
      const [fault, setFault] = useState('')
      const lockRef = useRef(false)
      useEffect(() => {
        lockRef.current = false
        setState('open')
        setBusy(false)
        setFault('')
      }, [approval])
      if (approval == null) return null
      const resolveTitle = () => {
        const display = approval.displayReason
        if (typeof display === 'string' && display.trim() !== '') return display.trim()
        if (display != null && typeof display === 'object') {
          if (typeof resolveText === 'function') {
            try {
              const resolved = resolveText(display)
              if (typeof resolved === 'string' && resolved.trim() !== '') return resolved.trim()
            } catch {}
          }
          const fallback = display.zh ?? display.en
          if (typeof fallback === 'string' && fallback.trim() !== '') return fallback.trim()
        }
        if (typeof approval.reason === 'string' && approval.reason.trim() !== '') return approval.reason.trim()
        return t('approvalEscalation', { tool: approval.toolName }).replace('{{tool}}', () => approval.toolName)
      }
      const rawArgs = typeof args === 'string'
        ? args.trim()
        : args != null ? toolDetail(args) : ''
      const formattedArgs = rawArgs && !/^\{\s*\}$/u.test(rawArgs) ? prettyDetail(rawArgs) : ''
      const answerable = approval.answerable !== false
      const respond = async decision => {
        if (lockRef.current || state === 'sent' || approval.answerable === false) return
        lockRef.current = true
        setBusy(true)
        setFault('')
        try {
          await approval.answer(decision)
          setState('sent')
        } catch {
          lockRef.current = false
          setState('error')
          setFault(t('approvalUnavailable'))
        } finally {
          setBusy(false)
        }
      }
      return h('div', {
        className: 'dsh-comfyui-approval',
        role: 'group',
        'aria-live': 'assertive',
        'data-state': state,
        'data-call-id': typeof approval.callId === 'string' && approval.callId !== '' ? approval.callId : undefined,
      },
        h('div', { className: 'dsh-comfyui-approval-head' },
          h('strong', null, state === 'sent' ? t('approvalSent') : t('approvalTitle')),
          h('code', { className: 'dsh-comfyui-approval-tool', title: approval.toolName }, approval.toolName),
        ),
        h('p', { className: 'dsh-comfyui-approval-title' }, resolveTitle()),
        formattedArgs !== '' ? h('details', { className: 'dsh-comfyui-approval-args', open: true },
          h('summary', null, t('toolArgs')),
          h('pre', null, formattedArgs),
        ) : null,
        answerable && state !== 'sent' && h('p', { className: 'dsh-comfyui-approval-hint' }, t(formattedArgs ? 'approvalHint' : 'approvalNoArgs')),
        answerable && state !== 'sent' ? h('div', { className: 'dsh-comfyui-approval-actions' },
          h('button', {
            type: 'button',
            className: 'dsh-comfyui-button',
            'data-action': 'reject',
            disabled: busy,
            'aria-busy': busy ? 'true' : undefined,
            onClick: () => { void respond('rejected') },
          }, t('approvalReject')),
          h('button', {
            type: 'button',
            className: 'dsh-comfyui-button',
            'data-primary': 'true',
            'data-action': 'allow',
            disabled: busy,
            'aria-busy': busy ? 'true' : undefined,
            onClick: () => { void respond('allowed-once') },
          }, t('approvalAllow')),
        ) : null,
        fault !== '' ? h('p', { className: 'dsh-comfyui-approval-fault', role: 'alert' }, fault) : null,
      )
    }

    /** @param {{row: DockTranscriptRow, t: (key: string) => string, sessionId?: string | null, asked?: any, approval?: any, resolveText?: (value: any) => string}} props */
    function DockRow({ row, t, sessionId = null, asked = null, approval = null, resolveText = undefined }) {
      const [expanded, setExpanded] = useState(false)
      const [preview, setPreview] = useState(null)
      const images = row.images?.length ? h(DockImages, { images: row.images, sessionId, t }) : null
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
        const info = describeTool(row, t)
        const status = t(info.status === 'error' ? 'toolFailed' : info.status === 'done' ? 'toolDone' : 'toolRunning')
        const timing = typeof row.durationMs === 'number' ? formatDuration(row.durationMs) : ''
        return h("div", { className: "dsh-comfyui-dock-row", "data-role": "tool" },
          h("div", { className: "dsh-comfyui-dock-card", "data-status": info.status },
            h("button", {
              type: "button",
              className: "dsh-comfyui-dock-card-head",
              title: `${info.label} · ${status} · ${t('dockDetails')}`,
              "aria-expanded": expanded,
              onClick: () => setExpanded(value => !value),
            },
              h('span', { className: 'dsh-comfyui-dock-card-mark', 'aria-hidden': true }, icon(expanded ? 'down' : 'right', 14)),
              h('span', { className: 'dsh-comfyui-dock-card-name' }, info.label),
              h('span', { className: 'dsh-comfyui-dock-card-status', 'aria-label': status }, info.status === 'running' ? status : timing),
            ),
            images,
            info.changes.length ? h('div', { className: 'dsh-comfyui-dock-diff' }, t('dockOverrides'),
              info.changes.slice(0, expanded ? undefined : 3).map((change, index) => h('div', { key: index },
                h('code', null, `#${change.nodeId} ${change.field}`), ' ', h('del', null, JSON.stringify(change.from)), ' → ', h('ins', null, JSON.stringify(change.to))))) : null,
            expanded
              ? h("div", { className: "dsh-comfyui-dock-card-body" },
                h('div', { className: 'dsh-comfyui-dock-card-block' }, h('span', { className: 'dsh-comfyui-dock-card-label' }, t('dockTool')), ' ', h('code', null, row.name ?? row.text), ' · ', status),
                typeof row.args === "string"
                  ? h("div", { className: "dsh-comfyui-dock-card-block" },
                    h("span", { className: "dsh-comfyui-dock-card-label" }, t("toolArgs")),
                    h("pre", { className: "dsh-comfyui-dock-card-pre" }, prettyDetail(row.args)))
                  : null,
                typeof row.result === "string"
                  ? h("div", { className: "dsh-comfyui-dock-card-block" },
                    h("span", { className: "dsh-comfyui-dock-card-label" }, t(info.status === 'error' ? 'dockError' : 'toolResult')),
                    h("pre", { className: "dsh-comfyui-dock-card-pre" }, prettyDetail(row.result)))
                  : null)
              : null,
          ),
          approval && typeof row.callId === 'string' && row.callId === approval.callId
            ? h(ApprovalCard, { key: approval.key, approval, args: row.args ?? approval.args ?? approval.arguments ?? null, t, resolveText })
            : null)
      }
      const stamp = typeof row.at === "number" ? formatClock(row.at) : ""
      const tokens = typeof row.tokens === "number" ? t("tokens").replace("{{count}}", String(row.tokens)) : ""
      return h("div", { className: "dsh-comfyui-dock-row", "data-role": row.role, 'data-status': row.status },
        h('div', { className: 'dsh-comfyui-dock-msg', onClick: event => {
          const image = event.target
          if (image.matches?.('img.dsh-comfyui-md-image')) setPreview({ src: image.src, name: image.alt })
        } }, row.text ? renderMarkdown(row.text, t, row.role === 'user') : null, images),
        preview ? h(MediaPreview, { ...preview, onClose: () => setPreview(null), t }) : null,
        h("div", { className: "dsh-comfyui-dock-meta" },
          stamp.length > 0 ? h("span", null, stamp) : null,
          tokens.length > 0 ? h("span", null, tokens) : null,
          row.status === 'queued' ? h('span', null, t('assistantQueued')) : null,
          row.status === 'sending' ? h('span', null, t('assistantSending')) : null,
          row.role === "assistant" && row.status !== 'streaming' ? h(CopyRow, { text: row.text, t }) : null))
    }

    // Committed rows keep their identity across stream frames. Re-render only
    // the live message, a changed receipt or a question with a new snapshot.
    const TranscriptRow = typeof React.memo === 'function' ? React.memo(DockRow) : DockRow

    /** Some IMEs end composition just before the confirming keydown.
     * @param {{isComposing?: boolean, keyCode?: number}} event @returns {boolean} */
    function isComposingKey(event) {
      return event.isComposing === true || event.keyCode === 229
    }

    /**
     * The session's composer. A line is admitted to the desk session, not answered here.
     * @param {{ t: (key: string) => string, sessionId: string | null, open: boolean, floating: boolean, width: number | undefined, carry: { text: string, message: string } | null, draftRef: { current: ((text: string) => void) | null }, panelDirtyRef: { current: (() => boolean) | null }, panelSessionRef: { current: { prepareNew?: () => Promise<true | false | null>, abortNew?: () => Promise<void> } | null } | null, followRef: {current: ((id: string) => boolean) | null}, onSession: (sessionId: string, carry?: { text: string, message: string }) => void, onClose?: () => void, onApprovalChange: (pending: boolean) => void, assistantRef?: { current: { running: boolean, stop: (() => Promise<void>) | null } | null } | null, interruptHint?: boolean, onDismissInterruptHint?: () => void }} props - the dock's session and layout controls.
     * @returns {any} the column.
     */
    function AssistantDock({ t, sessionId, open, floating, width, carry, onSession, onClose, draftRef, panelDirtyRef, panelSessionRef, followRef, assistantRef, onApprovalChange, interruptHint = false, onDismissInterruptHint }) {
      /** @type {[DockView, (view: DockView) => void]} */
      const [view, setView] = useState(() => dockView(createDockHistory().read(), null, false))
      /** @type {[DockSubmission[], (update: (items: DockSubmission[]) => DockSubmission[]) => void]} */
      const [pending, setPending] = useState([])
      const [draft, setDraft] = useState(carry?.text ?? '')
      const [attachment, setAttachment] = useState(null)
      const [attaching, setAttaching] = useState(false)
      const [stopping, setStopping] = useState(false)
      const [canStop, setCanStop] = useState(false)
      const contentRef = useRef(null)
      const following = useRef(true)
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
      const [approvalLive, setApprovalLive] = useState(null)
      useEffect(() => { onApprovalChange?.(approvalLive != null) }, [approvalLive, onApprovalChange])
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
          const entry = questionEntry(typeof map?.get === 'function' ? map.get(sessionId) : null)
          setQuestionLive(questionInteraction(entry, sessionId))
          setApprovalLive(approvalInteraction(entry, sessionId))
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
          if (draft.trim() || attachment || attaching || panelDirtyRef.current?.()) {
            setOtherSession(id)
            return false
          }
          onSession(id)
          return true
        }
        return () => { followRef.current = null }
      }, [busy, draft, attachment, attaching, followRef, onSession, panelDirtyRef, sessionId])
      if (boundSession !== sessionId) {
        const previous = boundSession
        setOtherSession(null)
        setBoundSession(sessionId)
        epoch.current += 1
        held.current = { model: null, preset: null }
        setAttaching(false)
        setStopping(false)
        setOptions(null)
        setNote(null)
        setQuestionLive(null)
        setApprovalLive(null)
        following.current = true
        if (previous !== null) {
          setAttachment(null)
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
      const thinking = !view.reconnecting && view.running && questionLive == null && approvalLive == null
      const workingTool = view.rows.at(-1)?.status === 'running'
      useEffect(() => {
        if (view.running) setCanStop(typeof deskRemote('session')?.cancel === 'function')
        else setCanStop(false)
      }, [view.running, sessionId, open, view.reconnecting])
      useLayoutEffect(() => {
        const log = logRef.current
        if (!log || !open || !stick) return undefined
        const followBottom = () => { if (following.current) log.scrollTop = log.scrollHeight }
        followBottom()
        if (typeof ResizeObserver === 'undefined') return undefined
        const observer = new ResizeObserver(followBottom)
        observer.observe(log)
        observer.observe(contentRef.current)
        return () => observer.disconnect()
      }, [open, stick, sessionId])
      useLayoutEffect(() => {
        const log = logRef.current
        if (log && following.current) log.scrollTop = log.scrollHeight
      }, [view, pending, questionLive, approvalLive])
      useLayoutEffect(() => {
        if (open && approvalLive) logRef.current?.querySelector('.dsh-comfyui-approval')?.scrollIntoView({ block: 'nearest' })
      }, [open, approvalLive])
      const onScroll = event => {
        const log = event.currentTarget
        following.current = log.scrollHeight - log.scrollTop - log.clientHeight < 24
        setStick(following.current)
      }
      const jumpToLatest = () => {
        const log = logRef.current
        following.current = true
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
            setDraft(value => value || message)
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
        following.current = true
        setStick(true)
        setPending(current => [...current, { id, text: message, accepted: false }])
        if (!retry) { setDraft(''); setAttachment(null) }
        else setDraft(value => value.trim() === message ? '' : value)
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
        const generation = epoch.current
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
        if (generation !== epoch.current) return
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
            const selected = result?.ok === true ? (result.value?.selected ?? { provider, model }) : null
            if (selected !== null && typeof selected.provider === 'string') {
              held.current.model = selected
              setOptions(current => current === null ? current : { ...current, model: selected, modelFailed: false })
            }
            finishOption(result, keepMenuOpen ? 'stay' : 'menu')
          })
          .finally(() => setMenuBusy(false))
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
      const currentEffortId = () => {
        const entry = selectedModelEntry()
        return options?.model?.reasoningEffort ?? entry?.reasoning?.defaultEffort
      }
      const chooseEffort = effortId => {
        if (options?.model == null) return
        chooseModel(options.model.provider, options.model.model, effortId, true)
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
          const efforts = effortChoices()
          if (efforts.length > 0) {
            const activeEffort = currentEffortId()
            rows.push(h('div', { key: 'effort-box', className: 'dsh-comfyui-effort-section' },
              h('div', { className: 'dsh-comfyui-effort-head' },
                h('span', { className: 'dsh-comfyui-dock-menu-head' }, t('effort')),
                h('span', { className: 'dsh-comfyui-effort-current' },
                  effortLabel(activeEffort ?? '', efforts.find(item => item.id === activeEffort)?.label, t)),
              ),
              h('div', { className: 'dsh-comfyui-effort-segments', role: 'radiogroup', 'aria-label': t('effort') },
                efforts.map(item => h('button', {
                  key: item.id ?? 'default',
                  type: 'button',
                  role: 'radio',
                  className: 'dsh-comfyui-effort-option',
                  'aria-checked': activeEffort === item.id ? 'true' : 'false',
                  'data-active': activeEffort === item.id,
                  title: item.id === undefined ? t('effortDefault') : item.label,
                  disabled: menuBusy,
                  onClick: () => chooseEffort(item.id),
                }, item.label)),
              ),
            ))
          }
          rows.push(h('p', { key: 'models-head', className: 'dsh-comfyui-dock-menu-head' }, t('model')))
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
        if (attaching || busy) return
        if (attachment && draft.trimStart().startsWith('/')) { setError({ message: t('dockCommandFile'), text: '' }); return }
        const line = [draft.trim(), attachment?.body].filter(Boolean).join('\n\n')
        if (line.length > 4000) { setError({ message: t('dockLimit'), text: '' }); return }
        void admit(line, error?.text === line ? { requestId: error.requestId } : {})
      }
      /** @param {File} file */
      const attach = async file => {
        if (!file || attaching || busy) return
        const generation = epoch.current
        setAttaching(true)
        try {
          if (!/\.(?:txt|md|json)$/iu.test(file.name)) throw new Error(t('dockAttachmentError'))
          if (file.size > 16000) throw new Error(t('dockLimit'))
          const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
          if (!text.trim() || text.includes('\0')) throw new Error(t('dockAttachmentError'))
          const fence = '`'.repeat(Math.max(3, ...Array.from(text.matchAll(/`+/gu), match => match[0].length + 1)))
          const body = `[${file.name.replace(/[\r\n]/gu, ' ')}]\n${fence}\n${text}\n${fence}`
          if (body.length > 4000) throw new Error(t('dockLimit'))
          if (generation !== epoch.current) return
          setAttachment({ name: file.name, body })
          setError(null)
          inputRef.current?.focus()
        } catch (reason) {
          if (generation === epoch.current) setError({ message: reason instanceof Error && reason.message === t('dockLimit') ? reason.message : t('dockAttachmentError'), text: '' })
        } finally { if (generation === epoch.current) setAttaching(false) }
      }
      const stopResponse = async () => {
        if (!sessionId || stopping) return
        const generation = epoch.current
        setStopping(true)
        const reply = await remoteCall(() => deskRemote('session')?.cancel({ sessionId }))
        if (generation !== epoch.current) return
        setStopping(false)
        if (reply?.ok !== true) setNote({ tone: 'error', text: reply?.error?.message || t('dockStopFailed') })
        void follow.current?.refresh()
      }
      if (assistantRef) assistantRef.current = { running: view.running === true, stop: stopResponse }
      useEffect(() => {
        if (interruptHint && !view.running) onDismissInterruptHint?.()
      }, [interruptHint, view.running, onDismissInterruptHint])
      const startNew = () => {
        if (busy) return
        if ((draft.trim() || attachment || attaching || panelDirtyRef.current?.()) && !window.confirm(t('assistantNewConfirm'))) return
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
      const badge = view.reconnecting ? 'assistantReconnecting' : approvalLive != null ? 'approvalOpen' : waiting ? 'questionOpen' : thinking ? 'assistantWorking' : view.queue.length > 0 ? 'assistantQueued' : null
      // The `/` menu is a leading-token trigger, the way the native composer's
      // is: it belongs to the command name being typed and closes when the
      // reader types past it into the argument.
      const leading = draft.trimStart()
      const slashQuery = leading.startsWith('/') && !/^\/\S*\s/u.test(leading) ? leading.slice(1) : null
      const slashOpen = slashQuery !== null && !slashDismissed && !attachment
      const title = (!view.truncated && view.rows.find(row => row.role === 'user' && row.text)?.text.split('\n')[0].slice(0, 100)) || t('assistant')
      const askedRow = questionRowFor(shown, questionLive)
      const approvalRow = approvalRowFor(shown, approvalLive)
      const resolveLocaleText = typeof deskCtx?.locale?.resolveText === 'function'
        ? value => deskCtx.locale.resolveText(value)
        : undefined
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
            h('strong', { title, 'aria-label': `${t('assistant')} · ${title}` }, title),
            badge === null ? null : h('span', { className: 'dsh-comfyui-dock-badge', role: 'status' }, t(badge)),
          ),
          h('button', {
            type: 'button',
            className: 'dsh-comfyui-button dsh-comfyui-dock-new',
            disabled: busy || sessionId === null,
            onClick: startNew,
          }, t('assistantNew')),
          floating && h('button', {
            type: 'button',
            className: 'dsh-comfyui-button dsh-comfyui-dock-close',
            'aria-label': t('close'),
            title: t('close'),
            onClick: onClose,
          }, icon('clear', 16)),
        ),
        open ? h('div', { className: 'dsh-comfyui-dock-log', ref: logRef, onScroll, tabIndex: 0, 'aria-label': t('assistant') },
          h('div', { ref: contentRef, className: 'dsh-comfyui-dock-content' },
          !shown.length && !badge ? h('p', { className: 'dsh-comfyui-dock-empty' }, t('dockEmpty')) : null,
          view.truncated && shown.length > 0
            ? h('p', { className: 'dsh-comfyui-dock-truncated' }, t('truncated'))
            : null,
          shown.map(row => h(TranscriptRow, {
            key: `${sessionId}:${row.id}`, row, t, sessionId,
            asked: askedRow?.id === row.id ? questionLive : null,
            approval: approvalRow?.id === row.id ? approvalLive : null,
            resolveText: approvalRow?.id === row.id ? resolveLocaleText : undefined,
            questionTick: askedRow?.id === row.id ? questionTick : 0,
          })),
          questionLive && askedRow == null
            ? h(QuestionCard, {
              key: questionLive.key ?? questionLive.callId ?? 'live-question',
              questions: questionLive.questions,
              state: questionLive.snapshot?.().state === 'continued' ? 'continued' : 'open',
              callId: questionLive.callId ?? null,
              sessionId, asked: questionLive, t,
            })
            : null,
          approvalLive && approvalRow == null
            ? h(ApprovalCard, {
              key: approvalLive.key ?? approvalLive.callId ?? 'live-approval',
              approval: approvalLive,
              args: approvalLive.args ?? approvalLive.arguments ?? null,
              t,
              resolveText: resolveLocaleText,
            })
            : null,
          thinking && !workingTool && view.live === '' ? h('div', { className: 'dsh-comfyui-dock-row', 'data-role': 'assistant', 'data-thinking': 'true' },
            h('div', { className: 'dsh-comfyui-thinking' },
              h('span', { className: 'dsh-comfyui-thinking-dot' }),
              h('span', { className: 'dsh-comfyui-thinking-dot' }),
              h('span', { className: 'dsh-comfyui-thinking-dot' }),
              h('span', { className: 'dsh-comfyui-thinking-label' }, t('assistantThinking')))) : null,
        )) : null,
        open ? h('button', {
          type: 'button',
          className: 'dsh-comfyui-dock-jump',
          hidden: stick || shown.length === 0,
          onClick: jumpToLatest,
        }, t('assistantJump')) : null,
        open && interruptHint ? h('div', { className: 'dsh-comfyui-dock-note dsh-comfyui-dock-interrupt', role: 'status' },
          h('span', null, t('runInterruptedAssistantRunning')),
          h('div', { className: 'dsh-comfyui-dock-interrupt-actions' },
            canStop ? libraryButton(t('stopAssistantToo'), () => { onDismissInterruptHint?.(); void stopResponse() }, stopping) : null,
            h('button', { type: 'button', className: 'dsh-comfyui-dock-action', 'aria-label': t('dockDismiss'), onClick: () => onDismissInterruptHint?.() }, icon('clear', 14)),
          ),
        ) : null,
        open && otherSession && h('div', { className: 'dsh-comfyui-dock-note', role: 'status' },
          t('assistantOtherSession'), ' ', libraryButton(t('assistantSwitch'), () => {
            if (window.confirm(t('assistantSwitchConfirm'))) onSession(otherSession)
          }, busy)),
        open && note !== null
          ? h('div', { className: 'dsh-comfyui-dock-note', 'data-tone': note.tone }, note.text)
          : null,
        open && displayedError !== null ? h('div', { className: 'dsh-comfyui-dock-error', role: 'alert' },
          h('span', { className: 'dsh-comfyui-dock-error-text' }, displayedError.message),
          h('button', { type: 'button', className: 'dsh-comfyui-dock-action', 'aria-label': t('dockDismiss'), onClick: () => setError(null) }, icon('clear', 14)),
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
            title: effortChoices().length > 0 ? `${options.model.model} · ${effortLabel(currentEffortId(), undefined, t)}` : undefined,
            onClick: () => { setOptions(null); void loadOptions(); setMenu('model') },
          }, typeof options?.model?.model === 'string'
            ? (effortChoices().length > 0
              ? `${options.model.model} · ${effortLabel(currentEffortId(), undefined, t)}`
              : options.model.model)
            : t('model')),
        ) : null,
        open && attachment ? h('div', { className: 'dsh-comfyui-dock-file' }, h('span', null, attachment.name),
          h('button', { type: 'button', 'aria-label': t('dockRemove'), className: 'dsh-comfyui-dock-action', onClick: () => setAttachment(null) }, icon('clear', 14))) : null,
        open ? h('form', { className: 'dsh-comfyui-dock-form', onSubmit: send },
          h('textarea', {
            ref: inputRef,
            title: t('dockSendHint'),
            className: 'dsh-comfyui-dock-input',
            rows: 1,
            value: draft,
            placeholder: t('assistantPlaceholder'),
            'aria-label': t('assistantPlaceholder'),
            onPaste: event => {
              const pasted = event.clipboardData?.files?.[0]
                ?? [...(event.clipboardData?.items ?? [])].find(item => item.kind === 'file')?.getAsFile()
              if (!pasted) return
              event.preventDefault()
              void attach(pasted)
            },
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
          canStop && view.running && !draft.trim() && !attachment ? h('button', {
            type: 'button', className: 'dsh-comfyui-send', 'data-stop': true, disabled: stopping,
            onClick: stopResponse, title: t('dockStop'), 'aria-label': t('dockStop'),
          }, icon('stop', 16)) : h('button', {
            className: 'dsh-comfyui-send',
            type: 'submit',
            disabled: busy || attaching || (!draft.trim() && !attachment),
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
      const assistantRef = useRef({ running: false, stop: null })
      const [approvalPending, setApprovalPending] = useState(false)
      const [interruptHint, setInterruptHint] = useState(false)
      const dismissInterruptHint = useCallback(() => setInterruptHint(false), [])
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
      function closeCompactAssistant() {
        setCompactOpen(false)
        // Restore focus after React removes inert from the underlying page.
        requestAnimationFrame(() => {
          const target = opener.current?.isConnected ? opener.current : deskRef.current?.querySelector('.dsh-comfyui-assistant-toggle')
          target?.focus({ preventScroll: true })
        })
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
        setInterruptHint(false)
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
          closeCompactAssistant()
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
          : h(ComfyPanel, { sessionId, t: deskT, compact, assistantOpen: open, approvalPending, onToggleAssistant: toggleAssistant, panelDirtyRef, panelSessionRef, onSession,
            onRunCancelled: () => {
              if (shouldOfferStopAssistant(true, assistantRef.current?.running === true)) setInterruptHint(true)
            },
            onDraft: text => {
              if (!open) toggleAssistant()
              draftRef.current?.(text)
            },
          }),
        compact && open ? h('div', {
          className: 'dsh-comfyui-scrim',
          'aria-hidden': 'true',
          onClick: closeCompactAssistant,
        }) : null,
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
          draftRef, panelDirtyRef, panelSessionRef, followRef, assistantRef, interruptHint, onApprovalChange: setApprovalPending,
          onDismissInterruptHint: dismissInterruptHint,
          t: deskT,
          sessionId,
          open,
          floating: compact && open,
          width: split ? width : undefined,
          carry,
          onSession,
          onClose: closeCompactAssistant,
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
      __ops: { confirmedInterrupt, createEditorAdapter, getCapabilities, unacceptedReceipts, flushCommandReceipts, dependencyDraft, openLibraryCopy, openCheckedWorkflow, applyOperation, applyEdits, executeOperations, finalizeEditorState, synchronizeResult, restoreEditSnapshot, liveGraphSignature, activeTabIdFromApp, assertEditTarget, WorkflowChangedError, AtomicSnapshotUnavailableError, EditBatchError, captureGraph, applyWorkflowGraph, loadWorkflow, switchTab, closeTab, readTabs, tabLabel, coerceWidgetValue, frontendClientId, panelApp, workflowNameFromEditor, bindWorkflowLabel, mapApiEvent, offerRelayEvent, relayEditorEvents, readPreview, progressSummary, applyRunEvent, runLabel, cancelLabel, TopBar, RunSummary, barPlan, overlayPlan, serviceForm, servicePollMs, shouldReloadEditor, StageOverlay, projectGraph, fitCanvas, frameLoadedGraph, viewShowsAll, describeOperation, en, zh, createSync, parseMarkdown, parseInline, renderInline, renderMarkdown, modelEffortChoices, resolveProjectedModel, commandOutcome, AssistantDock, DockRow, commandSections, slashMenu, watchDesk, dockWidthBounds, hasUnsavedWorkflow, isComposingKey, blankWorkflowGraph, openBlankTab, adoptSessionCanvas, sessionCanvasAction, liveNodeCount, QuestionCard, questionFeed, questionEntry, questionDraftBatch, dockRowsFromRecords, questionRowFor, ApprovalCard, approvalInteraction, approvalRowFor, shouldOfferStopAssistant, questionInteraction, refreshNodeDefs, isUntouchedBlank },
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
