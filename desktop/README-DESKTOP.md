# AI Native Studio 桌面版（Electron）

## Windows（v1.3）

- `AI-Native-Studio-1.3.0-Setup.exe`：双击安装，创建桌面/开始菜单快捷方式，打开原生应用窗口。
- 便携安装：`AI-Native-Studio-1.3.0-Windows-Client.zip` → 解压 → 双击「安装桌面版.cmd」。
- 配置：`%APPDATA%\AI Native Studio\.env`（首次启动自动生成）
- 数据目录：`%APPDATA%\AI Native Studio\data`
- 卸载：Windows 设置 → 应用 → AI Native Studio（或安装目录 `Uninstall AI Native Studio.cmd`）

## 本地 5 模型（v1.3，推荐）

v1.3 默认 `MODEL_PROFILE=auto`：启动时若检测到本机 Ollama 的 5 个本地模型，就自动用本地模型；
否则回退云端/自定义网关。桌面端会自动拉起 Ollama（若已安装）。

1. 安装 [Ollama](https://ollama.com/download)（Windows 安装包）
2. 拉取 5 个模型（任选其一）：
   - 双击/运行 `scripts\setup-local-models.ps1`（安装包内含），或
   - 手动：`ollama pull deepseek-r1:1.5b`、`qwen2.5:3b`、`qwen2.5-coder:3b`、`gemma3:1b`、`llama3.2:3b`
3. 重启「AI Native Studio」：
   - 主页顶栏 5 个模型徽标（DeepSeek / ChatGPT / Claude / Gemini / Grok）变绿
   - 主页 hero 出现「本地模型 5」徽标，CEO 卡片显示 `chatgpt · qwen2.5:3b`
   - 「模型路由」页可看到 5 个本地模型并逐个测试

模型映射与完整说明：[docs/local-models.md](../docs/local-models.md)。

模式切换（`.env`）：`MODEL_PROFILE=auto`（默认）/ `local`（强制本地）/ `cloud`（强制云端）。
本地模式不需要任何 API Key；`OLLAMA_BASE_URL` 默认 `http://127.0.0.1:11434/v1`。

## Linux（v1.3 网页版）

```bash
tar -xzf AI-Native-Studio-1.3.0-linux-web-x64.tar.gz
cd AI-Native-Studio-1.3.0-linux-web-x64
bash install-web.sh
```

- 启动：`bash ~/.local/share/ai-native-studio-web/start.sh`（自动打开浏览器）
- 本地模型：`bash scripts/setup-local-models.sh`（需先装 Ollama）
- 配置：`~/.local/share/ai-native-studio-web/.env`

## 说明

- 桌面版内置 Node 后端，本地运行；**本地模型模式完全离线可用**（Ollama 在本机）。
- 云端模式：`.env` 配置 `NLP_BASE_URL` + 各 Key，或 `COMPAT_*` 自定义网关；`PROXY_URL` 支持代理。
- 手机控制（ADB）需要本机安装 `adb` 并授权设备；Web 模式监听 `0.0.0.0` 供手机访问。
- 安装包未签名；Windows SmartScreen 提示时选「更多信息 → 仍要运行」。
