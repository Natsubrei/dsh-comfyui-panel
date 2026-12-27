# dsh-comfyui-panel

![DeepSeek Harness 中的 ComfyUI 画布与侧边助手](assets/readme/social-preview.png)

[简体中文](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/README.md) · [English](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/README_en.md)

[![npm version](https://img.shields.io/npm/v/dsh-comfyui-panel)](https://www.npmjs.com/package/dsh-comfyui-panel)
[![GitHub stars](https://img.shields.io/github/stars/Natsubrei/dsh-comfyui-panel?style=social)](https://github.com/Natsubrei/dsh-comfyui-panel)
[![test](https://github.com/Natsubrei/dsh-comfyui-panel/actions/workflows/test.yml/badge.svg)](https://github.com/Natsubrei/dsh-comfyui-panel/actions/workflows/test.yml)
[![license](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

在 DeepSeek Harness（DSH）里打开 ComfyUI，画布和助手在同一页。助手读取的是你眼前这张工作流：解释节点、改提示词或参数、提交运行，失败后帮你找到出错节点，结果直接回到对话里。

拿别人的工作流改一改、反复调参出图时，画布、运行记录和对话不必来回切换。切换会话不会切换画布。

[安装](#安装) · [快速上手](#快速上手) · [一次完整的创作](#一次完整的创作) · [文档](#文档)

## 一次完整的创作

这个 Qwen-Image 2.1 工作流把参考图里的蓝发鲸鱼女仆做成贴纸，下方写着「收到」。在 **工作流** 中打开 `deepseek-chan-emoji`，画布右侧会显示助手建议的问题。

![ComfyUI 画布与右侧助手栏，空会话显示与当前画布相关的建议](assets/readme/panel.png)

### 先看懂画布

同步完成后，点右侧空会话里的 **解释这个工作流**，核对草稿再发送。助手会读取当前画布，按数据流向说明每个节点做什么、参数在哪里调，而不用逐个对照参数。

![助手在对话中按节点解释工作流](assets/readme/explain.png)

### 用一句话改提示词并运行

接着让它把角色的手势从 OK 改成双手比心，运行一次并展示结果。助手修改节点 #5 的提示词并提交任务，生成的图片会附在工具行里回到对话。**输出** 页可以下载原图，或 **复制到输入** 继续迭代。

![输出页显示刚生成的角色比心表情图，右侧对话附有图片和说明](assets/readme/latest-run.png)

### 失败时先定位

运行失败后，顶栏会显示 **运行失败**，**输出** 页列出出错节点和 ComfyUI 返回的原因。点 **请助手排查失败原因** 会把这次运行的标识追加到草稿，发送后助手读取详情并给出下一步。下面这次是临时把 `EmptyLatentImage`（#6）改成 16384×16384、批量 4 后显存不足，ComfyUI 在 node 11 中止；改动只对本次运行生效，画布上的 1024×1024、批量 1 没有被改掉。

![输出页显示显存不足的错误信息、出错节点 11 和请助手排查按钮](assets/readme/failed.png)

### 导入前先预检

拿到别人的工作流时，先在 **我的工作流** 里点 **预检**；正在编辑的画布点 **检查当前画布**。面板会检查节点类型、模型文件名和输入图片，缺少时列出本机已安装的候选项。下面这个副本引用了未安装的 VAE 文件名，面板在 #3 的候选里列出了本机可用的 VAE。也可以点 **询问助手** 把缺失项交给助手处理。

![工作流预检结果：缺少 #3 的 VAE 模型，并列出本机已安装的候选项](assets/readme/library.png)

以上操作处理的是当前画布和本次运行；助手不会自动发送草稿，也不会自行安装节点或下载模型。

## 安装

插件需要连接已有的 ComfyUI 服务。如果还没装 ComfyUI，请先看[官方安装指南](https://docs.comfy.org/installation)。本版插件支持 DSH `>=0.1.2-alpha.4 <0.4.0-0 || 0.4.0-rc.1`。用 npm 安装 DSH 时，请按对应版本的 `engines.node` 选择 Node.js，再运行 `npm i -g @deepseek-ai/dsh`。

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

1. 从 DSH 左侧栏打开 **ComfyUI**。默认连接 `http://127.0.0.1:8188`，顶栏显示 **服务在线** 或 **外部运行** 后即可打开工作流。
2. 本机服务还没启动时，到 **设置** 填 ComfyUI 目录，点 **检测目录**，再点 **保存并启动**。使用其他端口或远程服务时，在 **设置** 中[更改连接地址](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/configuration.md#更改连接地址)，点 **测试连接**，确认后点 **保存并重新连接**。
3. 在 **我的工作流** 里选文件，点 **预检 → 打开工作流**；本地文件点 **导入 JSON / ZIP**。同步后在右侧助手提问，或点空会话里的建议开始。

## 文档

- [使用指南](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/guide.md)：发送消息与附件、斜杠命令、模型与权限、工作流预检、Civitai 发现与导入、输入与模型、运行与输出。
- [配置与排障](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/configuration.md)：启动本机服务、更改连接地址、用 profile 管理服务、启动失败与 CUDA 报错、兼容性与安全。
- [助手工具](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/tools.md)：18 个助手工具的参数与用途，编辑和运行工作流时的注意事项。
- [supervise 配置](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/supervise.md)：自定义启动命令、环境变量、健康检查和重启策略。
