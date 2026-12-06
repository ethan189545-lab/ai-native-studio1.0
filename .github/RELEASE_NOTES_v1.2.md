# AI Native Studio v1.2 — macOS 桌面 App

首个 macOS 发行版，**桌面 App 形式**（Electron 原生窗口，不是浏览器网页）。功能与 Windows/Linux 版一致：公司运转台、多模型 Agent 运行时、RAG/记忆、生成式 UI、AI 控制 AI、联网搜索、可观测与评测、手机（Android ADB）控制。

## 安装（macOS x64；Apple Silicon 需 Rosetta 2）

> 无需安装 Node.js（App 已内置运行时）；无需 root。

```bash
tar -xzf AI-Native-Studio-1.2-macos.tar.gz
cd AI-Native-Studio-1.2-macos
bash install-macos.command
```

安装后：
- 「AI Native Studio.app」复制到 `~/Applications` 并自动打开
- 首次启动自动生成配置：`~/Library/Application Support/AI Native Studio/.env`，填入 API Key 后重启 App
- 数据：`~/Library/Application Support/AI Native Studio/data`
- 未签名 App 首次打开如被 Gatekeeper 拦截：右键 → 打开（安装脚本已尝试移除 quarantine）

## 说明

- 内置 Electron + Node 后端，运行时零 npm 依赖
- 手机控制（ADB）需要 `adb`（Android platform-tools）与已授权的 Android 设备
- 默认工作区为用户主目录；写文件/执行命令等高危动作需人工审批
- 与 Windows/Linux 版共享同一套 Provider 路由与数据格式（JSON 存储）

MIT License.
