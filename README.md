# dsh-comfyui-panel

[简体中文](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/README.md) · [English](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/README_en.md)

[![npm version](https://img.shields.io/npm/v/dsh-comfyui-panel)](https://www.npmjs.com/package/dsh-comfyui-panel)
[![GitHub stars](https://img.shields.io/github/stars/Natsubrei/dsh-comfyui-panel?style=social)](https://github.com/Natsubrei/dsh-comfyui-panel)
[![test](https://github.com/Natsubrei/dsh-comfyui-panel/actions/workflows/test.yml/badge.svg)](https://github.com/Natsubrei/dsh-comfyui-panel/actions/workflows/test.yml)
[![license](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

在 DeepSeek Harness 中打开 ComfyUI 编辑器，让模型从右栏读取、编辑和运行当前工作流。面板使用已有的 ComfyUI 服务，画布上的工作流是准确信息源。

## 安装

DSH 对 Node.js 版本有要求，且随 DSH 版本变化：以你安装的 DSH 自身声明的 `engines.node` 为准（当前为 `^24.22.3 || >=26.13.1`）。若尚未安装 DSH，可先执行 `npm i -g @deepseek-ai/dsh`。当前源码支持 DSH `>=0.1.2-alpha.4 <0.4.0-0`。从插件市场安装时，请查看对应发布版本的兼容范围。

在 DSH 网页版或桌面版打开左侧栏的 **插件**，点 **添加插件 → 安装第三方插件**，填 npm 包名 `dsh-comfyui-panel`。也可以从 CLI 安装到 `web` profile。

想用索引浏览时，先在 **插件** 页的 **实验性插件** 里启用 `@deepseek-ai/dsh-experimental-plugin-market-bundle`，再切到 **发现** 标签，用 **添加索引源** 加入下面的地址：

```text
https://raw.githubusercontent.com/Natsubrei/dsh-comfyui-panel/main/market/index.json
```

```bash
dsh plugin --profile web add dsh-comfyui-panel
```

若 DSH 已在运行，CLI 安装完成后重启 DSH，再刷新浏览器。还没装 ComfyUI 时，先按 [ComfyUI 官方安装指南](https://docs.comfy.org/installation) 安装。

## 快速上手

1. 从 DSH 左侧栏打开 **ComfyUI**。
2. 等顶栏显示 **服务在线** 或 **外部运行**。要从面板启动本机服务，打开 **设置**，填写 ComfyUI 目录，点 **检测目录**，再点 **保存并启动**。目录已经保存时，也可在画布中央点 **启动**。默认地址是 `http://127.0.0.1:8188`，端口不同见 [设置](#设置)。
3. 在助手栏底部的输入框描述要做什么。例如「把采样步数改成 20，运行并把结果发给我」。文本、Markdown 或 JSON 可直接粘贴进输入框。模型会使用同一会话的画布和工具。

工作台外框跟随 DSH 的浅色或深色主题。顶栏有 **画布**、**工作流**、**发现**、**输入**、**输出**、**模型** 和 **设置**，以及当前工作流名称和服务状态。点工作流名称可查看节点数、版本和同步时间。可取消的运行会显示 **取消**。右侧的助手图标展开或收起对话。在其他页面按 Escape 回到 **画布**，正在编辑的图还在。窄屏下顶栏会换行。普通按钮有细边框和浅填充；主要操作使用主题强调色，导航和关闭保持轻量，停止与取消使用独立的危险样式。搜索框、输入框和下拉框同样有清晰边界。ComfyUI 编辑器的配色在编辑器自己的外观设置中选择。

**工作流**、**输入** 和 **模型** 页加载失败时共用一条紧凑错误提示，提供 **重试**，面板可启动时还提供 **启动**；启动成功后列表会自动重新加载。

![ComfyUI 工作流画布、带七个直达入口的顶栏和右侧对话栏](https://raw.githubusercontent.com/Natsubrei/dsh-comfyui-panel/main/docs/panel.png)

工作台较宽时助手与当前页并排；较窄时默认收起，打开后覆盖当前页并压暗背景，可用关闭按钮、遮罩、切换到其他页面或 Escape 收起。拖动助手栏左缘的分隔线可以调整宽度。用 Tab 聚焦分隔线后，也可以按左右方向键调整。**新建会话** 会打开空白画布标签和新对话，当前标签仍保留，原会话保留历史。有未发送消息、预检或未保存编辑时，面板会先请求确认。中文输入法选词期间按 Enter 不会发送消息。窄屏下按 Escape 先关菜单，再关助手。点击输入框上方的模型或权限标签可切换设置，启用 `danger-full-access` 需要确认。

输入 `/` 打开命令菜单。用方向键选择，按 Escape 关闭。需要参数的命令会填入输入框，其他命令直接执行。

![对话输入框上方的斜杠命令菜单，列出 Goal、Plan、Compact 和 Export](https://raw.githubusercontent.com/Natsubrei/dsh-comfyui-panel/main/docs/commands.png)

## 工作流与发现

**工作流** 在顶部提供 **文生图**、**图生图**、**高清修复** 三套插件内置模板。它们由本插件用 ComfyUI 自带节点在本地生成，不是 Civitai 上的作者作品；空画布上的引导卡片也会标明这一点。打开模板只创建草稿，不会自动运行。页面同时列出所连接的 ComfyUI 用户目录中 `workflows/` 下的文件。点 **保存当前画布**，输入文件名，再点 **保存为新文件**。支持子目录，例如 `表情/收到`。遇到同名文件时，面板会提示换名，原文件保持不变。点 **预检** 查看文件依赖，或点 **检查当前画布** 查看正在编辑的图。按 Escape 先退出预检或文件命名，再按一次回到画布。

![工作流页中的画布依赖检查结果和保存副本入口](https://raw.githubusercontent.com/Natsubrei/dsh-comfyui-panel/main/docs/library.png)

在 **发现** 中搜索 Civitai。输入关键词（如 `upscale`），按下载量、评分或发布时间排序。切换排序失败时，点 **重试** 从第一页重新加载。卡片显示封面、名称、作者、基础模型和下载量，并默认展示两行作者介绍；点介绍会在对话框中打开全文。切到 **模型** 核对依赖后，再回到 **发现**，搜索结果和滚动位置会保留。也可以点 **导入 JSON / ZIP** 选择本地文件。

1. 点 **预检**，压缩包里有多个工作流时可切换文件。预检检查节点类型、受支持的模型加载器和输入目录中的图片，会列出缺失项、本机候选项和无法确认的项。output、temp 及子目录中的图片只标为无法确认。检查通过仍可能受显存等条件限制。点 **询问助手** 把问题追加到输入框，留在当前页，检查后自行发送。
2. 点 **打开工作流** 返回画布。相同路径的文件会复用已有标签，保留未保存的编辑。要单独编辑文件副本，请点 **打开副本**。如果文件在预检后发生变化，请核对更新后的预检结果，再点一次打开。点 **保存为新文件** 后，其他连接同一服务的会话也能使用该工作流。运行前请检查第三方工作流。这两页不会安装节点、下载模型或执行工作流。

Civitai 搜索默认启用严格的非成人（SFW）过滤，隐藏可能含成人内容的结果并在状态栏显示已隐藏数量。部分作者要求登录才能下载，点击预检时会给出 **打开原页** 与 **导入本地文件** 快捷入口；也可在启动 DSH 前设置 `CIVITAI_API_KEY` 环境变量以直接下载预检。支持主文件为 ComfyUI 画布 JSON 或 ZIP 的版本，文件和解压后的 JSON 总量各限 12 MB。较大的包可在本地解压后单独导入 JSON。API prompt 无法还原画布。

## 输入、输出和模型

- **输入** 显示 `LoadImage` 可选的顶层 PNG、JPEG 和 WebP。上传图片（最大 20 MB）时保留现有筛选，新图匹配时置顶。点 **查看新图** 或搜索框中的 × 可清除筛选。若返回的文件名与所选不同，面板会提示已另存为副本；若同名且内容未变，会提示沿用已有图片。点 **添加到画布** 为当前画布加上 LoadImage 节点并回到 **画布**。点缩略图可查看大图。
- **输出** 在页面顶部按时间和短 ID 切换当前会话最近十次任务，点 **跟随最新运行** 恢复自动切换。切换任务时从第一页开始。每页最多显示八个已保存的图片或视频。可下载原文件、预览图片，或把已保存的 PNG、JPEG 和 WebP 复制到输入。任务失败时可查看出错节点和原因。DSH 重启后仍会找回这些任务。
- **模型** 按 ComfyUI 分类和文件名查找已安装模型。切换分类失败时，点 **重试** 重新加载所选分类。空分类会提示可在 `models/<分类>` 下查看，不再引导点击不存在的 **询问助手**。有模型时，可复制相对路径，或点 **询问助手** 将分类和名称填入草稿（留在当前页）。

![输出页：运行完成状态、产物缩略图和下载入口](https://raw.githubusercontent.com/Natsubrei/dsh-comfyui-panel/main/docs/latest-run.png)

## 模型工具

读图和保存当前画布需要先同步或恢复会话草稿，运行还需要可用的 API prompt。DSH 在 `dsh_comfyui` 中保留会话草稿，storage 不可用时暂存内存。列出、读取或保存工作流文件需要连接 ComfyUI。

| 工具 | 用途 | 需要打开面板 |
| --- | --- | --- |
| `comfyui_status` | 查上游、编辑器连接、工作流、storage、进程和最近运行。`diagnostics` 提供各环节的详情和排障动作。 | 否 |
| `comfyui_graph_read` | 读节点、控件和连接。`layout=true` 查节点位置和重叠，`full=true` 取原始工作流和 API prompt。可用 `nodeIds` / `nodeTypes` / `search`、上下游深度、`includeWidgets` / `includeConnections` / `fullWidgets` / `limit` 做精确查询；回执带 `revision`。 | 否 |
| `comfyui_node_info` | 查节点类型及输入定义。 | 否 |
| `comfyui_edit` | 顺序编辑节点（含节点标题 `title` 与 `Note`/`MarkdownNote` 注释节点）、连线、控件、分组（`add_group`/`update_group`/`remove_group`）和节点模式（`set_mode`：正常/静音/旁路），遇到首个失败即停。`atomic: true` 会先快照再编辑，失败则回滚；无法快照时返回 `ATOMIC_SNAPSHOT_UNAVAILABLE` 且不改画布。回执给出已完成数量、失败位置及原因，以及 Host 接受的 `revision` 或 `syncError`。 | 是 |
| `comfyui_screenshot` | 保存画布 PNG，返回可用 `read_image` 打开的路径。 | 是 |
| `comfyui_run` | 提交已同步的 API prompt，返回 `prompt_id`。可选 `overrides` 仅对本次数值类控件做临时覆盖（不改画布；PNG 仍嵌入画布工作流）；在能读到 `/object_info` 时还会按类型检查范围和枚举，非法值返回 `INVALID_OVERRIDES`。`expectedRevision` 不匹配时返回 `WORKFLOW_CHANGED`。部分输出未通过校验时返回 `node_errors`。`wait=true` 最多附四张输出图，每张 20 MB，无法附图时返回文件名。 | 否 |
| `comfyui_progress` | 查本会话的运行状态和输出。关面板后 Host 仍跟踪运行，逐节点进度和预览随面板关闭而停止。`comfyui_run` 返回 `submission_unknown` 时，可传该 `submissionId` 再查：精确匹配后返回 `recovered`，仍无法确认则保持 `submission_unknown`，过期或本会话无此记录则 `expired`。 | 否 |
| `comfyui_cancel` | 取消本会话的运行。`deleted` 表示已删除排队任务，`interrupt_requested` 表示已请求中断，`interrupted` 表示已确认中断。`durable: false` 表示目前仅在内存中记录。 | 否 |
| `comfyui_library` | 搜索 Civitai 工作流、预检依赖、另存为新文件，列出或生成本插件内置模板，查询输入和模型，或把本会话输出图复制到输入。 | 否 |
| `comfyui_outputs` | 列出本会话最近十次运行，或按 `prompt_id` 取产物。`metadata` 返回产物 ID，`attach` 附最多四张 PNG、JPEG 或 WebP，`save` 按 ID 保存图片或视频。 | 否 |
| `comfyui_workflow_check` | 检查当前画布或指定工作流文件是否缺少节点类型、模型和输入目录中的图片。 | 否 |
| `comfyui_workflow_save` | 把当前画布保存到 ComfyUI。仅在明确指定 `overwrite: true` 时覆盖同名文件。 | 否 |
| `comfyui_workflow_list` | 列出最近修改的最多 100 个工作流文件，标出当前工作流。 | 否 |
| `comfyui_workflow_load` | 按名称加载文件并同步，框住全部节点。会替换已打开的草稿标签。 | 是 |
| `comfyui_workflow_export` | 把当前图或指定工作流文件导出为会话工作区内的 JSON。 | 否 |
| `comfyui_workflow_import` | 把会话工作区内的工作流 JSON 导入 ComfyUI 并检查依赖。仅在明确指定 `overwrite: true` 时覆盖。 | 否 |
| `comfyui_workflow_switch` | 按 `name` 切换编辑器标签，同名时用 `path`。保留未保存的编辑。 | 是 |
| `comfyui_workflow_close` | 经用户同意后传 `confirm: true` 关闭标签。带未保存修改的文件标签会弹出 ComfyUI 的保存对话框，临时标签会拒绝关闭。 | 是 |

编辑回执带 `syncError` 时，先检查画布再重试，已执行的修改可能仍在画布上。取消回执带 `durable: false` 时，后续查询该运行会重试写入。`comfyui_run` 的 `wait=true` 和 `comfyui_outputs` 的 `attach` 会把图片显示在助手栏。保存到工作区的路径不能当作图片贴进回复，栏里打不开。

面板打开期间，从 ComfyUI 编辑器点 **Run** 发起的运行，也会在收到执行事件后由 Host 跟踪。任务在队列中时会持续跟踪。连续 30 分钟无法确认任务时会显示 `lost`，可用 `comfyui_progress` 按 `prompt_id` 再查。若提交响应丢失并返回 `submission_unknown`，用同一工具传入 `submissionId` 再查，不要立刻重提。由 ComfyUI `SaveImage` 写出的 PNG 可以拖回编辑器恢复工作流。

## 设置

- **当前连接** 显示服务地址和管理方式。仅直连本机的 HTTP 地址支持进程管理。远程服务、HTTPS 或带路径前缀的代理显示 **仅连接**，请在服务所在机器上启停。ComfyUI Desktop 若使用其他端口，按下方配置更改地址。
- **启动配置** 填写 DSH 所在机器上包含 `main.py` 的目录。Windows 便携版可填解压后的外层目录。**检测目录** 检查入口文件并显示将使用的 Python 命令，不运行 Python。可勾选 **随 DSH 启动**。仅保存到内存时，面板会提示重启后可能丢失设置。
- **输入、输出与 CPU 选项** 可填写输入、输出目录的绝对路径。留空时使用 ComfyUI 默认值。服务停止且有配置待保存时，可点 **保存并启动**。运行期间更改目录或 CPU 模式，保存后在下次由面板启动时生效。面板管理的服务还可点 **重启并应用**。重启会中断其他用户的任务并重新加载画布，请先保存工作。
- **启动失败** 时在画布或设置页查看原因及可用的日志路径。超时后进程仍在运行时，可以继续等候，或先停止再重试。短暂失去连接时面板会保留画布并自动重试。
- **显卡用不上时**。`Torch not compiled with CUDA enabled` 表示这份 PyTorch 既没有 CUDA，也没有 ROCm，看不出是 NVIDIA 还是 AMD。勾选 **CPU 模式** 会加上 `--cpu`，可以先启动，但很慢，显卡闲置。NVIDIA 装 CUDA 版，AMD 装 ROCm 版，装好后不要勾选。ROCm 版不用额外参数。
- **接管已启动的进程**。面板在 Linux 上用 `/proc` 或 `lsof` 核对进程的工作目录。无法确认归属时会显示 **外部运行**，请从原来的启动位置停止服务。Windows 上已启动的服务也按外部进程处理。

![设置页中的当前连接和服务控制](https://raw.githubusercontent.com/Natsubrei/dsh-comfyui-panel/main/docs/settings.png)

自定义地址时，在 profile 的 `cordis.patch.yml` 里使用相同的 `id` 覆盖插件行。补丁会替换 `config`，`prefix` 固定为 `/comfyui`。

```yaml
- insert:
    - id: dsh-comfyui-panel
      name: dsh-comfyui-panel
      config:
        upstream: http://127.0.0.1:8188
        prefix: /comfyui
```

日常设置保存在 `dsh_comfyui`。如需自定义启动命令、探活或重启策略，可在插件行使用 [supervise 配置](docs/supervise.md)。启用后启动参数由 profile 管理，面板隐藏对应表单，启停时保留自定义命令。

## 兼容性与信任

- 面板最后在 `comfyui-frontend-package` 1.61.13 上验证。`comfyui_status` 会报告不同的版本或未上报的版本。升级前端后的检查步骤见 [ComfyUI 集成说明](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/dev/comfyui-bridge.md)。
- 工作流名称是 `workflows/` 下去掉 `.json` 的相对路径。
- ComfyUI 前端和自定义节点界面在 DSH 的同源 iframe 中运行。请使用可信的节点包和 `upstream`。代理凭据和权限范围见 [安全说明](SECURITY.md)。

开发和测试见 [贡献指南](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/CONTRIBUTING.md)。
