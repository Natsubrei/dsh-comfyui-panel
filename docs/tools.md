# 助手工具

[项目首页](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/README.md) · [使用指南](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/guide.md) · [配置与排障](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/configuration.md) · [English](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/tools_en.md)

助手在对话中调用以下 19 个工具操作画布、查询依赖和运行工作流。读取或保存画布前，当前会话需要有已同步或已恢复的工作流。运行还需要可用的 API prompt。列出、读取或保存服务端文件都需要连接 ComfyUI。DSH 将会话草稿、运行记录和设置保存在 `dsh_comfyui` 中；切换服务地址后使用独立存储域。存储不可用时，临时保存在内存里的数据可能在重启后丢失。

## 工具清单

| 工具 | 用途 | 需要打开面板 |
| --- | --- | --- |
| `comfyui_status` | 查看服务、编辑器、标签、工作流、存储和最近一次运行。`diagnostics` 提供排查建议。 | 否 |
| `comfyui_graph_read` | 读取节点、标题、控件、连线和分组。`layout=true` 检查最多 600 个节点的位置和重叠（结果过多时给出 `truncated` 标记），`full=true` 返回原始工作流和 API prompt。 | 否 |
| `comfyui_node_info` | 查询节点类型和输入定义，包括前端注释节点 `Note` 和 `MarkdownNote`。 | 否 |
| `comfyui_edit` | 编辑节点、控件和连线，添加注释，修改标题（`set_title`）和执行模式（`set_mode`），或管理分组（`add_group`、`update_group`、`remove_group`）。 | 是 |
| `comfyui_screenshot` | 将画布保存为 PNG，返回可用 `read_image` 打开的路径。 | 是 |
| `comfyui_run` | 提交工作流，返回 `prompt_id` 和实际使用的种子。`wait=true` 等待结果，返回状态、出错节点、错误摘要、媒体清单和最多四张图片附件（每张最多 20 MiB），不返回原始 history。 | 否 |
| `comfyui_progress` | 查询本会话的运行进度和输出。关闭面板后，Host 仍跟踪任务，逐节点进度和实时预览会停止。 | 否 |
| `comfyui_cancel` | 删除排队任务或请求中断正在执行的任务。 | 否 |
| `comfyui_outputs` | 列出最近十次运行。指定 `promptId` 后，`mode` 可选 `metadata`（查询图片、视频和音频的文件 ID）、`attach`（附上最多四张 PNG、JPEG 或 WebP 图片）或 `save`（保存最多四个所选媒体文件）。 | 否 |
| `comfyui_library` | 搜索和检查 Civitai 工作流、另存新文件、按 `kind` 查询图片、视频或音频输入和模型，或把本会话的输出媒体复制到输入目录。 | 否 |
| `comfyui_media` | 查询本会话某个输出的大小、格式、时长、编码和音视频流信息，或从视频输出均匀或按指定时间抽取最多四张 JPEG 帧。查询需要在运行 DSH 的机器上安装 `ffprobe`，抽帧还需要在同一台机器上安装 `ffmpeg`。 | 否 |
| `comfyui_workflow_check` | 检查当前画布或已保存工作流的节点、模型和输入图片。 | 否 |
| `comfyui_workflow_list` | 列出最近修改的最多 100 个工作流文件，标出当前工作流。 | 否 |
| `comfyui_workflow_save` | 将当前画布保存到 ComfyUI。覆盖已有文件需指定 `overwrite: true`。 | 否 |
| `comfyui_workflow_load` | 按名称从文件重新加载工作流并同步画布。可能替换未保存的编辑，请先保存。 | 是 |
| `comfyui_workflow_switch` | 按 `name` 切换到已打开的标签，保留未保存的编辑。重名时用 `path` 指定。 | 是 |
| `comfyui_workflow_close` | 用户同意后传 `confirm: true` 关闭标签。文件有修改时会弹出保存对话框。临时标签有未保存的修改时会拒绝关闭。 | 是 |
| `comfyui_workflow_export` | 将画布或已保存的工作流导出为会话工作区里的 JSON 文件。 | 否 |
| `comfyui_workflow_import` | 从会话工作区导入工作流 JSON 并检查依赖。覆盖已有文件需指定 `overwrite: true`。 | 否 |

## 编辑和运行时的注意事项

- **查找节点**时，可以用 `nodeIds`、`nodeTypes` 或 `search` 筛选（空数组 `[]` 表示不匹配任何节点），用 `upstreamDepth` 和 `downstreamDepth` 扩展查询。`includeWidgets`、`includeConnections`、`fullWidgets` 和 `limit` 控制返回内容。
- **编辑或运行前**，将读取到的 `revision` 作为 `expectedRevision` 传给工具。`comfyui_edit` 要求它是非负整数，否则直接报错。收到 `WORKFLOW_CHANGED` 时请重新读取画布。编辑默认在第一处失败时停止，保留之前的修改。`atomic: true` 会在失败时回滚。`ATOMIC_SNAPSHOT_UNAVAILABLE` 表示未能创建快照，画布未变。遇到 `syncError` 时先检查画布再重试。
- **临时调整参数**可以用 `overrides`，只对本次运行生效。支持数值、文本、布尔值和下拉选项。能获取 `/object_info` 时，工具还会检查类型、范围和可选值。无效参数返回 `INVALID_OVERRIDES`，部分输出未通过校验时返回 `node_errors`。`SaveImage` 写入 PNG 的工作流仍使用画布上的参数。
- **查询进度或输出**时，将运行结果的 `prompt_id` 作为 `promptId` 传入。面板打开时，Host 会核对编辑器中手动发起的任务，确认归属后才开始跟踪。新旧会话共用连接时，还需核对窗口和 `create_time`。连续 30 分钟无法确认状态时会显示 `lost`，可再按 `promptId` 查询。
- **提交结果未知**（`submission_unknown`）时，先将 `submissionId` 传给 `comfyui_progress`，避免重复提交。`recovered` 表示已找回，`expired` 表示记录已过期或本会话没有这条记录。
- **取消任务后**，`cancelled: true` 且 `action` 为 `deleted`（已从队列删除）或 `interrupted`（已确认中断）。`action` 为 `interrupt_requested`、`pending: true` 表示已请求中断但未确认完成。`settled`、`absent` 或 `delete_unconfirmed`（此时 `cancelled: false`）分别表示任务已结束、不在队列中或删除未确认。`durable: false` 表示记录暂存在内存中，后续查询会重试保存。
- **批量查询输出**时，给 `comfyui_outputs` 传入 `promptId` 和 `mode=metadata`。每页 `items` 最多 8 个文件，`total` 是可列出的已保存文件总数。把 `nextOffset` 作为下一次的 `offset`，直到它为 `null`。也可以用 `outputIds` 指定 1 到 4 个文件。旧调用方如需完整的 `outputs` 字段，请加 `includeRaw=true`，该字段包含所有节点的原始输出，不受分页或文件选择限制。
- **在对话中看图**时，请使用 `comfyui_run` 的 `wait=true` 或 `comfyui_outputs` 的 `mode=attach`。附件仅支持 PNG、JPEG 和 WebP 静态图片；视频和音频请在插件页面预览，或使用 `comfyui_media` 将视频帧作为 JPEG 图片附到对话。助手栏无法直接显示指向工作区文件路径的 Markdown 图片。
- **运行结果中的媒体**在 `media` 字段统一列出图片、视频和音频，每项包含 `id`、`kind`、`mediaType` 和文件名等元数据。兼容字段 `images` 仍只列图片文件名。`comfyui_outputs` 的 `save` 在未指定 `outputIds` 时选择前四个媒体；`attach` 会拒绝视频和音频。`comfyui_library` 的 `inputs` 用 `kind=image|video|audio` 选择 `LoadImage`、`LoadVideo` 或 `LoadAudio` 的输入列表。
