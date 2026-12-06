# AI Native Studio v1.1 — Windows 桌面客户端 + Linux 网页版

本次发布提供两种形态：

- **Windows 桌面客户端**：Electron 原生窗口，双击即用，不经过浏览器。
- **Linux 网页版**：内置 Linux Node 运行时，解压即运行，浏览器/手机访问。

## Windows 桌面客户端（推荐）

下载 **`AI-Native-Studio-1.0.0-Setup.exe`**（约 148MB，内置 Electron + Node 后端）：

1. 双击 `Setup.exe` 安装（安装到 `%LOCALAPPDATA%\AI Native Studio`）
2. 桌面/开始菜单出现「AI Native Studio」，双击打开原生应用窗口
3. 首次启动自动生成配置：`%APPDATA%\AI Native Studio\.env`，填入你的 OpenAI 兼容网关 Key 后重启
4. 数据：`%APPDATA%\AI Native Studio\data`

> 若安装器被安全软件拦截，可下载 `AI-Native-Studio-1.0.0-Windows-Client.zip`，解压后双击「安装桌面版.cmd」（无需 EXE，安装逻辑相同）。

## Linux 网页版

下载 **`AI-Native-Studio-1.1-linux-web-x64.tar.gz`**（内置 Linux Node 运行时，无需安装 Node）：

```bash
tar -xzf AI-Native-Studio-1.1-linux-web-x64.tar.gz
cd AI-Native-Studio-1.1-linux-web-x64
bash install-web.sh          # 安装到 ~/.local/share/ai-native-studio-web
# 或直接运行：
bash start.sh                # 自动打开浏览器 http://127.0.0.1:8787
```

- 配置：`~/.local/share/ai-native-studio-web/.env`
- 手机同 Wi-Fi 访问：`http://<本机IP>:8787`

## 全球使用（Bring Your Own Model）

不依赖任何特定中转站，可指向任意 OpenAI 兼容网关：

```dotenv
# 方式一：替换主网关（推荐）
NLP_BASE_URL=https://api.openai.com/v1
CHATGPT_API_KEY=sk-...

# 方式二：额外挂一个「自定义网关」作为兜底（支持 OpenAI / OpenRouter / Groq / 自建 OneAPI）
COMPAT_BASE_URL=https://api.openai.com/v1
COMPAT_API_KEY=sk-...
COMPAT_MODELS=gpt-4o-mini,gpt-4o

# 需要代理时（全局生效，模型调用与联网搜索都走代理）
PROXY_URL=http://127.0.0.1:7890
```

说明：主网关的模型清单在 `src/config/models.json` 中，可按你的网关模型名调整；自定义网关会自动作为所有对话角色的兜底候选。

## 已知限制

- 安装包未做代码签名；Windows SmartScreen 可能提示「更多信息 → 仍要运行」。
- macOS / 桌面 Linux 版本将在 v1.2 / v1.3 发布（v1.2 = Linux 桌面客户端 + macOS 网页版，v1.3 = macOS 桌面客户端）。
- 联网搜索依赖公开搜索引擎的可达性（中文 360/百度 + Bing 自动回退），区域网络受限时可能降级。

MIT License.
