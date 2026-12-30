# 配置与排障

[项目首页](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/README.md) · [使用指南](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/guide.md) · [助手工具](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/tools.md) · [English](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/configuration_en.md)

打开 **设置**，在 **当前连接** 中查看 ComfyUI 的地址和管理方式。默认地址是 `http://127.0.0.1:8188`，这里的本机指运行 DSH 的机器。

| 你的情况 | 操作 |
| --- | --- |
| 想从面板启动本机 ComfyUI | [设置启动目录](#启动本机服务) |
| 使用其他端口或远程服务器 | [更改连接地址](#更改连接地址) |
| 看到 **仅连接** 或 **外部运行** | [确认在哪里启停服务](#在哪里启停服务) |
| 想自定义启动命令、健康检查或重启策略 | [用 profile 管理服务](#用-profile-管理服务) |
| 启动失败、超时或遇到 CUDA 报错 | [排查启动问题](#排查启动问题) |
| 音视频无法加载、播放或抽帧 | [排查音视频问题](#排查音视频问题) |
| 关心版本兼容、数据发送范围或 iframe 权限 | [兼容性与安全](#兼容性与安全) |

## 启动本机服务

1. 在 **设置 → 启动配置** 中填入包含 `main.py` 的 ComfyUI 目录。Windows 便携版也可以填解压后的外层目录。
2. 点 **检测目录**，确认面板找到的 Python 命令。这一步不会运行 Python。
3. 如需自动启动，勾选 **随 DSH 启动**。点 **保存并启动**。以后可以直接在画布上点 **启动**。

在 **输入、输出与 CPU 选项** 中可以填入输入目录和输出目录的绝对路径。留空时使用 ComfyUI 默认目录。保存的设置会在下次通过面板启动时生效。

如果服务由面板管理，可以点 **重启并应用**。**重启会中断所有用户正在执行的任务并重新加载画布。** 请先保存工作。

![设置页显示当前连接地址、启动目录、输入输出目录和随 DSH 启动开关](../assets/readme/settings.png)

## 更改连接地址

1. 在 **设置 → ComfyUI 服务地址** 填写 HTTP 或 HTTPS 地址。可以带路径前缀，请勿包含凭据、查询参数或片段。远程地址需要先确认信任。**恢复默认地址** 只会填入 `http://127.0.0.1:8188`。
2. 点 **测试连接**。DSH 从宿主机请求 `/system_stats`，显示版本、设备和往返耗时。测试不会更改当前连接。
3. 先保存各标签页的工作流和启动设置，再点 **保存并重新连接**。插件会再次测试地址，成功后通过 DSH 保存并重载。切换影响整个 profile，已打开的面板会刷新，由面板启动的进程可能停止。测试失败或 DSH 拒绝写入时保留原配置。

插件按地址区分助手会话、已保存的工作流、启动设置和媒体缓存。首次切换会在配置中记录原地址的指纹 `connectionBase`，切回时可恢复原有的持久化数据。手动编辑时请保留此字段。

如果 DSH 未提供配置编辑器、启用了 `supervise.enabled` 或 `forwardAuthorization`，或原地址包含凭据、查询参数或片段，面板只允许测试。上层配置覆盖也可能导致保存被拒。

### 手动配置

在当前 DSH profile 的 `cordis.patch.yml` 中，用相同的 `id` 覆盖插件配置。将示例中的 `upstream` 改为实际地址。**补丁会替换整个 `config`**，请保留 `prefix: /comfyui` 和其他需要的选项。

```yaml
- insert:
    - id: dsh-comfyui-panel
      name: dsh-comfyui-panel
      config:
        upstream: http://127.0.0.1:8188
        prefix: /comfyui
```

ComfyUI 前端和自定义节点界面在与 DSH 同源的 iframe 中运行，可以借助浏览器的登录会话访问 DSH。只连接可信的 `upstream`，只安装可信的节点包。代理默认不转发 `Authorization`。有关凭据和访问权限，见[安全说明](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/SECURITY.md)。

## 在哪里启停服务

面板可以直接启停通过 HTTP 连接的本机服务。地址须使用 `127.0.0.1`、`localhost` 或 `[::1]`，显式指定非默认端口（如 `8188`），路径为根目录，且不含凭据、查询参数或片段。

使用 `[::1]` 时，还要让 ComfyUI 监听同一地址（`--listen ::1`）；默认的启动命令只监听 `127.0.0.1`，见 [supervise 配置](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/supervise.md)。

- **仅连接**。远程服务、HTTPS 地址、带路径前缀的代理等都属于这种情况。请在服务所在的机器上启停。即使启用了 `supervise`，这些地址也只能连接。
- **外部运行**。服务已经可以使用。面板只有在能确认监听端口的进程及其工作目录都匹配时才会接管服务。Windows 上已启动的服务通常显示为 **外部运行**，需要停止时请回到原来的启动位置。

## 用 profile 管理服务

需要自定义命令、环境变量、健康检查或重启策略时，按 [supervise 配置说明](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/supervise.md) 设置 `supervise.enabled: true`。有权修改 `cordis.patch.yml` 的人可以在 DSH 所在的机器上执行命令，请限制此文件的写入权限。

启用后，设置页显示 **由 profile 管理**，启动表单会隐藏。每次启动和重启都使用 profile 中的配置。

## 排查启动问题

在 **设置 → 当前连接** 点击 **复制诊断信息**，可将报告粘贴到问题反馈中。报告包含版本、主机系统、服务管理方式、存储与同步状态、画布计数和最近一次服务或同步错误的类别。无法确认的字段显示为 `null`。报告不含服务地址、本机路径、工作流内容、凭据或错误原文。浏览器拒绝访问剪贴板时，可在按钮下方手动复制。

### 启动失败或超时

先查看画布或设置页上的错误信息和日志路径。如果启动超时但进程仍在运行，可以继续等待，也可以先停止进程再重试。助手工具 `comfyui_status` 的 `diagnostics` 字段也会给出排查建议。

### 出现 `Torch not compiled with CUDA enabled`

临时使用时，可以勾选 **CPU 模式**（`--cpu`），但生成图片会慢很多。要使用 GPU，请在 ComfyUI 使用的 Python 环境中安装适配显卡的 PyTorch，再关闭 **CPU 模式**。NVIDIA 显卡可用 CUDA 版，支持 ROCm 的 AMD 显卡可用 ROCm 版。

## 排查音视频问题

- **输入页找不到文件。** 确认所连接的 ComfyUI 提供 `LoadVideo` 或 `LoadAudio`，并检查对应节点的文件列表。面板只显示输入目录顶层的文件。工作流预检目前只核对输入图片，音视频文件需单独确认。
- **面板无法播放音视频。** 浏览器需要支持文件的容器格式和音视频编码。可用本地播放器检查原文件。如果是运行结果，先到 **输出** 页下载。浏览器播放无需在 DSH 主机上安装 FFmpeg。
- **助手无法读取媒体信息或抽帧。** 即使 ComfyUI 在远程服务器上，也请在运行 DSH 的机器上安装 FFmpeg。在启动 DSH 的环境中运行 `ffprobe -version`，抽帧时还要检查 `ffmpeg -version`。如果修改了 `PATH`，请重启 DSH。抽帧需要当前会话的视频输出，且视频时长必须可读取。
- **对话里没有视频帧。** 查看 `comfyui_media` 返回的 `framesNote` 和 `skippedFrames`。确认 DSH 附件服务可用，并选择支持图片输入的模型。每次最多附上四张 JPEG 图片。

## 兼容性与安全

- 已验证的 ComfyUI 前端版本为 `comfyui-frontend-package` 1.61.13。版本不同或无法读取时，`comfyui_status` 会提示。
- 工具使用的工作流名称是相对于 `workflows/` 的路径，省略 `.json` 后缀。
- ComfyUI 前端和自定义节点界面在与 DSH 同源的 iframe 中运行，可以借助你的登录会话访问 DSH。请只连接可信的 `upstream`，只安装可信的节点包。代理默认不转发 `Authorization`。凭据和访问权限详见[安全说明](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/SECURITY.md)。
- 提示词、工作流 JSON 和生成参数会发送给你当前选择的模型服务商。包含隐私或未公开参数的工作流，请先确认模型服务可信。
- 第三方工作流的自定义节点会在 ComfyUI 服务端执行 Python 代码。从 Civitai 导入工作流后，先用预检确认节点来源，不要直接运行来源不明的包。
