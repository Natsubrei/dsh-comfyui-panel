# dsh-comfyui-panel

![dsh-comfyui-panel 分享图：ComfyUI 画布与助手栏](https://raw.githubusercontent.com/Natsubrei/dsh-comfyui-panel/main/docs/social-preview.png)

[简体中文](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/README.md) · [English](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/README_en.md)

[![npm version](https://img.shields.io/npm/v/dsh-comfyui-panel)](https://www.npmjs.com/package/dsh-comfyui-panel)
[![GitHub stars](https://img.shields.io/github/stars/Natsubrei/dsh-comfyui-panel?style=social)](https://github.com/Natsubrei/dsh-comfyui-panel)
[![test](https://github.com/Natsubrei/dsh-comfyui-panel/actions/workflows/test.yml/badge.svg)](https://github.com/Natsubrei/dsh-comfyui-panel/actions/workflows/test.yml)
[![license](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

在 DeepSeek Harness（DSH）里打开 ComfyUI，边看画布边和助手对话。你可以让助手解释节点、调整参数、检查缺少的模型，或运行当前工作流并把结果发到对话里。

![ComfyUI 画布上的 DeepSeek 角色表情工作流，右侧是助手栏](https://raw.githubusercontent.com/Natsubrei/dsh-comfyui-panel/main/docs/panel.png)

## 安装

插件需要连接已有的 ComfyUI 服务。如果还没装 ComfyUI，请先看[官方安装指南](https://docs.comfy.org/installation)。本版插件支持 DSH `>=0.1.2-alpha.4 <0.4.0-0`。用 npm 安装 DSH 时，请按对应版本的 `engines.node` 选择 Node.js，再运行 `npm i -g @deepseek-ai/dsh`。

在 DSH 网页版或桌面版左侧栏打开 **插件 → 添加插件 → 安装第三方插件**，输入 `dsh-comfyui-panel` 并安装。

也可以用 CLI 安装到 `web` profile。如果 DSH 已经在运行，安装完成后请重启 DSH 并刷新浏览器。

```bash
dsh plugin --profile web add dsh-comfyui-panel
```

如果想从插件市场安装，在 **插件 → 实验性插件** 中启用 `@deepseek-ai/dsh-experimental-plugin-market-bundle`，再到 **发现 → 添加索引源** 填入以下地址。

```text
https://raw.githubusercontent.com/Natsubrei/dsh-comfyui-panel/main/market/index.json
```

## 快速上手

1. 从 DSH 左侧栏打开 **ComfyUI**。默认连接 `http://127.0.0.1:8188`。顶栏显示 **服务在线** 或 **外部运行** 时就可以使用了。
2. 如果本机 ComfyUI 还没启动，打开 **设置**，填入 ComfyUI 目录，点 **检测目录**，再点 **保存并启动**。已保存目录时，直接在画布上点 **启动**。使用其他端口或远程服务时，先[更改连接地址](#更改连接地址)。
3. 在 **工作流** 中选一个文件，点 **预检 → 打开工作流**。如果手上有工作流文件，点 **导入 JSON / ZIP**，检查后选 **作为草稿打开**。
4. 工作流同步后，在 **助手** 的空会话里点 **解释这个工作流** 或 **检查缺少的依赖**，核对草稿再发送。如果用的是图中的工作流，还可以试试「把提示词里的角色动作改成比心，运行一次，把结果发给我」。

点顶栏的工作流名称可查看节点数、工作流版本和上次同步时间。切换页面时，画布会保留当前视角和编辑内容。按 Esc 返回画布。如果正在预检或填写文件名，第一次按 Esc 会先退出当前操作。面板跟随 DSH 主题，画布配色在 ComfyUI 里单独设置。

## 使用助手

点顶栏右侧的助手图标可以展开或收起对话。宽屏下拖动助手栏左边缘可调整宽度，也可以用 Tab 选中分隔线后按左右方向键。窄屏下助手默认收起，展开后按 Esc 可先关菜单，再收起助手。

空会话里的建议会随画布变化。连不上服务时可以请助手排查连接，画布为空时可以请它推荐已保存的工作流。画布上已有节点时，可以先了解工作流、检查依赖或找一个参数试调。点建议只填入草稿，开始输入后建议会收起。

- 按 **Enter** 发送消息，Shift+Enter 换行。助手正在执行时，**Enter** 按 DSH 的“忙碌时发送”设置处理（默认排队，另一种是插话），**Ctrl/Cmd+Enter** 反向处理。输入框为空且有待排队消息时，按 **Ctrl/Cmd+Enter** 会把全部排队消息改为插话。发送按钮会随状态显示 **发送消息**、**排队发送** 或 **插话发送**。也可以粘贴一个 UTF-8 编码的 `.txt`、`.md` 或 `.json` 文件。消息和附件合计最多 4,000 个字符。图片请到 **输入** 页上传。
- 点输入框上方的模型标签打开 **模型与推理等级** 菜单：点 **模型** 或 **推理等级** 进入对应列表，模型超过四个时可按名称搜索；等级名称使用模型目录里的原始名称（如 Off、Low、High、Max 或 Default）。点权限标签可单独切换权限，启用 `danger-full-access` 时需要再次确认。
- 助手栏按 DSH 的窗口显示最近对话（上限 500 条消息，至少 50 条且至少 2 轮）。更早的记录点顶部的 **加载更早** 向前翻页，已加载的记录会保留。思考、上下文注入和跨会话召回显示为可折叠的独立行；工具调用的参数和结果展开后完整显示（单条最多 64,000 字符）。
- 助手图标上出现小圆点时，有工具调用等你审批。展开助手，核对工具和参数后选 **允许本次** 或 **拒绝**。
- 顶栏的运行进度条只显示属于当前对话的任务。点 **取消** 由 Host 核对任务归属后取消该 ComfyUI 任务，不会中断其他会话正在运行的任务。ComfyUI 确认中断后，如果助手仍在执行操作，可在提示中点 **同时停止助手**。
- 点 **新建会话** 只新建对话，当前画布标签保持不变。切换不同对话时，所有对话都围绕你眼前这张画布工作；想换画布时自己切换或打开工作流即可。输入框里有未发送的文字或附件时，面板会先请你确认，确认后一并清空。

在输入框里键入 `/` 查看当前会话可用的命令。用上下方向键选择，按 Enter 确认，按 Esc 关闭菜单。需要参数的命令会先填入输入框，其他命令会立即执行。

![在助手输入框中键入斜杠后显示的命令菜单](https://raw.githubusercontent.com/Natsubrei/dsh-comfyui-panel/main/docs/commands.png)

## 工作流与发现

在 **工作流** 页可以浏览 ComfyUI 用户目录下的 `workflows/` 文件夹。点 **保存当前画布**，输入名称，再点 **保存为新文件**。名称可以包含子目录，例如 `风景/黄昏`。如果文件已存在，面板会请你换个名称。使用同一目录的其他会话也能打开保存的工作流。

### 检查依赖

点文件旁的 **预检**，或点 **检查当前画布** 检查正在编辑的工作流。面板会核对节点类型、受支持的加载器所用的模型，以及 `LoadImage` 和 `LoadImageMask` 引用的输入图片。缺少依赖时，可以查看可用的替代项。点 **询问助手** 会把问题填入消息草稿，你可以修改后再发送。

只有输入目录顶层的图片能直接核对。子目录、输出目录、临时目录中的图片和 `LoadImageOutput` 引用的文件会标为 **未能确认**。预检不会安装节点、下载模型或运行工作流。即使没有缺失项，运行时也可能遇到显存不足等问题。

![当前画布的预检结果，下面可以输入新文件名并保存副本](https://raw.githubusercontent.com/Natsubrei/dsh-comfyui-panel/main/docs/library.png)

### 打开文件或副本

- 如果文件已经打开，点 **打开工作流** 会切回原标签，保留未保存的修改。如果文件在预检后发生变化，请核对更新后的结果，再点一次打开。
- 想在新标签里单独编辑，点 **打开副本**。从电脑导入或从 Civitai 下载的工作流还没保存时，可以选 **作为草稿打开**。
- 打开工作流时，面板会先尝试刷新节点定义，以识别刚添加的模型和输入图片。之前的空白草稿会自动关闭。如果你在刷新期间开始编辑，草稿会保留。

### 搜索 Civitai 或导入本地文件

打开 **发现** 默认按 Civitai 本周下载量排序。可以切换到今日、本月、本年或全部时间，按评分或发布时间排序，也可以输入关键词（如 `upscale`）搜索。

点卡片上的作者介绍可阅读全文。切到 **模型** 核对依赖后再回来，筛选条件、搜索结果和滚动位置都会保留。

点 **预检** 下载并检查工作流。遇到需要登录的文件，可以点 **打开原页** 登录下载，再点 **导入本地文件**。也可以在启动 DSH 前设置 `CIVITAI_API_KEY`，让面板直接下载。请在运行前检查第三方工作流。

**工作流** 页支持 **导入 JSON / ZIP**；**发现** 页遇到需要登录下载的文件时，提示框里也提供 **导入本地文件**。请选择 ComfyUI 画布工作流，API prompt 缺少还原画布所需的信息。ZIP 中有多个工作流时可以切换文件。上传或下载的文件最大为 12 MB，解压后的 JSON 合计也不能超过 12 MB。较大的压缩包可以在本地解压，再单独导入 JSON。

## 输入、输出和模型

- **输入** 列出 `LoadImage` 可用的顶层 PNG、JPEG 和 WebP 图片。单张上传上限为 20 MiB。如果新图不符合当前筛选条件，点 **查看新图** 清除筛选。点缩略图可放大，点 **添加到画布** 会新增一个 `LoadImage` 节点并返回画布。
- **模型** 可以按分类和文件名查找已安装的模型。悬停模型行后点右侧的复制图标，即可复制模型相对路径。分类为空时，检查服务所在机器的 `models/<分类>` 目录。
- **输出** 可查看当前会话最近 10 次运行。用下拉列表切换记录，点 **跟随最新运行** 回到最新结果。每页最多显示 8 个文件，可按文件名筛选当前页。还可以下载原文件、把 PNG、JPEG 或 WebP 图片 **复制到输入**，或在运行失败时查看出错节点和原因。

点顶栏的 **运行失败** 可直接查看对应记录，再点 **请助手排查失败原因**。想讨论某张结果图时，放大 PNG、JPEG 或 WebP 图片，点 **询问这张图**。这两个操作会把选中的运行或图片标识追加到草稿，发送后助手可据此查询详情。图片分析需要支持看图的模型。

**删除文件** 仅在面板启动了本机 ComfyUI、目录可确认且配置已生效时可用。只能删除输入或输出目录顶层支持的媒体文件。确认后文件将永久删除，无法撤销。

![输出页显示生成的 DeepSeek 角色表情图，可下载原图或复制到输入目录](https://raw.githubusercontent.com/Natsubrei/dsh-comfyui-panel/main/docs/latest-run.png)

## 设置

**当前连接** 显示服务地址和管理方式。面板能直接启停使用 HTTP 的本机服务。远程服务、HTTPS 或带路径前缀的代理会显示 **仅连接**，请在服务所在的机器上启停。看到 **外部运行** 时，请回到原来的启动位置停止服务。

### 启动本机服务

在 **启动配置** 里填写 DSH 所在机器上包含 `main.py` 的目录。Windows 便携版可以填解压后的外层目录。点 **检测目录** 可查看将使用的 Python 命令，这一步不会启动 Python。勾选 **随 DSH 启动** 可以让 ComfyUI 自动启动。

展开 **输入、输出与 CPU 选项** 可指定输入和输出目录的绝对路径，留空则用 ComfyUI 默认目录。保存后，下次通过面板启动时生效。由面板管理的服务可以点 **重启并应用**。重启会中断所有用户正在执行的任务并重新加载画布，请先保存工作。

- 启动失败时，先查看画布或设置页的错误信息和日志路径。如果启动超时但进程还在运行，可以继续等，或先停止再重试。
- 遇到 `Torch not compiled with CUDA enabled` 时，可先勾选 **CPU 模式**（`--cpu`），但生成图片会慢很多。要使用 GPU，请在 ComfyUI 的 Python 环境中安装适配显卡的 PyTorch，再关闭 CPU 模式。NVIDIA 显卡可用 CUDA 版，支持 ROCm 的 AMD 显卡可用 ROCm 版。
- 面板只有在能确认监听端口的进程和工作目录都匹配时才会接管服务。Windows 上已启动的服务通常显示为 **外部运行**。

### 更改连接地址

在 DSH profile 的 `cordis.patch.yml` 里用相同的 `id` 覆盖插件配置。把 `upstream` 改成实际地址。补丁会替换整个 `config`，请保留 `prefix: /comfyui` 和其他需要的选项。

```yaml
- insert:
    - id: dsh-comfyui-panel
      name: dsh-comfyui-panel
      config:
        upstream: http://127.0.0.1:8188
        prefix: /comfyui
```

如果需要自定义启动命令、健康检查或重启策略，请参考 [supervise 配置](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/supervise.md)。启用后，设置页显示 **由 profile 管理**，启动表单会隐藏。

![启用 supervise 后的设置页，显示连接地址、进程状态和启停按钮](https://raw.githubusercontent.com/Natsubrei/dsh-comfyui-panel/main/docs/settings.png)

## 助手工具

读取或保存画布前，当前会话需要有已同步或已恢复的工作流。运行还需要可用的 API prompt。列出、读取或保存服务端文件都需要连接 ComfyUI。DSH 将会话草稿、运行记录和设置保存在 `dsh_comfyui` 中。存储不可用时，临时保存在内存里的数据可能在重启后丢失。

| 工具 | 用途 | 需要打开面板 |
| --- | --- | --- |
| `comfyui_status` | 查看服务、编辑器、标签、工作流、存储和最近一次运行。`diagnostics` 提供排查建议。 | 否 |
| `comfyui_graph_read` | 读取节点、标题、控件、连线和分组。`layout=true` 检查最多 600 个节点的位置和重叠（结果过多时给出 `truncated` 标记），`full=true` 返回原始工作流和 API prompt。 | 否 |
| `comfyui_node_info` | 查询节点类型和输入定义，包括前端注释节点 `Note` 和 `MarkdownNote`。 | 否 |
| `comfyui_edit` | 编辑节点、控件和连线，添加注释，修改标题（`set_title`）和执行模式（`set_mode`），或管理分组（`add_group`、`update_group`、`remove_group`）。 | 是 |
| `comfyui_screenshot` | 将画布保存为 PNG，返回可用 `read_image` 打开的路径。 | 是 |
| `comfyui_run` | 提交工作流，返回 `prompt_id` 和实际使用的种子。`wait=true` 等待结果并附上最多四张图片（每张最多 20 MiB），同时返回状态、出错节点与错误摘要，不返回原始 history。 | 否 |
| `comfyui_progress` | 查询本会话的运行进度和输出。关闭面板后，Host 仍跟踪任务，逐节点进度和实时预览会停止。 | 否 |
| `comfyui_cancel` | 删除排队任务或请求中断正在执行的任务。 | 否 |
| `comfyui_outputs` | 列出最近十次运行。指定 `promptId` 后，`mode` 可选 `metadata`（查询文件 ID）、`attach`（附上最多四张图片）或 `save`（保存图片或视频）。 | 否 |
| `comfyui_library` | 搜索和检查 Civitai 工作流、另存新文件、查询输入图片和模型，或把本会话的输出图片复制到输入目录。 | 否 |
| `comfyui_workflow_check` | 检查当前画布或已保存工作流的节点、模型和输入图片。 | 否 |
| `comfyui_workflow_list` | 列出最近修改的最多 100 个工作流文件，标出当前工作流。 | 否 |
| `comfyui_workflow_save` | 将当前画布保存到 ComfyUI。覆盖已有文件需指定 `overwrite: true`。 | 否 |
| `comfyui_workflow_load` | 按名称从文件重新加载工作流并同步画布。可能替换未保存的编辑，请先保存。 | 是 |
| `comfyui_workflow_switch` | 按 `name` 切换到已打开的标签，保留未保存的编辑。重名时用 `path` 指定。 | 是 |
| `comfyui_workflow_close` | 用户同意后传 `confirm: true` 关闭标签。文件有修改时会弹出保存对话框。临时标签有未保存的修改时会拒绝关闭。 | 是 |
| `comfyui_workflow_export` | 将画布或已保存的工作流导出为会话工作区里的 JSON 文件。 | 否 |
| `comfyui_workflow_import` | 从会话工作区导入工作流 JSON 并检查依赖。覆盖已有文件需指定 `overwrite: true`。 | 否 |

### 编辑和运行时的注意事项

- **查找节点**时，可以用 `nodeIds`、`nodeTypes` 或 `search` 筛选（空数组 `[]` 表示不匹配任何节点），用 `upstreamDepth` 和 `downstreamDepth` 扩展查询。`includeWidgets`、`includeConnections`、`fullWidgets` 和 `limit` 控制返回内容。
- **编辑或运行前**，将读取到的 `revision` 作为 `expectedRevision` 传给工具。`comfyui_edit` 要求它是非负整数，否则直接报错。收到 `WORKFLOW_CHANGED` 时请重新读取画布。编辑默认在第一处失败时停止，保留之前的修改。`atomic: true` 会在失败时回滚。`ATOMIC_SNAPSHOT_UNAVAILABLE` 表示未能创建快照，画布未变。遇到 `syncError` 时先检查画布再重试。
- **临时调整参数**可以用 `overrides`，只对本次运行生效。支持数值、文本、布尔值和下拉选项。能获取 `/object_info` 时，工具还会检查类型、范围和可选值。无效参数返回 `INVALID_OVERRIDES`，部分输出未通过校验时返回 `node_errors`。`SaveImage` 写入 PNG 的工作流仍使用画布上的参数。
- **查询进度或输出**时，将运行结果的 `prompt_id` 作为 `promptId` 传入。面板打开时，Host 收到执行事件后也会跟踪在编辑器中点 **Run** 发起的任务。连续 30 分钟无法确认状态时会显示 `lost`，可再按 `promptId` 查询。
- **提交结果未知**（`submission_unknown`）时，先将 `submissionId` 传给 `comfyui_progress`，避免重复提交。`recovered` 表示已找回，`expired` 表示记录已过期或本会话没有这条记录。
- **取消任务后**，`deleted` 表示已从队列删除，`interrupt_requested` 表示已请求中断，`interrupted` 表示已确认中断。`durable: false` 表示记录暂存在内存中，后续查询会重试保存。
- **在对话中看图**时，请使用 `comfyui_run` 的 `wait=true` 或 `comfyui_outputs` 的 `mode=attach`。助手栏无法直接显示指向工作区文件路径的 Markdown 图片。

## 兼容性与安全

- 已验证的 ComfyUI 前端版本为 `comfyui-frontend-package` 1.61.13。版本不同或无法读取时，`comfyui_status` 会提示。
- 工具使用的工作流名称是相对于 `workflows/` 的路径，省略 `.json` 后缀。
- ComfyUI 前端和自定义节点界面在与 DSH 同源的 iframe 中运行。请仅使用可信的节点包和 `upstream`。代理凭据和访问权限详见[安全说明](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/SECURITY.md)。
