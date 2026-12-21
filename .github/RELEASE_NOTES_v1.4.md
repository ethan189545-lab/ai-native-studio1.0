# AI Native Studio v1.4 — Linux 桌面客户端 + macOS 桌面客户端（Apple Silicon / Intel）

> 2026-12-21 · 原生 App 窗口（Electron）· 内置 5 个本地大模型（Ollama）· 云端双模式

## 本次新增

- **Linux x64 桌面客户端**：原生窗口 + 内置后端；`bash install-linux.sh` 安装到用户目录并创建应用菜单项
- **macOS 桌面客户端**：同时提供 **Apple Silicon（arm64）** 与 **Intel（x64）** 两个安装包（macOS 13+）
- 功能与 v1.3 一致：**5 个本地大模型**（DeepSeek / ChatGPT / Claude / Gemini / Grok 槽位）、
  `MODEL_PROFILE=auto|local|cloud`、桌面端自动拉起 Ollama、云端/自定义网关（`COMPAT_*`）、代理（`PROXY_URL`）
- Windows 客户端保持不变（使用 **v1.3** 的 `AI-Native-Studio-1.3.0-Setup.exe`）

## 下载（v1.4 资产）

| 文件 | 大小 | 平台 |
|---|---|---|
| `AI-Native-Studio-1.4.0-linux-x64.tar.gz` | 118.9 MB | Linux x64 桌面客户端 |
| `AI-Native-Studio-1.4.0-macos-arm64.tar.gz` | 114.9 MB | macOS 13+ · Apple Silicon（M 系列） |
| `AI-Native-Studio-1.4.0-macos-x64.tar.gz` | 119.1 MB | macOS 13+ · Intel |
| `SHA256SUMS-v1.4.txt` | — | 以上资产的 SHA-256 |

> Windows 桌面客户端：见 [v1.3 Release](https://github.com/ethan189545-lab/ai-native-studio1.0/releases/tag/v1.3)。
> Linux 网页版仍在 v1.3：`AI-Native-Studio-1.3.0-linux-web-x64.tar.gz`（适合无桌面/服务器环境）。

## 安装：Linux x64

```bash
tar -xzf AI-Native-Studio-1.4.0-linux-x64.tar.gz
cd AI-Native-Studio-1.4.0-linux-x64
bash install-linux.sh
```

- 安装到 `~/.local/share/ai-native-studio-app`，应用菜单出现「AI Native Studio」
- 启动：`~/.local/share/ai-native-studio-app/ai-native-studio.sh`（自动加 `--no-sandbox`）
- 配置：`~/.config/AI Native Studio/.env`；数据：`~/.config/AI Native Studio/data`
- 依赖：常见桌面发行版自带 `libgtk-3` / `libnss3` / `libgbm1` / `libasound2`；如缺失：
  `sudo apt install libgtk-3-0 libnss3 libgbm1 libasound2`

**本地 5 模型（可选）**

```bash
curl -fsSL https://ollama.com/install.sh | sh      # 安装 Ollama
bash ~/.local/share/ai-native-studio-app/scripts/setup-local-models.sh
# 重启 AI Native Studio：auto 模式检测到 5 个本地模型即切换本地
```

## 安装：macOS（13+）

```bash
# Apple Silicon（M1/M2/M3/M4…）
tar -xzf AI-Native-Studio-1.4.0-macos-arm64.tar.gz
cd AI-Native-Studio-1.4.0-macos-arm64
bash install-macos.command

# Intel Mac
tar -xzf AI-Native-Studio-1.4.0-macos-x64.tar.gz
cd AI-Native-Studio-1.4.0-macos-x64
bash install-macos.command
```

- 安装到 `~/Applications/AI Native Studio.app`，并自动打开
- 配置：`~/Library/Application Support/AI Native Studio/.env`；数据：`~/Library/Application Support/AI Native Studio/data`
- **未签名、未公证**：首次打开若被 Gatekeeper 拦截 → 右键 App →「打开」；或 系统设置 → 隐私与安全性 →「仍要打开」
  （安装脚本已 `chmod` 可执行位并尝试 `xattr -dr com.apple.quarantine`）
- 本地模型：安装 Ollama（`brew install --cask ollama` 或官网 `.dmg`）后执行
  `bash "$HOME/Applications/AI Native Studio.app/Contents/Resources/app/scripts/setup-local-models.sh"`，再重启 App

## 5 个本地模型（与 v1.3 相同）

| 主页槽位 | 本地模型 | 定位 |
|---|---|---|
| DeepSeek | `deepseek-r1:1.5b` | 规划 / 推理 |
| ChatGPT | `qwen2.5:3b` | 执行 / 工具调用 |
| Claude | `qwen2.5-coder:3b` | 写作 / 审查 |
| Gemini | `gemma3:1b` | 记忆 / 重排 / 轻量 |
| Grok | `llama3.2:3b` | 通用 / 备用执行 |

默认 `MODEL_PROFILE=auto`：启动时 5 个本地模型齐全 → 本地（无需 Key，成本 $0）；否则回退云端。
桌面端启动时自动拉起 Ollama（PATH / `/usr/local/bin` / `/opt/homebrew/bin` / `/usr/bin`）。

## 构建与验证（如实说明）

构建环境：Windows 11 + Electron 45.6.1 官方模板（`darwin-x64` / `darwin-arm64` / `linux-x64`）。

已核验：

- Linux 归档 205 个条目；`AI Native Studio` 主程序为 ELF、权限 `-rwxr-xr-x`；`install-linux.sh` 语法通过
- macOS 归档各 712 个条目；主可执行文件为 Mach-O、`-rwxr-xr-x`；Helper / Framework 可执行位已设置；
  framework 符号链接（`Versions/Current -> A`、`Electron Framework -> Versions/Current/...`）完整保留
- `Info.plist`：`CFBundleDisplayName/Name/Executable = AI Native Studio`，`CFBundleIdentifier = com.ainativestudio.app`，
  `CFBundleIconFile = AI Native Studio.icns`，`LSMinimumSystemVersion = 13.0`
- 三端包内应用版本 `1.4.0`，`src/config/models.local.json` 与本地模型安装脚本均在内
- 安装脚本 `bash -n` 语法检查通过

**未验证部分（请知悉）**：本机没有真实 Linux / macOS 环境，无法在对应系统上实际启动窗口。
Linux/macOS 的包结构、权限、符号链接、脚本已逐项检查，但首次运行仍可能遇到系统级依赖或 Gatekeeper 差异；
如有问题请提 Issue（附系统版本 + 终端报错）。

## 已知限制

- Linux 为 x64（未提供 arm64）；macOS 为独立 x64 / arm64 包（非 universal 单包）；macOS 需 13+
- 未做代码签名 / 公证；macOS 首次打开需右键「打开」；Linux 启动器带 `--no-sandbox`
- 应用图标沿用 Electron 默认图标（已重命名为 `AI Native Studio.icns`）
- 本地小模型（1.5B–3B）能力有限、首次/切换模型载入约 5–8 秒；本地模式无图像生成；可切云端
- 手机控制（ADB）需本机安装 `adb`；联网搜索依赖公开搜索引擎可达性

MIT License.
