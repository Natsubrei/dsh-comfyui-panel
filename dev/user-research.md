# ComfyUI 用户痛点与插件机会

调研于 2026-12-01（Asia/Shanghai）。公开 issue、discussion 和官方论坛帖子能证实有人遇到这些现象。帖子中的归因、发生频率和当前版本是否仍可复现，需另行验证。插件现状按 0.12.0 的调研基线核对，优先级按对本插件工作流的影响和基线能力排序。 [插件基线 `8d3fa3a`](https://github.com/Natsubrei/dsh-comfyui-panel/tree/8d3fa3a92ecc1962b3ef9bc0e446e131cf95448f)

**优先修正长任务跟踪和运行回执。** 让本会话的长任务在关闭面板后仍可按 `prompt_id` 确认结果，并在对话里交代哪些节点失败、哪些输出被跳过。这两项都能沿用插件现有工具。 [插件 README](https://github.com/Natsubrei/dsh-comfyui-panel/blob/8d3fa3a92ecc1962b3ef9bc0e446e131cf95448f/README.md#模型工具)

## P0 · 长任务的状态与等待

- **用户报告**。一位用户观察到「A video job from another workflow took 69 minutes」，前端约从第 7 分钟起一直估计只剩 1 秒。另一位用户报告，第二个任务刚开始执行时，计时器已经把排队时间算进去了。 [Frontend #23050](https://github.com/Comfy-Org/ComfyUI_frontend/issues/23050) · [Frontend #23773](https://github.com/Comfy-Org/ComfyUI_frontend/issues/23773)
- **已核对**。`comfyui_run(wait=true)` 的调用等待默认 2 分钟、最多 5 分钟。Host 可在关面板后继续查 `/queue` 和 `/history/{prompt_id}`，但从提交起 30 分钟就停止自动跟踪，并在下一次读队列前标 `lost`，即使任务还在上游队列。`comfyui_progress` 可主动查一次。 [插件 README](https://github.com/Natsubrei/dsh-comfyui-panel/blob/8d3fa3a92ecc1962b3ef9bc0e446e131cf95448f/README.md#模型工具) · [等待逻辑](https://github.com/Natsubrei/dsh-comfyui-panel/blob/8d3fa3a92ecc1962b3ef9bc0e446e131cf95448f/index.js#L1340-L1384) · [跟踪预算](https://github.com/Natsubrei/dsh-comfyui-panel/blob/8d3fa3a92ecc1962b3ef9bc0e446e131cf95448f/run-tracker.js#L66-L110) · [跟踪逻辑](https://github.com/Natsubrei/dsh-comfyui-panel/blob/8d3fa3a92ecc1962b3ef9bc0e446e131cf95448f/run-tracker.js#L187-L241) · [官方路由](https://docs.comfy.org/development/comfyui-server/comms_routes#core-api-routes)
- **建议**。调用等待结束时给出任务 ID 和继续查询入口。只要上游仍确认任务排队或运行，就继续跟踪并分别显示等待与运行时间。对连续无法确认的任务才启用观察时限。验收时覆盖排队和运行各超过 30 分钟，以及关面板后取回终态。

## P0 · 提交校验和运行报错

- **用户报告**。ComfyUI #4877 的提交日志同时出现 checkpoint、IPAdapter 和 CLIP Vision 的 `Value not in list`，原帖希望「the node should show an error (or error when run)」。该帖记录的是当时的症状与日志。 [ComfyUI #4877](https://github.com/Comfy-Org/ComfyUI/issues/4877)
- **已核对**。`POST /prompt` 可以接受有效输出，同时返回其他输出的 `node_errors`。插件在 HTTP 错误时抛出原始响应，但接受任务时忽略 `node_errors`。运行期 `execution_error` 包含节点 ID、类型和异常，关闭面板后 Host 从 history 提取的错误目前只保留异常文本。 [上游提交处理](https://github.com/Comfy-Org/ComfyUI/blob/master/server.py#L1223-L1239) · [上游运行错误](https://github.com/Comfy-Org/ComfyUI/blob/master/execution.py#L721-L732) · [插件运行回执](https://github.com/Natsubrei/dsh-comfyui-panel/blob/8d3fa3a92ecc1962b3ef9bc0e446e131cf95448f/index.js#L1317-L1341) · [插件历史错误](https://github.com/Natsubrei/dsh-comfyui-panel/blob/8d3fa3a92ecc1962b3ef9bc0e446e131cf95448f/run-tracker.js#L356-L371)
- **建议**。在对话回执里列出拒绝入队、已入队但部分输出被跳过、执行失败三种情况。保留节点 ID、类型、可用的输入名及受影响输出，避免将画布切换后的节点误认成失败节点。验收要有一个输出通过、一个被跳过的 2xx 响应。

## P1 · 重连与上游重启

- **用户报告**。一位用户说「the frontend showed a “Reconnecting” message after waiting for a while」，终端停在 `got prompt`。另一位用户在显卡崩溃后说「I lose the entire queue when this happens」。两条报告描述的现象不能单凭界面提示区分。 [ComfyUI #7558](https://github.com/Comfy-Org/ComfyUI/issues/7558) · [ComfyUI Discussion #1856](https://github.com/Comfy-Org/ComfyUI/discussions/1856)
- **已核对**。上游 WebSocket 建连发送队列状态，同一执行客户端重连时可收到当前节点。上游 `PromptQueue` 将队列和 job history 保存在进程内存。插件已有 `comfyui_status` 诊断和 HTTP 轮询，持久化的运行归属允许 Host 重启后按已知任务 ID 再查。逐节点进度和预览依赖编辑器连接。 [上游 WebSocket](https://github.com/Comfy-Org/ComfyUI/blob/master/server.py#L336-L355) · [上游 PromptQueue](https://github.com/Comfy-Org/ComfyUI/blob/master/execution.py#L1334-L1343) · [插件 README](https://github.com/Natsubrei/dsh-comfyui-panel/blob/8d3fa3a92ecc1962b3ef9bc0e446e131cf95448f/README.md#模型工具) · [按 ID 刷新](https://github.com/Natsubrei/dsh-comfyui-panel/blob/8d3fa3a92ecc1962b3ef9bc0e446e131cf95448f/index.js#L936-L963)
- **建议**。把编辑器断线、Host 请求上游失败、上游可达但队列和 history 均无此 ID 分别报出。连接恢复后查询同一 ID，仍无记录就显示结果未知。若上游重启导致任务丢失，可由用户确认后重新提交，避免重复生成。

## P1 · 缺模型与模型不可见

- **用户报告**。一位 Desktop 用户称已把 checkpoint 放进应用包内的 `models/checkpoints`，但「when I ran the workflow, it still reported this error」。其日志里的 `ckpt_name … not in []` 显示 loader 的候选列表为空，文件所在位置和实际搜索路径还需核对。 [ComfyUI Discussion #7837](https://github.com/Comfy-Org/ComfyUI/discussions/7837) · [官方模型路径说明](https://docs.comfy.org/basic-concepts/models#adding-extra-model-paths)
- **已核对**。`comfyui_node_info` 可读 loader 输入定义，但其 `/object_info` 缓存长达 10 分钟。上游有按节点类型查询定义和按模型类别查询可见文件的路由。ComfyUI OSS 的 Errors tab 已对有下载链接的缺失模型提供下载入口。 [插件节点定义查询](https://github.com/Natsubrei/dsh-comfyui-panel/blob/8d3fa3a92ecc1962b3ef9bc0e446e131cf95448f/index.js#L1657-L1694) · [官方路由](https://docs.comfy.org/development/comfyui-server/comms_routes#core-api-routes) · [OSS 缺模型改动](https://github.com/Comfy-Org/ComfyUI_frontend/pull/9921) · [官方 Errors 指南](https://docs.comfy.org/interface/right-side-panel#errors)
- **建议**。先按报错节点现查其 loader 候选值，解释「同名文件不在上游可选项」及应核对的目录类别。仅依据当前 API 能观测到的数据判断。下载和安装可引导到 ComfyUI 的原生路径。

## P1 · 从历史取回产物

- **用户报告**。一位 Desktop 用户说「I like to have the images as previews and then save what i want」，当时要先从历史加载工作流才能保存选中的预览。现行官方指南已经列出 Job History 下载预览和 Assets 分组下载。 [ComfyUI 官方论坛原帖](https://forum.comfy.org/t/saving-images-and-loading-previous-queues-sucks-compared-to-old-comfy-please-change-it/462/1) · [官方 Job History](https://docs.comfy.org/interface/job-history#job-list-and-actions) · [官方 Assets](https://docs.comfy.org/interface/assets#downloading-assets)
- **已核对**。官方示例按 `/history/{prompt_id}` 找文件后用 `/view` 取回。插件的 `comfyui_outputs` 也按本会话任务 ID 查询，能返回完整 `outputs` 字段。附图和保存都先取前四个 `type=output` 的图片条目，下载支持 PNG、JPEG 和 WebP。 [官方 API 示例](https://github.com/Comfy-Org/ComfyUI/blob/master/script_examples/websockets_api_example.py) · [插件产物工具](https://github.com/Natsubrei/dsh-comfyui-panel/blob/8d3fa3a92ecc1962b3ef9bc0e446e131cf95448f/index.js#L2361-L2394) · [图片筛选](https://github.com/Natsubrei/dsh-comfyui-panel/blob/8d3fa3a92ecc1962b3ef9bc0e446e131cf95448f/index.js#L2689-L2721)
- **建议**。先在会话的运行结果中保留任务 ID 和可选产物清单，让用户能保存指定图片。视频下载可另用实际的视频输出节点验证后再排期。全局资产浏览已有原生入口。

## P2 · 分享工作流之后能否运行

- **用户报告**。一位用户加载社区共享的图后说「some/many of nodes were red after loading them」，并希望 JSON 告知来源版本。官方 schema 的顶层 `version` 表示文件格式版本，官方也支持分享 JSON 或从带元数据的输出恢复工作流。 [ComfyUI #5200](https://github.com/Comfy-Org/ComfyUI/issues/5200) · [官方 Workflow JSON schema](https://docs.comfy.org/specs/workflow_json) · [官方工作流分享指南](https://docs.comfy.org/basic-concepts/workflow#saving-and-sharing-workflows)
- **已核对**。插件已有具名槽位、会话工作区 JSON 导入导出和 `SaveImage` PNG 恢复入口。导入工具核对 UI workflow 的基本形状，当前回执给出节点数和连线数。 [插件 README](https://github.com/Natsubrei/dsh-comfyui-panel/blob/8d3fa3a92ecc1962b3ef9bc0e446e131cf95448f/README.md#模型工具) · [导入逻辑](https://github.com/Natsubrei/dsh-comfyui-panel/blob/8d3fa3a92ecc1962b3ef9bc0e446e131cf95448f/index.js#L2320-L2355)
- **建议**。在导入后复用节点与模型检查，报告此上游可确认缺失的节点类型和模型引用。用户分享时可一并提供确知的环境版本。跨机器的完整可复现性仍取决于接收环境的权重、自定义节点及其依赖。 [官方自定义节点说明](https://docs.comfy.org/basic-concepts/custom-nodes#2-installing-node-dependencies)
