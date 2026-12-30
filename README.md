# dsh-comfyui-panel

![DeepSeek Harness 中的 ComfyUI 画布与侧边助手](assets/readme/social-preview.png)

[简体中文](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/README.md) · [English](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/README_en.md)

[![npm version](https://img.shields.io/npm/v/dsh-comfyui-panel)](https://www.npmjs.com/package/dsh-comfyui-panel)
[![GitHub stars](https://img.shields.io/github/stars/Natsubrei/dsh-comfyui-panel?style=social)](https://github.com/Natsubrei/dsh-comfyui-panel)
[![test](https://github.com/Natsubrei/dsh-comfyui-panel/actions/workflows/test.yml/badge.svg)](https://github.com/Natsubrei/dsh-comfyui-panel/actions/workflows/test.yml)
[![license](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

把 ComfyUI 放进 DeepSeek Harness（DSH）：画布、工作流、运行结果和助手都在同一页。助手读取你眼前这张画布，可以解释节点、检查依赖、改提示词或参数、提交运行，并在失败后定位出错节点；生成的图片直接回到对话里。

适合改别人的工作流、反复调参出图、在多个工作流之间切换时使用。切换对话不会切换画布，工作流预检会在打开前告诉你缺什么，运行记录和失败原因也留在同一个页面。

- **画布与助手同页** — 在 DSH 左侧栏打开 ComfyUI，右侧就是相关会话；画布视角、打开的标签和未保存的编辑在切换页面时保留。
- **先检查，再运行** — 打开或导入工作流前检查节点类型、模型文件和输入图片，并列出本机已有的候选项。
- **助手真的在画布上操作** — 助手读取当前工作流，按版本修改节点和连线，提交任务、查询进度、取消运行和找回输出。
- **失败有上下文** — 显示出错节点和 ComfyUI 返回的原因，把本次运行的标识追加到草稿，让助手接着排查。
- **连接和启动都能管理** — 默认连接 `http://127.0.0.1:8188`，可在设置中启动本机 ComfyUI、测试远程地址并在 DSH 中保存连接。
- **每个服务独立存储** — 切换 ComfyUI 地址后，助手会话、已保存工作流、启动设置和媒体缓存按地址隔离，切回原地址可恢复。

[安装](#安装) · [快速上手](#快速上手) · [界面在哪里](#界面在哪里) · [一次完整的创作](#一次完整的创作) · [主要功能](#主要功能) · [助手工具](#助手工具) · [设置与连接](#设置与连接) · [安全与兼容](#安全与兼容) · [文档](#文档)

## 界面在哪里

插件把功能放在 DSH 已有的界面位置里，不额外打开独立的管理页：

| 位置 | 你得到什么 |
| --- | --- |
| 左侧栏 **ComfyUI** | 主面板：画布、我的工作流、发现、输入、输出、模型和设置。 |
| 顶栏工作流名称 | 查看节点数、工作流版本和上次同步时间，也可返回画布或打开工作流页。 |
| 右侧 **助手** | 和当前画布相关的对话、工作流建议、工具调用、模型和权限选择，以及运行进度和取消。 |
| 主面板 **设置** | 当前连接、服务地址、启动目录、输入输出目录、CPU 模式、随 DSH 启动和诊断信息。 |
| 助手工具 | 19 个 `comfyui_*` 工具，让模型读取、编辑、检查、运行和导出工作流，并查询或抽取媒体结果。 |
| 斜杠命令菜单 | 在助手输入框键入 `/`，使用当前 DSH 会话提供的命令和本机技能。 |

## 安装

插件连接已有的 ComfyUI 服务。如果还没安装 ComfyUI，请先看[官方安装指南](https://docs.comfy.org/installation)。

本版插件支持 DSH `>=0.1.2-alpha.4 <0.5.0-0`，上限设在次版本号 `0.5.0`，允许当前 0.4 系列及更早版本；已在 DSH `0.1.2-alpha.4`、`0.2.2-rc.5`、`0.3.0-rc.5`、`0.4.0-rc.1` 和 `0.4.0-rc.2` 上验证运行时契约。用 npm 安装 DSH 时，请按对应版本的 `engines.node` 选择 Node.js，再运行 `npm i -g @deepseek-ai/dsh`。

### 在 DSH 中安装

在 DSH 网页版或桌面版左侧栏打开 **插件 → 添加插件 → 安装第三方插件**，输入 `dsh-comfyui-panel` 并安装。安装完成后根据界面提示刷新或重启 DSH。

### 使用 CLI 安装

安装到 `web` profile：

```bash
dsh plugin --profile web add dsh-comfyui-panel
```

如果 DSH 已经在运行，安装完成后请重启 DSH 并刷新浏览器。

### 从插件市场安装

在 **插件 → 实验性插件** 中启用 `@deepseek-ai/dsh-experimental-plugin-market-bundle`，再到 **发现 → 添加索引源** 填入以下地址：

```text
https://raw.githubusercontent.com/Natsubrei/dsh-comfyui-panel/main/market/index.json
```

安装后，插件的 DSH 页面直接显示本 README；连接、启动和排障说明仍可在面板的 **设置** 页查看。

## 快速上手

1. 从 DSH 左侧栏打开 **ComfyUI**。默认连接 `http://127.0.0.1:8188`，这里的本机指运行 DSH 的机器。顶栏显示 **服务在线** 或 **外部运行** 后即可打开工作流。
2. 本机服务还没启动时，到 **设置 → 启动配置** 填入包含 `main.py` 的 ComfyUI 目录，点 **检测目录**，再点 **保存并启动**。不需要启动或想连接其他端口、远程服务器时，在 **ComfyUI 服务地址** 中填写地址，点 **测试连接**，确认后点 **保存并重新连接**。
3. 在 **我的工作流** 里选文件，点 **预检 → 打开工作流**；本地文件点 **导入 JSON / ZIP**。如果只想看副本，选 **打开副本** 或 **作为草稿打开**。
4. 工作流同步后，在右侧助手的空会话里点 **解释这个工作流** 或 **检查缺少的依赖**，核对草稿再发送。也可以直接问：「把提示词里的角色动作改成比心，运行一次，把结果发给我。」

## 一次完整的创作

这个 Qwen-Image 2.1 工作流把参考图里的蓝发鲸鱼女仆做成贴纸，下方写着「收到」。在 **我的工作流** 中打开 `deepseek-chan-emoji`，画布右侧会显示助手建议的问题。

![ComfyUI 画布与右侧助手栏，空会话显示与当前画布相关的建议](assets/readme/panel.png)

### 先看懂画布

同步完成后，点右侧空会话里的 **解释这个工作流**，核对草稿再发送。助手会读取当前画布，按数据流向说明每个节点做什么、参数在哪里调，而不用逐个对照参数。

![助手在对话中按节点解释工作流](assets/readme/explain.png)

### 用一句话改提示词并运行

接着让它把角色的手势从 OK 改成双手比心，运行一次并展示结果。助手修改节点 #5 的提示词并提交任务；输入框上方会列出本轮修改的前后值，可以保留修改、撤销整轮，或打开修改前的副本。生成的图片会附在工具行里回到对话。**输出** 页可以下载原图，或 **复制到输入** 继续迭代。

![输出页显示刚生成的角色比心表情图，右侧对话附有图片和说明，输入框上方是本轮助手修改的审查区](assets/readme/latest-run.png)

### 失败时先定位

运行失败后，顶栏会显示 **运行失败**，**输出** 页列出出错节点和 ComfyUI 返回的原因。点 **请助手排查失败原因** 会把这次运行的标识追加到草稿，发送后助手读取详情并给出下一步。

下面这次是临时把 `EmptyLatentImage`（#6）改成 16384×16384、批量 4 后显存不足，ComfyUI 在 node 11 中止；改动只对本次运行生效，画布上的 1024×1024、批量 1 没有被改掉。

![输出页显示显存不足的错误信息、出错节点 11 和请助手排查按钮](assets/readme/failed.png)

### 导入前先预检

拿到别人的工作流时，先在 **我的工作流** 里点 **预检**；正在编辑的画布点 **检查当前画布**。面板会检查节点类型、模型文件名和输入图片，缺少时列出本机已安装的候选项。下面这个副本引用了未安装的 VAE 文件名，面板在 #3 的候选里列出了本机可用的 VAE。也可以点 **询问助手** 把缺失项交给助手处理。

![工作流预检结果：缺少 #3 的 VAE 模型，并列出本机已安装的候选项](assets/readme/library.png)

以上操作处理的是当前画布和本次运行；助手不会自动发送草稿，也不会自行安装节点或下载模型。

## 主要功能

### 工作流与画布

- **我的工作流** 列出所连接 ComfyUI 用户目录下 `workflows/` 中的文件。点 **保存当前画布** 后输入名称，可保存为新文件，也可以保存到子目录，如 `风景/黄昏`。
- **打开工作流** 时，同一路径的文件已经打开会切回原标签并保留未保存的修改；也可以选择 **打开副本** 或 **作为草稿打开**。
- 打开前会尝试刷新节点定义，以识别刚添加的模型和输入图片；空白草稿会被清理，但刷新期间开始编辑的草稿会保留。
- 顶栏可查看当前工作流的节点数、版本和上次同步时间。切换页面会保留画布视角、打开的标签和编辑内容，按 Esc 可返回画布。

### 助手与对话

- **查看和撤销助手修改** — 输入框上方会列出最近一轮对当前工作流的改动。点节点名可定位并高亮。助手结束后可保留修改、撤销本轮，或在新标签里打开修改前的副本。手动改过画布后，面板会阻止直接覆盖。详见[修改审查](docs/guide.md#查看和撤销助手修改)。
- 空会话会根据当前画布给出建议，例如解释工作流、检查依赖、调一个参数或推荐已保存的工作流；点建议只会填入草稿，不会自动发送。
- **切换会话不会切换画布。** 所有对话都读写当前打开的画布；切换画布需要切换标签或打开其他工作流。
- 支持发送文字、粘贴 UTF-8 编码的 `.txt`、`.md`、`.json` 文件，消息和附件合计最多 4,000 个字符；图片请到 **输入** 页上传。
- 输入框上方可以选择模型、推理等级和权限。需要确认的工具调用会显示待审批标记，展开助手后可选择 **允许本次** 或 **拒绝**。
- 输入框键入 `/` 打开当前会话的命令与技能菜单；选中技能会把 `/技能名 ` 填入输入框，不会立即发送。助手栏按 DSH 的显示范围载入最近对话，并可点 **加载更早** 继续翻页。

### 发现与导入

- **发现** 页默认按 Civitai 本周下载量列出工作流，可切换时间范围、排序方式和关键词；切到 **模型** 页再回来会保留筛选、结果和滚动位置。
- 点 **预检** 会下载并检查第三方工作流。需要登录时，点 **打开原页** 登录后下载并在提示框中导入本地文件；也可以在启动 DSH 前设置 `CIVITAI_API_KEY`。
- **导入 JSON / ZIP** 接受 ComfyUI 画布工作流（不是 API prompt）。ZIP 里可以有多个工作流，上传和导入的单个工作流上限为 12 MB，解压后的 JSON 合计也不能超过 12 MB。
- 第三方工作流的自定义节点会在 ComfyUI 服务端执行 Python 代码，运行前请先检查节点来源和依赖。

### 输入与模型

- **输入** 页可按图片、视频或音频查看 ComfyUI 对应加载器可用的顶层文件。图片支持 PNG、JPEG、WebP，单张上限 20 MiB；视频支持 MP4、WebM、MKV、MOV、AVI，上限 100 MiB；音频支持 MP3、WAV、OGG、FLAC、M4A、AAC，上限 50 MiB。音视频能否加载取决于服务端是否提供 `LoadVideo` 或 `LoadAudio` 节点。点预览可放大图片或播放音视频，点 **添加到画布** 会新增对应的加载节点。
- **模型** 页可按分类和文件名查找已安装的模型，悬停后可复制相对路径。分类为空时，检查服务所在机器的 `models/<分类>` 目录。

### 运行与输出

- 顶栏进度条只显示当前对话的任务。点 **取消** 后，Host 会先核对任务归属，不会中断其他会话的任务；需要时还可以同时停止正在执行的助手操作。
- **输出** 页显示当前会话最近 10 次运行，每页最多显示 8 个文件，可下载原文件，预览图片或播放音视频，也可以把本会话的图片、视频或音频 **复制到输入**。运行失败时会显示出错节点和原因。
- 放大结果图后可以点 **询问这张图**，把图片标识追加到草稿；图片分析需要支持看图的模型。
- 只有面板启动了本机 ComfyUI、目录可确认且配置已生效时，才能在 **输入** 或 **输出** 页使用 **删除文件**。助手工具不能删除媒体，确认后文件将永久删除，无法撤销。

## 助手工具

助手在对话中调用以下 19 个工具；完整参数和注意事项见[助手工具文档](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/tools.md)。

| 类别 | 工具 |
| --- | --- |
| 服务与画布 | `comfyui_status`、`comfyui_node_info`、`comfyui_graph_read`、`comfyui_screenshot` |
| 编辑与检查 | `comfyui_edit`、`comfyui_workflow_check`、`comfyui_workflow_list` |
| 工作流与标签 | `comfyui_workflow_save`、`comfyui_workflow_load`、`comfyui_workflow_switch`、`comfyui_workflow_close`、`comfyui_workflow_export`、`comfyui_workflow_import` |
| 运行与输出 | `comfyui_run`、`comfyui_progress`、`comfyui_cancel`、`comfyui_outputs`、`comfyui_media` |
| 素材与发现 | `comfyui_library` |

编辑或运行前，助手会带上读取到的 `revision` 作为 `expectedRevision`，避免覆盖你刚做的修改。临时参数可通过 `overrides` 只对本次运行生效；`comfyui_run` 的 `wait=true` 或 `comfyui_outputs` 的 `mode=attach` 可以把图片附到对话里，视频和音频则在插件页面预览，或由 `comfyui_media` 抽取视频帧供支持看图的模型分析。关闭面板后 Host 仍会跟踪本会话的任务，但逐节点进度和实时预览会停止。

## 设置与连接

在 **设置** 页的 **当前连接** 中查看 ComfyUI 地址和管理方式。默认地址是 `http://127.0.0.1:8188`。

![设置页显示当前连接、ComfyUI 服务地址、启动目录和服务管理选项](assets/readme/settings.png)

### 启动本机服务

1. 在 **启动配置** 中填写包含 `main.py` 的 ComfyUI 目录；Windows 便携版也可以填写解压后的外层目录。
2. 点 **检测目录**，确认面板找到的 Python 命令。这一步不会运行 Python。
3. 如需随 DSH 启动，勾选 **随 DSH 启动**，再点 **保存并启动**。以后可以直接在画布上点 **启动**。

在 **输入、输出与 CPU 选项** 中可以填写绝对路径；留空时使用 ComfyUI 默认目录。服务由面板管理时，点 **重启并应用** 会中断所有用户正在执行的任务并重新加载画布，请先保存工作。自定义启动命令、环境变量、健康检查和重启策略见 [supervise 配置](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/supervise.md)。

### 更改连接地址

1. 在 **ComfyUI 服务地址** 填写 HTTP 或 HTTPS 地址。可以带路径前缀，但不要包含凭据、查询参数或片段。远程地址需要先确认信任。
2. 点 **测试连接**。DSH 从宿主机请求 `/system_stats`，显示 ComfyUI 后端版本、前端版本、设备和往返耗时；测试不会更改当前连接。
3. 先保存各标签页的工作流和启动设置，再点 **保存并重新连接**。插件会再次测试地址，成功后通过 DSH 原生配置编辑器保存并重载。切换影响整个 profile，已打开的面板会刷新，由面板启动的进程可能停止。测试失败或 DSH 拒绝写入时保留原配置。

**恢复默认地址** 只会把 `http://127.0.0.1:8188` 填入输入框，仍需保存。插件按地址区分助手会话、已保存的工作流、启动设置和媒体缓存，首次切换会记录原地址指纹 `connectionBase`；手动配置时请保留此字段，切回原地址可恢复原来的数据。

如果 DSH 没有提供配置编辑器、启用了 `supervise.enabled` 或 `forwardAuthorization`，或者原地址包含凭据、查询参数、片段，面板只允许测试连接，不能保存。上层配置覆盖也可能导致保存被拒。

### 仅连接、外部运行和诊断

- **仅连接**：远程服务、HTTPS 地址、带路径前缀的代理等不能由面板启停，请在服务所在机器上管理。
- **外部运行**：服务已经可用；面板只有在能确认监听端口的进程及其工作目录都匹配时才会接管。Windows 上已启动的服务通常显示为外部运行。
- **复制诊断信息**：在 **当前连接** 中复制不含服务地址、本机路径、工作流内容、凭据或错误原文的报告，适合粘贴到问题反馈中。助手工具 `comfyui_status` 的 `diagnostics` 字段也会给出排查建议。
- 启动失败或超时时，先查看画布或设置页的错误信息和日志路径；帮助排查的内容见[配置与排障](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/configuration.md)。

## 安全与兼容

- **只连接可信的 ComfyUI。** ComfyUI 前端和自定义节点界面在与 DSH 同源的 iframe 中运行，可以借助你的登录会话访问 DSH。请只使用可信的 `upstream` 和节点包；代理默认不转发 `Authorization`，不要向来源不明的远程地址转发。
- **提示词和工作流会发给模型。** 助手读取的提示词、工作流 JSON 和生成参数会发送给你在 DSH 中选择的模型服务商。包含隐私或未公开参数的画布请先确认服务可信。
- **第三方工作流有服务端代码。** Civitai 等来源的工作流可能依赖自定义节点，运行前先用预检确认节点和模型来源。
- **测试连接会访问宿主机网络。** 插件限制测试只请求 `/system_stats`，不带 Cookie、Authorization，不跟随重定向，并在 5 秒和 512 KiB 内结束；非 `localhost`、`127.0.0.1`、`[::1]` 的地址需要确认信任。
- **已验证的 ComfyUI 前端** 为 `comfyui-frontend-package` 1.61.13。版本不同或无法读取时，`comfyui_status` 会提示。
- **数据位置**：DSH 将会话草稿、运行记录和设置保存在 `dsh_comfyui` 中；切换服务地址后使用独立存储域。存储不可用时，内存中的数据可能在重启后丢失。

## 文档

- [使用指南](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/guide.md)：助手、发送消息与附件、斜杠命令与技能、模型与权限、工作流预检、Civitai 发现与导入、输入与模型、运行与输出。
- [配置与排障](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/configuration.md)：启动本机服务、更改连接地址、用 profile 管理服务、启动失败与 CUDA 报错、兼容性与安全。
- [助手工具](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/tools.md)：19 个助手工具的参数与用途，编辑和运行工作流时的注意事项。
- [supervise 配置](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/supervise.md)：自定义启动命令、环境变量、健康检查和重启策略。
- [安全说明](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/SECURITY.md)：凭据、访问权限、代理和文件删除边界。

## 开发与验证

插件本身不打包前端构建依赖；普通 Node 测试脚本即可运行全部检查。需要 Node.js 22 或更高版本：

```bash
npm ci
npm run build:client
npm run typecheck
npm test
```

涉及真实 DSH 配置保存的测试可用 `node test/ui/connection.mjs` 单独运行；修改审查卡片的真实浏览器交互可用 `node test/ui/review.mjs` 验证，它会启动一次性的 DSH Host 和模拟 ComfyUI，不影响当前配置。发版前将变更写入 `CHANGELOG.md` 的 `[Unreleased]` 并提交。在干净的 `main` 分支运行 `npm run release -- --version x.y.z`，脚本会生成版本提交、更新市场索引并创建标签。

## License

[MIT](LICENSE)
