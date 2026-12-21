# AI Native Studio 桌面客户端（Electron）

> 当前版本：**v1.4.0**（Linux x64 / macOS Intel / macOS Apple Silicon）+ Windows v1.3。
> 所有桌面客户端都内置后端与 **5 个本地模型（Ollama）** 支持：`MODEL_PROFILE=auto` 时检测到 5 个本地模型就用本地，否则回退云端。详见 [docs/local-models.md](../docs/local-models.md)。

## Windows（v1.3）

- `AI-Native-Studio-1.3.0-Setup.exe`：双击安装，创建桌面/开始菜单快捷方式，打开原生应用窗口。
- 便携安装：`AI-Native-Studio-1.3.0-Windows-Client.zip` → 解压 → 双击「安装桌面版.cmd」。
- 配置：`%APPDATA%\AI Native Studio\.env`
- 数据：`%APPDATA%\AI Native Studio\data`
- 卸载：Windows 设置 → 应用 → AI Native Studio

## Linux x64（v1.4）

下载 `AI-Native-Studio-1.4.0-linux-x64.tar.gz`：

```bash
tar -xzf AI-Native-Studio-1.4.0-linux-x64.tar.gz
cd AI-Native-Studio-1.4.0-linux-x64
bash install-linux.sh
```

- 安装位置：`~/.local/share/ai-native-studio-app`，应用菜单出现「AI Native Studio」
- 启动：`~/.local/share/ai-native-studio-app/ai-native-studio.sh`（已自动加 `--no-sandbox`）
- 配置：`~/.config/AI Native Studio/.env`；数据：`~/.config/AI Native Studio/data`
- 依赖：常见桌面发行版自带 `libgtk-3` / `libnss3` / `libgbm1` / `libasound2`；如缺可安装（Ubuntu/Debian）：
  `sudo apt install libgtk-3-0 libnss3 libgbm1 libasound2`
- 本地模型：安装 [Ollama](https://ollama.com/download)（`curl -fsSL https://ollama.com/install.sh | sh`）后执行
  `bash ~/.local/share/ai-native-studio-app/scripts/setup-local-models.sh`，再重启 App。
- 说明：x64 包；ARM Linux 需自行用源码/Electron arm64 构建；Wayland/X11 均可（Electron 自动选择）。

## macOS（v1.4，macOS 13+）

按芯片选择安装包：

| 芯片 | 安装包 |
|---|---|
| Apple Silicon（M1/M2/M3/M4…） | `AI-Native-Studio-1.4.0-macos-arm64.tar.gz` |
| Intel | `AI-Native-Studio-1.4.0-macos-x64.tar.gz` |

```bash
tar -xzf AI-Native-Studio-1.4.0-macos-arm64.tar.gz
cd AI-Native-Studio-1.4.0-macos-arm64
bash install-macos.command
```

- 安装位置：`~/Applications/AI Native Studio.app`；脚本修复可执行位、移除 quarantine 并打开
- 配置：`~/Library/Application Support/AI Native Studio/.env`；数据：`~/Library/Application Support/AI Native Studio/data`
- **未签名 / 未公证**：首次打开若被 Gatekeeper 拦截 → 右键 App → 打开（或 系统设置 → 隐私与安全性 → 仍要打开）
- 本地模型：安装 Ollama（`brew install --cask ollama` 或官网 `.dmg`）后执行
  `bash "$HOME/Applications/AI Native Studio.app/Contents/Resources/app/scripts/setup-local-models.sh"`，再重启 App。
- macOS 最低版本 13.0（Electron 45 的要求）；应用图标沿用 Electron 默认图标（已改名为 AI Native Studio.icns）。

## 本地 5 模型（所有桌面端通用）

| 主页槽位 | 本地模型 | 定位 |
|---|---|---|
| DeepSeek | `deepseek-r1:1.5b` | 规划 / 推理 |
| ChatGPT | `qwen2.5:3b` | 执行 / 工具调用 |
| Claude | `qwen2.5-coder:3b` | 写作 / 审查 |
| Gemini | `gemma3:1b` | 记忆 / 重排 / 轻量 |
| Grok | `llama3.2:3b` | 通用 / 备用执行 |

- 桌面端启动时自动拉起 Ollama（`local` / `auto` 模式，查找 PATH 与常见安装路径）。
- 模式切换（`.env`）：`MODEL_PROFILE=auto`（默认）/ `local`（强制本地）/ `cloud`（强制云端）；
  本地模式不需要任何 API Key；`OLLAMA_BASE_URL` 默认 `http://127.0.0.1:11434/v1`。
- 首次/切换模型需载入权重（约 5–8 秒）；1.5B–3B 小模型能力有限，重要结论请核对。

## 跨平台构建（从 Windows）

```powershell
npm install
powershell -NoProfile -ExecutionPolicy Bypass -File desktop\build-win-client.ps1      # Windows（v1.4.0 命名）
powershell -NoProfile -ExecutionPolicy Bypass -File desktop\build-unix-clients.ps1     # Linux x64 + macOS x64/arm64
```

- 构建脚本使用官方 Electron 45.6.1 模板；macOS 模板由 7-Zip 解压（保留 framework 符号链接），
  用 GNU tar `--mode` 强制写入可执行位，`Info.plist` 已改为 AI Native Studio / `com.ainativestudio.app`。
- 未做 Apple Developer ID 签名与公证；未在真实 Linux/macOS 机器上运行验证（构建环境为 Windows）。
  如遇问题请提 Issue 并附系统版本与报错日志。
